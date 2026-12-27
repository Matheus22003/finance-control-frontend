import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuthService } from '../auth/auth.service';
import { memoryStorageProvider } from './memory-storage';
import { OfflineAccessService } from './offline-access.service';
import { offlineCacheInterceptor } from './offline-cache.interceptor';

const URL = '/api/v1/dashboard';

describe('offlineCacheInterceptor (item 14, C2/C3/C6)', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let offline: OfflineAccessService;

  // Muda de conta a meio de um teste quando o cenário pede (C6/M8).
  let sessionUserId = 'user-a';
  const auth = {
    session: () => ({ user: { id: sessionUserId } }),
  };

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineCacheInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
        memoryStorageProvider().provider,
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount('user-a');
    offline.setEnabled(true);
  });

  it('guarda uma leitura bem-sucedida por conta', () => {
    http.get(URL).subscribe();
    backend.expectOne(URL).flush({ balance: 10 });

    expect(offline.recall('user-a', URL)?.value).toEqual({ balance: 10 });
  });

  it('C2 — sem rede devolve a cópia desta conta e marca os dados como desatualizados', () => {
    http.get(URL).subscribe();
    backend.expectOne(URL).flush({ balance: 10 });

    let received: unknown;
    http.get(URL).subscribe((value) => (received = value));
    backend.expectOne(URL).error(new ProgressEvent('error'), { status: 0 });

    expect(received).toEqual({ balance: 10 });
    expect(offline.isStale()).toBe(true);
  });

  it('C3/M7 — um 401 do servidor NÃO é mascarado pela cache', () => {
    http.get(URL).subscribe();
    backend.expectOne(URL).flush({ balance: 10 });

    let failed = false;
    http.get(URL).subscribe({ error: () => (failed = true) });
    backend.expectOne(URL).flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(failed).toBe(true);
    expect(offline.isStale()).toBe(false);
  });

  it('sem rede e sem cópia, o erro passa como veio', () => {
    let failed = false;
    http.get(URL).subscribe({ error: () => (failed = true) });
    backend.expectOne(URL).error(new ProgressEvent('error'), { status: 0 });
    expect(failed).toBe(true);
  });

  it('com a opção desligada nada é guardado', () => {
    offline.setEnabled(false);
    http.get(URL).subscribe();
    backend.expectOne(URL).flush({ balance: 10 });
    expect(offline.recall('user-a', URL)).toBeNull();
  });

  it('C6/M8 — a cache de outra conta nunca é servida a esta sessão', () => {
    // A conta A usou a app com a opção ligada: cache e identidade gravadas nesta máquina.
    offline.saveLocalIdentity('user-a', 'Ana', 'ana@exemplo.com');
    http.get(URL).subscribe();
    backend.expectOne(URL).flush({ balance: 10 });
    offline.unbindAccount();
    sessionUserId = 'user-b';
    offline.bindAccount('user-b');
    // A conta B ligou a opção para si; a cópia da A continua no navegador (limpeza parcial, versão
    // antiga). Servi-la à B seria a fuga entre contas que a C6 proíbe.
    offline.setEnabled(true);

    let failed = false;
    http.get(URL).subscribe({ error: () => (failed = true) });
    backend.expectOne(URL).error(new ProgressEvent('error'), { status: 0 });

    expect(failed).toBe(true);
  });
});
