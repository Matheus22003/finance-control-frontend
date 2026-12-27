import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { DashboardViewData, FinanceControlApiService } from './finance-control-api.service';

describe('FinanceControlApiService', () => {
  let service: FinanceControlApiService;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(FinanceControlApiService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTesting.verify());

  it('builds the dashboard using only BFF endpoints', () => {
    let resultDescription = '';
    let resultCategoryName = '';
    service.getDashboard().subscribe((result) => {
      resultDescription = result.recentTransactions[0]?.description ?? '';
      resultCategoryName = result.categoryTotals[0]?.name ?? '';
    });

    httpTesting.expectOne('/api/v1/dashboard').flush({
      balance: 750,
      totalIncome: 1000,
      totalExpenses: 250,
      debtsSummary: { totalOwed: 0, totalToReceive: 120, openDebtsCount: 1 },
      budget: {
        referenceMonth: '2026-08',
        totalPlanned: 0,
        totalSpent: 250,
        totalRemaining: -250,
        categories: [],
      },
      monthlyTrend: [],
      budgetAlerts: [],
      goals: [],
      cashFlowProjection: {
        referenceDate: '2026-08-10',
        months: 6,
        currentRecordedBalance: 750,
        totalProjectedIncome: 0,
        totalProjectedExpenses: 0,
        projectedCumulativeBalance: 0,
        items: [],
      },
    });
    httpTesting.expectOne('/api/v1/users/me').flush({
      id: 'user-id',
      displayName: 'Conta demo',
      email: 'demo@financecontrol.local',
    });
    httpTesting.expectOne('/api/v1/finance/incomes').flush([
      {
        id: 'income-id',
        description: 'Salário',
        amount: 1000,
        transactionDate: '2026-08-01',
        createdAt: '2026-08-01T12:00:00Z',
        updatedAt: '2026-08-01T12:00:00Z',
      },
    ]);
    httpTesting.expectOne('/api/v1/finance/expenses').flush([
      {
        id: 'expense-id',
        description: 'Streaming',
        amount: 250,
        transactionDate: '2026-07-31',
        category: 'CUSTOM_SUBSCRIPTIONS',
        createdAt: '2026-07-31T12:00:00Z',
        updatedAt: '2026-07-31T12:00:00Z',
      },
    ]);
    httpTesting.expectOne('/api/v1/finance/categories').flush([
      {
        id: 'category-id',
        code: 'CUSTOM_SUBSCRIPTIONS',
        name: 'Assinaturas',
        defaultCategory: false,
      },
    ]);
    httpTesting.expectOne('/api/v1/debts').flush([]);
    httpTesting.expectOne('/api/v1/debts/payments/pending-confirmation').flush([]);
    httpTesting
      .expectOne('/api/v1/debts/settlements/simplified/transfers/pending-confirmation')
      .flush([]);
    httpTesting.expectOne('/api/v1/debts/settlements/simplified').flush({
      totalOpenAmount: 0,
      originalTransferCount: 0,
      simplifiedTransferCount: 0,
      transfers: [],
    });

    expect(resultDescription).toBe('Salário');
    expect(resultCategoryName).toBe('Assinaturas');
  });

  it('loads dashboard summaries and transactions for the selected month using GET requests', () => {
    let result: DashboardViewData | undefined;
    service.getDashboard('2026-08').subscribe((dashboard) => (result = dashboard));

    httpTesting.expectOne('/api/v1/dashboard').flush({
      balance: 999,
      totalIncome: 999,
      totalExpenses: 999,
      debtsSummary: { totalOwed: 0, totalToReceive: 0, openDebtsCount: 0 },
      budget: {
        referenceMonth: '2026-12',
        totalPlanned: 0,
        totalSpent: 0,
        totalRemaining: 0,
        categories: [],
      },
      monthlyTrend: [],
      budgetAlerts: [],
      goals: [],
      cashFlowProjection: {
        referenceDate: '2026-12-01',
        months: 6,
        currentRecordedBalance: 0,
        totalProjectedIncome: 0,
        totalProjectedExpenses: 0,
        projectedCumulativeBalance: 0,
        items: [],
      },
    });
    httpTesting.expectOne('/api/v1/users/me').flush({
      id: 'user-id',
      displayName: 'Conta demo',
      email: 'demo@financecontrol.local',
    });

    const incomeRequest = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/finance/incomes' &&
        request.params.get('from') === '2026-08-01' &&
        request.params.get('to') === '2026-08-31',
    );
    expect(incomeRequest.request.method).toBe('GET');
    incomeRequest.flush([
      {
        id: 'income-id',
        description: 'Salário',
        amount: 200,
        transactionDate: '2026-08-15',
        createdAt: '2026-08-15T12:00:00Z',
        updatedAt: '2026-08-15T12:00:00Z',
      },
    ]);

    const expenseRequest = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/finance/expenses' &&
        request.params.get('from') === '2026-08-01' &&
        request.params.get('to') === '2026-08-31',
    );
    expect(expenseRequest.request.method).toBe('GET');
    expenseRequest.flush([
      {
        id: 'expense-id',
        description: 'Mercado',
        amount: 50,
        transactionDate: '2026-08-20',
        category: 'FOOD',
        createdAt: '2026-08-20T12:00:00Z',
        updatedAt: '2026-08-20T12:00:00Z',
      },
    ]);
    httpTesting
      .expectOne('/api/v1/finance/categories')
      .flush([{ id: 'food-id', code: 'FOOD', name: 'Alimentação', defaultCategory: true }]);
    httpTesting.expectOne('/api/v1/debts').flush([]);
    httpTesting.expectOne('/api/v1/debts/payments/pending-confirmation').flush([]);
    httpTesting
      .expectOne('/api/v1/debts/settlements/simplified/transfers/pending-confirmation')
      .flush([]);
    httpTesting.expectOne('/api/v1/debts/settlements/simplified').flush({
      totalOpenAmount: 0,
      originalTransferCount: 0,
      simplifiedTransferCount: 0,
      transfers: [],
    });

    const summaryRequest = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/finance/summary' && request.params.get('month') === '2026-08',
    );
    expect(summaryRequest.request.method).toBe('GET');
    summaryRequest.flush({
      referenceMonth: '2026-08',
      totalIncome: 200,
      totalExpenses: 50,
      balance: 150,
    });

    const trendRequest = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/finance/trends' &&
        request.params.get('month') === '2026-08' &&
        request.params.get('months') === '6',
    );
    expect(trendRequest.request.method).toBe('GET');
    trendRequest.flush({
      referenceMonth: '2026-08',
      months: 6,
      items: [{ referenceMonth: '2026-08', totalIncome: 200, totalExpenses: 50, balance: 150 }],
    });

    const budgetRequest = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/finance/budgets' && request.params.get('month') === '2026-08',
    );
    expect(budgetRequest.request.method).toBe('GET');
    budgetRequest.flush({
      referenceMonth: '2026-08',
      totalPlanned: 100,
      totalSpent: 50,
      totalRemaining: 50,
      categories: [
        {
          category: 'FOOD',
          name: 'Alimentação',
          planned: 100,
          spent: 50,
          remaining: 50,
          usagePercentage: 50,
        },
      ],
    });

    expect(result!.summary.balance).toBe(150);
    expect(result!.summary.totalIncome).toBe(200);
    expect(result!.summary.budget.referenceMonth).toBe('2026-08');
    expect(result!.summary.monthlyTrend[0].referenceMonth).toBe('2026-08');
    expect(result!.recentTransactions.map((transaction) => transaction.description)).toEqual([
      'Mercado',
      'Salário',
    ]);
    expect(result!.categoryTotals[0]).toMatchObject({ name: 'Alimentação', amount: 50 });
  });

  it('sends finance mutations only through versioned BFF endpoints', () => {
    const incomeRequest = {
      description: 'Salário',
      amount: 5000,
      transactionDate: '2026-08-01',
    };
    const expenseRequest = {
      description: 'Mercado',
      amount: 350.5,
      transactionDate: '2026-08-02',
      category: 'FOOD' as const,
    };

    service.createIncome(incomeRequest).subscribe();
    const createIncome = httpTesting.expectOne('/api/v1/finance/incomes');
    expect(createIncome.request.method).toBe('POST');
    expect(createIncome.request.body).toEqual(incomeRequest);
    createIncome.flush({ id: 'income-id', ...incomeRequest, createdAt: '', updatedAt: '' });

    service.updateIncome('income-id', incomeRequest).subscribe();
    const updateIncome = httpTesting.expectOne('/api/v1/finance/incomes/income-id');
    expect(updateIncome.request.method).toBe('PUT');
    updateIncome.flush({ id: 'income-id', ...incomeRequest, createdAt: '', updatedAt: '' });

    service.deleteIncome('income-id').subscribe();
    const deleteIncome = httpTesting.expectOne('/api/v1/finance/incomes/income-id');
    expect(deleteIncome.request.method).toBe('DELETE');
    deleteIncome.flush(null);

    service.createExpense(expenseRequest).subscribe();
    const createExpense = httpTesting.expectOne('/api/v1/finance/expenses');
    expect(createExpense.request.method).toBe('POST');
    expect(createExpense.request.body).toEqual(expenseRequest);
    createExpense.flush({ id: 'expense-id', ...expenseRequest, createdAt: '', updatedAt: '' });

    service.updateExpense('expense-id', expenseRequest).subscribe();
    const updateExpense = httpTesting.expectOne('/api/v1/finance/expenses/expense-id');
    expect(updateExpense.request.method).toBe('PUT');
    updateExpense.flush({ id: 'expense-id', ...expenseRequest, createdAt: '', updatedAt: '' });

    service.deleteExpense('expense-id').subscribe();
    const deleteExpense = httpTesting.expectOne('/api/v1/finance/expenses/expense-id');
    expect(deleteExpense.request.method).toBe('DELETE');
    deleteExpense.flush(null);
  });

  it('converts a finance transaction through the atomic BFF endpoint', () => {
    const request = {
      sourceType: 'EXPENSE' as const,
      targetType: 'INCOME' as const,
      description: 'Mercado',
      amount: 125.4,
      transactionDate: '2026-08-01',
      category: null,
    };
    let convertedId = '';

    service.convertTransaction('expense-id', request).subscribe((response) => {
      convertedId = response.id;
    });

    const conversion = httpTesting.expectOne('/api/v1/finance/transactions/expense-id/conversion');
    expect(conversion.request.method).toBe('POST');
    expect(conversion.request.body).toEqual(request);
    conversion.flush({
      sourceId: 'expense-id',
      sourceType: 'EXPENSE',
      id: 'converted-income-id',
      type: 'INCOME',
      description: 'Mercado',
      amount: 125.4,
      transactionDate: '2026-08-01',
      category: null,
      recurringTransactionId: null,
      createdAt: '2026-08-01T12:00:00Z',
      updatedAt: '2026-08-01T12:00:00Z',
    });

    expect(convertedId).toBe('converted-income-id');
  });

  it('sends debt and quick-person mutations only through versioned BFF endpoints', () => {
    const personRequest = { name: 'Ana', email: 'ana@example.com', isCurrentUser: false };
    service.createPerson(personRequest).subscribe();
    const createPerson = httpTesting.expectOne('/api/v1/people');
    expect(createPerson.request.method).toBe('POST');
    expect(createPerson.request.body).toEqual(personRequest);
    createPerson.flush({
      id: 'person-id',
      ...personRequest,
      createdAt: '',
      updatedAt: '',
    });

    const debtRequest = {
      description: 'Jantar',
      totalAmount: 120,
      paidByPersonId: 'payer-id',
      groupId: null,
      category: 'FOOD' as const,
      dueDate: null,
      shares: [{ personId: 'person-id', amount: 120 }],
    };
    service.createDebt(debtRequest).subscribe();
    const createDebt = httpTesting.expectOne('/api/v1/debts');
    expect(createDebt.request.method).toBe('POST');
    expect(createDebt.request.body).toEqual(debtRequest);
    createDebt.flush({});

    const updateRequest = {
      description: 'Jantar atualizado',
      paidByPersonId: 'payer-id',
      category: 'FOOD' as const,
      dueDate: null,
      shares: [{ personId: 'person-id', amount: 120 }],
    };
    service.updateDebt('debt-id', updateRequest).subscribe();
    const updateDebt = httpTesting.expectOne('/api/v1/debts/debt-id');
    expect(updateDebt.request.method).toBe('PUT');
    expect(updateDebt.request.body).toEqual(updateRequest);
    updateDebt.flush({});

    service.deleteDebt('debt-id').subscribe();
    const deleteDebt = httpTesting.expectOne('/api/v1/debts/debt-id');
    expect(deleteDebt.request.method).toBe('DELETE');
    deleteDebt.flush(null);
  });

  it('uses only BFF endpoints for payment confirmation and history', () => {
    const paymentRequest = {
      amount: 50,
      paymentDate: '2026-08-01',
      note: 'PIX',
    };

    service.createDebtPayment('debt-id', 'share-id', paymentRequest).subscribe();
    const createPayment = httpTesting.expectOne('/api/v1/debts/debt-id/shares/share-id/payments');
    expect(createPayment.request.method).toBe('POST');
    expect(createPayment.request.body).toEqual(paymentRequest);
    createPayment.flush({});

    service.getDebtPayments('debt-id').subscribe();
    const payments = httpTesting.expectOne('/api/v1/debts/debt-id/payments');
    expect(payments.request.method).toBe('GET');
    payments.flush([]);

    service.getPendingPaymentConfirmations().subscribe();
    const pending = httpTesting.expectOne('/api/v1/debts/payments/pending-confirmation');
    expect(pending.request.method).toBe('GET');
    pending.flush([]);

    service.confirmDebtPayment('debt-id', 'payment-id').subscribe();
    const confirm = httpTesting.expectOne('/api/v1/debts/debt-id/payments/payment-id/confirm');
    expect(confirm.request.method).toBe('POST');
    confirm.flush({});

    service.rejectDebtPayment('debt-id', 'payment-id').subscribe();
    const reject = httpTesting.expectOne('/api/v1/debts/debt-id/payments/payment-id/reject');
    expect(reject.request.method).toBe('POST');
    reject.flush({});

    service.getDebtHistory('debt-id').subscribe();
    const history = httpTesting.expectOne('/api/v1/debts/debt-id/history');
    expect(history.request.method).toBe('GET');
    history.flush([]);
  });

  it('requests the simplified plan for the selected group through the BFF', () => {
    service.getSimplifiedSettlements('group-id').subscribe();

    const request = httpTesting.expectOne(
      (candidate) =>
        candidate.url === '/api/v1/debts/settlements/simplified' &&
        candidate.params.get('groupId') === 'group-id',
    );
    expect(request.request.method).toBe('GET');
    request.flush({
      totalOpenAmount: 150,
      originalTransferCount: 3,
      simplifiedTransferCount: 2,
      transfers: [],
    });
  });

  it('uses only BFF endpoints for simplified settlement transfers', () => {
    const requestBody = {
      groupId: 'group-id',
      fromPersonId: 'payer-id',
      toPersonId: 'recipient-id',
      amount: 30,
      paymentDate: '2026-08-03',
      note: 'PIX',
    };

    service.getActiveSettlementTransfers('group-id').subscribe();
    const active = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/debts/settlements/simplified/transfers' &&
        request.params.get('groupId') === 'group-id',
    );
    expect(active.request.method).toBe('GET');
    active.flush([]);

    service.getPendingSettlementTransferConfirmations().subscribe();
    const pending = httpTesting.expectOne(
      '/api/v1/debts/settlements/simplified/transfers/pending-confirmation',
    );
    expect(pending.request.method).toBe('GET');
    pending.flush([]);

    service.recordSettlementTransfer(requestBody).subscribe();
    const record = httpTesting.expectOne('/api/v1/debts/settlements/simplified/transfers');
    expect(record.request.method).toBe('POST');
    expect(record.request.body).toEqual(requestBody);
    record.flush({});

    service.confirmSettlementTransfer('transfer-id').subscribe();
    const confirm = httpTesting.expectOne(
      '/api/v1/debts/settlements/simplified/transfers/transfer-id/confirm',
    );
    expect(confirm.request.method).toBe('POST');
    confirm.flush({});

    service.rejectSettlementTransfer('transfer-id').subscribe();
    const reject = httpTesting.expectOne(
      '/api/v1/debts/settlements/simplified/transfers/transfer-id/reject',
    );
    expect(reject.request.method).toBe('POST');
    reject.flush({});
  });

  it('uses only protected BFF endpoints for the notification center', () => {
    service.syncNotificationAlerts().subscribe();
    const sync = httpTesting.expectOne('/api/v1/notifications/sync');
    expect(sync.request.method).toBe('POST');
    expect(sync.request.body).toBeNull();
    sync.flush({ createdCount: 0, syncedAt: '2026-08-10T12:00:00Z' });

    service.getNotifications(true, 20).subscribe();
    const list = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/notifications' &&
        request.params.get('unreadOnly') === 'true' &&
        request.params.get('limit') === '20',
    );
    expect(list.request.method).toBe('GET');
    list.flush([]);

    service.getUnreadNotificationCount().subscribe();
    const count = httpTesting.expectOne('/api/v1/notifications/unread-count');
    expect(count.request.method).toBe('GET');
    count.flush({ unreadCount: 2 });

    service.markNotificationAsRead('notification-id').subscribe();
    const markRead = httpTesting.expectOne('/api/v1/notifications/notification-id/read');
    expect(markRead.request.method).toBe('POST');
    expect(markRead.request.body).toBeNull();
    markRead.flush({});

    service.markAllNotificationsAsRead().subscribe();
    const markAll = httpTesting.expectOne('/api/v1/notifications/read-all');
    expect(markAll.request.method).toBe('POST');
    expect(markAll.request.body).toBeNull();
    markAll.flush({ unreadCount: 0 });

    service.getNotificationPreferences().subscribe();
    const getPreferences = httpTesting.expectOne('/api/v1/notifications/preferences');
    expect(getPreferences.request.method).toBe('GET');
    getPreferences.flush({ preferences: [] });

    const preferences = {
      preferences: [
        {
          type: 'DEBT_CREATED' as const,
          inAppEnabled: true,
          pushEnabled: true,
          emailEnabled: false,
        },
      ],
    };
    service.updateNotificationPreferences(preferences).subscribe();
    const updatePreferences = httpTesting.expectOne('/api/v1/notifications/preferences');
    expect(updatePreferences.request.method).toBe('PUT');
    expect(updatePreferences.request.body).toEqual(preferences);
    updatePreferences.flush(preferences);

    service.getPushNotificationConfiguration().subscribe();
    const configuration = httpTesting.expectOne('/api/v1/notifications/push/configuration');
    expect(configuration.request.method).toBe('GET');
    configuration.flush({ isConfigured: false, publicKey: null });

    service.getPushSubscriptions().subscribe();
    const subscriptions = httpTesting.expectOne('/api/v1/notifications/push/subscriptions');
    expect(subscriptions.request.method).toBe('GET');
    subscriptions.flush([]);

    const pushSubscription = {
      endpoint: 'https://push.example/subscription',
      p256Dh: 'p256dh',
      auth: 'auth',
      deviceName: 'Test browser',
    };
    service.createPushSubscription(pushSubscription).subscribe();
    const createSubscription = httpTesting.expectOne('/api/v1/notifications/push/subscriptions');
    expect(createSubscription.request.method).toBe('POST');
    expect(createSubscription.request.body).toEqual(pushSubscription);
    createSubscription.flush({});

    service.removePushSubscription('subscription-id').subscribe();
    const removeSubscription = httpTesting.expectOne(
      '/api/v1/notifications/push/subscriptions/subscription-id',
    );
    expect(removeSubscription.request.method).toBe('DELETE');
    removeSubscription.flush(null);

    service.unsubscribeCurrentPushEndpoint(pushSubscription.endpoint).subscribe();
    const unsubscribe = httpTesting.expectOne(
      '/api/v1/notifications/push/subscriptions/unsubscribe',
    );
    expect(unsubscribe.request.method).toBe('POST');
    expect(unsubscribe.request.body).toEqual({ endpoint: pushSubscription.endpoint });
    unsubscribe.flush(null);
  });

  it('requests AI analysis only through the protected BFF endpoint', () => {
    service.analyzeFinancialLife('2026-08').subscribe();

    const request = httpTesting.expectOne('/api/v1/ai/analyze');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ month: '2026-08' });
    request.flush({
      generatedAt: '2026-08-04T12:00:00Z',
      provider: 'mock',
      referenceMonth: '2026-08',
      overview: 'Resumo',
      metrics: {},
      financeInsights: [],
      debtInsights: [],
      recommendations: [],
    });
  });

  it('sends financial questions only to the protected BFF endpoint', () => {
    service.askAboutFinancialLife('Quem ainda me deve?').subscribe();

    const request = httpTesting.expectOne('/api/v1/ai/ask');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ question: 'Quem ainda me deve?' });
    request.flush({
      generatedAt: '2026-08-04T12:00:00Z',
      provider: 'mock',
      answer: 'Ana ainda deve R$ 50,00.',
      suggestedQuestions: [],
    });
  });

  it('manages goals and projections only through protected BFF endpoints', () => {
    const goal = {
      name: 'Reserva',
      targetAmount: 10000,
      currentAmount: 2500,
      targetDate: '2027-02-10',
    };

    service.getFinancialGoals().subscribe();
    const list = httpTesting.expectOne('/api/v1/finance/goals');
    expect(list.request.method).toBe('GET');
    list.flush([]);

    service.getFinancialGoal('goal-id').subscribe();
    const detail = httpTesting.expectOne('/api/v1/finance/goals/goal-id');
    expect(detail.request.method).toBe('GET');
    detail.flush({ id: 'goal-id', ...goal });

    service.createFinancialGoal(goal).subscribe();
    const create = httpTesting.expectOne('/api/v1/finance/goals');
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual(goal);
    create.flush({ id: 'goal-id', ...goal });

    service.updateFinancialGoal('goal-id', goal).subscribe();
    const update = httpTesting.expectOne('/api/v1/finance/goals/goal-id');
    expect(update.request.method).toBe('PUT');
    update.flush({ id: 'goal-id', ...goal });

    service.deleteFinancialGoal('goal-id').subscribe();
    const remove = httpTesting.expectOne('/api/v1/finance/goals/goal-id');
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null);

    service.getFinancialGoalContributions('goal-id').subscribe();
    const contributionList = httpTesting.expectOne('/api/v1/finance/goals/goal-id/contributions');
    expect(contributionList.request.method).toBe('GET');
    contributionList.flush([]);

    const contribution = {
      amount: 500,
      contributionDate: '2026-08-11',
      note: 'Economia do mês',
      sourceIncomeId: 'income-id',
    };
    service.createFinancialGoalContribution('goal-id', contribution).subscribe();
    const createContribution = httpTesting.expectOne('/api/v1/finance/goals/goal-id/contributions');
    expect(createContribution.request.method).toBe('POST');
    expect(createContribution.request.body).toEqual(contribution);
    createContribution.flush({
      id: 'contribution-id',
      financialGoalId: 'goal-id',
      amount: contribution.amount,
      contributionDate: contribution.contributionDate,
      note: contribution.note,
      source: {
        incomeId: contribution.sourceIncomeId,
        description: 'Salário mensal',
        incomeAmount: 8000,
        transactionDate: '2026-08-05',
      },
    });

    service.deleteFinancialGoalContribution('goal-id', 'contribution-id').subscribe();
    const deleteContribution = httpTesting.expectOne(
      '/api/v1/finance/goals/goal-id/contributions/contribution-id',
    );
    expect(deleteContribution.request.method).toBe('DELETE');
    deleteContribution.flush(null);

    service.getCashFlowProjection(6).subscribe();
    const projection = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/finance/projections/cash-flow' &&
        request.params.get('months') === '6',
    );
    expect(projection.request.method).toBe('GET');
    projection.flush({ items: [] });
  });

  it('loads and exports analytical reports only through protected BFF endpoints', () => {
    service.getReportOverview('2026-01', '2026-06').subscribe();
    const overview = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/reports/overview' &&
        request.params.get('from') === '2026-01' &&
        request.params.get('to') === '2026-06',
    );
    expect(overview.request.method).toBe('GET');
    overview.flush({
      fromMonth: '2026-01',
      toMonth: '2026-06',
      monthCount: 6,
      generatedAt: '2026-08-26T12:00:00Z',
      finance: { months: [], expenseCategories: [], topExpenses: [] },
      debts: { months: [], categories: [], topDebts: [] },
      highlights: {},
    });

    service.exportReportCsv('2026-01', '2026-06').subscribe();
    const exportRequest = httpTesting.expectOne(
      (request) =>
        request.url === '/api/v1/reports/export.csv' &&
        request.params.get('from') === '2026-01' &&
        request.params.get('to') === '2026-06',
    );
    expect(exportRequest.request.method).toBe('GET');
    expect(exportRequest.request.responseType).toBe('blob');
    exportRequest.flush(new Blob(['report'], { type: 'text/csv' }));
  });

  it('sends the friend request to the versioned BFF endpoint and accepts the empty 202 of P6', () => {
    let completed = false;
    service.sendFriendRequest('alguem@exemplo.com').subscribe({
      next: () => undefined,
      complete: () => (completed = true),
    });
    const request = httpTesting.expectOne('/api/v1/friends/requests');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ email: 'alguem@exemplo.com' });
    expect(request.request.responseType).toBe('json');

    // P6: 202 sem corpo, igual para qualquer destinatário; o cliente não pode esperar dados do alvo.
    request.flush(null, { status: 202, statusText: 'Accepted' });

    expect(completed).toBe(true);
  });

  it('item 14 — a Idempotency-Key só segue quando é dada, e igual nas duas criações', () => {
    const incomeRequest = {
      description: 'Freela',
      amount: 300,
      transactionDate: '2026-12-27',
    };
    const expenseRequest = {
      description: 'Mercado offline',
      amount: 42.5,
      transactionDate: '2026-12-27',
      category: 'OTHER' as const,
    };

    // Sem chave (caminho de hoje): nenhum cabeçalho novo.
    service.createIncome(incomeRequest).subscribe();
    const plain = httpTesting.expectOne('/api/v1/finance/incomes');
    expect(plain.request.headers.has('Idempotency-Key')).toBe(false);
    plain.flush({ id: 'income-id', ...incomeRequest, createdAt: '', updatedAt: '' });

    // Com chave: a mesma chave que a fila guardou, para o reenvio não duplicar (C4).
    service.createIncome(incomeRequest, 'chave-14').subscribe();
    const keyedIncome = httpTesting.expectOne('/api/v1/finance/incomes');
    expect(keyedIncome.request.headers.get('Idempotency-Key')).toBe('chave-14');
    expect(keyedIncome.request.body).toEqual(incomeRequest);
    keyedIncome.flush({ id: 'income-id', ...incomeRequest, createdAt: '', updatedAt: '' });

    service.createExpense(expenseRequest, 'chave-14-b').subscribe();
    const keyedExpense = httpTesting.expectOne('/api/v1/finance/expenses');
    expect(keyedExpense.request.headers.get('Idempotency-Key')).toBe('chave-14-b');
    expect(keyedExpense.request.body).toEqual(expenseRequest);
    keyedExpense.flush({ id: 'expense-id', ...expenseRequest, createdAt: '', updatedAt: '' });
  });
});
