import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuthService } from '../auth/auth.service';
import { memoryStorageProvider } from './memory-storage';
import { OfflineAccessService } from './offline-access.service';
import { offlineCacheInterceptor } from './offline-cache.interceptor';
import { OfflineWarmupService } from './offline-warmup.service';

const USER = 'user-a';

/**
 * B1 — ligar a opção tem de guardar os dados que a opção promete (item 14).
 *
 * O parecer do PR #55 mediu: ligar corria só o GET do perfil, `recall('/api/v1/dashboard')` era
 * `null` e o arranque sem rede parava no painel a culpar o BFF. Este teste segue o caminho real:
 * o `OfflineWarmupService` pede os dados pelo mesmo cliente e pelo mesmo interceptor de cache que
 * a aplicação usa, e depois verifica o que um arranque sem rede encontraria.
 */
describe('OfflineWarmupService — ligar guarda os dados (item 14, B1)', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let offline: OfflineAccessService;
  let warmup: OfflineWarmupService;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([offlineCacheInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { session: () => ({ user: { id: USER } }) } },
        memoryStorageProvider().provider,
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    offline = TestBed.inject(OfflineAccessService);
    warmup = TestBed.inject(OfflineWarmupService);
    offline.bindAccount(USER);
  });

  /** Responde a tudo o que o aquecimento pede, com dados reconhecíveis. */
  function answerWarmup(): void {
    for (let guard = 0; guard < 40; guard += 1) {
      const pending = backend.match(() => true);
      if (pending.length === 0) return;
      for (const request of pending) {
        const url = request.request.urlWithParams;
        if (url.startsWith('/api/v1/dashboard')) {
          request.flush({
            balance: 1234.56,
            totalIncome: 8000,
            totalExpenses: 1500,
            debtsSummary: { owedToMe: 0, iOwe: 0, netBalance: 0 },
            budget: { referenceMonth: '2026-12', totalPlanned: 0, totalSpent: 0, totalRemaining: 0, categories: [] },
            monthlyTrend: [],
            budgetAlerts: [],
            goals: [],
            cashFlowProjection: { months: [], balance: 1234.56 },
          });
        } else if (url.startsWith('/api/v1/finance/incomes')) {
          request.flush([
            {
              id: 'i1',
              description: 'Salário',
              amount: 8000,
              transactionDate: '2026-12-05',
              createdAt: '2026-12-05T12:00:00Z',
              updatedAt: '2026-12-05T12:00:00Z',
              goalAllocatedAmount: 0,
              goalAvailableAmount: 8000,
            },
          ]);
        } else if (url.startsWith('/api/v1/finance/expenses')) {
          request.flush([
            {
              id: 'e1',
              description: 'Mercado',
              amount: 1500,
              transactionDate: '2026-12-01',
              category: 'FOOD',
              createdAt: '2026-12-01T12:00:00Z',
              updatedAt: '2026-12-01T12:00:00Z',
            },
          ]);
        } else if (url.startsWith('/api/v1/finance/categories')) {
          request.flush([{ id: 1, code: 'FOOD', name: 'Alimentação', defaultCategory: true }]);
        } else if (url.startsWith('/api/v1/users/me')) {
          request.flush({ id: USER, displayName: 'Ana', email: 'ana@exemplo.com', preferences: {} });
        } else if (url.startsWith('/api/v1/debts')) {
          request.flush([]);
        } else {
          request.flush([]);
        }
      }
    }
  }

  it('B1 — ligar guarda saldo e lançamentos, e o arranque sem rede abre com eles e com a data', async () => {
    offline.setEnabled(true);
    offline.saveLocalIdentity(USER, 'Ana', 'ana@exemplo.com');

    const result$ = firstValueFrom(warmup.prime());
    answerWarmup();
    const read = await result$;

    // A cópia existe e tem o que o painel e as Finanças procuram (o defeito do parecer era null aqui).
    expect(offline.hasLocalData(USER)).toBe(true);
    const dashboard = offline.recall(USER, '/api/v1/dashboard');
    expect(dashboard, 'o resumo do painel fica guardado ao ligar').not.toBeNull();
    expect((dashboard?.value as { balance: number }).balance).toBe(1234.56);

    const month = new Date();
    const range = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}`;
    const incomes = offline.recall(
      USER,
      `/api/v1/finance/incomes?from=${range}-01&to=${range}-${String(
        new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate(),
      ).padStart(2, '0')}`,
    );
    expect(incomes, 'os lançamentos ficam guardados ao ligar').not.toBeNull();
    expect((incomes?.value as unknown[]).length).toBe(1);

    // A data que o selo mostra é a da sincronização, não «agora» nem um «offline» genérico.
    expect(offline.lastSavedAt(USER)).toEqual(dashboard?.savedAt);
    expect(read).toEqual({ summary: true, incomes: 1, expenses: 1, categories: true });

    // Fechar e abrir sem rede: a conta e a cópia continuam, como o arranque offline exige.
    offline.unbindAccount();
    const local = offline.localAccount();
    expect(local?.userId).toBe(USER);
    expect(offline.hasLocalData(USER)).toBe(true);
    backend.verify();
  });

  it('B1 — servidor em baixo durante o aquecimento não deixa a opção na promessa', async () => {
    offline.setEnabled(true);
    const result$ = firstValueFrom(warmup.prime());
    // Tudo falha sem resposta HTTP: «não falei com o servidor». Um erro no painel cancela as
    // leituras do mesmo forkJoin, por isso as já canceladas são ignoradas.
    for (const request of backend.match(() => true)) {
      try {
        request.error(new ProgressEvent('error'), { status: 0, statusText: 'Unknown Error' });
      } catch {
        // já cancelado pela falha de outro pedido do mesmo grupo
      }
    }
    const read = await result$;

    expect(read).toEqual({ summary: false, incomes: 0, expenses: 0, categories: false });
    // Sem cópia nenhuma a opção não pode ficar ligada: quem chama reverte e avisa.
    expect(offline.hasLocalData(USER)).toBe(false);
  });
});
