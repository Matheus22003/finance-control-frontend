import { DatePipe, DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';

import { UserProfileStateService } from '../../core/account/user-profile-state.service';
import {
  AccountDeletionEligibilityResponse,
  NotificationChannel,
  NotificationPreferenceItemResponse,
  ProblemDetails,
  PushSubscriptionResponse,
} from '../../core/api/api.models';
import { FinanceControlApiService } from '../../core/api/finance-control-api.service';
import { AuthService } from '../../core/auth/auth.service';
import { WebPushNotificationService } from '../../core/notifications/web-push-notification.service';
import { OfflineAccessService } from '../../core/offline/offline-access.service';
import {
  OfflineWarmupResult,
  OfflineWarmupService,
} from '../../core/offline/offline-warmup.service';

@Component({
  selector: 'app-account-page',
  imports: [DatePipe, ReactiveFormsModule],
  templateUrl: './account.page.html',
  styleUrl: './account.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountPage {
  private readonly builder = inject(FormBuilder);
  private readonly api = inject(FinanceControlApiService);
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  protected readonly webPush = inject(WebPushNotificationService);
  private readonly offlineAccess = inject(OfflineAccessService);
  private readonly offlineWarmup = inject(OfflineWarmupService);
  protected readonly profileState = inject(UserProfileStateService);
  protected readonly profile = this.profileState.profile;
  protected readonly avatarUrl = this.profileState.avatarObjectUrl;
  protected readonly initials = this.profileState.initials;
  protected readonly isSavingProfile = signal(false);
  protected readonly isSavingPreferences = signal(false);
  protected readonly isSavingNotificationPreferences = signal(false);
  protected readonly offlineEnabled = this.offlineAccess.enabled;
  protected readonly offlineMessage = signal<string | null>(null);
  protected readonly offlineWarming = signal(false);
  protected readonly isUploadingAvatar = signal(false);
  protected readonly isRequestingEmail = signal(false);
  protected readonly isExporting = signal(false);
  protected readonly isCheckingDeletion = signal(true);
  protected readonly isDeleting = signal(false);
  protected readonly deletionEligibility = signal<AccountDeletionEligibilityResponse | null>(null);
  protected readonly profileMessage = signal<string | null>(null);
  protected readonly preferencesMessage = signal<string | null>(null);
  protected readonly notificationPreferencesMessage = signal<string | null>(null);
  protected readonly notificationPreferences = signal<NotificationPreferenceItemResponse[]>([]);
  protected readonly notificationGroups = computed(() => {
    const labels: Record<NotificationPreferenceItemResponse['category'], string> = {
      SOCIAL: 'Amigos e grupos',
      DEBTS: 'Dívidas e pagamentos',
      FINANCE: 'Finanças, orçamentos e metas',
    };
    return (['SOCIAL', 'DEBTS', 'FINANCE'] as const).map((category) => ({
      category,
      label: labels[category],
      preferences: this.notificationPreferences().filter(
        (preference) => preference.category === category,
      ),
    }));
  });
  protected readonly avatarMessage = signal<string | null>(null);
  protected readonly emailMessage = signal<string | null>(null);
  protected readonly exportMessage = signal<string | null>(null);
  protected readonly deletionMessage = signal<string | null>(null);
  private initializedUserId: string | null = null;

  protected readonly profileForm = this.builder.nonNullable.group({
    displayName: ['', [Validators.required, Validators.maxLength(120)]],
  });
  protected readonly preferencesForm = this.builder.nonNullable.group({
    theme: this.builder.nonNullable.control<'system' | 'light' | 'dark'>('system'),
    emailNotificationsEnabled: true,
    pushNotificationsEnabled: true,
  });
  protected readonly emailForm = this.builder.nonNullable.group({
    newEmail: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });
  protected readonly exportForm = this.builder.nonNullable.group({
    password: ['', Validators.required],
  });
  protected readonly deletionForm = this.builder.nonNullable.group({
    password: ['', Validators.required],
    confirmation: ['', [Validators.required, Validators.pattern(/^EXCLUIR$/)]],
  });

  constructor() {
    this.profileState.load();
    this.loadDeletionEligibility();
    this.loadNotificationPreferences();
    this.webPush.refresh();
    effect(() => {
      const profile = this.profile();
      if (!profile || profile.id === this.initializedUserId) return;
      this.initializedUserId = profile.id;
      this.profileForm.patchValue({ displayName: profile.displayName });
      this.preferencesForm.patchValue(profile.preferences);
    });
  }

  protected saveProfile(): void {
    this.profileMessage.set(null);
    if (this.profileForm.invalid) {
      this.profileForm.markAllAsTouched();
      return;
    }

    this.isSavingProfile.set(true);
    this.api
      .updateProfile(this.profileForm.controls.displayName.value)
      .pipe(finalize(() => this.isSavingProfile.set(false)))
      .subscribe({
        next: (profile) => {
          this.profileState.apply(profile);
          this.profileMessage.set('Nome atualizado em toda a sua conta.');
        },
        error: (error: unknown) =>
          this.profileMessage.set(this.errorDetail(error, 'Não foi possível atualizar o perfil.')),
      });
  }

  protected savePreferences(): void {
    this.preferencesMessage.set(null);
    this.isSavingPreferences.set(true);
    this.api
      .updatePreferences(this.preferencesForm.getRawValue())
      .pipe(finalize(() => this.isSavingPreferences.set(false)))
      .subscribe({
        next: (profile) => {
          this.profileState.apply(profile);
          this.preferencesMessage.set('Preferências salvas.');
        },
        error: () => this.preferencesMessage.set('Não foi possível salvar as preferências.'),
      });
  }

  protected toggleNotificationPreference(
    type: NotificationPreferenceItemResponse['type'],
    channel: NotificationChannel,
    event: Event,
  ): void {
    const enabled = (event.target as HTMLInputElement).checked;
    this.notificationPreferences.update((current) =>
      current.map((preference) =>
        preference.type === type ? { ...preference, [channel]: enabled } : preference,
      ),
    );
  }

  protected saveNotificationPreferences(): void {
    this.notificationPreferencesMessage.set(null);
    this.isSavingNotificationPreferences.set(true);
    const preferences = this.notificationPreferences().map(
      ({ type, inAppEnabled, pushEnabled, emailEnabled }) => ({
        type,
        inAppEnabled,
        pushEnabled,
        emailEnabled,
      }),
    );
    this.api
      .updateNotificationPreferences({ preferences })
      .pipe(finalize(() => this.isSavingNotificationPreferences.set(false)))
      .subscribe({
        next: (response) => {
          this.notificationPreferences.set(response.preferences);
          this.notificationPreferencesMessage.set('Preferências de eventos salvas.');
        },
        error: () =>
          this.notificationPreferencesMessage.set(
            'Não foi possível salvar as preferências de eventos.',
          ),
      });
  }

  protected removePushDevice(device: PushSubscriptionResponse): void {
    this.webPush.removeDevice(device);
  }

  /** Liga ou desliga a abertura sem rede para esta conta neste navegador (item 14). */
  protected toggleOfflineOpen(event: Event): void {
    const enabled = (event.target as HTMLInputElement).checked;
    this.offlineMessage.set(null);
    this.offlineWarming.set(false);
    const session = this.auth.session();

    if (!enabled) {
      this.offlineAccess.setEnabled(false);
      this.offlineMessage.set(
        'A opção está desligada e os dados salvos neste navegador foram apagados. Lançamentos ainda não enviados continuam na fila.',
      );
      return;
    }

    // Ligar só vale depois de haver cópia: a promessa é «o app mostra os dados salvos», e guardar a
    // preferência sem dados deixava o arranque offline a falhar no painel (B1). A releitura corre
    // com a opção já ligada, para o interceptor de cache guardar cada resposta que chegar.
    this.offlineAccess.setEnabled(true);
    if (session) {
      this.offlineAccess.saveLocalIdentity(
        session.user.id,
        session.user.displayName,
        session.user.email,
      );
    }
    this.offlineWarming.set(true);
    this.offlineWarmup
      .prime()
      .pipe(finalize(() => this.offlineWarming.set(false)))
      .subscribe({
        next: (read) => this.confirmOfflineOpen(session?.user.id, read),
        error: () => this.confirmOfflineOpen(session?.user.id, null),
      });
  }

  /**
   * Decide a promessa depois da releitura. A opção só fica ligada quando **todas** as chaves de que
   * o painel depende estão guardadas (B1-a): o painel é um `forkJoin` de nove pedidos e uma cópia
   * parcial abria no aviso do BFF. Cópia parcial ou vazia → volta a desligada, e a mensagem diz o
   * que faltou.
   */
  private confirmOfflineOpen(userId: string | undefined, read: OfflineWarmupResult | null): void {
    const readiness = userId ? this.offlineWarmup.dashboardReadiness(userId) : null;
    if (!userId || !readiness?.complete) {
      this.offlineAccess.setEnabled(false);
      const saved = readiness && readiness.ready > 0;
      this.offlineMessage.set(
        saved
          ? `A opção ficou desligada: guardámos ${readiness.ready} de ${readiness.total} partes do resumo e falta${readiness.missing.length === 1 ? '' : 'm'} ${readiness.missing.length} para o painel abrir sem internet. Confirme a conexão e tente de novo.`
          : 'Nenhum dado foi guardado neste navegador, por isso a opção ficou desligada. Confirme a conexão com o servidor e tente de novo.',
      );
      return;
    }
    const parts = read
      ? [
          read.incomes === 1 ? '1 receita' : `${read.incomes} receitas`,
          read.expenses === 1 ? '1 despesa' : `${read.expenses} despesas`,
        ]
      : null;
    this.offlineMessage.set(
      parts
        ? `A opção está ligada. Guardámos neste navegador ${read?.summary ? 'o resumo, ' : ''}${parts.join(' e ')}${read?.categories ? ' e as categorias' : ''}. Na próxima vez que abrir sem internet, o app mostra estes dados com a data da última sincronização.`
        : 'A opção está ligada e o resumo do painel está guardado neste navegador. Na próxima vez que abrir sem internet, o app mostra estes dados com a data da última sincronização.',
    );
  }

  protected selectAvatar(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.avatarMessage.set(null);
    if (file.size > 1_048_576 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.avatarMessage.set('Escolha uma imagem JPEG, PNG ou WebP de até 1 MB.');
      return;
    }

    this.isUploadingAvatar.set(true);
    this.api
      .updateAvatar(file)
      .pipe(finalize(() => this.isUploadingAvatar.set(false)))
      .subscribe({
        next: (profile) => {
          this.profileState.apply(profile);
          this.avatarMessage.set('Foto atualizada.');
        },
        error: () => this.avatarMessage.set('Não foi possível atualizar a foto.'),
      });
  }

  protected deleteAvatar(): void {
    this.avatarMessage.set(null);
    this.isUploadingAvatar.set(true);
    this.api
      .deleteAvatar()
      .pipe(finalize(() => this.isUploadingAvatar.set(false)))
      .subscribe({
        next: () => {
          const profile = this.profile();
          if (profile) this.profileState.apply({ ...profile, avatarUrl: null });
          this.avatarMessage.set('Foto removida.');
        },
        error: () => this.avatarMessage.set('Não foi possível remover a foto.'),
      });
  }

  protected requestEmailChange(): void {
    this.emailMessage.set(null);
    if (this.emailForm.invalid) {
      this.emailForm.markAllAsTouched();
      return;
    }

    const value = this.emailForm.getRawValue();
    this.isRequestingEmail.set(true);
    this.api
      .requestEmailChange(value.newEmail, value.password)
      .pipe(finalize(() => this.isRequestingEmail.set(false)))
      .subscribe({
        next: () => {
          this.emailForm.reset();
          this.emailMessage.set(`Enviamos a confirmação para ${value.newEmail}.`);
        },
        error: (error: unknown) =>
          this.emailMessage.set(this.errorDetail(error, 'Não foi possível solicitar a alteração.')),
      });
  }

  protected exportAccount(): void {
    this.exportMessage.set(null);
    if (this.exportForm.invalid) {
      this.exportForm.markAllAsTouched();
      return;
    }

    this.isExporting.set(true);
    this.api
      .exportAccount(this.exportForm.controls.password.value)
      .pipe(finalize(() => this.isExporting.set(false)))
      .subscribe({
        next: (file) => {
          const url = URL.createObjectURL(file);
          const anchor = this.document.createElement('a');
          anchor.href = url;
          anchor.download = `finance-control-export-${new Date().toISOString().slice(0, 10)}.json`;
          anchor.click();
          URL.revokeObjectURL(url);
          this.exportForm.reset();
          this.exportMessage.set('Exportação concluída.');
        },
        error: (error: unknown) =>
          this.exportMessage.set(this.errorDetail(error, 'Não foi possível exportar os dados.')),
      });
  }

  protected deleteAccount(): void {
    this.deletionMessage.set(null);
    if (this.deletionForm.invalid || !this.deletionEligibility()?.canDelete) {
      this.deletionForm.markAllAsTouched();
      return;
    }

    this.isDeleting.set(true);
    this.api
      .deleteAccount(this.deletionForm.getRawValue())
      .pipe(finalize(() => this.isDeleting.set(false)))
      .subscribe({
        next: () => {
          this.profileState.clear();
          this.auth.clearSession();
          void this.router.navigate(['/login'], { queryParams: { accountDeleted: 'true' } });
        },
        error: (error: unknown) => {
          this.deletionMessage.set(
            this.errorDetail(
              error,
              'Não foi possível excluir a conta. Verifique as pendências e tente novamente.',
            ),
          );
          this.loadDeletionEligibility();
        },
      });
  }

  protected loadDeletionEligibility(): void {
    this.isCheckingDeletion.set(true);
    this.api
      .getAccountDeletionEligibility()
      .pipe(finalize(() => this.isCheckingDeletion.set(false)))
      .subscribe({
        next: (eligibility) => this.deletionEligibility.set(eligibility),
        error: () =>
          this.deletionMessage.set('Não foi possível verificar as pendências para exclusão.'),
      });
  }

  private loadNotificationPreferences(): void {
    this.api.getNotificationPreferences().subscribe({
      next: (response) => this.notificationPreferences.set(response.preferences),
      error: () =>
        this.notificationPreferencesMessage.set(
          'Não foi possível carregar as preferências de eventos.',
        ),
    });
  }

  private errorDetail(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      const problem = error.error as Partial<ProblemDetails> | null;
      return problem?.detail ?? fallback;
    }
    return fallback;
  }
}
