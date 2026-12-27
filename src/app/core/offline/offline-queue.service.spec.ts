import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { MemoryStorage, memoryStorageProvider } from './memory-storage';
import { newIdempotencyKey, OfflineQueueService } from './offline-queue.service';

const USER = 'user-a';
const OTHER = 'user-b';

describe('OfflineQueueService (item 14, C4)', () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    TestBed.resetTestingModule();
    const memory = memoryStorageProvider();
    storage = memory.storage;
    TestBed.configureTestingModule({ providers: [memory.provider] });
  });

  function service(): OfflineQueueService {
    return TestBed.inject(OfflineQueueService);
  }

  it('guarda pela ordem de criação e devolve a fila em leitura', () => {
    const queue = service();
    const first = queue.add(USER, '/api/v1/finance/incomes', { amount: 1 });
    const second = queue.add(USER, '/api/v1/finance/expenses', { amount: 2 });

    expect(queue.read(USER).map((entry) => entry.id)).toEqual([first.id, second.id]);
    expect(queue.pending()).toBe(2);
  });

  it('remove uma entrada confirmada sem reordenar as restantes', () => {
    const queue = service();
    const first = queue.add(USER, '/api/v1/finance/incomes', { amount: 1 });
    const second = queue.add(USER, '/api/v1/finance/incomes', { amount: 2 });
    const third = queue.add(USER, '/api/v1/finance/incomes', { amount: 3 });

    queue.remove(USER, second.id);

    expect(queue.read(USER).map((entry) => entry.id)).toEqual([first.id, third.id]);
    queue.refresh(USER);
    expect(queue.pending()).toBe(2);
  });

  it('a chave de idempotência viaja com a entrada e é a mesma na fila', () => {
    const queue = service();
    const key = newIdempotencyKey();
    const entry = queue.add(USER, '/api/v1/finance/expenses', { amount: 4 }, key);
    expect(entry.id).toBe(key);
    expect(queue.read(USER)[0].id).toBe(key);
  });

  it('a fila é por conta: a B não vê a fila da A', () => {
    const queue = service();
    queue.add(USER, '/api/v1/finance/incomes', { amount: 1 });
    expect(queue.read(OTHER)).toEqual([]);
    queue.refresh(OTHER);
    expect(queue.pending()).toBe(0);
  });

  it('newIdempotencyKey gera valores distintos no formato UUID', () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('não perde a fila quando o conteúdo guardado é inválido, devolve vazio em vez de rebentar', () => {
    const queue = service();
    storage.setItem(`finance-control.offline-queue:${USER}`, '{nao e json');
    expect(queue.read(USER)).toEqual([]);
  });
});
