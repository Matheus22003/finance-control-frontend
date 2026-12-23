import { expect, test } from '@playwright/test';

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
    await page.getByLabel('PDF', { exact: true }).setInputFiles(pdf);
    await page.getByRole('button', { name: 'Enviar para revisão' }).click();
    await expect(page.getByRole('alert')).toContainText('texto selecionável');
    await page.getByRole('button', { name: 'Enviar para revisão' }).click();
    await expect(page.getByRole('heading', { name: 'Revise os lançamentos' })).toBeFocused();
    await expect(page.getByText('Linhas sem leitura: 1', { exact: false })).toBeVisible();
    const summary = page.getByRole('button', { name: 'Revisar resumo' });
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
    await page.getByRole('button', { name: 'Confirmar e salvar' }).click();
    if (!compact) {
      await expect(page.getByRole('alert')).toContainText('sem resposta');
      await page.reload();
    }
    await expect(page.getByRole('heading', { name: 'Importação concluída' })).toBeVisible();
    await expect(page.getByText('Salvos: 1 · Ignorados: 1')).toBeVisible();
    expect(confirms).toBe(1);
  });
}
