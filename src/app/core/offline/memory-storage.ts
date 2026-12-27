import { Provider } from '@angular/core';

import { OFFLINE_STORAGE } from './offline-storage';

/** localStorage em memória, para os testes não dependerem de um browser a sério. */
export class MemoryStorage implements Storage {
  private readonly items = new Map<string, string>();

  get length(): number {
    return this.items.size;
  }

  clear(): void {
    this.items.clear();
  }

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.items.delete(key);
  }

  setItem(key: string, value: string): void {
    this.items.set(key, String(value));
  }
}

/**
 * Devolve o storage e um provider de `DOCUMENT` para o teste **incluir** na sua própria
 * configuração. Não configura o módulo por si: dois `configureTestingModule` no mesmo teste
 * colidem com o TestBed do Angular.
 */
export function memoryStorageProvider(): { storage: MemoryStorage; provider: Provider } {
  const storage = new MemoryStorage();
  return {
    storage,
    provider: { provide: OFFLINE_STORAGE, useValue: storage },
  };
}
