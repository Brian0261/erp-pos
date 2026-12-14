import { test as base, type Request } from "@playwright/test";
import { requireIsolatedQa } from "../guards/environment.guard";
import { assertNoWriteViolations, assessResponse, installNoWriteNetworkGuard, responseFacts, TransitionGuard, type BlockedRequestRecord, type ProbeVerdict } from "../guards/network-write.guard";
import { BARRIER_PORT, BarrierProxy } from "../helpers/barrier-proxy";

// SEC-SESSION-1D, gates H-1 and H-2. Chromium goes through the barrier proxy (the first hop observes, and where armed withholds,
// what the browser exchanges with the QA application). Same no-write network guard and response checks as the other QA specs,
// except for the rejections these scenarios provoke on purpose, which are only accepted from the authentication API.
export const BARRIER_USE = { launchOptions: { proxy: { server: `http://127.0.0.1:${BARRIER_PORT}` } } } as const;
/** Per-scenario tolerances. 403: an account with least privileges is refused by authorisation (not a write). reads: its pages ask for reads outside the allowlist, which the guard aborts in the browser. */
export const relaxed = { forbidden: false, reads: false };

export const test = base.extend<{ guarded: BlockedRequestRecord[]; transition: TransitionGuard; transitionProbe: { probe: (request: Request) => Promise<ProbeVerdict> } | undefined }, { barrier: BarrierProxy }>({
  // auto: Chromium is configured to go through the proxy, so it must be listening in every worker, also for tests that never use it.
  barrier: [async ({}, use) => { const proxy = new BarrierProxy(); await proxy.start(); try { await use(proxy); } finally { await proxy.stop(); } }, { scope: "worker", auto: true }],
  // SEC-HEADERS-1 T4: closed unless one scenario opens it (see TransitionGuard); the teardown of `guarded` records a window left open. `transitionProbe` is only
  // overridden by the negative controls of the safety project, never by a hypothesis.
  transitionProbe: [undefined, { option: true }],
  transition: async ({ context, transitionProbe }, use) => { await use(new TransitionGuard(context, transitionProbe?.probe)); },
  guarded: [async ({ context, transition }, use) => {
    const runId = requireIsolatedQa();
    const blocked: BlockedRequestRecord[] = [];
    await installNoWriteNetworkGuard(context, blocked);
    context.on("response", response => {
      const path = new URL(response.url()).pathname;
      if (!path.startsWith("/api/")) return;
      const authApi = path.startsWith("/api/v1/auth/");
      const tolerated = [...(authApi ? [401, 409, 503] : []), ...(relaxed.forbidden ? [403] : [])];
      const facts = responseFacts(context, response, path);
      const policy = { runId, rejected: [401, 403, 405, 409, 500, 502, 503], tolerated };
      // An answer to a request of an open transition window is judged by it (and only then); everything else is judged as ever.
      const claim = transition.claim(response, path);
      if (claim) { transition.judge(claim, response, facts, policy, blocked); return; }
      // The rule is the same as ever (isolation headers wrong or a rejected, untolerated status); the record now says which of them held.
      const rejected = assessResponse(facts, policy);
      if (rejected) blocked.push(rejected);
    });
    try { await use(blocked); } finally {
      await transition.finish(blocked);
      transition.dispose();
      assertNoWriteViolations(blocked.filter(entry => !(relaxed.reads && entry.reason === "QA_REQUEST_DENIED" && entry.method === "GET")));
    }
  }, { auto: true }],
});
export { expect } from "@playwright/test";
