import { computed, signal, type Signal } from "@angular/core";
import { EMPTY, of } from "rxjs";
import { vi, type Mock } from "vitest";

import { AuthService, type IdentityCandidate, type SignOutResult } from "../auth.service";
import { UserProfile } from "../auth.models";

/**
 * Public surface of AuthService. `keyof` drops private members, so a mapped type over it is the contract
 * a test double has to satisfy without depending on the class' private state.
 */
type AuthApi = { [K in keyof AuthService]: AuthService[K] };

/** The double exposes the real member types: signals, observables and plain methods. */
export type AuthDouble = AuthApi;

/** Same surface with every method as a vitest mock, for specs that script or inspect calls. */
export type MockedAuthDouble = {
  [K in keyof AuthApi]: AuthApi[K] extends Signal<unknown> ? AuthApi[K]
    : AuthApi[K] extends (...args: infer Args) => infer Result ? Mock<(...args: Args) => Result> : AuthApi[K];
};

/** Overrides use the real member types, so a stale override fails `tsc` just like a stale double. */
export type AuthOverrides = Partial<AuthApi>;

const DEFAULT_SESSION_ID = "synthetic-session";
const defaultProfile = (): UserProfile => ({
  id: "synthetic-user",
  username: "synthetic",
  email: "synthetic@example.invalid",
  roles: ["CAJERO"],
});

/**
 * Builds an independent AuthService double: an active session with a verified profile and inert side effects.
 * Pass overrides for inactive sessions, unverified profiles, failures or any behaviour a spec needs.
 *
 * The returned object literal is checked against `AuthDouble`, so adding, removing or retyping a public member of
 * AuthService breaks compilation here, in one file, instead of surfacing as runtime failures in each consumer spec.
 * Credential-derived members follow an overridden `getSessionId`, which keeps a spec's mutable token consistent.
 * Nothing is shared between calls: every double owns its signals and state.
 *
 * Methods are plain functions on purpose: a spec that calls `vi.spyOn(TestBed.inject(AuthService), ...)` must start
 * counting calls when it creates the spy, exactly as it would with a hand-written object. Use `createMockedAuthDouble`
 * when the spec needs the mock API on the double itself.
 */
export function createAuthDouble(overrides: AuthOverrides = {}): AuthDouble {
  const profile = defaultProfile();
  const getSessionId = overrides.getSessionId ?? (() => DEFAULT_SESSION_ID);
  return {
    session: overrides.session ?? signal({ phase: "active" as const, generation: 1, instanceId: "synthetic-instance" }).asReadonly(),
    verifiedProfile: overrides.verifiedProfile ?? signal<UserProfile | null>(profile).asReadonly(),
    logoutMessage: overrides.logoutMessage ?? signal<string | null>(null).asReadonly(),
    identityCandidate: overrides.identityCandidate ?? signal<IdentityCandidate | null>(null).asReadonly(),
    switchingUser: overrides.switchingUser ?? signal(false).asReadonly(),
    identityNotice: overrides.identityNotice ?? signal<string | null>(null).asReadonly(),
    credentialIssue: overrides.credentialIssue ?? signal<'superseded' | null>(null).asReadonly(),
    logoutPending: overrides.logoutPending ?? computed(() => false),
    closureInFlight: overrides.closureInFlight ?? computed(() => false),
    logoutNotPersisted: overrides.logoutNotPersisted ?? computed(() => false),
    credentialChanges$: overrides.credentialChanges$ ?? EMPTY,
    login: overrides.login ?? (() => EMPTY),
    rotateForAction: overrides.rotateForAction ?? (() => EMPTY),
    me: overrides.me ?? (() => of(profile)),
    verifySession: overrides.verifySession ?? (() => of(profile)),
    getSessionId,
    getBinding: overrides.getBinding ?? (() => getSessionId()),
    isAuthenticated: overrides.isAuthenticated ?? (() => getSessionId() !== null),
    getVerifiedActorId: overrides.getVerifiedActorId ?? (() => profile.id),
    requestCredential: overrides.requestCredential ?? (() => {
      const owner = getSessionId();
      return owner === null ? null : { owner, binding: owner, csrf: "synthetic-csrf" };
    }),
    handleRequestFailure: overrides.handleRequestFailure ?? (() => undefined),
    resumeAfterUncertainWrite: overrides.resumeAfterUncertainWrite ?? (() => undefined),
    requireVerification: overrides.requireVerification ?? (() => undefined),
    logout: overrides.logout ?? (() => undefined),
    signOut: overrides.signOut ?? ((): SignOutResult => "closed"),
    discardCredential: overrides.discardCredential ?? (() => of("discarded" as const)),
    loadCsrf: overrides.loadCsrf ?? (() => of("synthetic-csrf")),
    resumeColdStart: overrides.resumeColdStart ?? (() => undefined),
    continueAsCandidate: overrides.continueAsCandidate ?? (() => of(defaultProfile())),
    switchUser: overrides.switchUser ?? (() => undefined),
    cancelSwitch: overrides.cancelSwitch ?? (() => undefined),
    retryLogout: overrides.retryLogout ?? (() => EMPTY),
  };
}

/** `createAuthDouble` with every method wrapped in `vi.fn`, so calls can be scripted (`mockReturnValue`) and counted. */
export function createMockedAuthDouble(overrides: AuthOverrides = {}): MockedAuthDouble {
  const base = createAuthDouble(overrides);
  return {
    session: base.session,
    verifiedProfile: base.verifiedProfile,
    logoutMessage: base.logoutMessage,
    identityCandidate: base.identityCandidate,
    switchingUser: base.switchingUser,
    identityNotice: base.identityNotice,
    credentialIssue: base.credentialIssue,
    logoutPending: base.logoutPending,
    closureInFlight: base.closureInFlight,
    logoutNotPersisted: base.logoutNotPersisted,
    credentialChanges$: base.credentialChanges$,
    login: vi.fn(base.login),
    rotateForAction: vi.fn(base.rotateForAction),
    me: vi.fn(base.me),
    verifySession: vi.fn(base.verifySession),
    getSessionId: vi.fn(base.getSessionId),
    getBinding: vi.fn(base.getBinding),
    isAuthenticated: vi.fn(base.isAuthenticated),
    getVerifiedActorId: vi.fn(base.getVerifiedActorId),
    requestCredential: vi.fn(base.requestCredential),
    handleRequestFailure: vi.fn(base.handleRequestFailure),
    resumeAfterUncertainWrite: vi.fn(base.resumeAfterUncertainWrite),
    requireVerification: vi.fn(base.requireVerification),
    logout: vi.fn(base.logout),
    signOut: vi.fn(base.signOut),
    discardCredential: vi.fn(base.discardCredential),
    loadCsrf: vi.fn(base.loadCsrf),
    resumeColdStart: vi.fn(base.resumeColdStart),
    continueAsCandidate: vi.fn(base.continueAsCandidate),
    switchUser: vi.fn(base.switchUser),
    cancelSwitch: vi.fn(base.cancelSwitch),
    retryLogout: vi.fn(base.retryLogout),
  };
}
