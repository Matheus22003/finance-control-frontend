import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { AuthService } from '../../core/auth/auth.service';
import { DebtNotificationsService } from '../../core/debts/debt-notifications.service';
import { NotificationResponse } from '../../core/api/api.models';
import { NotificationCenterService } from '../../core/notifications/notification-center.service';
import { OfflineAccessService } from '../../core/offline/offline-access.service';
import { OfflineQueueService } from '../../core/offline/offline-queue.service';
import { OfflineSyncService } from '../../core/offline/offline-sync.service';
import { ThemeService } from '../../core/theme/theme.service';
import { UserProfileStateService } from '../../core/account/user-profile-state.service';
import { getProjectSupportConfiguration } from '../../core/config/project-support.config';
import { DialogBehaviorDirective } from '../../shared/a11y/dialog-behavior.directive';

@Component({
  selector: 'app-shell',
  imports: [DatePipe, RouterLink, RouterLinkActive, RouterOutlet, DialogBehaviorDirective],
  templateUrl: './app-shell.component.html',
  styleUrl: './app-shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppShellComponent {
  private readonly authService = inject(AuthService);
  private readonly debtNotifications = inject(DebtNotificationsService);
  private readonly notificationCenter = inject(NotificationCenterService);
  private readonly userProfileState = inject(UserProfileStateService);
  private readonly offlineAccess = inject(OfflineAccessService);
  private readonly offlineQueue = inject(OfflineQueueService);
  private readonly offlineSync = inject(OfflineSyncService);
  private readonly router = inject(Router);
  protected readonly themeService = inject(ThemeService);

  protected readonly userEmail = this.authService.userEmail;
  protected readonly userDisplayName = this.authService.userDisplayName;
  protected readonly isOffline = this.authService.isOffline;
  protected readonly staleSince = this.offlineAccess.staleSince;
  protected readonly pendingWrites = this.offlineQueue.pending;
  protected readonly pendingDebtCount = this.debtNotifications.pendingCount;
  protected readonly notifications = this.notificationCenter.notifications;
  protected readonly unreadNotificationCount = this.notificationCenter.unreadCount;
  protected readonly notificationsOpen = signal(false);
  protected readonly liveAnnouncement = signal('');
  protected readonly userInitials = this.userProfileState.initials;
  protected readonly avatarUrl = this.userProfileState.avatarObjectUrl;
  protected readonly projectSupport = getProjectSupportConfiguration();

  constructor() {
    this.debtNotifications.refresh();
    this.notificationCenter.start();
    this.notificationCenter.changes$.pipe(takeUntilDestroyed()).subscribe((notification) => {
      if (!notification.isRead) {
        this.liveAnnouncement.set(`${notification.title}. ${notification.message}`);
      }
      if (
        notification.type.startsWith('PAYMENT_') ||
        notification.type.startsWith('SETTLEMENT_') ||
        notification.type.startsWith('DEBT_')
      ) {
        this.debtNotifications.refresh();
      }
    });
    this.userProfileState.load();
    this.watchNetwork();
  }

  /**
   * Quando a rede volta: recupera a sessão real e drena a fila. Se a sessão já era real, só drena.
   * Nunca corre em paralelo consigo mesma (`OfflineSyncService` tem a sua própria guarda).
   */
  private watchNetwork(): void {
    const onOnline = (): void => {
      this.authService.reconnect().subscribe(() => {
        if (this.authService.isOffline()) return;
        void this.offlineSync.sync();
      });
    };
    window.addEventListener('online', onOnline);
    // Arranque já com rede: uma fila pendente de uma sessão anterior sai logo.
    if (typeof navigator === 'undefined' || navigator.onLine !== false) onOnline();
    inject(DestroyRef).onDestroy(() => window.removeEventListener('online', onOnline));
  }

  protected logout(): void {
    this.notificationCenter.stop();
    this.userProfileState.clear();
    this.authService.logout().subscribe({
      next: () => void this.router.navigate(['/login']),
      error: () => void this.router.navigate(['/login']),
    });
  }

  protected toggleNotifications(): void {
    this.notificationsOpen.update((open) => !open);
  }

  protected closeNotifications(): void {
    this.notificationsOpen.set(false);
  }

  protected openNotification(notification: NotificationResponse): void {
    this.notificationCenter.markAsRead(notification);
    this.notificationsOpen.set(false);
    if (notification.route) {
      void this.router.navigateByUrl(notification.route);
    }
  }

  protected markAllNotificationsAsRead(): void {
    this.notificationCenter.markAllAsRead();
  }
}
