import { inject, Injectable, signal } from '@angular/core';

import { OFFLINE_STORAGE } from './offline-storage';

/**
 * Fila de criações feitas sem rede (item 14, C4).
 *
 * Só entra aqui o que o BFF sabe deduplicar: `POST /api/v1/finance/incomes` e
 * `POST /api/v1/finance/expenses`, que aceitam `Idempotency-Key`. A chave é gerada **antes** da
 * primeira tentativa e viaja com a entrada, por isso um reenvio depois de uma resposta perdida
 * devolve o lançamento original em vez de criar outro.
 *
 * A fila é por conta (`:<userId>`), preserva a ordem de criação e nunca é apagada ao desligar a
 * opção de abrir sem rede nem ao terminar sessão: são operações do utilizador, não cache de leitura.
 */
const QUEUE_PREFIX = 'finance-control.offline-queue:';

export interface QueuedWrite {
  /** Identificador local da entrada; também é a `Idempotency-Key` enviada ao BFF. */
  id: string;
  url: string;
  body: unknown;
  createdAt: string;
}

function isQueuedWrite(value: unknown): value is QueuedWrite {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry['id'] === 'string' &&
    typeof entry['url'] === 'string' &&
    typeof entry['createdAt'] === 'string' &&
    'body' in entry
  );
}

export function newIdempotencyKey(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

@Injectable({ providedIn: 'root' })
export class OfflineQueueService {
  private readonly pendingState = signal<number>(0);
  private readonly storage = inject(OFFLINE_STORAGE);

  /** Quantas criações estão à espera de rede. O shell usa isto para dizer ao utilizador. */
  readonly pending = this.pendingState.asReadonly();

  add(userId: string, url: string, body: unknown, id = newIdempotencyKey()): QueuedWrite {
    const entry: QueuedWrite = { id, url, body, createdAt: new Date().toISOString() };
    const queue = [...this.read(userId), entry];
    this.write(userId, queue);
    this.refresh(userId);
    return entry;
  }

  /** Fila desta conta, pela ordem em que foi criada. */
  read(userId: string): QueuedWrite[] {
    const raw = this.getStorage()?.getItem(`${QUEUE_PREFIX}${userId}`);
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isQueuedWrite) : [];
    } catch {
      return [];
    }
  }

  /** Remove uma entrada já confirmada pelo servidor, mantendo a ordem das restantes. */
  remove(userId: string, id: string): void {
    this.write(
      userId,
      this.read(userId).filter((entry) => entry.id !== id),
    );
    this.refresh(userId);
  }

  clear(userId: string): void {
    try {
      this.getStorage()?.removeItem(`${QUEUE_PREFIX}${userId}`);
    } catch {
      // best effort
    }
    this.refresh(userId);
  }

  refresh(userId: string | null): void {
    this.pendingState.set(userId ? this.read(userId).length : 0);
  }

  private write(userId: string, queue: QueuedWrite[]): void {
    try {
      const storage = this.getStorage();
      if (queue.length === 0) storage?.removeItem(`${QUEUE_PREFIX}${userId}`);
      else storage?.setItem(`${QUEUE_PREFIX}${userId}`, JSON.stringify(queue));
    } catch {
      // Sem quota não há fila; a criação falha com o erro de rede, como sem a opção.
    }
  }

  private getStorage(): Storage | null {
    return this.storage;
  }
}
