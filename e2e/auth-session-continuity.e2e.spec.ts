import { expect, test, type Page } from '@playwright/test';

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

  // Step 1.5 of the production retest (PARECER-RETESTE-UX020B-PASSO1.5-20261226.md): the first refresh fails without
  // response, the 400 ms wait is armed, and the page leaves before it is fulfilled. The armed retry must not be sent.
  // The lifecycle event is dispatched from inside the page, a fixed time after the aborted refresh rejects, because
  // the headless Chromium used here does not keep pages in the back/forward cache; the unit tests cover the frozen
  // timer ordering seen in production.
  test('abandons the armed 400 ms retry when pagehide fires while the wait is pending', async ({
    page,
  }) => {
    const calls = await watchAbortedRefreshes(page, { afterFailure: 1, event: 'pagehide' });
    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_200);

    expect(calls.count()).toBe(1);
  });

  test('abandons the armed 1.2 s retry when pagehide fires while the wait is pending', async ({
    page,
  }) => {
    const calls = await watchAbortedRefreshes(page, { afterFailure: 2, event: 'pagehide' });
    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    // The first retry leaves on time (2 POST); the pagehide lands right after its failure, inside the 1.2 s wait.
    await page.waitForTimeout(2_200);

    expect(calls.count()).toBe(2);
  });

  // Back/forward cache restoration: the restored page fires pageshow with persisted=true (and, as measured in
  // production, the pagehide of the freeze in the same millisecond). The armed retry must not be sent from there.
  test('abandons the armed retry when the page is restored from the back/forward cache', async ({
    page,
  }) => {
    const calls = await watchAbortedRefreshes(page, { afterFailure: 1, event: 'restored' });
    await page.goto('/finance', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1_200);

    expect(calls.count()).toBe(1);
  });
});

// Counts refresh POSTs and aborts them without response. Some tests ask the page to dispatch a lifecycle event a
// little after one of those failures (in production: 100 ms), so it lands while the retry wait is already armed.
async function watchAbortedRefreshes(
  page: Page,
  trigger?: { afterFailure: number; event: 'pagehide' | 'restored' },
): Promise<{ count: () => number }> {
  let calls = 0;
  await page.route('**/api/**', async (route) => {
    if (new URL(route.request().url()).pathname !== '/api/v1/auth/refresh') {
      await route.fulfill({ status: 404, json: {} });
      return;
    }
    calls++;
    await route.abort('failed');
  });
  if (trigger) {
    await page.addInitScript(
      ({ afterFailure, event }: { afterFailure: number; event: 'pagehide' | 'restored' }) => {
        const realFetch = window.fetch.bind(window);
        let failures = 0;
        window.fetch = (...args: Parameters<typeof fetch>) => {
          const input = args[0];
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          const response = realFetch(...args);
          if (url.includes('/api/v1/auth/refresh')) {
            response.catch(() => {
              failures++;
              if (failures !== afterFailure) return;
              setTimeout(() => {
                if (event === 'pagehide') {
                  window.dispatchEvent(new Event('pagehide'));
                } else {
                  // Restored from the back/forward cache with its pagehide handler not having run (production saw
                  // both events in the same millisecond, the timer possibly first).
                  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
                }
              }, 100);
            });
          }
          return response;
        };
      },
      trigger,
    );
  }
  return { count: () => calls };
}
