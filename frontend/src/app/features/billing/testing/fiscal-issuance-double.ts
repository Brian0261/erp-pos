import { computed, signal, type Provider } from "@angular/core";
import { HttpTestingController } from "@angular/common/http/testing";
import { of } from "rxjs";

import { FiscalIssuanceService, type FiscalIssuanceState } from "../data/fiscal-issuance.service";

/**
 * Test double of the fiscal issuance capability (COMM-RECOVERY-2). `SIMULATION` reproduces the `local`/`qa` deployments the
 * historical fiscal-flow specs describe; `DISABLED` and `UNKNOWN` are the preproduction/production and not-yet-known cases.
 * Independent per call: nothing is shared between tests.
 */
export function createFiscalIssuanceDouble(initial: FiscalIssuanceState = "SIMULATION") {
  const state = signal<FiscalIssuanceState>(initial);
  return {
    state: state.asReadonly(),
    integratedIssuanceAvailable: computed(() => state() === "SIMULATION"),
    load: () => of(state()),
    refresh: () => undefined,
    reset: () => state.set("UNKNOWN"),
    set: (next: FiscalIssuanceState) => state.set(next),
  };
}

export function fiscalIssuanceProvider(initial: FiscalIssuanceState = "SIMULATION"): Provider {
  return { provide: FiscalIssuanceService, useValue: createFiscalIssuanceDouble(initial) };
}

/** The authenticated shell starts one capability read per entry; specs that mount the real routes acknowledge it. */
export function acknowledgeFiscalCapabilityRead(http: HttpTestingController, mode: "SIMULATION" | "DISABLED" = "DISABLED"): void {
  for (const request of http.match(candidate => candidate.url.endsWith("/billing/issuance-status"))) request.flush({ mode });
}
