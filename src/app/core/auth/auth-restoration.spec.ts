import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationInitStatus, Component, inject, provideAppInitializer } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';

import { anonymousGuard, authGuard } from './auth.guard';
import { authInterceptor } from './auth.interceptor';
import { authSessionInterceptor } from './auth-session.interceptor';
import { AuthService, REFRESH_TIMEOUT_MS } from './auth.service';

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

describe('session bootstrap timeout fallback', () => {
  it('finishes initialization and mounts public routes when refresh hangs beyond REFRESH_TIMEOUT_MS', async () => {
    vi.useFakeTimers();
    TestBed.resetTestingModule();
    try {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(withInterceptors([authInterceptor, authSessionInterceptor])),
          provideHttpClientTesting(),
          provideAppInitializer(() => inject(AuthService).initialize()),
          provideRouter([
            { path: 'confirm-email', component: ConfirmEmailStub },
            { path: 'login', component: LoginStub, canActivate: [anonymousGuard] },
          ]),
        ],
      });
      const status = TestBed.inject(ApplicationInitStatus);
      const http = TestBed.inject(HttpTestingController);

      const pending = http.expectOne('/api/v1/auth/refresh');
      expect(status.done).toBe(false);

      await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
      await status.donePromise;

      expect(pending.cancelled).toBe(true);
      expect(status.done).toBe(true);
      expect(TestBed.inject(AuthService).isAuthenticated()).toBe(false);

      const harness = await RouterTestingHarness.create('/confirm-email');
      expect(TestBed.inject(Router).url).toBe('/confirm-email');
      expect(harness.routeNativeElement?.textContent).toContain('Confirm email');

      TestBed.inject(AuthService).clearSession();
      http.verify();
    } finally {
      vi.useRealTimers();
    }
  });
});
