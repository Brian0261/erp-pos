import { HttpContext, HttpContextToken } from '@angular/common/http';

interface BoundCredentials {
  readonly sessionId: string;
}

// In-memory HTTP metadata only. Never add this context to a business payload or draft.
export const BOUND_AUTH_CREDENTIALS = new HttpContextToken<Readonly<BoundCredentials> | null>(() => null);

interface RevocationCredential {
  readonly token: string;
}

/**
 * In-memory HTTP metadata only. Authorises exactly one request: `POST {api}/auth/logout` for the credential of a
 * session that is no longer the current one by the time the request is sent: the one the user chose to close, or the
 * one a new sign-in replaced. The interceptor rejects every other use of this context and any logout request that does
 * not carry it.
 */
export const REVOCATION_CREDENTIAL = new HttpContextToken<Readonly<RevocationCredential> | null>(() => null);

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

export function createRevocationContext(token: string): HttpContext {
  if (typeof token !== 'string' || token.length === 0 || /\s/.test(token)) throw new BoundAuthSessionError();
  return new HttpContext().set(REVOCATION_CREDENTIAL, Object.freeze({ token }));
}
