import { registerLocaleData } from '@angular/common';
import localePt from '@angular/common/locales/pt';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  ApplicationConfig,
  inject,
  isDevMode,
  LOCALE_ID,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';

import { authInterceptor } from './core/auth/auth.interceptor';
import { authSessionInterceptor } from './core/auth/auth-session.interceptor';
import { AuthService } from './core/auth/auth.service';
import { offlineCacheInterceptor } from './core/offline/offline-cache.interceptor';
import { serviceWorkerBypassInterceptor } from './core/offline/service-worker-bypass.interceptor';
import { routes } from './app.routes';

registerLocaleData(localePt);

/**
 * A cadeia de interceptores da app, numa lista própria para um teste a poder fixar.
 *
 * O `serviceWorkerBypassInterceptor` vai primeiro: tira os pedidos de API do worker, para uma falha
 * de rede voltar a chegar como `status 0` e não como o `504` que o `ngsw` inventa (item 14, N1).
 */
export const HTTP_INTERCEPTORS = [
  serviceWorkerBypassInterceptor,
  authInterceptor,
  authSessionInterceptor,
  offlineCacheInterceptor,
];

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withInterceptors(HTTP_INTERCEPTORS)),
    provideAppInitializer(() => inject(AuthService).initialize()),
    provideRouter(routes, withComponentInputBinding()),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    { provide: LOCALE_ID, useValue: 'pt-BR' },
  ],
};
