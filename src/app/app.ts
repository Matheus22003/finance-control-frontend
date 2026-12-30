import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, NavigationError, Router, RouterOutlet } from '@angular/router';

import { ThemeService } from './core/theme/theme.service';
import { WebPushNotificationService } from './core/notifications/web-push-notification.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly themeService = inject(ThemeService);
  private readonly webPushNotifications = inject(WebPushNotificationService);
  private readonly router = inject(Router);
  private retriedUrl: string | null = null;

  protected readonly themePreference = this.themeService.preference;
  protected readonly failedNavigationUrl = signal<string | null>(null);

  constructor() {
    this.webPushNotifications.initialize();
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.retriedUrl = null;
        this.failedNavigationUrl.set(null);
      } else if (event instanceof NavigationError) {
        if (this.retriedUrl !== event.url) {
          this.retriedUrl = event.url;
          setTimeout(() => {
            void this.router.navigateByUrl(event.url).catch(() => {
              this.failedNavigationUrl.set(event.url);
            });
          }, 250);
          return;
        }
        this.failedNavigationUrl.set(event.url);
      }
    });
  }

  protected retryNavigation(): void {
    const url = this.failedNavigationUrl();
    if (!url) return;
    this.failedNavigationUrl.set(null);
    this.retriedUrl = url;
    void this.router.navigateByUrl(url).catch(() => {
      this.failedNavigationUrl.set(url);
    });
  }
}
