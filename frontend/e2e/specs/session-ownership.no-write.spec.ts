import { expect, test } from '@playwright/test';

test.use({ channel: 'chromium', launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } });

function gate() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

const loginPath = '/login';
const profilePath = '/api/v1/auth/me';
const profile = (username: string) => ({
  id: username, username, email: username + '@example.invalid', roles: ['ADMIN'],
});

test('a second tab publishing the same bearer retires the first tab’s protected view until verification', async ({ context, page }) => {
  const second = await context.newPage();
  const nextProfile = gate();
  const verificationArrived = gate();
  let owner = 'synthetic-first';
  let holdFirstTab = false;
  let unexpectedWrites = 0;
  await context.route('**/api/v1/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/login' && request.method() === 'POST') {
      owner = request.postDataJSON().usernameOrEmail;
      await route.fulfill({ json: { tokenType: 'Bearer', accessToken: 'synthetic-shared-bearer', user: profile(owner) } });
      return;
    }
    if (path === profilePath) {
      if (holdFirstTab && request.frame().page() === page) {
        verificationArrived.release();
        await nextProfile.wait;
      }
      await route.fulfill({ json: profile(owner) });
      return;
    }
    if (request.method() !== 'GET') unexpectedWrites++;
    await route.fulfill({ json: [] });
  });

  async function login(tab: typeof page, name: string) {
    await tab.goto(loginPath);
    await tab.locator('[formcontrolname=usernameOrEmail]').fill(name);
    await tab.locator('[formcontrolname=password]').fill('synthetic-only');
    await tab.getByRole('button', { name: 'Ingresar' }).click();
    await expect(tab).toHaveURL(/\/dashboard$/);
  }

  await login(page, 'synthetic-first');
  const protectedView = page.locator('router-outlet + app-dashboard');
  await expect(protectedView).toBeVisible();
  holdFirstTab = true;
  try {
    await login(second, 'synthetic-second');
    await verificationArrived.wait;
    await expect(protectedView).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Verificando la identidad actual' })).toBeVisible();
  } finally {
    holdFirstTab = false;
    nextProfile.release();
  }
  await expect(protectedView).toBeVisible();
  expect(unexpectedWrites).toBe(0);
});

test('the protected shell stays unavailable without browser coordination', async ({ page }) => {
  let requests = 0;
  await page.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
  await page.route('**/api/v1/**', route => {
    requests++;
    return route.fulfill({ json: {} });
  });
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await page.locator('[formcontrolname=usernameOrEmail]').fill('synthetic');
  await page.locator('[formcontrolname=password]').fill('synthetic-only');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.getByText('No se pudo iniciar la sesión.', { exact: false })).toBeVisible();
  await expect(page.locator('app-dashboard')).toHaveCount(0);
  expect(requests).toBe(0);
});

test('reload, cached-page lifecycle and reconnect wait for the verified profile', async ({ page, context }) => {
  const key = 'erp_pos_token';
  let verification: ReturnType<typeof gate> | undefined;
  let arrived: ReturnType<typeof gate> | undefined;
  let writes = 0;
  await page.addInitScript(({ key }) => {
    if (localStorage.getItem(key) === null) {
      localStorage.setItem(key, JSON.stringify({
        version: 1, instanceId: crypto.randomUUID(), accessToken: 'synthetic-resume',
      }));
    }
  }, { key });
  await context.route('**/api/**', async route => {
    if (route.request().method() !== 'GET') writes++;
    if (new URL(route.request().url()).pathname === profilePath) {
      arrived?.release();
      if (verification) await verification.wait;
      await route.fulfill({ json: profile('synthetic-resume-owner') });
    } else {
      await route.fulfill({ json: [] });
    }
  });
  const view = page.locator('app-dashboard');
  async function expectVerifiedOnly(transition: () => Promise<unknown>) {
    arrived = gate();
    verification = gate();
    try {
      await transition();
      await arrived.wait;
      await expect(view).toHaveCount(0);
    } finally {
      verification.release();
      verification = undefined;
    }
    await expect(view).toBeVisible();
  }

  await expectVerifiedOnly(() => page.goto('/dashboard'));
  await expectVerifiedOnly(() => page.reload());
  await expectVerifiedOnly(() => page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  }));

  await context.setOffline(true);
  await expect(view).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'No se pudo verificar la conexión' })).toBeVisible();
  await expectVerifiedOnly(() => context.setOffline(false));
  expect(writes).toBe(0);
});

test('back/forward restoration keeps the cached view neutral until profile verification', async ({ page }) => {
  const verificationArrived = gate();
  const release = gate();
  let delayed = false;
  await page.addInitScript(() => {
    if (!localStorage.getItem('erp_pos_token')) localStorage.setItem('erp_pos_token', 'synthetic-back-forward');
    window.addEventListener('pageshow', event => {
      if (event.persisted) document.documentElement.dataset['cachedRestore'] = 'true';
    });
  });
  await page.route('**/api/**', async route => {
    expect(route.request().method()).toBe('GET');
    if (new URL(route.request().url()).pathname === profilePath) {
      if (delayed) {
        verificationArrived.release();
        await release.wait;
      }
      await route.fulfill({ json: profile('synthetic-back-forward-owner') });
    } else {
      await route.fulfill({ json: [] });
    }
  });
  await page.goto('/dashboard');
  await expect(page.locator('app-dashboard')).toBeVisible();
  await page.goto('/login');
  delayed = true;
  try {
    await page.goBack({ waitUntil: 'commit' });
    await verificationArrived.wait;
    await expect(page.locator('html')).toHaveAttribute('data-cached-restore', 'true');
    await expect(page.locator('app-dashboard')).toHaveCount(0);
  } finally {
    delayed = false;
    release.release();
  }
  await expect(page.locator('app-dashboard')).toBeVisible();
});
