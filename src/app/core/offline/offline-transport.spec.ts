import { HttpClient, HttpErrorResponse, HttpInterceptorFn, provideHttpClient, withInterceptors } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, throwError } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuthService } from '../auth/auth.service';
import { memoryStorageProvider } from './memory-storage';
import { OfflineAccessService } from './offline-access.service';
import { offlineCacheInterceptor } from './offline-cache.interceptor';
import { serviceWorkerBypassInterceptor } from './service-worker-bypass.interceptor';

const USER = 'user-a';
const URL_KEY = '/api/v1/dashboard';

/**
 * Reprodução da forma exata da falha do service worker (item 14, N1/N3).
 *
 * O `ngsw` responde `504` a qualquer pedido que não seja asset quando não há rede, e um `504` chega
 * ao `HttpClient` como resposta do servidor. Este interceptor faz o papel do worker: sem
 * `ngsw-bypass` devolve `504`. Com o cabeçalho, o pedido segue e a falha de rede chega como
 * `status 0`, que é o que o resto da app entende.
 *
 * A cadeia é a da app — bypass → worker → cache → rede — com a rede simulada no fim. Se o bypass
 * for retirado, o worker devolve `504` e a cache recusa mascarar um HTTP: o teste falha. É a
 * mutação a morrer.
 */
const fakeWorker: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api/')) return next(request);
  if (request.headers.has('ngsw-bypass')) return next(request);
  return throwError(
    () => new HttpErrorResponse({ status: 504, statusText: 'Gateway Timeout', url: request.url }),
  );
};

/** A rede: por omissão falha sem resposta; um teste escolhe responder um HTTP real. */
let networkMode: 'down' | { status: number } = 'down';
const network: HttpInterceptorFn = (request, _next) => {
  const mode = networkMode;
  if (mode === 'down') {
    return throwError(
      () => new HttpErrorResponse({ status: 0, statusText: 'Unknown Error', url: request.url }),
    );
  }
  return throwError(() => new HttpErrorResponse({ status: mode.status, url: request.url }));
};

describe('Transporte de produção: falha de rede com o service worker (item 14, N1/N3)', () => {
  let http: HttpClient;
  let offline: OfflineAccessService;

  beforeEach(() => {
    networkMode = 'down';
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(
          withInterceptors([
            serviceWorkerBypassInterceptor,
            fakeWorker,
            offlineCacheInterceptor,
            network,
          ]),
        ),
        memoryStorageProvider().provider,
        { provide: AuthService, useValue: { session: () => ({ user: { id: USER } }) } },
      ],
    });
    http = TestBed.inject(HttpClient);
    offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    offline.setEnabled(true);
  });

  /** Resultado da leitura: valor servido, ou o erro que subiu. */
  async function attempt(): Promise<{ value?: unknown; error?: HttpErrorResponse }> {
    try {
      return { value: await firstValueFrom(http.get(URL_KEY)) };
    } catch (error) {
      return { error: error as HttpErrorResponse };
    }
  }

  it('N3 fail-closed: sem rede (504 do worker), a cópia é servida e o selo marca de quando', async () => {
    offline.remember(USER, URL_KEY, { balance: 1234.56 });

    const result = await attempt();

    // Sem o bypass o worker respondia `504` e a cache recusava-o; com o bypass a falha chega como
    // `status 0` e a cópia é servida.
    expect(result.error, 'não deve subir erro').toBeUndefined();
    expect(result.value).toEqual({ balance: 1234.56 });
    expect(offline.isStale(), 'o selo diz que os dados são locais').toBe(true);
  });

  it('N3 escrita: no transporte de produção, o POST falhado chega como status 0 (o que a fila exige)', async () => {
    // A decisão de pôr na fila compara `status === 0`. Sem o bypass o worker dava `504` e o POST
    // offline nunca entrava. Aqui prova-se que, com o bypass, o erro que chega é `status 0`.
    const result = await firstValueFrom(
      http.post('/api/v1/finance/expenses', { amount: 42.5 }).pipe(),
    ).catch((error: HttpErrorResponse) => ({ error }));

    expect((result as { error?: HttpErrorResponse }).error?.status, 'a fila só age em 0').toBe(0);
  });

  it('N3 fail-open proibido: um 504 real do servidor não é mascarado pela cópia', async () => {
    offline.remember(USER, URL_KEY, { balance: 1234.56 });
    networkMode = { status: 504 };

    const result = await attempt();

    // O bypass deixa a API passar; o 504 é uma resposta HTTP e a cache não a serve.
    expect(result.error?.status).toBe(504);
    expect(offline.isStale(), 'não marca dados locais por um erro do servidor').toBe(false);
  });

  it('N3 fail-open proibido: um 503 real do servidor também não é mascarado', async () => {
    offline.remember(USER, URL_KEY, { balance: 1234.56 });
    networkMode = { status: 503 };

    const result = await attempt();

    expect(result.error?.status).toBe(503);
    expect(offline.isStale()).toBe(false);
  });

  it('a mutação do bypass: sem o cabeçalho, o worker fabrica 504 e a cópia não é servida', async () => {
    offline.remember(USER, URL_KEY, { balance: 1234.56 });
    // Pedido que não passou pelo bypass (como acontecia antes da correção).
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([fakeWorker, offlineCacheInterceptor, network])),
        memoryStorageProvider().provider,
        { provide: AuthService, useValue: { session: () => ({ user: { id: USER } }) } },
      ],
    });
    const broken = TestBed.inject(HttpClient);
    const brokenOffline = TestBed.inject(OfflineAccessService);
    brokenOffline.bindAccount(USER);
    brokenOffline.setEnabled(true);
    brokenOffline.remember(USER, URL_KEY, { balance: 1234.56 });

    const result = await firstValueFrom(broken.get(URL_KEY)).catch(
      (error: HttpErrorResponse) => ({ error }),
    );

    expect((result as { error?: HttpErrorResponse }).error?.status).toBe(504);
  });
});
