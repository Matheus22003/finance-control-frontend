import { HttpInterceptorFn } from '@angular/common/http';
import { defer, finalize, from, lastValueFrom } from 'rxjs';

const COOKIE_ENDPOINTS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
]);

// These POSTs replace/delete the same HttpOnly cookie in every tab of this origin.
// Run after authInterceptor so an HTTP 401 releases the lock before its refresh retry.
export const authSessionInterceptor: HttpInterceptorFn = (request, next) => {
  if (
    request.method !== 'POST' ||
    !COOKIE_ENDPOINTS.has(request.url.split('?')[0]) ||
    !navigator.locks
  ) {
    return next(request);
  }

  return defer(() => {
    const waiting = new AbortController();
    return from(
      navigator.locks.request('finance-control.auth-cookie', { signal: waiting.signal }, () =>
        lastValueFrom(next(request)),
      ),
    ).pipe(finalize(() => waiting.abort()));
  });
};
