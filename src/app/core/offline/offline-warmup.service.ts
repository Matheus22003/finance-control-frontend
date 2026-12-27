import { inject, Injectable } from '@angular/core';
import { forkJoin, Observable, of } from 'rxjs';
import { catchError, map, timeout } from 'rxjs/operators';

import { FinanceControlApiService } from '../api/finance-control-api.service';

/**
 * Aquecimento da cópia local (item 14, B1).
 *
 * Ligar a opção promete que «o app mostra os dados salvos» sem rede. Sem isto, o único `GET` que
 * corria ao ligar era o do perfil: a cópia ficava com a identidade e sem saldo nem lançamentos, e
 * o arranque offline parava no `/dashboard` a culpar o BFF por dados que nunca foram guardados.
 *
 * Aqui relê-se o que o painel e as Finanças pedem, pelo mesmo cliente e pelos mesmos interceptores,
 * para que a cache (`offlineCacheInterceptor`) guarde as chaves exatas que essas telas vão procurar
 * depois. O painel pede nove recursos numa só ida (`getDashboard`), por isso chamá-lo basta para
 * todos ficarem guardados; as restantes chamadas cobrem a tela de Finanças.
 *
 * Uma leitura que falhe não impede as outras: a cópia fica com o que conseguiu. Quem chama decide
 * o que dizer ao utilizador a partir das contagens e de `OfflineAccessService.hasLocalData`.
 */
const WARMUP_TIMEOUT_MS = 15_000;

export interface OfflineWarmupResult {
  summary: boolean;
  incomes: number;
  expenses: number;
  categories: boolean;
}

@Injectable({ providedIn: 'root' })
export class OfflineWarmupService {
  private readonly api = inject(FinanceControlApiService);

  /** Relê as telas de dados do próprio utilizador e devolve as contagens para a mensagem do ecrã. */
  prime(): Observable<OfflineWarmupResult> {
    const month = this.currentMonth();
    const range = this.monthRange(month);
    const pass = <T>(source: Observable<T>, fallback: T): Observable<T> =>
      source.pipe(
        timeout(WARMUP_TIMEOUT_MS),
        catchError(() => of(fallback)),
      );

    return forkJoin({
      // O painel, com os nove recursos que ele pede (resumo, perfil, receitas, despesas, categorias,
      // dívidas, confirmações e acertos): todos passam pela cache e ficam guardados.
      dashboard: pass(this.api.getDashboard(month), null),
      incomes: pass(this.api.getIncomes(range), null),
      expenses: pass(this.api.getExpenses(range), null),
      // Finanças: orçamento, categorias, recorrências, metas e projeção de caixa. A tela carrega
      // as sete leituras num só forkJoin: uma que falte deixa-a toda por preencher.
      budget: pass(this.api.getMonthlyBudget(month), null),
      categories: pass(this.api.getFinanceCategories(), null),
      recurring: pass(this.api.getRecurringTransactions(), null),
      goals: pass(this.api.getFinancialGoals(), null),
      projection: pass(this.api.getCashFlowProjection(6), null),
    }).pipe(
      map(({ dashboard, incomes, expenses, categories }) => ({
        summary: dashboard !== null,
        incomes: incomes?.length ?? 0,
        expenses: expenses?.length ?? 0,
        categories: categories !== null,
      })),
    );
  }

  private currentMonth(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  private monthRange(month: string): { from: string; to: string } {
    const [year, monthNumber] = month.split('-').map(Number);
    const lastDay = new Date(year, monthNumber, 0).getDate();
    return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
  }
}
