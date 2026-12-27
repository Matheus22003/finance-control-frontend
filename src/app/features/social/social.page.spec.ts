import { TestBed } from '@angular/core/testing';
import { NEVER, of, throwError } from 'rxjs';
import { vi } from 'vitest';

import { FinanceControlApiService } from '../../core/api/finance-control-api.service';
import { NotificationCenterService } from '../../core/notifications/notification-center.service';
import { SocialPage } from './social.page';

describe('SocialPage', () => {
  const currentUser = {
    id: 'current-id',
    name: 'Você',
    email: 'voce@example.com',
    isCurrentUser: true,
    createdAt: '',
    updatedAt: '',
  };
  const api = {
    getCurrentUser: vi.fn(() => of(currentUser)),
    getFriends: vi.fn(() => of([])),
    getIncomingFriendRequests: vi.fn(() => of([])),
    getOutgoingFriendRequests: vi.fn(() => of([])),
    getGroups: vi.fn(() => of([])),
    sendFriendRequest: vi.fn(() => of(undefined)),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.resetTestingModule();
    api.getCurrentUser.mockReturnValue(of(currentUser));
    api.getFriends.mockReturnValue(of([]));
    api.getIncomingFriendRequests.mockReturnValue(of([]));
    api.getOutgoingFriendRequests.mockReturnValue(of([]));
    api.getGroups.mockReturnValue(of([]));
    api.sendFriendRequest.mockReturnValue(of(undefined));

    TestBed.configureTestingModule({
      imports: [SocialPage],
      providers: [
        { provide: FinanceControlApiService, useValue: api },
        { provide: NotificationCenterService, useValue: { changes$: NEVER } },
      ],
    });
  });

  function setup() {
    const fixture = TestBed.createComponent(SocialPage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      element,
      email: element.querySelector<HTMLInputElement>('#friend-email')!,
    };
  }

  function fill(input: HTMLInputElement, value: string): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  it('não envia o pedido com o e-mail vazio e mostra a validação', () => {
    const { fixture, element, email } = setup();

    fill(email, '');
    fixture.detectChanges();
    element.querySelector('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(api.sendFriendRequest).not.toHaveBeenCalled();
    expect(element.textContent).toContain('Informe um e-mail válido.');
  });

  it('confirma só o recebimento do pedido — não afirma que o convite foi enviado', () => {
    const { fixture, element, email } = setup();

    fill(email, 'alguem@exemplo.com');
    fixture.detectChanges();
    element.querySelector('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(api.sendFriendRequest).toHaveBeenCalledWith('alguem@exemplo.com');
    const status = element.querySelector('[role="status"]')?.textContent ?? '';
    expect(status).toContain('Pedido recebido.');
    expect(status).toContain(
      'Se o e-mail for de uma conta, o convite chega para a pessoa aceitar.',
    );
    expect(status.toLowerCase()).not.toContain('convite enviado');
    expect(status.toLowerCase()).not.toContain('enviado com segurança');
    // O campo é limpo e o ecrã não mostra erro.
    expect(email.value).toBe('');
    expect(element.querySelector('[role="alert"]')).toBeNull();
  });

  it('mostra a mesma confirmação para qualquer e-mail bem formado, exista ou não a conta', () => {
    // O BFF responde 202 sem corpo em todos os casos válidos (P6): o cliente não pode prometer mais do que isso.
    const messages: string[] = [];
    for (const candidate of ['alguem@exemplo.com', 'ninguem@exemplo.com']) {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [SocialPage],
        providers: [
          { provide: FinanceControlApiService, useValue: api },
          { provide: NotificationCenterService, useValue: { changes$: NEVER } },
        ],
      });
      const fixture = TestBed.createComponent(SocialPage);
      fixture.detectChanges();
      const element = fixture.nativeElement as HTMLElement;
      const email = element.querySelector<HTMLInputElement>('#friend-email')!;
      fill(email, candidate);
      fixture.detectChanges();
      element.querySelector('form')!.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
      messages.push(element.querySelector('[role="status"]')?.textContent?.trim() ?? '');
    }

    expect(api.sendFriendRequest).toHaveBeenNthCalledWith(1, 'alguem@exemplo.com');
    expect(api.sendFriendRequest).toHaveBeenNthCalledWith(2, 'ninguem@exemplo.com');
    expect(messages[0]).toBe(messages[1]);
    expect(messages[0]).not.toBe('');
  });

  it('não confirma recebimento quando o BFF recusa o pedido', () => {
    // Limite por conta (429) ou falha do BFF: o ecrã mostra erro e nunca «Pedido recebido.».
    api.sendFriendRequest.mockReturnValue(throwError(() => new Error('falha')) as never);
    const { fixture, element, email } = setup();

    fill(email, 'alguem@exemplo.com');
    fixture.detectChanges();
    element.querySelector('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();

    expect(api.sendFriendRequest).toHaveBeenCalledWith('alguem@exemplo.com');
    expect(element.querySelector('[role="status"]')).toBeNull();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain(
      'Não foi possível concluir a operação agora.',
    );
    expect(element.textContent).not.toContain('Pedido recebido.');
  });
});
