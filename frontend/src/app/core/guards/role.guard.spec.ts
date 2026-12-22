import { HttpInterceptorFn, HttpRequest, provideHttpClient, withInterceptors, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting, TestRequest } from "@angular/common/http/testing";
import { Component, ChangeDetectionStrategy } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import {
  NavigationCancel, NavigationCancellationCode, NavigationStart, provideRouter, Router, RouterOutlet,
} from "@angular/router";
import { RouterTestingHarness } from "@angular/router/testing";
import { Observable, Subscription, tap } from "rxjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../auth/auth.service";
import { UserProfile } from "../auth/auth.models";
import { BOUND_AUTH_CREDENTIALS, BoundAuthSessionError } from "../auth/bound-auth-context";
import { jwtInterceptor } from "../interceptors/jwt.interceptor";
import { authGuard } from "./auth.guard";
import { roleGuard } from "./role.guard";

@Component({ imports: [RouterOutlet], changeDetection: ChangeDetectionStrategy.Eager,
 template: "<router-outlet />" })
class LayoutStub {}
@Component({ selector: "s1-dashboard", changeDetection: ChangeDetectionStrategy.Eager,
 template: "<p>Dashboard stub</p>" })
class DashboardStub {}
@Component({ selector: "s1-login", changeDetection: ChangeDetectionStrategy.Eager,
 template: "<p>Login stub</p>" })
class LoginStub {}
@Component({ selector: "s1-restricted", changeDetection: ChangeDetectionStrategy.Eager,
 template: "<p>Restricted stub</p>" })
class RestrictedStub {}
@Component({ selector: "s1-replacement", changeDetection: ChangeDetectionStrategy.Eager,
 template: "<p>Replacement stub</p>" })
class ReplacementStub {}
@Component({ selector: "s1-no-roles", changeDetection: ChangeDetectionStrategy.Eager,
 template: "<p>No roles stub</p>" })
class NoRolesStub {}

const storageKey = 'erp_pos_session:localhost';
const isProfile = (r: HttpRequest<unknown>) => r.method === "GET" && r.url.endsWith("/auth/me");
const profileWith = (roles: string[]): UserProfile => ({
  id: "synthetic-actor", username: "synthetic-user", email: "actor@example.invalid", roles,
});

describe("roleGuard session isolation", () => {
  let A: string;
  let B: string;
  let renewed: string;
  let saved: string | null;
  const known = new Map<string, string>();
  let auth: AuthService;
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let router: Router;
  let eventSub: Subscription;
  let starts: string[];
  let cancellations: NavigationCancel[];
  let trace: Array<{ boundToA: boolean; boundToB: boolean; frozen: boolean }>;
  let boundFailures: boolean[];
  let beforeDispatch: (() => void) | undefined;
  let requestReached: (() => void) | undefined;

  beforeEach(() => {
    known.clear();
    A = crypto.randomUUID();
    B = crypto.randomUUID();
    renewed = crypto.randomUUID();
    saved = localStorage.getItem(storageKey);
    setCredential(A);
    starts = [];
    cancellations = [];
    trace = [];
    boundFailures = [];
    beforeDispatch = undefined;
    requestReached = undefined;

    const observeBeforeJwt: HttpInterceptorFn = (request, next) => {
      if (!isProfile(request)) return next(request);
      const context = request.context.has(BOUND_AUTH_CREDENTIALS)
        ? request.context.get(BOUND_AUTH_CREDENTIALS) : null;
      trace.push({
        boundToA: context?.sessionId === known.get(A),
        boundToB: context?.sessionId === known.get(B),
        frozen: !!context && Object.isFrozen(context),
      });
      beforeDispatch?.();
      return new Observable(subscriber => {
        const transport = next(request).pipe(tap({ error: error => {
          boundFailures.push(error instanceof BoundAuthSessionError);
        }})).subscribe(subscriber);
        requestReached?.();
        return transport;
      });
    };

    TestBed.configureTestingModule({ providers: [
      provideRouter([
        { path: "login", component: LoginStub },
        { path: "", component: LayoutStub, canActivate: [authGuard], canActivateChild: [roleGuard],
          children: [
            { path: "dashboard", component: DashboardStub },
            { path: "restricted", component: RestrictedStub, data: { allowedRoles: ["ADMIN", "SUPERVISOR"] } },
            { path: "replacement", component: ReplacementStub, data: { allowedRoles: ["ALMACENERO"] } },
            { path: "empty-roles", component: NoRolesStub, data: { allowedRoles: [] } },
          ] },
      ]),
      provideHttpClient(withXhr(), withInterceptors([observeBeforeJwt, jwtInterceptor])),
      provideHttpClientTesting(),
    ] });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    eventSub = router.events.subscribe(event => {
      if (event instanceof NavigationStart) starts.push(event.url);
      if (event instanceof NavigationCancel) cancellations.push(event);
    });
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      eventSub.unsubscribe();
      vi.restoreAllMocks();
      TestBed.resetTestingModule();
      setCredential(saved);
    }
  });

  function setCredential(value: string | null) {
    if (value === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, value);
  }

  function credentialIs(expected: string | null) {
    expect(auth.getBinding()).toBe(expected);
  }

  async function mount(active = true) {
    harness = await RouterTestingHarness.create(active ? "/dashboard" : undefined);
    starts.length = 0;
    cancellations.length = 0;
  }

  async function begin(path = "/restricted", expectedCredential = A) {
    let reached!: () => void;
    const atInterceptor = new Promise<void>(resolve => { reached = resolve; });
    requestReached = reached;
    known.set(expectedCredential, auth.getSessionId()!);
    const navigation = router.navigateByUrl(path);
    const begun = await Promise.race([atInterceptor.then(() => true), navigation.then(() => false)]);
    requestReached = undefined;
    expect(begun).toBe(true);
    const request = http.expectOne(isProfile);
    expect(request.request.headers.get('X-Inktoy-Session') === expectedCredential).toBe(true);
    expect(request.request.body).toBeNull();
    return { request, navigation };
  }

  function fail(request: TestRequest, status: number) {
    if (status === 0) request.error(new ProgressEvent("error"));
    else request.flush(null, { status, statusText: "Synthetic profile failure" });
  }

  function show(url: string, content: string) {
    harness.detectChanges();
    expect(router.url).toBe(url);
    expect(harness.routeNativeElement?.textContent?.trim()).toBe(content);
  }

  function expectCancelledWithoutRedirect() {
    expect(starts).toEqual(["/restricted"]);
    expect(cancellations.map(event => event.code)).toEqual([NavigationCancellationCode.GuardRejected]);
    show("/dashboard", "Dashboard stub");
    http.expectNone(isProfile);
  }

  it("C5 discards a late permitted profile and leaves the active screen unchanged", async () => {
    await mount();
    const { request, navigation } = await begin();
    setCredential(B);
    request.flush(profileWith(["ADMIN"]));
    const allowed = await navigation;
    harness.detectChanges();
    expect({ allowed, url: router.url, rendered: harness.routeNativeElement?.textContent?.trim() })
      .toEqual({ allowed: false, url: "/dashboard", rendered: "Dashboard stub" });
    credentialIs(B);
    expectCancelledWithoutRedirect();
  });

  it("C6 preserves the new credential after a late 401", async () => {
    await mount();
    const logout = vi.spyOn(auth, "logout");
    const { request, navigation } = await begin();
    setCredential(B);
    fail(request, 401);
    await navigation;
    harness.detectChanges();
    expect({
      logoutCalls: logout.mock.calls.length,
      keptReplacement: localStorage.getItem(storageKey) === B,
      url: router.url,
      rendered: harness.routeNativeElement?.textContent?.trim(),
    }).toEqual({ logoutCalls: 0, keptReplacement: true, url: "/dashboard", rendered: "Dashboard stub" });
    expectCancelledWithoutRedirect();
  });

  it("pins the profile GET to the original immutable context and bearer header", async () => {
    await mount();
    const { request, navigation } = await begin();
    expect(trace).toEqual([{ boundToA: true, boundToB: false, frozen: true }]);
    request.flush(profileWith(["SUPERVISOR"]));
    expect(await navigation).toBe(true);
    show("/restricted", "Restricted stub");
    credentialIs(A);
  });

  it("rejects a change immediately before the JWT interceptor without transport or logout", async () => {
    await mount();
    const logout = vi.spyOn(auth, "logout");
    known.set(A, auth.getSessionId()!);
    beforeDispatch = () => setCredential(B);
    expect(await router.navigateByUrl("/restricted")).toBe(false);
    expect(trace).toEqual([{ boundToA: true, boundToB: false, frozen: true }]);
    http.expectNone(isProfile);
    expect(logout).not.toHaveBeenCalled();
    credentialIs(B);
    expectCancelledWithoutRedirect();
  });

  it("handles an unreadable token inside the interceptor without treating it as a current HTTP failure", async () => {
    await mount();
    const logout = vi.spyOn(auth, "logout");
    beforeDispatch = () => {
      vi.spyOn(auth, "requestCredential").mockImplementationOnce(() => { throw new Error("Storage temporarily blocked"); });
    };
    expect(await router.navigateByUrl("/restricted")).toBe(false);
    expect(boundFailures).toEqual([true]);
    expect(logout).not.toHaveBeenCalled();
    credentialIs(A);
    expectCancelledWithoutRedirect();
  });

  it("discards a late insufficient role and lets the next navigation verify the new credential", async () => {
    await mount();
    const old = await begin();
    setCredential(B);
    old.request.flush(profileWith(["ALMACENERO"]));
    expect(await old.navigation).toBe(false);
    expectCancelledWithoutRedirect();
    const next = await begin("/restricted", B);
    expect(trace.at(-1)?.boundToB).toBe(true);
    next.request.flush(profileWith(["ADMIN"]));
    expect(await next.navigation).toBe(true);
    credentialIs(B);
    show("/restricted", "Restricted stub");
  });

  it("requires a new decision after renewal for the same fixture user", async () => {
    await mount();
    const { request, navigation } = await begin();
    setCredential(renewed);
    request.flush(profileWith(["ADMIN"]));
    expect(await navigation).toBe(false);
    credentialIs(renewed);
    expectCancelledWithoutRedirect();
  });

  it.each([403, 500, 0])("preserves the current session on an obsolete error %i", async (status) => {
    await mount();
    const logout = vi.spyOn(auth, "logout");
    const { request, navigation } = await begin();
    setCredential(B);
    fail(request, status);
    expect(await navigation).toBe(false);
    credentialIs(B);
    expect(logout).not.toHaveBeenCalled();
    expectCancelledWithoutRedirect();
  });

  it.each(["success", "error"])("reaches login after logout during an outstanding %s", async result => {
    await mount();
    const logout = vi.spyOn(auth, "logout");
    const { request, navigation } = await begin();
    auth.logout();
    expect(request.cancelled).toBe(true);
    await navigation;
    expect(logout).toHaveBeenCalledTimes(1);
    credentialIs(null);
    show("/login", "Login stub");
    expect(starts).toEqual(["/restricted", "/login"]);
    http.expectNone(isProfile);
  });

  it.each(["success", "error"])("recovers the first navigation on obsolete %s without reusing the old decision", async result => {
    await mount(false);
    expect(router.lastSuccessfulNavigation()).toBeNull();
    expect(harness.routeNativeElement).toBeNull();
    const { request, navigation } = await begin();
    setCredential(B);
    if (result === "success") request.flush(profileWith(["ADMIN"]));
    else fail(request, 401);
    await navigation;
    show("/dashboard", "Dashboard stub");
    expect(starts).toEqual(["/restricted", "/dashboard"]);
    expect(cancellations.map(event => event.code)).toEqual([NavigationCancellationCode.Redirect]);
    credentialIs(B);
    http.expectNone(isProfile);
  });

  it("recovers the first navigation in login when the credential is lost", async () => {
    await mount(false);
    const { request, navigation } = await begin();
    setCredential(null);
    request.flush(profileWith(["ADMIN"]));
    await navigation;
    show("/login", "Login stub");
    expect(starts).toEqual(["/restricted", "/login"]);
    http.expectNone(isProfile);
  });

  it("cold start: a 401 while verifying lands in login with the session-ended notice", async () => {
    await mount(false);
    const logout = vi.spyOn(auth, "logout");
    const { request, navigation } = await begin();
    fail(request, 401);
    await navigation;
    show("/login", "Login stub");
    expect(logout.mock.calls.map(call => call[0])).toEqual(["ended"]);
    expect(router.lastSuccessfulNavigation()?.extras.state?.["sessionNotice"]).toBe("Tu sesión terminó. Vuelve a iniciar sesión.");
    expect(auth.getBinding()).toBeNull();
    // Local retirement only: a server 401 never triggers a remote logout.
    http.expectNone(r => r.url.endsWith("/auth/logout"));
  });

  it("cold start without a credential redirects to login without the ended notice", async () => {
    setCredential(null);
    await mount(false);
    await router.navigateByUrl("/restricted");
    show("/login", "Login stub");
    expect(router.lastSuccessfulNavigation()?.extras.state?.["sessionNotice"]).toBeUndefined();
  });

  it("cancels the outstanding HTTP request when a newer protected navigation replaces it", async () => {
    await mount();
    const logout = vi.spyOn(auth, "logout");
    const old = await begin();
    setCredential(B);
    const next = await begin("/replacement", B);
    expect(old.request.cancelled).toBe(true);
    expect(await old.navigation).toBe(false);
    expect(cancellations).toHaveLength(1);
    next.request.flush(profileWith(["ALMACENERO"]));
    expect(await next.navigation).toBe(true);
    show("/replacement", "Replacement stub");
    expect(starts).toEqual(["/restricted", "/replacement"]);
    credentialIs(B);
    expect(logout).not.toHaveBeenCalled();
  });

  it("retains the existing dashboard redirect for insufficient current roles", async () => {
    await mount(false);
    const { request, navigation } = await begin();
    request.flush(profileWith(["ALMACENERO"]));
    await navigation;
    show("/dashboard", "Dashboard stub");
    expect(starts).toEqual(["/restricted", "/dashboard"]);
    credentialIs(A);
    http.expectNone(isProfile);
  });

  it("allows missing and empty role lists without a profile GET", async () => {
    await mount(false);
    await harness.navigateByUrl("/dashboard");
    show("/dashboard", "Dashboard stub");
    await harness.navigateByUrl("/empty-roles");
    show("/empty-roles", "No roles stub");
    expect(trace).toHaveLength(0);
    credentialIs(A);
  });

  it("redirects to login without a credential", async () => {
    setCredential(null);
    await mount(false);
    await harness.navigateByUrl("/restricted");
    show("/login", "Login stub");
    expect(starts).toEqual(["/restricted", "/login"]);
    expect(trace).toHaveLength(0);
  });

  it("rejects a malformed credential even on the dashboard without reading a profile", async () => {
    setCredential(" " + A);
    await mount(false);
    const logout = vi.spyOn(auth, "logout");
    await harness.navigateByUrl("/dashboard");
    show("/login", "Login stub");
    expect(starts).toEqual(["/dashboard", "/login"]);
    expect(trace).toHaveLength(0);
    expect(logout).not.toHaveBeenCalled();
  });

  it("fails closed when the guard cannot read storage", async () => {
    await mount();
    vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => { throw new Error("Storage blocked"); });
    await harness.navigateByUrl("/restricted");
    show("/login", "Login stub");
    expect(trace).toHaveLength(0);
    expect(auth.session().phase).toBe("blocked");
  });

  it("does not decide with a profile when storage becomes unreadable at completion", async () => {
    await mount();
    const logout = vi.spyOn(auth, "logout");
    const { request, navigation } = await begin();
    vi.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => { throw new Error("Storage blocked"); });
    request.flush(profileWith(["ADMIN"]));
    await navigation;
    show("/login", "Login stub");
    expect(logout).not.toHaveBeenCalled();
    expect(auth.session().phase).toBe("blocked");
  });

  // Historical case identity. Assertions exercise the revised session lifecycle contract.
  it.each([401, 500, 0])("retains the current-session logout policy for error %i", async (status) => {
    await mount();
    const logout = vi.spyOn(auth, "logout");
    const { request, navigation } = await begin();
    fail(request, status);
    await navigation;
    if (status === 401) {
      show("/login", "Login stub");
      expect(starts).toEqual(["/restricted", "/login"]);
      expect(logout).toHaveBeenCalledTimes(1);
      credentialIs(null);
    } else {
      expectCancelledWithoutRedirect();
      expect(logout).not.toHaveBeenCalled();
      expect(auth.session().phase).toBe("reconnecting");
    }
  });

  it("redirects to login if storage prevents clearing the current credential", async () => {
    await mount();
    const { request, navigation } = await begin();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => { throw new Error("Storage blocked"); });
    fail(request, 401);
    await navigation;
    show("/login", "Login stub");
    expect(localStorage.getItem(storageKey)).toBe(A);
    expect(auth.getSessionId()).toBeNull();
    expect(starts).toEqual(["/restricted", "/login"]);
  });

  it("fails closed on a contract-invalid roles payload under the current credential", async () => {
    await mount();
    const { request, navigation } = await begin();
    request.flush({ ...profileWith([]), roles: null });
    await navigation;
    expectCancelledWithoutRedirect();
    expect(auth.session().phase).toBe("reconnecting");
  });

  it("observes a credential replaced by another same-origin document without subscribing to storage events", async () => {
    await mount();
    const { request, navigation } = await begin();
    const frame = document.createElement("iframe");
    document.body.append(frame);
    const storageEvent = new Promise<StorageEvent>(resolve => {
      window.addEventListener("storage", function onStorage(event) {
        if (event.key === storageKey) {
          window.removeEventListener("storage", onStorage);
          resolve(event);
        }
      });
    });
    try {
      frame.contentWindow!.localStorage.setItem(storageKey, B);
      request.flush(profileWith(["ADMIN"]));
      expect(await navigation).toBe(false);
      expect((await storageEvent).isTrusted).toBe(true);
      credentialIs(B);
      expectCancelledWithoutRedirect();
    } finally {
      frame.remove();
    }
  });
});
