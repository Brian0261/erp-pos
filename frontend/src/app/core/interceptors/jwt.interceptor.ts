import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { EMPTY, catchError, filter, switchMap, throwError } from 'rxjs';

import { environment } from '../../../environments/environment';
import { AuthService } from '../auth/auth.service';
import { BOUND_AUTH_CREDENTIALS, BoundAuthSessionError, FORMAL_AUTH_MUTATION, REVOCATION_CREDENTIAL, SESSION_PROBE, validRevocation } from '../auth/bound-auth-context';

const BINDING_HEADER = 'X-Inktoy-Session';
const CSRF_HEADER = 'X-XSRF-TOKEN';
const AUTH_CODE_HEADER = 'X-Inktoy-Auth-Code';

/**
 * Credenciales de sesion por cookie opaca (SEC-SESSION-1D). El navegador adjunta la cookie HttpOnly por si mismo (mismo
 * origen); este interceptor solo agrega la vinculacion y el token CSRF de la sesion propietaria de la peticion. Nunca existe
 * una cabecera Authorization: se elimina de todo lo que sale de la aplicacion. (El nombre del archivo se conserva por historia.)
 */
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
    || url.pathname === api.pathname + '/auth/credential/discard'
  );
  const clean = request.headers.delete('Authorization').delete(BINDING_HEADER).delete(CSRF_HEADER);
  // Revocation of the session the user chose to close. Exact and closed: POST, same origin, `${api}/auth/logout`
  // without query, fragment, parameters or userinfo, and only with the dedicated context. It carries the closed session's
  // binding and CSRF token and never reaches the failure handling below, so a 401 cannot trigger another logout.
  const revocation = request.context.get(REVOCATION_CREDENTIAL);
  const logoutPath = withinApi && url.pathname === api.pathname + '/auth/logout';
  const learnPath = withinApi && url.pathname === api.pathname + '/auth/session';
  const plainUrl = !request.url.includes('?') && !request.url.includes('#') && request.params.keys().length === 0
    && url.search === '' && url.hash === '' && url.username === '' && url.password === '';
  const formal = request.context.get(FORMAL_AUTH_MUTATION);
  if (formal && (!withinApi || !bound || !!revocation || request.context.get(SESSION_PROBE)
      || request.method !== 'POST' || !plainUrl
      || !['/auth/password/change', '/auth/sessions/revoke', '/auth/sessions/revoke-others']
        .some(path => url.pathname === api.pathname + path))) return reject();
  if (revocation && !validRevocation(revocation)) return reject();
  if (request.context.get(SESSION_PROBE)) {
    // Bootstrap sin sesion conocida: lectura exacta, sin vinculacion ni CSRF, jamas junto a otro contexto de credenciales.
    return request.method === 'GET' && learnPath && !bound && !revocation && plainUrl
      ? next(request.clone({ headers: clean }))
      : reject();
  }
  if (revocation && learnPath) {
    // Lectura exacta que aprende el token CSRF de la sesion que se cierra (solo si aun no se conocia).
    return request.method === 'GET' && !bound && revocation.csrf === null && plainUrl
      ? next(request.clone({ headers: clean.set(BINDING_HEADER, revocation.binding) }))
      : reject();
  }
  if (revocation || logoutPath) {
    const exact = request.method === 'POST' && logoutPath && !bound && !!revocation && revocation.csrf !== null && plainUrl;
    return exact
      ? next(request.clone({ headers: clean.set(BINDING_HEADER, revocation!.binding).set(CSRF_HEADER, revocation!.csrf!) }))
      : reject();
  }

  if (!withinApi || publicRequest) {
    if (bound) return reject();
    return next(request.clone({ headers: clean }));
  }

  const auth = inject(AuthService);
  const verification = request.method === 'GET'
    && (url.pathname === api.pathname + '/auth/me' || url.pathname === api.pathname + '/auth/session');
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
  const dispatch = (csrf: string | null) => {
    let headers = clean.set(BINDING_HEADER, credential.binding);
    if (csrf !== null) headers = headers.set(CSRF_HEADER, csrf);
    return next(request.clone({ headers })).pipe(
      filter(current),
      catchError(error => {
        if (!current()) return EMPTY;
        if (!formal && error instanceof HttpErrorResponse) {
          auth.handleRequestFailure(credential.owner, error.status, verification, mutation, error.headers?.get(AUTH_CODE_HEADER) ?? null);
        }
        return throwError(() => error);
      }),
    );
  };
  // Una mutacion nunca sale sin el token CSRF de la sesion verificada: en una pestana recien cargada se aprende primero.
  if (mutation && credential.csrf === null) {
    return auth.loadCsrf(credential.owner).pipe(
      switchMap(csrf => csrf !== null && current() ? dispatch(csrf) : reject()),
    );
  }
  return dispatch(credential.csrf);
};
