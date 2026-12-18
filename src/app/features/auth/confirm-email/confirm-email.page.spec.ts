import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { AuthService } from '../../../core/auth/auth.service';
import { ThemeService } from '../../../core/theme/theme.service';
import { ConfirmEmailPage } from './confirm-email.page';

describe('ConfirmEmailPage', () => {
  const authService = {
    confirmEmail: vi.fn(),
  };

  function setup(params: Record<string, string>) {
    TestBed.configureTestingModule({
      imports: [ConfirmEmailPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(params) } },
        },
        { provide: AuthService, useValue: authService },
        { provide: ThemeService, useValue: { toggle: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(ConfirmEmailPage);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.resetTestingModule();
  });

  it('confirms the email when userId and token are valid', () => {
    authService.confirmEmail.mockReturnValue(of(void 0));
    const fixture = setup({ userId: 'user-1', token: 'token-1' });
    const element = fixture.nativeElement as HTMLElement;

    expect(authService.confirmEmail).toHaveBeenCalledWith({
      userId: 'user-1',
      token: 'token-1',
    });
    expect(element.textContent).toContain('E-mail confirmado!');
  });

  it('marks the link invalid when required query parameters are missing', () => {
    const fixture = setup({});
    const element = fixture.nativeElement as HTMLElement;

    expect(authService.confirmEmail).not.toHaveBeenCalled();
    expect(element.textContent).toContain('Link inválido ou expirado');
  });

  it('shows invalid link message when the server rejects with 400', () => {
    authService.confirmEmail.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 400, statusText: 'Bad Request' })),
    );
    const fixture = setup({ userId: 'user-1', token: 'expired-token' });
    const element = fixture.nativeElement as HTMLElement;

    expect(element.textContent).toContain('Link inválido ou expirado');
  });

  it('allows retrying when confirmation fails with a transient 502 error', () => {
    authService.confirmEmail
      .mockReturnValueOnce(
        throwError(() => new HttpErrorResponse({ status: 502, statusText: 'Bad Gateway' })),
      )
      .mockReturnValueOnce(of(void 0));

    const fixture = setup({ userId: 'user-1', token: 'token-1' });
    const element = fixture.nativeElement as HTMLElement;

    expect(element.textContent).toContain('Não foi possível confirmar agora');
    const retryButton = [...element.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Tentar novamente'),
    );
    expect(retryButton).toBeTruthy();

    retryButton?.click();
    fixture.detectChanges();

    expect(authService.confirmEmail).toHaveBeenCalledTimes(2);
    expect(element.textContent).toContain('E-mail confirmado!');
  });
});
