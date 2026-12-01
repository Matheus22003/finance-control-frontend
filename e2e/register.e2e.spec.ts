import { expect, test } from '@playwright/test';

const registeredEmail = 'nova.conta@example.com';

test.describe('Cadastro e confirmação de e-mail', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/auth/refresh', (route) =>
      route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }),
    );
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Crie sua conta' })).toBeVisible();
  });

  test('mostra validações para os quatro campos obrigatórios', async ({ page }) => {
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.getByText('Informe seu nome.')).toBeVisible();
    await expect(page.getByText('Informe um e-mail válido.')).toBeVisible();
    await expect(page.getByText('Informe sua senha.')).toBeVisible();
    await expect(page.getByText('Confirme sua senha.')).toBeVisible();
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

    await expect(page.getByRole('alert')).toContainText('As senhas precisam ser iguais.');
  });

  test('envia cadastro, exibe confirmação, reenvia o e-mail e mantém o layout desktop', async ({
    page,
  }) => {
    let registrationBody: unknown;
    await page.route('**/api/v1/auth/register', async (route) => {
      registrationBody = route.request().postDataJSON();
      await route.fulfill({
        status: 201,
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

    await expect(page.getByRole('heading', { name: 'Confirme seu e-mail' })).toBeVisible();
    await expect(page.getByText(registeredEmail)).toBeVisible();
    expect(registrationBody).toEqual({
      displayName: 'Nova conta',
      email: registeredEmail,
      password: 'SenhaSegura123!',
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);

    await page.getByRole('button', { name: 'Reenviar e-mail' }).click();
    await expect(page.getByRole('status')).toContainText('Enviamos um novo link de confirmação.');
    await expect(page.getByRole('link', { name: 'Ir para o login' })).toBeVisible();
  });

  test('mostra erro quando o e-mail já está cadastrado', async ({ page }) => {
    await page.route('**/api/v1/auth/register', (route) =>
      route.fulfill({ status: 409, contentType: 'application/json', body: '{}' }),
    );

    await page.locator('#displayName').fill('Conta existente');
    await page.locator('#email').fill('existente@example.com');
    await page.locator('#password').fill('SenhaSegura123!');
    await page.locator('#passwordConfirmation').fill('SenhaSegura123!');
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page.getByRole('alert')).toContainText('Este e-mail já possui uma conta.');
    await expect(page.getByRole('button', { name: 'Criar conta' })).toBeEnabled();
  });

  test('ativa a conta usando os parâmetros do link de confirmação', async ({ page }) => {
    await page.route('**/api/v1/auth/confirm-email', async (route) => {
      expect(route.request().postDataJSON()).toEqual({ userId: 'user-123', token: 'token+value' });
      await route.fulfill({ status: 204, body: '' });
    });

    await page.goto('/confirm-email?userId=user-123&token=token%2Bvalue');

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
});
