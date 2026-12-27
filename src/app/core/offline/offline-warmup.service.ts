import { inject, Injectable } from '@angular/core';
import { forkJoin, Observable, of } from 'rxjs';
import { catchError, map, timeout } from 'rxjs/operators';

import { FinanceControlApiService } from '../api/finance-control-api.service';
import { OfflineAccessService } from './offline-access.service';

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

/**
 * Se a resposta que o painel precisa está guardada para este mês. É a pergunta que a página de
 * conta tem de fazer antes de prometer a opção: `forkJoin` do painel são nove pedidos e falha
 * inteiro se faltar um (item 14, B1-a).
 */
export interface OfflineDashboardReadiness {
  month: string;
  /** Quantas das chaves de que o painel depende estão guardadas. */
  ready: number;
  /** Quantas são. */
  total: number;
  complete: boolean;
  /** Chaves que faltam, para a mensagem do ecrã. */
  missing: readonly string[];
}

/**
 * Chaves de leitura de que `FinanceControlApiService.getDashboard()` depende. O painel pede as
 * nove num `forkJoin`; uma que falte derruba a tela. O mês entra nas de receitas e despesas.
 */
export function dashboardCacheKeys(month: string): readonly string[] {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  const range = `from=${month}-01&to=${month}-${String(lastDay).padStart(2, '0')}`;
  return [
    '/api/v1/dashboard',
    '/api/v1/users/me',
    `/api/v1/finance/incomes?${range}`,
    `/api/v1/finance/expenses?${range}`,
    '/api/v1/finance/categories',
    '/api/v1/debts',
    '/api/v1/debts/payments/pending-confirmation',
    '/api/v1/debts/settlements/simplified/transfers/pending-confirmation',
    '/api/v1/debts/settlements/simplified',
  ];
}

@Injectable({ providedIn: 'root' })
export class OfflineWarmupService {
  private readonly api = inject(FinanceControlApiService);
  private readonly offline = inject(OfflineAccessService);

  /** Mês que o aquecimento lê (o de hoje, como as telas fazem ao abrir). */
  currentMonth(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  /**
   * O painel está inteiro na cópia deste utilizador para o mês de hoje? Usado pela página de conta
   * para só ligar a opção quando a promessa é verdadeira (B1-a).
   */
  dashboardReadiness(userId: string): OfflineDashboardReadiness {
    const month = this.currentMonth();
    const keys = dashboardCacheKeys(month);
    const missing = keys.filter((key) => !this.offline.recall(userId, key));
    return {
      month,
      ready: keys.length - missing.length,
      total: keys.length,
      complete: missing.length === 0,
      missing,
    };
  }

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

  private monthRange(month: string): { from: string; to: string } {
    const [year, monthNumber] = month.split('-').map(Number);
    const lastDay = new Date(year, monthNumber, 0).getDate();
    return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` };
  }
}
