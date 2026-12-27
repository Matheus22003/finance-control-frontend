import {
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  bootProductionWorker,
  PAGE_ORIGIN,
  ProductionWorkerHarness,
} from '../../../testing/ngsw-worker-harness';
import { HTTP_INTERCEPTORS } from '../../app.config';
import { authInterceptor } from '../auth/auth.interceptor';
import { authSessionInterceptor } from '../auth/auth-session.interceptor';
import { AuthService } from '../auth/auth.service';
import { memoryStorageProvider } from './memory-storage';
import { OfflineAccessService } from './offline-access.service';
import { offlineCacheInterceptor } from './offline-cache.interceptor';

/**
 * O worker de produção no caminho de uma leitura à API (item 14).
 *
 * O `HttpClient` com `provideHttpClient(withInterceptors(...))` usa o `FetchBackend`: vai buscar o
 * `fetch` global. Aqui esse `fetch` é o do harness, que entrega cada pedido da página ao
 * **ngsw-worker.js real** (o ficheiro publicado pelo build) como o browser faria. Assim se vê o
 * que a aplicação recebe de facto: sem o bypass do worker, uma falha de rede chega como
 * `504 Gateway Timeout`; com ele, chega como status 0, que é o que o interceptor de cópia espera.
 */

const NODE_CRYPTO = `node:${'crypto'}`;
const PAGE_URL = `${PAGE_ORIGIN}/api/v1/dashboard`;
const DASHBOARD = { balance: 1234.56, totalIncome: 8000, totalExpenses: 1500 };

/** O `index.html` que o servidor estático serve; o worker valida o hash ao pré-carregar. */
const INDEX_HTML =
  '<!doctype html><html><head><title>Finance Control</title></head><body><app-root></app-root></body></html>';

async function sha1Hex(text: string): Promise<string> {
  const crypto = (await import(/* @vite-ignore */ NODE_CRYPTO)) as {
    createHash(name: string): { update(value: string): { digest(encoding: string): string } };
  };
  return crypto.createHash('sha1').update(text).digest('hex');
}

/**
 * A rede por baixo do worker:
 * - `online`: o BFF responde normalmente (e o servidor estático serve o `ngsw.json` e o `index.html`);
 * - `offline`: a rede rejeita todos os pedidos, como um telemóvel sem sinal;
 * - `gateway-timeout`: com a rede ligada, o servidor responde `504 Gateway Timeout` a sério.
 */
type NetworkMode = 'online' | 'offline' | 'gateway-timeout';
let mode: NetworkMode;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Manifesto com a mesma forma do `ngsw.json` do build: só assets, nenhum dataGroup. */
let manifest: Record<string, unknown>;

async function serve(request: Request): Promise<Response> {
  if (mode === 'offline') throw new TypeError('Failed to fetch');
  const { pathname } = new URL(request.url);
  if (pathname === '/ngsw.json') return json(manifest);
  if (pathname === '/index.html') {
    return new Response(INDEX_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
  }
  if (mode === 'gateway-timeout') {
    return new Response(null, { status: 504, statusText: 'Gateway Timeout' });
  }
  if (pathname === '/api/v1/dashboard') return json(DASHBOARD);
  return json({});
}

/** O que os interceptores pedem ao `AuthService`; a sessão é desta conta com a opção ligada. */
const auth = {
  session: () => ({ user: { id: 'user-a', displayName: 'Ana', email: 'ana@exemplo.com' } }),
  accessToken: () => 'token-de-teste',
  isOffline: () => false,
};

let worker: ProductionWorkerHarness;

async function bootWorker(): Promise<void> {
  mode = 'online';
  TestBed.resetTestingModule();
  const hash = await sha1Hex(INDEX_HTML);
  manifest = {
    configVersion: 1,
    timestamp: Date.now(),
    index: '/index.html',
    assetGroups: [
      {
        name: 'app',
        installMode: 'prefetch',
        updateMode: 'prefetch',
        cacheQueryOptions: { ignoreVary: true },
        urls: ['/index.html'],
        patterns: [],
      },
    ],
    dataGroups: [],
    hashTable: { '/index.html': hash },
    navigationUrls: [{ positive: true, regex: '^\\/.*$' }],
    navigationRequestStrategy: 'performance',
  };
  worker = await bootProductionWorker(serve, import.meta.url);
  vi.stubGlobal('fetch', worker.fetchImpl);
}

/** Instala o worker como numa visita online anterior (manifesto e assets em cache). */
async function installWorkerOnline(): Promise<void> {
  const response = await worker.fetchImpl('/index.html');
  expect(response.status).toBe(200);
  worker.resetLog();
}

function setupHttp(interceptors: Parameters<typeof withInterceptors>[0]): void {
  const memory = memoryStorageProvider();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors(interceptors)),
      provideRouter([]),
      { provide: AuthService, useValue: auth },
      memory.provider,
    ],
  });
  const offline = TestBed.inject(OfflineAccessService);
  offline.bindAccount('user-a');
  offline.setEnabled(true);
}

afterEach(() => {
  vi.unstubAllGlobals();
  TestBed.resetTestingModule();
});

describe('ngsw-worker.js de produção — contrato do worker de que o item 14 depende', () => {
  beforeEach(bootWorker);

  it('sem ngsw-bypass, uma falha de rede chega à página como 504 Gateway Timeout', async () => {
    await installWorkerOnline();
    mode = 'offline';

    const response = await worker.fetchImpl('/api/v1/dashboard');

    expect(response.status).toBe(504);
    expect(response.statusText).toBe('Gateway Timeout');
    expect(worker.pageRequests).toEqual([
      { url: PAGE_URL, method: 'GET', bypass: false, respondedByWorker: true, status: 504 },
    ]);
  });

  it('com ngsw-bypass, o worker não responde pelo pedido e a falha de rede continua a ser falha de rede', async () => {
    await installWorkerOnline();
    mode = 'offline';

    await expect(
      worker.fetchImpl('/api/v1/dashboard', { headers: { 'ngsw-bypass': 'true' } }),
    ).rejects.toThrow();

    expect(worker.pageRequests).toEqual([
      {
        url: PAGE_URL,
        method: 'GET',
        bypass: true,
        respondedByWorker: false,
        status: 'network-error',
      },
    ]);
    // O pedido foi direto à rede com o cabeçalho, sem passar pelo `safeFetch` do worker.
    expect(worker.networkRequests).toEqual([
      {
        url: PAGE_URL,
        method: 'GET',
        headers: expect.objectContaining({ 'ngsw-bypass': 'true' }),
      },
    ]);
  });

  it('com a rede ligada, o 504 do servidor chega à página como 504, com ou sem bypass', async () => {
    await installWorkerOnline();
    mode = 'gateway-timeout';

    const viaWorker = await worker.fetchImpl('/api/v1/dashboard');
    const viaBypass = await worker.fetchImpl('/api/v1/dashboard', {
      headers: { 'ngsw-bypass': 'true' },
    });

    expect(viaWorker.status).toBe(504);
    expect(viaBypass.status).toBe(504);
    expect(
      worker.pageRequests.map((request) => [request.bypass, request.respondedByWorker]),
    ).toEqual([
      [false, true],
      [true, false],
    ]);
  });
});

describe('ngsw-worker.js de produção + HttpClient + pilha da aplicação', () => {
  beforeEach(async () => {
    await bootWorker();
    await installWorkerOnline();
    setupHttp(HTTP_INTERCEPTORS);
  });

  it('rede ligada: a leitura passa, chega ao BFF com ngsw-bypass e fica guardada na cópia desta conta', async () => {
    const http = TestBed.inject(HttpClient);
    const offline = TestBed.inject(OfflineAccessService);

    await expect(firstValueFrom(http.get('/api/v1/dashboard'))).resolves.toEqual(DASHBOARD);

    expect(offline.recall('user-a', '/api/v1/dashboard')?.value).toEqual(DASHBOARD);
    expect(worker.pageRequests).toEqual([
      { url: PAGE_URL, method: 'GET', bypass: true, respondedByWorker: false, status: 200 },
    ]);
    expect(worker.networkRequests).toEqual([
      {
        url: PAGE_URL,
        method: 'GET',
        headers: expect.objectContaining({
          'ngsw-bypass': 'true',
          authorization: 'Bearer token-de-teste',
        }),
      },
    ]);
  });

  it('sem rede: a leitura chega como status 0 (não 504) e a cópia desta conta é servida, desatualizada', async () => {
    const http = TestBed.inject(HttpClient);
    const offline = TestBed.inject(OfflineAccessService);

    // Visita online: a leitura fica guardada.
    await expect(firstValueFrom(http.get('/api/v1/dashboard'))).resolves.toEqual(DASHBOARD);
    worker.resetLog();

    // Sem rede: o pedido leva ngsw-bypass, o worker sai do caminho e o browser entrega a falha
    // de rede ao FetchBackend como status 0 — exactamente o que o interceptor espera (C2).
    mode = 'offline';
    await expect(firstValueFrom(http.get('/api/v1/dashboard'))).resolves.toEqual(DASHBOARD);

    expect(offline.isStale()).toBe(true);
    expect(worker.pageRequests).toEqual([
      {
        url: PAGE_URL,
        method: 'GET',
        bypass: true,
        respondedByWorker: false,
        status: 'network-error',
      },
    ]);
  });

  it('hub do SignalR fica de fora do bypass (por desenho): sem rede passa pelo worker e recebe o 504 dele', async () => {
    const http = TestBed.inject(HttpClient);
    const hubUrl = `${PAGE_ORIGIN}/api/v1/notifications/hub/negotiate?negotiateVersion=1`;

    mode = 'offline';
    const error = await firstValueFrom(
      http.post('/api/v1/notifications/hub/negotiate?negotiateVersion=1', null),
    ).catch((caught) => caught);

    // O interceptor não põe ngsw-bypass neste caminho: o worker responde pelo pedido e, sem rede,
    // devolve o 504 sintético. É o único pedido /api que continua a passar pelo worker.
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect((error as HttpErrorResponse).status).toBe(504);
    expect((error as HttpErrorResponse).statusText).toBe('Gateway Timeout');
    expect(worker.pageRequests).toEqual([
      { url: hubUrl, method: 'POST', bypass: false, respondedByWorker: true, status: 504 },
    ]);
    expect(worker.networkRequests).toEqual([
      {
        url: hubUrl,
        method: 'POST',
        headers: expect.not.objectContaining({ 'ngsw-bypass': 'true' }),
      },
    ]);
  });

  it('regressão (o bug de produção): sem o interceptor de bypass, o worker real responde 504 e a cópia NÃO é servida', async () => {
    // A pilha como estava antes desta correcção: os três interceptores, sem o bypass.
    TestBed.resetTestingModule();
    setupHttp([authInterceptor, authSessionInterceptor, offlineCacheInterceptor]);
    const http = TestBed.inject(HttpClient);
    const offline = TestBed.inject(OfflineAccessService);

    await expect(firstValueFrom(http.get('/api/v1/dashboard'))).resolves.toEqual(DASHBOARD);
    worker.resetLog();

    mode = 'offline';
    const error = await firstValueFrom(http.get('/api/v1/dashboard')).catch((caught) => caught);

    // A falha chega como 504 sintético do worker, não como status 0: parece resposta do servidor.
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect((error as HttpErrorResponse).status).toBe(504);
    expect((error as HttpErrorResponse).statusText).toBe('Gateway Timeout');
    // A cópia existe, mas não é servida; o ecrã mostraria o erro do servidor.
    expect(offline.recall('user-a', '/api/v1/dashboard')?.value).toEqual(DASHBOARD);
    expect(offline.isStale()).toBe(false);
    expect(worker.pageRequests).toEqual([
      { url: PAGE_URL, method: 'GET', bypass: false, respondedByWorker: true, status: 504 },
    ]);
  });

  it('504 a sério (rede ligada): a cópia NÃO é mascarada e o erro chega como 504', async () => {
    const http = TestBed.inject(HttpClient);
    const offline = TestBed.inject(OfflineAccessService);

    await expect(firstValueFrom(http.get('/api/v1/dashboard'))).resolves.toEqual(DASHBOARD);
    worker.resetLog();

    mode = 'gateway-timeout';
    const error = await firstValueFrom(http.get('/api/v1/dashboard')).catch((caught) => caught);

    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect((error as HttpErrorResponse).status).toBe(504);
    expect((error as HttpErrorResponse).statusText).toBe('Gateway Timeout');
    expect(offline.isStale(), 'a cópia não foi servida nem marcada').toBe(false);
    expect(offline.recall('user-a', '/api/v1/dashboard')?.value).toEqual(DASHBOARD);
    // O worker não respondeu pelo pedido: o 504 veio do servidor, pela rede.
    expect(worker.pageRequests).toEqual([
      { url: PAGE_URL, method: 'GET', bypass: true, respondedByWorker: false, status: 504 },
    ]);
  });
});
