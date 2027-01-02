import '../../core/auth/testing/csrf-contract';
import { HttpInterceptorFn, provideHttpClient, withInterceptors, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting, TestRequest } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthService } from "../../core/auth/auth.service";
import { BOUND_AUTH_CREDENTIALS } from "../../core/auth/bound-auth-context";
import { jwtInterceptor } from "../../core/interceptors/jwt.interceptor";
import { OutboxEventResponse } from "./data/outbox.models";
import { ComponentFixture } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { userEvent } from "vitest/browser";
import { OutboxEventsPageComponent } from "./outbox-events-page.component";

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

describe("S9 Outbox list ownership", () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<OutboxEventsPageComponent>;
  let page: OutboxEventsPageComponent;
  let saved: string | null;
  let beforeWrite: (() => void) | undefined;

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, owner);
    beforeWrite = undefined;
    const edge: HttpInterceptorFn = (request, next) => {
      if (request.method === "POST") beforeWrite?.();
      return next(request);
    };
    TestBed.configureTestingModule({
      imports: [OutboxEventsPageComponent],
      providers: [provideRouter([]), provideHttpClient(withXhr(), withInterceptors([edge, jwtInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(OutboxEventsPageComponent);
    page = fixture.componentInstance;
  });

  afterEach(async () => {
    await navigator.locks.request(key, () => {});
    try {
      http.verify();
    } finally {
      fixture.destroy();
      vi.restoreAllMocks();
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }
  });

  const noWrites = () => http.expectNone(request => request.method === "POST");
  const listGet = () => http.expectOne(request => request.method === "GET" && request.url === endpoint);
  const byId = (id = 71) => http.expectOne({ method: "GET", url: endpoint + "/" + id });
  const profile = (roles = ["ADMIN"]) => {
    const request = http.expectOne({ method: "GET", url: authPath });
    assertOwner(request);
    request.flush({ ...admin, roles });
  };
  const start = (rows = [event(), event(72, "PENDING")]) => {
    fixture.detectChanges();
    profile();
    const request = listGet();
    assertOwner(request);
    request.flush(rows);
    fixture.detectChanges();
  };
  const reopen = (rows = [event(), event(72, "PENDING")]) => {
    const auth = TestBed.inject(AuthService);
    expect(auth.session().phase).toBe("reconnecting");
    fixture.destroy();
    auth.requireVerification();
    fixture = TestBed.createComponent(OutboxEventsPageComponent);
    page = fixture.componentInstance;
    start(rows);
  };

  const post = (action = "retry", id = 71) => {
    const request = http.expectOne({ method: "POST", url: endpoint + "/" + id + "/" + action });
    assertOwner(request);
    expect(request.request.body).toEqual({});
    return request;
  };
  const checkCurrent = (current = event()) => {
    const request = byId(current.id);
    assertOwner(request);
    request.flush(current);
  };

  it("shows only ADMIN data and rejects handlers without a visible eligible row", () => {
    fixture.detectChanges();
    profile(["SUPERVISOR"]);
    expect(page.canView).toBe(false);
    expect(page.permissionMessage).toContain("No tienes permisos");
    page.retry(event());
    page.applyFilters();
    http.expectNone(request => request.url.startsWith(endpoint));
  });

  it("retires an old profile before opening the list", () => {
    fixture.detectChanges();
    const request = http.expectOne(authPath);
    localStorage.setItem(key, otherOwner);
    request.flush(admin);
    expect(page.canView).toBe(false);
    expect(page.permissionMessage).toContain("sesión");
    http.expectNone(request => request.url.startsWith(endpoint));
  });

  it("rejects missing credentials and unreadable storage", () => {
    vi.spyOn(TestBed.inject(AuthService), "getSessionId").mockImplementation(() => { throw new Error("unreadable"); });
    fixture.detectChanges();
    expect(page.permissionMessage).toContain("No se pudo validar la sesión");
    http.expectNone(authPath);
    noWrites();
  });

  it("cancels superseded filter requests and keeps applied filters distinct from edits", () => {
    start();
    const oldRow = page.events[0];
    page.filtersForm.setValue({ status: "PENDING", eventType: "" });
    page.applyFilters();
    const old = listGet();
    expect(old.request.params.get("status")).toBe("PENDING");
    page.filtersForm.setValue({ status: "FAILED", eventType: "PRODUCT_UPDATED" });
    page.applyFilters();
    const current = listGet();
    expect(old.cancelled).toBe(true);
    expect(current.request.params.get("status")).toBe("FAILED");
    expect(current.request.params.get("eventType")).toBe("PRODUCT_UPDATED");
    expect(page.events).toEqual([]);
    page.filtersForm.patchValue({ status: "PENDING" });
    current.flush([event(), event(72, "PENDING")]);
    expect(page.countByStatus("FAILED")).toBe(1);
    expect(page.countByStatus("PENDING")).toBe(0);
    page.retry(oldRow);
    http.expectNone(endpoint + "/71");
    noWrites();
    page.clearFilters();
    const cleared = listGet();
    expect(cleared.request.params.keys()).toEqual([]);
    cleared.flush([event(), event(72, "PENDING")]);
    expect(page.events.map(row => row.id)).toEqual([71, 72]);
  });

  it("discards a list response from a replaced credential and skips later reloading", () => {
    fixture.detectChanges();
    profile();
    const pending = listGet();
    localStorage.setItem(key, otherOwner);
    pending.flush([event()]);
    expect(page.canView).toBe(false);
    expect(page.events).toEqual([]);
    expect(page.loading).toBe(false);
    page.clearFilters();
    http.expectNone(endpoint);
  });

  it.each(["logout", "cross-document change"])("clears rows and cancels verification on %s", mode => {
    start();
    page.retry(page.events[0]);
    const current = byId();
    if (mode === "logout") {
      TestBed.inject(AuthService).logout();
      page.checkSession();
    } else {
      window.dispatchEvent(new StorageEvent("storage", {
        key, storageArea: localStorage, oldValue: owner, newValue: otherOwner,
      }));
    }
    expect(current.cancelled).toBe(true);
    expect(page.events).toEqual([]);
    expect(page.canView).toBe(false);
    expect(page.loading).toBe(false);
    noWrites();
  });

  it("keeps an intention from A from reaching transport with B", () => {
    start();
    page.retry(page.events[0]);
    checkCurrent();
    const originalProfile = http.expectOne({ method: "GET", url: authPath });
    assertOwner(originalProfile);
    localStorage.setItem(key, otherOwner);
    originalProfile.flush(admin);
    expect(page.events).toEqual([]);
    noWrites();
  });

  it("rechecks ADMIN at dispatch and withdraws the list after permission loss", () => {
    start();
    page.retry(page.events[0]);
    checkCurrent();
    profile([]);
    expect(page.canView).toBe(false);
    expect(page.events).toEqual([]);
    noWrites();
  });

  it("keeps the bound credential through the interceptor edge", () => {
    start();
    page.retry(page.events[0]);
    checkCurrent();
    beforeWrite = () => localStorage.setItem(key, otherOwner);
    profile();
    noWrites();
    expect(page.permissionMessage).toContain("sesión");
  });

  it("blocks repeated handlers, keyboard repeats and an overlapping action while preserving valid subsequent writes", async () => {
    start();
    const button = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll("button"))
      .find(element => element.textContent?.trim() === "Retry")!;
    await userEvent.click((fixture.nativeElement as HTMLElement).querySelector("h1")!);
    button.focus();
    await userEvent.keyboard("{Enter}");
    page.retry(page.events[0]);
    page.markPublished(page.events[1]);
    checkCurrent();
    profile();
    const submitted = post();
    page.retry(page.events[0]);
    page.markPublished(page.events[1]);
    noWrites();
    submitted.flush({ ...event(71, "FAILED", 2), lastError: "Fallo sintético" });
    expect(page.errorMessage).toContain("FAILED");
    expect(page.errorMessage).toContain("Fallo sintético");
    expect(page.successMessage).toBe("");
    expect(page.events[0].retryCount).toBe(2);
    page.markPublished(page.events[1]);
    checkCurrent(event(72, "PENDING"));
    profile();
    post("mark-published", 72).flush(event(72, "PUBLISHED"));
    expect(page.successMessage).toBe("Evento #72 marcado como publicado.");
    expect(page.countByStatus("PUBLISHED")).toBe(1);
    page.retry(page.events[1]);
    http.expectNone(endpoint + "/72");
    noWrites();
  });

  it("updates rows and KPIs when a Retry returns PUBLISHED outside the applied filter", () => {
    start();
    page.filtersForm.patchValue({ status: "FAILED" });
    page.applyFilters();
    listGet().flush([event()]);
    page.filtersForm.patchValue({ status: "PUBLISHED" });
    page.retry(page.events[0]);
    checkCurrent();
    profile();
    post().flush(event(71, "PUBLISHED", 2));
    expect(page.successMessage).toContain("PUBLISHED");
    expect(page.events).toEqual([]);
    expect(page.countByStatus("FAILED")).toBe(0);
    expect(page.countByStatus("PUBLISHED")).toBe(0);
    http.expectNone(endpoint);
  });

  it("requires a new click when the server event changed and rejects a mismatched preflight ID", () => {
    start();
    page.retry(page.events[0]);
    checkCurrent(event(71, "FAILED", 2));
    expect(page.events[0].retryCount).toBe(2);
    expect(page.errorMessage).toContain("El evento cambió");
    expect(page.uncertaintyMessage).toBe("");
    page.retry(page.events[0]);
    byId().flush(event(72));
    expect(page.events.map(row => row.id)).toEqual([72]);
    expect(page.errorMessage).toContain("identidad");
    noWrites();
  });

  it("reconciles the right ID after a lost response and keeps the warning through a different action and success", () => {
    start();
    page.retry(page.events[0]);
    checkCurrent();
    profile();
    post().error(new ProgressEvent("error"));
    noWrites();
    http.expectNone(endpoint + "/71");
    reopen([event(71, "FAILED", 2), event(72, "PENDING")]);
    expect(page.uncertaintyMessage).toContain("#71");
    expect(page.uncertaintyMessage).toContain("no identifica");
    const row = page.events.find(value => value.id === 71)!;
    page.markPublished(row);
    checkCurrent(event(71, "FAILED", 2));
    profile();
    post("mark-published").flush(event(71, "PUBLISHED", 2));
    expect(page.uncertaintyMessage).toContain("#71");
    noWrites();
  });

  it("allows another event after a failed recovery and requires a fresh row before deciding on the same ID", () => {
    start();
    const stale = page.events[0];
    page.retry(stale);
    checkCurrent();
    profile();
    post().flush(null, { status: 408, statusText: "Synthetic timeout" });
    byId().flush(null, { status: 503, statusText: "Unavailable" });
    expect(TestBed.inject(AuthService).session().phase).toBe("reconnecting");
    noWrites();
    reopen([event(72, "PENDING")]);
    page.markPublished(stale);
    http.expectNone(endpoint + "/71");
    noWrites();
    page.retry(page.events[0]);
    checkCurrent(event(72, "PENDING"));
    profile();
    post("retry", 72).flush(event(72, "PUBLISHED", 1));
    expect(page.uncertaintyMessage).toContain("#71");
    page.applyFilters();
    listGet().flush([event(), event(72, "PUBLISHED", 1)]);
    expect(page.isUncertain(71)).toBe(true);
    expect(page.canActOn(page.events[0])).toBe(true);
    noWrites();
  });

  it("retains ownership on a late write and never reconciles under another credential", () => {
    start();
    page.retry(page.events[0]);
    checkCurrent();
    profile();
    const sent = post();
    localStorage.setItem(key, otherOwner);
    sent.flush(event(71, "PUBLISHED", 2));
    expect(page.events).toEqual([]);
    expect(page.successMessage).toBe("");
    http.expectNone(request => request.url.startsWith(endpoint));
  });
});
