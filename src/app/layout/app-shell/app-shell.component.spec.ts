import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../core/auth/auth.service';
import { DebtNotificationsService } from '../../core/debts/debt-notifications.service';
import { NotificationCenterService } from '../../core/notifications/notification-center.service';
import { memoryStorageProvider } from '../../core/offline/memory-storage';
import { OfflineAccessService } from '../../core/offline/offline-access.service';
import { OfflineSyncService } from '../../core/offline/offline-sync.service';
import { AppShellComponent } from './app-shell.component';

describe('AppShellComponent — selo de dados salvos (item 14, C2/C5)', () => {
  const auth = {
    userEmail: () => 'ana@exemplo.com',
    userDisplayName: () => 'Ana',
    isOffline: () => true,
    isAuthenticated: () => true,
    session: () => ({ user: { id: 'user-id' } }),
    reconnect: vi.fn(() => NEVER),
    logout: vi.fn(() => NEVER),
    clearSession: vi.fn(),
  };

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AppShellComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        {
          provide: DebtNotificationsService,
          useValue: { pendingCount: () => 0, refresh: vi.fn() },
        },
        {
          provide: NotificationCenterService,
          useValue: {
            notifications: () => [],
            unreadCount: () => 0,
            changes$: NEVER,
            start: vi.fn(),
            stop: vi.fn(),
          },
        },
        {
          provide: OfflineSyncService,
          useValue: { sync: vi.fn(() => Promise.resolve(0)) },
        },
        memoryStorageProvider().provider,
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
  });

  it('mostra a data da última sincronização, não só «offline»', () => {
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount('user-id');
    offline.setEnabled(true);
    offline.remember('user-id', '/api/v1/dashboard', { balance: 1 });
    offline.markStale('2026-12-27T10:15:00.000Z');

    const fixture = TestBed.createComponent(AppShellComponent);
    fixture.detectChanges();
    const banner = (fixture.nativeElement as HTMLElement).querySelector('.offline-banner');

    expect(banner).not.toBeNull();
    expect(banner?.getAttribute('role')).toBe('status');
    expect(banner?.textContent).toContain('Dados salvos neste navegador');
    expect(banner?.textContent).toContain('27/12/2026');
  });

  it('C5 — sem selo (dados frescos), a faixa não aparece', () => {
    const offline = TestBed.inject(OfflineAccessService);
    offline.bindAccount('user-id');
    offline.clearStale();

    const fixture = TestBed.createComponent(AppShellComponent);
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).querySelector('.offline-banner')).toBeNull();
  });
});
