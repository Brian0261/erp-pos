import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, provideZoneChangeDetection } from '@angular/core';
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
      provideRouter(probeRoutes), provideZoneChangeDetection(),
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

  function prepare(page: LoginComponent, username = 'synthetic-user') {
    page.form.setValue({usernameOrEmail: username, password: 'synthetic-input'});
    harness.detectChanges();
  }

  function postLogin() {
    return http.expectOne(r => r.method === 'POST' && r.url.endsWith('/auth/login'));
  }

  function submit(page: LoginComponent, username?: string) {
    prepare(page, username);
    (harness.routeNativeElement!.querySelector('button[type=submit]') as HTMLButtonElement).click();
    harness.detectChanges();
    return postLogin();
  }

  async function appDestination() {
    await harness.navigateByUrl('/dashboard');
    harness.detectChanges();
    http.expectOne(me).flush(profile(keep));
    harness.detectChanges();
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
      harness.detectChanges();
    } finally {
      if (notify) window.removeEventListener('storage', notify);
      frame.remove();
    }
  }

  it('legitimate login persists, settles and routes through the real shell', async () => {
    const page = await loginPage();
    const request = submit(page);
    expect(page.loading).toBe(true);
    const done = ended('/dashboard');
    request.flush(credential(a));
    await done;
    harness.detectChanges();
    http.expectOne(me).flush(profile(a));
    expect(auth.getToken()).toBe(a);
    expect(page.loading).toBe(false);
    expect(request.cancelled).toBe(true);
  });

  it('genuine 401 remains visible and a later valid attempt succeeds', async () => {
    const page = await loginPage();
    const failed = submit(page);
    failed.flush(null, {status:401,statusText:'Synthetic denial'});
    harness.detectChanges();
    expect(page.errorMessage).toMatch(/Credenciales/);
    expect(page.loading).toBe(false);
    expect(auth.getToken()).toBeNull();
    const valid = submit(page);
    const done = ended('/dashboard');
    valid.flush(credential(b));
    await done;
    harness.detectChanges();
    http.expectOne(me).flush(profile(b));
    expect(auth.getToken()).toBe(b);
  });

  it('leaving Login destroys the owner before the response', async () => {
    localStorage.setItem(key, keep);
    const page = await loginPage();
    const request = submit(page);
    await appDestination();
    expect(harness.routeNativeElement!.querySelector('app-login')).toBeNull();
    expect(request.cancelled).toBe(true);
    expect(auth.getToken()).toBe(keep);
    expect(router.url).toBe('/dashboard');
  });

  it('cancels on local logout and permits a new login in the same view', async () => {
    const page = await loginPage();
    const request = submit(page);
    auth.logout();
    expect(request.cancelled).toBe(true);
    expect(auth.getToken()).toBeNull();
    expect(router.url).toBe('/login');
    expect(page.loading).toBe(false);

    const fresh = submit(page);
    const done = ended('/dashboard');
    fresh.flush(credential(b));
    await done;
    harness.detectChanges();
    http.expectOne(me).flush(profile(b));
    expect(auth.getToken()).toBe(b);
  });

  it('native cross-document logout invalidates a pending login', async () => {
    localStorage.setItem(key, keep);
    const page = await loginPage();
    const request = submit(page);
    await replaceFromDocument(null);
    expect(request.cancelled).toBe(true);
    expect(auth.getToken()).toBeNull();
    expect(router.url).toBe('/login');
  });

  it('cancels a pending Login when another document establishes session B', async () => {
    const page = await loginPage();
    const request = submit(page);
    await replaceFromDocument(b);
    expect(request.cancelled).toBe(true);
    expect(auth.getToken()).toBe(b);
    expect(router.url).toBe('/login');
    expect(page.errorMessage).toBe('');
    expect(page.loading).toBe(false);
  });

  it('retains B after a new mount cancels its predecessor', async () => {
    localStorage.setItem(key, keep);
    const original = submit(await loginPage(), 'synthetic-a');
    await appDestination();
    const replacement = submit(await loginPage(), 'synthetic-b');
    const done = ended('/dashboard');
    replacement.flush(credential(b));
    await done;
    harness.detectChanges();
    http.expectOne(me).flush(profile(b));
    expect(original.cancelled).toBe(true);
    expect(auth.getToken()).toBe(b);
  });

  it('the actual disabled form suppresses a second trusted Enter', async () => {
    const page = await loginPage();
    prepare(page);
    const input = harness.routeNativeElement!.querySelector('input[formcontrolname=password]') as HTMLInputElement;
    const trusted: boolean[] = [];
    input.addEventListener('keydown', e => { if (e.key === 'Enter') trusted.push(e.isTrusted); });
    input.focus();
    await userEvent.keyboard('{Enter}');
    const req = postLogin();
    harness.detectChanges();
    expect((harness.routeNativeElement!.querySelector('button[type=submit]') as HTMLButtonElement).disabled).toBe(true);
    await userEvent.keyboard('{Enter}');
    http.expectNone(r => r.url.endsWith('/auth/login'));
    expect(trusted).toEqual([true,true]);
    req.flush(null,{status:401,statusText:'Synthetic error'});
  });
});
