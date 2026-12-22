import '../../core/auth/testing/csrf-contract';
import { HttpInterceptorFn, provideHttpClient, withInterceptors, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting, TestRequest } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "../../core/auth/auth.service";
import { BOUND_AUTH_CREDENTIALS } from "../../core/auth/bound-auth-context";
import { jwtInterceptor } from "../../core/interceptors/jwt.interceptor";
import { OutboxEventResponse } from "./data/outbox.models";
import { Component, ChangeDetectionStrategy } from "@angular/core";
import { provideRouter } from "@angular/router";
import { RouterTestingHarness } from "@angular/router/testing";
import { OutboxEventDetailPageComponent } from "./outbox-event-detail-page.component";

const endpoint = "/api/v1/integrations/outbox-events";
const authPath = "/api/v1/auth/me";
const key = 'erp_pos_session:localhost';
const owner = "s9-synthetic-owner";
const otherOwner = "s9-synthetic-replacement";
const admin = { id: "qa-admin", username: "qa", email: "qa@example.invalid", roles: ["ADMIN"] };

function event(id = 71, status: OutboxEventResponse["status"] = "FAILED", retryCount = 1): OutboxEventResponse {
  return {
    id, eventType: "PRODUCT_UPDATED", aggregateType: "PRODUCT", aggregateId: String(id),
    payloadJson: JSON.stringify({ synthetic: id }), status, retryCount, lastError: null,
    createdAt: "2026-01-01T00:00:00Z", publishedAt: null,
  };
}

function assertOwner(request: TestRequest): void {
  expect(request.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId === TestBed.inject(AuthService).getSessionId()).toBe(true);
  expect(request.request.headers.get('X-Inktoy-Session') === owner).toBe(true);
}

@Component({ changeDetection: ChangeDetectionStrategy.Eager,
 template: "<p>Outside Outbox</p>" })
class OutsidePage {}

describe("S9 Outbox detail ownership", () => {
  let http: HttpTestingController;
  let router: RouterTestingHarness;
  let saved: string | null;
  let beforeWrite: (() => void) | undefined;

  beforeEach(async () => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, owner);
    beforeWrite = undefined;
    const edge: HttpInterceptorFn = (request, next) => {
      if (request.method === "POST") beforeWrite?.();
      return next(request);
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: "integraciones/eventos/:id", component: OutboxEventDetailPageComponent },
          { path: "outside", component: OutsidePage },
        ]),
        provideHttpClient(withXhr(), withInterceptors([edge, jwtInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    router = await RouterTestingHarness.create();
  });

  afterEach(async () => {
    await navigator.locks.request(key, () => {});
    try {
      http.verify();
    } finally {
      vi.restoreAllMocks();
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }
  });

  const go = (id: number | string) => router.navigateByUrl("/integraciones/eventos/" + id, OutboxEventDetailPageComponent);
  const byId = (id = 71) => http.expectOne({ method: "GET", url: endpoint + "/" + id });
  const noWrites = () => http.expectNone(request => request.method === "POST");
  const profile = (roles = ["ADMIN"]) => {
    const request = http.expectOne({ method: "GET", url: authPath });
    assertOwner(request);
    request.flush({ ...admin, roles });
  };
  const start = async () => {
    const page = await go(71);
    router.fixture.autoDetectChanges();
    profile();
    byId().flush(event());
    await router.fixture.whenStable();
    return page;
  };
  const retry = (page: OutboxEventDetailPageComponent, current = event()) => {
    page.retry();
    const check = byId(current.id);
    assertOwner(check);
    check.flush(current);
    profile();
    const request = http.expectOne({ method: "POST", url: endpoint + "/" + current.id + "/retry" });
    assertOwner(request);
    expect(request.request.body).toEqual({});
    return request;
  };

  it("uses the real Router to retire the event and its actions immediately on 71→72", async () => {
    const page = await start();
    const oldEvent = page.event!;
    expect(router.routeNativeElement?.textContent).toContain('"synthetic":71');
    const reused = await go(72);
    expect(reused).toBe(page);
    expect(page.event).toBeNull();
    expect(router.routeNativeElement?.textContent).not.toContain('"synthetic":71');
    expect(router.routeNativeElement?.textContent).not.toContain("Mark published");
    page.retry(oldEvent);
    page.markPublished();
    noWrites();
    const request = byId(72);
    assertOwner(request);
    request.flush(event(72, "PENDING"));
    expect(page.event?.id).toBe(72);
  });

  it("cancels old GETs when a reused route returns 71→72→71 and ignores invalid or mismatched IDs", async () => {
    const page = await go(71);
    profile();
    const first = byId();
    expect(await go(72)).toBe(page);
    const second = byId(72);
    expect(first.cancelled).toBe(true);
    expect(await go(71)).toBe(page);
    const latest = byId();
    expect(second.cancelled).toBe(true);
    latest.flush(event(71, "PENDING", 3));
    expect(page.event?.retryCount).toBe(3);
    await go("1.5");
    expect(page.event).toBeNull();
    expect(page.errorMessage).toContain("inválido");
    http.expectNone(request => request.url.startsWith(endpoint));
    await go(72);
    byId(72).flush(event(71));
    expect(page.event).toBeNull();
    expect(page.errorMessage).toContain("no corresponde");
    noWrites();
  });

  it("loads only the newest route after a slow profile and rejects a late response after credential replacement", async () => {
    const page = await go(71);
    await go(72);
    profile();
    http.expectNone(endpoint + "/71");
    const request = byId(72);
    localStorage.setItem(key, otherOwner);
    request.flush(event(72));
    expect(page.event).toBeNull();
    expect(page.canView).toBe(false);
    expect(page.permissionMessage).toContain("sesión");
    noWrites();
  });

  it("cancels verification on route change and cannot operate using a reference from the earlier route", async () => {
    const page = await start();
    const prior = page.event!;
    page.retry();
    byId().flush(event());
    const permission = http.expectOne(authPath);
    await go(72);
    expect(permission.cancelled).toBe(true);
    expect(page.resultUncertain).toBe(false);
    page.retry(prior);
    byId(72).flush(event(72));
    noWrites();
  });

  it("retires a dispatched write on route change, recalls its uncertainty on return and protects a later intention", async () => {
    const page = await start();
    const sent = retry(page);
    await go(72);
    expect(sent.cancelled).toBe(true);
    byId(72).flush(event(72, "PENDING"));
    const newWrite = retry(page, event(72, "PENDING"));
    expect(page.loading).toBe(true);
    page.markPublished();
    noWrites();
    newWrite.flush(event(72, "PUBLISHED", 2));
    expect(page.event?.id).toBe(72);
    await go(71);
    byId().flush(event(71, "FAILED", 2));
    expect(page.resultUncertain).toBe(true);
    expect(page.event?.retryCount).toBe(2);
    noWrites();
  });

  it("cancels a read and later permission check when leaving and initializes a fresh instance", async () => {
    const first = await go(71);
    profile();
    const pending = byId();
    await router.navigateByUrl("/outside", OutsidePage);
    expect(pending.cancelled).toBe(true);
    const next = await start();
    expect(next).not.toBe(first);
    next.retry();
    byId().flush(event());
    const permission = http.expectOne(authPath);
    await router.navigateByUrl("/outside", OutsidePage);
    expect(permission.cancelled).toBe(true);
    noWrites();
  });

  it("abandons an old error and busy state without affecting a later operation", async () => {
    const page = await start();
    const pending = retry(page);
    await go(72);
    expect(pending.cancelled).toBe(true);
    expect(page.loading).toBe(true);
    byId(72).flush(null, { status: 404, statusText: "Not Found" });
    expect(page.errorMessage).toBe("El recurso solicitado no existe.");
    await go(71);
    expect(page.loading).toBe(true);
    expect(page.errorMessage).toBe("");
    byId().flush(event(71, "PENDING"));
    expect(page.loading).toBe(false);
    expect(page.event?.status).toBe("PENDING");
  });

  it("rejects POST after a credential change between final validation and interceptor dispatch", async () => {
    const page = await start();
    page.retry();
    byId().flush(event());
    beforeWrite = () => localStorage.setItem(key, otherOwner);
    profile();
    noWrites();
    expect(page.event).toBeNull();
    expect(page.resultUncertain).toBe(false);
  });

  it.each(["timeout", "wrong ID", "uninterpretable", "empty"] as const)(
    "treats %s after dispatch as uncertain, queries once and never resends automatically",
    async scenario => {
      const page = await start();
      const sent = retry(page);
      if (scenario === "timeout") sent.flush(null, { status: 408, statusText: "Timeout" });
      if (scenario === "wrong ID") sent.flush(event(72, "PUBLISHED", 2));
      if (scenario === "uninterpretable") sent.flush({ id: 71, status: "UNKNOWN" });
      if (scenario === "empty") sent.flush(null);
      expect(page.event).toBeNull();
      expect(page.resultUncertain).toBe(true);
      expect(page.successMessage).toBe("");
      const recovery = byId();
      assertOwner(recovery);
      recovery.flush(event(71, "FAILED", 2));
      expect(page.event?.retryCount).toBe(2);
      expect(page.resultUncertain).toBe(true);
      noWrites();
    },
  );

  it("requires a successful state query and new explicit action after a failed recovery", async () => {
    let page = await start();
    retry(page).flush(null, { status: 408, statusText: "Synthetic timeout" });
    byId().flush(null, { status: 503, statusText: "Unavailable" });
    expect(TestBed.inject(AuthService).session().phase).toBe("reconnecting");
    page.markPublished();
    noWrites();
    await router.navigateByUrl("/outside");
    TestBed.inject(AuthService).requireVerification();
    page = await go(71);
    profile();
    byId().flush(event(71, "FAILED", 2));
    expect(page.resultUncertain).toBe(true);
    noWrites();
    page.markPublished();
    byId().flush(event(71, "FAILED", 2));
    profile();
    const mark = http.expectOne({ method: "POST", url: endpoint + "/71/mark-published" });
    assertOwner(mark);
    mark.flush(event(71, "PUBLISHED", 2));
    expect(page.successMessage).toContain("marcado como publicado");
    expect(page.resultUncertain).toBe(true);
    page.retry();
    noWrites();
  });

  it("bounds an unanswered POST and reconciles without replaying it", async () => {
    const page = await start();
    vi.useFakeTimers();
    try {
      const pending = retry(page);
      vi.advanceTimersByTime(20_000);
      expect(pending.cancelled).toBe(true);
      expect(page.resultUncertain).toBe(true);
      byId().flush(event(71, "FAILED", 2));
      expect(page.loading).toBe(false);
      expect(page.event?.retryCount).toBe(2);
      noWrites();
    } finally {
      vi.useRealTimers();
    }
  });

  it("retires the view on 403 without suggesting a resend", async () => {
    const page = await start();
    retry(page).flush(null, { status: 403, statusText: "Forbidden" });
    http.expectOne(r => r.url.endsWith("/auth/me")).flush(admin);
    expect(page.canView).toBe(false);
    expect(page.event).toBeNull();
    expect(page.resultUncertain).toBe(false);
    http.expectNone(request => request.url.startsWith(endpoint));
  });
});
