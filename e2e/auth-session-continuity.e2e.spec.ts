import { expect, test } from '@playwright/test';

// All auth traffic below is intercepted. Cookies/tokens are synthetic fixtures.
test.describe('Session restoration across tabs', () => {
  test('serializes rotating HttpOnly cookies across real browser tabs', async ({
    context,
    page,
    baseURL,
  }) => {
    let version = 0;
    let revoked = false;
    let requests = 0;
    const statuses: number[] = [];
    let releaseFirst!: () => void;
    let firstArrived!: () => void;
    const firstRequest = new Promise<void>((resolve) => (firstArrived = resolve));
    const firstResponse = new Promise<void>((resolve) => (releaseFirst = resolve));
    const origin = new URL(baseURL ?? 'http://localhost:4200');

    await context.addCookies([
      {
        name: 'qa-refresh',
        value: '0',
        domain: origin.hostname,
        path: '/api/v1/auth',
        httpOnly: true,
        sameSite: 'Strict',
      },
    ]);
    await context.route('**/api/**', async (route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/auth/refresh') {
        await route.fulfill({ status: 404, json: {} });
        return;
      }
      requests++;
      const cookie = (await route.request().allHeaders())['cookie'] ?? '';
      const presented = /(?:^|;\s*)qa-refresh=(\d+)(?:;|$)/.exec(cookie)?.[1];
      if (revoked || presented !== String(version)) {
        revoked = true;
        statuses.push(401);
        await route.fulfill({ status: 401, json: {} });
        return;
      }
      version++;
      const replacement = version;
      if (requests === 1) {
        firstArrived();
        await firstResponse;
      }
      statuses.push(200);
      await route.fulfill({
        status: 200,
        headers: {
          'Set-Cookie': `qa-refresh=${replacement}; Path=/api/v1/auth; HttpOnly; SameSite=Strict`,
        },
        json: {
          accessToken: `fixture-access-${replacement}`,
          tokenType: 'Bearer',
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          user: { id: 'qa-fixture', email: 'qa@example.invalid', displayName: 'QA' },
        },
      });
    });

    const second = await context.newPage();
    try {
      await page.goto('/confirm-email', { waitUntil: 'domcontentloaded' });
      await firstRequest;
      await second.goto('/confirm-email', { waitUntil: 'domcontentloaded' });
      // The second app has either queued its lock or reproduced the old overlap.
      await expect
        .poll(async () => {
          const locks = await second.evaluate(() => navigator.locks.query());
          return (
            requests > 1 ||
            locks.pending?.some((lock) => lock.name === 'finance-control.auth-cookie')
          );
        })
        .toBe(true);
      releaseFirst();

      await expect(page.getByRole('heading', { name: 'Link inválido ou expirado' })).toBeVisible();
      await expect(
        second.getByRole('heading', { name: 'Link inválido ou expirado' }),
      ).toBeVisible();
      expect(statuses).toEqual([200, 200]);
      expect(revoked).toBe(false);

      await page.reload();
      await expect(page.getByRole('heading', { name: 'Link inválido ou expirado' })).toBeVisible();
      expect(statuses).toEqual([200, 200, 200]);
    } finally {
      releaseFirst();
      await second.close();
    }
  });

  test('renders login after a rejected bootstrap refresh, while a pending refresh delays rendering', async ({
    page,
  }) => {
    let release!: () => void;
    let arrived!: () => void;
    const requestArrived = new Promise<void>((resolve) => (arrived = resolve));
    const responseReleased = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/**', async (route) => {
      expect(new URL(route.request().url()).pathname).toBe('/api/v1/auth/refresh');
      arrived();
      await responseReleased;
      await route.fulfill({ status: 401, json: {} });
    });
    try {
      await page.goto('/finance', { waitUntil: 'domcontentloaded' });
      await requestArrived;
      expect(await page.locator('body').innerText()).toBe('');
      release();
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.locator('app-login-page')).toBeVisible();
    } finally {
      release();
    }
  });
});

// UX-020b: a refresh that fails without any HTTP response (status 0) is retried before giving up.
test.describe('Bootstrap refresh resilience without HTTP response', () => {
  const sessionFixture = {
    accessToken: 'fixture-access',
    tokenType: 'Bearer',
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    user: { id: 'qa-fixture', email: 'qa@example.invalid', displayName: 'QA' },
  };

  // First refresh aborted in flight (no HTTP response); any later refresh answers with a session.
  test('retries a refresh aborted without response and keeps the requested route', async ({
    page,
  }) => {
    let calls = 0;
    const warnings: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'warning') warnings.push(message.text());
    });
    await page.route('**/api/**', async (route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/auth/refresh') {
        await route.fulfill({ status: 404, json: {} });
        return;
      }
      calls++;
      if (calls === 1) {
        await route.abort('failed');
        return;
      }
      await route.fulfill({ status: 200, json: sessionFixture });
    });

    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/finance$/);
    await expect(page.locator('app-finance-page')).toBeVisible();
    expect(calls).toBe(2);
    expect(warnings.some((text) => text.includes('refresh de arranque sem resposta HTTP'))).toBe(
      true,
    );
    expect(warnings.join('\n')).not.toContain(sessionFixture.accessToken);
  });

  // Every refresh aborted: two retries (400 ms and 1,2 s apart), then login.
  test('gives up after two retries when every refresh fails without response', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/**', async (route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/auth/refresh') {
        await route.fulfill({ status: 404, json: {} });
        return;
      }
      calls++;
      await route.abort('failed');
    });

    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('app-login-page')).toBeVisible();
    expect(calls).toBe(3);
  });

  // A real HTTP answer is the server's verdict: one request only, straight to login.
  test('does not retry when the refresh receives an HTTP 401', async ({ page }) => {
    let calls = 0;
    await page.route('**/api/**', async (route) => {
      if (new URL(route.request().url()).pathname !== '/api/v1/auth/refresh') {
        await route.fulfill({ status: 404, json: {} });
        return;
      }
      calls++;
      await route.fulfill({ status: 401, json: {} });
    });

    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.locator('app-login-page')).toBeVisible();
    expect(calls).toBe(1);
  });
});
