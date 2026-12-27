import { HttpClient, HttpRequest, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { APP_HTTP_INTERCEPTORS } from '../../app.config';
import { offlineCacheInterceptor } from './offline-cache.interceptor';
import {
  NGSW_BYPASS_HEADER,
  serviceWorkerBypassInterceptor,
} from './service-worker-bypass.interceptor';

describe('serviceWorkerBypassInterceptor (item 14, produção)', () => {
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

  it('acrescenta o cabeçalho ngsw-bypass a um GET à API', () => {
    http.get('/api/v1/dashboard').subscribe();
    const request = backend.expectOne('/api/v1/dashboard');

    expect(request.request.headers.get(NGSW_BYPASS_HEADER)).toBe('true');
    expect(NGSW_BYPASS_HEADER).toBe('ngsw-bypass');
    request.flush({});
    backend.verify();
  });

  it('cobre qualquer caminho /api/, com query, e preserva os cabeçalhos que já iam no pedido', () => {
    http
      .post(
        '/api/v1/finance/expenses',
        { amount: 10 },
        {
          headers: { 'Idempotency-Key': 'chave-1', Authorization: 'Bearer token' },
        },
      )
      .subscribe();
    const post = backend.expectOne('/api/v1/finance/expenses');
    expect(post.request.headers.get('ngsw-bypass')).toBe('true');
    expect(post.request.headers.get('Idempotency-Key')).toBe('chave-1');
    expect(post.request.headers.get('Authorization')).toBe('Bearer token');
    post.flush({});

    http.get('/api/v1/finance/incomes?from=2026-12-01&to=2026-12-31').subscribe();
    const get = backend.expectOne('/api/v1/finance/incomes?from=2026-12-01&to=2026-12-31');
    expect(get.request.headers.get('ngsw-bypass')).toBe('true');

    // O refresh do arranque e os pedidos do SignalR usam os mesmos prefixos.
    http.post('/api/v1/auth/refresh', {}).subscribe();
    const refresh = backend.expectOne('/api/v1/auth/refresh');
    expect(refresh.request.headers.get('ngsw-bypass')).toBe('true');
    refresh.flush({});
    get.flush([]);
    backend.verify();
  });

  it('não toca em pedidos que não são da API (assets, manifest do worker, navegação)', () => {
    const outside = ['/ngsw.json', '/ngsw/state', '/favicon.ico', '/main-ABC123.js', '/dashboard'];
    for (const url of outside) {
      http.get(url).subscribe();
      const request = backend.expectOne(url);
      expect(request.request.headers.has('ngsw-bypass'), url).toBe(false);
      request.flush('');
    }
    backend.verify();
  });

  it('não altera o pedido original: entrega uma cópia com o cabeçalho', () => {
    const original = new HttpRequest('GET', '/api/v1/dashboard');
    http.request(original).subscribe();
    const sent = backend.expectOne('/api/v1/dashboard');

    expect(sent.request).not.toBe(original);
    expect(original.headers.has('ngsw-bypass')).toBe(false);
    expect(sent.request.headers.get('ngsw-bypass')).toBe('true');
    sent.flush({});
    backend.verify();
  });

  it('é o primeiro da pilha da aplicação: corre antes de quem autentica, repete ou serve cópias', () => {
    // Os outros interceptores clonam o pedido (Authorization, nova tentativa, etc.). Se o bypass
    // não for o primeiro, um clone feito antes dele seguiria sem o cabeçalho e voltaria a receber
    // o 504 sintético do worker.
    expect(APP_HTTP_INTERCEPTORS[0]).toBe(serviceWorkerBypassInterceptor);
    expect(APP_HTTP_INTERCEPTORS).toContain(offlineCacheInterceptor);
  });
});
