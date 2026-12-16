import { HttpContext, HttpContextToken } from '@angular/common/http';

interface BoundCredentials {
  readonly sessionId: string;
}

// In-memory HTTP metadata only. Never add this context to a business payload or draft.
export const BOUND_AUTH_CREDENTIALS = new HttpContextToken<Readonly<BoundCredentials> | null>(() => null);

export interface RevocationCredential {
  readonly binding: string;
  readonly csrf: string | null;
}

/**
 * In-memory HTTP metadata only. Authorises exactly one request: `POST {api}/auth/logout` for the session the user chose
 * to close, which is no longer the current one by the time the request is sent. The browser attaches the session cookie by
 * itself; this context only carries the binding and the CSRF token of the closed session so the server can verify that
 * the cookie it receives is still that session (409 otherwise: a different session is never closed). The interceptor
 * rejects every other use of this context and any logout request that does not carry it.
 */
export const REVOCATION_CREDENTIAL = new HttpContextToken<Readonly<RevocationCredential> | null>(() => null);

/**
 * In-memory HTTP metadata only. Marks the one anonymous read the client may issue without a known session:
 * `GET {api}/auth/session` (bootstrap). It carries no binding and no CSRF token; the server answers with the identity the
 * browser's cookie holds, or 401. The interceptor rejects every other use.
 */
export const SESSION_PROBE = new HttpContextToken<boolean>(() => false);
export const FORMAL_AUTH_MUTATION = new HttpContextToken<boolean>(() => false);

export function createProbeContext(): HttpContext {
  return new HttpContext().set(SESSION_PROBE, true);
}

export class BoundAuthSessionError extends Error {
  constructor() {
    super('La sesión cambió o no pudo verificarse. Restablece una sesión válida del usuario original para recuperar la misma operación.');
    this.name = 'BoundAuthSessionError';
  }
}

export function createBoundAuthContext(sessionId: string | null): HttpContext {
  if (!sessionId || sessionId !== sessionId.trim() || /[\r\n]/.test(sessionId)) {
    throw new BoundAuthSessionError();
  }
  return new HttpContext().set(BOUND_AUTH_CREDENTIALS, Object.freeze({ sessionId }));
}

const HEADER_VALUE = /^[A-Za-z0-9_-]{1,128}$/;
const BINDING_VALUE = /^[A-Za-z0-9._:-]{1,128}$/;

/** Validacion estructural del contexto (tambien si alguien lo construyo a mano sin `createRevocationContext`). */
export function validRevocation(value: Readonly<RevocationCredential> | null): value is Readonly<RevocationCredential> {
  return !!value && typeof value.binding === 'string' && BINDING_VALUE.test(value.binding)
    && (value.csrf === null || (typeof value.csrf === 'string' && HEADER_VALUE.test(value.csrf)));
}

/** `csrf` nulo solo autoriza la lectura exacta `GET /auth/session` con la que se aprende el token antes del cierre. */
export function createRevocationContext(binding: string, csrf: string | null): HttpContext {
  if (!validRevocation({ binding, csrf })) throw new BoundAuthSessionError();
  return new HttpContext().set(REVOCATION_CREDENTIAL, Object.freeze({ binding, csrf }));
}
