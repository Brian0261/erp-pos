import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpErrorResponse, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Subscription, firstValueFrom } from 'rxjs';

import { jwtInterceptor } from '../interceptors/jwt.interceptor';
import { AuthService } from './auth.service';
import { BoundAuthSessionError, REVOCATION_CREDENTIAL } from './bound-auth-context';

/**
 * SEC-SESSION-1C — ASVS 7.2.4. A sign-in over a credential stored in this browser installs the new one and asks the
 * server to end the replaced session, with the replaced credential's own bearer. Synthetic credentials only.
 *
 * Distinct from the explicit sign-out (`auth.signout.spec.ts`): here the user is not closing anything, so the new
 * session is never touched, nothing is announced when the server confirms, and an unconfirmed answer is a notice about
 * the previous session. The server keeps every other session of the account (no single-session policy).
 */
describe('AuthService credential replacement (ASVS 7.2.4)', () => {
  const key = 'erp_pos_token';
  const A = 'synthetic-replaced-a';
  const B = 'synthetic-second-b';
  const C = 'synthetic-third-c';
  const form = { usernameOrEmail: 'synthetic', password: 'synthetic-password' };
  const notice = 'Iniciaste sesión correctamente, pero no se pudo confirmar el cierre de la sesión anterior. Si utilizas un equipo compartido, avisa al administrador.';
  const record = (token: string) => JSON.stringify({ version: 1, instanceId: crypto.randomUUID(), accessToken: token });
  const isLogin = (r: { url: string }) => r.url.endsWith('/auth/login');
  const isLogout = (r: { url: string }) => r.url.endsWith('/auth/logout');
  const noContent = { status: 204, statusText: 'No Content' };
  let auth: AuthService;
  let http: HttpTestingController;
  let saved: string | null;

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, record(A));
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([jwtInterceptor])), provideHttpClientTesting()] });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    auth.getSessionId(); // the shell reconciles the stored session on every render
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await navigator.locks.request(key, () => {});
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }
  });

  /** Starts a sign-in; `finished` is 'installed', 'empty' (cancelled or ownership lost) or the error. */
  function start() {
    let subscription!: Subscription;
    const finished = new Promise<unknown>(resolve => {
      let installed = false;
      subscription = auth.login(form).subscribe({
        next: () => { installed = true; },
        error: error => resolve(error),
        complete: () => resolve(installed ? 'installed' : 'empty'),
      });
    });
    return { subscription, finished };
  }

  async function signIn(token: string) {
    const attempt = start();
    http.expectOne(isLogin).flush({ accessToken: token });
    expect(await attempt.finished).toBe('installed');
  }

  async function holdLock() {
    let release!: () => void;
    let granted!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { granted = resolve; });
    const finished = navigator.locks.request(key, () => { granted(); return hold; });
    await ready;
    return { release, finished };
  }

  function revocations(): TestRequest[] {
    return http.match(isLogout);
  }

  function expectExact(found: TestRequest, credential: string) {
    expect(found.request.method).toBe('POST');
    expect(found.request.url).toBe('/api/v1/auth/logout');
    expect(found.request.body).toBeNull();
    expect(found.request.headers.get('Authorization')).toBe(`Bearer ${credential}`);
    expect(found.request.context.get(REVOCATION_CREDENTIAL)?.token).toBe(credential);
    return found;
  }

  function revocation(credential: string) {
    return expectExact(http.expectOne(isLogout), credential);
  }

  async function verify(token: string, id: string) {
    const read = firstValueFrom(auth.verifySession());
    const found = http.expectOne(r => r.url.endsWith('/auth/me'));
    expect(found.request.headers.get('Authorization')).toBe(`Bearer ${token}`);
    found.flush({ id, username: id, email: `${id}@example.invalid`, roles: ['CAJERO'] });
    return read;
  }

  const stored = () => localStorage.getItem(key)!;

  describe('the replaced credential is revoked exactly, with its own bearer', () => {
    it('v1 record: the new session is installed first and kept, the replaced credential is the only one revoked', async () => {
      await signIn(B);
      expect(auth.getToken()).toBe(B);
      expect(JSON.parse(stored()).accessToken).toBe(B);
      expect(auth.session().instanceId).not.toBeNull();
      const generation = auth.session().generation;
      revocation(A).flush(null, noContent);
      expect(auth.replacementMessage()).toBeNull();
      expect(auth.logoutMessage()).toBeNull();
      expect(auth.getToken()).toBe(B);
      expect(auth.session().generation).toBe(generation);
      expect(revocations()).toHaveLength(0);
    });

    it('legacy raw-token storage is revoked as well', async () => {
      localStorage.setItem(key, A);
      auth.getSessionId();
      await signIn(B);
      revocation(A).flush(null, noContent);
      expect(auth.getToken()).toBe(B);
    });

    const identities: Array<[string, string]> = [['the same user re-authenticating', 'synthetic-user-1'], ['a different user', 'synthetic-user-2']];
    for (const [label, actor] of identities) {
      it(`${label}: the previous session is revoked and the new identity is the one that gets verified`, async () => {
        expect((await verify(A, 'synthetic-user-1'))?.id).toBe('synthetic-user-1');
        await signIn(B);
        revocation(A).flush(null, noContent);
        expect((await verify(B, actor))?.id).toBe(actor);
        expect(auth.getVerifiedActorId()).toBe(actor);
        expect(revocations()).toHaveLength(0);
      });
    }

    it('nothing stored: there is nothing to revoke', async () => {
      localStorage.removeItem(key);
      auth.getSessionId();
      await signIn(B);
      expect(revocations()).toHaveLength(0);
      expect(auth.getToken()).toBe(B);
    });

    it('an unreadable stored value has no credential to revoke and the sign-in still recovers', async () => {
      localStorage.setItem(key, '{not json');
      auth.getSessionId();
      await signIn(B);
      expect(revocations()).toHaveLength(0);
      expect(auth.getToken()).toBe(B);
    });
  });

  describe('a replacement that did not happen revokes nothing', () => {
    it('a rejected sign-in keeps the stored session and revokes nothing', async () => {
      const before = stored();
      const attempt = start();
      http.expectOne(isLogin).flush({ message: 'Synthetic' }, { status: 401, statusText: 'Unauthorized' });
      expect(await attempt.finished).toBeInstanceOf(HttpErrorResponse);
      expect(revocations()).toHaveLength(0);
      expect(stored()).toBe(before);
      expect(auth.getToken()).toBe(A);
    });

    it('a lost sign-in response revokes nothing: an issued session whose credential never arrived is not a replaced one', async () => {
      const before = stored();
      const attempt = start();
      http.expectOne(isLogin).error(new ProgressEvent('error'));
      expect(await attempt.finished).toBeInstanceOf(HttpErrorResponse);
      expect(revocations()).toHaveLength(0);
      expect(stored()).toBe(before);
      expect(auth.getToken()).toBe(A);
    });

    it('a sign-in cancelled before its credential was installed revokes nothing', async () => {
      const lock = await holdLock();
      const attempt = start();
      http.expectOne(isLogin).flush({ accessToken: B });
      attempt.subscription.unsubscribe(); // the component is gone while the commit waits for the lock
      const before = stored();
      lock.release();
      await lock.finished;
      await navigator.locks.request(key, () => {});
      expect(revocations()).toHaveLength(0);
      expect(stored()).toBe(before);
      expect(auth.getToken()).toBe(A);
    });

    it('another tab changing the credential while the lock is awaited: nothing is installed, nothing is revoked', async () => {
      const lock = await holdLock();
      const attempt = start();
      http.expectOne(isLogin).flush({ accessToken: B });
      const other = record(C); // another tab signed in; this tab has not processed it yet
      localStorage.setItem(key, other);
      lock.release();
      expect(await attempt.finished).toBe('empty');
      expect(revocations()).toHaveLength(0);
      expect(stored()).toBe(other);
    });

    it('a storage write failure revokes nothing: the stored credential was not replaced', async () => {
      const attempt = start();
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Synthetic quota', 'QuotaExceededError'); });
      http.expectOne(isLogin).flush({ accessToken: B });
      expect(await attempt.finished).toBeInstanceOf(BoundAuthSessionError);
      vi.restoreAllMocks();
      expect(revocations()).toHaveLength(0);
      expect(JSON.parse(stored()).accessToken).toBe(A);
    });

    it('the same credential coming back is no replacement: it is installed as a new instance and never revoked', async () => {
      const previous = auth.session().instanceId;
      const attempt = start();
      http.expectOne(isLogin).flush({ accessToken: A });
      expect(await attempt.finished).toBe('installed');
      expect(revocations()).toHaveLength(0); // revoking it would end the session that was just installed
      expect(auth.getToken()).toBe(A);
      expect(auth.session().instanceId).not.toBe(previous);
      expect(JSON.parse(stored()).accessToken).toBe(A);
      expect(auth.replacementMessage()).toBeNull();
      expect(auth.session().phase).not.toBe('blocked');
    });

    it('two concurrent sign-ins: only the winner is installed and the replaced credential is revoked once', async () => {
      const lock = await holdLock();
      const first = start();
      http.expectOne(isLogin).flush({ accessToken: 'synthetic-loser' });
      const second = start(); // supersedes the first attempt, whose commit is already queued behind the lock
      http.expectOne(isLogin).flush({ accessToken: B });
      lock.release();
      expect(await second.finished).toBe('installed');
      expect(await first.finished).toBe('empty');
      revocation(A).flush(null, noContent);
      expect(JSON.parse(stored()).accessToken).toBe(B);
      expect(revocations()).toHaveLength(0);
    });
  });

  describe('consecutive replacements and late answers', () => {
    it('A → B → C: each replaced credential is revoked with its own bearer and late answers never touch a later session', async () => {
      await signIn(B);
      await signIn(C);
      const pending = revocations();
      expect(pending).toHaveLength(2);
      const ofA = expectExact(pending.find(r => r.request.headers.get('Authorization') === `Bearer ${A}`)!, A);
      const ofB = expectExact(pending.find(r => r.request.headers.get('Authorization') === `Bearer ${B}`)!, B);
      ofA.flush(null, { status: 503, statusText: 'Unavailable' }); // late answer of a superseded generation
      expect(auth.replacementMessage()).toBeNull();
      ofB.flush(null, { status: 503, statusText: 'Unavailable' });
      expect(auth.replacementMessage()).toBe(notice);
      expect(auth.getToken()).toBe(C);
      expect(JSON.parse(stored()).accessToken).toBe(C);
      expect(revocations()).toHaveLength(0);
    });

    it('A → B → C: a late unconfirmed answer of an older generation never removes the notice of the current session', async () => {
      await signIn(B);
      await signIn(C);
      const pending = revocations();
      const ofA = expectExact(pending.find(r => r.request.headers.get('Authorization') === `Bearer ${A}`)!, A);
      const ofB = expectExact(pending.find(r => r.request.headers.get('Authorization') === `Bearer ${B}`)!, B);
      ofB.flush(null, { status: 503, statusText: 'Unavailable' });
      expect(auth.replacementMessage()).toBe(notice);
      ofA.flush(null, { status: 503, statusText: 'Unavailable' });
      expect(auth.replacementMessage()).toBe(notice);
      expect(auth.getToken()).toBe(C);
    });

    const answers: Array<{ label: string; reply: (request: TestRequest) => void; notice: boolean }> = [
      { label: '204 confirmed', reply: r => r.flush(null, noContent), notice: false },
      { label: '401 the credential is already inadmissible', reply: r => r.flush(null, { status: 401, statusText: 'Unauthorized' }), notice: false },
      { label: '403', reply: r => r.flush(null, { status: 403, statusText: 'Forbidden' }), notice: true },
      { label: '429', reply: r => r.flush(null, { status: 429, statusText: 'Too Many Requests' }), notice: true },
      { label: '500', reply: r => r.flush(null, { status: 500, statusText: 'Server Error' }), notice: true },
      { label: '503', reply: r => r.flush(null, { status: 503, statusText: 'Unavailable' }), notice: true },
      { label: 'a lost response', reply: r => r.error(new ProgressEvent('error')), notice: true },
    ];
    for (const answer of answers) {
      it(`late ${answer.label}: the new session is kept, nothing is retried or retired and the notice ${answer.notice ? 'appears' : 'stays hidden'}`, async () => {
        await signIn(B);
        const { generation, instanceId } = auth.session();
        const failure = vi.spyOn(auth, 'handleRequestFailure');
        const pending = revocation(A);
        answer.reply(pending);
        expect(auth.replacementMessage()).toBe(answer.notice ? notice : null);
        expect(auth.logoutMessage()).toBeNull();
        expect(failure).not.toHaveBeenCalled();
        expect(auth.session()).toMatchObject({ generation, instanceId });
        expect(auth.getToken()).toBe(B);
        expect(JSON.parse(stored()).accessToken).toBe(B);
        expect(revocations()).toHaveLength(0); // no retry, and no recursion through the 401 handling
      });
    }

    it('a timeout is an unconfirmed revocation: the request is cancelled once and the new session is kept', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
      await signIn(B);
      const pending = revocation(A);
      vi.advanceTimersByTime(9_999);
      expect(pending.cancelled).toBe(false);
      expect(auth.replacementMessage()).toBeNull();
      vi.advanceTimersByTime(1);
      expect(pending.cancelled).toBe(true);
      expect(auth.replacementMessage()).toBe(notice);
      expect(auth.getToken()).toBe(B);
      expect(revocations()).toHaveLength(0);
    });

    it('the revocation does not depend on the sign-in subscription: it survives the component being destroyed', async () => {
      let subscription!: Subscription;
      const installed = new Promise<void>(resolve => { subscription = auth.login(form).subscribe({ next: () => resolve() }); });
      http.expectOne(isLogin).flush({ accessToken: B });
      await installed;
      subscription.unsubscribe();
      const pending = revocation(A);
      expect(pending.cancelled).toBe(false);
      pending.flush(null, { status: 503, statusText: 'Unavailable' });
      expect(auth.replacementMessage()).toBe(notice);
    });
  });

  describe('the notice belongs to the session the sign-in installed', () => {
    it('survives verification of that session, and ends with sign-out and with any later identity', async () => {
      await signIn(B);
      revocation(A).flush(null, { status: 503, statusText: 'Unavailable' });
      expect(auth.replacementMessage()).toBe(notice);
      await verify(B, 'synthetic-user-1');
      expect(auth.replacementMessage()).toBe(notice);
      auth.logout();
      expect(auth.replacementMessage()).toBeNull();
      await navigator.locks.request(key, () => {});
      await signIn(C); // nothing stored now: no predecessor, no revocation and no inherited notice
      expect(auth.replacementMessage()).toBeNull();
      expect(revocations()).toHaveLength(0);
    });

    it('an explicit sign-out right after a replacement revokes the current credential and keeps both results apart', async () => {
      await signIn(B);
      const pendingA = revocation(A);
      auth.getSessionId();
      const { instanceId, generation } = auth.session();
      expect(auth.signOut({ instanceId, generation })).toBe('closed');
      const pendingB = revocation(B);
      expect(auth.logoutMessage()).toBe('Cerrando la sesión en el servidor…');
      pendingA.flush(null, { status: 503, statusText: 'Unavailable' });
      expect(auth.replacementMessage()).toBeNull();
      expect(auth.logoutMessage()).toBe('Cerrando la sesión en el servidor…');
      pendingB.flush(null, noContent);
      expect(auth.logoutMessage()).toBe('Sesión cerrada.');
      expect(auth.getToken()).toBeNull();
      await navigator.locks.request(key, () => {});
    });
  });
});
