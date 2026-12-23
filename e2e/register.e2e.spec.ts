import { expect, test } from '@playwright/test';

const registeredEmail = 'nova.conta@example.com';
const genericRegistrationError =
  'Não foi possível concluir o cadastro. Confira os dados e tente novamente.';
const acceptedRegistrationCopy =
  'Se o endereço puder ser cadastrado, você receberá instruções por e-mail. Se já tem uma conta, entre.';
const resendInstructionsCopy =
  'Se for possível enviar novas instruções, você receberá uma mensagem por e-mail.';

test.describe('Cadastro e confirmação de e-mail', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/auth/refresh', (route) =>
      route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }),
    );
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Crie sua conta' })).toBeVisible();
  });

  test('mostra validações para os quatro campos obrigatórios', async ({ page }) => {
    let registrationRequests = 0;
    await page.route('**/api/v1/auth/register', async (route) => {
      registrationRequests += 1;
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    });

    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.locator('#displayName-error')).toHaveText('Informe seu nome.');
    await expect(page.locator('#email-error')).toHaveText('Informe seu e-mail.');
    await expect(page.getByText('Informe sua senha.')).toBeVisible();
    await expect(page.getByText('Confirme sua senha.')).toBeVisible();

    for (const [fieldId, errorId] of [
      ['displayName', 'displayName-error'],
      ['email', 'email-error'],
      ['password', 'password-error'],
      ['passwordConfirmation', 'passwordConfirmation-error'],
    ]) {
      await expect(page.locator(`#${fieldId}`)).toHaveAttribute('required', '');
      await expect(page.locator(`#${fieldId}`)).toHaveAttribute('aria-invalid', 'true');
      const describedBy = await page.locator(`#${fieldId}`).getAttribute('aria-describedby');
      expect(describedBy?.split(/\s+/)).toContain(errorId);
    }

    expect(registrationRequests).toBe(0);
  });

  test('explica o limite de caracteres do nome', async ({ page }) => {
    await page.locator('#displayName').fill('A'.repeat(121));
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.getByText('Use até 120 caracteres.')).toBeVisible();
  });

  test('valida o tamanho mínimo da senha e impede senhas diferentes', async ({ page }) => {
    await page.locator('#displayName').fill('Nova conta');
    await page.locator('#email').fill(registeredEmail);
    await page.locator('#password').fill('curta');
    await page.locator('#passwordConfirmation').fill('curta');
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.getByText('A senha deve ter pelo menos 8 caracteres.')).toBeVisible();

    await page.locator('#password').fill('SenhaSegura123!');
    await page.locator('#passwordConfirmation').fill('SenhaDiferente123!');
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.locator('#passwordConfirmation-error')).toHaveText(
      'As senhas precisam ser iguais.',
    );
    await expect(page.locator('#passwordConfirmation')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#passwordConfirmation')).toHaveAttribute(
      'aria-describedby',
      'passwordConfirmation-error',
    );
  });

  test('valida maiúscula, minúscula, número e símbolo antes de enviar', async ({ page }) => {
    let registrationRequests = 0;
    await page.route('**/api/v1/auth/register', async (route) => {
      registrationRequests += 1;
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    });

    await page.locator('#displayName').fill('Nova conta');
    await page.locator('#email').fill(registeredEmail);
    await page.locator('#password').fill('Senha123');
    await page.locator('#passwordConfirmation').fill('Senha123');
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.locator('#password-error')).toHaveText(
      'A senha precisa conter uma letra maiúscula, uma minúscula, um número e um símbolo.',
    );
    await expect(page.locator('#password')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#password')).toHaveAttribute(
      'aria-describedby',
      'password-hint password-error',
    );
    expect(registrationRequests).toBe(0);
  });

  for (const [category, character] of [
    ['Number-Letter (Nl)', '\u216b'],
    ['Other Number (No)', '\u00bd'],
  ]) {
    test(`aceita ${category} como símbolo conforme a política Identity`, async ({ page }) => {
      let registrationBody: unknown;
      await page.route('**/api/v1/auth/register', async (route) => {
        registrationBody = route.request().postDataJSON();
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ email: registeredEmail, message: 'Check your email.' }),
        });
      });

      const password = `Senha12${character}`;
      await page.locator('#displayName').fill('Nova conta');
      await page.locator('#email').fill(registeredEmail);
      await page.locator('#password').fill(password);
      await page.locator('#passwordConfirmation').fill(password);
      await page.getByRole('button', { name: 'Criar conta' }).click();

      await expect(page.getByRole('heading', { name: 'Próximos passos' })).toBeVisible();
      expect(registrationBody).toEqual({
        displayName: 'Nova conta',
        email: registeredEmail,
        password,
      });
    });
  }

  test('exibe instruções neutras após aceitar o cadastro', async ({ page }) => {
    let registrationBody: unknown;
    await page.route('**/api/v1/auth/register', async (route) => {
      registrationBody = route.request().postDataJSON();
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ email: registeredEmail, message: 'Check your email.' }),
      });
    });
    await page.route('**/api/v1/auth/resend-confirmation', async (route) => {
      expect(route.request().postDataJSON()).toEqual({ email: registeredEmail });
      await route.fulfill({ status: 204, body: '' });
    });

    await page.locator('#displayName').fill('Nova conta');
    await page.locator('#email').fill(registeredEmail);
    await page.locator('#password').fill('SenhaSegura123!');
    await page.locator('#passwordConfirmation').fill('SenhaSegura123!');
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.getByRole('heading', { name: 'Próximos passos' })).toBeVisible();
    await expect(page.getByText(acceptedRegistrationCopy, { exact: true })).toBeVisible();
    await expect(page.getByText('Check your email.', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/Mailpit|localhost:8025/)).toHaveCount(0);
    expect(registrationBody).toEqual({
      displayName: 'Nova conta',
      email: registeredEmail,
      password: 'SenhaSegura123!',
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.getByRole('button', { name: 'Solicitar novas instruções' }).click();
    await expect(page.getByRole('status')).toContainText(resendInstructionsCopy);
    await expect(page.getByRole('link', { name: 'Ir para o login' })).toBeVisible();
  });

  test('exibe erro genérico para HTTP 409 sem revelar se o e-mail existe', async ({ page }) => {
    await page.route('**/api/v1/auth/register', async (route) => {
      await route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          title: 'Email already registered',
          detail: 'An account already exists for the supplied email address.',
          status: 409,
        }),
      });
    });

    await page.locator('#displayName').fill('Conta existente');
    await page.locator('#email').fill('existente@example.com');
    await page.locator('#password').fill('SenhaSegura123!');
    await page.locator('#passwordConfirmation').fill('SenhaSegura123!');
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.getByRole('alert')).toHaveText(genericRegistrationError);
    await expect(page.getByText('Email already registered', { exact: true })).toHaveCount(0);
    await expect(
      page.getByText('An account already exists for the supplied email address.', { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Entrar' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Criar conta' })).toBeEnabled();
  });

  test('mostra a validação de senha retornada pelo BFF', async ({ page }) => {
    await page.route('**/api/v1/auth/register', (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          title: 'One or more validation errors occurred.',
          status: 400,
          errors: { password: ['A senha precisa atender à política de segurança.'] },
        }),
      }),
    );

    await page.locator('#displayName').fill('Nova conta');
    await page.locator('#email').fill(registeredEmail);
    await page.locator('#password').fill('SenhaSegura123!');
    await page.locator('#passwordConfirmation').fill('SenhaSegura123!');
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.getByRole('alert')).toContainText(
      'A senha precisa atender à política de segurança.',
    );
  });

  test('ativa a conta usando os parâmetros do link de confirmação', async ({ page }) => {
    await page.route('**/api/v1/auth/confirm-email', async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        userId: '5d63c734-51f8-4a6f-91f2-bb3e1710d3e3',
        token: 'token+value',
      });
      await route.fulfill({ status: 204, body: '' });
    });

    await page.goto(
      '/confirm-email?userId=5d63c734-51f8-4a6f-91f2-bb3e1710d3e3&token=token%2Bvalue',
    );

    await expect(page.getByRole('heading', { name: 'E-mail confirmado!' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Entrar na minha conta' })).toBeVisible();
  });

  test('permite voltar ao cadastro quando o link de confirmação não tem parâmetros', async ({
    page,
  }) => {
    await page.goto('/confirm-email');

    await expect(page.getByRole('heading', { name: 'Link inválido ou expirado' })).toBeVisible();
    await page.getByRole('link', { name: 'Voltar ao cadastro' }).click();
    await expect(page).toHaveURL(/\/register$/);
  });

  test('permite tentar novamente quando a confirmação sofre falha temporária de rede', async ({
    page,
  }) => {
    let attempts = 0;
    await page.route('**/api/v1/auth/confirm-email', async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({ status: 502, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({ status: 204, body: '' });
    });

    await page.goto(
      '/confirm-email?userId=5d63c734-51f8-4a6f-91f2-bb3e1710d3e3&token=token%2Bvalue',
    );

    await expect(
      page.getByRole('heading', { name: 'Não foi possível confirmar agora' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Tentar novamente' }).click();
    await expect(page.getByRole('heading', { name: 'E-mail confirmado!' })).toBeVisible();
    expect(attempts).toBe(2);
  });
});
