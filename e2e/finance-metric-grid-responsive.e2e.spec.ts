import { expect, Page, test } from '@playwright/test';

type Viewport = { width: number; height: number };

const stackedViewports: Viewport[] = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 600, height: 900 },
];
const inlineViewports: Viewport[] = [
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
  { width: 1504, height: 900 },
];

type CardBox = { label: string; x: number; y: number; width: number; height: number };

async function mockApi(page: Page): Promise<void> {
  const now = Date.now();
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  const incomes = [
    {
      id: 'i1',
      description: 'Salário',
      amount: 8000,
      transactionDate: '2026-12-05',
      createdAt: '2026-12-05T12:00:00Z',
      updatedAt: '2026-12-05T12:00:00Z',
      goalAllocatedAmount: 0,
      goalAvailableAmount: 8000,
    },
  ];
  const expenses = [
    {
      id: 'e1',
      description: 'Mercado',
      amount: 1250.4,
      transactionDate: '2026-12-01',
      category: 'FOOD',
      createdAt: '2026-12-01T12:00:00Z',
      updatedAt: '2026-12-01T12:00:00Z',
    },
  ];

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/auth/refresh') {
      await route.fulfill(
        json({
          accessToken: 'fixture-access',
          tokenType: 'Bearer',
          expiresAt: new Date(now + 3_600_000).toISOString(),
          user: { id: 'qa-fixture', email: 'qa@example.invalid', displayName: 'QA' },
        }),
      );
      return;
    }
    if (path === '/api/v1/finance/incomes') {
      await route.fulfill(json(incomes));
      return;
    }
    if (path === '/api/v1/finance/expenses') {
      await route.fulfill(json(expenses));
      return;
    }
    if (path === '/api/v1/finance/categories') {
      await route.fulfill(
        json([
          {
            id: 1,
            code: 'FOOD',
            name: 'Alimentação',
            defaultCategory: true,
            createdAt: '2026-12-01T12:00:00Z',
            updatedAt: '2026-12-01T12:00:00Z',
          },
        ]),
      );
      return;
    }
    if (path === '/api/v1/finance/budgets') {
      await route.fulfill(
        json({
          referenceMonth: '2026-12',
          totalPlanned: 0,
          totalSpent: 0,
          totalRemaining: 0,
          categories: [],
        }),
      );
      return;
    }
    if (path === '/api/v1/finance/projections/cash-flow') {
      await route.fulfill(
        json({
          referenceDate: '2026-12-25',
          months: 6,
          currentRecordedBalance: 0,
          totalProjectedIncome: 0,
          totalProjectedExpenses: 0,
          projectedCumulativeBalance: 0,
          items: [],
        }),
      );
      return;
    }
    if (path === '/api/v1/notifications/unread-count') {
      await route.fulfill(json({ count: 0 }));
      return;
    }
    await route.fulfill(json([]));
  });
}

async function openFinanceAt(page: Page, viewport: Viewport): Promise<void> {
  await page.setViewportSize(viewport);
  await page.goto('/finance', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.metric-grid .metric-card')).toHaveCount(3);
  await expect(page.locator('.metric-grid .metric-card').first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Finanças' })).toBeVisible();
}

async function readMetrics(page: Page) {
  return page.evaluate(() => {
    const grid = document.querySelector<HTMLElement>('.metric-grid')!;
    const gridStyle = window.getComputedStyle(grid);
    const gridBox = grid.getBoundingClientRect();
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>('.metric-grid .metric-card'),
    ).map((card) => {
      const box = card.getBoundingClientRect();
      return {
        label: card.querySelector('span')?.textContent?.trim() ?? '',
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      };
    });
    return {
      viewportWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      display: gridStyle.display,
      overflowX: gridStyle.overflowX,
      scrollWidth: grid.scrollWidth,
      clientWidth: grid.clientWidth,
      gridX: gridBox.x,
      gridWidth: gridBox.width,
      cards,
    };
  });
}

function expectFullyVisibleHorizontally(
  metrics: Awaited<ReturnType<typeof readMetrics>>,
  viewport: Viewport,
): void {
  expect(metrics.viewportWidth).toBe(viewport.width);
  expect(metrics.documentScrollWidth, 'a página não deve ganhar rolagem horizontal').toBe(
    viewport.width,
  );
  expect(
    metrics.scrollWidth,
    'o grid não deve esconder cartões numa área rolável interna',
  ).toBeLessThanOrEqual(metrics.clientWidth + 1);
  for (const card of metrics.cards) {
    expect(card.x, `${card.label} começa dentro da viewport`).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width, `${card.label} termina dentro da viewport`).toBeLessThanOrEqual(
      viewport.width + 0.5,
    );
  }
}

test.describe('Cartões de resumo de Finanças (UX-016)', () => {
  test('empilha Receitas, Despesas e Saldo em coluna até 600 px, sem esconder cartões', async ({
    page,
  }) => {
    await mockApi(page);
    for (const viewport of stackedViewports) {
      await openFinanceAt(page, viewport);
      const metrics = await readMetrics(page);

      expect(metrics.display).toBe('grid');
      expect(metrics.overflowX).not.toBe('auto');
      expect(metrics.overflowX).not.toBe('scroll');
      expect(metrics.cards.map((card) => card.label)).toEqual(['Receitas', 'Despesas', 'Saldo']);
      expectFullyVisibleHorizontally(metrics, viewport);

      for (const card of metrics.cards) {
        expect(card.x, 'os cartões partilham a mesma coluna').toBeCloseTo(metrics.cards[0].x, 0);
        expect(card.width, 'o cartão ocupa a largura do grid').toBeCloseTo(metrics.gridWidth, 0);
        expect(card.height).toBeGreaterThanOrEqual(112);
      }
      expect(metrics.cards[1].y).toBeGreaterThanOrEqual(
        metrics.cards[0].y + metrics.cards[0].height,
      );
      expect(metrics.cards[2].y).toBeGreaterThanOrEqual(
        metrics.cards[1].y + metrics.cards[1].height,
      );

      const boxes: CardBox[] = metrics.cards;
      expect(boxes[0].label).toBe('Receitas');
      expect(boxes[2].label).toBe('Saldo');
    }
  });

  test('mantém os três cartões lado a lado em tablet e desktop', async ({ page }) => {
    await mockApi(page);
    for (const viewport of inlineViewports) {
      await openFinanceAt(page, viewport);
      const metrics = await readMetrics(page);

      expect(metrics.display).toBe('grid');
      expectFullyVisibleHorizontally(metrics, viewport);
      expect(metrics.cards).toHaveLength(3);
      for (const card of metrics.cards) {
        expect(card.y, 'os cartões partilham a mesma linha').toBeCloseTo(metrics.cards[0].y, 0);
        expect(card.height).toBeGreaterThanOrEqual(112);
      }
      expect(metrics.cards[1].x).toBeGreaterThanOrEqual(
        metrics.cards[0].x + metrics.cards[0].width,
      );
      expect(metrics.cards[2].x).toBeGreaterThanOrEqual(
        metrics.cards[1].x + metrics.cards[1].width,
      );

      await expect(page.locator('.sidebar')).toBeVisible();
      const sidebarBox = await page.locator('.sidebar').boundingBox();
      expect(sidebarBox?.width).toBe(viewport.width > 900 ? 260 : 72);
    }
  });
});
