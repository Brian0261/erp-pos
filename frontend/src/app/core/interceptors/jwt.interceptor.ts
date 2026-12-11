import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { EMPTY, catchError, filter, throwError } from 'rxjs';

import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { BOUND_AUTH_CREDENTIALS, BoundAuthSessionError, REVOCATION_CREDENTIAL } from '../auth/bound-auth-context';

export const jwtInterceptor: HttpInterceptorFn = (request, next) => {
  const reject = () => throwError(() => new BoundAuthSessionError());
  const bound = request.context.has(BOUND_AUTH_CREDENTIALS);
  const api = new URL(environment.apiUrl, location.origin);
  const url = new URL(request.url, document.baseURI);
  const withinApi = url.origin === api.origin && (
    url.pathname.startsWith(api.pathname + '/') || url.pathname === '/api/v2/sales'
  );
  const publicRequest = withinApi && (
    url.pathname === api.pathname + '/auth/login' || url.pathname === api.pathname + '/health'
  );
  // Revocation of a credential the user chose to close. Exact and closed: POST, same origin, `${api}/auth/logout`
  // without query, fragment, parameters or userinfo, and only with the dedicated context. It is dispatched with
  // the captured credential and never reaches the failure handling below, so a 401 cannot trigger another logout.
  const revocation = request.context.get(REVOCATION_CREDENTIAL);
  const logoutPath = withinApi && url.pathname === api.pathname + '/auth/logout';
  if (revocation || logoutPath) {
    const exact = request.method === 'POST' && logoutPath && !bound && !!revocation
      && typeof revocation.token === 'string' && revocation.token.length > 0 && !/\s/.test(revocation.token)
      && !request.url.includes('?') && !request.url.includes('#') && request.params.keys().length === 0
      && url.search === '' && url.hash === '' && url.username === '' && url.password === '';
    return exact ? next(request.clone({ setHeaders: { Authorization: `Bearer ${revocation.token}` } })) : reject();
  }

  if (!withinApi || publicRequest) {
    if (bound) return reject();
    return next(request.clone({ headers: request.headers.delete('Authorization') }));
  }

  const auth = inject(AuthService);
  const verification = request.method === 'GET' && url.pathname === api.pathname + '/auth/me';
  let credential: ReturnType<AuthService['requestCredential']>;
  try {
    credential = auth.requestCredential(verification);
  } catch {
    return reject();
  }
  if (bound && (!credential || request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId !== credential.owner)) return reject();
  if (!credential) return reject();

  const current = () => auth.getSessionId() === credential.owner;
  const mutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
  return next(request.clone({ setHeaders: { Authorization: `Bearer ${credential.token}` } })).pipe(
    filter(current),
    catchError(error => {
      if (!current()) return EMPTY;
      if (error instanceof HttpErrorResponse) auth.handleRequestFailure(credential.owner, error.status, verification, mutation);
      return throwError(() => error);
    }),
  );
};
