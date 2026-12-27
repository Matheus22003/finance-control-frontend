import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, of, tap, throwError } from 'rxjs';

import { AuthService } from '../auth/auth.service';
import { OfflineAccessService } from './offline-access.service';

const CACHEABLE =
  /^\/api\/v1\/(dashboard|finance|debts|people|notifications|social|users\/me)(\/|\?|$)/;

/**
 * Cache de leitura por conta (item 14, C2/C6).
 *
 * Só entra aqui `GET` de dados do próprio utilizador, e só com a opção ligada. Quando o servidor não
 * responde (rede em baixo, `status: 0`) e existe cópia guardada **desta conta**, devolve a cópia e
 * marca-a como desatualizada. Uma resposta HTTP (401, 403, 5xx) é sempre do servidor e nunca é
 * mascarada pela cache: é essa a diferença entre «não falei com o servidor» e «o servidor disse não»
 * (C3).
 */
export const offlineCacheInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthService);
  const offline = inject(OfflineAccessService);
  const userId = auth.session()?.user.id ?? null;

  if (request.method !== 'GET' || !userId || !offline.enabled() || !CACHEABLE.test(request.url)) {
    return next(request);
  }

  return next(request).pipe(
    tap((event) => {
      if (event instanceof HttpResponse)
        offline.remember(userId, request.urlWithParams, event.body);
    }),
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== 0) {
        return throwError(() => error);
      }
      const cached = offline.recall(userId, request.urlWithParams);
      if (!cached) return throwError(() => error);
      offline.markStale(cached.savedAt);
      return of(new HttpResponse({ status: 200, body: cached.value, url: request.url }));
    }),
  );
};
