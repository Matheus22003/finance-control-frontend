import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuthService } from '../auth/auth.service';
import { MemoryStorage, memoryStorageProvider } from './memory-storage';
import { OfflineAccessService } from './offline-access.service';
import { offlineCacheInterceptor } from './offline-cache.interceptor';

const URL = '/api/v1/dashboard';

describe('offlineCacheInterceptor (item 14, C2/C3/C6)', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let offline: OfflineAccessService;
  let storage: MemoryStorage;

  // Muda de conta a meio de um teste quando o cenário pede (C6/M8).
  let sessionUserId = 'user-a';
  const auth = {
    session: () => ({ user: { id: sessionUserId } }),
  };

  beforeEach(() => {
    TestBed.resetTestingModule();
    // Um teste muda de conta (C6/M8); sem repor aqui, a conta ficava trocada para os seguintes.
    sessionUserId = 'user-a';
    const memory = memoryStorageProvider();
    storage = memory.storage;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineCacheInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
        memory.provider,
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

  /**
   * M8 — a primeira guarda, exercitada sozinha (recomendação do parecer do #55).
   * A chave da cópia é por conta, mas quem a procura pode passar o `userId` errado: a cópia da A
   * não pode ser devolvida a quem pede a da B, mesmo com a opção ligada para a B.
   */
  it('M8 (guarda 1) — a cópia da conta A não é servida a quem pede a chave da conta B', () => {
    http.get(URL).subscribe();
    backend.expectOne(URL).flush({ balance: 10 });

    // A cópia está gravada com `userId: 'user-a'`; o pedido é feito com o `userId` da B.
    expect(offline.recall('user-b', URL), 'chave de outra conta não devolve a cópia').toBeNull();
    expect(offline.recall('user-a', URL)?.value).toEqual({ balance: 10 });
  });

  /**
   * M8 (guarda 2) — o conteúdo da cópia tem de declarar a mesma conta que a chave. Um ficheiro
   * copiado de outra conta para a chave desta é recusado, mesmo com a preferência ligada.
   */
  it('M8 (guarda 2) — cópia cujo conteúdo declara outra conta é recusada', () => {
    // Simula um ficheiro de OUTRA conta posto sob a chave desta (cópia manual, migração,
    // versão antiga): a chave diz «user-a», o conteúdo declara outra conta.
    storage.setItem(
      `finance-control.offline-cache:${sessionUserId}`,
      JSON.stringify({ userId: 'user-z', savedAt: new Date().toISOString(), values: { [URL]: { balance: 10 } } }),
    );

    let failed = false;
    http.get(URL).subscribe({ error: () => (failed = true) });
    backend.expectOne(URL).error(new ProgressEvent('error'), { status: 0 });

    expect(failed, 'a conta no conteúdo não é a da sessão: não serve a cópia').toBe(true);
  });
});
