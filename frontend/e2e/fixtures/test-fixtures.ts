import { test as base } from "@playwright/test";

import { requireIsolatedQa } from "../guards/environment.guard";
import { BlockedRequestRecord, installNoWriteNetworkGuard, assertNoWriteViolations, assessResponse, responseFacts } from "../guards/network-write.guard";

type Fixtures = {
  blockedRequests: BlockedRequestRecord[];
};

export const test = base.extend<Fixtures>({
  request: async ({}, _use) => { throw new Error("QA_INDEPENDENT_HTTP_CLIENT_FORBIDDEN"); },
  blockedRequests: [
    async ({ context }, use) => {
      const runId = requireIsolatedQa();
      const blockedRequests: BlockedRequestRecord[] = [];
      await installNoWriteNetworkGuard(context, blockedRequests);
      context.on("response", response => {
        if (!new URL(response.url()).pathname.startsWith("/api/")) return;
        // The anonymous cold-start probe of the login view answers 401 by design (no session in this browser).
        const anonymousProbe = new URL(response.url()).pathname === "/api/v1/auth/session" && response.status() === 401;
        // Same rule as ever (isolation headers wrong, or a rejected status other than the anonymous probe); the record says which held.
        const rejected = assessResponse(responseFacts(context, response, new URL(response.url()).pathname),
          { runId, rejected: [401, 403, 405, 500, 502, 503], tolerated: anonymousProbe ? [401] : [] });
        if (rejected) blockedRequests.push(rejected);
      });
      try { await use(blockedRequests); }
      finally { assertNoWriteViolations(blockedRequests); }
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
