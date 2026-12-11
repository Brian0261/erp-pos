import { HttpClient, HttpContext, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import {
  EMPTY, Observable, Subject, catchError, defaultIfEmpty, defer, filter, finalize, from, map, of, shareReplay,
  switchMap, takeUntil, throwError, timeout,
} from 'rxjs';

import { environment } from '../../../environments/environment';
import { LoginRequest, LoginResponse, UserProfile } from './auth.models';
import { BoundAuthSessionError, createBoundAuthContext, createRevocationContext } from './bound-auth-context';

type SessionPhase = 'signed-out' | 'verifying' | 'active' | 'reconnecting' | 'blocked';
type SessionReason = 'ended' | 'changed' | 'permission' | 'uncertain';

interface SessionSnapshot {
  readonly phase: SessionPhase;
  readonly generation: number;
  readonly instanceId: string | null;
  readonly reason?: SessionReason;
}

interface StoredSession {
  readonly version: 1;
  readonly instanceId: string;
  readonly accessToken: string;
}

/** Result of asking the server to revoke the session the user closed. `pending` until it settles. */
type LogoutOutcome = 'pending' | 'confirmed' | 'rejected' | 'unconfirmed';

/** The view the user was looking at when choosing to close the session. */
export interface SessionView {
  readonly instanceId: string | null;
  readonly generation: number;
}

/**
 * What `signOut` did with the request to close a view. `superseded`: the session now in this browser is not the one the
 * view showed (another tab installed another identity, or the view is stale), so nothing was closed or revoked and the
 * caller must not move the user away from it. `closed`: the view's session is closed, or there was none left to close.
 */
export type SignOutResult = 'closed' | 'superseded';

/** What the server answered to a revocation: 204 `confirmed`, 401 `rejected` (already inadmissible), anything else `unconfirmed`. */
type RevocationResult = Exclude<LogoutOutcome, 'pending'>;

type CommitOutcome =
  | { readonly kind: 'lost' }
  | { readonly kind: 'installed'; readonly state: SessionSnapshot; readonly replaced: string | null };

/** The server may take this long to confirm a revocation before the outcome is reported as unconfirmed. */
const LOGOUT_TIMEOUT_MS = 10_000;

/** ASVS 7.2.4: a sign-in over a stored session also asks the server to end the replaced one. Shown only if that is not confirmed. */
const REPLACEMENT_UNCONFIRMED = 'Iniciaste sesión correctamente, pero no se pudo confirmar el cierre de la sesión anterior. Si utilizas un equipo compartido, avisa al administrador.';

const LOCAL_FAILURE = 'No se pudo borrar la sesión de este navegador. No dejes el equipo desatendido.';
const SERVER_RESULT: Record<LogoutOutcome, { readonly alone: string; readonly afterLocalFailure: string }> = {
  pending: {
    alone: 'Cerrando la sesión en el servidor…',
    afterLocalFailure: 'Cerrando la sesión en el servidor…',
  },
  confirmed: {
    alone: 'Sesión cerrada.',
    afterLocalFailure: 'La sesión se cerró en el servidor.',
  },
  rejected: {
    alone: 'Sesión cerrada. El servidor ya no aceptaba esta sesión.',
    afterLocalFailure: 'El servidor ya no aceptaba esta sesión.',
  },
  unconfirmed: {
    alone: 'Sesión cerrada en este navegador. No se pudo confirmar el cierre en el servidor. Si el equipo es compartido, avisa al administrador.',
    afterLocalFailure: 'No se pudo confirmar el cierre en el servidor. Si el equipo es compartido, avisa al administrador.',
  },
};

interface LoginAttempt {
  readonly cancelled: Subject<void>;
  readonly raw: string | null | undefined;
  readonly generation: number;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly tokenStorageKey = 'erp_pos_token';
  private readonly credentialChanged = new Subject<void>();
  private readonly state = signal<SessionSnapshot>(Object.freeze({
    phase: 'signed-out', generation: 0, instanceId: null,
  }));
  private raw: string | null | undefined;
  private record: StoredSession | null = null;
  private storageBlocked = false;
  private activeLogin?: LoginAttempt;
  private verification?: Observable<UserProfile | null>;
  private readonly profile = signal<UserProfile | null>(null);
  private profileReadSequence = 0;
  private publishedProfileSequence = 0;
  private checkingPermissions = false;
  private readonly pendingRemovals = new Set<string | null | undefined>();
  private disconnect = false;
  private readonly localId = crypto.randomUUID();
  // Presentation signal for a user-initiated sign-out. It never gates admission and is dropped as soon as any
  // credential is installed, so a later login (same or other user) never inherits it.
  private readonly closing = signal<LogoutOutcome | null>(null);
  private closeEpoch = 0;
  // Instance whose predecessor's server revocation could not be confirmed after a sign-in over a stored session. The
  // notice is bound to that instance: any other instance, a sign-out or a late answer of an older one never shows it.
  private readonly unconfirmedReplacement = signal<string | null>(null);

  readonly session = this.state.asReadonly();
  /** Notice for the current session when the sign-in that created it could not confirm closing the replaced session, or null. */
  readonly replacementMessage = computed<string | null>(() => {
    const owner = this.unconfirmedReplacement();
    return owner !== null && this.state().instanceId === owner ? REPLACEMENT_UNCONFIRMED : null;
  });
  /** Truthful message about the last user-initiated sign-out, or null. Bound to the signed-out view. */
  readonly logoutMessage = computed(() => {
    const outcome = this.closing();
    const { instanceId, phase } = this.state();
    if (outcome === null || instanceId !== null) return null;
    const result = SERVER_RESULT[outcome];
    return phase === 'blocked' ? `${LOCAL_FAILURE} ${result.afterLocalFailure}` : result.alone;
  });
  readonly verifiedProfile = this.profile.asReadonly();
  readonly credentialChanges$ = this.credentialChanged.asObservable();

  constructor() {
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === this.tokenStorageKey) {
        // Events are invalidation hints. Their payload may describe an already retired session.
        this.reconcile(true);
      }
    };
    const focus = () => this.reconcile();
    const resume = () => {
      this.disconnect = false;
      this.reconcile();
      if (this.record && !this.storageBlocked) this.requireVerification();
    };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    const offline = () => {
      this.disconnect = true;
      if (this.record) this.retire('reconnecting', 'changed', this.record);
    };
    window.addEventListener('storage', storage);
    window.addEventListener('focus', focus);
    window.addEventListener('pageshow', restored);
    window.addEventListener('online', resume);
    window.addEventListener('offline', offline);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('storage', storage);
      window.removeEventListener('focus', focus);
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('online', resume);
      window.removeEventListener('offline', offline);
      this.activeLogin?.cancelled.next();
    });
  }

  login(payload: LoginRequest): Observable<LoginResponse> {
    return defer(() => {
      this.reconcile();
      if (!navigator.locks) return throwError(() => new BoundAuthSessionError());
      // An explicit fresh login may recover after a previous storage failure.
      let raw: string | null;
      try {
        raw = localStorage.getItem(this.tokenStorageKey);
      } catch {
        this.blockStorage();
        return throwError(() => new BoundAuthSessionError());
      }
      const previous = this.activeLogin;
      const attempt: LoginAttempt = { cancelled: new Subject<void>(), raw, generation: this.state().generation };
      this.activeLogin = attempt;
      previous?.cancelled.next();
      if (!this.ownsLogin(attempt)) {
        attempt.cancelled.complete();
        return EMPTY;
      }

      return this.http.post<LoginResponse>(`${environment.apiUrl}/auth/login`, payload).pipe(
        switchMap(response => from(this.commitLogin(attempt, response.accessToken)).pipe(
          filter(instance => instance !== null && this.activeLogin === attempt && this.getSessionId() === instance),
          map(() => response),
        )),
        catchError(error => this.activeLogin === attempt && (error instanceof BoundAuthSessionError || this.ownsLogin(attempt))
          ? throwError(() => error) : EMPTY),
        takeUntil(attempt.cancelled),
        finalize(() => {
          if (this.activeLogin === attempt) this.activeLogin = undefined;
          attempt.cancelled.complete();
        }),
      );
    });
  }

  me(context?: HttpContext): Observable<UserProfile> {
    return defer(() => {
      const owner = this.getSessionId();
      const read = ++this.profileReadSequence;
      return this.http.get<UserProfile>(`${environment.apiUrl}/auth/me`, { context }).pipe(map(profile => {
        if (!owner || this.getSessionId() !== owner) return profile;
        if (read < this.publishedProfileSequence) return this.profile() ?? profile;
        if (!this.validProfile(profile)) return profile;
        this.publishedProfileSequence = read;
        this.profile.set(profile);
        if (this.state().phase !== 'active') {
          const reason = this.state().reason === 'uncertain' ? undefined : this.state().reason;
          this.state.set(Object.freeze({ ...this.state(), phase: 'active', reason }));
        }
        return profile;
      }));
    });
  }

  verifySession(): Observable<UserProfile | null> {
    return defer(() => {
      const owner = this.getSessionId();
      if (!owner || this.disconnect) return of(null);
      if (this.verification) return this.verification;
      const generation = this.state().generation;
      const read = this.me(createBoundAuthContext(owner)).pipe(
        takeUntil(this.credentialChanges$.pipe(filter(() => this.state().generation !== generation))),
        map(profile => {
          if (this.getSessionId() !== owner) return null;
          if (!this.validProfile(profile)) {
            this.retire('reconnecting', undefined, this.record);
            return null;
          }
          return profile;
        }),
        catchError(() => of(null)),
        defaultIfEmpty(null),
        finalize(() => { if (this.verification === read) this.verification = undefined; }),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
      this.verification = read;
      return read;
    });
  }

  getSessionId(): string | null {
    this.reconcile();
    const state = this.state();
    return state.instanceId && !this.storageBlocked && !this.disconnect
      ? `${state.instanceId}:${state.generation}:${this.localId}` : null;
  }

  getToken(): string | null {
    return this.getSessionId() ? this.record?.accessToken ?? null : null;
  }

  isAuthenticated(): boolean {
    return this.getSessionId() !== null;
  }

  getVerifiedActorId(): string | null {
    return this.getSessionId() && this.state().phase === 'active' ? this.profile()?.id ?? null : null;
  }

  requestCredential(forVerification: boolean): { owner: string; token: string } | null {
    const before = this.state().generation;
    const owner = this.getSessionId();
    if (!owner || before !== this.state().generation || !this.record) return null;
    const phase = this.state().phase;
    if (phase !== 'active' && !(forVerification && (phase === 'verifying' || phase === 'reconnecting'))) return null;
    return { owner, token: this.record.accessToken };
  }

  handleRequestFailure(owner: string, status: number, verification: boolean, mutation = false): void {
    if (this.getSessionId() !== owner) return;
    if (status === 401) {
      this.logout('ended');
    } else if (status === 403 && !verification) {
      this.checkPermissions(owner);
    } else if (verification) {
      // An unreachable verification keeps the uncertainty of a preceding lost write visible.
      const reason = this.state().reason === 'uncertain' ? 'uncertain' as const : undefined;
      this.retire('reconnecting', reason, this.record);
    } else if (status === 0 || status >= 500) {
      if (mutation) {
        // A lost write response is not proof of revocation or rejection. Stop admission now but keep
        // the same instance and generation, so the owner that already recorded the uncertain outcome
        // retains its view and identity. The shell then reopens admission only through
        // resumeAfterUncertainWrite(); an unverifiable session retires through the failure above.
        this.state.set(Object.freeze({ ...this.state(), phase: 'reconnecting' as const, reason: 'uncertain' as const }));
        return;
      }
      // Stop admission immediately, then retire the view and its outstanding reads.
      const reconnecting = Object.freeze({ ...this.state(), phase: 'reconnecting' as const, reason: undefined });
      this.state.set(reconnecting);
      queueMicrotask(() => {
        if (this.state() === reconnecting) this.retire('reconnecting', undefined, this.record);
      });
    }
  }

  /** Verifies the current instance after a lost write; admission reopens only for the same verified roles. */
  resumeAfterUncertainWrite(): void {
    const { phase, reason } = this.state();
    const owner = this.getSessionId();
    // A retired instance has no verified profile; it needs the explicit verification action instead.
    if (owner && phase === 'reconnecting' && reason === 'uncertain' && this.record && this.profile()) this.checkPermissions(owner);
  }

  private checkPermissions(owner: string): void {
    if (this.checkingPermissions) return;
    this.checkingPermissions = true;
    const roles = this.profile()?.roles;
    this.verifySession().pipe(finalize(() => { this.checkingPermissions = false; })).subscribe(profile => {
      if (!profile || this.getSessionId() !== owner) return;
      if (!roles || profile.roles.length !== roles.length || profile.roles.some(role => !roles.includes(role))) {
        this.requireVerification('permission');
      }
    });
  }

  requireVerification(reason?: SessionReason): void {
    if (!this.record || this.storageBlocked || this.disconnect) return;
    this.retire('verifying', reason, this.record);
  }

  logout(reason?: SessionReason): void {
    if (this.raw === undefined && !this.storageBlocked) {
      try {
        this.raw = localStorage.getItem(this.tokenStorageKey);
      } catch {
        this.storageBlocked = true;
      }
    }
    const current = this.raw;
    const pending = this.activeLogin;
    this.activeLogin = undefined;
    if ((current != null || this.storageBlocked) && !this.pendingRemovals.has(current)) {
      // Queue the removal before notifying observers that may synchronously start a login.
      if (navigator.locks) {
        this.pendingRemovals.add(current);
        void navigator.locks.request(this.tokenStorageKey, () => {
          if (localStorage.getItem(this.tokenStorageKey) !== current) return;
          localStorage.removeItem(this.tokenStorageKey);
          this.raw = null;
        }).catch(() => {
          // The removal may have waited behind a successful login or tab update.
          if (this.raw === current && this.record === null) this.blockStorage();
        }).finally(() => { this.pendingRemovals.delete(current); });
      } else {
        this.storageBlocked = true;
      }
      this.retire(this.storageBlocked ? 'blocked' : 'signed-out', reason, null);
    }
    pending?.cancelled.next();
  }

  /**
   * User-initiated sign-out of the view identified by `expected` (taken from `session()` when the user clicked).
   * Closes the local session exactly as `logout()` and, only if that view is still the current instance, asks the
   * server to revoke the credential that view held. If another live session is now current (identity changed in
   * another tab, a double click, a stale view) nothing is closed, removed, cancelled or revoked: the click described a
   * session that is no longer this browser's, and the answer is `superseded`. A 401 or any other forced logout never
   * calls the server.
   */
  signOut(expected: SessionView): SignOutResult {
    this.reconcile();
    const { instanceId, generation } = this.state();
    const sameView = instanceId === expected.instanceId && generation === expected.generation;
    if (instanceId !== null && !sameView) return 'superseded';
    // No session left: nothing to close, and a login the user may be starting here must not be cancelled by a stale click.
    if (instanceId === null && !this.storageBlocked) return 'closed';
    const token = this.record && sameView ? this.record.accessToken : null;
    this.logout();
    if (token === null) return 'closed';
    const epoch = ++this.closeEpoch;
    this.closing.set('pending');
    this.revoke(token).subscribe(outcome => {
      // A new login or an identity change invalidates this notice; the revocation itself already took effect.
      if (this.closeEpoch === epoch) this.closing.set(outcome);
    });
    return 'closed';
  }

  /**
   * One revocation request for the credential it is given, never for "the current" one: the interceptor sends exactly
   * that bearer to the exact logout route and keeps the answer away from the failure handling of any session.
   */
  private revoke(token: string): Observable<RevocationResult> {
    return this.http.post<void>(`${environment.apiUrl}/auth/logout`, null, { context: createRevocationContext(token) }).pipe(
      timeout(LOGOUT_TIMEOUT_MS),
      map((): RevocationResult => 'confirmed'),
      catchError(error => of<RevocationResult>(error instanceof HttpErrorResponse && error.status === 401
        ? 'rejected' : 'unconfirmed')),
    );
  }

  /**
   * Ends the server session of the credential a sign-in just replaced (ASVS 7.2.4), once and without retries. It does
   * not touch the new session whatever the answer is; an unconfirmed result only raises a notice bound to the instance
   * the sign-in installed. Independent of the login subscription, which may already be gone.
   */
  private revokeReplaced(token: string, installedInstance: string): void {
    try {
      this.revoke(token).subscribe(result => {
        if (result === 'unconfirmed' && this.state().instanceId === installedInstance) {
          this.unconfirmedReplacement.set(installedInstance);
        }
      });
    } catch {
      // The new session is already installed; an unsendable revocation must never turn it into a failed login.
    }
  }

  /** The credential currently stored in this browser, in the v1 record or the legacy raw format, or null. */
  private storedCredential(): string | null {
    try {
      return this.parseRecord(localStorage.getItem(this.tokenStorageKey))?.accessToken ?? null;
    } catch {
      return null;
    }
  }

  private ownsLogin(attempt: LoginAttempt): boolean {
    if (this.activeLogin !== attempt || this.state().generation !== attempt.generation) return false;
    try {
      const actual = localStorage.getItem(this.tokenStorageKey);
      return actual === attempt.raw || (this.raw === null && !this.record && actual === null);
    } catch {
      this.blockStorage();
      return false;
    }
  }

  private async commitLogin(attempt: LoginAttempt, accessToken: string): Promise<string | null> {
    if (!this.validToken(accessToken)) throw new BoundAuthSessionError();
    let outcome: CommitOutcome;
    try {
      outcome = await navigator.locks.request(this.tokenStorageKey, (): CommitOutcome => {
        if (!this.ownsLogin(attempt)) return { kind: 'lost' };
        // ownsLogin has just matched the stored value with the one this attempt started from, so what is stored now is
        // exactly the credential the new one replaces. It is read here, under the lock, and nowhere else.
        const stored = this.storedCredential();
        // Only a different credential is a replacement. The real backend gives every sign-in its own server session, so
        // the same bearer is not issued twice; if it ever came back it is installed as a new instance of the same
        // credential, as before, and never revoked: revoking it would end the session that was just installed.
        const replaced = stored === accessToken ? null : stored;
        const record: StoredSession = { version: 1, instanceId: crypto.randomUUID(), accessToken };
        const raw = JSON.stringify(record);
        localStorage.setItem(this.tokenStorageKey, raw);
        this.raw = raw;
        this.storageBlocked = false;
        this.install('verifying', undefined, record);
        return { kind: 'installed', state: this.state(), replaced };
      });
    } catch {
      // Nothing was installed, so nothing was replaced and nothing is revoked.
      this.blockStorage(false);
      throw new BoundAuthSessionError();
    }
    if (outcome.kind === 'lost') return null;
    // Installed and the lock is released. The replaced credential is ended whatever happens next to this subscription
    // or to a later generation; it is the credential this very install replaced, captured under the lock.
    if (outcome.replaced !== null) this.revokeReplaced(outcome.replaced, outcome.state.instanceId!);
    if (this.state() !== outcome.state) return null;
    this.credentialChanged.next();
    return this.getSessionId() && this.state().generation === outcome.state.generation ? this.getSessionId() : null;
  }

  private reconcile(external = false): void {
    if (this.storageBlocked) return;
    try {
      const raw = localStorage.getItem(this.tokenStorageKey);
      if (this.raw === raw && !external) return;
      const initial = this.raw === undefined;
      this.raw = raw;
      const record = this.parseRecord(raw);
      if (raw && (!record || !navigator.locks)) {
        this.blockStorage();
        return;
      }
      if (initial && !record && !external) return;
      const attempt = this.activeLogin;
      this.activeLogin = undefined;
      this.retire(record ? 'verifying' : 'signed-out', initial ? undefined : 'changed', record);
      attempt?.cancelled.next();
    } catch {
      this.blockStorage();
    }
  }

  private parseRecord(raw: string | null): StoredSession | null {
    if (!raw) return null;
    if (!raw.startsWith('{')) {
      // During rollout, an existing bearer is usable only after profile verification.
      return this.validToken(raw) ? { version: 1, instanceId: crypto.randomUUID(), accessToken: raw } : null;
    }
    const value = JSON.parse(raw) as Partial<StoredSession>;
    return value.version === 1 && typeof value.instanceId === 'string'
      && /^[0-9a-f-]{36}$/i.test(value.instanceId) && this.validToken(value.accessToken)
      ? { version: 1, instanceId: value.instanceId, accessToken: value.accessToken } : null;
  }

  private validToken(token: unknown): token is string {
    return typeof token === 'string' && token.length > 0 && !/\s/.test(token);
  }

  private validProfile(profile: UserProfile): boolean {
    return !!profile && typeof profile.id === 'string' && Array.isArray(profile.roles)
      && profile.roles.every(role => typeof role === 'string');
  }

  private blockStorage(cancelLogin = true): void {
    if (this.storageBlocked && this.state().phase === 'blocked') return;
    this.storageBlocked = true;
    const pending = this.activeLogin;
    if (cancelLogin) this.activeLogin = undefined;
    this.retire('blocked', undefined, null);
    if (cancelLogin) pending?.cancelled.next();
  }

  private retire(phase: SessionPhase, reason: SessionReason | undefined, record: StoredSession | null): void {
    this.install(phase, reason, record);
    this.credentialChanged.next();
  }

  private install(phase: SessionPhase, reason: SessionReason | undefined, record: StoredSession | null): void {
    if (record) {
      this.closeEpoch++;
      this.closing.set(null);
    }
    this.record = record;
    this.verification = undefined;
    this.profile.set(null);
    this.state.set(Object.freeze({
      phase, reason, instanceId: record?.instanceId ?? null, generation: this.state().generation + 1,
    }));
  }
}
