import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { serviceWorkerBypassInterceptor } from './service-worker-bypass.interceptor';

/**
 * Regressão da via do `ngsw-bypass` (item 14, N1/N3).
 *
 * A prova que conta é a do build de produção com o worker registado (a suíte não tem worker, e é
 * aí que ela mente). Estes testes fixam o contrato do interceptor para que uma alteração futura não
 * o quebre em silêncio.
 */
describe('serviceWorkerBypassInterceptor (item 14, N1)', () => {
  let http: HttpClient;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([serviceWorkerBypassInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  it('marca um GET de API para o worker deixar passar', () => {
    http.get('/api/v1/dashboard').subscribe();
    const request = backend.expectOne('/api/v1/dashboard');
    expect(request.request.headers.get('ngsw-bypass')).toBe('true');
    request.flush({});
  });

  it('marca também um POST de API (a escrita na fila depende disto)', () => {
    http.post('/api/v1/finance/expenses', { amount: 1 }).subscribe();
    const request = backend.expectOne('/api/v1/finance/expenses');
    expect(request.request.headers.get('ngsw-bypass')).toBe('true');
    request.flush({});
  });

  it('não toca no hub do SignalR nem em pedidos que não são de API', () => {
    http.get('/api/v1/notifications/hub/negotiate?negotiateVersion=1').subscribe();
    const hub = backend.expectOne((request) =>
      request.url.startsWith('/api/v1/notifications/hub'),
    );
    expect(hub.request.headers.has('ngsw-bypass')).toBe(false);
    hub.flush({});

    http.get('/assets/logo.svg').subscribe();
    const asset = backend.expectOne('/assets/logo.svg');
    expect(asset.request.headers.has('ngsw-bypass')).toBe(false);
    asset.flush('');
  });

  it('marca um caminho da API que começa por notifications mas não é o hub', () => {
    http.get('/api/v1/notifications/unread-count').subscribe();
    const request = backend.expectOne('/api/v1/notifications/unread-count');
    expect(request.request.headers.get('ngsw-bypass')).toBe('true');
    request.flush({ count: 0 });
  });
});
