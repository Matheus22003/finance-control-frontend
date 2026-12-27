import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';

/**
 * C3/M7 no interceptor: uma resposta 401 numa sessão de arranque sem rede termina a sessão em vez
 * de tentar renovar. É a diferença entre «abrir sem rede» e «sessão que nunca morre».
 */
describe('authInterceptor numa sessão offline (item 14, C3/M7)', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let cleared = 0;
  let isOffline = true;

  const auth = {
    accessToken: () => null,
    isOffline: () => isOffline,
    clearSession: () => {
      cleared += 1;
    },
    refreshAccessToken: () => {
      throw new Error('não devia renovar numa sessão offline');
    },
  };

  beforeEach(() => {
    cleared = 0;
    isOffline = true;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        // A rota existe para a navegação de saída não rejeitar com NG04002 (erro não tratado).
        provideRouter([{ path: 'login', children: [] }]),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
  });

  it('um 401 fecha a sessão em vez de renovar', () => {
    http.get('/api/v1/dashboard').subscribe({ error: () => undefined });
    backend.expectOne('/api/v1/dashboard').flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(cleared).toBe(1);
  });

  it('uma falha sem resposta (status 0) não chega a este ramo: só o 401 o faz', () => {
    http.get('/api/v1/dashboard').subscribe({ error: () => undefined });
    backend
      .expectOne('/api/v1/dashboard')
      .error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });

    expect(cleared).toBe(0);
  });
});
