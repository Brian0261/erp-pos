// Shared pure fail-closed policies; CommonJS also supports Playwright's TS loader.
const RUN_LABEL = 'inktoy.qa.run';
// Negative tests of the safety project (the runner fails if one is omitted, skipped or added without updating this number).
// 19 + 4 of SEC-HEADERS-1 T4 (guard diagnostics: rule preserved, safe bounded text, real guard, real isolation fixture)
// + 8 of the H-2 regression (contextual transitional 401: recognised inside its window, refused outside it, refused inside it for other statuses/wire/headers/writes,
// window preconditions, wire evidence of the cookie, per-tab traffic and dashboard readiness, the regression's facts, its static causal contract)
// + 4 of the logout synchronisation (the armed logout and the cookie deletion in either order, the causal negatives, the invalid-answer negatives, the cleanup of the waits)
// + 1 of the judgments (complete before the evidence is read, whichever probe ends first).
const SAFETY_TESTS = 36;
const assert = (condition, code) => { if (!condition) throw new Error(code); };

function rejectInherited(env) {
  for (const key of Object.keys(env)) {
    if (/^(E2E_|QA_|SPRING_|DB_|JWT_|BILLING_|APP_|AUTH_|PGHOST|PGPORT|PGDATABASE|PGUSER|PGPASSWORD|AWS_ACCESS_KEY|AWS_SECRET|AWS_SESSION)/i.test(key)
        || ['NODE_OPTIONS', 'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH'].includes(key))
      throw new Error('UNSAFE_INHERITED_CONFIGURATION:' + key);
  }
}

function verifyIdentity(data, expected, proxy = false) {
  assert(data.runId === expected.runId && data.database === expected.database && data.dbUser === expected.database
    && data.systemId === expected.systemId && data.markerMatched === true && data.ready === true
    && data.filter === 'enforced' && data.profile === 'e2e-qa' && data.pid === 1
    && (!proxy || data.proxyRunId === expected.runId), 'QA_RUNTIME_IDENTITY_REJECTED');
}

function verifyResults(report, mode = 'gate') {
  const tests = [];
  function walk(suites = []) { for (const suite of suites) { for (const spec of suite.specs ?? []) tests.push(...spec.tests.map(t => ({...t, title: spec.title}))); walk(suite.suites); } }
  walk(report.suites);
  assert(!report.errors?.length && tests.length > 0, 'QA_EMPTY_OR_INVALID_REPORT');
  assert(tests.every(t => t.status === 'expected' && t.results.length === 1 && t.results[0].status === 'passed'), 'QA_FAILED_OR_SKIPPED');
  if (mode === 'safety') assert(tests.length === SAFETY_TESTS, 'QA_SAFETY_TESTS_MISSING');
  if (mode === 'gate') {
    const required = tests.filter(t => ['public', 'session', 'authenticated'].includes(t.projectName));
    const titles = new Set([
      '@no-write login page loads without transactional requests',
      '@no-write authenticated POS shell loads without transactional requests',
      '@no-write authenticated POS interactions stop before transactional writes',
      '@no-write logout revokes the real session and the closed credential is rejected',
      '@no-write replacing the stored session revokes only the replaced real session',
    ]);
    assert(required.length === 5 && new Set(required.map(t => t.title)).size === 5
      && required.every(t => titles.has(t.title))
      && tests.filter(t => t.projectName === 'setup').length === 1 && tests.length === 6, 'QA_REQUIRED_TESTS_MISSING');
  }
  if (mode === 'hypotheses') {
    // SEC-SESSION-1D gates H-1 and H-2: exactly these browser hypotheses, once each, none skipped, retried or added silently.
    // SEC-HEADERS-1 T4 adds one: the H-2 regression (late logout answer during the dashboard's initialisation), 18 -> 19.
    const titles = new Set([
      '@no-write H-1 the real session cookie is host-only, Secure, HttpOnly and Strict, and it is sent only to the ERP host',
      '@no-write H-2(a) an abort before the headers never applies the cookie (100 of 100)',
      '@no-write H-2(b) with the headers released and the body held the cookie is applied and the bootstrap sees it (100 of 100)',
      '@no-write H-2(c) two responses released in reverse order: the last processed wins (100 of 100)',
      '@no-write H-2(d) an exclusive lock blocks the other tab until its owner closes or navigates away (100 of 100)',
      '@no-write H-2(d) a login still pending in one tab is cancelled when another tab installs its session, and its late answer is never applied',
      '@no-write H-2(e) destroying the login component does not abort the pending login, which still completes',
      '@no-write H-2 a lost login response leaves no cookie and no marker, the bootstrap reconciles, and a new login succeeds',
      '@no-write H-2 a lost logout response leaves the closure pending although the server revoked: only an explicit retry reconciles it',
      '@no-write H-2 a logout request lost before the server leaves a durable pending closure that survives a reload until an explicit retry',
      '@no-write H-2 a session replaced behind a tab\'s back is withdrawn from it and no identity is adopted silently',
      '@no-write H-2 storage that refuses to persist the marker never installs a session: the cookie exists, the tab adopts nothing and shows nothing protected',
      '@no-write H-2 a page restored from the back-forward cache after its session was closed in another tab withdraws its protected view',
      '@no-write H-1 hosts: the ERP session reaches neither the Storefront decoy nor an IP literal, over IPv4 and IPv6, and every host keeps its boundary',
      '@no-write H-2 a late logout answer deletes a newer session\'s cookie locally, never ends that session on the server, and leaves the browser anonymous (100 of 100)',
      '@no-write H-2 logout followed by a new login: the new session is untouched, the closed credential stays rejected, and a stale tab is withdrawn from its view',
      '@no-write H-2 a login in another tab while a logout is still unanswered survives it: the late answer deletes only the cookie, the stale view is withdrawn at the next verification',
      '@no-write H-2 regression: a late logout answer deletes the cookie while the new session\'s dashboard verification is answered but undelivered, its first reads leave without credential and are refused, and the stale view is withdrawn',
      '@no-write H-2 login and logout contend for the session lock across tabs: the login of another identity is never adopted, and the old answer never ends its session',
    ]);
    assert(tests.length === titles.size && new Set(tests.map(t => t.title)).size === titles.size
      && tests.every(t => t.projectName === 'hypotheses' && titles.has(t.title)), 'QA_HYPOTHESES_MISSING');
  }
  return tests.length;
}

function verifyContainer(info, runId, networkMode) {
  assert(info.Config.Labels?.[RUN_LABEL] === runId && info.HostConfig.NetworkMode === networkMode
    && !info.HostConfig.Privileged && info.HostConfig.ReadonlyRootfs === true
    && info.HostConfig.CapDrop?.includes('ALL') && info.HostConfig.SecurityOpt?.some(v => v.startsWith('no-new-privileges'))
    && !Object.keys(info.HostConfig.PortBindings ?? {}).length
    && !info.Mounts.some(m => m.Type === 'volume' || m.Destination.includes('docker.sock')), 'QA_CONTAINER_OWNERSHIP_REJECTED');
}
function verifyCleanup(failures) {
  assert(failures.length === 0, 'QA_CLEANUP_FAILED:' + failures.join(','));
}

module.exports = { rejectInherited, verifyIdentity, verifyResults, verifyContainer, verifyCleanup };
