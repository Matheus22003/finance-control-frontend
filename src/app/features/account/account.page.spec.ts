import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FinanceControlApiService } from '../../core/api/finance-control-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { WebPushNotificationService } from '../../core/notifications/web-push-notification.service';
import { memoryStorageProvider } from '../../core/offline/memory-storage';
import { OfflineAccessService } from '../../core/offline/offline-access.service';
import { dashboardCacheKeys, OfflineWarmupService } from '../../core/offline/offline-warmup.service';
import { AccountPage } from './account.page';

const PROFILE = {
  id: 'user-id',
  displayName: 'Ana',
  email: 'ana@exemplo.com',
  avatarUrl: null,
  preferences: {
    theme: 'system' as const,
    emailNotificationsEnabled: true,
    pushNotificationsEnabled: true,
  },
  createdAt: '2026-12-01T12:00:00Z',
};

describe('AccountPage — abertura sem rede (item 14, O2/O3/O4)', () => {
  const api = {
    getCurrentUser: vi.fn(() => of(PROFILE)),
    getAvatar: vi.fn(() => of(new Blob())),
    getNotificationPreferences: vi.fn(() => of({ preferences: [] })),
    getAccountDeletionEligibility: vi.fn(() => of({ canDelete: true, blockingReasons: [] })),
    getPushNotificationConfiguration: vi.fn(() => of({})),
  };
  // O aquecimento só é simulado aqui; a prova de que ele guarda dados está na spec dele (B1).
  // Como o serviço real, grava o resumo enquanto corre, para a página encontrar a cópia ao terminar,
  // e responde à pergunta de completude que a página faz antes de prometer.
  let offlineForWarmup: OfflineAccessService | null = null;
  let warmupCompletes = true;
  const warmup = {
    prime: vi.fn(() => {
      if (warmupCompletes) {
        for (const key of dashboardCacheKeys('2026-12')) {
          offlineForWarmup?.remember('user-id', key, {});
        }
      }
      return of({ summary: true, incomes: 3, expenses: 2, categories: true });
    }),
    dashboardReadiness: vi.fn((userId: string) => {
      const keys = dashboardCacheKeys('2026-12');
      const missing = keys.filter((key) => !offlineForWarmup?.recall(userId, key));
      return {
        month: '2026-12',
        ready: keys.length - missing.length,
        total: keys.length,
        complete: missing.length === 0,
        missing,
      };
    }),
  };
  const webPush = {
    supported: false,
    configured: vi.fn(() => false),
    subscribed: vi.fn(() => false),
    busy: vi.fn(() => false),
    refresh: vi.fn(),
    removeDevice: vi.fn(),
    devices: vi.fn(() => []),
    enableCurrentDevice: vi.fn(),
    disableCurrentDevice: vi.fn(),
    message: vi.fn(() => null),
  };

  let testStorage: ReturnType<typeof memoryStorageProvider>['storage'];

  beforeEach(() => {
    vi.clearAllMocks();
    warmupCompletes = true;
    TestBed.resetTestingModule();
    const memory = memoryStorageProvider();
    testStorage = memory.storage;
    TestBed.configureTestingModule({
      imports: [AccountPage],
      providers: [
        provideRouter([]),
        { provide: FinanceControlApiService, useValue: api },
        { provide: WebPushNotificationService, useValue: webPush },
        { provide: OfflineWarmupService, useValue: warmup },
        {
          provide: AuthService,
          useValue: {
            session: () => ({
              user: { id: 'user-id', displayName: 'Ana', email: 'ana@exemplo.com' },
            }),
            isAuthenticated: () => true,
            updateCurrentUser: vi.fn(),
          },
        },
        memory.provider,
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
  });

  /** Regista a conta como autenticada, como o arranque faz antes de a página abrir. */
  function bind(): OfflineAccessService {
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount('user-id');
    offlineForWarmup = offline;
    return offline;
  }

  it('O1/O2 — a opção aparece desligada numa instalação limpa, já dentro da conta', () => {
    bind();
    const fixture = TestBed.createComponent(AccountPage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    const toggle = element.querySelector<HTMLInputElement>('.offline-card input[type="checkbox"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.checked).toBe(false);
    expect(element.textContent).toContain('Desativado');
  });

  it('O3 — o texto do risco diz o que acontece, não uma advertência genérica', () => {
    bind();
    const fixture = TestBed.createComponent(AccountPage);
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).querySelector('.offline-card')?.textContent;

    expect(text).toContain('desbloqueado');
    expect(text).toContain('vê os dados');
    expect(text).toContain('neste navegador');
    expect(text).not.toContain('pode haver riscos');
  });

  it('O4 — ligar guarda e desligar apaga; a mensagem diz o que aconteceu', () => {
    const offline = bind();
    offline.remember('user-id', '/api/v1/dashboard', { balance: 5 });
    const fixture = TestBed.createComponent(AccountPage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const toggle = element.querySelector<HTMLInputElement>('.offline-card input[type="checkbox"]')!;

    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    // B1 — ligar relê as telas de dados antes de a promessa valer; a mensagem só confirma depois.
    expect(warmup.prime).toHaveBeenCalledTimes(1);
    expect(offline.enabled()).toBe(true);
    // Ligar deixa a conta reconhecível sem rede: a identidade fica gravada agora (a abertura
    // offline passa a estar disponível assim que houver dados de leitura guardados).
    offline.remember('user-id', '/api/v1/dashboard', { balance: 5 });
    expect(offline.localAccount()?.userId).toBe('user-id');
    expect(element.textContent).toContain('A opção está ligada');
    expect(element.textContent).toContain('3 receitas e 2 despesas');

    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(offline.enabled()).toBe(false);
    expect(offline.hasLocalData('user-id')).toBe(false);
    expect(element.textContent).toContain('apagados');
  });

  it('B1 — ligar sem nenhum dado guardado volta a desligar e diz porquê', () => {
    warmup.prime.mockReturnValueOnce(
      of({ summary: false, incomes: 0, expenses: 0, categories: false }),
    );
    const offline = bind();
    // Este cenário é o do servidor em baixo: nada chega a ser guardado.
    offlineForWarmup = null;
    warmupCompletes = false;
    const fixture = TestBed.createComponent(AccountPage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const toggle = element.querySelector<HTMLInputElement>('.offline-card input[type="checkbox"]')!;

    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    // Sem cópia a opção não fica ligada a prometer o que não tem (é o bloqueante do parecer).
    expect(offline.enabled()).toBe(false);
    expect(offline.hasLocalData('user-id')).toBe(false);
    expect(element.textContent).toContain('a opção ficou desligada');
    expect(element.textContent).not.toContain('A opção está ligada');
  });

  it('B1-a — cópia parcial (falta uma das nove) não liga a opção e diz o que faltou', () => {
    const offline = bind();
    // Sete das nove chaves gravadas por baixo (preferência ligada): `hasLocalData` responde `true`,
    // mas o painel é um forkJoin de nove.
    const keys = dashboardCacheKeys('2026-12');
    const values = Object.fromEntries(keys.slice(0, 7).map((key) => [key, {}]));
    testStorage.setItem('finance-control.offline-open:user-id', '1');
    testStorage.setItem(
      'finance-control.offline-cache:user-id',
      JSON.stringify({ userId: 'user-id', savedAt: new Date().toISOString(), values }),
    );
    offline.remember('user-id', '/api/v1/dashboard', {});
    warmupCompletes = false;
    const fixture = TestBed.createComponent(AccountPage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const toggle = element.querySelector<HTMLInputElement>('.offline-card input[type="checkbox"]')!;

    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    // Há sete chaves guardadas, e mesmo assim a opção não pode ficar ligada: o painel abriria no
    // aviso do BFF (é o bloqueante 1 do parecer do #55).
    expect(offline.enabled()).toBe(false);
    expect(element.textContent).toContain('7 de 9');
    expect(element.textContent).not.toContain('A opção está ligada');
  });
});
