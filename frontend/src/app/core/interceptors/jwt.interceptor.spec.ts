import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { HttpClient, HttpContext, HttpErrorResponse, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../auth/auth.service';
import { createAuthDouble } from '../auth/testing/auth-double';
import { BOUND_AUTH_CREDENTIALS, BoundAuthSessionError, REVOCATION_CREDENTIAL, createBoundAuthContext, createRevocationContext } from '../auth/bound-auth-context';
import { jwtInterceptor } from './jwt.interceptor';

const CSRF = 'synthetic-csrf-token-0001';

describe('Cookie-session request-bound credentials', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  let readToken: Mock<AuthService['getBinding']>;
  const original = 'synthetic-original-credential';
  const replacement = 'synthetic-replacement-credential';

  beforeEach(() => {
    readToken = vi.fn<AuthService['getBinding']>().mockReturnValue(original);
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
      { provide: AuthService, useValue: createAuthDouble({ getSessionId: readToken, requestCredential: () => {
        const token = readToken();
        return token ? { owner: token, binding: token, csrf: 'synthetic-csrf-token-0001' } : null;
      } }) },
    ] });
    client = TestBed.inject(HttpClient); http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('preserves normal authentication when no context is supplied', () => {
    client.get('/api/v1/ordinary').subscribe();
    const request = http.expectOne('/api/v1/ordinary');
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(original);
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
  });
  it('preserves the ordinary unauthenticated path without an opt-in context', () => {
    readToken.mockReturnValue(null); client.get('/api/v1/health').subscribe();
    const request = http.expectOne('/api/v1/health');
    expect(request.request.headers.has('Authorization')).toBe(false); request.flush({});
  });
  it('uses only the pinned credential and never an independently supplied header', () => {
    const context = createBoundAuthContext(original);
    client.post('/api/v1/sensitive', {}, { context, headers: { Authorization: replacement } }).subscribe();
    const request = http.expectOne('/api/v1/sensitive');
    expect(request.request.context).toBe(context);
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(original);
    expect(request.request.headers.has('Authorization')).toBe(false);
    expect(Object.isFrozen(context.get(BOUND_AUTH_CREDENTIALS))).toBe(true); request.flush({});
  });
  for (const current of [replacement, null]) {
    it('blocks a substituted or removed session without a fallback or network dispatch: ' + (current === null ? 'removed' : 'substituted'), () => {
      const context = createBoundAuthContext(original); readToken.mockReturnValue(current);
      let failure: unknown;
      client.post('/api/v1/sensitive', {}, { context }).subscribe({ error: error => failure = error });
      http.expectNone('/api/v1/sensitive'); expect(failure instanceof BoundAuthSessionError).toBe(true);
      expect(String(failure)).not.toContain(original); expect(String(failure)).not.toContain(replacement);
      expect(JSON.stringify(failure)).not.toContain(original);
    });
  }
  for (const credentials of [null, { sessionId: '' }, { sessionId: 'invalid\r\ncredential' }]) {
    it('rejects an invalid opt-in context instead of using the current session', () => {
      const context = new HttpContext().set(BOUND_AUTH_CREDENTIALS, credentials);
      let failure: unknown;
      client.get('/api/v1/sensitive', { context }).subscribe({ error: error => failure = error });
      http.expectNone('/api/v1/sensitive'); expect(failure instanceof BoundAuthSessionError).toBe(true);
    });
  }
  it('fails closed when current credentials cannot be read', () => {
    readToken.mockImplementation(() => { throw new Error('Synthetic inaccessible storage'); });
    let failure: unknown;
    client.get('/api/v1/sensitive', { context: createBoundAuthContext(original) }).subscribe({ error: error => failure = error });
    http.expectNone('/api/v1/sensitive'); expect(failure instanceof BoundAuthSessionError).toBe(true);
    expect(String(failure)).not.toContain('Synthetic inaccessible storage');
  });
  it('cannot switch the outgoing actor if storage changes at the final credential read', () => {
    readToken.mockImplementation(() => { readToken.mockReturnValue(replacement); return original; });
    client.post('/api/v1/sensitive', {}, { context: createBoundAuthContext(original) }).subscribe();
    const request = http.expectOne('/api/v1/sensitive');
    expect(readToken()).toBe(replacement);
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(original);
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
  });
  it('does not mutate an already dispatched request after a session change', () => {
    client.post('/api/v1/sensitive', {}, { context: createBoundAuthContext(original) }).subscribe();
    const request = http.expectOne('/api/v1/sensitive'); readToken.mockReturnValue(replacement);
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(original);
    expect(request.request.headers.has('Authorization')).toBe(false); request.flush({});
  });
});

describe('JWT revocation request (SEC-SESSION-1C)', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  let handleFailure: Mock<AuthService['handleRequestFailure']>;
  const closed = 'synthetic-closed-credential';
  const current = 'synthetic-current-credential';

  beforeEach(() => {
    handleFailure = vi.fn<AuthService['handleRequestFailure']>();
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
      { provide: AuthService, useValue: createAuthDouble({
        getSessionId: () => current, requestCredential: () => ({ owner: current, binding: current, csrf: 'synthetic-csrf-token-0001' }), handleRequestFailure: handleFailure,
      }) },
    ] });
    client = TestBed.inject(HttpClient); http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  const rejected = (run: () => void, probe: string | RegExp) => {
    run();
    http.expectNone(request => typeof probe === 'string' ? request.url === probe : probe.test(request.urlWithParams));
  };

  it('dispatches only the exact POST with the closed credential, not the current one', () => {
    let failure: unknown;
    client.post('/api/v1/auth/logout', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: error => failure = error });
    const request = http.expectOne('/api/v1/auth/logout');
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(closed);
    expect(request.request.headers.has('Authorization')).toBe(false);
    expect(request.request.headers.get('X-Inktoy-Session')).not.toContain(current);
    expect(request.request.headers.get('X-XSRF-TOKEN')).toBe(CSRF);
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(failure).toBeUndefined();
    expect(Object.isFrozen(request.request.context.get(REVOCATION_CREDENTIAL))).toBe(true);
  });

  it('overrides an independently supplied Authorization header', () => {
    client.post('/api/v1/auth/logout', null, { context: createRevocationContext(closed, CSRF), headers: { Authorization: 'Bearer synthetic-attacker' } }).subscribe();
    const request = http.expectOne('/api/v1/auth/logout');
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(closed);
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('a 401 on the revocation never reaches the failure handling, so it cannot trigger another logout', () => {
    let failure: unknown;
    client.post('/api/v1/auth/logout', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: error => failure = error });
    http.expectOne('/api/v1/auth/logout').flush(null, { status: 401, statusText: 'Synthetic' });
    expect(failure instanceof HttpErrorResponse).toBe(true);
    expect(handleFailure).not.toHaveBeenCalled();
  });

  const refused: ReadonlyArray<readonly [string, () => void, string | RegExp]> = [
    ['GET with the context', () => client.get('/api/v1/auth/logout', { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
    ['PUT with the context', () => client.put('/api/v1/auth/logout', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
    ['DELETE with the context', () => client.delete('/api/v1/auth/logout', { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
    ['a query string', () => client.post('/api/v1/auth/logout?sid=1', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout?sid=1'],
    ['an empty query marker', () => client.post('/api/v1/auth/logout?', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout?'],
    ['params', () => client.post('/api/v1/auth/logout', null, { context: createRevocationContext(closed, CSRF), params: { a: '1' } }).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
    ['a fragment', () => client.post('/api/v1/auth/logout#x', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout#x'],
    ['a trailing slash', () => client.post('/api/v1/auth/logout/', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout/'],
    ['an encoded path', () => client.post('/api/v1/auth/%6cogout', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/%6cogout'],
    ['another origin', () => client.post('https://other.example.invalid/api/v1/auth/logout', null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), 'https://other.example.invalid/api/v1/auth/logout'],
    ['credentials in the URL', () => client.post(`${location.protocol}//user:pass@${location.host}/api/v1/auth/logout`, null, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), /auth\/logout/],
    ['another path', () => client.post('/api/v1/sales', {}, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/sales'],
    ['a protected path', () => client.post('/api/v1/auth/login', {}, { context: createRevocationContext(closed, CSRF) }).subscribe({ error: () => undefined }), '/api/v1/auth/login'],
    ['the logout path without the context', () => client.post('/api/v1/auth/logout', null).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
    ['the logout path with only a bound context', () => client.post('/api/v1/auth/logout', null, { context: createBoundAuthContext(current) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
    ['both contexts', () => client.post('/api/v1/auth/logout', null, { context: createRevocationContext(closed, CSRF).set(BOUND_AUTH_CREDENTIALS, { sessionId: current }) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
    ['an empty token', () => client.post('/api/v1/auth/logout', null, { context: new HttpContext().set(REVOCATION_CREDENTIAL, { binding: '', csrf: CSRF }) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
    ['a token with whitespace', () => client.post('/api/v1/auth/logout', null, { context: new HttpContext().set(REVOCATION_CREDENTIAL, { binding: 'synthetic credential', csrf: CSRF }) }).subscribe({ error: () => undefined }), '/api/v1/auth/logout'],
  ];
  for (const [label, send, probe] of refused) {
    it('refuses without network dispatch: ' + label, () => {
      rejected(send, probe);
    });
  }

  it('refuses the context outside the API and does not leak the credential in the error', () => {
    let failure: unknown;
    client.get('/assets/outside.json', { context: createRevocationContext(closed, CSRF) }).subscribe({ error: error => failure = error });
    http.expectNone('/assets/outside.json');
    expect(failure instanceof BoundAuthSessionError).toBe(true);
    expect(String(failure)).not.toContain(closed);
  });

  it('does not alter ordinary authenticated requests', () => {
    client.get('/api/v1/ordinary').subscribe();
    const request = http.expectOne('/api/v1/ordinary');
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(current);
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({});
  });

  it('rejects building a revocation context from an unusable credential', () => {
    for (const token of ['', 'with whitespace', 'line\nbreak']) {
      expect(() => createRevocationContext(token, CSRF)).toThrow(BoundAuthSessionError);
    }
    for (const csrf of ['', 'with whitespace', 'line\nbreak']) {
      expect(() => createRevocationContext('synthetic-closed-credential', csrf)).toThrow(BoundAuthSessionError);
    }
  });
});
