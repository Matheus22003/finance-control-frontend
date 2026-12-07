import { expect, Locator, Page, test } from '@playwright/test';

import { loginAsDemo, logout } from './support/auth';

type Viewport = { width: number; height: number };

const desktopViewport: Viewport = { width: 1440, height: 900 };
// An 800px CSS viewport exercises the desktop-pointer breakpoint as a person
// using a large browser zoom would, without turning the test into a mobile test.
const desktopZoomViewport: Viewport = { width: 800, height: 900 };

async function expectInsideViewport(locator: Locator, viewport: Viewport): Promise<void> {
  const box = await locator.boundingBox();

  expect(box, 'o elemento precisa ter uma caixa visível').not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
}

async function expectDesktopChrome(page: Page, viewport: Viewport): Promise<void> {
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.locator('.desktop-toolbar')).toBeVisible();
  await expect(page.locator('.mobile-header')).toBeHidden();
  await expect(page.locator('.mobile-nav')).toBeHidden();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    'o layout não deve introduzir rolagem horizontal no viewport desktop',
  ).toBe(viewport.width);
}

async function expectNoHorizontalContentClipping(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const viewportWidth = document.documentElement.clientWidth;

    return Array.from(document.body.querySelectorAll<HTMLElement>('*')).flatMap((element) => {
      const style = window.getComputedStyle(element);
      const bounds = element.getBoundingClientRect();

      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        bounds.width === 0 ||
        bounds.height === 0
      ) {
        return [];
      }

      let ancestor = element.parentElement;
      while (ancestor && ancestor !== document.body) {
        const ancestorStyle = window.getComputedStyle(ancestor);
        const isScrollable =
          (ancestorStyle.overflowX === 'auto' || ancestorStyle.overflowX === 'scroll') &&
          ancestor.scrollWidth > ancestor.clientWidth + 1;

        if (isScrollable) return [];
        ancestor = ancestor.parentElement;
      }

      return bounds.left < -1 || bounds.right > viewportWidth + 1
        ? [
            {
              tag: element.tagName,
              className: typeof element.className === 'string' ? element.className : '',
              left: Math.round(bounds.left),
              right: Math.round(bounds.right),
            },
          ]
        : [];
    });
  });

  expect(overflow, 'conteúdo visível fora da viewport sem uma área rolável').toEqual([]);
}

test.describe('Acessibilidade visual no desktop', () => {
  test('preserva navegação, foco e diálogo no desktop e em zoom alto', async ({ page }) => {
    test.setTimeout(45_000);

    await page.setViewportSize(desktopViewport);
    await loginAsDemo(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectDesktopChrome(page, desktopViewport);

    const wideSidebar = page.locator('.sidebar');
    const wideSidebarBox = await wideSidebar.boundingBox();
    expect(wideSidebarBox?.width).toBeGreaterThan(200);
    await expect(page.getByRole('link', { name: 'Relatórios' })).toBeVisible();
    await expectInsideViewport(page.locator('.desktop-toolbar'), desktopViewport);

    await page.setViewportSize(desktopZoomViewport);
    await expectDesktopChrome(page, desktopZoomViewport);

    const compactSidebarBox = await page.locator('.sidebar').boundingBox();
    expect(compactSidebarBox?.width).toBe(72);
    await expect(page.getByRole('link', { name: 'Relatórios' })).toBeVisible();

    const profileCard = page.locator('.profile-card');
    const profileCardBox = await profileCard.boundingBox();
    expect(profileCardBox).not.toBeNull();
    expect(profileCardBox!.x).toBeGreaterThanOrEqual(compactSidebarBox!.x);
    expect(profileCardBox!.x + profileCardBox!.width).toBeLessThanOrEqual(
      compactSidebarBox!.x + compactSidebarBox!.width,
    );
    await expectInsideViewport(profileCard.locator('.avatar'), desktopZoomViewport);
    await expect(page.getByRole('link', { name: 'Abrir minha conta' })).toBeVisible();
    await expectInsideViewport(page.getByRole('button', { name: 'Sair' }), desktopZoomViewport);

    const notificationButton = page.locator('.desktop-toolbar .notification-button');
    await notificationButton.focus();
    await expect(notificationButton).toBeFocused();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('dialog', { name: 'Notificações' });
    await expect(dialog).toBeVisible();
    await expectInsideViewport(dialog, desktopZoomViewport);
    await expect(dialog.getByRole('button', { name: 'Fechar' })).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(notificationButton).toBeFocused();

    await logout(page);
  });

  test('abre o seletor do dashboard e aplica outro mês sem alterar dados financeiros', async ({
    page,
  }, testInfo) => {
    test.setTimeout(45_000);
    await page.setViewportSize(desktopViewport);
    await loginAsDemo(page);

    const previousMonth = new Date();
    previousMonth.setDate(1);
    previousMonth.setMonth(previousMonth.getMonth() - 1);
    const selectedMonth =
      String(previousMonth.getFullYear()) +
      '-' +
      String(previousMonth.getMonth() + 1).padStart(2, '0');
    const selectedMonthLabel = new Intl.DateTimeFormat('pt-BR', {
      month: 'long',
      year: 'numeric',
    }).format(previousMonth);
    const selectedMonthTitle =
      selectedMonthLabel.charAt(0).toLocaleUpperCase('pt-BR') + selectedMonthLabel.slice(1);
    const selector = page.getByRole('button', {
      name: /^Selecionar mês\. Período selecionado:/,
    });

    await selector.click();
    const picker = page.getByRole('dialog', { name: 'Selecionar mês' });
    await expect(picker).toBeVisible();
    await expectInsideViewport(picker, desktopViewport);
    await expect(selector).toBeFocused();
    if (previousMonth.getFullYear() < new Date().getFullYear()) {
      await picker.getByRole('button', { name: 'Ano anterior' }).click();
    }
    const monthButton = picker.getByRole('button', { name: selectedMonthTitle, exact: true });
    await expect(monthButton).toBeVisible();
    await expect(monthButton).toHaveAttribute('aria-pressed', 'false');
    await page.screenshot({
      path: testInfo.outputPath('dashboard-month-picker-open.png'),
      animations: 'disabled',
    });

    const financialMutations: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/v1/finance/') && request.method() !== 'GET') {
        financialMutations.push(request.method() + ' ' + request.url());
      }
    });

    const selectedSummary = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/v1/finance/summary' &&
        url.searchParams.get('month') === selectedMonth
      );
    });
    const selectedTrend = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/v1/finance/trends' && url.searchParams.get('month') === selectedMonth
      );
    });
    const selectedBudget = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/v1/finance/budgets' &&
        url.searchParams.get('month') === selectedMonth
      );
    });
    const lastDay = new Date(
      previousMonth.getFullYear(),
      previousMonth.getMonth() + 1,
      0,
    ).getDate();
    const selectedIncomes = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/v1/finance/incomes' &&
        url.searchParams.get('from') === selectedMonth + '-01' &&
        url.searchParams.get('to') === selectedMonth + '-' + String(lastDay).padStart(2, '0')
      );
    });
    const selectedExpenses = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.pathname === '/api/v1/finance/expenses' &&
        url.searchParams.get('from') === selectedMonth + '-01' &&
        url.searchParams.get('to') === selectedMonth + '-' + String(lastDay).padStart(2, '0')
      );
    });

    await monthButton.press('Enter');
    const [summaryResponse, trendResponse, budgetResponse] = await Promise.all([
      selectedSummary,
      selectedTrend,
      selectedBudget,
      selectedIncomes,
      selectedExpenses,
    ]);
    const monthSummary = (await summaryResponse.json()) as {
      referenceMonth: string;
      balance: number;
      totalIncome: number;
      totalExpenses: number;
    };
    const monthTrend = (await trendResponse.json()) as { referenceMonth: string };
    const monthBudget = (await budgetResponse.json()) as { referenceMonth: string };
    await expect(selector).toContainText(selectedMonthTitle);
    await expect(picker).toBeHidden();
    const summaryCards = page.locator('.summary-grid').first().locator('.summary-card');
    const currency = (value: number) =>
      new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
    await expect(summaryCards.filter({ hasText: 'Saldo do mês' }).locator('strong')).toContainText(
      currency(monthSummary.balance),
    );
    await expect(summaryCards.filter({ hasText: 'Receitas' }).locator('strong')).toContainText(
      currency(monthSummary.totalIncome),
    );
    await expect(summaryCards.filter({ hasText: 'Despesas' }).locator('strong')).toContainText(
      currency(monthSummary.totalExpenses),
    );
    expect(monthSummary.referenceMonth).toBe(selectedMonth);
    expect(monthBudget.referenceMonth).toBe(selectedMonth);
    expect(monthTrend.referenceMonth).toBe(selectedMonth);
    await expect(selector).toBeFocused();
    expect(financialMutations).toEqual([]);

    await selector.press('Enter');
    await expect(picker).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await expect(selector).toBeFocused();
    await logout(page);
  });
});

test.describe('Layout mobile com entrada por toque', () => {
  test.use({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });

  test('seleciona o shell touch e mantém o conteúdo principal dentro da tela', async ({ page }) => {
    test.setTimeout(45_000);
    await loginAsDemo(page);

    const touchMedia = await page.evaluate(() => ({
      noHover: window.matchMedia('(hover: none)').matches,
      coarsePointer: window.matchMedia('(pointer: coarse)').matches,
    }));
    expect(touchMedia).toEqual({ noHover: true, coarsePointer: true });

    for (const route of ['/dashboard', '/finance', '/debts']) {
      await page.goto(route);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(page.locator('.mobile-header')).toBeVisible();
      await expect(page.locator('.mobile-nav')).toBeVisible();
      await expect(page.locator('.sidebar')).toBeHidden();
      await expect(page.locator('.desktop-toolbar')).toBeHidden();
      await expectInsideViewport(page.locator('.mobile-header'), { width: 390, height: 844 });
      await expectInsideViewport(page.locator('.mobile-nav'), { width: 390, height: 844 });
      await expectNoHorizontalContentClipping(page);
    }
  });
});
