import { InjectionToken } from '@angular/core';

/**
 * Onde os dados locais do item 14 vivem. Um token, e não `localStorage` directo, para os testes
 * poderem usar um armazenamento em memória sem substituir o `DOCUMENT` (o renderer do Angular
 * precisa do documento a sério para criar componentes).
 */
export const OFFLINE_STORAGE = new InjectionToken<Storage | null>('OFFLINE_STORAGE', {
  providedIn: 'root',
  factory: () => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  },
});
