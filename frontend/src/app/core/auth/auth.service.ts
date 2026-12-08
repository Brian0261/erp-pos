import { HttpClient, HttpContext } from '@angular/common/http';
import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import {
  EMPTY, Observable, Subject, catchError, defaultIfEmpty, defer, filter, finalize, from, map, of, shareReplay,
  switchMap, takeUntil, throwError,
} from 'rxjs';

import { environment } from '../../../environments/environment';
import { LoginRequest, LoginResponse, UserProfile } from './auth.models';
import { BoundAuthSessionError, createBoundAuthContext } from './bound-auth-context';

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

  readonly session = this.state.asReadonly();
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
    try {
      const installed = await navigator.locks.request(this.tokenStorageKey, () => {
        if (!this.ownsLogin(attempt)) return null;
        const record: StoredSession = { version: 1, instanceId: crypto.randomUUID(), accessToken };
        const raw = JSON.stringify(record);
        localStorage.setItem(this.tokenStorageKey, raw);
        this.raw = raw;
        this.storageBlocked = false;
        this.install('verifying', undefined, record);
        return this.state();
      });
      if (!installed || this.state() !== installed) return null;
      this.credentialChanged.next();
      return this.getSessionId() && this.state().generation === installed.generation ? this.getSessionId() : null;
    } catch {
      this.blockStorage(false);
      throw new BoundAuthSessionError();
    }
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
    this.record = record;
    this.verification = undefined;
    this.profile.set(null);
    this.state.set(Object.freeze({
      phase, reason, instanceId: record?.instanceId ?? null, generation: this.state().generation + 1,
    }));
  }
}
