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
 * Interceptores HTTP na ordem em que correm. O primeiro tira os pedidos à API do service worker
 * do Angular (item 14, produção): tem de vir antes de todos porque os pedidos que os outros
 * interceptores repetem ou clonam já levam o cabeçalho. O `providers` da aplicação usa esta lista
 * e os testes de integração usam-na tal e qual para correrem a mesma pilha.
 */
export const APP_HTTP_INTERCEPTORS = [
  serviceWorkerBypassInterceptor,
  authInterceptor,
  authSessionInterceptor,
  offlineCacheInterceptor,
];

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withInterceptors(APP_HTTP_INTERCEPTORS)),
    provideAppInitializer(() => inject(AuthService).initialize()),
    provideRouter(routes, withComponentInputBinding()),
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    { provide: LOCALE_ID, useValue: 'pt-BR' },
  ],
};
