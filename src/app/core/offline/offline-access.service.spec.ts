import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { MemoryStorage, memoryStorageProvider } from './memory-storage';
import { OFFLINE_STORAGE } from './offline-storage';
import { OfflineAccessService } from './offline-access.service';
import { OfflineQueueService } from './offline-queue.service';

const USER_A = 'user-a';
const USER_B = 'user-b';

let storage: MemoryStorage;

function setup(): OfflineAccessService {
  TestBed.resetTestingModule();
  const memory = memoryStorageProvider();
  storage = memory.storage;
  TestBed.configureTestingModule({ providers: [memory.provider] });
  return TestBed.inject(OfflineAccessService);
}

describe('OfflineAccessService (item 14)', () => {
  it('O1 — a opção nasce desligada: numa instalação limpa nada está ligado', () => {
    const service = setup();
    service.bindAccount(USER_A);
    expect(service.enabled()).toBe(false);
    expect(service.hasLocalData(USER_A)).toBe(false);
    expect(service.localAccount()).toBeNull();
  });

  it('O4 — desligar apaga os dados locais de leitura e não os deixa para trás', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 10 });
    service.saveLocalIdentity(USER_A, 'Ana', 'ana@exemplo.com');
    expect(service.hasLocalData(USER_A)).toBe(true);

    service.setEnabled(false);

    expect(service.enabled()).toBe(false);
    expect(service.hasLocalData(USER_A)).toBe(false);
    expect(service.recall(USER_A, '/api/v1/dashboard')).toBeNull();
    expect(service.localAccount()).toBeNull();
    expect(storage.getItem(`finance-control.offline-cache:${USER_A}`)).toBeNull();
    // O marcador da última conta também sai: não fica nenhum rasto que aponte para a cópia apagada.
    expect(storage.getItem('finance-control.offline-stale:last-account')).toBeNull();
  });

  it('C3 — purgeLocalAccount apaga a cópia da última conta e a opção dela (servidor recusou a sessão)', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 10 });
    service.saveLocalIdentity(USER_A, 'Ana', 'ana@exemplo.com');
    service.unbindAccount();

    service.purgeLocalAccount();

    expect(storage.length).toBe(0);
    expect(service.hasLocalData(USER_A)).toBe(false);
    expect(service.localAccount()).toBeNull();
  });

  it('a conta B, noutra sessão do mesmo navegador, não herda a opção nem a cache da A', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 999 });
    service.saveLocalIdentity(USER_A, 'Ana', 'ana@exemplo.com');

    // A fechou o separador sem terminar sessão; B entra com a própria conta.
    service.unbindAccount();
    service.bindAccount(USER_B);

    expect(service.enabled()).toBe(false);
    expect(service.recall(USER_B, '/api/v1/dashboard')).toBeNull();
    // Mesmo ligando a opção, a B nunca recebe a cópia da A, que continua no navegador.
    service.setEnabled(true);
    expect(service.recall(USER_B, '/api/v1/dashboard')).toBeNull();
    expect(service.recall(USER_A, '/api/v1/dashboard')).toBeNull();
    expect(service.hasLocalData(USER_B)).toBe(false);
  });

  it('O4 — desligar a opção apaga a cópia de leitura e deixa a fila de lançamentos pendentes intacta', () => {
    const service = setup();
    const queue = TestBed.inject(OfflineQueueService);
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 10 });
    service.saveLocalIdentity(USER_A, 'Ana', 'ana@exemplo.com');
    const pending = queue.add(USER_A, '/api/v1/finance/expenses', { amount: 12.5 });
    const before = queue.read(USER_A).length;

    service.setEnabled(false);

    expect(service.hasLocalData(USER_A)).toBe(false);
    expect(service.recall(USER_A, '/api/v1/dashboard')).toBeNull();
    expect(storage.getItem(`finance-control.offline-cache:${USER_A}`)).toBeNull();
    expect(queue.read(USER_A)).toHaveLength(before);
    expect(queue.read(USER_A).map((entry) => entry.id)).toEqual([pending.id]);
  });

  it('O5 — limpar a conta deixa a máquina como numa instalação nova', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 10 });
    service.saveLocalIdentity(USER_A, 'Ana', 'ana@exemplo.com');

    service.purgeAccount(USER_A);
    service.unbindAccount();
    service.bindAccount(USER_A);

    expect(service.enabled()).toBe(false);
    expect(service.hasLocalData(USER_A)).toBe(false);
    expect(storage.getItem(`finance-control.offline-open:${USER_A}`)).toBeNull();
  });

  it('C6 — a cache é por conta: a conta B nunca vê os dados da conta A', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 999 });
    service.saveLocalIdentity(USER_A, 'Ana', 'ana@exemplo.com');

    // Trocamos para a conta B no mesmo navegador.
    service.unbindAccount();
    service.bindAccount(USER_B);

    expect(service.enabled()).toBe(false);
    expect(service.recall(USER_B, '/api/v1/dashboard')).toBeNull();
    expect(service.hasLocalData(USER_B)).toBe(false);
    // E a identidade local ainda aponta para A, nunca para B: a B não herda a abertura offline.
    expect(service.localAccount()?.userId ?? USER_B).not.toBe(USER_B);
  });

  it('não guarda nada com a opção desligada, mesmo com sessão', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 10 });
    expect(service.recall(USER_A, '/api/v1/dashboard')).toBeNull();
    expect(storage.getItem(`finance-control.offline-cache:${USER_A}`)).toBeNull();
  });

  it('recusa lembrar e recordar dados quando o userId não é o da sessão ligada', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_B, '/api/v1/dashboard', { balance: 5 });
    expect(service.recall(USER_B, '/api/v1/dashboard')).toBeNull();
    expect(storage.getItem(`finance-control.offline-cache:${USER_B}`)).toBeNull();
  });

  it('o selo mostra a data da última sincronização e desaparece quando é limpo', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 10 });
    const savedAt = service.lastSavedAt(USER_A);
    expect(savedAt).not.toBeNull();

    service.markStale(savedAt!);
    expect(service.isStale()).toBe(true);
    expect(service.staleSince()).toBe(savedAt);

    service.clearStale();
    expect(service.isStale()).toBe(false);
  });

  it('não rebenta sem localStorage disponível (modo privado restrito)', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: OFFLINE_STORAGE, useValue: null }] });
    const service = TestBed.inject(OfflineAccessService);
    expect(() => {
      service.bindAccount(USER_A);
      service.setEnabled(true);
      service.remember(USER_A, '/api/v1/dashboard', { balance: 1 });
    }).not.toThrow();
    // Sem armazenamento nada persiste: uma instância nova não herda a opção ligada.
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: OFFLINE_STORAGE, useValue: null }] });
    const another = TestBed.inject(OfflineAccessService);
    another.bindAccount(USER_A);
    expect(another.enabled()).toBe(false);
  });
  it('O2 — sem sessão a opção não liga: setEnabled fora de conta não tem efeito', () => {
    const service = setup();
    // Ninguém fez bindAccount: não há sessão, logo não há opção para ligar.
    service.setEnabled(true);
    expect(service.enabled()).toBe(false);
    expect(storage.getItem('finance-control.offline-open:anon')).toBeNull();
    expect(storage.length).toBe(0);
  });

  /**
   * M5 — a primeira guarda, exercitada sozinha (recomendação do parecer do #55).
   * A cópia existe no armazenamento, mas a preferência desta conta está desligada: `hasLocalData`
   * tem de responder pela preferência e não só pela presença do ficheiro.
   */
  it('M5 (guarda 1) — cópia no armazenamento com a preferência desligada não conta como dados locais', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    service.remember(USER_A, '/api/v1/dashboard', { balance: 10 });
    expect(service.hasLocalData(USER_A)).toBe(true);

    // Desliga só a preferência, deixando o ficheiro da cópia no armazenamento (como uma escrita
    // parcial ou uma versão anterior deixariam): outra sessão lê a mesma máquina.
    storage.setItem(`finance-control.offline-open:${USER_A}`, '0');
    // Nova instância do serviço sobre o MESMO armazenamento: é o que outra sessão do navegador vê.
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: OFFLINE_STORAGE, useValue: storage }] });
    const reread = TestBed.inject(OfflineAccessService);

    expect(reread.hasLocalData(USER_A), 'a preferência manda, não o ficheiro').toBe(false);
    expect(
      storage.getItem(`finance-control.offline-cache:${USER_A}`),
      'o ficheiro continua lá: é a preferência que recusa',
    ).not.toBeNull();
  });

  /**
   * M5 (guarda 2) — a segunda camada: mesmo com a preferência ligada, a identidade só é servida se
   * houver cópia desta conta. Sem dados, `localAccount` recusa embora a preferência esteja ligada.
   */
  it('M5 (guarda 2) — preferência ligada sem cópia de dados não devolve identidade local', () => {
    const service = setup();
    service.bindAccount(USER_A);
    service.setEnabled(true);
    // A identidade foi gravada (o perfil corre no arranque) mas os dados de leitura nunca chegaram.
    storage.setItem(
      `finance-control.offline-cache:identity:${USER_A}`,
      JSON.stringify({ displayName: 'Ana', email: 'ana@exemplo.com' }),
    );
    storage.setItem('finance-control.offline-stale:last-account', USER_A);

    expect(service.localAccount(), 'sem dados não abre com identidade a fingir de cópia').toBeNull();
  });
});
