import { describe, expect, it } from 'vitest';

import { HTTP_INTERCEPTORS } from './app.config';
import { authInterceptor } from './core/auth/auth.interceptor';
import { authSessionInterceptor } from './core/auth/auth-session.interceptor';
import { offlineCacheInterceptor } from './core/offline/offline-cache.interceptor';
import { serviceWorkerBypassInterceptor } from './core/offline/service-worker-bypass.interceptor';

/**
 * A cadeia de interceptores da app real inclui o bypass do service worker e na ordem certa
 * (item 14, N1). A spec do transporte constrói a própria cadeia; esta fixa a de produção, para uma
 * alteração futura ao `app.config` não voltar a deixar os pedidos de API presos no `504` do worker.
 */
describe('app.config — cadeia de interceptores', () => {
  it('inclui o bypass do service worker', () => {
    expect(HTTP_INTERCEPTORS).toContain(serviceWorkerBypassInterceptor);
  });

  it('o bypass é o primeiro: os outros não veem o 504 do worker', () => {
    expect(HTTP_INTERCEPTORS[0]).toBe(serviceWorkerBypassInterceptor);
  });

  it('mantém os restantes interceptores da app', () => {
    expect(HTTP_INTERCEPTORS).toContain(authInterceptor);
    expect(HTTP_INTERCEPTORS).toContain(authSessionInterceptor);
    expect(HTTP_INTERCEPTORS).toContain(offlineCacheInterceptor);
  });
});
