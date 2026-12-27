/**
 * Service worker de produção (`ngsw-worker.js`) a correr dentro dos testes de suíte (item 14).
 *
 * O `ng serve` e os testes comuns não têm service worker, por isso uma falha de rede chega sempre
 * ao `HttpClient` como `status: 0`. No build de produção o `ngsw-worker.js` responde por todos os
 * pedidos da página e transforma essa falha num `504 Gateway Timeout` sintético — foi assim que o
 * item 14 passou a suíte e falhou em produção.
 *
 * Este harness carrega o **mesmo ficheiro que o `ng build` publica**
 * (`node_modules/@angular/service-worker/ngsw-worker.js`) num contexto `vm` que faz de
 * `ServiceWorkerGlobalScope`: regista os `fetch` listeners do worker, entrega-lhe cada pedido da
 * página como um `FetchEvent` (`respondWith` / `waitUntil`) e só chama a rede quando o worker não
 * responde pelo pedido. A rede é a função `server` que o teste dá: pode responder como o BFF ou
 * falhar como uma rede em baixo.
 *
 * Os caches e o "IndexedDB" do worker são em memória e vivem o tempo de um teste: é o estado de um
 * worker já instalado numa visita online anterior, que é o cenário real de quem abre a app sem
 * rede. Só os pedidos à página passam pelo worker; as respostas da função `server` são a rede que
 * está por baixo dele.
 */

const NODE_FS = `node:${'fs'}`;
const NODE_VM = `node:${'vm'}`;

/** Origem da página nos testes; o `scope` do worker é esta origem. */
export const PAGE_ORIGIN = 'http://localhost:4200';
export const WORKER_SCOPE = `${PAGE_ORIGIN}/`;

/** O que a página pediu, e o que lhe chegou depois de passar (ou não) pelo worker. */
export interface PageRequestRecord {
  url: string;
  method: string;
  /** O pedido levava o cabeçalho `ngsw-bypass`? */
  bypass: boolean;
  /** O worker respondeu pelo pedido (`respondWith`)? `false` = foi direto à rede. */
  respondedByWorker: boolean;
  /** Status HTTP que chegou à página, ou `'network-error'` quando a rede rejeitou sem resposta. */
  status: number | 'network-error';
}

/** O que chegou à rede por baixo do worker (pedidos que o worker deixou passar ou que ele próprio fez). */
export interface NetworkRequestRecord {
  url: string;
  method: string;
  headers: Record<string, string>;
}

/** A rede por baixo do worker: responde como o BFF/servidor estático, ou rejeita como uma rede em baixo. */
export type WorkerServer = (request: Request) => Response | Promise<Response>;

export interface ProductionWorkerHarness {
  /** O `fetch` da página: o browser entrega-o ao worker antes de o mandar à rede. */
  readonly fetchImpl: typeof fetch;
  readonly pageRequests: PageRequestRecord[];
  readonly networkRequests: NetworkRequestRecord[];
  resetLog(): void;
}

interface FetchEventLike {
  request: Request;
  respondWith(response: Promise<Response> | Response): void;
  waitUntil(promise: Promise<unknown>): void;
}

type FetchListener = (event: FetchEventLike) => void;

function repoPath(relative: string, anchor: string): string {
  let file = decodeURIComponent(anchor.replace(/^file:\/\//, '').replace(/[?#].*$/, ''));
  if (/^\/[A-Za-z]:\//.test(file)) file = file.slice(1);
  const root = file.replace(/\/(src|scripts)\/.*$/, '');
  return `${root}/${relative}`;
}

function headersToObject(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  headers.forEach((value, name) => (result[name] = value));
  return result;
}

/** `CacheStorage` em memória, só com o que o worker usa (`open`, `keys`, `delete`, `has`). */
function memoryCaches(): CacheStorage {
  const stores = new Map<string, Map<string, { request: Request; response: Response }>>();
  class MemoryCache {
    constructor(private readonly cacheKey: string) {}
    private store(): Map<string, { request: Request; response: Response }> {
      let store = stores.get(this.cacheKey);
      if (!store) {
        store = new Map();
        stores.set(this.cacheKey, store);
      }
      return store;
    }
    private keyOf(request: Request | string): string {
      return typeof request === 'string' ? new URL(request, WORKER_SCOPE).href : request.url;
    }
    async match(request: Request | string): Promise<Response | undefined> {
      const hit = this.store().get(this.keyOf(request));
      return hit ? hit.response.clone() : undefined;
    }
    async put(request: Request | string, response: Response): Promise<void> {
      const key = this.keyOf(request);
      this.store().set(key, {
        request: typeof request === 'string' ? new Request(key) : request,
        response,
      });
    }
    async delete(request: Request | string): Promise<boolean> {
      return this.store().delete(this.keyOf(request));
    }
    async keys(): Promise<Request[]> {
      return [...this.store().values()].map((entry) => entry.request);
    }
  }
  const storage = {
    open: async (name: string) => new MemoryCache(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    has: async (name: string) => stores.has(name),
    match: async () => undefined,
  };
  return storage as unknown as CacheStorage;
}

/** O `Request` do worker: no browser os URL relativos resolvem-se contra o scope. */
function workerRequestClass(): typeof Request {
  return class WorkerRequest extends Request {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      const target =
        typeof input === 'string'
          ? new URL(input, WORKER_SCOPE).href
          : input instanceof URL
            ? input.href
            : input;
      super(target as RequestInfo, init);
    }
  };
}

/** Só o que o `FetchBackend` manda e o `Request` aceita; `signal` é do browser e não se simula. */
function cleanInit(init: RequestInit | undefined): RequestInit {
  const clean: Record<string, unknown> = {};
  if (!init) return clean;
  for (const [key, value] of Object.entries(init)) {
    if (value === undefined || value === null) continue;
    if (key === 'signal' || key === 'priority' || key === 'window') continue;
    clean[key] = value;
  }
  return clean as RequestInit;
}

/**
 * Arranca o worker de produção com a rede dada pelo teste. Os pedidos da página com URL relativo
 * resolvem-se contra `PAGE_ORIGIN`.
 *
 * `anchorUrl` é o `import.meta.url` de quem chama (o ficheiro de teste): o Vitest do Angular
 * reescreve o `import.meta.url` de ficheiros de teste não incluídos no bundle, mas mantém-no no
 * caminho do repositório, e é a partir dele que se encontra o `node_modules` do projeto.
 */
export async function bootProductionWorker(
  server: WorkerServer,
  anchorUrl: string,
): Promise<ProductionWorkerHarness> {
  const vm = (await import(/* @vite-ignore */ NODE_VM)) as {
    createContext(sandbox: object): object;
    runInContext(code: string, context: object, options?: { filename?: string }): unknown;
  };
  const fs = (await import(/* @vite-ignore */ NODE_FS)) as {
    readFileSync(path: string, encoding: string): string;
  };
  const source = fs.readFileSync(
    repoPath('node_modules/@angular/service-worker/ngsw-worker.js', anchorUrl),
    'utf8',
  );

  const pageRequests: PageRequestRecord[] = [];
  const networkRequests: NetworkRequestRecord[] = [];
  const listeners = new Map<string, FetchListener[]>();
  const WorkerRequest = workerRequestClass();

  // O que o worker chama quando pede algo à rede (`scope.fetch`), e o que a página pede quando o
  // worker sai do caminho (o browser, nesse caso, vai direto à rede).
  const networkFetch = async (input: RequestInfo | URL): Promise<Response> => {
    const request = input instanceof Request ? input : new WorkerRequest(input);
    networkRequests.push({
      url: request.url,
      method: request.method,
      headers: headersToObject(request.headers),
    });
    return server(request);
  };

  const sandbox: Record<string, unknown> = {
    Request: WorkerRequest,
    Response,
    Headers,
    URL,
    console,
    // O worker só usa temporizadores para o agendador ocioso e para o check de atualizações; nos
    // testes esses trabalhos de fundo não interessam e ficam pendentes sem disparar.
    setTimeout: () => 0,
    caches: memoryCaches(),
    registration: {
      scope: WORKER_SCOPE,
      active: null,
      unregister: async () => false,
      showNotification: async () => undefined,
    },
    clients: { claim: async () => undefined, get: async () => null, matchAll: async () => [] },
    skipWaiting: async () => undefined,
    fetch: networkFetch,
    addEventListener: (type: string, listener: FetchListener) => {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
  };
  sandbox['self'] = sandbox;
  vm.runInContext(source, vm.createContext(sandbox), { filename: 'ngsw-worker.js' });

  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href =
      typeof input === 'string'
        ? new URL(input, PAGE_ORIGIN).href
        : input instanceof URL
          ? input.href
          : input.url;
    const request = new Request(href, cleanInit(init));
    const record: PageRequestRecord = {
      url: request.url,
      method: request.method,
      bypass: request.headers.has('ngsw-bypass'),
      respondedByWorker: false,
      status: 'network-error',
    };
    pageRequests.push(record);

    let responded: Promise<Response> | null = null;
    const event: FetchEventLike = {
      request,
      respondWith(response) {
        responded = Promise.resolve(response);
      },
      waitUntil() {
        // trabalhos de fundo do worker: não há nada a esperar num teste
      },
    };
    for (const listener of listeners.get('fetch') ?? []) listener(event);

    try {
      const response = responded ? await responded : await networkFetch(request);
      record.respondedByWorker = responded !== null;
      record.status = response.status;
      return response;
    } catch (error) {
      record.respondedByWorker = responded !== null;
      record.status = 'network-error';
      throw error;
    }
  };

  return {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    pageRequests,
    networkRequests,
    resetLog() {
      pageRequests.length = 0;
      networkRequests.length = 0;
    },
  };
}
