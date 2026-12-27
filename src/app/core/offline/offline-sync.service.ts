import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { FinanceControlApiService } from '../api/finance-control-api.service';
import { ExpenseRequest, IncomeRequest } from '../api/api.models';
import { AuthService } from '../auth/auth.service';
import { OfflineAccessService } from './offline-access.service';
import { OfflineQueueService, QueuedWrite } from './offline-queue.service';

export const INCOME_CREATE_URL = '/api/v1/finance/incomes';
export const EXPENSE_CREATE_URL = '/api/v1/finance/expenses';

/**
 * Envio da fila quando a rede volta (item 14, C4/C5).
 *
 * Drena **pela ordem** em que as operações foram criadas, cada uma com a `Idempotency-Key` que já
 * tinha na primeira tentativa. Assim um reenvio depois de uma resposta perdida devolve o lançamento
 * original (sem duplicar) e a ordem entre operações sobre a mesma entidade é a da criação.
 *
 * Uma entrada só sai da fila quando o servidor confirma. Qualquer falha interrompe a drenagem e
 * mantém a entrada e as seguintes: perder a operação ou trocar-lhe a ordem seria pior do que a
 * mostrar por enviar. Sem sessão com token válido não se envia nada.
 */
@Injectable({ providedIn: 'root' })
export class OfflineSyncService {
  private readonly api = inject(FinanceControlApiService);
  private readonly auth = inject(AuthService);
  private readonly queue = inject(OfflineQueueService);
  private readonly offline = inject(OfflineAccessService);
  private draining = false;

  /** Sincroniza só se houver sessão real (token válido). Devolve quantas entradas saíram. */
  async sync(): Promise<number> {
    const userId = this.auth.session()?.user.id;
    if (!userId || this.draining || !this.auth.accessToken()) return 0;

    this.draining = true;
    let sent = 0;
    try {
      for (;;) {
        const entry = this.queue.read(userId)[0];
        if (!entry || !(await this.send(entry))) break;
        this.queue.remove(userId, entry.id);
        sent += 1;
      }
      if (this.queue.read(userId).length === 0) this.offline.clearStale();
    } finally {
      this.draining = false;
    }
    return sent;
  }

  /** Envia uma entrada na ordem da fila; devolve true quando pode seguir para a próxima. */
  private async send(entry: QueuedWrite): Promise<boolean> {
    if (entry.url !== INCOME_CREATE_URL && entry.url !== EXPENSE_CREATE_URL) return false;
    try {
      if (entry.url === INCOME_CREATE_URL) {
        await firstValueFrom(this.api.createIncome(entry.body as IncomeRequest, entry.id));
      } else {
        await firstValueFrom(this.api.createExpense(entry.body as ExpenseRequest, entry.id));
      }
      return true;
    } catch {
      // 409 IDEMPOTENCY_KEY_REUSED, validação, servidor em baixo ou rede: em todos os casos a
      // entrada fica. Não se descarta nem se reordena nada por causa de uma falha.
      return false;
    }
  }
}
