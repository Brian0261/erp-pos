import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fiscalIssuanceResolver } from "./fiscal-issuance.resolver";
import { FiscalIssuanceService } from "./fiscal-issuance.service";

const status = (request: { url: string }) => request.url.endsWith("/billing/issuance-status");

describe("COMM-RECOVERY-2 fiscal issuance capability (frontend)", () => {
  let http: HttpTestingController;
  let service: FiscalIssuanceService;
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideHttpClient(withXhr()), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(FiscalIssuanceService);
  });
  afterEach(() => { try { http.verify(); } finally { vi.useRealTimers(); TestBed.resetTestingModule(); } });

  it("starts unknown and unavailable: nothing is offered before the backend answers", () => {
    expect(service.state()).toBe("UNKNOWN");
    expect(service.integratedIssuanceAvailable()).toBe(false);
  });

  it("offers integrated issuance only for an explicit SIMULATION", () => {
    service.refresh();
    http.expectOne(status).flush({ mode: "SIMULATION" });
    expect(service.state()).toBe("SIMULATION");
    expect(service.integratedIssuanceAvailable()).toBe(true);
  });

  it("keeps DISABLED unavailable", () => {
    service.refresh();
    http.expectOne(status).flush({ mode: "DISABLED" });
    expect(service.state()).toBe("DISABLED");
    expect(service.integratedIssuanceAvailable()).toBe(false);
  });

  it.each([null, "SIMULATION", 7, [], {}, { mode: "simulation" }, { mode: "PROD" }, { mode: 1 }, { mode: null }])(
    "treats the malformed answer %j as unknown", body => {
      service.refresh();
      http.expectOne(status).flush(body);
      expect(service.state()).toBe("UNKNOWN");
      expect(service.integratedIssuanceAvailable()).toBe(false);
    });

  it.each([401, 403, 404, 500, 503])("treats HTTP %i as unknown and never as simulation", code => {
    service.refresh();
    http.expectOne(status).flush(null, { status: code, statusText: "Synthetic" });
    expect(service.state()).toBe("UNKNOWN");
  });

  it("falls back to unknown after a previous SIMULATION when a later read fails or the answer changes", () => {
    service.refresh();
    http.expectOne(status).flush({ mode: "SIMULATION" });
    service.refresh();
    http.expectOne(status).error(new ProgressEvent("error"));
    expect(service.state()).toBe("UNKNOWN");
    service.refresh();
    http.expectOne(status).flush({ mode: "DISABLED" });
    expect(service.state()).toBe("DISABLED");
  });

  it("gives up on a read that never answers without enabling anything", () => {
    vi.useFakeTimers();
    service.refresh();
    const request = http.expectOne(status);
    vi.advanceTimersByTime(4001);
    expect(service.state()).toBe("UNKNOWN");
    expect(request.cancelled).toBe(true);
  });

  it("reuses a read already in flight instead of stacking requests", () => {
    service.refresh();
    service.refresh();
    http.expectOne(status).flush({ mode: "DISABLED" });
  });

  it("goes back to unknown on reset", () => {
    service.refresh();
    http.expectOne(status).flush({ mode: "SIMULATION" });
    service.reset();
    expect(service.integratedIssuanceAvailable()).toBe(false);
  });

  it("starts the read from the route resolver without waiting for it", () => {
    const result = TestBed.runInInjectionContext(() => fiscalIssuanceResolver({} as never, {} as never));
    expect(result).toBe("UNKNOWN");
    http.expectOne(status).flush({ mode: "DISABLED" });
    expect(service.state()).toBe("DISABLED");
  });
});
