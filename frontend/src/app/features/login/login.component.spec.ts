import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { userEvent } from 'vitest/browser';
import { filter, firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { routes } from '../../app.routes';
import { AuthService } from '../../core/auth/auth.service';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { LoginComponent } from './login.component';

const key = 'erp_pos_token';
const a = 'synthetic-owner-a';
const b = 'synthetic-owner-b';
const keep = 'synthetic-existing-session';
const profile = (actor: string, role = 'ADMIN') => ({
  id: actor, username: actor, email: actor + '@example.invalid', roles: [role],
});
const credential = (token: string) => ({ accessToken: token, tokenType: 'Bearer', user: profile(token) });

@Component({ template: '<p>Destino estable</p>' })
class DashboardDestination {}

const shell = routes.find(r => r.path === '' && r.children)!;
const login = routes.find(r => r.path === 'login')!;
const probeRoutes = [
  login,
  { ...shell, children: [{ path: 'dashboard', component: DashboardDestination }] },
];

describe('LoginComponent session ownership', () => {
  let saved: string | null, auth: AuthService, http: HttpTestingController;
  let router: Router, harness: RouterTestingHarness;
  const me = (r: {url: string}) => r.url.endsWith('/auth/me');

  beforeEach(async () => {
    saved = localStorage.getItem(key);
    localStorage.removeItem(key);
    TestBed.configureTestingModule({providers: [
      provideRouter(probeRoutes), provideZonelessChangeDetection(),
      provideHttpClient(withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
    ]});
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    try { http.verify(); } finally {
      TestBed.resetTestingModule();
      if (saved === null) localStorage.removeItem(key); else localStorage.setItem(key, saved);
    }
  });

  function ended(url: string) {
    return firstValueFrom(router.events.pipe(
      filter(event => event instanceof NavigationEnd && event.urlAfterRedirects === url),
    ));
  }

  function loginPage() {
    return harness.navigateByUrl('/login', LoginComponent);
  }

  async function prepare(username = 'synthetic-user') {
    const root = harness.routeNativeElement!;
    for (const [control, value] of [['usernameOrEmail', username], ['password', 'synthetic-input']]) {
      const input = root.querySelector<HTMLInputElement>('input[formcontrolname="' + control + '"]')!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await harness.fixture.whenStable();
  }

  function postLogin() {
    return http.expectOne(r => r.method === 'POST' && r.url.endsWith('/auth/login'));
  }

  async function submit(username?: string) {
    await prepare(username);
    (harness.routeNativeElement!.querySelector('button[type=submit]') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    return postLogin();
  }

  async function appDestination() {
    await harness.navigateByUrl('/dashboard');
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(keep));
    await harness.fixture.whenStable();
  }

  async function replaceFromDocument(value: string | null) {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    let notify: ((event: StorageEvent) => void) | undefined;
    try {
      const delivered = new Promise<StorageEvent>(resolve => {
        notify = event => {
          if (event.key === key) resolve(event);
        };
        window.addEventListener('storage', notify);
      });
      const storage = frame.contentWindow!.localStorage;
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      expect((await delivered).isTrusted).toBe(true);
      await harness.fixture.whenStable();
    } finally {
      if (notify) window.removeEventListener('storage', notify);
      frame.remove();
    }
  }

  it('legitimate login persists, settles and routes through the real shell', async () => {
    const page = await loginPage();
    const request = await submit();
    expect(page.loading).toBe(true);
    const done = ended('/dashboard');
    request.flush(credential(a));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(a));
    expect(auth.getToken()).toBe(a);
    expect(page.loading).toBe(false);
    expect(request.cancelled).toBe(true);
  });

  it('genuine 401 remains visible and a later valid attempt succeeds', async () => {
    const page = await loginPage();
    const failed = await submit();
    failed.flush(null, {status:401,statusText:'Synthetic denial'});
    await harness.fixture.whenStable();
    expect(page.errorMessage).toMatch(/Credenciales/);
    expect(harness.routeNativeElement?.querySelector('.error')?.textContent).toMatch(/Credenciales/);
    expect(harness.routeNativeElement?.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(false);
    expect(page.loading).toBe(false);
    expect(auth.getToken()).toBeNull();
    const valid = await submit();
    const done = ended('/dashboard');
    valid.flush(credential(b));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(b));
    expect(auth.getToken()).toBe(b);
  });

  it('leaving Login destroys the owner before the response', async () => {
    localStorage.setItem(key, keep);
    const page = await loginPage();
    const request = await submit();
    await appDestination();
    expect(harness.routeNativeElement!.querySelector('app-login')).toBeNull();
    expect(request.cancelled).toBe(true);
    expect(auth.getToken()).toBe(keep);
    expect(router.url).toBe('/dashboard');
  });

  it('cancels on local logout and permits a new login in the same view', async () => {
    const page = await loginPage();
    const request = await submit();
    auth.logout();
    expect(request.cancelled).toBe(true);
    expect(auth.getToken()).toBeNull();
    expect(router.url).toBe('/login');
    expect(page.loading).toBe(false);

    const fresh = await submit();
    const done = ended('/dashboard');
    fresh.flush(credential(b));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(b));
    expect(auth.getToken()).toBe(b);
  });

  it('native cross-document logout invalidates a pending login', async () => {
    localStorage.setItem(key, keep);
    const page = await loginPage();
    const request = await submit();
    await replaceFromDocument(null);
    expect(request.cancelled).toBe(true);
    expect(auth.getToken()).toBeNull();
    expect(router.url).toBe('/login');
  });

  it('cancels a pending Login when another document establishes session B', async () => {
    const page = await loginPage();
    const request = await submit();
    await replaceFromDocument(b);
    expect(request.cancelled).toBe(true);
    expect(auth.getToken()).toBe(b);
    expect(router.url).toBe('/login');
    expect(page.errorMessage).toBe('');
    expect(page.loading).toBe(false);
  });

  it('retains B after a new mount cancels its predecessor', async () => {
    localStorage.setItem(key, keep);
    await loginPage();
    const original = await submit('synthetic-a');
    await appDestination();
    await loginPage();
    const replacement = await submit('synthetic-b');
    const done = ended('/dashboard');
    replacement.flush(credential(b));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(b));
    expect(original.cancelled).toBe(true);
    expect(auth.getToken()).toBe(b);
  });

  it('the actual disabled form suppresses a second trusted Enter', async () => {
    const page = await loginPage();
    await prepare();
    const input = harness.routeNativeElement!.querySelector('input[formcontrolname=password]') as HTMLInputElement;
    const trusted: boolean[] = [];
    input.addEventListener('keydown', e => { if (e.key === 'Enter') trusted.push(e.isTrusted); });
    input.focus();
    await userEvent.keyboard('{Enter}');
    const req = postLogin();
    await harness.fixture.whenStable();
    expect((harness.routeNativeElement!.querySelector('button[type=submit]') as HTMLButtonElement).disabled).toBe(true);
    await userEvent.keyboard('{Enter}');
    http.expectNone(r => r.url.endsWith('/auth/login'));
    expect(trusted).toEqual([true,true]);
    req.flush(null,{status:401,statusText:'Synthetic error'});
  });
});
