import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';

import { App } from './app';
import { ThemeService } from './core/theme/theme.service';
import { WebPushNotificationService } from './core/notifications/web-push-notification.service';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([
          {
            path: 'broken-chunk',
            loadComponent: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
          },
        ]),
        {
          provide: ThemeService,
          useValue: { preference: signal('system') },
        },
        {
          provide: WebPushNotificationService,
          useValue: { initialize: vi.fn() },
        },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should provide the router outlet', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('router-outlet')).toBeTruthy();
  });

  it('exibe recuperação acessível quando o carregamento de uma rota falha após retentativa', async () => {
    vi.useFakeTimers();
    try {
      const fixture = TestBed.createComponent(App);
      const router = TestBed.inject(Router);
      fixture.detectChanges();

      await router.navigateByUrl('/broken-chunk').catch(() => undefined);
      await vi.advanceTimersByTimeAsync(300);
      fixture.detectChanges();

      const alert = (fixture.nativeElement as HTMLElement).querySelector('.route-recovery[role="alert"]');
      expect(alert).not.toBeNull();
      expect(alert?.textContent).toContain('Não foi possível abrir esta tela');
      expect(alert?.querySelector('button')?.textContent?.trim()).toBe('Tentar novamente');
    } finally {
      vi.useRealTimers();
    }
  });
});
