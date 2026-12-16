import { expect, test } from '@playwright/test';
import { ME_HEADERS, SYNTHETIC_CSRF } from '../helpers/session-contract';

const sessionState = (bindingId: string, user: unknown) => ({ bindingId, expiresAt: '2099-01-01T00:00:00Z', csrfToken: SYNTHETIC_CSRF, user });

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

test('a second tab publishing the same binding retires the first tab’s protected view until verification', async ({ context, page }) => {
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
      await route.fulfill({ json: sessionState('synthetic-shared-binding', profile(owner)) });
      return;
    }
    if (path === profilePath) {
      if (holdFirstTab && request.frame().page() === page) {
        verificationArrived.release();
        await nextProfile.wait;
      }
      await route.fulfill({ headers: ME_HEADERS, json: profile(owner) });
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
  let verification: ReturnType<typeof gate> | undefined;
  let arrived: ReturnType<typeof gate> | undefined;
  let writes = 0;
  await page.addInitScript(() => {
    const key = "erp_pos_session:" + location.hostname;
    if (localStorage.getItem(key) === null) {
      localStorage.setItem(key, JSON.stringify({
        version: 2, instanceId: crypto.randomUUID(), binding: 'synthetic-resume',
      }));
    }
  });
  await context.route('**/api/**', async route => {
    if (route.request().method() !== 'GET') writes++;
    if (new URL(route.request().url()).pathname === profilePath) {
      arrived?.release();
      if (verification) await verification.wait;
      await route.fulfill({ headers: ME_HEADERS, json: profile('synthetic-resume-owner') });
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
    if (!localStorage.getItem("erp_pos_session:"+location.hostname)) localStorage.setItem("erp_pos_session:"+location.hostname, 'synthetic-back-forward');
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
      await route.fulfill({ headers: ME_HEADERS, json: profile('synthetic-back-forward-owner') });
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

// SEC-SESSION-1C: the focal gate answers every /api call in the browser (no backend). Logout is intercepted explicitly and
// every request is recorded, so a revocation can never reach a real service from here.
const closedCredential = 'synthetic-1c-closed';
const nextCredential = 'synthetic-1c-next';
const closingNotice = 'Cerrando la sesión en el servidor…';

async function sessionTransport(page: import('@playwright/test').Page, options: {
  logout: (request: import('@playwright/test').Request) => Promise<{ status: number } | 'lost'>;
  profileStatus?: () => number;
}) {
  const logouts: Array<{ binding: string | undefined; csrf: string | undefined; body: string | null; search: string }> = [];
  const logins: string[] = [];
  const declared: Array<string | null> = [];
  const writes: string[] = [];
  const profileReads: Array<string | undefined> = [];
  await page.route('**/api/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/v1/auth/login' && request.method() === 'POST') {
      const token = logins.length === 0 ? closedCredential : nextCredential;
      logins.push(token);
      declared.push(request.postDataJSON().expectedBinding ?? null);
      await route.fulfill({ json: sessionState(token, profile('synthetic-1c')) });
      return;
    }
    if (url.pathname === '/api/v1/auth/logout' && request.method() === 'POST' && !url.search) {
      logouts.push({ binding: request.headers()['x-inktoy-session'], csrf: request.headers()['x-xsrf-token'], body: request.postData(), search: url.search });
      const outcome = await options.logout(request);
      if (outcome === 'lost') await route.abort('failed');
      else await route.fulfill({ status: outcome.status, headers: { 'cache-control': 'no-store' } });
      return;
    }
    if (url.pathname === profilePath) {
      profileReads.push(request.headers()['x-inktoy-session']);
      const status = options.profileStatus?.() ?? 200;
      await route.fulfill(status === 200 ? { headers: ME_HEADERS, json: profile('synthetic-1c') } : { status, json: { message: 'Synthetic' } });
      return;
    }
    if (request.method() !== 'GET') writes.push(request.method() + ' ' + url.pathname);
    await route.fulfill({ json: [] });
  });
  return { logouts, logins, declared, writes, profileReads };
}

async function signIn(page: import('@playwright/test').Page) {
  await page.goto(loginPath);
  await page.locator('[formcontrolname=usernameOrEmail]').fill('synthetic-1c');
  await page.locator('[formcontrolname=password]').fill('synthetic-only');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator('app-dashboard')).toBeVisible();
}

async function closeFromMenu(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: /Abrir menú de usuario/ }).click();
  await page.getByRole('menuitem', { name: 'Cerrar sesion', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test('SEC-SESSION-1C closing the session revokes the closed credential and reports pending then confirmed on Login', async ({ page }) => {
  const held = gate();
  const transport = await sessionTransport(page, { logout: async () => { await held.wait; return { status: 204 }; } });
  await signIn(page);
  await closeFromMenu(page);
  const notice = page.locator('[data-session-closing]');
  await expect(notice).toHaveText(closingNotice);
  await expect(notice).toHaveAttribute('role', 'status');
  await expect(page.locator('[formcontrolname=usernameOrEmail]')).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem("erp_pos_session:"+location.hostname))).toBeNull();
  await expect.poll(() => transport.logouts.length).toBe(1);
  expect(transport.logouts).toEqual([{ binding: closedCredential, csrf: SYNTHETIC_CSRF, body: null, search: '' }]);
  held.release();
  await expect(notice).toHaveText('Sesión cerrada.');
  expect(transport.logouts).toHaveLength(1);
  expect(transport.writes).toEqual([]);
});

test('SEC-SESSION-1C a late revocation response never touches a newer session', async ({ page }) => {
  const held = gate();
  const transport = await sessionTransport(page, { logout: async () => { await held.wait; return { status: 401 }; } });
  await signIn(page);
  await closeFromMenu(page);
  await expect.poll(() => transport.logouts.length).toBe(1);
  await expect(page.locator('[data-session-closing]')).toHaveText(closingNotice);
  await page.locator('[formcontrolname=usernameOrEmail]').fill('synthetic-1c');
  await page.locator('[formcontrolname=password]').fill('synthetic-only');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).pending?.some(
    request => request.name === "erp_pos_session:" + location.hostname,
  ))).toBe(true);
  expect(transport.logins).toEqual([closedCredential]);
  await expect(page.locator('app-dashboard')).toHaveCount(0);
  const answered = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/auth/logout');
  held.release();
  await answered;
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator('app-dashboard')).toBeVisible();
  // A later round trip is delivered after the late 401, so its handler has already run when this resolves.
  await page.evaluate(() => fetch('/api/v1/units').then(response => response.text()));
  await expect(page.locator('app-dashboard')).toBeVisible();
  expect(page.url()).toMatch(/\/dashboard$/);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("erp_pos_session:"+location.hostname)))!).binding).toBe(nextCredential);
  expect(transport.logouts).toEqual([{ binding: closedCredential, csrf: SYNTHETIC_CSRF, body: null, search: '' }]);
  expect(transport.profileReads.at(-1)).toBe(nextCredential);
  expect(transport.writes).toEqual([]);
});

test('SEC-SESSION-1C a lost revocation response is reported as unconfirmed and the browser stays closed', async ({ page }) => {
  const transport = await sessionTransport(page, { logout: async () => 'lost' });
  await signIn(page);
  await closeFromMenu(page);
  const notice = page.locator('[data-session-closing]');
  await expect(notice).toHaveText('No se pudo confirmar el cierre de la sesión en el servidor. La sesión puede seguir vigente hasta que expire y cerrar el navegador no la elimina. Reintenta el cierre o avisa al administrador.');
  expect(await page.evaluate(() => localStorage.getItem("erp_pos_session:"+location.hostname))).toBeNull();
  const pending = JSON.parse((await page.evaluate(() => localStorage.getItem("erp_pos_logout_pending:"+location.hostname)))!);
  expect(pending.bindingId, 'the unconfirmed closure is remembered by binding, never by credential').toBe(closedCredential);
  expect(Object.keys(pending).sort()).toEqual(['autoRetries', 'bindingId', 'userId', 'v']);
  await expect(page.locator('[data-logout-pending]')).toBeVisible();
  expect(transport.logouts).toHaveLength(1);
  expect(transport.writes).toEqual([]);
});

test('SEC-SESSION-1C a 401 on session verification ends the session locally without calling logout', async ({ page }) => {
  let rejectProfile = false;
  const transport = await sessionTransport(page, { logout: async () => ({ status: 204 }), profileStatus: () => (rejectProfile ? 401 : 200) });
  await signIn(page);
  rejectProfile = true;
  await page.reload();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('Tu sesión terminó. Vuelve a iniciar sesión.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("erp_pos_session:"+location.hostname))).toBeNull();
  expect(transport.logouts).toEqual([]);
  expect(transport.writes).toEqual([]);
});

test('SEC-SESSION-1C a cold start on a restricted route with a rejected credential lands on Login with the ended notice', async ({ page }) => {
  let rejectProfile = false;
  const transport = await sessionTransport(page, { logout: async () => ({ status: 204 }), profileStatus: () => (rejectProfile ? 401 : 200) });
  await signIn(page);
  rejectProfile = true;
  await page.goto('/pos');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('Tu sesión terminó. Vuelve a iniciar sesión.', { exact: true })).toBeVisible();
  await expect(page.locator('app-pos-page')).toHaveCount(0);
  expect(transport.logouts).toEqual([]);
  expect(transport.writes).toEqual([]);
});

// SEC-SESSION-1D (ASVS 7.2.4): signing in over a stored session declares it (expectedBinding) and the SERVER substitutes it atomically:
// the browser sends no revocation of the replaced session and never holds the replaced credential's authority afterwards.
async function signInAgain(page: import('@playwright/test').Page) {
  await page.goto(loginPath);
  await page.locator('[formcontrolname=usernameOrEmail]').fill('synthetic-1c');
  await page.locator('[formcontrolname=password]').fill('synthetic-only');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator('app-dashboard')).toBeVisible();
  await page.evaluate(() => fetch('/api/v1/units').then(response => response.text()));
}

test('SEC-SESSION-1D signing in over a stored session declares it, installs the new binding and sends no revocation of the replaced one', async ({ page }) => {
  const transport = await sessionTransport(page, { logout: async () => ({ status: 204 }) });
  await signIn(page);
  await signInAgain(page);
  expect(transport.logins).toEqual([closedCredential, nextCredential]);
  expect(transport.declared).toEqual([null, closedCredential]);
  expect(transport.logouts, 'the server ended the replaced session in the same transaction; the browser asks for nothing more').toEqual([]);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("erp_pos_session:"+location.hostname)))!).binding).toBe(nextCredential);
  expect(transport.profileReads.at(-1)).toBe(nextCredential);
  await expect(page.locator('[data-session-replacement]')).toHaveCount(0);
  await expect(page.locator('[data-session-closing]')).toHaveCount(0);
  expect(page.url()).toMatch(/\/dashboard$/);
  expect(transport.writes).toEqual([]);
});

test('SEC-SESSION-1D a substitution refused by the server (409) keeps the stored session, shows the message and never retries or revokes', async ({ page }) => {
  let refuse = false;
  const transport = await sessionTransport(page, { logout: async () => ({ status: 204 }) });
  await page.route('**/api/v1/auth/login', async route => {
    if (!refuse) return route.fallback();
    await route.fulfill({ status: 409, headers: { 'cache-control': 'no-store', 'x-inktoy-auth-outcome': 'not-applied' }, json: { code: 'LOGIN_SUPERSEDED', message: 'Session already replaced' } });
  });
  await signIn(page);
  refuse = true;
  await page.goto(loginPath);
  await page.locator('[formcontrolname=usernameOrEmail]').fill('synthetic-1c');
  await page.locator('[formcontrolname=password]').fill('synthetic-only');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page.locator('p.error')).toContainText('La sesión anterior de este navegador fue sustituida por otro inicio de sesión.');
  await expect(page.locator('[data-credential-superseded]')).toBeVisible();
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("erp_pos_session:"+location.hostname)))!).binding, 'the stored session is not touched by a refused login').toBe(closedCredential);
  expect(transport.logins).toEqual([closedCredential]);
  expect(transport.logouts).toEqual([]);
  expect(transport.writes).toEqual([]);
});

test('SEC-SESSION-1C a close requested from a view whose identity changed in another tab leaves the new identity signed in', async ({ page }) => {
  const transport = await sessionTransport(page, { logout: async () => ({ status: 204 }) });
  await signIn(page);
  await page.getByRole('button', { name: /Abrir menú de usuario/ }).click();
  const otherCredential = 'synthetic-1c-other-tab';
  const installed = JSON.stringify({ version: 2, instanceId: '00000000-0000-4000-8000-0000000000b1', binding: otherCredential });
  // Same document: writing the key raises no storage event here, exactly like a tab that has not processed the change yet.
  await page.getByRole('menuitem', { name: 'Cerrar sesion', exact: true }).evaluate((item, value) => {
    localStorage.setItem("erp_pos_session:"+location.hostname, value);
    (item as HTMLElement).click();
  }, installed);
  await expect.poll(() => transport.profileReads.at(-1)).toBe(otherCredential);
  await expect(page.locator('app-dashboard')).toBeVisible();
  expect(page.url()).toMatch(/\/dashboard$/);
  expect(await page.evaluate(() => localStorage.getItem("erp_pos_session:"+location.hostname))).toBe(installed);
  await expect(page.locator('[data-session-closing]')).toHaveCount(0);
  expect(transport.logouts).toEqual([]);
  expect(transport.writes).toEqual([]);
});
