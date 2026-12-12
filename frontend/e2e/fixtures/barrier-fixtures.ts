import { test as base } from "@playwright/test";
import { requireIsolatedQa } from "../guards/environment.guard";
import { assertNoWriteViolations, installNoWriteNetworkGuard, type BlockedRequestRecord } from "../guards/network-write.guard";
import { BARRIER_PORT, BarrierProxy } from "../helpers/barrier-proxy";

// SEC-SESSION-1D, gates H-1 and H-2. Chromium goes through the barrier proxy (the first hop observes, and where armed withholds,
// what the browser exchanges with the QA application). Same no-write network guard and response checks as the other QA specs,
// except for the rejections these scenarios provoke on purpose, which are only accepted from the authentication API.
export const BARRIER_USE = { launchOptions: { proxy: { server: `http://127.0.0.1:${BARRIER_PORT}` } } } as const;
/** Per-scenario tolerances. 403: an account with least privileges is refused by authorisation (not a write). reads: its pages ask for reads outside the allowlist, which the guard aborts in the browser. */
export const relaxed = { forbidden: false, reads: false };

export const test = base.extend<{ guarded: BlockedRequestRecord[] }, { barrier: BarrierProxy }>({
  // auto: Chromium is configured to go through the proxy, so it must be listening in every worker, also for tests that never use it.
  barrier: [async ({}, use) => { const proxy = new BarrierProxy(); await proxy.start(); try { await use(proxy); } finally { await proxy.stop(); } }, { scope: "worker", auto: true }],
  guarded: [async ({ context }, use) => {
    const runId = requireIsolatedQa();
    const blocked: BlockedRequestRecord[] = [];
    await installNoWriteNetworkGuard(context, blocked);
    context.on("response", response => {
      const path = new URL(response.url()).pathname;
      if (!path.startsWith("/api/")) return;
      const authApi = path.startsWith("/api/v1/auth/");
      const tolerated = [...(authApi ? [401, 409, 503] : []), ...(relaxed.forbidden ? [403] : [])];
      if (response.headers()["x-qa-run-id"] !== runId || response.headers()["x-qa-no-write"] !== "enforced"
          || ([401, 403, 405, 409, 500, 502, 503].includes(response.status()) && !tolerated.includes(response.status()))) {
        blocked.push({ method: "RESPONSE", path, reason: "QA_RESPONSE_REJECTED" });
      }
    });
    try { await use(blocked); } finally {
      assertNoWriteViolations(blocked.filter(entry => !(relaxed.reads && entry.reason === "QA_REQUEST_DENIED" && entry.method === "GET")));
    }
  }, { auto: true }],
});
export { expect } from "@playwright/test";
