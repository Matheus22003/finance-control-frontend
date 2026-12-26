import { expect, Page, test } from '@playwright/test';

type Viewport = { width: number; height: number };

const stackedViewports: Viewport[] = [
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 600, height: 900 },
];
/** 601–720 px: faixa que a UX-016 deixou em dívida (o Saldo ia parar a x≈778).
 *  721 e 752 px entram porque a regra dos três cartões vale até 767 px e o valor
 *  passa a 14 px nessa faixa: a fronteira dos 768 px, onde a letra sobe a 19,2 px,
 *  é sítio para o valor voltar a partir sem que ninguém veja. */
const compactRowViewports: Viewport[] = [
  { width: 601, height: 900 },
  { width: 620, height: 900 },
  { width: 660, height: 900 },
  { width: 700, height: 900 },
  { width: 720, height: 900 },
  { width: 721, height: 900 },
  { width: 752, height: 900 },
];
const inlineViewports: Viewport[] = [
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
  { width: 1504, height: 900 },
];

type CardBox = { label: string; x: number; y: number; width: number; height: number };

async function mockApi(page: Page, options: { wideValues?: boolean } = {}): Promise<void> {
  const now = Date.now();
  const json = (body: unknown, status = 200) => ({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  // Valores largos provam que o valor cabe numa linha dentro do cartão estreito:
  // «R$ 987.654,32» nas Despesas e «-R$ 987.654,32» no Saldo (o pior caso medido).
  const incomeAmount = options.wideValues ? 0 : 8000;
  const expenseAmount = options.wideValues ? 987_654.32 : 1250.4;
  const incomes = [
    {
      id: 'i1',
      description: 'Salário',
      amount: incomeAmount,
      transactionDate: '2026-12-05',
      createdAt: '2026-12-05T12:00:00Z',
      updatedAt: '2026-12-05T12:00:00Z',
      goalAllocatedAmount: 0,
      goalAvailableAmount: incomeAmount,
    },
  ];
  const expenses = [
    {
      id: 'e1',
      description: 'Mercado',
      amount: expenseAmount,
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
    if (path === '/api/v1/account/deletion-eligibility') {
      await route.fulfill(json({ canDelete: true, blockers: [] }));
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
      const value = card.querySelector<HTMLElement>('strong')!;
      // Só os retângulos do texto contam como linha; a caixa do <strong> estica.
      const range = document.createRange();
      range.selectNodeContents(value);
      const textRects = Array.from(range.getClientRects()).filter(
        (rect) => rect.width > 0 && rect.height > 0,
      );
      return {
        label: card.querySelector('span')?.textContent?.trim() ?? '',
        value: value.textContent?.trim() ?? '',
        valueLines: new Set(textRects.map((rect) => Math.round(rect.top))).size,
        valueTextRight: Math.max(0, ...textRects.map((rect) => rect.right)),
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        right: box.right,
      };
    });
    return {
      viewportWidth: document.documentElement.clientWidth,
      documentScrollWidth: document.documentElement.scrollWidth,
      // overflow-x: clip esconde a rolagem do <html>; o <body> denuncia-a.
      bodyScrollWidth: document.body.scrollWidth,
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
    metrics.bodyScrollWidth,
    'o body não pode ficar mais largo que o ecrã (overflow-x: clip esconderia isso)',
  ).toBeLessThanOrEqual(viewport.width + 1);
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

  test('601–720 px (e a fronteira 721/752): os três cartões na mesma linha, Saldo completo e valor largo numa linha', async ({
    page,
  }) => {
    // Valores largos: -R$ 987.654,32 é o pior caso do cartão estreito.
    await mockApi(page, { wideValues: true });
    for (const viewport of compactRowViewports) {
      await openFinanceAt(page, viewport);
      const metrics = await readMetrics(page);

      expect(metrics.display).toBe('grid');
      expect(metrics.overflowX).not.toBe('auto');
      expect(metrics.overflowX).not.toBe('scroll');
      expectFullyVisibleHorizontally(metrics, viewport);
      expect(metrics.cards.map((card) => card.label)).toEqual(['Receitas', 'Despesas', 'Saldo']);

      for (const card of metrics.cards) {
        expect(card.y, 'os cartões partilham a mesma linha').toBeCloseTo(metrics.cards[0].y, 0);
        expect(card.height).toBeGreaterThanOrEqual(112);
        expect(card.valueLines, `«${card.value}» numa só linha a ${viewport.width} px`).toBe(1);
        expect(
          card.valueTextRight,
          `o valor de ${card.label} não sai do cartão a ${viewport.width} px`,
        ).toBeLessThanOrEqual(card.right + 0.5);
      }
      expect(metrics.cards[1].x).toBeGreaterThanOrEqual(
        metrics.cards[0].x + metrics.cards[0].width,
      );
      expect(metrics.cards[2].x).toBeGreaterThanOrEqual(
        metrics.cards[1].x + metrics.cards[1].width,
      );
      expect(metrics.cards[2].value).toContain('987.654,32');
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

const headerWidths = [721, 752, 768, 800, 860, 900, 901, 1000, 1100, 1180, 1199];
const narrowWidths = [320, 360, 375, 390, 400, 401, 414, 480, 600];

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
      // O overflow-x: clip mascara o transbordo no <html>; o <body> denuncia-o.
      bodyScrollWidth: document.body.scrollWidth,
      labels,
    };
  });
}

function expectHeaderIntact(result: Awaited<ReturnType<typeof readHeader>>, width: number): void {
  expect(result.viewportWidth).toBe(width);
  expect(result.scrollWidth, `a ${width} px não pode haver rolagem horizontal`).toBe(width);
  expect(
    result.bodyScrollWidth,
    `a ${width} px o body não pode passar o ecrã (o clip esconderia o transbordo)`,
  ).toBeLessThanOrEqual(width + 1);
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

  test('a 752 px a barra compacta mostra o nome no rato e no foco de teclado', async ({ page }) => {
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

  test('a 752 px com ponteiro grosso o telemóvel/tablet tátil fica como estava', async ({
    browser,
  }) => {
    // As regras de hover/pointer são o sítio onde se parte o tátil para arranjar o tablet.
    const context = await browser.newContext({
      viewport: { width: 752, height: 900 },
      hasTouch: true,
    });
    const page = await context.newPage();
    await mockApi(page);
    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.metric-grid .metric-card')).toHaveCount(3);

    await expect(page.locator('.sidebar'), 'sem barra lateral no tátil').toBeHidden();
    await expect(page.locator('.mobile-header'), 'cabeçalho móvel presente').toBeVisible();
    await expect(page.locator('.mobile-nav'), 'navegação inferior presente').toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(752 + 1);

    await context.close();
  });
});

/** Contrast of the red used for text against each light/dark surface it can sit on. */
const textSurfaces = {
  light: ['#ffffff', '#fff0ed', '#f5f8fa', '#eef4f5'],
  dark: ['#0f1b2d', '#142238', '#08111f', '#030914'],
} as const;

/**
 * O sítio mais apertado do tema escuro (ícone «D» sobre o fundo suave composto)
 * mede 5,7158:1 na base e no head. A fasquia escrita como 5,72 fica 0,004 acima
 * do que o produto dá — o aditamento do QA Release corrigiu-a para 5,7158.
 */
const DARK_FLOOR = 5.7158;
/** 6,93 é o mesmo valor arredondado: o cartão no escuro mede 6,9294 na base e no head. */
const DARK_CARD_FLOOR = 6.9294;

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
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(4));
}

function hexToRgb(hex: string): string {
  const [r, g, b] = hex.match(/[0-9a-f]{2}/gi)!.map((part) => parseInt(part, 16));
  return `rgb(${r}, ${g}, ${b})`;
}

const textSites = [
  { key: 'card', selector: '.metric-card.negative strong', page: '/finance' },
  { key: 'list', selector: 'strong.amount.expense', page: '/finance' },
  { key: 'icon', selector: 'span.type-icon.expense', page: '/finance' },
  { key: 'dangerLabel', selector: 'span.danger-label', page: '/account' },
] as const;

type SiteReading = { key: string; color: string; background: string; ratio: number };

test.describe('Contraste de «Despesas» (UX-016 / P3)', () => {
  const measureSites = async (page: Page, theme: 'light' | 'dark') => {
    await page.addInitScript((value) => {
      window.localStorage.setItem('finance-control.theme', value);
    }, theme);
    await page.setViewportSize({ width: 1440, height: 900 });

    const readings: SiteReading[] = [];
    for (const site of textSites) {
      await page.goto(site.page, { waitUntil: 'domcontentloaded' });
      await expect(page.locator(site.selector), `${site.key} presente`).toBeVisible();
      readings.push(
        await page.evaluate(({ key, selector }) => {
          // Composição camada a camada até um fundo opaco: ler o background do
          // pai dá o número errado quando há alfa (o ícone está sobre 13 % de vermelho).
          const parse = (value: string) => {
            const parts = (value.match(/[\d.]+/g) ?? ['0', '0', '0']).map(Number);
            return {
              r: parts[0],
              g: parts[1],
              b: parts[2],
              a: parts[3] === undefined ? 1 : parts[3],
            };
          };
          const element = document.querySelector<HTMLElement>(selector)!;
          const layers: ReturnType<typeof parse>[] = [];
          for (
            let node = element;
            node && node !== document.documentElement;
            node = node.parentElement
          ) {
            const color = parse(window.getComputedStyle(node).backgroundColor);
            if (color.a > 0) layers.push(color);
          }
          const bodyColor = parse(window.getComputedStyle(document.body).backgroundColor);
          let background = bodyColor.a > 0 ? bodyColor : { r: 255, g: 255, b: 255, a: 1 };
          for (let index = layers.length - 1; index >= 0; index -= 1) {
            const layer = layers[index];
            background = {
              r: Math.round(layer.r * layer.a + background.r * (1 - layer.a)),
              g: Math.round(layer.g * layer.a + background.g * (1 - layer.a)),
              b: Math.round(layer.b * layer.a + background.b * (1 - layer.a)),
              a: 1,
            };
          }
          const style = window.getComputedStyle(element);
          return {
            key,
            color: style.color,
            background: `rgb(${background.r}, ${background.g}, ${background.b})`,
            ratio: 0,
          };
        }, site),
      );
    }

    const tokens = await page.evaluate(() => {
      const style = window.getComputedStyle(document.documentElement);
      return {
        theme: document.documentElement.dataset['theme'],
        textToken: style.getPropertyValue('--text-negative').trim(),
        surfaceToken: style.getPropertyValue('--status-negative').trim(),
      };
    });

    return {
      ...tokens,
      sites: readings.map((reading) => ({
        ...reading,
        ratio: ratio(reading.color, reading.background),
      })),
    };
  };

  test('tema claro: os quatro sítios ≥4,5:1 e token de superfície intacto', async ({ page }) => {
    await mockApi(page);
    const result = await measureSites(page, 'light');
    expect(result.theme).toBe('light');
    expect(result.sites).toHaveLength(4);
    for (const site of result.sites) {
      expect(site.color, `${site.key} usa o token de texto`).toBe(hexToRgb(result.textToken));
      expect(
        site.ratio,
        `${site.key}: ${site.color} sobre ${site.background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    for (const surface of textSurfaces.light) {
      expect(
        ratio(hexToRgb(result.textToken), hexToRgb(surface)),
        `o token de texto sobre ${surface}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(result.surfaceToken, 'o token de superfície não muda no claro').toBe('#e86452');
  });

  test('tema escuro: os quatro sítios ≥5,7158:1 e token de superfície intacto', async ({
    page,
  }) => {
    await mockApi(page);
    const result = await measureSites(page, 'dark');
    expect(result.theme).toBe('dark');
    expect(result.sites).toHaveLength(4);
    for (const site of result.sites) {
      expect(
        site.ratio,
        `${site.key} no escuro: ${site.color} sobre ${site.background}`,
      ).toBeGreaterThanOrEqual(DARK_FLOOR);
    }
    expect(result.surfaceToken, 'o token de superfície não muda no escuro').toBe('#fb806f');
    expect(
      ratio(hexToRgb(result.textToken), hexToRgb(textSurfaces.dark[0])),
      'o cartão continua em 6,93:1',
    ).toBeGreaterThanOrEqual(DARK_CARD_FLOOR);
  });
});
