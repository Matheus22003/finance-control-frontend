import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import {
  catchError,
  defer,
  finalize,
  mergeMap,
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
import { OfflineAccessService } from '../offline/offline-access.service';
import { OfflineQueueService } from '../offline/offline-queue.service';

const LEGACY_SESSION_KEY = 'finance-control.session';
export const REFRESH_TIMEOUT_MS = 10_000;
// Waits before the first and second boot retries; they add up to 1.6 s, well inside the BFF refresh reuse grace window (10 s).
export const REFRESH_RETRY_DELAYS_MS = [400, 1_200] as const;
// A retry wait that fires this much later than it was armed to was suspended with the page, not merely delayed by a
// busy main thread: a page frozen in the back/forward cache resumes its pending timers whole seconds late.
const REFRESH_RETRY_LATENESS_TOLERANCE_MS = 250;
// The first attempt keeps the full REFRESH_TIMEOUT_MS patience (what a single attempt had before the retries existed).
// Only after it fails do the retries share what is left of the boot budget, so a slow but valid refresh is never cut
// short and the whole sequence still cannot outlast the single attempt it replaces (<= REFRESH_TIMEOUT_MS of clock).

// Only a failure without any HTTP response is retried; an HTTP answer (401, 4xx, 5xx) is the server's verdict.
// The TimeoutError of the per-attempt timeout is deliberately left out of the retry: it only happens after
// REFRESH_TIMEOUT_MS (10 s), and a retry that late would present the already rotated-out predecessor outside the
// BFF grace window (10 s), turning a recoverable case into a 401 with the family revoked.
function isRefreshWithoutHttpResponse(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 0;
}

function isRefreshTimeout(error: unknown): boolean {
  return error instanceof TimeoutError;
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
  private readonly offline = inject(OfflineAccessService);
  private readonly offlineQueue = inject(OfflineQueueService);
  private readonly sessionState = signal<LoginResponse | null>(null);
  private refreshRequest?: Observable<LoginResponse>;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly pageLeft = { value: false };

  readonly session = this.sessionState.asReadonly();
  readonly isAuthenticated = computed(() => this.sessionState() !== null);
  /** Sessão local de arranque sem rede: mostra dados, não escreve, e precisa de rede para voltar a ser real. */
  readonly isOffline = computed(() => this.sessionState()?.offline === true);
  readonly userEmail = computed(() => this.sessionState()?.user.email ?? '');
  readonly userDisplayName = computed(() => this.sessionState()?.user.displayName ?? 'Minha conta');

  constructor() {
    window.localStorage?.removeItem(LEGACY_SESSION_KEY);
    window.sessionStorage?.removeItem(LEGACY_SESSION_KEY);
    const onPageHide = (): void => {
      this.pageLeft.value = true;
    };
    // A page restored from the back/forward cache can resume before its pagehide handler has run (measured in
    // production: pageshow persisted=true and the frozen boot wait fire in the same millisecond). Nobody is waiting
    // for the old page's refresh anymore, so a restored page never reschedules either.
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) this.pageLeft.value = true;
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    });
  }

  // A hidden document, one that fired pagehide or one resumed from the back/forward cache must not send another
  // refresh: nobody is waiting for it anymore.
  private canRescheduleRefresh(): boolean {
    return !this.pageLeft.value && document.visibilityState === 'visible';
  }

  // Checked when the retry is actually sent, not only when its wait is armed: the page may have left (or been frozen
  // and resumed from the back/forward cache) in the meantime. A wait that fires late was frozen with the page, which
  // also covers the case where the timer resumes before the pageshow/pagehide handlers have run.
  private canSendArmedRetry(armedAt: number, waitMs: number): boolean {
    return (
      this.canRescheduleRefresh() &&
      Date.now() - armedAt <= waitMs + REFRESH_RETRY_LATENESS_TOLERANCE_MS
    );
  }

  initialize(): Promise<void> {
    return new Promise((resolve) => {
      this.refreshAccessToken()
        .pipe(
          catchError((error: unknown) => {
            // «Não falei com o servidor» ≠ «o servidor disse não» (C3). Só a falta de resposta
            // HTTP (rede em baixo ou sem resposta dentro do prazo) pode abrir com dados locais, e
            // só se a conta em cache for esta. Um 401 é o servidor a recusar: apaga a cópia local
            // para que a sessão revogada não volte a abrir offline num arranque seguinte.
            if (isRefreshWithoutHttpResponse(error) || isRefreshTimeout(error)) {
              this.restoreOfflineSession();
            } else if (error instanceof HttpErrorResponse && error.status === 401) {
              this.offline.purgeLocalAccount();
            }
            return of(null);
          }),
        )
        .subscribe({ complete: resolve });
    });
  }

  /**
   * Abre uma sessão local marcada como desatualizada, sem token. Só quando a opção está ligada
   * para aquela conta e há dados guardados desta conta. `offline: true` impede qualquer escrita
   * autenticada e permite ao shell mostrar o selo.
   */
  private restoreOfflineSession(): void {
    const local = this.offline.localAccount();
    if (!local) return;
    this.offline.bindAccount(local.userId);
    // O selo mostra a data da última sincronização real, não a hora a que abrimos.
    this.offline.markStale(this.offline.lastSavedAt(local.userId) ?? new Date().toISOString());
    this.offlineQueue.refresh(local.userId);
    this.sessionState.set({
      accessToken: '',
      tokenType: 'Offline',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      user: { id: local.userId, displayName: local.displayName, email: local.email },
      offline: true,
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

  refreshAccessToken(timeoutMs = REFRESH_TIMEOUT_MS, force = false): Observable<LoginResponse> {
    // Uma sessão offline não é renovável por si: só o `reconnect()` (chamado quando a rede volta)
    // a pode substituir por uma sessão real.
    if (!force && this.sessionState()?.offline) {
      return throwError(() => new HttpErrorResponse({ status: 0, statusText: 'Offline session' }));
    }
    if (!this.refreshRequest) {
      const deadline = Date.now() + timeoutMs;
      let attemptsStarted = 0;
      let warned = false;
      this.refreshRequest = defer(() => {
        const attempt = attemptsStarted++;
        const pendingWaits = REFRESH_RETRY_DELAYS_MS.slice(attempt).reduce(
          (total, wait) => total + wait,
          0,
        );
        const attemptsLeft = REFRESH_RETRY_DELAYS_MS.length + 1 - attempt;
        const sharedRetryTimeoutMs = Math.floor(
          (deadline - Date.now() - pendingWaits) / attemptsLeft,
        );
        // Attempt 0 (the first request) is never shortened: it keeps the caller's full timeoutMs.
        // Retries get an equal share of what is left after the pending waits are reserved, so the whole
        // sequence ends by the deadline even if every retry hangs.
        const attemptTimeoutMs =
          attempt === 0 ? timeoutMs : Math.max(1, Math.min(timeoutMs, sharedRetryTimeoutMs));
        return this.http
          .post<LoginResponse>('/api/v1/auth/refresh', {})
          .pipe(timeout({ first: attemptTimeoutMs }));
      }).pipe(
        // One diagnostic line per refresh sequence (the closure is per shared chain), on the first attempt
        // that fails without an HTTP response. Never tokens, cookies, e-mails or URLs.
        tap({
          error: (error: unknown) => {
            if (!warned && (isRefreshWithoutHttpResponse(error) || isRefreshTimeout(error))) {
              warned = true;
              warnRefreshWithoutHttpResponse(error);
            }
          },
        }),
        retry({
          count: REFRESH_RETRY_DELAYS_MS.length,
          delay: (error: unknown, retryCount: number) => {
            const waitMs = REFRESH_RETRY_DELAYS_MS[retryCount - 1];
            if (
              !isRefreshWithoutHttpResponse(error) ||
              !this.canRescheduleRefresh() ||
              Date.now() + waitMs >= deadline
            ) {
              return throwError(() => error);
            }
            // The guard above only decides whether arming the wait makes sense. Whether the retry may actually be
            // sent is decided again when the wait is fulfilled: the page may have left (or been frozen and resumed
            // from the back/forward cache) in the meantime, and then the armed retry is abandoned instead.
            const armedAt = Date.now();
            return timer(waitMs).pipe(
              mergeMap(() =>
                this.canSendArmedRetry(armedAt, waitMs) ? of(0) : throwError(() => error),
              ),
            );
          },
        }),
        // After the retry loop: setSession runs once, for the successful response only.
        tap((session) => this.setSession(session)),
        finalize(() => (this.refreshRequest = undefined)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.refreshRequest;
  }

  /**
   * Chamado quando a rede volta. De uma sessão offline tenta um refresh real: sucesso substitui a
   * sessão local por uma com token (e o selo sai); 401 termina a sessão e pede login (C3); falta de
   * rede deixa tudo como está, com o selo. Numa sessão real cujo token já expirou (a rede caiu
   * antes da renovação), renova primeiro para a fila poder ser drenada.
   */
  reconnect(): Observable<LoginResponse | null> {
    const session = this.sessionState();
    if (!session || (!session.offline && this.accessToken())) return of(null);
    return this.refreshAccessToken(REFRESH_TIMEOUT_MS, true).pipe(
      catchError((error: unknown) => {
        if (isRefreshWithoutHttpResponse(error) || isRefreshTimeout(error)) {
          // Continuamos sem rede: a sessão local fica como está, com o selo.
          return of(null);
        }
        // O servidor respondeu e recusou: termina a sessão e pede login (C3).
        this.clearSession();
        return of(null);
      }),
    );
  }

  logout(): Observable<void> {
    return this.http
      .post<void>('/api/v1/auth/logout', {})
      .pipe(finalize(() => this.clearSession()));
  }

  clearSession(): void {
    const userId = this.sessionState()?.user.id;
    this.sessionState.set(null);
    this.clearRefreshTimer();
    if (userId) {
      // Terminar sessão deixa a máquina como numa instalação nova: preferência, cache e identidade
      // locais daquela conta desaparecem (O5). A fila de operações pendentes fica: não é rasto,
      // são lançamentos do utilizador.
      this.offline.purgeAccount(userId);
      this.offlineQueue.refresh(null);
    }
  }

  accessToken(): string | null {
    const session = this.sessionState();
    // Uma sessão de arranque sem rede nunca tem token: nada pode ser escrito em nome dela.
    if (!session || session.offline) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) return null;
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
    this.offline.bindAccount(session.user.id);
    if (!session.offline) {
      // Qualquer login real (mesmo com a opção desligada) passa a ser a «última conta» do navegador.
      this.offline.markActiveAccount(session.user.id);
      this.offline.saveLocalIdentity(session.user.id, session.user.displayName, session.user.email);
      this.offline.clearStale();
    }
    this.offlineQueue.refresh(session.user.id);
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
