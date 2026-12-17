import { inject } from "@angular/core";
import { ResolveFn } from "@angular/router";

import { FiscalIssuanceService, FiscalIssuanceState } from "./fiscal-issuance.service";

/**
 * Starts the capability read on entry into a screen that offers or hides integrated fiscal issuance (POS, sale detail and the
 * billing screens). It resolves immediately: the navigation never waits for it and never fails because of it (the screens stay
 * fail-closed until the answer arrives). It is NOT a shell-wide read: every other screen stays untouched.
 */
export const fiscalIssuanceResolver: ResolveFn<FiscalIssuanceState> = () => {
  const service = inject(FiscalIssuanceService);
  service.refresh();
  return service.state();
};
