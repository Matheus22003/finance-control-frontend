import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TestRequest } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MemoryStorage, memoryStorageProvider } from '../offline/memory-storage';
import { OfflineAccessService } from '../offline/offline-access.service';
import { OfflineQueueService } from '../offline/offline-queue.service';

import { LoginResponse } from './auth.models';
import { AuthService, REFRESH_TIMEOUT_MS } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;
  const response: LoginResponse = {
    accessToken: 'signed-jwt',
    tokenType: 'Bearer',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    user: { id: 'user-id', email: 'demo@financecontrol.local', displayName: 'Conta demo' },
  };

  let storage: MemoryStorage;

  beforeEach(() => {
    TestBed.resetTestingModule();
    const memory = memoryStorageProvider();
    storage = memory.storage;
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), memory.provider],
    });
    service = TestBed.inject(AuthService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    service.clearSession();
    httpTesting.verify();
  });

  it('keeps the access token only in memory after login', () => {
    service.login({ email: 'demo@financecontrol.local', password: 'ChangeMe123!' }).subscribe();
    const request = httpTesting.expectOne('/api/v1/auth/login');
    expect(request.request.method).toBe('POST');
    request.flush(response);

    expect(service.isAuthenticated()).toBe(true);
    expect(service.accessToken()).toBe('signed-jwt');
    expect(service.userEmail()).toBe('demo@financecontrol.local');
    expect(window.localStorage?.getItem('finance-control.session') ?? null).toBeNull();
  });

  it('restores the session through the refresh cookie', async () => {
    const initialization = service.initialize();
    const request = httpTesting.expectOne('/api/v1/auth/refresh');
    expect(request.request.method).toBe('POST');
    request.flush(response);
    await initialization;
    expect(service.isAuthenticated()).toBe(true);
  });

  it('registers without creating a session before email confirmation', () => {
    service.register({
      displayName: 'Nova conta',
      email: 'new@example.com',
      password: 'NewPassword123!',
    }).subscribe();
    const request = httpTesting.expectOne('/api/v1/auth/register');
    expect(request.request.method).toBe('POST');
    request.flush({ email: 'new@example.com', message: 'Check your email.' });
    expect(service.isAuthenticated()).toBe(false);
  });

  it('confirms email through the public confirmation endpoint', () => {
    service.confirmEmail({ userId: 'user-id', token: 'encoded-token' }).subscribe();
    const request = httpTesting.expectOne('/api/v1/auth/confirm-email');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ userId: 'user-id', token: 'encoded-token' });
    request.flush(null);
  });

  it('continues anonymously when no refresh session exists', async () => {
    const initialization = service.initialize();
    httpTesting.expectOne('/api/v1/auth/refresh').flush({}, { status: 401, statusText: 'Unauthorized' });
    await initialization;
    expect(service.isAuthenticated()).toBe(false);
  });

  it('calls server logout and clears memory', () => {
    service.login({ email: 'demo@financecontrol.local', password: 'ChangeMe123!' }).subscribe();
    httpTesting.expectOne('/api/v1/auth/login').flush(response);
    service.logout().subscribe();
    const logout = httpTesting.expectOne('/api/v1/auth/logout');
    logout.flush(null);
    expect(service.isAuthenticated()).toBe(false);
  });

  describe('item 14 — abrir sem rede (C1/C3/O5)', () => {
    function seedLocalCopy(): OfflineAccessService {
      // Uma sessão online que ligou a opção e guardou dados desta conta.
      const offline: OfflineAccessService = TestBed.inject(OfflineAccessService);
      offline.bindAccount('user-id');
      offline.setEnabled(true);
      offline.remember('user-id', '/api/v1/dashboard', { balance: 1 });
      offline.saveLocalIdentity('user-id', 'Conta demo', 'demo@financecontrol.local');
      offline.unbindAccount();
      return offline;
    }

    /** Arranque sem rede: as três tentativas (a primeira e as duas com espera) falham sem resposta. */
    async function failBootWithoutNetwork(): Promise<void> {
      const fail = (request: TestRequest): void =>
        request.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
      fail(httpTesting.expectOne('/api/v1/auth/refresh'));
      await vi.advanceTimersByTimeAsync(400);
      fail(httpTesting.expectOne('/api/v1/auth/refresh'));
      await vi.advanceTimersByTimeAsync(1_200);
      fail(httpTesting.expectOne('/api/v1/auth/refresh'));
      await vi.advanceTimersByTimeAsync(0);
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('C1 — opção desligada: falha de rede no arranque não abre nada, fica o login', async () => {
      const initialization = service.initialize();
      await failBootWithoutNetwork();
      await initialization;
      expect(service.isAuthenticated()).toBe(false);
      expect(service.isOffline()).toBe(false);
    });

    it('C1 — opção ligada mas sem cópia local: também pede login', async () => {
      const offline: OfflineAccessService = TestBed.inject(OfflineAccessService);
      offline.bindAccount('user-id');
      offline.setEnabled(true);
      offline.unbindAccount();
      const initialization = service.initialize();
      await failBootWithoutNetwork();
      await initialization;
      expect(service.isAuthenticated()).toBe(false);
    });

    it('C2 — opção ligada com cópia local: abre uma sessão offline com selo', async () => {
      seedLocalCopy();
      const initialization = service.initialize();
      await failBootWithoutNetwork();
      await initialization;

      expect(service.isAuthenticated()).toBe(true);
      expect(service.isOffline()).toBe(true);
      expect(service.accessToken()).toBeNull();
      const offline: OfflineAccessService = TestBed.inject(OfflineAccessService);
      expect(offline.isStale()).toBe(true);
    });

    it('C3/M7 — o servidor a recusar (401) fecha a sessão, mesmo com cópia local', async () => {
      seedLocalCopy();
      const initialization = service.initialize();
      httpTesting
        .expectOne('/api/v1/auth/refresh')
        .flush({}, { status: 401, statusText: 'Unauthorized' });
      await initialization;

      expect(service.isAuthenticated()).toBe(false);
      expect(service.isOffline()).toBe(false);
    });

    it('C3/M7 — 401 no arranque apaga a cópia local: o arranque offline seguinte já não abre', async () => {
      seedLocalCopy();
      const offline: OfflineAccessService = TestBed.inject(OfflineAccessService);
      const first = service.initialize();
      httpTesting
        .expectOne('/api/v1/auth/refresh')
        .flush({}, { status: 401, statusText: 'Unauthorized' });
      await first;

      expect(service.isAuthenticated()).toBe(false);
      expect(offline.hasLocalData('user-id')).toBe(false);
      expect(offline.localAccount()).toBeNull();
      expect(storage.getItem('finance-control.offline-open:user-id')).toBeNull();
      expect(storage.getItem('finance-control.offline-cache:user-id')).toBeNull();

      // Sessão revogada não se transforma em abertura offline no arranque seguinte (M7).
      const second = service.initialize();
      await failBootWithoutNetwork();
      await second;
      expect(service.isAuthenticated()).toBe(false);
      expect(service.isOffline()).toBe(false);
    });

    it('C2 — refresh sem resposta dentro do prazo também é «não falei com o servidor»: abre com selo', async () => {
      seedLocalCopy();
      const initialization = service.initialize();
      httpTesting.expectOne('/api/v1/auth/refresh');
      await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
      await initialization;

      expect(service.isAuthenticated()).toBe(true);
      expect(service.isOffline()).toBe(true);
      expect(TestBed.inject(OfflineAccessService).isStale()).toBe(true);
    });

    it('C3/M7 — de uma sessão offline, o servidor a recusar (401) termina em login', async () => {
      seedLocalCopy();
      const initialization = service.initialize();
      await failBootWithoutNetwork();
      await initialization;
      expect(service.isOffline()).toBe(true);

      const outcome = { value: 'pending' as unknown };
      service.reconnect().subscribe((value) => (outcome.value = value ?? 'null'));
      httpTesting
        .expectOne('/api/v1/auth/refresh')
        .flush({}, { status: 401, statusText: 'Unauthorized' });
      await vi.advanceTimersByTimeAsync(0);

      expect(outcome.value).not.toBe('pending');
      expect(service.isAuthenticated()).toBe(false);
    });

    it('O5 — terminar sessão apaga os dados locais daquela conta e mantém a fila para o próximo login', () => {
      const offline: OfflineAccessService = TestBed.inject(OfflineAccessService);
      const queue: OfflineQueueService = TestBed.inject(OfflineQueueService);
      service.login({ email: 'demo@financecontrol.local', password: 'ChangeMe123!' }).subscribe();
      httpTesting.expectOne('/api/v1/auth/login').flush(response);
      offline.setEnabled(true);
      offline.remember('user-id', '/api/v1/dashboard', { balance: 9 });
      offline.saveLocalIdentity('user-id', 'Conta demo', 'demo@financecontrol.local');
      const pending = queue.add('user-id', '/api/v1/finance/expenses', {
        description: 'Mercado offline',
        amount: 12.5,
        transactionDate: '2026-12-27',
        category: 'OTHER',
      });
      expect(queue.pending()).toBe(1);

      service.clearSession();

      expect(offline.enabled()).toBe(false);
      expect(offline.hasLocalData('user-id')).toBe(false);
      expect(offline.localAccount()).toBeNull();
      // A fila não é rasto da sessão: são lançamentos do utilizador, e sobrevivem (O4/O5).
      expect(queue.read('user-id').map((entry) => entry.id)).toEqual([pending.id]);
      expect(queue.pending()).toBe(0);

      // No login seguinte a mesma entrada volta a estar à espera e é enviada com a mesma chave.
      service.login({ email: 'demo@financecontrol.local', password: 'ChangeMe123!' }).subscribe();
      httpTesting.expectOne('/api/v1/auth/login').flush(response);
      expect(queue.pending()).toBe(1);
      expect(queue.read('user-id')[0].id).toBe(pending.id);
      expect(queue.read('user-id')[0].body).toEqual(pending.body);
    });

    it('C1/M5 — dados locais sem a opção ligada não abrem nada (escrita parcial ou de versão antiga)', async () => {
      // Estado que a app actual nunca cria, mas um build antigo ou uma escrita interrompida pode deixar:
      // cache e identidade desta conta no navegador, e nenhuma preferência ligada.
      const identity = JSON.stringify({ displayName: 'Ana', email: 'ana@exemplo.com' });
      storage.setItem(
        'finance-control.offline-cache:user-id',
        JSON.stringify({
          userId: 'user-id',
          savedAt: '2026-12-27T09:00:00.000Z',
          values: { '/api/v1/dashboard': { balance: 1 } },
        }),
      );
      storage.setItem('finance-control.offline-cache:identity:user-id', identity);
      storage.setItem('finance-control.offline-stale:last-account', 'user-id');

      const initialization = service.initialize();
      await failBootWithoutNetwork();
      await initialization;

      expect(service.isAuthenticated()).toBe(false);
      expect(service.isOffline()).toBe(false);
    });

    it('C2/C5 — sem rede a voltar, a sessão local mantém-se e o selo fica', async () => {
      seedLocalCopy();
      const initialization = service.initialize();
      await failBootWithoutNetwork();
      await initialization;
      expect(service.isOffline()).toBe(true);

      const offline: OfflineAccessService = TestBed.inject(OfflineAccessService);
      let outcome = 'pending';
      service.reconnect().subscribe(() => (outcome = 'done'));
      await failBootWithoutNetwork();
      await vi.advanceTimersByTimeAsync(0);

      expect(outcome).toBe('done');
      expect(service.isOffline()).toBe(true);
      expect(offline.isStale()).toBe(true);
    });

    it('C2/C5 — de volta a rede, a sessão local troca por uma real e o selo sai', async () => {
      seedLocalCopy();
      const initialization = service.initialize();
      await failBootWithoutNetwork();
      await initialization;
      const offline: OfflineAccessService = TestBed.inject(OfflineAccessService);
      expect(offline.isStale()).toBe(true);

      let outcome: LoginResponse | null | 'pending' = 'pending';
      service.reconnect().subscribe((value) => (outcome = value ?? null));
      httpTesting.expectOne('/api/v1/auth/refresh').flush(response);
      await vi.advanceTimersByTimeAsync(0);

      expect(service.isOffline()).toBe(false);
      expect(service.accessToken()).toBe('signed-jwt');
      expect(offline.isStale()).toBe(false);
      expect(outcome).not.toBe('pending');
    });

    it('C6 — outra conta que entra depois no mesmo navegador não herda a abertura offline da A', async () => {
      seedLocalCopy();
      // A não terminou sessão (separador fechado); B entra com a conta dela, com a opção desligada.
      const other: LoginResponse = {
        ...response,
        accessToken: 'signed-jwt-b',
        user: { id: 'user-b', email: 'bia@financecontrol.local', displayName: 'Conta B' },
      };
      service.login({ email: 'bia@financecontrol.local', password: 'ChangeMe123!' }).subscribe();
      httpTesting.expectOne('/api/v1/auth/login').flush(other);
      service.clearSession();

      // A cópia da A continua no localStorage, mas o arranque offline é da última conta (B).
      expect(storage.getItem('finance-control.offline-cache:user-id')).not.toBeNull();
      const initialization = service.initialize();
      await failBootWithoutNetwork();
      await initialization;

      expect(service.isAuthenticated()).toBe(false);
      expect(service.isOffline()).toBe(false);
      expect(service.session()).toBeNull();
    });

    it('C4 — sessão real com token expirado: reconnect renova antes de a fila poder sair', async () => {
      const expired: LoginResponse = {
        ...response,
        expiresAt: new Date(Date.now() - 1_000).toISOString(),
      };
      service.login({ email: 'demo@financecontrol.local', password: 'ChangeMe123!' }).subscribe();
      httpTesting.expectOne('/api/v1/auth/login').flush(expired);
      expect(service.accessToken()).toBeNull();

      let outcome: LoginResponse | null | 'pending' = 'pending';
      service.reconnect().subscribe((value) => (outcome = value ?? null));
      httpTesting.expectOne('/api/v1/auth/refresh').flush(response);
      await vi.advanceTimersByTimeAsync(0);

      expect(outcome).not.toBe('pending');
      expect(service.accessToken()).toBe('signed-jwt');
      expect(service.isAuthenticated()).toBe(true);
    });

    it('C4 — sessão real com token válido: reconnect não pede refresh nenhum', async () => {
      service.login({ email: 'demo@financecontrol.local', password: 'ChangeMe123!' }).subscribe();
      httpTesting.expectOne('/api/v1/auth/login').flush(response);

      let outcome: LoginResponse | null | 'pending' = 'pending';
      service.reconnect().subscribe((value) => (outcome = value ?? null));
      await vi.advanceTimersByTimeAsync(0);

      expect(outcome).toBeNull();
      expect(service.accessToken()).toBe('signed-jwt');
    });
  });
});
