import { CurrencyPipe, DatePipe, DecimalPipe, PercentPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { finalize, Subscription } from 'rxjs';

import {
  CategoryTotal,
  DailyPulsePoint,
  DashboardViewData,
  FinanceControlApiService,
} from '../../core/api/finance-control-api.service';
import { DailyPulseChartComponent } from './daily-pulse-chart.component';
import {
  AiAnalysisResponse,
  BudgetCategoryResponse,
  CashFlowProjectionMonthResponse,
  DashboardResponse,
  DebtResponse,
  ExpenseResponse,
  FinanceCategory,
  FinanceCategoryResponse,
  FinanceTrendMonth,
  FinancialGoalResponse,
  IncomeResponse,
  PaymentResponse,
  SettlementTransferResponse,
  UserProfileResponse,
} from '../../core/api/api.models';
import { AuthService } from '../../core/auth/auth.service';
import { DebtNotificationsService } from '../../core/debts/debt-notifications.service';
import { NotificationCenterService } from '../../core/notifications/notification-center.service';
import { OfflineAccessService } from '../../core/offline/offline-access.service';

const CATEGORY_ICONS: Record<FinanceCategory, string> = {
  FOOD: 'FO',
  TRANSPORT: 'TR',
  RENT: 'MO',
  LEISURE: 'LA',
  HEALTH: 'SA',
  OTHER: 'OU',
};

const MONTH_CHOICES = [
  { value: 1, label: 'Jan' },
  { value: 2, label: 'Fev' },
  { value: 3, label: 'Mar' },
  { value: 4, label: 'Abr' },
  { value: 5, label: 'Mai' },
  { value: 6, label: 'Jun' },
  { value: 7, label: 'Jul' },
  { value: 8, label: 'Ago' },
  { value: 9, label: 'Set' },
  { value: 10, label: 'Out' },
  { value: 11, label: 'Nov' },
  { value: 12, label: 'Dez' },
] as const;

interface AiChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

@Component({
  selector: 'app-dashboard-page',
  imports: [CurrencyPipe, DatePipe, DecimalPipe, PercentPipe, RouterLink, DailyPulseChartComponent],
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardPage {
  private readonly destroyRef = inject(DestroyRef);
  private readonly api = inject(FinanceControlApiService);
  private readonly debtNotifications = inject(DebtNotificationsService);
  private readonly notificationCenter = inject(NotificationCenterService);
  private readonly auth = inject(AuthService);
  private readonly offline = inject(OfflineAccessService);
  private dashboardRequest?: Subscription;

  protected readonly data = signal<DashboardViewData | null>(null);
  protected readonly isLoading = signal(true);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly actionMessage = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly processingPaymentId = signal<string | null>(null);
  protected readonly processingSettlementTransferId = signal<string | null>(null);
  protected readonly aiAnalysis = signal<AiAnalysisResponse | null>(null);
  protected readonly isAnalyzing = signal(false);
  protected readonly aiError = signal<string | null>(null);
  protected readonly aiQuestion = signal('');
  protected readonly aiConversation = signal<AiChatMessage[]>([]);
  protected readonly isAskingAi = signal(false);
  protected readonly aiQuestionError = signal<string | null>(null);
  protected readonly selectedMonth = signal(this.offlineMonthOrToday());
  protected readonly monthPickerOpen = signal(false);
  protected readonly displayedYear = signal(Number(this.selectedMonth().slice(0, 4)));
  protected readonly monthChoices = MONTH_CHOICES;
  protected readonly suggestedQuestions = signal<string[]>([
    'Quem ainda me deve dinheiro?',
    'De onde acumulei minhas dívidas?',
    'Quanto gastei com alimentação?',
    'Consigo atingir minha meta?',
  ]);
  protected readonly referenceMonth = computed(() => this.monthTitle(this.selectedMonth()));

  @ViewChild('monthSelectorContainer')
  private monthSelectorContainer?: ElementRef<HTMLElement>;

  @ViewChild('monthSelectorButton')
  private monthSelectorButton?: ElementRef<HTMLButtonElement>;

  protected readonly balanceTrend = computed(() => {
    const summary = this.data()?.summary;
    if (!summary || summary.totalIncome === 0) {
      return 0;
    }

    return summary.balance / summary.totalIncome;
  });

  protected readonly dailyPulsePoints = computed<DailyPulsePoint[]>(() => {
    const view = this.data();
    if (!view) return [];
    if (view.dailyPulse) return view.dailyPulse;
    const byDay = new Map<number, DailyPulsePoint>();
    for (const tx of view.recentTransactions) {
      const day = Number(tx.transactionDate.slice(8, 10));
      if (!Number.isInteger(day) || day < 1 || day > 31) continue;
      const entry = byDay.get(day) ?? { day, income: 0, expense: 0 };
      if (tx.kind === 'income') entry.income += tx.amount;
      else entry.expense += tx.amount;
      byDay.set(day, entry);
    }
    return [...byDay.values()].sort((a, b) => a.day - b.day);
  });

  protected readonly recentSharedDebts = computed(() =>
    (this.data()?.debts ?? [])
      .filter((debt) => !debt.createdByCurrentUser)
      .sort(
        (first, second) =>
          new Date(second.createdAt).getTime() - new Date(first.createdAt).getTime(),
      )
      .slice(0, 4),
  );

  constructor() {
    this.loadDashboard();
    this.notificationCenter.changes$
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.loadDashboard());
  }

  protected loadDashboard(referenceMonth = this.selectedMonth()): void {
    this.dashboardRequest?.unsubscribe();
    this.isLoading.set(true);
    this.errorMessage.set(null);

    const offlineUserId = this.auth.isOffline?.() ? this.auth.session()?.user.id : null;
    if (offlineUserId) {
      // Numa sessão offline o `getDashboard` é um forkJoin de nove pedidos: uma chave que falte
      // derruba a tela inteira e mostrava o aviso do BFF (B1-a). Aqui monta-se o resumo com as
      // leituras que a cópia tem, e cada uma que falte fica só a sua parte por mostrar.
      const data = this.offlineDashboard(referenceMonth, offlineUserId);
      this.isLoading.set(false);
      if (data) {
        this.data.set(data);
        this.debtNotifications.setCount(
          data.pendingConfirmations.length + data.pendingSettlementConfirmations.length,
        );
      } else {
        this.handleError(new HttpErrorResponse({ status: 0 }));
      }
      return;
    }

    this.dashboardRequest = this.api
      .getDashboard(referenceMonth)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.isLoading.set(false)),
      )
      .subscribe({
        next: (data) => {
          this.data.set(data);
          this.debtNotifications.setCount(
            data.pendingConfirmations.length + data.pendingSettlementConfirmations.length,
          );
        },
        error: (error: unknown) => this.handleError(error),
      });
  }

  /**
   * Resumo a partir da cópia local: cada leitura vem do cache e, quando falta, usa um valor vazio
   * em vez de arrastar o `forkJoin` (B1-a). `null` só quando não há resumo nenhum para mostrar.
   */
  private offlineDashboard(month: string, userId: string): DashboardViewData | null {
    const read = (key: string): unknown => this.offline.recall(userId, key)?.value ?? null;
    const [year, monthNumber] = month.split('-').map(Number);
    const lastDay = new Date(year, monthNumber, 0).getDate();
    const range = `from=${month}-01&to=${month}-${String(lastDay).padStart(2, '0')}`;
    const summary = read('/api/v1/dashboard') as DashboardResponse | null;
    if (!summary) return null;

    const incomes = (read(`/api/v1/finance/incomes?${range}`) as IncomeResponse[] | null) ?? [];
    const expenses = (read(`/api/v1/finance/expenses?${range}`) as ExpenseResponse[] | null) ?? [];
    const categories =
      (read('/api/v1/finance/categories') as FinanceCategoryResponse[] | null) ?? [];
    const debts = (read('/api/v1/debts') as DebtResponse[] | null) ?? [];
    const pendingConfirmations =
      (read('/api/v1/debts/payments/pending-confirmation') as PaymentResponse[] | null) ?? [];
    const pendingSettlementConfirmations =
      (read('/api/v1/debts/settlements/simplified/transfers/pending-confirmation') as
        | SettlementTransferResponse[]
        | null) ?? [];
    const settlements = (read('/api/v1/debts/settlements/simplified') as
      | DashboardViewData['settlements']
      | null) ?? {
      totalOpenAmount: 0,
      originalTransferCount: 0,
      simplifiedTransferCount: 0,
      transfers: [],
    };
    const currentUser = read('/api/v1/users/me') as UserProfileResponse | null;

    return {
      summary,
      currentUser: currentUser
        ? { id: currentUser.id, displayName: currentUser.displayName, email: currentUser.email }
        : {
            id: userId,
            displayName: this.auth.session()?.user.displayName ?? '',
            email: this.auth.session()?.user.email ?? '',
          },
      recentTransactions: this.api.buildRecentTransactions(incomes, expenses),
      categoryTotals: this.api.buildCategoryTotals(expenses, categories),
      dailyPulse: this.api.buildDailyPulse(incomes, expenses),
      debts,
      pendingConfirmations,
      pendingSettlementConfirmations,
      settlements,
    };
  }

  protected toggleMonthPicker(): void {
    if (this.monthPickerOpen()) {
      this.closeMonthPicker();
      return;
    }

    this.displayedYear.set(Number(this.selectedMonth().slice(0, 4)));
    this.monthPickerOpen.set(true);
  }

  protected closeMonthPicker(restoreFocus = true): void {
    this.monthPickerOpen.set(false);
    if (restoreFocus) {
      this.monthSelectorButton?.nativeElement.focus();
    }
  }

  protected changeDisplayedYear(offset: number): void {
    this.displayedYear.update((year) => year + offset);
  }

  protected monthOptionLabel(monthNumber: number): string {
    return this.monthTitle(this.monthValue(this.displayedYear(), monthNumber));
  }

  protected isMonthSelected(monthNumber: number): boolean {
    return this.selectedMonth() === this.monthValue(this.displayedYear(), monthNumber);
  }

  protected isCurrentMonth(monthNumber: number): boolean {
    return this.currentMonth() === this.monthValue(this.displayedYear(), monthNumber);
  }

  protected selectMonth(monthNumber: number): void {
    if (!Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > 12) {
      return;
    }

    this.applyMonth(this.monthValue(this.displayedYear(), monthNumber));
  }

  protected selectCurrentMonth(): void {
    const month = this.currentMonth();
    this.displayedYear.set(Number(month.slice(0, 4)));
    this.applyMonth(month);
  }

  private applyMonth(month: string): void {
    this.closeMonthPicker();
    if (month === this.selectedMonth()) {
      return;
    }

    this.selectedMonth.set(month);
    this.aiAnalysis.set(null);
    this.aiError.set(null);
    this.loadDashboard(month);
  }

  @HostListener('document:pointerdown', ['$event'])
  protected closeMonthPickerOnOutsidePointer(event: PointerEvent): void {
    const container = this.monthSelectorContainer?.nativeElement;
    const target = event.target;
    if (
      this.monthPickerOpen() &&
      container &&
      target instanceof Node &&
      !container.contains(target)
    ) {
      this.closeMonthPicker(false);
    }
  }

  protected closeMonthPickerOnFocusOut(event: FocusEvent): void {
    const container = this.monthSelectorContainer?.nativeElement;
    const nextTarget = event.relatedTarget;
    if (
      this.monthPickerOpen() &&
      container &&
      nextTarget instanceof Node &&
      !container.contains(nextTarget)
    ) {
      this.closeMonthPicker(false);
    }
  }

  protected categoryIcon(category: FinanceCategory, name?: string): string {
    return (
      CATEGORY_ICONS[category] ??
      (name ?? category.replace(/^CUSTOM_/, '')).slice(0, 2).toLocaleUpperCase('pt-BR')
    );
  }

  protected categoryBarWidth(category: CategoryTotal): number {
    return Math.max(category.percentage * 100, category.amount > 0 ? 4 : 0);
  }

  protected trendBarHeight(item: FinanceTrendMonth, kind: 'income' | 'expense'): number {
    const trend = this.data()?.summary.monthlyTrend ?? [];
    const maximum = Math.max(
      1,
      ...trend.flatMap((month) => [month.totalIncome, month.totalExpenses]),
    );
    const value = kind === 'income' ? item.totalIncome : item.totalExpenses;
    return Math.max((value / maximum) * 100, value > 0 ? 4 : 0);
  }

  protected monthLabel(referenceMonth: string): string {
    const [year, month] = referenceMonth.split('-').map(Number);
    return new Intl.DateTimeFormat('pt-BR', { month: 'short' })
      .format(new Date(year, month - 1, 1))
      .replace('.', '');
  }

  private currentMonth(): string {
    const now = new Date();
    return this.monthValue(now.getFullYear(), now.getMonth() + 1);
  }

  /**
   * Numa sessão offline abre no mês que a cópia tem, não no de hoje (B1-b): quem ligou a opção a
   * 31 de Dezembro e abriu a 1 de Janeiro sem rede pediria um mês que nunca foi guardado e cairia
   * no aviso do BFF. O selo do shell diz de quando são os dados.
   */
  private offlineMonthOrToday(): string {
    if (!this.auth.isOffline?.()) return this.currentMonth();
    const userId = this.auth.session()?.user.id;
    return (userId ? this.offline.cachedMonth(userId) : null) ?? this.currentMonth();
  }

  private monthValue(year: number, month: number): string {
    return String(year) + '-' + String(month).padStart(2, '0');
  }

  private monthTitle(referenceMonth: string): string {
    const [year, month] = referenceMonth.split('-').map(Number);
    const title = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(
      new Date(year, month - 1, 1),
    );
    return title.charAt(0).toLocaleUpperCase('pt-BR') + title.slice(1);
  }

  protected budgetBarWidth(category: BudgetCategoryResponse): number {
    return Math.min(Math.max(category.usagePercentage, category.spent > 0 ? 3 : 0), 100);
  }

  protected goalProgress(goal: FinancialGoalResponse): number {
    return Math.min(Math.max(goal.progressPercentage, 0), 100);
  }

  protected goalStatusLabel(goal: FinancialGoalResponse): string {
    return { ACTIVE: 'Em andamento', COMPLETED: 'Concluída', OVERDUE: 'Prazo vencido' }[
      goal.status
    ];
  }

  protected projectionBarHeight(item: CashFlowProjectionMonthResponse): number {
    const projection = this.data()?.summary.cashFlowProjection.items ?? [];
    const maximum = Math.max(1, ...projection.map((month) => Math.abs(month.projectedNet)));
    return Math.max((Math.abs(item.projectedNet) / maximum) * 100, item.projectedNet !== 0 ? 4 : 0);
  }

  protected debtDescription(payment: PaymentResponse): string {
    return (
      this.data()?.debts.find((debt) => debt.id === payment.debtId)?.description ??
      'Dívida compartilhada'
    );
  }

  protected debtPositionLabel(debt: DebtResponse): string {
    if (debt.paidBy.isCurrentUser) {
      return 'Você pagou';
    }

    return debt.shares.some((share) => share.person.isCurrentUser)
      ? 'Você participa'
      : 'Compartilhada com você';
  }

  protected debtPositionAmount(debt: DebtResponse): number {
    if (debt.paidBy.isCurrentUser) {
      return debt.shares
        .filter((share) => !share.isPayer)
        .reduce((total, share) => total + share.remainingAmount, 0);
    }

    return (
      debt.shares.find((share) => share.person.isCurrentUser)?.remainingAmount ?? debt.totalAmount
    );
  }

  protected confirmPayment(payment: PaymentResponse): void {
    this.processPayment(payment, true);
  }

  protected rejectPayment(payment: PaymentResponse): void {
    this.processPayment(payment, false);
  }

  protected confirmSettlementTransfer(transfer: SettlementTransferResponse): void {
    this.processSettlementTransfer(transfer, true);
  }

  protected rejectSettlementTransfer(transfer: SettlementTransferResponse): void {
    this.processSettlementTransfer(transfer, false);
  }

  protected analyzeFinancialLife(): void {
    this.isAnalyzing.set(true);
    this.aiError.set(null);
    this.api
      .analyzeFinancialLife(this.selectedMonth())
      .pipe(finalize(() => this.isAnalyzing.set(false)))
      .subscribe({
        next: (analysis) => this.aiAnalysis.set(analysis),
        error: (error: unknown) => {
          this.aiError.set(
            error instanceof HttpErrorResponse && error.status === 429
              ? 'O limite temporário de análises foi atingido. Tente novamente em alguns minutos.'
              : 'Não foi possível gerar a análise agora. Tente novamente em instantes.',
          );
        },
      });
  }

  protected updateAiQuestion(event: Event): void {
    this.aiQuestion.set((event.target as HTMLInputElement).value);
  }

  protected submitAiQuestion(event: Event): void {
    event.preventDefault();
    this.askAiQuestion(this.aiQuestion());
  }

  protected askSuggestedQuestion(question: string): void {
    this.aiQuestion.set(question);
    this.askAiQuestion(question);
  }

  private askAiQuestion(rawQuestion: string): void {
    const question = rawQuestion.trim();
    if (question.length < 3 || question.length > 500 || this.isAskingAi()) {
      return;
    }

    this.aiConversation.update((messages) => [...messages, { role: 'user', text: question }]);
    this.aiQuestion.set('');
    this.aiQuestionError.set(null);
    this.isAskingAi.set(true);
    this.api
      .askAboutFinancialLife(question)
      .pipe(finalize(() => this.isAskingAi.set(false)))
      .subscribe({
        next: (response) => {
          this.aiConversation.update((messages) => [
            ...messages,
            { role: 'assistant', text: response.answer },
          ]);
          this.suggestedQuestions.set(response.suggestedQuestions);
        },
        error: (error: unknown) => {
          this.aiQuestionError.set(
            error instanceof HttpErrorResponse && error.status === 429
              ? 'O limite temporário de perguntas foi atingido. Tente novamente em alguns minutos.'
              : 'Não foi possível responder agora. Tente novamente em instantes.',
          );
        },
      });
  }

  private processPayment(payment: PaymentResponse, confirm: boolean): void {
    this.processingPaymentId.set(payment.id);
    this.actionError.set(null);
    this.actionMessage.set(null);
    const request$ = confirm
      ? this.api.confirmDebtPayment(payment.debtId, payment.id)
      : this.api.rejectDebtPayment(payment.debtId, payment.id);

    request$.pipe(finalize(() => this.processingPaymentId.set(null))).subscribe({
      next: () => {
        this.actionMessage.set(confirm ? 'Pagamento confirmado.' : 'Pagamento recusado.');
        this.loadDashboard();
      },
      error: () =>
        this.actionError.set(
          confirm
            ? 'Não foi possível confirmar este pagamento.'
            : 'Não foi possível recusar este pagamento.',
        ),
    });
  }

  private processSettlementTransfer(transfer: SettlementTransferResponse, confirm: boolean): void {
    this.processingSettlementTransferId.set(transfer.id);
    this.actionError.set(null);
    this.actionMessage.set(null);
    const request$ = confirm
      ? this.api.confirmSettlementTransfer(transfer.id)
      : this.api.rejectSettlementTransfer(transfer.id);

    request$.pipe(finalize(() => this.processingSettlementTransferId.set(null))).subscribe({
      next: () => {
        this.actionMessage.set(
          confirm
            ? 'Transferência simplificada confirmada.'
            : 'Transferência simplificada recusada.',
        );
        this.loadDashboard();
      },
      error: () =>
        this.actionError.set(
          confirm
            ? 'Não foi possível confirmar esta transferência.'
            : 'Não foi possível recusar esta transferência.',
        ),
    });
  }

  private handleError(error: unknown): void {
    if (error instanceof HttpErrorResponse && error.status === 0) {
      this.errorMessage.set(
        'Não foi possível conectar ao BFF. Confirme se o ambiente está em execução.',
      );
      return;
    }

    this.errorMessage.set('Não foi possível carregar seu resumo financeiro agora.');
  }
}
