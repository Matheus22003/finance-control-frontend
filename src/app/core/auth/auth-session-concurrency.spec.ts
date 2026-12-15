import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';

import { LoginResponse } from './auth.models';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';
import { authSessionInterceptor } from './auth-session.interceptor';

describe('AuthService with a shared rotating refresh cookie', () => {
  let firstTab: AuthService;
  let secondTab: AuthService;
  let http: HttpTestingController;
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
  const router = { navigate: vi.fn().mockResolvedValue(true) };
  const session = (token: string): LoginResponse => ({
    accessToken: token,
    tokenType: 'Bearer',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    user: { id: 'qa-user', email: 'qa@example.invalid', displayName: 'QA' },
  });

  // Separate service instances model tabs; the lock manager is shared by origin.
  // The HTTP responses model the BFF's one-use refresh rotation, without secrets.
  beforeEach(() => {
    let released: Promise<unknown> = Promise.resolve();
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: vi.fn(
          (
            name: string,
            options: { signal: AbortSignal },
            callback: (lock: unknown) => Promise<unknown>,
          ) => {
            const result = released.then(() => {
              if (options.signal.aborted) throw new DOMException('Aborted', 'AbortError');
              return callback({ name, mode: 'exclusive' });
            });
            released = result.catch(() => undefined);
            return result;
          },
        ),
      },
    });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, authSessionInterceptor])),
        provideHttpClientTesting(),
        { provide: Router, useValue: router },
      ],
    });
    router.navigate.mockClear();
    firstTab = TestBed.runInInjectionContext(() => new AuthService());
    secondTab = TestBed.runInInjectionContext(() => new AuthService());
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    firstTab.clearSession();
    secondTab.clearSession();
    try {
      http.verify();
    } finally {
      if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks);
      else Reflect.deleteProperty(navigator, 'locks');
      TestBed.resetTestingModule();
    }
  });

  async function settleLockQueue(): Promise<void> {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  }

  it('waits for the first rotation before sending the second tab refresh', async () => {
    const first = firstValueFrom(firstTab.refreshAccessToken());
    const second = firstValueFrom(secondTab.refreshAccessToken());
    await settleLockQueue();

    const simultaneous = http.match('/api/v1/auth/refresh');
    // Always finish captured requests, including on the unfixed implementation.
    for (const request of simultaneous) request.flush(session('first-access-token'));
    expect(simultaneous).toHaveLength(1);
    await first;
    await settleLockQueue();

    const next = http.expectOne('/api/v1/auth/refresh');
    expect(next.request.method).toBe('POST');
    expect(next.request.headers.has('Authorization')).toBe(false);
    next.flush(session('second-access-token'));
    await second;

    expect(firstTab.isAuthenticated()).toBe(true);
    expect(secondTab.isAuthenticated()).toBe(true);
    expect(firstTab.accessToken()).toBe('first-access-token');
    expect(secondTab.accessToken()).toBe('second-access-token');
  });

  it('releases the lock after a legitimate rejection and leaves both tabs anonymous', async () => {
    const first = firstTab.initialize();
    const second = secondTab.initialize();
    await settleLockQueue();

    const simultaneous = http.match('/api/v1/auth/refresh');
    for (const request of simultaneous) {
      request.flush({}, { status: 401, statusText: 'Unauthorized' });
    }
    expect(simultaneous).toHaveLength(1);
    await first;
    await settleLockQueue();
    http.expectOne('/api/v1/auth/refresh').flush({}, { status: 401, statusText: 'Unauthorized' });
    await second;

    expect(firstTab.isAuthenticated()).toBe(false);
    expect(secondTab.isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
  });

  it('does not let logout race another tab rotating the same cookie', async () => {
    const refresh = firstValueFrom(firstTab.refreshAccessToken());
    const logout = firstValueFrom(secondTab.logout());
    await settleLockQueue();

    http.expectNone('/api/v1/auth/logout');
    http.expectOne('/api/v1/auth/refresh').flush(session('renewed-access-token'));
    await refresh;
    await settleLockQueue();
    http.expectOne('/api/v1/auth/logout').flush(null);
    await logout;

    expect(secondTab.isAuthenticated()).toBe(false);
  });

  it('does not let login replace the cookie while another tab is rotating it', async () => {
    const refresh = firstValueFrom(firstTab.refreshAccessToken());
    const login = firstValueFrom(
      secondTab.login({ email: 'qa@example.invalid', password: 'example' }),
    );
    await settleLockQueue();

    http.expectNone('/api/v1/auth/login');
    http.expectOne('/api/v1/auth/refresh').flush(session('restored-access-token'));
    await refresh;
    await settleLockQueue();
    http.expectOne('/api/v1/auth/login').flush(session('login-access-token'));
    await login;

    expect(secondTab.accessToken()).toBe('login-access-token');
  });

  it('still shares one refresh among concurrent callers in the same tab', async () => {
    const first = firstValueFrom(firstTab.refreshAccessToken());
    const second = firstValueFrom(firstTab.refreshAccessToken());
    await settleLockQueue();
    http.expectOne('/api/v1/auth/refresh').flush(session('shared-access-token'));
    expect(await first).toEqual(await second);
    await settleLockQueue();
    http.expectNone('/api/v1/auth/refresh');
  });

  it('releases a rejected logout before authInterceptor refreshes and retries it', async () => {
    const logout = firstValueFrom(firstTab.logout());
    await settleLockQueue();
    http.expectOne('/api/v1/auth/logout').flush({}, { status: 401, statusText: 'Unauthorized' });
    await settleLockQueue();
    http.expectOne('/api/v1/auth/refresh').flush(session('retry-access-token'));
    await settleLockQueue();
    const retry = http.expectOne('/api/v1/auth/logout');
    expect(retry.request.headers.get('Authorization')).toBe('Bearer retry-access-token');
    retry.flush(null);
    await logout;
    expect(firstTab.isAuthenticated()).toBe(false);
  });

  it('preserves refresh rejection and redirects a protected 401 to login without retrying forever', async () => {
    const result = firstValueFrom(TestBed.inject(HttpClient).get('/api/v1/dashboard'));
    const failure = expect(result).rejects.toMatchObject({ status: 401 });
    http.expectOne('/api/v1/dashboard').flush({}, { status: 401, statusText: 'Unauthorized' });
    await settleLockQueue();
    http.expectOne('/api/v1/auth/refresh').flush({}, { status: 401, statusText: 'Unauthorized' });
    await failure;
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/dashboard');
    http.expectNone('/api/v1/auth/refresh');
  });

  it('does not lock ordinary API calls or send bearer tokens outside the BFF', async () => {
    const client = TestBed.inject(HttpClient);
    const dashboard = firstValueFrom(client.get('/api/v1/dashboard'));
    const external = firstValueFrom(client.get('https://example.invalid/public'));
    http.expectOne('/api/v1/dashboard').flush({});
    const outside = http.expectOne('https://example.invalid/public');
    expect(outside.request.headers.has('Authorization')).toBe(false);
    outside.flush({});
    await Promise.all([dashboard, external]);
    expect(navigator.locks.request).not.toHaveBeenCalled();
  });

  it('keeps the existing cookie flow when Web Locks is unavailable', async () => {
    Reflect.deleteProperty(navigator, 'locks');
    const initialization = firstTab.initialize();
    http.expectOne('/api/v1/auth/refresh').flush(session('fallback-access-token'));
    await initialization;
    expect(firstTab.accessToken()).toBe('fallback-access-token');
  });

  it('does not send an abandoned login after waiting for another tab to refresh', async () => {
    const refresh = firstValueFrom(firstTab.refreshAccessToken());
    const login = secondTab.login({ email: 'qa@example.invalid', password: 'example' }).subscribe();
    await settleLockQueue();
    login.unsubscribe();
    http.expectOne('/api/v1/auth/refresh').flush(session('restored-access-token'));
    await refresh;
    await settleLockQueue();
    http.expectNone('/api/v1/auth/login');
    expect(secondTab.isAuthenticated()).toBe(false);
  });
});
