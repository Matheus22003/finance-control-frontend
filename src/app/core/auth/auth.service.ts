import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import {
  catchError,
  defer,
  finalize,
  Observable,
  of,
  retry,
  shareReplay,
  tap,
  throwError,
  timeout,
  TimeoutError,
  timer,
} from 'rxjs';

import {
  ChangePasswordRequest,
  ConfirmEmailRequest,
  ConfirmEmailChangeRequest,
  DeviceSession,
  LoginRequest,
  LoginResponse,
  RegistrationResponse,
  RegisterRequest,
  ResetPasswordRequest,
} from './auth.models';

const LEGACY_SESSION_KEY = 'finance-control.session';
export const REFRESH_TIMEOUT_MS = 10_000;
// Boot budget for the whole refresh sequence (attempts and waits included), so a dead path costs seconds, not 3 x timeout.
export const REFRESH_BOOT_BUDGET_MS = 8_000;
// Waits before the first and second boot retries, both well inside the BFF refresh reuse grace window.
export const REFRESH_RETRY_DELAYS_MS = [400, 1_200] as const;

// Only a failure without any HTTP response is retried; an HTTP answer (401, 4xx, 5xx) is the server's verdict.
function isRefreshWithoutHttpResponse(error: unknown): boolean {
  if (error instanceof TimeoutError) return true;
  return error instanceof HttpErrorResponse && error.status === 0;
}

// Single diagnostic line: error name/message and status 0 only, never tokens, cookies, e-mails or URLs.
function warnRefreshWithoutHttpResponse(error: unknown): void {
  const cause = error instanceof HttpErrorResponse ? error.error : error;
  const name = cause instanceof Error ? cause.name : 'UnknownError';
  const message = cause instanceof Error ? cause.message : '';
  console.warn('[auth] refresh de arranque sem resposta HTTP', { name, message, status: 0 });
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly sessionState = signal<LoginResponse | null>(null);
  private refreshRequest?: Observable<LoginResponse>;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  readonly session = this.sessionState.asReadonly();
  readonly isAuthenticated = computed(() => this.sessionState() !== null);
  readonly userEmail = computed(() => this.sessionState()?.user.email ?? '');
  readonly userDisplayName = computed(() => this.sessionState()?.user.displayName ?? 'Minha conta');

  constructor() {
    window.localStorage?.removeItem(LEGACY_SESSION_KEY);
    window.sessionStorage?.removeItem(LEGACY_SESSION_KEY);
  }

  initialize(timeoutMs = REFRESH_TIMEOUT_MS): Promise<void> {
    return new Promise((resolve) => {
      const deadline = Date.now() + REFRESH_BOOT_BUDGET_MS;
      let attempt = 0;
      let warned = false;
      defer(() => {
        // Each attempt gets an equal share of what is left of the boot budget, capped by the caller's timeout.
        const attemptsLeft = REFRESH_RETRY_DELAYS_MS.length + 1 - attempt++;
        const attemptTimeoutMs = Math.min(
          timeoutMs,
          Math.max(1, Math.floor((deadline - Date.now()) / attemptsLeft)),
        );
        return this.refreshAccessToken(attemptTimeoutMs);
      })
        .pipe(
          tap({
            error: (error: unknown) => {
              if (!warned && isRefreshWithoutHttpResponse(error)) {
                warned = true;
                warnRefreshWithoutHttpResponse(error);
              }
            },
          }),
          retry({
            count: REFRESH_RETRY_DELAYS_MS.length,
            delay: (error: unknown, retryCount: number) => {
              const waitMs = REFRESH_RETRY_DELAYS_MS[retryCount - 1];
              if (!isRefreshWithoutHttpResponse(error) || Date.now() + waitMs >= deadline) {
                return throwError(() => error);
              }
              return timer(waitMs);
            },
          }),
          catchError(() => of(null)),
        )
        .subscribe({ complete: resolve });
    });
  }

  login(credentials: LoginRequest): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>('/api/v1/auth/login', credentials)
      .pipe(tap((session) => this.setSession(session)));
  }

  register(request: RegisterRequest): Observable<RegistrationResponse> {
    return this.http.post<RegistrationResponse>('/api/v1/auth/register', request);
  }

  confirmEmail(request: ConfirmEmailRequest): Observable<void> {
    return this.http.post<void>('/api/v1/auth/confirm-email', request);
  }

  confirmEmailChange(request: ConfirmEmailChangeRequest): Observable<void> {
    return this.http
      .post<void>('/api/v1/auth/confirm-email-change', request)
      .pipe(tap(() => this.clearSession()));
  }

  resendConfirmation(email: string): Observable<void> {
    return this.http.post<void>('/api/v1/auth/resend-confirmation', { email });
  }

  forgotPassword(email: string): Observable<void> {
    return this.http.post<void>('/api/v1/auth/forgot-password', { email });
  }

  resetPassword(request: ResetPasswordRequest): Observable<void> {
    return this.http.post<void>('/api/v1/auth/reset-password', request);
  }

  changePassword(request: ChangePasswordRequest): Observable<void> {
    return this.http
      .post<void>('/api/v1/auth/change-password', request)
      .pipe(tap(() => this.clearSession()));
  }

  refreshAccessToken(timeoutMs = REFRESH_TIMEOUT_MS): Observable<LoginResponse> {
    if (!this.refreshRequest) {
      this.refreshRequest = this.http.post<LoginResponse>('/api/v1/auth/refresh', {}).pipe(
        timeout({ first: timeoutMs }),
        tap((session) => this.setSession(session)),
        finalize(() => (this.refreshRequest = undefined)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.refreshRequest;
  }

  logout(): Observable<void> {
    return this.http
      .post<void>('/api/v1/auth/logout', {})
      .pipe(finalize(() => this.clearSession()));
  }

  clearSession(): void {
    this.sessionState.set(null);
    this.clearRefreshTimer();
  }

  accessToken(): string | null {
    const session = this.sessionState();
    if (!session || new Date(session.expiresAt).getTime() <= Date.now()) return null;
    return session.accessToken;
  }

  updateCurrentUser(displayName: string, email?: string): void {
    this.sessionState.update((session) =>
      session
        ? {
            ...session,
            user: {
              ...session.user,
              displayName,
              email: email ?? session.user.email,
            },
          }
        : null,
    );
  }

  listSessions(): Observable<DeviceSession[]> {
    return this.http.get<DeviceSession[]>('/api/v1/auth/sessions');
  }

  revokeSession(id: string): Observable<void> {
    return this.http.delete<void>(`/api/v1/auth/sessions/${id}`);
  }

  private setSession(session: LoginResponse): void {
    this.sessionState.set(session);
    this.clearRefreshTimer();
    const refreshIn = new Date(session.expiresAt).getTime() - Date.now() - 30_000;
    this.refreshTimer = setTimeout(
      () =>
        this.refreshAccessToken()
          .pipe(catchError(() => of(null)))
          .subscribe(),
      Math.max(1_000, Math.min(refreshIn, 2_147_483_647)),
    );
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
  }
}
