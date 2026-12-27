import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { Component, provideAppInitializer, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { NEVER } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DashboardPage } from '../../features/dashboard/dashboard.page';
import { FinancePage } from '../../features/finance/finance.page';
import { AppShellComponent } from '../../layout/app-shell/app-shell.component';
import {
  bootProductionWorker,
  PageRequestRecord,
  ProductionWorkerHarness,
} from '../../../testing/ngsw-worker-harness';
import { HTTP_INTERCEPTORS } from '../../app.config';
import { anonymousGuard, authGuard } from '../auth/auth.guard';
import { AuthService } from '../auth/auth.service';
import { authInterceptor } from '../auth/auth.interceptor';
import { authSessionInterceptor } from '../auth/auth-session.interceptor';
import { DebtNotificationsService } from '../debts/debt-notifications.service';
import { NotificationCenterService } from '../notifications/notification-center.service';
import { MemoryStorage, memoryStorageProvider } from './memory-storage';
import { OfflineAccessService } from './offline-access.service';
import { offlineCacheInterceptor } from './offline-cache.interceptor';
import { OfflineQueueService } from './offline-queue.service';
import { OFFLINE_STORAGE } from './offline-storage';
import { OfflineSyncService } from './offline-sync.service';
import { OfflineWarmupService } from './offline-warmup.service';

/**
 * Item 14 em produção, ao nível da aplicação: worker real + `FetchBackend` real + pilha
 * `HTTP_INTERCEPTORS` real. Cada ecrã é exercitado com uma rede que responde como o BFF ou
 * rejeita, e com um servidor que responde `504` a sério (rede ligada, gateway lento).
 */

const NODE_CRYPTO = `node:${'crypto'}`;
const USER = 'user-a';
const INDEX_HTML =
  '<!doctype html><html><head><title>Finance Control</title></head><body><app-root></app-root></body></html>';

/** Os outros interceptores, sem o bypass: a pilha que o PR #55 tinha em produção. */
const STACK_BEFORE_FIX = [authInterceptor, authSessionInterceptor, offlineCacheInterceptor];

type NetworkMode = 'online' | 'offline' | 'gateway-timeout';
let mode: NetworkMode;
let manifest: Record<string, unknown>;
let worker: ProductionWorkerHarness;

const NOW = new Date();
const MONTH = `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, '0')}`;

const summary = {
  balance: 1234.56,
  totalIncome: 8000,
  totalExpenses: 1500,
  debtsSummary: { totalOwed: 0, totalToReceive: 0, openDebtsCount: 0 },
  budget: {
    referenceMonth: MONTH,
    totalPlanned: 0,
    totalSpent: 0,
    totalRemaining: 0,
    categories: [],
  },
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

const income = {
  id: 'i1',
  description: 'Salário',
  amount: 8000,
  transactionDate: `${MONTH}-05`,
  createdAt: `${MONTH}-05T12:00:00Z`,
  updatedAt: `${MONTH}-05T12:00:00Z`,
  goalAllocatedAmount: 0,
  goalAvailableAmount: 8000,
};

const expense = {
  id: 'e1',
  description: 'Mercado',
  amount: 1500,
  transactionDate: `${MONTH}-01`,
  category: 'FOOD',
  createdAt: `${MONTH}-01T12:00:00Z`,
  updatedAt: `${MONTH}-01T12:00:00Z`,
};

const sessionPayload = () => ({
  accessToken: 'access-token-de-teste',
  tokenType: 'Bearer',
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  user: { id: USER, displayName: 'Ana', email: 'ana@exemplo.com' },
});

async function sha1Hex(text: string): Promise<string> {
  const crypto = (await import(/* @vite-ignore */ NODE_CRYPTO)) as {
    createHash(name: string): { update(value: string): { digest(encoding: string): string } };
  };
  return crypto.createHash('sha1').update(text).digest('hex');
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** O que o BFF responderia com a rede boa: os mesmos dados do spec de cópia do painel. */
function apiAnswer(path: string, request: Request): Response {
  if (path === '/api/v1/auth/refresh') return json(sessionPayload());
  if (path === '/api/v1/dashboard') return json(summary);
  // Perfil com a mesma forma do BFF: o shell lê `preferences.theme` ao abrir.
  if (path === '/api/v1/users/me')
    return json({
      id: USER,
      displayName: 'Ana',
      email: 'ana@exemplo.com',
      avatarUrl: null,
      emailConfirmed: true,
      preferences: {
        theme: 'system',
        emailNotificationsEnabled: true,
        pushNotificationsEnabled: true,
      },
    });
  if (path === '/api/v1/finance/incomes') return json([income]);
  if (path === '/api/v1/finance/expenses') {
    if (request.method === 'POST') return json(expense, 201);
    return json([expense]);
  }
  if (path === '/api/v1/finance/categories')
    return json([{ id: 1, code: 'FOOD', name: 'Alimentação', defaultCategory: true }]);
  if (path === '/api/v1/finance/budgets')
    return json({
      referenceMonth: MONTH,
      totalPlanned: 0,
      totalSpent: 0,
      totalRemaining: 0,
      categories: [],
    });
  if (path === '/api/v1/finance/goals') return json([]);
  if (path === '/api/v1/finance/recurring-transactions') return json([]);
  if (path === '/api/v1/finance/projections/cash-flow')
    return json({
      referenceDate: `${MONTH}-20`,
      months: 6,
      currentRecordedBalance: 0,
      totalProjectedIncome: 0,
      totalProjectedExpenses: 0,
      projectedCumulativeBalance: 0,
      items: [],
    });
  if (path === '/api/v1/debts/settlements/simplified')
    return json({
      totalOpenAmount: 0,
      originalTransferCount: 0,
      simplifiedTransferCount: 0,
      transfers: [],
    });
  return json([]);
}

/** A rede por baixo do worker e o servidor estático da página. */
async function serve(request: Request): Promise<Response> {
  if (mode === 'offline') throw new TypeError('Failed to fetch');
  const path = new URL(request.url).pathname;
  if (path === '/ngsw.json') return json(manifest);
  if (path === '/index.html')
    return new Response(INDEX_HTML, { status: 200, headers: { 'Content-Type': 'text/html' } });
  if (mode === 'gateway-timeout')
    return new Response(null, { status: 504, statusText: 'Gateway Timeout' });
  return apiAnswer(path, request);
}

beforeEach(async () => {
  mode = 'online';
  const hash = await sha1Hex(INDEX_HTML);
  manifest = {
    configVersion: 1,
    timestamp: Date.now(),
    index: '/index.html',
    assetGroups: [
      {
        name: 'app',
        installMode: 'prefetch',
        updateMode: 'prefetch',
        cacheQueryOptions: { ignoreVary: true },
        urls: ['/index.html'],
        patterns: [],
      },
    ],
    dataGroups: [],
    hashTable: { '/index.html': hash },
    navigationUrls: [{ positive: true, regex: '^\\/.*$' }],
    navigationRequestStrategy: 'performance',
  };
  worker = await bootProductionWorker(serve, import.meta.url);
  vi.stubGlobal('fetch', worker.fetchImpl);
  // O worker do build de produção já instalado pela visita anterior (o browser pede os assets
  // sem cabeçalho nenhum; só a API é que sai pelo interceptor de bypass).
  const installed = await worker.fetchImpl('/index.html');
  expect(installed.status).toBe(200);
  worker.resetLog();
});

afterEach(() => {
  vi.unstubAllGlobals();
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});

/**
 * Sessão aos olhos do ecrã (token em memória, não é sessão offline): o painel e as finanças pedem
 * ao BFF, como depois de um login online.
 */
function signedInAuth() {
  return {
    session: () => ({ user: { id: USER, displayName: 'Ana', email: 'ana@exemplo.com' } }),
    accessToken: () => 'access-token-de-teste',
    isOffline: () => false,
    // O shell chama `reconnect()` no arranque (`watchNetwork`); com rede, o mock não faz nada.
    reconnect: () => NEVER,
  };
}

/** TestBed mínimo para exercitar a pilha HTTP real com uma sessão online simulada. */
function configureOnlineStack(storage: MemoryStorage, interceptors = HTTP_INTERCEPTORS): void {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors(interceptors)),
      provideRouter([]),
      { provide: AuthService, useValue: signedInAuth() },
      { provide: OFFLINE_STORAGE, useValue: storage },
    ],
  });
}

/** Visita online com a opção ligada, pelo `prime()` real (forkJoin) até completar. */
async function primeOnlineCopy(storage: MemoryStorage): Promise<void> {
  configureOnlineStack(storage);
  const offline = TestBed.inject(OfflineAccessService);
  offline.bindAccount(USER);
  offline.setEnabled(true);
  offline.saveLocalIdentity(USER, 'Ana', 'ana@exemplo.com');
  const warmup = TestBed.inject(OfflineWarmupService);
  await new Promise<void>((resolve, reject) => {
    warmup.prime().subscribe({ next: () => resolve(), error: reject });
  });
  expect(warmup.dashboardReadiness(USER).complete, 'as nove chaves do painel').toBe(true);
}

function text(element: HTMLElement): string {
  // junta os espaços para «Não foi possível...» não partir entre nós de texto
  return (element.textContent ?? '').replace(/\s+/g, ' ');
}

describe('arranque sem rede com o worker de produção (AuthService real)', () => {
  function seedLocalCopy(storage: MemoryStorage): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: OFFLINE_STORAGE, useValue: storage }],
    });
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    offline.setEnabled(true);
    offline.remember(USER, '/api/v1/dashboard', summary);
    offline.saveLocalIdentity(USER, 'Ana', 'ana@exemplo.com');
    offline.unbindAccount();
    TestBed.resetTestingModule();
  }

  /** Arranque do dispositivo com o `AuthService` real e a pilha real por cima do worker. */
  function bootOnDevice(storage: MemoryStorage, interceptors = HTTP_INTERCEPTORS): AuthService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors(interceptors)),
        provideRouter([]),
        { provide: OFFLINE_STORAGE, useValue: storage },
      ],
    });
    return TestBed.inject(AuthService);
  }

  it('sem rede: o refresh leva ngsw-bypass, chega como status 0 e a sessão offline abre com selo', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const storage = new MemoryStorage();
    seedLocalCopy(storage);
    mode = 'offline';

    const auth = bootOnDevice(storage);
    await auth.initialize();

    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.isOffline()).toBe(true);
    expect(auth.accessToken()).toBeNull();
    expect(TestBed.inject(OfflineAccessService).isStale()).toBe(true);
    // O worker não respondeu por nenhuma tentativa: o pedido foi direto à rede e falhou.
    expect(worker.pageRequests.length, '1.ª tentativa + 2 repetições do arranque').toBe(3);
    for (const request of worker.pageRequests) {
      expect(request).toMatchObject<Partial<PageRequestRecord>>({
        url: 'http://localhost:4200/api/v1/auth/refresh',
        method: 'POST',
        bypass: true,
        respondedByWorker: false,
        status: 'network-error',
      });
    }
  }, 10_000);

  it('regressão (o bug de produção): sem o bypass, o worker real devolve 504 ao refresh e a sessão offline NÃO abre', async () => {
    const storage = new MemoryStorage();
    seedLocalCopy(storage);
    mode = 'offline';

    const auth = bootOnDevice(storage, STACK_BEFORE_FIX);
    await auth.initialize();

    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.isOffline()).toBe(false);
    expect(worker.pageRequests).toEqual([
      {
        url: 'http://localhost:4200/api/v1/auth/refresh',
        method: 'POST',
        bypass: false,
        respondedByWorker: true,
        status: 504,
      },
    ]);
  });

  it('rede ligada com 504 a sério: não abre sessão offline nem apaga a cópia, fica o login', async () => {
    const storage = new MemoryStorage();
    seedLocalCopy(storage);
    mode = 'gateway-timeout';

    const auth = bootOnDevice(storage);
    await auth.initialize();

    expect(auth.isOffline()).toBe(false);
    expect(auth.isAuthenticated()).toBe(false);
    // 504 é resposta do servidor, não 401: a cópia desta conta fica como estava.
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    expect(offline.recall(USER, '/api/v1/dashboard')?.value).toEqual(summary);
    // Uma única tentativa: 504 não é «sem resposta», não há repetição.
    expect(worker.pageRequests).toEqual([
      {
        url: 'http://localhost:4200/api/v1/auth/refresh',
        method: 'POST',
        bypass: true,
        respondedByWorker: false,
        status: 504,
      },
    ]);
  });
});

describe('painel com o worker de produção', () => {
  async function bootOfflineAndRender(
    storage: MemoryStorage,
  ): Promise<{ auth: AuthService; text: string }> {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mode = 'offline';
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        provideHttpClient(withInterceptors(HTTP_INTERCEPTORS)),
        provideRouter([]),
        { provide: OFFLINE_STORAGE, useValue: storage },
        { provide: DebtNotificationsService, useValue: { setCount: () => undefined } },
        { provide: NotificationCenterService, useValue: { changes$: NEVER } },
      ],
    });
    const auth = TestBed.inject(AuthService);
    await auth.initialize();
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
    return { auth, text: text(fixture.nativeElement as HTMLElement) };
  }

  it('sem rede: arranque offline real + painel aberto com o saldo e os lançamentos da cópia', async () => {
    const storage = new MemoryStorage();
    await primeOnlineCopy(storage);
    worker.resetLog();

    const { auth, text: screen } = await bootOfflineAndRender(storage);

    expect(auth.isOffline()).toBe(true);
    expect(screen).not.toContain('Resumo indisponível');
    expect(screen).not.toContain('Não foi possível conectar ao BFF');
    expect(screen).not.toContain('Não foi possível carregar seu resumo financeiro agora');
    expect(screen).toContain('1,234.56');
    expect(screen).toContain('Mercado');
    expect(screen).toContain('Salário');
  }, 10_000);

  it('regressão (o bug de produção): sem o bypass, o painel sem rede mostra o erro em vez da cópia', async () => {
    // A cópia foi guardada por um build anterior (pilha sem bypass); agora a rede cai.
    const storage = new MemoryStorage();
    configureOnlineStack(storage, STACK_BEFORE_FIX);
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    offline.setEnabled(true);
    offline.saveLocalIdentity(USER, 'Ana', 'ana@exemplo.com');
    expect(offline.enabled()).toBe(true);
    await new Promise<void>((resolve, reject) => {
      TestBed.inject(OfflineWarmupService)
        .prime()
        .subscribe({ next: () => resolve(), error: reject });
    });
    worker.resetLog();

    mode = 'offline';
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        provideHttpClient(withInterceptors(STACK_BEFORE_FIX)),
        provideRouter([]),
        { provide: AuthService, useValue: signedInAuth() },
        { provide: OFFLINE_STORAGE, useValue: storage },
        { provide: DebtNotificationsService, useValue: { setCount: () => undefined } },
        { provide: NotificationCenterService, useValue: { changes$: NEVER } },
      ],
    });
    // No injector do ecrã, a opção volta a estar ligada para esta conta: o interceptor de cópia
    // está armado, e mesmo assim não pode servir nada, porque o 504 é resposta do servidor.
    const armed = TestBed.inject(OfflineAccessService);
    armed.bindAccount(USER);
    expect(armed.enabled(), 'opção ligada nesta conta').toBe(true);
    expect(armed.recall(USER, '/api/v1/dashboard')?.value, 'a cópia existe').toEqual(summary);
    // Sessão ainda "online" aos olhos do ecrã (token em memória): o painel pede ao BFF.
    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(fixture.nativeElement as HTMLElement)).toContain('Resumo indisponível');
    });
    const screen = text(fixture.nativeElement as HTMLElement);

    expect(screen).not.toContain('Mercado');
    expect(screen).toContain('Não foi possível carregar seu resumo financeiro agora');
    expect(screen).not.toContain('Não foi possível conectar ao BFF');
    expect(worker.pageRequests.length).toBe(9);
    expect(worker.pageRequests.every((request) => !request.bypass)).toBe(true);
    expect(worker.pageRequests.every((request) => request.status === 504)).toBe(true);
  });

  it('504 a sério (rede ligada): a cópia NÃO é servida; o painel mostra a mensagem honesta', async () => {
    const storage = new MemoryStorage();
    await primeOnlineCopy(storage);
    worker.resetLog();

    // A cópia está lá e a opção está ligada nesta conta: o interceptor de cópia está mesmo armado.
    // A rede está ligada e o gateway responde 504 a sério.
    mode = 'gateway-timeout';
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        provideHttpClient(withInterceptors(HTTP_INTERCEPTORS)),
        provideRouter([]),
        { provide: AuthService, useValue: signedInAuth() },
        { provide: OFFLINE_STORAGE, useValue: storage },
        { provide: DebtNotificationsService, useValue: { setCount: () => undefined } },
        { provide: NotificationCenterService, useValue: { changes$: NEVER } },
      ],
    });
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    expect(offline.enabled(), 'opção ligada nesta conta').toBe(true);
    expect(offline.recall(USER, '/api/v1/dashboard')?.value, 'a cópia existe').toEqual(summary);

    const fixture = TestBed.createComponent(DashboardPage);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(fixture.nativeElement as HTMLElement)).toContain('Resumo indisponível');
    });
    const screen = text(fixture.nativeElement as HTMLElement);

    expect(screen).toContain('Não foi possível carregar seu resumo financeiro agora');
    expect(screen).not.toContain('Não foi possível conectar ao BFF');
    expect(screen, 'a cópia não pode aparecer').not.toContain('1,234.56');
    expect(screen).not.toContain('Mercado');
    const offlineAfter = TestBed.inject(OfflineAccessService);
    expect(offlineAfter.isStale(), 'a cópia não foi servida').toBe(false);
    // Nove leituras, todas saíram pelo bypass e receberam o 504 do servidor pela rede.
    expect(worker.pageRequests.length).toBe(9);
    for (const request of worker.pageRequests) {
      expect(request.bypass, request.url).toBe(true);
      expect(request.respondedByWorker, request.url).toBe(false);
      expect(request.status, request.url).toBe(504);
    }
  });
});

describe('finanças com o worker de produção', () => {
  function configureFinance(storage: MemoryStorage): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinancePage],
      providers: [
        provideHttpClient(withInterceptors(HTTP_INTERCEPTORS)),
        provideRouter([]),
        { provide: AuthService, useValue: signedInAuth() },
        { provide: NotificationCenterService, useValue: { changes$: NEVER } },
        { provide: OFFLINE_STORAGE, useValue: storage },
      ],
    });
  }

  /** Abre o formulário de nova despesa, preenche e submete; devolve o ecrã. */
  async function submitExpense(
    fixture: ReturnType<typeof TestBed.createComponent<FinancePage>>,
  ): Promise<string> {
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(text(fixture.nativeElement as HTMLElement)).not.toContain('Carregando lançamentos');
    });
    const element = fixture.nativeElement as HTMLElement;
    element.querySelector<HTMLButtonElement>('.page-header .primary-button')?.click();
    fixture.detectChanges();
    const description = element.querySelector<HTMLInputElement>('#transaction-description');
    const amount = element.querySelector<HTMLInputElement>('#transaction-amount');
    if (!description || !amount) throw new Error('campos do lançamento não apareceram');
    description.value = 'Mercado';
    description.dispatchEvent(new Event('input'));
    amount.value = '42.50';
    amount.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    element.querySelector<HTMLButtonElement>('.transaction-modal button[type="submit"]')?.click();
    // O envio é assíncrono (fetch real do browser por baixo): espera que o formulário feche
    // (guardado na fila) ou que o erro apareça dentro do modal (resposta do servidor).
    await vi.waitFor(() => {
      fixture.detectChanges();
      const modal = element.querySelector('.transaction-modal');
      if (modal && !modal.querySelector('.operation-error')) {
        throw new Error('envio ainda em curso');
      }
    });
    fixture.detectChanges();
    return text(element);
  }

  it('sem rede com a opção ligada: o POST leva ngsw-bypass, falha como status 0 e o lançamento fica na fila com a mesma chave', async () => {
    const storage = new MemoryStorage();
    mode = 'offline';
    configureFinance(storage);
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    offline.setEnabled(true);

    const fixture = TestBed.createComponent(FinancePage);
    fixture.detectChanges();
    const screen = await submitExpense(fixture);

    expect(screen).toContain('Sem internet');
    expect(screen).not.toContain('Não foi possível salvar agora');
    const pending = TestBed.inject(OfflineQueueService).read(USER);
    expect(pending).toHaveLength(1);
    expect(pending[0].url).toBe('/api/v1/finance/expenses');
    // A chave que foi para a fila é a que seguiu na primeira tentativa.
    const post = worker.pageRequests.find((request) => request.method === 'POST');
    expect(post).toBeDefined();
    expect(post?.bypass).toBe(true);
    expect(post?.respondedByWorker).toBe(false);
    expect(post?.status).toBe('network-error');
    const wire = worker.networkRequests.filter(
      (request) => request.method === 'POST' && request.url.endsWith('/api/v1/finance/expenses'),
    );
    expect(wire).toHaveLength(1);
    expect(wire[0].headers['idempotency-key']).toBe(pending[0].id);
  });

  it('regressão (o bug de produção): sem o bypass, o POST sem rede recebe 504 do worker e NÃO vai para a fila', async () => {
    const storage = new MemoryStorage();
    mode = 'offline';
    configureOnlineStack(storage, STACK_BEFORE_FIX);
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    offline.setEnabled(true);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [FinancePage],
      providers: [
        provideHttpClient(withInterceptors(STACK_BEFORE_FIX)),
        provideRouter([]),
        { provide: AuthService, useValue: signedInAuth() },
        { provide: NotificationCenterService, useValue: { changes$: NEVER } },
        { provide: OFFLINE_STORAGE, useValue: storage },
      ],
    });
    TestBed.inject(OfflineAccessService).bindAccount(USER);

    const fixture = TestBed.createComponent(FinancePage);
    fixture.detectChanges();
    const screen = await submitExpense(fixture);

    expect(TestBed.inject(OfflineQueueService).read(USER)).toHaveLength(0);
    expect(screen).not.toContain('Sem internet');
    expect(screen).toContain('Não foi possível salvar agora. Tente novamente em instantes.');
    const post = worker.pageRequests.find((request) => request.method === 'POST');
    expect(post).toMatchObject({ bypass: false, respondedByWorker: true, status: 504 });
  });

  it('504 a sério (rede ligada): não vai para a fila e mostra a mensagem honesta, não «sem internet»', async () => {
    const storage = new MemoryStorage();
    mode = 'gateway-timeout';
    configureFinance(storage);
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    offline.setEnabled(true);

    const fixture = TestBed.createComponent(FinancePage);
    fixture.detectChanges();
    const screen = await submitExpense(fixture);

    expect(TestBed.inject(OfflineQueueService).read(USER)).toHaveLength(0);
    expect(screen).toContain('Não foi possível salvar agora. Tente novamente em instantes.');
    expect(screen).not.toContain('Sem internet');
    expect(screen).not.toContain('Sem conexão com o servidor');
    const post = worker.pageRequests.find((request) => request.method === 'POST');
    expect(post).toMatchObject({ bypass: true, respondedByWorker: false, status: 504 });
  });
});

/**
 * O arranque tal como o utilizador o vê: `provideAppInitializer` a chamar o `AuthService.initialize()`
 * real, o `Router` com as mesmas guardas da app (`authGuard` na área privada, `anonymousGuard` no
 * login), o `AppShellComponent` real e o painel lá dentro. Antes desta prova só se via o
 * `AuthService` isolado; aqui vê-se o ecrã em que o arranque para: `/dashboard` com o selo, ou
 * `/login`.
 */
@Component({ selector: 'app-login-route-stub', template: '<h1>Login</h1>' })
class LoginRouteStub {}

@Component({ selector: 'app-dashboard-route-stub', template: '<p>Painel</p>' })
class DashboardRouteStub {}

describe('arranque pelo router com o worker de produção (guardas e AppShell reais)', () => {
  function configureRouterBoot(storage: MemoryStorage, interceptors = HTTP_INTERCEPTORS): void {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors(interceptors)),
        provideAppInitializer(() => inject(AuthService).initialize()),
        provideRouter([
          { path: 'login', component: LoginRouteStub, canActivate: [anonymousGuard] },
          {
            path: '',
            component: AppShellComponent,
            canActivate: [authGuard],
            children: [{ path: 'dashboard', component: DashboardRouteStub }],
          },
        ]),
        { provide: OFFLINE_STORAGE, useValue: storage },
        {
          provide: DebtNotificationsService,
          useValue: { pendingCount: () => 0, refresh: () => undefined, setCount: () => undefined },
        },
        {
          provide: NotificationCenterService,
          useValue: {
            notifications: () => [],
            unreadCount: () => 0,
            changes$: NEVER,
            start: () => undefined,
            stop: () => undefined,
            markAllAsRead: () => undefined,
            markAsRead: () => undefined,
          },
        },
        { provide: OfflineSyncService, useValue: { sync: vi.fn(() => Promise.resolve(0)) } },
      ],
    });
  }

  it('sem rede: o arranque chega a /dashboard (não a /login) e o shell mostra o selo com a data da cópia', async () => {
    const storage = new MemoryStorage();
    await primeOnlineCopy(storage);
    // A hora da cópia gravada no aquecimento: é esta que o selo tem de mostrar, não a do arranque.
    const savedAt = TestBed.inject(OfflineAccessService).lastSavedAt(USER);
    expect(savedAt, 'a cópia tem hora de gravação').not.toBeNull();
    const when = new Date(savedAt as string);
    const expected = `${String(when.getDate()).padStart(2, '0')}/${String(when.getMonth() + 1).padStart(2, '0')}/${when.getFullYear()} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`;
    worker.resetLog();
    mode = 'offline';

    configureRouterBoot(storage);
    const auth = TestBed.inject(AuthService);
    // O que o provideAppInitializer faz no arranque real: espera pelo initialize() antes das rotas.
    await auth.initialize();
    const harness = await RouterTestingHarness.create('/dashboard');
    harness.detectChanges();
    const router = TestBed.inject(Router);
    const shell = harness.routeNativeElement as HTMLElement;
    const banner = shell.querySelector('.offline-banner');

    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.isOffline()).toBe(true);
    expect(router.url).toBe('/dashboard');
    // Ficou no shell privado, com o painel lá dentro, e não no login.
    expect(shell.textContent).toContain('Painel');
    expect(shell.querySelector('input[type="password"]')).toBeNull();
    // O selo «desatualizado» do Web é esta faixa do shell, visível sem tocar em nada.
    expect(banner).not.toBeNull();
    expect(banner?.getAttribute('role')).toBe('status');
    const bannerText = text(banner as HTMLElement);
    expect(bannerText).toContain('Dados salvos neste navegador.');
    expect(bannerText).toContain(
      `Mostrando a última sincronização de ${expected}, sem conexão com o servidor.`,
    );
    expect(bannerText).not.toContain('lançamento espera');
    // O refresh saiu pelo bypass e falhou como falha de rede; o perfil (já em memória do shell)
    // leu a cópia sem marcar nada de novo.
    for (const request of worker.pageRequests) {
      expect(request.bypass, request.url).toBe(true);
      expect(request.respondedByWorker, request.url).toBe(false);
      expect(request.status, request.url).toBe('network-error');
    }
  }, 15_000);

  it('504 a sério do servidor (rede ligada): não restaura a sessão e manda para /login, sem selo', async () => {
    const storage = new MemoryStorage();
    await primeOnlineCopy(storage);
    worker.resetLog();
    mode = 'gateway-timeout';

    configureRouterBoot(storage);
    const auth = TestBed.inject(AuthService);
    await auth.initialize();
    const harness = await RouterTestingHarness.create('/dashboard');
    harness.detectChanges();
    const router = TestBed.inject(Router);

    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.isOffline()).toBe(false);
    expect(router.url).toBe('/login');
    expect(text(harness.routeNativeElement as HTMLElement)).toContain('Login');
    // A opção está ligada e a cópia existe, mas o 504 é resposta do servidor: nada é servido nem marcado.
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    expect(offline.enabled()).toBe(true);
    expect(offline.recall(USER, '/api/v1/dashboard')?.value).toEqual(summary);
    expect(offline.isStale()).toBe(false);
    // Uma única tentativa de refresh: 504 não é «sem resposta».
    expect(worker.pageRequests).toEqual([
      {
        url: 'http://localhost:4200/api/v1/auth/refresh',
        method: 'POST',
        bypass: true,
        respondedByWorker: false,
        status: 504,
      },
    ]);
  }, 15_000);

  it('regressão (o bug de produção): sem o bypass, o worker real devolve 504 ao arranque e o router manda para /login, sem selo', async () => {
    const storage = new MemoryStorage();
    await primeOnlineCopy(storage);
    worker.resetLog();
    mode = 'offline';

    configureRouterBoot(storage, STACK_BEFORE_FIX);
    const auth = TestBed.inject(AuthService);
    await auth.initialize();
    const harness = await RouterTestingHarness.create('/dashboard');
    harness.detectChanges();
    const router = TestBed.inject(Router);

    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.isOffline()).toBe(false);
    expect(router.url).toBe('/login');
    expect(text(harness.routeNativeElement as HTMLElement)).toContain('Login');
    // A cópia existe e a opção está ligada, mas o 504 do worker passa por resposta do servidor.
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount(USER);
    expect(offline.enabled()).toBe(true);
    expect(offline.recall(USER, '/api/v1/dashboard')?.value).toEqual(summary);
    expect(offline.isStale()).toBe(false);
    // Uma só tentativa: o 504 sintético do worker chega como resposta, não como falta de rede.
    expect(worker.pageRequests).toEqual([
      {
        url: 'http://localhost:4200/api/v1/auth/refresh',
        method: 'POST',
        bypass: false,
        respondedByWorker: true,
        status: 504,
      },
    ]);
  }, 15_000);
});
