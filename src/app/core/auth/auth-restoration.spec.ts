import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { ApplicationInitStatus, Component, inject, provideAppInitializer } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { lastValueFrom } from 'rxjs';
import { vi } from 'vitest';

import { anonymousGuard, authGuard } from './auth.guard';
import { authInterceptor } from './auth.interceptor';
import { authSessionInterceptor } from './auth-session.interceptor';
import { AuthService, REFRESH_RETRY_DELAYS_MS, REFRESH_TIMEOUT_MS } from './auth.service';

@Component({ template: '<h1>Login</h1>' })
class LoginStub {}

@Component({ template: '<h1>Protected route</h1>' })
class ProtectedStub {}

@Component({ template: '<h1>Confirm email</h1>' })
class ConfirmEmailStub {}

describe('session bootstrap and route restoration', () => {
  let http: HttpTestingController;
  let status: ApplicationInitStatus;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, authSessionInterceptor])),
        provideHttpClientTesting(),
        provideAppInitializer(() => inject(AuthService).initialize()),
        provideRouter([
          { path: 'login', component: LoginStub, canActivate: [anonymousGuard] },
          { path: 'dashboard', component: ProtectedStub, canActivate: [authGuard] },
          { path: 'finance', component: ProtectedStub, canActivate: [authGuard] },
        ]),
      ],
    });
    status = TestBed.inject(ApplicationInitStatus);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    TestBed.inject(AuthService).clearSession();
    http.verify();
  });

  function restoreSession(): void {
    http.expectOne('/api/v1/auth/refresh').flush({
      accessToken: 'restored-access-token',
      tokenType: 'Bearer',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      user: { id: 'qa-user', email: 'qa@example.invalid', displayName: 'QA' },
    });
  }

  it('keeps initialization pending until refresh completes, then preserves the requested route', async () => {
    expect(status.done).toBe(false);
    restoreSession();
    await status.donePromise;
    const harness = await RouterTestingHarness.create('/finance?month=2026-12');

    expect(status.done).toBe(true);
    expect(TestBed.inject(Router).url).toBe('/finance?month=2026-12');
    expect(harness.routeNativeElement?.textContent).toContain('Protected route');
  });

  it('finishes initialization on a legitimate 401 and renders login instead of a protected route', async () => {
    http.expectOne('/api/v1/auth/refresh').flush({}, { status: 401, statusText: 'Unauthorized' });
    await status.donePromise;
    const harness = await RouterTestingHarness.create('/finance');

    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(harness.routeNativeElement?.textContent).toContain('Login');
  });

  it('redirects an authenticated visit to login to the dashboard', async () => {
    restoreSession();
    await status.donePromise;
    const harness = await RouterTestingHarness.create('/login');

    expect(TestBed.inject(Router).url).toBe('/dashboard');
    expect(harness.routeNativeElement?.textContent).toContain('Protected route');
  });
});

describe('session bootstrap refresh resilience (UX-020b)', () => {
  // FetchBackend reports a rejected fetch as HttpErrorResponse(status 0) with the TypeError as its error.
  const networkFailure = () =>
    new TypeError('Failed to fetch') as unknown as ProgressEvent<EventTarget>;
  const failWithoutResponse = (request: TestRequest) => request.error(networkFailure());
  const sessionPayload = () => ({
    accessToken: 'restored-access-token',
    tokenType: 'Bearer',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    user: { id: 'qa-user', email: 'qa@example.invalid', displayName: 'QA' },
  });
  const [firstDelay, secondDelay] = REFRESH_RETRY_DELAYS_MS;

  let http: HttpTestingController;
  let status: ApplicationInitStatus;
  let warn: ReturnType<typeof vi.spyOn>;
  const originalVisibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');

  function setVisibility(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, authSessionInterceptor])),
        provideHttpClientTesting(),
        provideAppInitializer(() => inject(AuthService).initialize()),
        provideRouter([
          { path: 'login', component: LoginStub, canActivate: [anonymousGuard] },
          { path: 'finance', component: ProtectedStub, canActivate: [authGuard] },
          { path: 'confirm-email', component: ConfirmEmailStub },
        ]),
      ],
    });
    status = TestBed.inject(ApplicationInitStatus);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      TestBed.inject(AuthService).clearSession();
      TestBed.resetTestingModule();
    } finally {
      if (originalVisibility)
        Object.defineProperty(document, 'visibilityState', originalVisibility);
      else Reflect.deleteProperty(document, 'visibilityState');
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it('retries a refresh without HTTP response and restores the session on the second attempt', async () => {
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    expect(status.done).toBe(false);
    http.expectNone('/api/v1/auth/refresh');

    await vi.advanceTimersByTimeAsync(firstDelay);
    http.expectOne('/api/v1/auth/refresh').flush(sessionPayload());
    await status.donePromise;

    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
    expect(TestBed.inject(AuthService).accessToken()).toBe('restored-access-token');
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/finance');
    expect(harness.routeNativeElement?.textContent).toContain('Protected route');
    expect(warn).toHaveBeenCalledTimes(1);
    http.verify();
  });

  it('uses both retries and restores the session on the third attempt', async () => {
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(firstDelay);
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(secondDelay);
    http.expectOne('/api/v1/auth/refresh').flush(sessionPayload());
    await status.donePromise;

    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    http.verify();
  });

  it('gives up after exactly 3 POST (2 retries, 1.6 s of waits) and sends a protected route to login', async () => {
    const startedAt = Date.now();
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(firstDelay - 1);
    http.expectNone('/api/v1/auth/refresh');
    await vi.advanceTimersByTimeAsync(1);
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(secondDelay);
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await status.donePromise;
    const elapsed = Date.now() - startedAt;
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);

    expect(status.done).toBe(true);
    expect(elapsed).toBe(firstDelay + secondDelay);
    expect(firstDelay + secondDelay).toBeLessThanOrEqual(2_000);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(harness.routeNativeElement?.textContent).toContain('Login');
    expect(warn).toHaveBeenCalledTimes(1);
    http.verify();
  });

  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
    [429, 'Too Many Requests'],
    [503, 'Service Unavailable'],
  ])('does not retry when the refresh received HTTP %i', async (code, statusText) => {
    const startedAt = Date.now();
    http.expectOne('/api/v1/auth/refresh').flush({}, { status: code, statusText });
    await status.donePromise;
    const elapsed = Date.now() - startedAt;
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);

    expect(elapsed).toBe(0);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    expect(warn).not.toHaveBeenCalled();
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/login');
    http.verify();
  });

  // QA Release condition 3: a server slower than the old split windows (2.6 s / 2.4 s / 1.2 s) but well inside the
  // 10 s a single refresh always had must still restore the session. Coexists with the dead-path timeout test below.
  it('restores the session in /finance when the server answers the refresh after 3 000 ms', async () => {
    const startedAt = Date.now();
    const pending = http.expectOne('/api/v1/auth/refresh');

    await vi.advanceTimersByTimeAsync(2_999);
    expect(pending.cancelled).toBe(false);
    expect(status.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(pending.cancelled).toBe(false);
    pending.flush(sessionPayload());
    await status.donePromise;

    expect(Date.now() - startedAt).toBe(3_000);
    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
    expect(TestBed.inject(AuthService).accessToken()).toBe('restored-access-token');
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/finance');
    expect(harness.routeNativeElement?.textContent).toContain('Protected route');
    expect(warn).not.toHaveBeenCalled();
    http.expectNone('/api/v1/auth/refresh');
    http.verify();
  });

  it('restores the session when a retry answers 3 000 ms after it started', async () => {
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(firstDelay);
    const retry = http.expectOne('/api/v1/auth/refresh');

    // The first retry shares the remaining budget: (10 000 - 400 - 1 200) / 2 = 4 200 ms, enough for a 3 s server.
    await vi.advanceTimersByTimeAsync(3_000);
    expect(retry.cancelled).toBe(false);
    retry.flush(sessionPayload());
    await status.donePromise;

    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/finance');
    expect(harness.routeNativeElement?.textContent).toContain('Protected route');
    expect(warn).toHaveBeenCalledTimes(1);
    http.expectNone('/api/v1/auth/refresh');
    http.verify();
  });

  it('bounds the retries after the first failure to the 10 s boot budget', async () => {
    const startedAt = Date.now();
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));

    await vi.advanceTimersByTimeAsync(firstDelay - 1);
    http.expectNone('/api/v1/auth/refresh');
    await vi.advanceTimersByTimeAsync(1);
    const retry = http.expectOne('/api/v1/auth/refresh');
    expect(status.done).toBe(false);

    // First retry gets its share: (10 000 - 400 - 1 200) / 2 = 4 200 ms. Hanging there is a TimeoutError (never
    // retried), so there is no third POST and the boot gives up at 400 + 4 200 = 4 600 ms, inside the 10 s budget.
    await vi.advanceTimersByTimeAsync(4_199);
    expect(retry.cancelled).toBe(false);
    expect(status.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await status.donePromise;

    expect(retry.cancelled).toBe(true);
    expect(status.done).toBe(true);
    expect(Date.now() - startedAt).toBe(firstDelay + 4_200);
    expect(Date.now() - startedAt).toBeLessThanOrEqual(REFRESH_TIMEOUT_MS);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    http.expectNone('/api/v1/auth/refresh');
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/login');
    http.verify();
  });

  it('does not retry a timeout: one attempt is cancelled at REFRESH_TIMEOUT_MS and public routes mount', async () => {
    const startedAt = Date.now();
    const pending = http.expectOne('/api/v1/auth/refresh');
    expect(status.done).toBe(false);

    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS - 1);
    expect(pending.cancelled).toBe(false);
    expect(status.done).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await status.donePromise;

    expect(pending.cancelled).toBe(true);
    expect(status.done).toBe(true);
    expect(Date.now() - startedAt).toBe(REFRESH_TIMEOUT_MS);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.any(String), {
      name: 'TimeoutError',
      message: 'Timeout has occurred',
      status: 0,
    });
    http.expectNone('/api/v1/auth/refresh');

    const harness = await RouterTestingHarness.create('/confirm-email');
    expect(TestBed.inject(Router).url).toBe('/confirm-email');
    expect(harness.routeNativeElement?.textContent).toContain('Confirm email');
    http.verify();
  });

  it('does not reschedule when the document is hidden', async () => {
    setVisibility('hidden');
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await status.donePromise;
    const elapsed = Date.now();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);

    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    expect(warn).toHaveBeenCalledTimes(1);
    http.verify();
  });

  it('does not reschedule after pagehide', async () => {
    window.dispatchEvent(new Event('pagehide'));
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await status.donePromise;
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);

    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    expect(warn).toHaveBeenCalledTimes(1);
    http.verify();
  });

  // Passo 1.5 do reteste em produção (PARECER-RETESTE-UX020B-PASSO1.5-20261226.md): a guarda era avaliada só ao armar
  // a espera. Uma página que sai com a espera armada (pagehide) ou que é restaurada do bfcache não pode enviar o POST
  // da repetição. Os números 400, 1 200 e 100 ms estão escritos aqui de propósito, para prender o teste a latências reais.

  it('abandons the armed 400 ms wait when the page fires pagehide before it is fulfilled', async () => {
    const startedAt = Date.now();
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(100);
    expect(status.done).toBe(false);
    http.expectNone('/api/v1/auth/refresh');

    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(300);
    await status.donePromise;

    expect(Date.now() - startedAt).toBe(400);
    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    expect(warn).toHaveBeenCalledTimes(1);
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/login');
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    http.expectNone('/api/v1/auth/refresh');
    http.verify();
  });

  it('abandons the armed 1.2 s wait when the page fires pagehide before it is fulfilled', async () => {
    const startedAt = Date.now();
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(400);
    // The first retry leaves on time; its failure arms the 1 200 ms wait.
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(100);
    expect(status.done).toBe(false);
    http.expectNone('/api/v1/auth/refresh');

    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(1_100);
    await status.donePromise;

    expect(Date.now() - startedAt).toBe(1_600);
    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    expect(warn).toHaveBeenCalledTimes(1);
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/login');
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    http.expectNone('/api/v1/auth/refresh');
    http.verify();
  });

  it('abandons an armed wait when the page resumes from the back/forward cache (pageshow persisted)', async () => {
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(100);

    // A short stay in the back/forward cache: the wait is not late enough to be told apart by the clock, so only the
    // pageshow persisted=true flag stops it. The pagehide of the freeze may arrive later (measured in production).
    vi.setSystemTime(Date.now() + 50);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await vi.advanceTimersByTimeAsync(300);
    await status.donePromise;

    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    expect(warn).toHaveBeenCalledTimes(1);
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/login');
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    http.expectNone('/api/v1/auth/refresh');
    http.verify();
  });

  it('does not send the armed retry when the frozen timer resumes before the pageshow handler runs', async () => {
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(100);

    // The frozen timer resumes first: 5 400 ms have passed for a 400 ms wait, so the wait was suspended with the page.
    // No lifecycle event has arrived yet; the late clock alone already blocks the retry.
    vi.setSystemTime(Date.now() + 5_000);
    await vi.advanceTimersByTimeAsync(300);
    await status.donePromise;

    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    expect(warn).toHaveBeenCalledTimes(1);

    // The lifecycle handlers arrive late; there is nothing left to send.
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    http.expectNone('/api/v1/auth/refresh');
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/login');
    http.verify();
  });

  it('abandons an armed wait when the document becomes hidden before it is fulfilled', async () => {
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(100);
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(300);
    await status.donePromise;

    expect(status.done).toBe(true);
    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);
    http.expectNone('/api/v1/auth/refresh');
    expect(warn).toHaveBeenCalledTimes(1);
    http.verify();
  });

  it('keeps the armed retry after a pageshow that is not persisted', async () => {
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(100);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    await vi.advanceTimersByTimeAsync(300);
    http.expectOne('/api/v1/auth/refresh').flush(sessionPayload());
    await status.donePromise;

    expect(TestBed.inject(AuthService).isAuthenticated()).toBe(true);
    const harness = await RouterTestingHarness.create('/finance');
    expect(TestBed.inject(Router).url).toBe('/finance');
    expect(warn).toHaveBeenCalledTimes(1);
    http.expectNone('/api/v1/auth/refresh');
    http.verify();
  });

  it('shares the retry chain between two concurrent callers of refreshAccessToken', async () => {
    const auth = TestBed.inject(AuthService);
    const first = lastValueFrom(auth.refreshAccessToken());
    const second = lastValueFrom(auth.refreshAccessToken());
    expect(auth.refreshAccessToken()).toBe(auth.refreshAccessToken());
    expect(status.done).toBe(false);

    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(firstDelay);
    http.expectOne('/api/v1/auth/refresh').flush(sessionPayload());

    expect(await first).toEqual(await second);
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.accessToken()).toBe('restored-access-token');
    expect(warn).toHaveBeenCalledTimes(1);
    http.verify();
  });

  it('logs a single warning with the error name, message and status 0 and no sensitive data', async () => {
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(firstDelay);
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await vi.advanceTimersByTimeAsync(secondDelay);
    failWithoutResponse(http.expectOne('/api/v1/auth/refresh'));
    await status.donePromise;

    expect(warn).toHaveBeenCalledTimes(1);
    const [message, details] = warn.mock.calls[0];
    expect(details).toEqual({ name: 'TypeError', message: 'Failed to fetch', status: 0 });
    const logged = JSON.stringify([message, details]);
    for (const sensitive of ['token', 'cookie', 'qa@example.invalid', '/api/', '?', 'Bearer']) {
      expect(logged).not.toContain(sensitive);
    }
    http.verify();
  });
});
