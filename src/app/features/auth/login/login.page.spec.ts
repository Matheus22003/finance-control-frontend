import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Subject, of } from 'rxjs';
import { vi } from 'vitest';

import { AuthService } from '../../../core/auth/auth.service';
import { ThemeService } from '../../../core/theme/theme.service';
import { LoginPage } from './login.page';

describe('LoginPage', () => {
  const authService = {
    login: vi.fn(),
  };

  function setup() {
    TestBed.configureTestingModule({
      imports: [LoginPage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authService },
        { provide: ThemeService, useValue: { toggle: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      element,
      email: element.querySelector<HTMLInputElement>('#email')!,
      password: element.querySelector<HTMLInputElement>('#password')!,
      button: element.querySelector<HTMLButtonElement>('button.submit-button')!,
    };
  }

  function fill(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.resetTestingModule();
  });

  it('mantém o Entrar desactivado com os campos vazios', () => {
    const { button } = setup();

    expect(button.disabled).toBe(true);
  });

  it('mantém o Entrar desactivado com o e-mail mal formado', () => {
    const { fixture, email, password, button } = setup();

    fill(email, 'sem-arroba');
    fill(password, 'Senha123!');
    fixture.detectChanges();

    expect(button.disabled).toBe(true);
  });

  it('mantém o Entrar desactivado quando só um dos campos está preenchido', () => {
    const { fixture, email, password, button } = setup();

    fill(email, 'pessoa@exemplo.com');
    fixture.detectChanges();
    expect(button.disabled).toBe(true);

    fill(email, '');
    fill(password, 'Senha123!');
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
  });

  it('activa o Entrar quando os dois campos são válidos', () => {
    const { fixture, email, password, button } = setup();

    fill(email, 'pessoa@exemplo.com');
    fill(password, 'Senha123!');
    fixture.detectChanges();

    expect(button.disabled).toBe(false);
  });

  it('envia o login e navega quando o formulário é válido', () => {
    authService.login.mockReturnValue(of(undefined));
    const { fixture, element, email, password, button } = setup();
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fill(email, 'pessoa@exemplo.com');
    fill(password, 'Senha123!');
    fixture.detectChanges();
    button.click();
    fixture.detectChanges();

    expect(authService.login).toHaveBeenCalledWith({
      email: 'pessoa@exemplo.com',
      password: 'Senha123!',
    });
    expect(navigate).toHaveBeenCalledWith(['/dashboard']);
    expect(element.textContent).not.toContain('Informe seu e-mail.');
  });

  it('não envia com o formulário inválido e mantém a validação visível', () => {
    const { fixture, element, email, button } = setup();

    fill(email, 'sem-arroba');
    fixture.detectChanges();
    const form = element.querySelector('form')!;
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(authService.login).not.toHaveBeenCalled();
    expect(button.disabled).toBe(true);
    expect(element.textContent).toContain('Informe um e-mail válido.');
    expect(element.textContent).toContain('Informe sua senha.');
  });

  it('volta a desactivar o Entrar enquanto o envio está em curso', () => {
    const pending = new Subject<void>();
    authService.login.mockReturnValue(pending);
    const { fixture, email, password, button } = setup();
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    fill(email, 'pessoa@exemplo.com');
    fill(password, 'Senha123!');
    fixture.detectChanges();
    expect(button.disabled).toBe(false);

    button.click();
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
    expect(button.textContent).toContain('Entrando');

    pending.complete();
    fixture.detectChanges();
    expect(button.disabled).toBe(false);
  });
});
