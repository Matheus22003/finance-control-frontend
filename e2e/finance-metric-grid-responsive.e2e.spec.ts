import { expect, Page, test } from '@playwright/test';

type Viewport = { width: number; height: number };

const stackedViewports: Viewport[] = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 600, height: 900 },
  // Faixa 601–720 px que a UX-016 deixou em dívida: o Saldo ia parar a x≈778.
  { width: 601, height: 900 },
  { width: 620, height: 900 },
  { width: 660, height: 900 },
  { width: 720, height: 900 },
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

const headerWidths = [721, 752, 768, 800, 860, 900, 901, 1000, 1100, 1150, 1199];
const narrowWidths = [320, 360, 375, 390, 414, 480, 600];

async function readHeader(page: Page) {
  return page.evaluate(() => {
    // Only text rects count as lines: the icon is its own <svg> box.
    const labels = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.page-header-actions > button, .page-header-actions > a',
      ),
    ).map((element) => {
      const textRects = Array.from(element.childNodes).flatMap((node) => {
        if (node.nodeType !== Node.TEXT_NODE) return [];
        const range = document.createRange();
        range.selectNodeContents(node);
        return Array.from(range.getClientRects()).filter(
          (rect) => rect.width > 0 && rect.height > 0,
        );
      });
      const lines = new Set(textRects.map((rect) => Math.round(rect.top)));
      const box = element.getBoundingClientRect();
      const textRight = Math.max(0, ...textRects.map((rect) => rect.right));
      const textLeft = Math.min(
        ...(textRects.length ? textRects.map((rect) => rect.left) : [box.left]),
      );
      return {
        label: element.textContent?.trim() ?? '',
        lines: lines.size,
        textFitsBox: textLeft >= box.left - 0.5 && textRight <= box.right + 0.5,
        boxFitsViewport:
          box.left >= -0.5 && box.right <= document.documentElement.clientWidth + 0.5,
      };
    });

    return {
      viewportWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      labels,
    };
  });
}

function expectHeaderIntact(
  result: Awaited<ReturnType<typeof readHeader>>,
  width: number,
): void {
  expect(result.viewportWidth).toBe(width);
  expect(result.scrollWidth, `a ${width} px não pode haver rolagem horizontal`).toBe(width);
  expect(result.labels.map((item) => item.label)).toEqual([
    'Categorias',
    'Importar PDF',
    'Novo lançamento',
  ]);
  for (const item of result.labels) {
    expect(item.lines, `«${item.label}» numa só linha a ${width} px`).toBe(1);
    expect(item.boxFitsViewport, `«${item.label}» cabe no ecrã a ${width} px`).toBe(true);
    expect(item.textFitsBox, `o texto de «${item.label}» não sai da caixa a ${width} px`).toBe(
      true,
    );
  }
}

test.describe('Cabeçalho de Finanças (UX-017)', () => {
  test('rótulos numa linha e sem rolagem horizontal em 721–1199 px', async ({ page }) => {
    await mockApi(page);
    for (const width of headerWidths) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/finance', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.metric-grid .metric-card')).toHaveCount(3);
      expectHeaderIntact(await readHeader(page), width);
    }
  });

  test('não piora abaixo de 721 px (320–600 px)', async ({ page }) => {
    await mockApi(page);
    for (const width of narrowWidths) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/finance', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.metric-grid .metric-card')).toHaveCount(3);
      expectHeaderIntact(await readHeader(page), width);
    }
  });

  test('a 752 px a barra compacta mostra o nome no rato e no foco de teclado', async ({
    page,
  }) => {
    await mockApi(page);
    await page.setViewportSize({ width: 752, height: 900 });
    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.metric-grid .metric-card')).toHaveCount(3);

    const sidebar = page.locator('.sidebar');
    await expect(sidebar).toBeVisible();
    const sidebarBox = (await sidebar.boundingBox())!;
    expect(sidebarBox.width, 'a barra compacta continua com 72 px').toBe(72);

    const accessNames = [
      'Visão geral',
      'Finanças',
      'Dívidas',
      'Relatórios',
      'Pessoas',
      'Amigos e grupos',
      'Segurança',
      'Minha conta',
    ];
    const links = sidebar.locator('.sidebar-nav a');
    await expect(links).toHaveCount(accessNames.length);
    for (const [index, name] of accessNames.entries()) {
      await expect(links.nth(index), `nome acessível ${index}`).toHaveAccessibleName(name);
    }

    const labelState = () =>
      page.evaluate(() => {
        const link = document.querySelector<HTMLElement>('.sidebar-nav a:nth-child(2)')!;
        const label = link.querySelector<HTMLElement>('span:not(.nav-badge)')!;
        const style = window.getComputedStyle(label);
        const box = label.getBoundingClientRect();
        return {
          visible: style.clip === 'auto' && box.width > 4 && box.height > 4,
          text: label.textContent?.trim() ?? '',
        };
      });

    expect((await labelState()).visible, 'o nome está escondido em repouso').toBe(false);

    await links.nth(1).hover();
    const onHover = await labelState();
    expect(onHover.visible, 'o nome aparece ao passar o rato').toBe(true);
    expect(onHover.text).toBe('Finanças');

    await page.mouse.move(0, 0);
    await links.nth(1).focus();
    const onFocus = await labelState();
    expect(onFocus.visible, 'o nome aparece com foco de teclado').toBe(true);
  });
});

/** Contrast of the red used for text against each light/dark surface it can sit on. */
const textSurfaces = {
  light: ['#ffffff', '#fff0ed', '#f5f8fa', '#eef4f5'],
  dark: ['#0f1b2d', '#142238', '#08111f', '#030914'],
} as const;

function ratio(foreground: string, background: string): number {
  const parse = (value: string) =>
    value
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map((channel) => Number(channel) / 255);
  const channel = (value: number) =>
    value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  const luminance = (color: string) => {
    const [r, g, b] = parse(color).map(channel);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

function hexToRgb(hex: string): string {
  const [r, g, b] = hex.match(/[0-9a-f]{2}/gi)!.map((part) => parseInt(part, 16));
  return `rgb(${r}, ${g}, ${b})`;
}

test.describe('Contraste de «Despesas» (UX-016 / P3)', () => {
  const measure = async (page: Page, theme: 'light' | 'dark') => {
    await page.addInitScript((value) => {
      window.localStorage.setItem('finance-control.theme', value);
    }, theme);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.metric-card.negative')).toBeVisible();

    return page.evaluate(() => {
      const textToken = window
        .getComputedStyle(document.documentElement)
        .getPropertyValue('--text-negative')
        .trim();
      const surfaceToken = window
        .getComputedStyle(document.documentElement)
        .getPropertyValue('--status-negative')
        .trim();
      const card = document.querySelector<HTMLElement>('.metric-card.negative')!;
      const value = card.querySelector<HTMLElement>('strong')!;
      const dangerButton = document.querySelector<HTMLElement>('.danger-button');
      return {
        theme: document.documentElement.dataset['theme'],
        textToken,
        surfaceToken,
        valueColor: window.getComputedStyle(value).color,
        cardBackground: window.getComputedStyle(card).backgroundColor,
        // Fills must keep the surface token: a danger button still paints #e86452.
        dangerBackground: dangerButton
          ? window.getComputedStyle(dangerButton).backgroundColor
          : null,
      };
    });
  };

  test('tema claro: ≥4,5:1 sobre todas as superfícies', async ({ page }) => {
    await mockApi(page);
    const result = await measure(page, 'light');
    expect(result.theme).toBe('light');
    expect(result.valueColor).toBe(hexToRgb(result.textToken));
    expect(result.cardBackground).toBe(hexToRgb(textSurfaces.light[0]));
    for (const surface of textSurfaces.light) {
      expect(
        ratio(result.valueColor, hexToRgb(surface)),
        `${result.valueColor} sobre ${surface}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(result.surfaceToken, 'o token de superfície não muda no claro').toBe('#e86452');
  });

  test('tema escuro: ≥6,4:1 e token de superfície intacto', async ({ page }) => {
    await mockApi(page);
    const result = await measure(page, 'dark');
    expect(result.theme).toBe('dark');
    for (const surface of textSurfaces.dark) {
      expect(
        ratio(result.valueColor, hexToRgb(surface)),
        `${result.valueColor} sobre ${surface}`,
      ).toBeGreaterThanOrEqual(6.4);
    }
    expect(result.surfaceToken, 'o token de superfície não muda no escuro').toBe('#fb806f');
    expect(
      ratio(result.valueColor, hexToRgb(textSurfaces.dark[0])),
      'o cartão continua em 6,93:1',
    ).toBeGreaterThanOrEqual(6.93);
  });
});
