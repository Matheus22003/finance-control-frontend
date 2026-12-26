import { expect, test, type Page } from '@playwright/test';

const importPath = '/api/v1/finance/imports';
const draftId = '6a77a830-cb52-48eb-aa5a-5d2ad0593775';
const entry = {
  kind: 'EXPENSE',
  transactionDate: '2026-12-09',
  description: 'Mercado de teste',
  amountCents: 2230,
  category: 'OTHER',
};
const receipt = {
  confirmedAt: '2026-12-22T12:00:00Z',
  saved: [{ itemId: 'b', transactionId: 'fixture', kind: 'EXPENSE' }],
  skippedCount: 1,
};
const pdf = {
  name: 'teste.pdf',
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\nfixture'),
};

const stepLabels = ['Escolha o documento', 'Revise os lançamentos', 'Confirme a importação'];

async function expectStep(page: Page, index: number) {
  const steps = page.locator('.import-steps li');
  await expect(steps).toHaveCount(3);
  for (let i = 0; i < stepLabels.length; i++) {
    if (i === index) await expect(steps.nth(i)).toHaveAttribute('aria-current', 'step');
    else await expect(steps.nth(i)).not.toHaveAttribute('aria-current', 'step');
  }
  expect(
    await steps.evaluateAll((items) => items.map((item) => item.getAttribute('aria-current'))),
  ).toEqual(stepLabels.map((_, i) => (i === index ? 'step' : null)));
}

for (const mode of ['desktop', 'mobile'] as const) {
  test(`revisa conflitos, edita e recupera recibo com dados fictícios (${mode})`, async ({
    page,
  }, testInfo) => {
    const compact = mode === 'mobile';
    await page.setViewportSize(
      compact ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    );
    let saved = false;
    let edited = false;
    let confirms = 0;
    let uploads = 0;
    const draft = () => ({
      id: draftId,
      documentKind: 'STATEMENT',
      status: saved ? 'CONFIRMED' : 'REVIEW',
      expiresAt: null,
      unparsedRows: 1,
      receipt: saved ? receipt : null,
      items: saved
        ? []
        : [
            {
              id: 'a',
              entry,
              reviewToken: 'a1',
              matchCount: 1,
              matches: [
                {
                  id: 'history',
                  source: 'EXISTING',
                  reason: 'SAME_DATE_AMOUNT_DESCRIPTION',
                  entry,
                },
              ],
            },
            {
              id: 'b',
              entry: { ...entry, description: edited ? 'Padaria revisada' : 'Padaria de teste' },
              reviewToken: edited ? 'b2' : 'b1',
              matchCount: 1,
              matches: [{ id: 'batch', source: 'BATCH', reason: 'SAME_DATE_AND_AMOUNT', entry }],
            },
          ],
    });
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/v1/auth/refresh') {
        return route.fulfill({
          json: {
            accessToken: 'fixture-access',
            tokenType: 'Bearer',
            expiresAt: new Date(Date.now() + 3600000).toISOString(),
            user: { id: 'fixture', email: 'qa@example.invalid', displayName: 'QA' },
          },
        });
      }
      if (url.pathname === importPath) {
        expect(request.method()).toBe('POST');
        expect(request.headers()['content-type']).toBe('application/pdf');
        expect(request.postDataBuffer()).toEqual(pdf.buffer);
        expect(url.searchParams.get('kind')).toBe('STATEMENT');
        if (++uploads === 1)
          return route.fulfill({ status: 422, json: { code: 'PDF_UNREADABLE' } });
        return route.fulfill({ json: draft() });
      }
      if (url.pathname.endsWith('/items/b')) {
        expect(request.postDataJSON()).toMatchObject({
          reviewToken: 'b1',
          entry: { description: 'Padaria revisada', amountCents: 2230 },
        });
        edited = true;
        return route.fulfill({ json: draft() });
      }
      if (url.pathname.endsWith('/confirm')) {
        confirms++;
        expect(request.postDataJSON().choices).toEqual([
          { itemId: 'a', reviewToken: 'a1', decision: 'SKIP' },
          { itemId: 'b', reviewToken: 'b2', decision: 'IMPORT' },
        ]);
        saved = true;
        return compact ? route.fulfill({ json: receipt }) : route.abort();
      }
      if (url.pathname === importPath + '/' + draftId) return route.fulfill({ json: draft() });
      return route.fulfill({ status: 404, json: {} });
    });
    await page.goto('/finance/importar');
    if (compact) await page.locator('html').evaluate((el) => el.setAttribute('data-theme', 'dark'));
    await expectStep(page, 0);
    await expect(page.locator('.import-steps li .step-label').nth(1)).toHaveText(
      'Revise os lançamentos',
    );
    await page.getByLabel('PDF', { exact: true }).setInputFiles(pdf);
    await page.getByRole('button', { name: 'Enviar para revisão' }).click();
    await expect(page.getByRole('alert')).toContainText('texto selecionável');
    await page.getByRole('button', { name: 'Enviar para revisão' }).click();
    await expect(page.getByRole('heading', { name: 'Revise os lançamentos' })).toBeFocused();
    await expectStep(page, 1);
    await expect(page.getByText('Linhas sem leitura: 1', { exact: false })).toBeVisible();
    // UX-013: reloading in the middle of the flow keeps the draft and marks the review step again.
    expect(page.url()).toContain(`rascunho=${draftId}`);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Revise os lançamentos' })).toBeVisible();
    await expectStep(page, 1);
    await expect(page.locator('.import-steps li').nth(0)).toHaveClass(/done/);
    const summary = page.getByRole('button', { name: 'Revisar resumo' });
    await expect(summary).toBeDisabled();
    await expect(summary).toBeDisabled();
    await page
      .getByRole('group', { name: 'Decisão para Mercado de teste' })
      .getByLabel('Ignorar')
      .check();
    await page
      .getByRole('group', { name: 'Decisão para Padaria de teste' })
      .getByLabel('Importar mesmo assim')
      .check();
    await page.getByRole('button', { name: 'Editar Padaria de teste' }).click();
    await page.getByLabel('Descrição', { exact: true }).fill('Padaria revisada');
    await page.getByRole('button', { name: 'Recomparar' }).click();
    await expect(summary).toBeDisabled();
    await expect(
      page.getByRole('group', { name: 'Decisão para Mercado de teste' }).getByLabel('Ignorar'),
    ).toBeChecked();
    await page
      .getByRole('group', { name: 'Decisão para Padaria revisada' })
      .getByLabel('Importar mesmo assim')
      .check();
    expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(
      compact ? 390 : 1440,
    );
    await page.screenshot({ path: testInfo.outputPath('revisao.png'), fullPage: true });
    await summary.click();
    // UX-014: the summary lists the lines that will enter and the net total before saving.
    await expect(page.getByRole('heading', { name: 'Confirme a importação' })).toBeFocused();
    await expectStep(page, 2);
    await expect(page.getByText('1 a salvar · 1 a ignorar')).toBeVisible();
    const summaryLines = page.locator('.summary-line');
    await expect(summaryLines).toHaveCount(1);
    await expect(summaryLines.first()).toContainText('Padaria revisada');
    await expect(summaryLines.first()).toContainText('09/12/2026');
    await expect(summaryLines.first()).toContainText('− R$ 22,30');
    await expect(page.getByText('Mercado de teste')).toHaveCount(0);
    await expect(page.locator('[data-import-total]')).toContainText('R$ 22,30');
    await page.screenshot({ path: testInfo.outputPath(`confirmacao-${mode}.png`), fullPage: true });
    // Going back keeps the decisions and the review step marked; the total follows the choice.
    await page.getByRole('button', { name: 'Voltar à revisão' }).click();
    await expectStep(page, 1);
    await expect(
      page.getByRole('group', { name: 'Decisão para Mercado de teste' }).getByLabel('Ignorar'),
    ).toBeChecked();
    await expect(
      page
        .getByRole('group', { name: 'Decisão para Padaria revisada' })
        .getByLabel('Importar mesmo assim'),
    ).toBeChecked();
    await summary.click();
    await expectStep(page, 2);
    await page.getByRole('button', { name: 'Confirmar e salvar' }).click();
    if (!compact) {
      await expect(page.getByRole('alert')).toContainText('sem resposta');
      await page.reload();
    }
    await expect(page.getByRole('heading', { name: 'Importação concluída' })).toBeVisible();
    await expect(page.locator('.import-steps li').nth(2)).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.import-steps li').nth(2)).toContainText('Importação concluída');
    await expect(page.getByText('Salvos: 1 · Ignorados: 1')).toBeVisible();
    expect(confirms).toBe(1);
  });
}

test('marca "Retomar importação" como passo atual enquanto o rascunho ainda está sendo consultado', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/auth/refresh') {
      return route.fulfill({
        json: {
          accessToken: 'fixture-access',
          tokenType: 'Bearer',
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
          user: { id: 'fixture', email: 'qa@example.invalid', displayName: 'QA' },
        },
      });
    }
    // The draft lookup stays pending: the page is in the "retomar" state, not yet in review.
    if (path === `${importPath}/${draftId}`) return new Promise<void>(() => undefined);
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(`/finance/importar?rascunho=${draftId}`);
  const steps = page.locator('.import-steps li');
  await expect(steps).toHaveCount(3);
  await expect(page.getByText('Consultando importação…')).toBeVisible();
  await expect(steps.nth(0)).toHaveClass(/done/);
  await expect(steps.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect(steps.nth(1).locator('.step-label')).toHaveText('Retomar importação');
  await expect(steps.nth(2)).not.toHaveAttribute('aria-current', 'step');
  await expect(page.getByRole('heading', { name: 'Confirme a importação' })).toHaveCount(0);
});

test('respeita prefers-reduced-motion na transição do marcador de passo', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/auth/refresh') {
      return route.fulfill({
        json: {
          accessToken: 'fixture-access',
          tokenType: 'Bearer',
          expiresAt: new Date(Date.now() + 3600000).toISOString(),
          user: { id: 'fixture', email: 'qa@example.invalid', displayName: 'QA' },
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  // Longest transition of the step marker, in milliseconds, as the browser applies it.
  const transitionMs = () =>
    page
      .locator('.step-marker')
      .first()
      .evaluate((el) => {
        const durations = getComputedStyle(el)
          .transitionDuration.split(',')
          .map((value) => parseFloat(value) * (value.trim().endsWith('ms') ? 1 : 1000));
        return Math.max(...durations);
      });
  await page.goto('/finance/importar');
  await expect(page.locator('.step-marker').first()).toBeVisible();
  expect(await transitionMs()).toBe(160);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(transitionMs).toBeLessThan(1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect.poll(transitionMs).toBe(160);
});
