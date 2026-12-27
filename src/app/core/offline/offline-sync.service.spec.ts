import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FinanceControlApiService } from '../api/finance-control-api.service';
import { AuthService } from '../auth/auth.service';
import { memoryStorageProvider } from './memory-storage';
import { OfflineAccessService } from './offline-access.service';
import { OfflineQueueService } from './offline-queue.service';
import { EXPENSE_CREATE_URL, INCOME_CREATE_URL, OfflineSyncService } from './offline-sync.service';

const USER = 'user-a';

describe('OfflineSyncService (item 14, C4/C5)', () => {
  const api = {
    createIncome: vi.fn(),
    createExpense: vi.fn(),
  };
  const auth = {
    session: vi.fn((): { user: { id: string } } | null => ({ user: { id: USER } })),
    accessToken: vi.fn((): string | null => 'token'),
  };
  const offline = { clearStale: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    api.createIncome.mockReturnValue(of({ id: 'created' }));
    api.createExpense.mockReturnValue(of({ id: 'created' }));
    TestBed.resetTestingModule();
    const memory = memoryStorageProvider();
    TestBed.configureTestingModule({
      providers: [
        memory.provider,
        { provide: FinanceControlApiService, useValue: api },
        { provide: AuthService, useValue: auth },
        { provide: OfflineAccessService, useValue: offline },
      ],
    });
  });

  function services(): { queue: OfflineQueueService; sync: OfflineSyncService } {
    return {
      queue: TestBed.inject(OfflineQueueService),
      sync: TestBed.inject(OfflineSyncService),
    };
  }

  it('C4 — envia pela ordem de criação e com a mesma chave de cada entrada', async () => {
    const { queue, sync } = services();
    queue.add(USER, INCOME_CREATE_URL, { amount: 1 }, 'key-1');
    queue.add(USER, EXPENSE_CREATE_URL, { amount: 2 }, 'key-2');
    queue.add(USER, INCOME_CREATE_URL, { amount: 3 }, 'key-3');

    const sent = await sync.sync();

    expect(sent).toBe(3);
    expect(api.createIncome.mock.calls.map((call) => call[1])).toEqual(['key-1', 'key-3']);
    expect(api.createExpense.mock.calls.map((call) => call[1])).toEqual(['key-2']);
    expect(queue.read(USER)).toEqual([]);
  });

  it('C4/M9 — um reenvio reutiliza a chave: não cria uma segunda vez', async () => {
    const { queue, sync } = services();
    queue.add(USER, INCOME_CREATE_URL, { amount: 10 }, 'fixed-key');

    await sync.sync();

    // O BFF devolve o original com Idempotent-Replayed: a mesma chave na chamada é o que o garante.
    expect(api.createIncome).toHaveBeenCalledTimes(1);
    expect(api.createIncome).toHaveBeenCalledWith({ amount: 10 }, 'fixed-key');
  });

  it('C4/M9 — uma falha não perde a fila: a entrada e as seguintes ficam, sem reordenar', async () => {
    const { queue, sync } = services();
    queue.add(USER, INCOME_CREATE_URL, { amount: 1 }, 'key-1');
    queue.add(USER, INCOME_CREATE_URL, { amount: 2 }, 'key-2');
    api.createIncome.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));

    const sent = await sync.sync();

    expect(sent).toBe(0);
    expect(queue.read(USER).map((entry) => entry.id)).toEqual(['key-1', 'key-2']);
    // Parou na primeira: a segunda nunca foi tentada fora de ordem.
    expect(api.createIncome).toHaveBeenCalledTimes(1);
  });

  it('um 409 de chave reutilizada pára a drenagem e mantém a entrada', async () => {
    const { queue, sync } = services();
    queue.add(USER, INCOME_CREATE_URL, { amount: 1 }, 'key-1');
    api.createIncome.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409 })));

    expect(await sync.sync()).toBe(0);
    expect(queue.read(USER)).toHaveLength(1);
  });

  it('C5 — o selo NÃO sai enquanto a fila ainda tiver o que enviar', async () => {
    const { queue, sync } = services();
    queue.add(USER, INCOME_CREATE_URL, { amount: 1 }, 'key-1');
    api.createIncome.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));

    await sync.sync();

    expect(offline.clearStale).not.toHaveBeenCalled();
  });

  it('C5 — quando a fila fica vazia, o selo de desatualizado sai', async () => {
    const { queue, sync } = services();
    queue.add(USER, INCOME_CREATE_URL, { amount: 1 }, 'key-1');
    await sync.sync();
    expect(offline.clearStale).toHaveBeenCalled();
  });

  it('não envia nada sem token válido (sessão offline não escreve)', async () => {
    const { queue, sync } = services();
    queue.add(USER, INCOME_CREATE_URL, { amount: 1 }, 'key-1');
    auth.accessToken.mockReturnValueOnce(null);

    expect(await sync.sync()).toBe(0);
    expect(api.createIncome).not.toHaveBeenCalled();
    expect(queue.read(USER)).toHaveLength(1);
  });
});
