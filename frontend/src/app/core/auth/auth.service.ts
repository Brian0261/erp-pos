import { HttpClient, HttpContext, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import {
  EMPTY, Observable, Subject, Subscription, TimeoutError, catchError, defaultIfEmpty, defer, filter, finalize, map,
  of, share, shareReplay, switchMap, takeUntil, tap, throwError, timeout,
} from 'rxjs';

import { environment } from '../../../environments/environment';
import { LoginRequest, LoginResponse, SessionState, UserProfile } from './auth.models';
import { BoundAuthSessionError, FORMAL_AUTH_MUTATION, createBoundAuthContext, createProbeContext, createRevocationContext } from './bound-auth-context';
import { LEGACY_TOKEN_KEY, LOGOUT_PENDING_KEY, ROTATION_UNCERTAIN_KEY, SESSION_MARKER_KEY } from './session-marker';

/**
 * `confirming`: el servidor tiene una sesion en este navegador que ninguna accion explicita de esta pestana adopto.
 * `login-uncertain`: se perdio la respuesta de un login que el servidor pudo haber confirmado.
 * `logout-pending`: se pidio cerrar la sesion y el servidor aun no lo confirmo. Ninguna de las tres muestra vistas protegidas.
 */
type SessionPhase = 'signed-out' | 'verifying' | 'active' | 'reconnecting' | 'blocked' | 'confirming' | 'login-uncertain' | 'logout-pending';
type SessionReason = 'ended' | 'changed' | 'permission' | 'uncertain';

interface SessionSnapshot {
  readonly phase: SessionPhase;
  readonly generation: number;
  readonly instanceId: string | null;
  readonly reason?: SessionReason;
}

/**
 * Marcador NO secreto de la sesion de este navegador. La credencial es una cookie HttpOnly que JavaScript no puede leer;
 * `binding` es el identificador publico de la sesion que el servidor verifica en cada peticion.
 */
interface StoredSession {
  readonly version: 2;
  readonly instanceId: string;
  readonly binding: string;
}

/**
 * Identidad que el servidor verifico para la cookie de este navegador y que ninguna accion explicita adopto todavia.
 * Solo vive en memoria: no es una credencial ni autoriza nada.
 */
export interface IdentityCandidate {
  readonly binding: string;
  readonly user: UserProfile;
  readonly origin: 'cold-start' | 'changed' | 'conflict' | 'uncertain-login' | 'uncertain-rotation' | 'pending-logout';
}

/** El resultado de un login no se pudo conocer (respuesta perdida, plazo vencido o intermediario) y no hay sesion que adoptar. */
export class LoginUncertainError extends Error {
  constructor(readonly verified: boolean) {
    super(verified
      ? 'El inicio de sesion no se completo. Puedes intentarlo de nuevo.'
      : 'No se pudo confirmar el resultado del inicio de sesion. Puede haberse completado: verifica antes de reintentar.');
    this.name = 'LoginUncertainError';
  }
}

/** Marcador persistente de un cierre de sesion no confirmado. No es una credencial: nombra la vinculacion que se intento cerrar. */
interface PendingLogout {
  readonly v: 1;
  readonly bindingId: string;
  readonly userId: string;
  readonly autoRetries: number;
}

type ProbeResult =
  | { readonly kind: 'session'; readonly state: SessionState }
  | { readonly kind: 'none'; readonly superseded: boolean }
  | { readonly kind: 'unavailable' };

/** Result of asking the server to revoke the session the user closed. `pending` until it settles. */
type LogoutOutcome = 'pending' | 'confirmed' | 'rejected' | 'unconfirmed' | 'mismatch' | 'absent';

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

/** The server may take this long to confirm a revocation before the outcome is reported as unconfirmed. */
const LOGOUT_TIMEOUT_MS = 10_000;
/** Plazos de cliente (D23): login 20 s, lectura de identidad 10 s. Vencerlos deja el resultado como INCIERTO, nunca como rechazo. */
const LOGIN_TIMEOUT_MS = 20_000;
const PROBE_TIMEOUT_MS = 10_000;
const OUTCOME_HEADER = 'X-Inktoy-Auth-Outcome';
const ROTATION_UNCERTAIN_NOTICE = 'No pudimos confirmar el cambio. Inicia sesión para verificar el resultado antes de continuar.';
const AUTH_CODE_HEADER = 'X-Inktoy-Auth-Code';
const BINDING_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

const CSRF_RESPONSE_HEADER = 'X-Inktoy-Csrf';
const CSRF_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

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
    alone: 'No se pudo confirmar el cierre de la sesión en el servidor. La sesión puede seguir vigente hasta que expire y cerrar el navegador no la elimina. Reintenta el cierre o avisa al administrador.',
    afterLocalFailure: 'No se pudo confirmar el cierre en el servidor. La sesión puede seguir vigente hasta que expire. Si el equipo es compartido, avisa al administrador.',
  },
  mismatch: {
    alone: 'Este navegador tiene ahora otra sesión distinta de la que ibas a cerrar. No se cerró ninguna.',
    afterLocalFailure: 'Este navegador tiene otra sesión distinta de la que ibas a cerrar. No se cerró ninguna.',
  },
  absent: {
    alone: 'La sesión ya no es válida en este navegador; el servidor no llegó a confirmar el cierre.',
    afterLocalFailure: 'El servidor no llegó a confirmar el cierre de la sesión.',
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
  private readonly tokenStorageKey = SESSION_MARKER_KEY;
  /** Token CSRF de la sesion instalada: solo en memoria de esta pestana, jamas persistido. */
  private csrf: string | null = null;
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
  private readonly candidate = signal<IdentityCandidate | null>(null);
  private readonly switching = signal(false);
  private readonly pending = signal<PendingLogout | null>(null);
  private readonly noticeText = signal<string | null>(null);
  private readonly issue = signal<'superseded' | null>(null);
  private pendingRaw: string | null | undefined;
  private pendingWriting = false;
  private readonly pendingPersisted = signal(true);
  private probeEpoch = 0;
  private coldStartResolved = false;
  readonly session = this.state.asReadonly();
  /** Identidad verificada por el servidor que espera una accion explicita ("Continuar como X" o "Cambiar de usuario"). */
  readonly identityCandidate = this.candidate.asReadonly();
  /** El usuario eligio iniciar sesion como otro: el login declara la sesion actual del navegador para sustituirla. */
  readonly switchingUser = this.switching.asReadonly();
  /** Mensaje de identidad (login incierto, sesion renovada, descarte) para la vista de acceso. */
  readonly identityNotice = this.noticeText.asReadonly();
  /** `superseded`: la cookie de este navegador pertenece a una sesion ya sustituida y solo un descarte explicito la retira. */
  readonly credentialIssue = this.issue.asReadonly();
  /** True mientras exista un cierre de sesion que el servidor no confirmo. */
  readonly logoutPending = computed(() => this.state().phase === 'logout-pending');
  /** True mientras una solicitud de cierre de esta pestana espera respuesta (aun no hay resultado que mostrar). */
  readonly closureInFlight = computed(() => this.closing() === 'pending');
  /** Cierre cuyo estado solo vive en memoria porque el marcador no pudo persistirse: no sobrevive a una recarga. */
  readonly logoutNotPersisted = computed(() => this.state().phase === 'logout-pending' && !this.pendingPersisted());
  /** Truthful message about the last user-initiated sign-out, or null. Bound to the signed-out view. */
  readonly logoutMessage = computed(() => {
    const outcome = this.closing();
    const { instanceId, phase } = this.state();
    if (outcome === null || instanceId !== null) return null;
    const result = SERVER_RESULT[outcome];
    if (phase === 'blocked') return `${LOCAL_FAILURE} ${result.afterLocalFailure}`;
    return phase === 'logout-pending' && !this.pendingPersisted()
      ? `${result.alone} El bloqueo local no sobrevivirá a una recarga: no recargues esta página.` : result.alone;
  });
  readonly verifiedProfile = this.profile.asReadonly();
  readonly credentialChanges$ = this.credentialChanged.asObservable();

  constructor() {
    // Un bearer del regimen anterior que siga en este navegador se elimina sin leerlo ni usarlo.
    try { localStorage.removeItem(LEGACY_TOKEN_KEY); } catch { /* sin almacenamiento: nada que retirar */ }
    const storage = (event: StorageEvent) => {
      if (event.key === null || event.key === this.tokenStorageKey || event.key === LOGOUT_PENDING_KEY) {
        // Events are invalidation hints. Their payload may describe an already retired session.
        this.reconcile(event.key !== LOGOUT_PENDING_KEY);
      }
    };
    let away = document.visibilityState === 'hidden';
    const blur = () => { away = true; };
    const focus = () => {
      this.reconcile();
      if (!away || document.visibilityState === 'hidden') return;
      away = false;
      if (this.state().phase !== 'active') return;
      const owner = this.getSessionId();
      if (owner) this.checkPermissions(owner);
    };
    const visible = () => { if (document.visibilityState === 'visible') focus(); else blur(); };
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
    window.addEventListener('blur', blur);
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pageshow', restored);
    window.addEventListener('online', resume);
    window.addEventListener('offline', offline);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('storage', storage);
      window.removeEventListener('blur', blur);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', visible);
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

      // La sesion que este navegador cree activa se declara para que el servidor la sustituya de forma atomica (unico
      // ganador): la del marcador, la que el usuario eligio cambiar o la que un cierre pendiente no logro terminar. Sin
      // sesion conocida se declara null y el servidor rechaza si hubiera una vigente en la cookie.
      let expectedBinding: string | null = null;
      try { expectedBinding = this.parseRecord(raw)?.binding ?? null; } catch { /* marcador ilegible: login sin sesion declarada */ }
      return this.coordinateCookies(() => {
        if (!this.ownsLogin(attempt)) return EMPTY;
        const binding = expectedBinding ?? (this.switching() ? this.candidate()?.binding : null) ?? this.pending()?.bindingId ?? null;
        return this.http.post<LoginResponse>(`${environment.apiUrl}/auth/login`, { ...payload, expectedBinding: binding }).pipe(
          timeout(LOGIN_TIMEOUT_MS),
          filter(response => this.publishLogin(attempt, response) !== null),
        );
      }).pipe(
        catchError(error => {
          if (this.activeLogin !== attempt) return EMPTY;
          // Solo `not-applied` acredita que el servidor no hizo commit. Cualquier otra perdida (red, plazo, 5xx sin la cabecera,
          // intermediario) es INCIERTA: se consulta al servidor, jamas se reenvia el login ni se adopta nada en silencio.
          if (this.loginOutcomeUncertain(error)) return this.recoverUncertainLogin(attempt);
          if (error instanceof HttpErrorResponse) this.noteLoginRejection(error);
          return error instanceof BoundAuthSessionError || this.ownsLogin(attempt) ? throwError(() => error) : EMPTY;
        }),
        takeUntil(attempt.cancelled),
        finalize(() => {
          if (this.activeLogin === attempt) this.activeLogin = undefined;
          attempt.cancelled.complete();
        }),
      );
    });
  }

  /** The lock covers request dispatch and marker publication. Its callback must never request it again. */
  private coordinateCookies<T>(work: () => Observable<T>): Observable<T> {
    return new Observable<T>(observer => {
      if (!navigator.locks) {
        observer.error(new BoundAuthSessionError());
        return;
      }
      let inFlight: Subscription | undefined;
      let release = () => {};
      void navigator.locks.request(this.tokenStorageKey, () => new Promise<void>(done => {
        if (observer.closed) { done(); return; }
        release = done;
        inFlight = defer(work).subscribe({
          next: value => observer.next(value),
          error: error => { done(); observer.error(error); },
          complete: () => { done(); observer.complete(); },
        });
      })).catch(error => observer.error(error));
      return () => {
        inFlight?.unsubscribe();
        release();
      };
    });
  }

  rotateForAction<T>(dispatch: (context: HttpContext) => Observable<T>,
                     successor: (response: T) => SessionState | null): Observable<T> {
    return defer(() => {
      const owner = this.getSessionId();
      const actor = this.getVerifiedActorId();
      const binding = this.record?.binding;
      const raw = this.raw;
      const owns = () => {
        try {
          return !!owner && !!actor && this.getSessionId() === owner
            && this.profile()?.id === actor && localStorage.getItem(this.tokenStorageKey) === raw;
        } catch {
          this.blockStorage();
          return false;
        }
      };
      if (!owner || !actor || !binding) return throwError(() => new BoundAuthSessionError());
      return this.coordinateCookies(() => {
        if (!owns()) return throwError(() => new BoundAuthSessionError());
        const context = createBoundAuthContext(owner).set(FORMAL_AUTH_MUTATION, true);
        return dispatch(context).pipe(
          timeout(LOGIN_TIMEOUT_MS),
          defaultIfEmpty(null),
          switchMap(response => {
            if (!owns()) return EMPTY;
            if (response === null) return throwError(() => new LoginUncertainError(false));
            const expected = successor(response);
            if (expected === null) return of(response);
            if (!this.validSessionState(expected) || !this.validProfile(expected.user)
                || expected.user.id !== actor || expected.bindingId === binding) {
              return throwError(() => new LoginUncertainError(false));
            }
            return this.probe().pipe(map(probe => {
              if (!owns() || probe.kind !== 'session' || probe.state.user.id !== actor
                  || probe.state.bindingId !== expected.bindingId || probe.state.csrfToken !== expected.csrfToken) {
                throw new LoginUncertainError(false);
              }
              try {
                this.publishSession(probe.state, 'active');
              } catch {
                throw new LoginUncertainError(false);
              }
              this.profile.set(probe.state.user);
              this.credentialChanged.next();
              return response;
            }));
          }),
          catchError(error => {
            if (!owns()) return EMPTY;
            if (this.loginOutcomeUncertain(error) || error instanceof LoginUncertainError) {
              return this.recoverUncertainRotation();
            }
            if (error instanceof HttpErrorResponse) {
              this.handleRequestFailure(owner, error.status, false, true, this.authCode(error));
            }
            return throwError(() => error);
          }),
        );
      });
    }).pipe(share({ resetOnRefCountZero: false, resetOnError: false, resetOnComplete: false }));
  }

  private recoverUncertainRotation(): Observable<never> {
    try {
      localStorage.setItem(ROTATION_UNCERTAIN_KEY, '1');
      localStorage.removeItem(this.tokenStorageKey);
      this.raw = null;
    } catch {
      this.blockStorage();
      return throwError(() => new LoginUncertainError(false));
    }
    this.noticeText.set(ROTATION_UNCERTAIN_NOTICE);
    this.retire('login-uncertain', undefined, null);
    const epoch = ++this.probeEpoch;
    return this.probe().pipe(switchMap(result => {
      if (epoch !== this.probeEpoch || this.record || this.activeLogin) return EMPTY;
      this.applyProbe(result, 'uncertain-rotation');
      this.noticeText.set(ROTATION_UNCERTAIN_NOTICE);
      return throwError(() => new LoginUncertainError(false));
    }));
  }

  private loginOutcomeUncertain(error: unknown): boolean {
    if (error instanceof TimeoutError) return true;
    if (!(error instanceof HttpErrorResponse)) return false;
    if (error.headers?.get(OUTCOME_HEADER) === 'not-applied') return false;
    return error.status === 0 || error.status >= 500;
  }

  /** Rechazos definitivos del login que cambian lo que este navegador sabe de su propia cookie. */
  private noteLoginRejection(error: HttpErrorResponse): void {
    const code = this.authCode(error);
    if (code === 'LOGIN_SUPERSEDED') {
      this.issue.set('superseded');
    } else if (code === 'LOGIN_SESSION_PRESENT' || code === 'LOGIN_SESSION_CHANGED' || code === 'LOGIN_CONTEXT_MISMATCH') {
      // La cookie del navegador es de una sesion vigente que este login no declaro: se muestra QUIEN es, sin adoptarla.
      this.resolveIdentity('conflict');
    }
  }

  private authCode(error: HttpErrorResponse): string | null {
    const body = error.error as { code?: unknown } | null;
    return typeof body?.code === 'string' ? body.code : error.headers?.get(AUTH_CODE_HEADER) ?? null;
  }

  private recoverUncertainLogin(attempt: LoginAttempt): Observable<never> {
    this.retire('login-uncertain', undefined, null);
    const epoch = ++this.probeEpoch;
    return this.probe().pipe(switchMap(result => {
      if (epoch !== this.probeEpoch || this.record || this.activeLogin !== attempt) return EMPTY;
      this.applyProbe(result, 'uncertain-login');
      return result.kind === 'session' ? EMPTY : throwError(() => new LoginUncertainError(result.kind === 'none'));
    }));
  }

  me(context?: HttpContext): Observable<UserProfile> {
    return defer(() => {
      const owner = this.getSessionId();
      const read = ++this.profileReadSequence;
      return this.http.get<UserProfile>(`${environment.apiUrl}/auth/me`, { context, observe: 'response' }).pipe(map(response => {
        const profile = response.body as UserProfile;
        if (!owner || this.getSessionId() !== owner) return profile;
        // La verificacion entrega el token CSRF derivado de la sesion verificada (solo memoria de esta pestana).
        const csrf = response.headers?.get(CSRF_RESPONSE_HEADER);
        if (csrf && CSRF_PATTERN.test(csrf)) this.csrf = csrf;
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

  /** Vinculacion (identificador publico, no secreto) de la sesion instalada en esta pestana, o null. */
  getBinding(): string | null {
    return this.getSessionId() ? this.record?.binding ?? null : null;
  }

  isAuthenticated(): boolean {
    return this.getSessionId() !== null;
  }

  getVerifiedActorId(): string | null {
    return this.getSessionId() && this.state().phase === 'active' ? this.profile()?.id ?? null : null;
  }

  requestCredential(forVerification: boolean): { owner: string; binding: string; csrf: string | null } | null {
    const before = this.state().generation;
    const owner = this.getSessionId();
    if (!owner || before !== this.state().generation || !this.record) return null;
    const phase = this.state().phase;
    if (phase !== 'active' && !(forVerification && (phase === 'verifying' || phase === 'reconnecting'))) return null;
    return { owner, binding: this.record.binding, csrf: this.csrf };
  }

  /**
   * Bootstrap de la sesion (`GET /auth/session`): el servidor verifica la cookie y entrega vinculacion, expiracion y token
   * CSRF. Una vinculacion distinta de la que este navegador cree activa NO se adopta en silencio: la vista se retira y se
   * exige iniciar sesion de nuevo con una accion explicita.
   */
  /** Aprende el token CSRF de la sesion `owner` cuando aun no se conoce (primera mutacion de una pestana recien cargada). */
  loadCsrf(owner: string): Observable<string | null> {
    return defer(() => {
      if (this.getSessionId() !== owner) return of(null);
      if (this.csrf !== null) return of(this.csrf);
      return this.bootstrap(createBoundAuthContext(owner)).pipe(map(() => this.getSessionId() === owner ? this.csrf : null));
    });
  }

  private bootstrap(context?: HttpContext): Observable<UserProfile> {
    return defer(() => {
      const owner = this.getSessionId();
      const expected = this.record?.binding ?? null;
      const read = ++this.profileReadSequence;
      return this.http.get<SessionState>(`${environment.apiUrl}/auth/session`, { context }).pipe(map(state => {
        if (!owner || this.getSessionId() !== owner) return state.user;
        if (!this.validSessionState(state) || state.bindingId !== expected) {
          // La cookie del navegador es de otra sesion: ninguna vista ni operacion anterior la hereda, y la nueva identidad
          // solo se adopta con una accion explicita.
          this.identityChanged('changed');
          throw new BoundAuthSessionError();
        }
        this.csrf = state.csrfToken;
        if (read < this.publishedProfileSequence) return this.profile() ?? state.user;
        this.publishedProfileSequence = read;
        this.profile.set(state.user);
        if (this.state().phase !== 'active') {
          const reason = this.state().reason === 'uncertain' ? undefined : this.state().reason;
          this.state.set(Object.freeze({ ...this.state(), phase: 'active', reason }));
        }
        return state.user;
      }));
    });
  }

  handleRequestFailure(owner: string, status: number, verification: boolean, mutation = false, authCode: string | null = null): void {
    if (this.getSessionId() !== owner) return;
    if (authCode === 'AUTH_SESSION_MISMATCH' || authCode === 'BINDING_REQUIRED') {
      // La cookie del navegador ya no es la sesion que esta pestana creia activa: nada se adopta en silencio.
      this.identityChanged('changed');
    } else if (status === 401) {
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

  logout(reason?: SessionReason, closing: PendingLogout | null = null): void {
    // Esta pagina ya resolvio su arranque en frio: lo que venga despues no es un arranque, y un cierre pendiente de esta
    // misma pagina solo se reintenta de forma explicita.
    this.coldStartResolved = true;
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
        if (closing) this.beginPending(closing);
        void navigator.locks.request(this.tokenStorageKey, () => {
          if (closing) this.persistPending(closing);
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
      this.retire(this.storageBlocked ? 'blocked' : closing ? 'logout-pending' : 'signed-out', reason, null);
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
    const binding = this.record && sameView ? this.record.binding : null;
    const knownCsrf = this.csrf;
    const closing: PendingLogout | null = binding === null ? null
      : { v: 1, bindingId: binding, userId: this.profile()?.id?.slice(0, 128) ?? 'unverified', autoRetries: 0 };
    this.logout(undefined, closing);
    if (binding === null || closing === null) return 'closed';
    const epoch = ++this.closeEpoch;
    this.closing.set('pending');
    // Sin token CSRF conocido (sesion aun no verificada en esta pestana) primero se aprende con una lectura exacta.
    const revocation = knownCsrf !== null ? this.revoke({ binding, csrf: knownCsrf }) : this.learnAndRevoke(binding);
    this.settleWhenDone(closing, epoch, revocation);
    return 'closed';
  }

  private learnAndRevoke(binding: string): Observable<RevocationResult> {
    return this.coordinateCookies(() => {
      if (!this.canSendLogout(binding)) return of<RevocationResult>('mismatch');
      return this.http.get<SessionState>(`${environment.apiUrl}/auth/session`, { context: createRevocationContext(binding, null) }).pipe(
        timeout(LOGOUT_TIMEOUT_MS),
        switchMap(state => state.bindingId === binding
          ? this.sendRevocation({ binding, csrf: state.csrfToken }) : of<RevocationResult>('mismatch')),
      );
    }).pipe(catchError(error => of<RevocationResult>(this.revocationFailure(error))));
  }

  /**
   * Una solicitud de cierre para la sesion indicada (binding + CSRF), no para "la actual": el navegador adjunta la cookie
   * que tenga y el servidor solo cierra si esa cookie corresponde a la vinculacion enviada (409 si no: nunca se cierra otra
   * sesion). El interceptor mantiene la respuesta fuera del manejo de fallos de cualquier sesion.
   */
  private revoke(closing: { readonly binding: string; readonly csrf: string }): Observable<RevocationResult> {
    return this.coordinateCookies(() => this.canSendLogout(closing.binding)
      ? this.sendRevocation(closing) : of<RevocationResult>('mismatch'))
      .pipe(catchError(error => of<RevocationResult>(this.revocationFailure(error))));
  }

  private canSendLogout(binding: string): boolean {
    const raw = localStorage.getItem(this.tokenStorageKey);
    return this.pending()?.bindingId === binding && (raw === null || this.parseRecord(raw)?.binding === binding);
  }

  private sendRevocation(closing: { readonly binding: string; readonly csrf: string }): Observable<RevocationResult> {
    return this.http.post<void>(`${environment.apiUrl}/auth/logout`, null, {
      context: createRevocationContext(closing.binding, closing.csrf),
    }).pipe(
      timeout(LOGOUT_TIMEOUT_MS),
      map((): RevocationResult => 'confirmed'),
      catchError(error => of<RevocationResult>(this.revocationFailure(error))),
    );
  }

  /** 401: el servidor ya no admitia la sesion. 409: la cookie es de otra sesion y no se revoco nada. Lo demas: no se sabe. */
  private revocationFailure(error: unknown): RevocationResult {
    if (!(error instanceof HttpErrorResponse)) return 'unconfirmed';
    return error.status === 401 ? 'rejected' : error.status === 409 ? 'mismatch' : 'unconfirmed';
  }

  private settleWhenDone(closing: PendingLogout, epoch: number, revocation: Observable<RevocationResult>): void {
    revocation.subscribe(outcome => {
      // A new login or an identity change invalidates this notice; the revocation itself already took effect.
      if (this.closeEpoch === epoch) this.closing.set(outcome);
      this.settleLogout(closing, outcome);
    });
  }

  private settleLogout(closing: PendingLogout, outcome: RevocationResult): void {
    const current = this.pending();
    if (!current || current.bindingId !== closing.bindingId) return;          // ya resuelto por otro camino
    if (outcome === 'unconfirmed') return;                                    // sigue pendiente: solo un reintento explicito
    this.clearPending();
    if (this.state().phase === 'logout-pending' && !this.activeLogin) this.retire('signed-out', undefined, null);
    if (outcome === 'mismatch') this.resolveIdentity('conflict');
  }

  /** Reintento EXPLICITO de un cierre no confirmado, vinculado exactamente a la sesion que se pretendia cerrar. */
  retryLogout(): Observable<LogoutOutcome> {
    return defer(() => {
      const closing = this.pending();
      if (!closing || this.state().phase !== 'logout-pending') return EMPTY;
      const epoch = ++this.closeEpoch;
      this.closing.set('pending');
      return this.learnAndRevoke(closing.bindingId).pipe(tap(outcome => {
        if (this.closeEpoch === epoch) this.closing.set(outcome);
        this.settleLogout(closing, outcome);
      }));
    });
  }

  /**
   * Descarta la cookie de sesion de este navegador cuando el servidor ya no la admite (terminada, sustituida o malformada)
   * para poder iniciar sesion de nuevo. No es un cierre de sesion: no revoca nada, no escribe en la base de datos y el
   * servidor nunca descarta una cookie valida (409). Una sola solicitud, bajo el lock de la sesion, sin reintentos automaticos.
   */
  discardCredential(): Observable<'discarded' | 'valid' | 'unconfirmed'> {
    const request = (): Observable<'discarded' | 'valid' | 'unconfirmed'> =>
      this.http.post<void>(`${environment.apiUrl}/auth/credential/discard`, {}).pipe(
        timeout(LOGOUT_TIMEOUT_MS),
        map((): 'discarded' | 'valid' | 'unconfirmed' => 'discarded'),
        catchError(error => of<'discarded' | 'valid' | 'unconfirmed'>(
          error instanceof HttpErrorResponse && error.status === 409 ? 'valid' : 'unconfirmed')),
      );
    const coordinated = defer(() => {
      const generation = this.state().generation;
      const raw = localStorage.getItem(this.tokenStorageKey);
      return this.coordinateCookies(() => this.state().generation === generation
        && localStorage.getItem(this.tokenStorageKey) === raw ? request() : of('unconfirmed' as const));
    }).pipe(catchError(() => of('unconfirmed' as const)));
    return coordinated.pipe(tap(outcome => {
      if (outcome === 'discarded') {
        this.issue.set(null);
        this.noticeText.set('Se descartó la sesión anterior de este navegador. Ya puedes iniciar sesión.');
      } else if (outcome === 'valid') {
        // La cookie es admisible: no se descarta; se muestra a quien pertenece.
        this.issue.set(null);
        this.resolveIdentity('conflict');
      }
    }));
  }

  /** Identidad verificada por el servidor para la cookie de este navegador. Una lectura exacta, sin credenciales de pestaña. */
  private probe(): Observable<ProbeResult> {
    return this.http.get<SessionState>(`${environment.apiUrl}/auth/session`, { context: createProbeContext() }).pipe(
      timeout(PROBE_TIMEOUT_MS),
      map((state): ProbeResult => this.validSessionState(state) && this.validProfile(state.user)
        ? { kind: 'session', state } : { kind: 'unavailable' }),
      catchError(error => of<ProbeResult>(error instanceof HttpErrorResponse && error.status === 401
        ? { kind: 'none', superseded: this.authCode(error) === 'CREDENTIAL_SUPERSEDED' }
        : { kind: 'unavailable' })),
    );
  }

  private applyProbe(result: ProbeResult, origin: IdentityCandidate['origin']): void {
    try {
      if (localStorage.getItem(ROTATION_UNCERTAIN_KEY) !== null) origin = 'uncertain-rotation';
    } catch {
      this.blockStorage();
      return;
    }
    if (result.kind === 'session') {
      this.candidate.set({ binding: result.state.bindingId, user: result.state.user, origin });
      this.switching.set(false);
      this.issue.set(null);
      this.noticeText.set(origin === 'uncertain-login'
        ? 'Es posible que tu inicio de sesión se haya completado. Confirma la identidad antes de continuar.'
        : origin === 'uncertain-rotation' ? ROTATION_UNCERTAIN_NOTICE : null);
      this.retire('confirming', undefined, null);
      return;
    }
    this.candidate.set(null);
    this.issue.set(result.kind === 'none' && result.superseded ? 'superseded' : null);
    if (result.kind === 'unavailable') this.noticeText.set('No se pudo verificar la sesión de este navegador. Comprueba la conexión.');
    if (this.state().phase === 'confirming' || this.state().phase === 'login-uncertain') this.retire('signed-out', undefined, null);
  }

  /** Lectura del servidor tras perder certeza sobre la identidad del navegador (arranque en frio, cambio de vinculacion, conflicto). */
  private resolveIdentity(origin: IdentityCandidate['origin']): void {
    const epoch = ++this.probeEpoch;
    this.probe().subscribe(result => {
      if (epoch !== this.probeEpoch || this.record) return;                  // otra pestana instalo una sesion mientras tanto
      this.applyProbe(result, origin);
    });
  }

  /** La cookie del navegador no es la sesion que esta pestana creia activa: se retira todo y el servidor dice de quien es. */
  private identityChanged(origin: IdentityCandidate['origin']): void {
    this.logout('changed');
    this.resolveIdentity(origin);
  }

  /**
   * Arranque en frio de la vista de acceso: primero se pregunta al servidor quien es este navegador (o si un cierre quedo
   * pendiente); nunca se muestran vistas protegidas ni se adopta una sesion sin una accion explicita.
   */
  resumeColdStart(): void {
    if (this.coldStartResolved) return;
    this.coldStartResolved = true;
    this.reconcile();
    // Sin coordinacion entre pestanas (Web Locks) no se emite ninguna solicitud: no se podria adoptar nada de forma segura.
    if (this.storageBlocked || this.record || this.activeLogin || !navigator.locks) return;
    const closing = this.pending();
    if (this.state().phase === 'logout-pending' && closing) {
      this.recoverPendingLogout(closing);
    } else if (this.state().phase === 'signed-out') {
      this.resolveIdentity('cold-start');
    }
  }

  private recoverPendingLogout(closing: PendingLogout): void {
    const epoch = ++this.probeEpoch;
    this.probe().subscribe(result => {
      if (epoch !== this.probeEpoch || this.record || this.pending()?.bindingId !== closing.bindingId) return;
      if (result.kind === 'session' && result.state.bindingId === closing.bindingId) {
        // La misma sesion sigue vigente: a lo sumo UN reintento automatico, despues solo explicito.
        if (closing.autoRetries >= 1) return;
        const next: PendingLogout = { ...closing, autoRetries: closing.autoRetries + 1 };
        this.pending.set(next);
        this.persistPending(next);
        const retry = ++this.closeEpoch;
        this.closing.set('pending');
        this.settleWhenDone(next, retry, this.learnAndRevoke(closing.bindingId));
      } else if (result.kind === 'session') {
        this.clearPending();
        this.applyProbe(result, 'pending-logout');
      } else if (result.kind === 'none') {
        this.clearPending();
        this.closing.set('absent');
        this.retire('signed-out', undefined, null);
      }
      // `unavailable`: sigue pendiente; el usuario reintenta de forma explicita.
    });
  }

  /** "Continuar como X": una nueva lectura del servidor debe confirmar la MISMA vinculacion antes de instalar el marcador. */
  continueAsCandidate(): Observable<UserProfile | null> {
    return defer(() => {
      this.reconcile();
      const candidate = this.candidate();
      if (!candidate || candidate.origin === 'uncertain-rotation' || !navigator.locks) return of(null);
      let raw: string | null;
      try {
        raw = localStorage.getItem(this.tokenStorageKey);
      } catch {
        this.blockStorage();
        return of(null);
      }
      const previous = this.activeLogin;
      const attempt: LoginAttempt = { cancelled: new Subject<void>(), raw, generation: this.state().generation };
      this.activeLogin = attempt;
      previous?.cancelled.next();
      return this.probe().pipe(
        switchMap(result => {
          if (this.activeLogin !== attempt) return of(null);
          if (result.kind !== 'session' || result.state.bindingId !== candidate.binding) {
            // Cambio entre la pregunta y la confirmacion: se vuelve a mostrar quien es ahora, sin adoptar nada.
            this.applyProbe(result, 'changed');
            return of(null);
          }
          return this.coordinateCookies(() => of(this.publishLogin(attempt, result.state) ? result.state.user : null));
        }),
        takeUntil(attempt.cancelled),
        finalize(() => {
          if (this.activeLogin === attempt) this.activeLogin = undefined;
          attempt.cancelled.complete();
        }),
      );
    });
  }

  /** "Cambiar de usuario": el login siguiente declara la sesion de este navegador para sustituirla de forma atomica. */
  switchUser(): void {
    if (this.candidate()) this.switching.set(true);
  }

  cancelSwitch(): void {
    this.switching.set(false);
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

  private publishLogin(attempt: LoginAttempt, response: LoginResponse): string | null {
    if (!this.validSessionState(response)) throw new BoundAuthSessionError();
    if (!this.ownsLogin(attempt)) return null;
    try {
      this.publishSession(response, 'verifying');
    } catch {
      // Nothing was installed.
      this.blockStorage(false);
      throw new BoundAuthSessionError();
    }
    const published = this.state();
    this.credentialChanged.next();
    return this.getSessionId() && this.state().generation === published.generation ? this.getSessionId() : null;
  }

  private publishSession(response: SessionState, phase: 'active' | 'verifying'): void {
    const record: StoredSession = { version: 2, instanceId: crypto.randomUUID(), binding: response.bindingId };
    const raw = JSON.stringify(record);
    localStorage.setItem(this.tokenStorageKey, raw);
    this.raw = raw;
    this.storageBlocked = false;
    try { localStorage.removeItem(LOGOUT_PENDING_KEY); } catch { /* The pending close remains individually bound. */ }
    try { localStorage.removeItem(ROTATION_UNCERTAIN_KEY); } catch { /* Require explicit login again on the next recovery. */ }
    this.pendingRaw = null;
    this.pending.set(null);
    this.install(phase, undefined, record);
    this.csrf = response.csrfToken;
  }

  private reconcile(external = false): void {
    if (this.storageBlocked) return;
    try {
      this.syncPending(external);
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
      this.retire(record ? 'verifying' : this.pending() ? 'logout-pending' : 'signed-out', initial ? undefined : 'changed', record);
      attempt?.cancelled.next();
    } catch {
      this.blockStorage();
    }
  }

  /** Escribe el cierre pendiente (bajo el lock de la sesion). Si no se puede persistir, el estado incierto queda solo en memoria. */
  private persistPending(closing: PendingLogout): void {
    try {
      const raw = JSON.stringify(closing);
      localStorage.setItem(LOGOUT_PENDING_KEY, raw);
      this.pendingRaw = raw;
      this.pendingPersisted.set(true);
    } catch {
      this.pendingPersisted.set(false);
    } finally {
      this.pendingWriting = false;
    }
  }

  private beginPending(closing: PendingLogout): void {
    this.pendingWriting = true;
    this.pendingPersisted.set(true);
    this.pending.set(closing);
  }

  private clearPending(): void {
    const previous = this.pendingRaw;
    this.pending.set(null);
    this.pendingPersisted.set(true);
    const remove = () => {
      try {
        if (localStorage.getItem(LOGOUT_PENDING_KEY) === previous) {
          localStorage.removeItem(LOGOUT_PENDING_KEY);
          this.pendingRaw = null;
        }
      } catch { /* sin almacenamiento */ }
    };
    if (navigator.locks) void navigator.locks.request(this.tokenStorageKey, remove).catch(remove); else remove();
  }

  /**
   * Sincroniza el cierre pendiente con el almacenamiento: otra pestana que lo inicia o lo resuelve, o el arranque en frio.
   * Mientras esta pestana escribe el suyo no se interpreta la lectura intermedia como un cambio externo.
   */
  private syncPending(external: boolean): void {
    if (this.pendingWriting) return;
    const raw = localStorage.getItem(LOGOUT_PENDING_KEY);
    if (raw === this.pendingRaw && !external) return;
    if (raw === this.pendingRaw && this.pendingRaw !== undefined) return;
    this.pendingRaw = raw;
    const closing = this.parsePending(raw);
    if (raw !== null && closing === null) {
      // Marcador ilegible: no se interpreta; se elimina y el navegador se trata como sin cierre pendiente.
      try { localStorage.removeItem(LOGOUT_PENDING_KEY); } catch { /* sin almacenamiento */ }
      this.pendingRaw = null;
    }
    this.pending.set(closing);
    const phase = this.state().phase;
    if (closing && !this.record && phase !== 'logout-pending') {
      this.retire('logout-pending', undefined, null);
    } else if (!closing && phase === 'logout-pending' && !this.activeLogin) {
      this.retire('signed-out', undefined, null);
    }
  }

  private parsePending(raw: string | null): PendingLogout | null {
    if (!raw) return null;
    try {
      const value = JSON.parse(raw) as Partial<PendingLogout>;
      return value.v === 1 && typeof value.bindingId === 'string' && BINDING_PATTERN.test(value.bindingId)
        && typeof value.userId === 'string' && value.userId.length > 0 && value.userId.length <= 128
        && (value.autoRetries === 0 || value.autoRetries === 1)
        ? { v: 1, bindingId: value.bindingId, userId: value.userId, autoRetries: value.autoRetries } : null;
    } catch {
      return null;
    }
  }

  private parseRecord(raw: string | null): StoredSession | null {
    if (!raw) return null;
    // Marcador minimo: solo la vinculacion (publica, no secreta). Nunca autentica: el servidor decide con la cookie.
    if (!raw.startsWith('{')) {
      return /^[A-Za-z0-9._:-]{1,128}$/.test(raw) ? { version: 2, instanceId: crypto.randomUUID(), binding: raw } : null;
    }
    const value = JSON.parse(raw) as Partial<StoredSession>;
    return value.version === 2 && typeof value.instanceId === 'string'
      && /^[0-9a-f-]{36}$/i.test(value.instanceId) && typeof value.binding === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value.binding)
      ? { version: 2, instanceId: value.instanceId, binding: value.binding } : null;
  }

  private validSessionState(state: SessionState): boolean {
    return !!state && typeof state.bindingId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(state.bindingId)
      && typeof state.csrfToken === 'string' && CSRF_PATTERN.test(state.csrfToken);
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
      this.candidate.set(null);
      this.switching.set(false);
      this.noticeText.set(null);
      this.issue.set(null);
    }
    this.record = record;
    // El token CSRF pertenece a una sesion verificada concreta: cualquier cambio de instancia lo descarta.
    this.csrf = null;
    this.verification = undefined;
    this.profile.set(null);
    this.state.set(Object.freeze({
      phase, reason, instanceId: record?.instanceId ?? null, generation: this.state().generation + 1,
    }));
  }
}
