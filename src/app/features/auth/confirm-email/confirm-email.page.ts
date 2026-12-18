import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { timeout } from 'rxjs';

import { AuthService } from '../../../core/auth/auth.service';
import { ThemeService } from '../../../core/theme/theme.service';

type ConfirmationState = 'confirming' | 'confirmed' | 'invalid' | 'error';

export const CONFIRM_EMAIL_TIMEOUT_MS = 15_000;

@Component({
  selector: 'app-confirm-email-page',
  imports: [RouterLink],
  templateUrl: './confirm-email.page.html',
  styleUrl: '../login/login.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmEmailPage {
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);
  private readonly userId = this.route.snapshot.queryParamMap.get('userId')?.trim() ?? '';
  private readonly token = this.route.snapshot.queryParamMap.get('token')?.trim() ?? '';
  protected readonly themeService = inject(ThemeService);
  protected readonly state = signal<ConfirmationState>('confirming');

  constructor() {
    if (!this.userId || !this.token) {
      this.state.set('invalid');
      return;
    }

    this.submitConfirmation();
  }

  protected retryConfirmation(): void {
    if (!this.userId || !this.token || this.state() === 'confirming') {
      return;
    }

    this.submitConfirmation();
  }

  private submitConfirmation(): void {
    this.state.set('confirming');
    this.auth
      .confirmEmail({ userId: this.userId, token: this.token })
      .pipe(timeout({ first: CONFIRM_EMAIL_TIMEOUT_MS }))
      .subscribe({
        next: () => this.state.set('confirmed'),
        error: (error: unknown) =>
          this.state.set(this.isTransientFailure(error) ? 'error' : 'invalid'),
      });
  }

  private isTransientFailure(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse)) {
      return true;
    }

    return (
      error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500
    );
  }
}
