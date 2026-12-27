import { HttpInterceptorFn } from '@angular/common/http';

/**
 * Exclui os pedidos de API do service worker (item 14, N1/N3).
 *
 * O `ngsw` do Angular trata todo o `fetch` que passa pelo worker: um pedido de API não é asset nem
 * `dataGroup`, logo o worker responde `504 Gateway Timeout` quando não há rede — e um `504` chega ao
 * `HttpClient` como resposta do servidor, não como falha de rede. Sem isto, tudo o que o item 14
 * decide por «houve ou não resposta do servidor» (`status 0` no `HttpClient` normal, excepção de
 * rede) fica a ver um `504`: o arranque offline não acontece, o painel não serve a cópia e o `POST`
 * offline não entra na fila.
 *
 * Com `ngsw-bypass` o worker não trata estes pedidos e a falha volta a chegar como falha de rede
 * (`status 0`), que é o que o resto do código já entende. Uma via de origem fecha os seis
 * consumidores de uma vez, em vez de ensinar cada um a aceitar `504` (e esquecer o sétimo).
 *
 * O hub do SignalR fica de fora: o `negotiate` continua a passar pelo worker, e a app segue bem
 * (medido). Forçar o bypass aí tirava o hub do alcance do worker sem necessidade.
 */
const HUB_PATH = '/api/v1/notifications/hub';

/** Cabeçalho do `ngsw`: com qualquer valor, o worker deixa o pedido passar direto à rede. */
const BYPASS_HEADER = 'ngsw-bypass';

function isBypassed(requestUrl: string): boolean {
  if (!requestUrl.startsWith('/api/')) return false;
  // Long polling do hub acrescenta `?negotiateVersion=…` e depois `/…`; o prefixo cobre os dois.
  return !requestUrl.startsWith(HUB_PATH);
}

export const serviceWorkerBypassInterceptor: HttpInterceptorFn = (request, next) => {
  if (!isBypassed(request.url)) return next(request);
  return next(request.clone({ setHeaders: { [BYPASS_HEADER]: 'true' } }));
};
