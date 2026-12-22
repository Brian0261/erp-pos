import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BOUND_AUTH_CREDENTIALS, createBoundAuthContext } from "../../../core/auth/bound-auth-context";
import { OutboxService } from "./outbox.service";

describe("S9 Outbox HTTP contract", () => {
  const endpoint = "/api/v1/integrations/outbox-events";
  let service: OutboxService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting()] });
    service = TestBed.inject(OutboxService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("preserves optional context for existing callers and query parameter names", () => {
    service.list().subscribe();
    const list = http.expectOne({ method: "GET", url: endpoint });
    expect(list.request.context.has(BOUND_AUTH_CREDENTIALS)).toBe(false);
    expect(list.request.params.keys()).toEqual([]);
    list.flush([]);

    const context = createBoundAuthContext("synthetic-owner");
    service.list({ status: "FAILED", eventType: "PRODUCT_UPDATED" }, context).subscribe();
    const filtered = http.expectOne(request => request.method === "GET" && request.url === endpoint);
    expect(filtered.request.params.get("status")).toBe("FAILED");
    expect(filtered.request.params.get("eventType")).toBe("PRODUCT_UPDATED");
    expect(filtered.request.context === context).toBe(true);
    filtered.flush([]);
  });

  it.each(["getById", "markPublished", "retry"] as const)("keeps endpoint, body, context and response for %s", method => {
    const context = createBoundAuthContext("synthetic-owner");
    const id = 71;
    const response = { id, status: "FAILED", retryCount: 4 };
    let actual: unknown;
    service[method](id, context).subscribe(value => actual = value);
    const suffix = method === "getById" ? "" : method === "retry" ? "/retry" : "/mark-published";
    const request = http.expectOne({ url: endpoint + "/" + id + suffix, method: method === "getById" ? "GET" : "POST" });
    expect(request.request.context === context).toBe(true);
    expect(request.request.body).toEqual(method === "getById" ? null : {});
    request.flush(response);
    expect(actual).toEqual(response);
  });
});
