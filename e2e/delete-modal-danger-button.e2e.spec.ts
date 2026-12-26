import { expect, test, type Page } from '@playwright/test';

type Gate = {
  started: Promise<void>;
  released: Promise<void>;
  release: () => void;
  signal: () => void;
};

function createGate(): Gate {
  let signal!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => (signal = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  return { started, released, release, signal };
}

type DangerMetrics = {
  text: string;
  button: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
  label: { left: number; top: number; right: number; bottom: number; height: number };
  spaceTop: number;
  spaceBottom: number;
  spaceLeft: number;
  spaceRight: number;
  lines: number;
  overflowY: number;
  overflowX: number;
  docScrollWidth: number;
  viewportWidth: number;
};

async function measureDangerButton(page: Page): Promise<DangerMetrics> {
  return page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]');
    const button = dialog?.querySelector<HTMLButtonElement>('.danger-button');
    if (!dialog || !button) throw new Error('modal de exclusão não está aberto');
    const visible = Array.from(button.querySelectorAll<HTMLElement>('.danger-label')).filter(
      (label) => getComputedStyle(label).visibility !== 'hidden',
    );
    if (visible.length !== 1) throw new Error(`esperado um rótulo visível, veio ${visible.length}`);
    const label = visible[0];
    const box = button.getBoundingClientRect();
    const text = label.getBoundingClientRect();
    const lineHeight = parseFloat(getComputedStyle(button).lineHeight);
    return {
      text: label.textContent?.trim() ?? '',
      button: {
        left: box.left,
        top: box.top,
        right: box.right,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
      },
      label: {
        left: text.left,
        top: text.top,
        right: text.right,
        bottom: text.bottom,
        height: text.height,
      },
      spaceTop: text.top - box.top,
      spaceBottom: box.bottom - text.bottom,
      spaceLeft: text.left - box.left,
      spaceRight: box.right - text.right,
      lines: Math.round(text.height / lineHeight),
      overflowY: button.scrollHeight - button.clientHeight,
      overflowX: button.scrollWidth - button.clientWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  });
}

function expectLabelFits(
  metrics: DangerMetrics,
  viewport: { width: number; height: number },
): void {
  expect(metrics.docScrollWidth, 'a página não ganha rolagem horizontal').toBe(
    metrics.viewportWidth,
  );
  expect(metrics.overflowY, 'o conteúdo do botão não é cortado na vertical').toBeLessThanOrEqual(0);
  expect(metrics.overflowX, 'o conteúdo do botão não é cortado na horizontal').toBeLessThanOrEqual(
    0,
  );
  expect(metrics.spaceTop, 'respiro acima do rótulo').toBeGreaterThanOrEqual(6);
  expect(metrics.spaceBottom, 'respiro abaixo do rótulo').toBeGreaterThanOrEqual(6);
  expect(metrics.spaceLeft, 'respiro à esquerda do rótulo').toBeGreaterThanOrEqual(4);
  expect(metrics.spaceRight, 'respiro à direita do rótulo').toBeGreaterThanOrEqual(4);
  expect(metrics.label.top).toBeGreaterThanOrEqual(metrics.button.top);
  expect(metrics.label.bottom).toBeLessThanOrEqual(metrics.button.bottom);
  expect(metrics.label.left).toBeGreaterThanOrEqual(metrics.button.left);
  expect(metrics.label.right).toBeLessThanOrEqual(metrics.button.right);
  expect(metrics.button.height, 'alvo de toque do botão').toBeGreaterThanOrEqual(44);
  expect(metrics.button.width, 'alvo de toque do botão').toBeGreaterThanOrEqual(44);
  expect(metrics.button.left).toBeGreaterThanOrEqual(0);
  expect(metrics.button.right).toBeLessThanOrEqual(viewport.width + 0.5);
  expect(metrics.button.top).toBeGreaterThanOrEqual(0);
  expect(metrics.button.bottom).toBeLessThanOrEqual(viewport.height + 0.5);
}

async function waitForModalToSettle(page: Page): Promise<void> {
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
}

/** Opens the delete modal, measures the normal and the "Excluindo…" label, releases the DELETE. */
async function expectDangerButtonFits(
  page: Page,
  trigger: ReturnType<Page['getByRole']>,
  gate: Gate,
  viewport: { width: number; height: number },
  theme: 'light' | 'dark' = 'light',
): Promise<void> {
  await trigger.click();
  await waitForModalToSettle(page);
  const dialog = page.getByRole('alertdialog');
  const dangerButton = dialog.getByRole('button', { name: 'Excluir permanentemente' });
  await expect(dangerButton).toBeVisible();
  const before = await measureDangerButton(page);
  expect(before.text).toBe('Excluir permanentemente');
  if (theme === 'dark') {
    // Dark tokens apply inside the modal too (elevated surface is dark, not the light card colour).
    // `.confirmation-modal` is itself the alertdialog element.
    const surface = await dialog.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(surface).not.toBe('rgb(255, 255, 255)');
    const [r, g, b] = surface.match(/\d+(\.\d+)?/g)!.map(Number);
    expect(Math.max(r, g, b), `fundo do modal no tema escuro: ${surface}`).toBeLessThan(128);
  }
  expectLabelFits(before, viewport);
  if (viewport.width <= 480) {
    expect(before.lines, 'rótulo em uma linha no celular').toBe(1);
  }

  await dangerButton.click();
  await expect(dialog.getByRole('button', { name: 'Excluindo…' })).toBeVisible();
  const during = await measureDangerButton(page);
  expect(during.text).toBe('Excluindo…');
  expectLabelFits(during, viewport);
  // The button box does not jump when the label switches to the progress text.
  expect(Math.abs(during.button.left - before.button.left)).toBeLessThan(0.5);
  expect(Math.abs(during.button.top - before.button.top)).toBeLessThan(0.5);
  expect(Math.abs(during.button.width - before.button.width)).toBeLessThan(0.5);
  expect(Math.abs(during.button.height - before.button.height)).toBeLessThan(0.5);

  gate.release();
  await expect(dialog).toHaveCount(0);
}

const financeCases: { name: string; viewport: { width: number; height: number }; theme: string }[] =
  [
    { name: '320 px', viewport: { width: 320, height: 800 }, theme: 'light' },
    { name: '360 px', viewport: { width: 360, height: 800 }, theme: 'light' },
    { name: '360 px, tema escuro', viewport: { width: 360, height: 800 }, theme: 'dark' },
    { name: '390 px', viewport: { width: 390, height: 844 }, theme: 'light' },
    { name: '414 px', viewport: { width: 414, height: 800 }, theme: 'light' },
    {
      name: '720 px (zoom de 200% numa janela de 1440)',
      viewport: { width: 720, height: 800 },
      theme: 'light',
    },
    { name: '1440 px', viewport: { width: 1440, height: 900 }, theme: 'light' },
    { name: '1440 px, tema escuro', viewport: { width: 1440, height: 900 }, theme: 'dark' },
  ];

for (const scenario of financeCases) {
  test(`botão "Excluir permanentemente" de Finanças cabe inteiro e não pula ao excluir (${scenario.name})`, async ({
    page,
  }, testInfo) => {
    const gate = createGate();
    const deletes: string[] = [];
    const now = Date.now();
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/v1/auth/refresh') {
        return route.fulfill({
          json: {
            accessToken: 'fixture-access',
            tokenType: 'Bearer',
            expiresAt: new Date(now + 3_600_000).toISOString(),
            user: { id: 'qa-fixture', email: 'qa@example.invalid', displayName: 'QA' },
          },
        });
      }
      if (request.method() === 'DELETE') {
        deletes.push(path);
        gate.signal();
        await gate.released;
        try {
          return await route.fulfill({ status: 204, body: '' });
        } catch {
          return undefined;
        }
      }
      if (path === '/api/v1/finance/incomes') {
        return route.fulfill({
          json: [
            {
              id: 'i1',
              description: 'Salário fictício',
              amount: 8000,
              transactionDate: '2026-12-05',
              createdAt: '2026-12-05T12:00:00Z',
              updatedAt: '2026-12-05T12:00:00Z',
              goalAllocatedAmount: 0,
              goalAvailableAmount: 8000,
            },
          ],
        });
      }
      if (path === '/api/v1/finance/expenses') {
        return route.fulfill({
          json: [
            {
              id: 'e1',
              description: 'Despesa fictícia',
              amount: 1250.4,
              transactionDate: '2026-12-01',
              category: 'OTHER',
              createdAt: '2026-12-01T12:00:00Z',
              updatedAt: '2026-12-01T12:00:00Z',
            },
          ],
        });
      }
      if (path === '/api/v1/finance/categories') {
        return route.fulfill({
          json: [
            {
              id: 1,
              code: 'OTHER',
              name: 'Outros',
              defaultCategory: true,
              createdAt: '2026-12-01T12:00:00Z',
              updatedAt: '2026-12-01T12:00:00Z',
            },
          ],
        });
      }
      if (path === '/api/v1/finance/budgets') {
        return route.fulfill({
          json: {
            referenceMonth: '2026-12',
            totalPlanned: 0,
            totalSpent: 0,
            totalRemaining: 0,
            categories: [],
          },
        });
      }
      if (path === '/api/v1/finance/projections/cash-flow') {
        return route.fulfill({
          json: {
            referenceDate: '2026-12-26',
            months: 6,
            currentRecordedBalance: 0,
            totalProjectedIncome: 0,
            totalProjectedExpenses: 0,
            projectedCumulativeBalance: 0,
            items: [],
          },
        });
      }
      if (path === '/api/v1/notifications/unread-count')
        return route.fulfill({ json: { count: 0 } });
      return route.fulfill({ json: [] });
    });
    await page.setViewportSize(scenario.viewport);
    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    if (scenario.theme === 'dark') {
      await page.locator('html').evaluate((el) => el.setAttribute('data-theme', 'dark'));
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    }
    await expect(page.locator('.metric-grid .metric-card').first()).toBeVisible();
    const dialogTitle = page.getByRole('heading', { name: 'Excluir lançamento?' });
    await expect(dialogTitle).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath(`antes-${scenario.name.replace(/\W+/g, '-')}.png`),
    });
    await expectDangerButtonFits(
      page,
      page.getByRole('button', { name: 'Excluir Despesa fictícia' }),
      gate,
      scenario.viewport,
      scenario.theme === 'dark' ? 'dark' : 'light',
    );
    expect(deletes).toEqual(['/api/v1/finance/expenses/e1']);
    await expect(page.getByText('Lançamento excluído com sucesso.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Excluir Despesa fictícia' })).toHaveCount(0);
  });
}

test('botão "Excluir permanentemente" de Dívidas cabe inteiro e não pula ao excluir (360 px)', async ({
  page,
}) => {
  const gate = createGate();
  const deletes: string[] = [];
  let deleted = false;
  const now = Date.now();
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/refresh') {
      return route.fulfill({
        json: {
          accessToken: 'fixture-access',
          tokenType: 'Bearer',
          expiresAt: new Date(now + 3_600_000).toISOString(),
          user: { id: 'qa-fixture', email: 'qa@example.invalid', displayName: 'QA' },
        },
      });
    }
    if (request.method() === 'DELETE') {
      deletes.push(path);
      deleted = true;
      gate.signal();
      await gate.released;
      try {
        return await route.fulfill({ status: 204, body: '' });
      } catch {
        return undefined;
      }
    }
    if (path === '/api/v1/debts') {
      if (deleted) return route.fulfill({ json: [] });
      return route.fulfill({
        json: [
          {
            id: 'd1',
            description: 'Dívida fictícia',
            totalAmount: 100,
            paidBy: { id: 'qa-fixture', name: 'QA' },
            groupId: null,
            category: 'OTHER',
            status: 'OPEN',
            dueDate: '2026-12-30',
            createdByCurrentUser: true,
            createdAt: '2026-12-01T12:00:00Z',
            updatedAt: '2026-12-01T12:00:00Z',
            shares: [],
          },
        ],
      });
    }
    if (path === '/api/v1/people' || path === '/api/v1/persons') {
      return route.fulfill({
        json: [
          {
            id: 'qa-fixture',
            name: 'QA',
            email: 'qa@example.invalid',
            isCurrentUser: true,
            createdAt: '',
            updatedAt: '',
          },
        ],
      });
    }
    if (path === '/api/v1/debts/summary') {
      return route.fulfill({ json: { totalOwed: 100, totalToReceive: 0, openDebtsCount: 1 } });
    }
    if (path.includes('settlements')) {
      return route.fulfill({
        json: path.endsWith('/transfers')
          ? []
          : {
              totalOpenAmount: 0,
              originalTransferCount: 0,
              simplifiedTransferCount: 0,
              transfers: [],
            },
      });
    }
    if (path.includes('pending-confirmation')) return route.fulfill({ json: [] });
    if (path === '/api/v1/groups') return route.fulfill({ json: [] });
    return route.fulfill({ json: [] });
  });
  const viewport = { width: 360, height: 800 };
  await page.setViewportSize(viewport);
  await page.goto('/debts', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Excluir Dívida fictícia' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Excluir dívida?' })).toHaveCount(0);
  await expectDangerButtonFits(
    page,
    page.getByRole('button', { name: 'Excluir Dívida fictícia' }),
    gate,
    viewport,
  );
  expect(deletes).toEqual(['/api/v1/debts/d1']);
  await expect(page.getByText('Dívida excluída com sucesso.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Excluir Dívida fictícia' })).toHaveCount(0);
});
