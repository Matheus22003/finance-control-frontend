import { computed, inject, Injectable, signal } from '@angular/core';

import { OFFLINE_STORAGE } from './offline-storage';

/**
 * Preferência de "abrir sem rede com dados locais" (item 14).
 *
 * Vive no navegador, não na conta: é uma escolha do dispositivo, como o tema. Fica guardada por
 * utilizador (`:<userId>`) para que duas contas no mesmo navegador não herdem a escolha uma da outra.
 * Desligada por omissão (O1) e nunca acessível sem sessão (O2).
 */
const PREFERENCE_PREFIX = 'finance-control.offline-open:';
const CACHE_PREFIX = 'finance-control.offline-cache:';
const BADGE_PREFIX = 'finance-control.offline-stale:';

export interface OfflineSnapshot {
  userId: string;
  savedAt: string;
  values: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable({ providedIn: 'root' })
export class OfflineAccessService {
  private readonly storage = inject(OFFLINE_STORAGE);
  // userId de que esta sessão é dona; null enquanto não há sessão. A cache só é mostrada para este id.
  private readonly accountState = signal<string | null>(null);
  private readonly openWithoutNetwork = signal(false);
  private readonly staleSinceState = signal<string | null>(null);

  readonly enabled = this.openWithoutNetwork.asReadonly();
  readonly staleSince = this.staleSinceState.asReadonly();
  readonly isStale = computed(() => this.staleSinceState() !== null);

  /**
   * Chamado quando há sessão real (login, refresh com resposta, arranque offline autorizado).
   * Liga a preferência para ESTA conta, nunca para outra, e só se ela estiver ligada para este userId.
   */
  bindAccount(userId: string): void {
    this.accountState.set(userId);
    this.openWithoutNetwork.set(this.readPreference(userId));
  }

  /** Chamado ao terminar sessão e ao trocar de conta: desliga o estado em memória e sela a cache. */
  unbindAccount(): void {
    this.accountState.set(null);
    this.openWithoutNetwork.set(false);
    this.staleSinceState.set(null);
  }

  /** O utilizador liga ou desliga a opção nas configurações, já autenticado. */
  setEnabled(enabled: boolean): void {
    const userId = this.accountState();
    if (!userId) return;
    const storage = this.getStorage();
    try {
      storage?.setItem(`${PREFERENCE_PREFIX}${userId}`, enabled ? '1' : '0');
    } catch {
      // Sem storage a opção não persiste; o estado em memória ainda muda nesta sessão.
    }
    this.openWithoutNetwork.set(enabled);
    if (!enabled) this.purgeCache(userId);
  }

  /**
   * Guarda uma resposta de leitura bem-sucedida, por conta. Só guarda quando a opção está ligada:
   * com a opção desligada não se escreve nada no navegador (O4/O5).
   */
  remember(userId: string, key: string, value: unknown): void {
    if (!this.openWithoutNetwork() || this.accountState() !== userId) return;
    const snapshot = this.readSnapshot(userId) ?? {
      userId,
      savedAt: new Date().toISOString(),
      values: {},
    };
    snapshot.values[key] = value;
    snapshot.savedAt = new Date().toISOString();
    this.writeSnapshot(snapshot);
  }

  /** Devolve a resposta guardada para esta conta e esta chave, se existir. Nunca a de outra conta. */
  recall(userId: string, key: string): { value: unknown; savedAt: string } | null {
    if (!this.openWithoutNetwork() || this.accountState() !== userId) return null;
    const snapshot = this.readSnapshot(userId);
    if (!snapshot || !(key in snapshot.values)) return null;
    return { value: snapshot.values[key], savedAt: snapshot.savedAt };
  }

  /** Há dados locais desta conta para abrir sem rede? (usado no arranque para decidir a rota). */
  hasLocalData(userId: string): boolean {
    if (!this.readPreference(userId)) return false;
    const snapshot = this.readSnapshot(userId);
    return snapshot !== null && Object.keys(snapshot.values).length > 0;
  }

  /**
   * As chaves de que esta leitura depende estão **todas** guardadas? (item 14, B1-a)
   *
   * `hasLocalData` responde «existe alguma chave»; o painel precisa da pergunta contrária: um
   * `forkJoin` de nove pedidos falha inteiro se faltar um, e uma cópia parcial abria no aviso do
   * BFF em vez dos dados. Aqui a resposta é sobre as chaves concretas, com o mês já incluído.
   */
  hasCachedKeys(userId: string, keys: readonly string[]): boolean {
    if (!this.readPreference(userId) || this.accountState() !== userId) return false;
    const snapshot = this.readSnapshot(userId);
    return snapshot !== null && keys.every((key) => key in snapshot.values);
  }

  /**
   * Mês a que a cópia desta conta diz respeito: o mais recente entre os `YYYY-MM` presentes nas
   * chaves guardadas. Serve para abrir sem rede no mês que existe quando a data já mudou (B1-b) —
   * em vez de pedir o mês de hoje, que nunca foi guardado, e cair no aviso do BFF.
   */
  cachedMonth(userId: string): string | null {
    if (!this.readPreference(userId) || this.accountState() !== userId) return null;
    const snapshot = this.readSnapshot(userId);
    if (!snapshot) return null;
    const months = new Set<string>();
    for (const key of Object.keys(snapshot.values)) {
      const match = key.match(/\b(\d{4}-\d{2})\b/);
      if (match) months.add(match[1]);
    }
    return months.size ? [...months].sort().at(-1) ?? null : null;
  }

  /**
   * Regista quem foi a última conta autenticada neste navegador, mesmo que a opção esteja
   * desligada para ela. O arranque offline só abre a cópia da **última** conta autenticada: se
   * outra conta entrou depois (num computador partilhado), a cópia anterior deixa de abrir sozinha
   * (C6).
   */
  markActiveAccount(userId: string): void {
    try {
      this.getStorage()?.setItem(`${BADGE_PREFIX}last-account`, userId);
    } catch {
      // Sem armazenamento não há abertura offline; a sessão online não é afetada.
    }
  }

  /** Recupera a identidade mínima guardada para uma abertura offline: só depois de a opção ter sido ligada. */
  localAccount(): { userId: string; displayName: string; email: string } | null {
    const storage = this.getStorage();
    const userId = this.readLastAccountId();
    if (!userId || !storage) return null;
    try {
      const raw = storage.getItem(`${CACHE_PREFIX}identity:${userId}`);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) return null;
      const { displayName, email } = parsed;
      if (typeof displayName !== 'string' || typeof email !== 'string') return null;
      if (!this.readPreference(userId) || !this.hasLocalData(userId)) return null;
      return { userId, displayName, email };
    } catch {
      return null;
    }
  }

  saveLocalIdentity(userId: string, displayName: string, email: string): void {
    if (!this.openWithoutNetwork() || this.accountState() !== userId) return;
    const storage = this.getStorage();
    try {
      storage?.setItem(
        `${CACHE_PREFIX}identity:${userId}`,
        JSON.stringify({ displayName, email, savedAt: new Date().toISOString() }),
      );
      storage?.setItem(`${BADGE_PREFIX}last-account`, userId);
    } catch {
      // Sem espaço/quota: a abertura offline não fica disponível, mas a sessão online não é afetada.
    }
  }

  /** Quando esta conta sincronizou pela última vez (data que o selo mostra). */
  lastSavedAt(userId: string): string | null {
    return this.readSnapshot(userId)?.savedAt ?? null;
  }

  /** Marca que os dados mostrados são locais e de quando (o selo da C2). */
  markStale(savedAt: string): void {
    this.staleSinceState.set(savedAt);
  }

  clearStale(): void {
    this.staleSinceState.set(null);
  }

  /** Limpa tudo o que esta opção guardou para a conta: preferência, cache e identidade (O4/O5). */
  purgeAccount(userId: string): void {
    const storage = this.getStorage();
    try {
      storage?.removeItem(`${PREFERENCE_PREFIX}${userId}`);
      storage?.removeItem(`${CACHE_PREFIX}${userId}`);
      storage?.removeItem(`${CACHE_PREFIX}identity:${userId}`);
      if (this.readLastAccountId() === userId) storage?.removeItem(`${BADGE_PREFIX}last-account`);
    } catch {
      // best effort
    }
    if (this.accountState() === userId) this.openWithoutNetwork.set(false);
    this.staleSinceState.set(null);
  }

  /**
   * O servidor recusou a sessão (401) no arranque: a cópia local da última conta guardada deixa
   * de poder abrir sem rede. Sem isto, uma sessão revogada voltaria a abrir offline no arranque
   * seguinte, que é o contorno que a C3/M7 proíbe.
   */
  purgeLocalAccount(): void {
    const userId = this.readLastAccountId();
    if (userId) this.purgeAccount(userId);
  }

  private purgeCache(userId: string): void {
    const storage = this.getStorage();
    try {
      storage?.removeItem(`${CACHE_PREFIX}${userId}`);
      storage?.removeItem(`${CACHE_PREFIX}identity:${userId}`);
      if (this.readLastAccountId() === userId) storage?.removeItem(`${BADGE_PREFIX}last-account`);
    } catch {
      // best effort
    }
    this.clearStale();
  }

  private readLastAccountId(): string | null {
    return this.getStorage()?.getItem(`${BADGE_PREFIX}last-account`) ?? null;
  }

  private readPreference(userId: string): boolean {
    return this.getStorage()?.getItem(`${PREFERENCE_PREFIX}${userId}`) === '1';
  }

  private readSnapshot(userId: string): OfflineSnapshot | null {
    const raw = this.getStorage()?.getItem(`${CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed) || parsed['userId'] !== userId) return null;
      const values = parsed['values'];
      const savedAt = parsed['savedAt'];
      if (!isRecord(values) || typeof savedAt !== 'string') return null;
      return { userId, savedAt, values };
    } catch {
      return null;
    }
  }

  private writeSnapshot(snapshot: OfflineSnapshot): void {
    try {
      this.getStorage()?.setItem(`${CACHE_PREFIX}${snapshot.userId}`, JSON.stringify(snapshot));
    } catch {
      // Quota cheia: mantém-se o que já estava; a abertura offline degrada, o online não.
    }
  }

  private getStorage(): Storage | null {
    return this.storage;
  }
}
