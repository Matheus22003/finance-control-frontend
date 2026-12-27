import { HttpInterceptorFn } from '@angular/common/http';

/** Cabeçalho que o `ngsw-worker.js` respeita: com ele o pedido segue direto para a rede. */
export const NGSW_BYPASS_HEADER = 'ngsw-bypass';

/**
 * Pedidos à API não passam pelo service worker do Angular (item 14, produção).
 *
 * No build de produção o `ngsw-worker.js` responde por todos os pedidos da página. Um pedido que
 * não é asset nem navegação (todo `/api/**`) cai no `safeFetch`, que embrulha `scope.fetch` num
 * `try/catch` e devolve um `504 Gateway Timeout` sintético quando a rede falha. A aplicação
 * distingue «não falei com o servidor» (status 0) de «o servidor respondeu» (401, 4xx, 5xx), e o
 * 504 sintético passava por resposta do servidor: sem rede, o arranque não abria a sessão local e
 * os GET de dados não recebiam a cópia.
 *
 * O worker não tem nada a fazer com a API (só guarda assets). Com `ngsw-bypass`, o `onFetch` sai
 * sem chamar `respondWith`, o pedido vai direto à rede e uma falha chega como status 0, igual a
 * `ng serve` e aos testes. Um 504 a sério (gateway lento, com rede) continua a chegar como 504 e
 * nunca é mascarado pela cópia (C3).
 */
export const serviceWorkerBypassInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api/')) {
    return next(request);
  }
  return next(request.clone({ setHeaders: { [NGSW_BYPASS_HEADER]: 'true' } }));
};
