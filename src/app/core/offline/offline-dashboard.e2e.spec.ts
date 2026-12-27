import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

import { TestRequest } from '@angular/common/http/testing';

import { DashboardResponse } from '../api/api.models';
import { AuthService } from '../auth/auth.service';
import { DebtNotificationsService } from '../debts/debt-notifications.service';
import { NotificationCenterService } from '../notifications/notification-center.service';
import { DashboardPage } from '../../features/dashboard/dashboard.page';
import { memoryStorageProvider } from './memory-storage';
import { OfflineAccessService } from './offline-access.service';
import { offlineCacheInterceptor } from './offline-cache.interceptor';
import { dashboardCacheKeys, OfflineWarmupService } from './offline-warmup.service';

const USER = 'user-a';
const NOW = new Date();
const MONTH = `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, '0')}`;
const LAST_DAY = new Date(NOW.getFullYear(), NOW.getMonth() + 1, 0).getDate();
const RANGE = `from=${MONTH}-01&to=${MONTH}-${String(LAST_DAY).padStart(2, '0')}`;

const summary: DashboardResponse = {
  balance: 1234.56,
  totalIncome: 8000,
  totalExpenses: 1500,
  debtsSummary: { totalOwed: 0, totalToReceive: 0, openDebtsCount: 0 },
  budget: { referenceMonth: MONTH, totalPlanned: 0, totalSpent: 0, totalRemaining: 0, categories: [] },
  monthlyTrend: [],
  budgetAlerts: [],
  goals: [],
  cashFlowProjection: {
    referenceDate: `${MONTH}-20`,
    months: 6,
    currentRecordedBalance: 0,
    totalProjectedIncome: 0,
    totalProjectedExpenses: 0,
    projectedCumulativeBalance: 0,
    items: [],
  },
};

/**
 * Abre o **painel** sem rede — a lacuna que o parecer do #55 nomeou. Usa o caminho real: o
 * `FinanceControlApiService` verdadeiro, o `offlineCacheInterceptor` verdadeiro e a `DashboardPage`
 * verdadeira. Sem uma leitura da cópia, o painel tem de abrir com o que existe, e nunca com o aviso
 * do BFF (B1-a); numa cópia de outro mês, abre no mês que tem (B1-b).
 */
describe('Painel aberto sem rede (item 14, B1-a/B1-b)', () => {
  let backend: HttpTestingController;
  let offline: OfflineAccessService;
  let warmup: OfflineWarmupService;
  let offlineNow = false;
  let testStorage: Storage;

  const authMock = {
    session: () => ({
      user: { id: USER, displayName: 'Ana', email: 'ana@exemplo.com' },
    }),
    isOffline: () => offlineNow,
    accessToken: () => (offlineNow ? null : 'token'),
  };

  /** Responde ao que o aquecimento pede, como o BFF faria. */
  function answer(request: TestRequest): void {
    const url = request.request.urlWithParams;
    if (url.startsWith('/api/v1/dashboard')) request.flush(summary);
    else if (url.startsWith('/api/v1/users/me'))
      request.flush({ id: USER, displayName: 'Ana', email: 'ana@exemplo.com' });
    else if (url.startsWith('/api/v1/finance/incomes'))
      request.flush([
        {
          id: 'i1',
          description: 'Salário',
          amount: 8000,
          transactionDate: `${MONTH}-05`,
          createdAt: `${MONTH}-05T12:00:00Z`,
          updatedAt: `${MONTH}-05T12:00:00Z`,
          goalAllocatedAmount: 0,
          goalAvailableAmount: 8000,
        },
      ]);
    else if (url.startsWith('/api/v1/finance/expenses'))
      request.flush([
        {
          id: 'e1',
          description: 'Mercado',
          amount: 1500,
          transactionDate: `${MONTH}-01`,
          category: 'FOOD',
          createdAt: `${MONTH}-01T12:00:00Z`,
          updatedAt: `${MONTH}-01T12:00:00Z`,
        },
      ]);
    else if (url.startsWith('/api/v1/finance/categories'))
      request.flush([{ id: 1, code: 'FOOD', name: 'Alimentação', defaultCategory: true }]);
    else if (url.startsWith('/api/v1/finance/budgets'))
      request.flush({
        referenceMonth: MONTH,
        totalPlanned: 0,
        totalSpent: 0,
        totalRemaining: 0,
        categories: [],
      });
    else if (url.startsWith('/api/v1/finance/goals')) request.flush([]);
    else if (url.startsWith('/api/v1/finance/recurring-transactions')) request.flush([]);
    else if (url.startsWith('/api/v1/finance/projections/cash-flow'))
      request.flush({
        referenceDate: `${MONTH}-20`,
        months: 6,
        currentRecordedBalance: 0,
        totalProjectedIncome: 0,
        totalProjectedExpenses: 0,
        projectedCumulativeBalance: 0,
        items: [],
      });
    else if (url.startsWith('/api/v1/debts/settlements/simplified/transfers/pending-confirmation'))
      request.flush([]);
    else if (url.startsWith('/api/v1/debts/settlements/simplified'))
      request.flush({
        totalOpenAmount: 0,
        originalTransferCount: 0,
        simplifiedTransferCount: 0,
        transfers: [],
      });
    else request.flush([]);
  }

  beforeEach(() => {
    offlineNow = false;
    TestBed.resetTestingModule();
    const memory = memoryStorageProvider();
    testStorage = memory.storage;
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        provideHttpClient(withInterceptors([offlineCacheInterceptor])),
        provideHttpClientTesting(),
        memory.provider,
        provideRouter([]),
        { provide: AuthService, useValue: authMock },
        { provide: DebtNotificationsService, useValue: { setCount: () => undefined } },
        { provide: NotificationCenterService, useValue: { changes$: NEVER } },
      ],
    });
    offline = TestBed.inject(OfflineAccessService);
    warmup = TestBed.inject(OfflineWarmupService);
    backend = TestBed.inject(HttpTestingController);
    offline.bindAccount(USER);
    offline.setEnabled(true);
    offline.saveLocalIdentity(USER, 'Ana', 'ana@exemplo.com');
  });

  /** Corre o aquecimento real, respondendo a tudo (ou falhando o que o teste escolher). */
  function runWarmup(fail?: (url: string) => boolean): Promise<unknown> {
    const done = new Promise((resolve) => warmup.prime().subscribe({ next: resolve, error: resolve }));
    for (let guard = 0; guard < 80; guard += 1) {
      const pending = backend.match(() => true);
      if (pending.length === 0) break;
      for (const request of pending) {
        try {
          if (fail?.(request.request.urlWithParams)) {
            request.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
          } else {
            answer(request);
          }
        } catch {
          // pedido já cancelado por outra falha do mesmo grupo
        }
      }
    }
    return done;
  }

  /** Abre o painel em modo offline e devolve o texto do ecrã. */
  function renderOffline(): string {
    offlineNow = true;
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  it('B1-a: cópia completa abre o painel com o saldo e os lançamentos, sem o aviso do BFF', async () => {
    await runWarmup();
    expect(warmup.dashboardReadiness(USER).complete, 'as nove chaves do painel').toBe(true);

    const text = renderOffline();
    expect(text).not.toContain('Não foi possível conectar ao BFF');
    expect(text).toContain('1,234.56');
    expect(text).toContain('Mercado');
    expect(text).toContain('Salário');
  });

  it('B1-a: uma leitura do painel a falhar deixa a cópia incompleta e o painel abre na mesma', async () => {
    await runWarmup((url) => url.startsWith('/api/v1/finance/categories'));

    const readiness = warmup.dashboardReadiness(USER);
    expect(readiness.complete, 'falta uma das nove: não é cópia completa').toBe(false);
    expect(readiness.ready).toBeLessThan(readiness.total);
    expect(readiness.missing).toContain('/api/v1/finance/categories');

    // Sem o resumo, o painel pede o mês da cópia (o de hoje): abre sem a mensagem do BFF.
    const text = renderOffline();
    expect(text).not.toContain('Não foi possível conectar ao BFF');
    expect(text).toContain('1,234.56');
    expect(text).toContain('Mercado');
  });

  it('B1-b: a cópia de um mês abre nesse mês, não no de hoje', async () => {
    await runWarmup();
    expect(offline.cachedMonth(USER)).toBe(MONTH);
    expect(dashboardCacheKeys(MONTH).every((key) => offline.recall(USER, key))).toBe(true);

    const nextMonth = new Date(NOW.getFullYear(), NOW.getMonth() + 1, 1);
    const nextLabel = `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}`;
    // Só as chaves com o mês identificam o mês; `/api/v1/dashboard` é do mês corrente por natureza.
    const monthScoped = (label: string) =>
      dashboardCacheKeys(label).filter((key) => key.includes(label));
    expect(monthScoped(MONTH).every((key) => offline.recall(USER, key))).toBe(true);
    expect(
      monthScoped(nextLabel).some((key) => offline.recall(USER, key)),
      'o mês seguinte não tem cópia com data',
    ).toBe(false);

    const text = renderOffline();
    expect(text).not.toContain('Não foi possível conectar ao BFF');
    expect(text).toContain('Mercado');
  });

  it('B1-b: abrir no mês seguinte ao da cópia mostra o mês da cópia, com a data', async () => {
    // Só a cópia do mês anterior existe (o caso de ligar a 31 e abrir a 1). O painel tem de cair
    // para esse mês, não pedir o de hoje e ficar no aviso do BFF.
    const previous = new Date(NOW.getFullYear(), NOW.getMonth() - 1, 1);
    const previousLabel = `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, '0')}`;
    const lastDay = new Date(previous.getFullYear(), previous.getMonth() + 1, 0).getDate();
    const previousRange = `from=${previousLabel}-01&to=${previousLabel}-${String(lastDay).padStart(2, '0')}`;
    const values: Record<string, unknown> = {
      '/api/v1/dashboard': {
        ...summary,
        budget: { ...summary.budget, referenceMonth: previousLabel },
      },
      '/api/v1/users/me': { id: USER, displayName: 'Ana', email: 'ana@exemplo.com' },
      [`/api/v1/finance/incomes?${previousRange}`]: [
        {
          id: 'i0',
          description: 'Salário anterior',
          amount: 7000,
          transactionDate: `${previousLabel}-05`,
          createdAt: `${previousLabel}-05T12:00:00Z`,
          updatedAt: `${previousLabel}-05T12:00:00Z`,
          goalAllocatedAmount: 0,
          goalAvailableAmount: 7000,
        },
      ],
      [`/api/v1/finance/expenses?${previousRange}`]: [
        {
          id: 'e0',
          description: 'Mercado anterior',
          amount: 900,
          transactionDate: `${previousLabel}-03`,
          category: 'FOOD',
          createdAt: `${previousLabel}-03T12:00:00Z`,
          updatedAt: `${previousLabel}-03T12:00:00Z`,
        },
      ],
      '/api/v1/finance/categories': [{ id: 1, code: 'FOOD', name: 'Alimentação', defaultCategory: true }],
      '/api/v1/debts': [],
      '/api/v1/debts/payments/pending-confirmation': [],
      '/api/v1/debts/settlements/simplified/transfers/pending-confirmation': [],
      '/api/v1/debts/settlements/simplified': {
        totalOpenAmount: 0,
        originalTransferCount: 0,
        simplifiedTransferCount: 0,
        transfers: [],
      },
    };
    // A cópia tem só o mês anterior; não há nenhuma chave do mês de hoje.
    testStorage.setItem(
      `finance-control.offline-cache:${USER}`,
      JSON.stringify({ userId: USER, savedAt: '2026-12-31T23:00:00.000Z', values }),
    );
    offline.bindAccount(USER);

    expect(offline.cachedMonth(USER)).toBe(previousLabel);
    const text = renderOffline();
    expect(text).not.toContain('Não foi possível conectar ao BFF');
    expect(text, 'mostra o lançamento do mês que a cópia tem').toContain('Mercado anterior');
  });
});
