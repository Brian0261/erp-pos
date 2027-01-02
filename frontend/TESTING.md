# Frontend testing

## Node and pnpm toolchain

Use Node `22.23.4` and native pnpm `12.19.0` for frontend commands.
`frontend/.nvmrc` declares the Node version. Select the existing toolchain
for the current Windows, WSL or Linux session before installing dependencies.

## pnpm lockfile validation (PNPM-2)

Download the native pnpm `12.19.0` archive for your platform from the
[official release](https://github.com/pnpm/pnpm/releases/tag/v12.19.0).
Verify its SHA-256 and signed build provenance before extracting it.

| Platform | Archive | SHA-256 |
| --- | --- | --- |
| Windows x64 | `pnpm-win32-x64.zip` | `1fa21198d4b9dfebabac985b6ab863bd4138d83ad07457d4eb0910cc2b3286c5` |
| Linux x64 glibc | `pnpm-linux-x64.tar.gz` | `bf37edf4e26c3b31c1cac42c769ffabcb9231e9bc728762aeb1ee86bc711684a` |
| Linux x64 musl | `pnpm-linux-x64-musl.tar.gz` | `b41d7b2d8f47187fdf9b3df170f984ffb02ef14bd27d353ccff704cef0d1af6e` |

```text
gh attestation verify <archive> --repo pnpm/pnpm --signer-workflow pnpm/pnpm/.github/workflows/release.yml --source-ref refs/tags/v12.19.0 --source-digest f4afab20988dc20b747e97c48388f901258d0fcb
```

Extract outside the repository and use the executable's absolute path.
Use `pnpm.exe` on Windows and the matching Linux executable on WSL or Linux.
Put the verified executable's directory first on the current session's PATH so
tools launched by pnpm use the same binary. Run the version checks from
`frontend` and proceed only with Node `v22.23.4` and pnpm `12.19.0`.

```text
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm peers check
pnpm run build
pnpm run test
pnpm exec playwright --version
```

Run `pnpm run start` to start the local Angular development server.

Use a clean checkout or a clean `node_modules` directory when switching from
an npm install. Keep native Windows and WSL/Linux installs separate. If a
version check fails, select the approved toolchain. If the frozen install fails,
compare the manifest and lockfile with the approved revision before continuing.
The local QA entry points are described in [ERP/POS E2E](e2e/README.md).

The committed [pnpm policy](pnpm-workspace.yaml) defines the isolated install,
the dependency build scripts that are explicitly denied, and the effective
pnpm override for Vite `7.3.8` preserved from SEC-DEP-1. The validated platforms
use the locked prebuilt native packages. Keep this policy and the frozen lockfile
when setting up a workstation; new dependency scripts or resolutions require
separate review.

## Docker builds (PNPM-4)

Use BuildKit on a linux/amd64 Docker engine and select linux/amd64 as the
target before building. For example, from the repository root:

```text
docker build --platform linux/amd64 -f frontend/Dockerfile frontend
```

The frontend build uses the approved musl release and the QA tools image uses
the glibc release. Both verify the archive and extracted executable before
running pnpm 12.19.0 with Node 22.23.4. The release archives are covered by the
upstream build attestation above. BuildKit caches downloads separately for
each libc and the install uses the committed frozen lockfile and workspace
policy. QA runners prepare their own contexts and use the verified host pnpm.
The frontend runtime receives the Angular static output and Nginx config.
The unchanged rolling Nginx tag can change the runtime image independently of
the frozen application dependencies.

## Angular unit tests

Install the locked Chromium locally with `pnpm run e2e:install`, then run `pnpm test`.
The Angular unit-test builder runs Vitest Browser Mode in Chromium headless,
with Zone.js, Angular TestBed and isolation by test file. The default is a
single run. Use `pnpm test --include=src/app/path/to/suite.spec.ts` for a focused
run, `pnpm exec ng test --watch` for an interactive run, and `pnpm test --coverage`
for V8 coverage under `coverage/erp-pos-frontend`. The reports include HTML,
JSON and LCOV. Compare coverage across runners by matched source regions.

The original P0/P1 billing-series baseline covered:

- fiscal billing-series ETag construction and response capture;
- `If-Match` on update, reactivate and deactivate;
- safe handling of `412` and `428`;
- separation from `400` and `409`;
- one mutation, one stale reload and no automatic retry.

## Build and focal E2E

```powershell
pnpm run build
pnpm run e2e:install
pnpm run e2e:billing-series:ci
pnpm run e2e:internal-note:ci
pnpm run e2e:focal:critical
pnpm run e2e:focal
pnpm run qa:selftest
node e2e/qa/qa-toolchain.mjs launch auth "<absolute-path-to-pnpm>"
node e2e/qa/qa-toolchain.mjs launch recovery "<absolute-path-to-pnpm>"
```

`e2e:billing-series:ci` is fully simulated through Playwright routing and runs
without retries, so an intermittent failure stays visible.
The controlled Auth gate creates its own disposable fixtures and fails when a
required case is skipped.

### Focal gate

`pnpm run e2e:focal:critical` and `pnpm run e2e:focal` run the mock-transport
specs listed in [`e2e/qa/focal-scenarios.mjs`](e2e/qa/focal-scenarios.mjs):
every `/api` call is intercepted in the browser, so they prove interface
behaviour (session ownership, uncertain writes, Zoneless notifications), not the
real HTTP contract or the database. Use the Auth and commercial gates above for those.

- The runner builds the production bundle into a directory it owns, serves
  exactly that build on a loopback port chosen by the operating system
  (`e2e/qa/static-serve.mjs`: GET and HEAD only, nothing outside the build, every
  `/api` request that reaches it is rejected and listed) and removes everything
  when it ends. It never reuses an earlier build, server or report.
- The configuration is [`playwright.focal.config.ts`](playwright.focal.config.ts):
  one worker, no retries, `forbidOnly`, a 30 s test and 5 s expectation budget.
  It refuses to run outside the runner.
- `e2e/qa/verify-playwright-report.mjs` accepts the report only if it holds the
  expected scenario identities (spec file plus full title) and every one passed on
  its first attempt: any missing, duplicated, extra, failed, skipped, flaky or
  retried scenario, a non-zero exit code or an empty selection is rejected.
  Totals are not compared against fixed numbers.
- `e2e:focal:critical` requires exactly the identities of `CRITICAL_SCENARIOS`
  and is the reference gate, the one GitHub Actions runs. `e2e:focal` requires
  exactly the identities of `FOCAL_SCENARIOS` (the critical ones included) and
  cannot be made green by excluding non-critical tests: a failing non-critical
  scenario is a finding with a root cause, not something to skip or retry. Any
  failure, skip, flaky test, retry, missing, substituted or extra identity, or
  non-zero exit code means the gate did not pass. The number of critical
  identities is whatever the inventory lists, not a fixed limit.
- `INKTOY_FOCAL_EVIDENCE_DIR` (absolute path, optional) makes the runner write
  `focal-evidence.json`, also when the gate fails. It is built from an allowlist
  of fields, not by cleaning free text: validated commit, event and run numbers;
  selection; verdict; a verifier code from a closed set (anything else is the
  generic runner failure); Playwright exit code and stats; per scenario the
  outcome, attempts, duration and a closed diagnostic category (`timeout`,
  `assertion`, `error`, `unspecified`, `none`); identities that are literal rows
  of the focal inventory (expected, missing, duplicated or known-but-unexpected);
  and only the number of unknown identities, listed as `unexpected-N`. It stores
  no error messages, traces, attachments, logs, environment, headers, URLs, paths
  or report text outside the inventory. It is best-effort diagnostic evidence,
  not a complete record (the failure detail is in the job log and reproduces
  with the same SHA), and neither writing nor publishing it can change the
  result of the gate.
- Run it on a host with network access. In a container with `--network none` the
  browser never emits `offline`/`online` events and the session-ownership
  reconnect scenario fails for the environment, not for the product.
- The conditions of back/forward cache scenarios are kept: the specs configure
  their own browser launch and the build is static.

`pnpm run qa:selftest` runs the self-tests of the QA verifiers (toolchain,
Maven diagnostics, recovery denials, Maven bootstrap, static server, report
verifier and focal evidence) and the static `tar` exposure control with
`node --test`. It needs neither Docker nor a browser.

`e2e/qa/tar-exposure.mjs` guards the npm package `tar` (not the system `tar`
command). Since Angular 22 the lockfile no longer resolves it, so any affected
`tar` that comes back fails with `CHAIN_NOT_EVALUATED`; the install and
production image restrictions stay in force. It also fails with
`VERSION_BELOW_FLOOR` when a package held by an override (`ws`) drops below its
corrected version. A failure names the file and the condition: undo the change,
or evaluate it and update the control in the same pull request. Removing or
correcting `tar` never fails. A pass is not a vulnerability scan.

GitHub Actions runs `pnpm run qa:selftest` and then `pnpm run e2e:focal:critical`
in the `frontend` job (see [CI order](#ci-order)). `pnpm run e2e:focal` is not part
of the pull-request CI: whether it is required for a change follows the
[impact matrix](../docs/ai/TASK_EXECUTION_PLAYBOOK.md#matriz-de-validacion-por-impacto),
which is cumulative (T1 focal, T2 early integration, T3 frozen candidate, T4 remote
CI). The remote run of a SHA is verified from its job log, not assumed.

## Session revocation gates (SEC-SESSION-1C)

Closing the session from the menu now revokes it on the server
(`POST /api/v1/auth/logout`), and so does signing in over a stored session (the
replaced credential is revoked with its own bearer). The gates keep their no-write
posture; the only network write added to any allowlist is that exact request.
Unit coverage: `auth.replacement.spec.ts` (new), `auth.signout.spec.ts` and
`layout.component.spec.ts`, with the real interceptor, synthetic credentials and
the Web Lock held from the test (no sleeps or retries).

- **Focal gate** (mock transport): every `/api` call, the logout included, is
  intercepted in the browser and recorded as an explicit request. Eight scenarios
  were added to `session-ownership.no-write.spec.ts` (confirmed close, late
  response that never touches a newer session, lost response reported as
  unconfirmed, 401 on verification ends the session without calling logout, cold
  start with a rejected credential lands on Login with the ended notice, signing
  in over a stored session revokes only the replaced credential, an unconfirmed
  replacement keeps the new session and shows the notice without retrying, and a
  close requested from a view whose identity changed in another tab leaves the new
  identity signed in); the confirmed close, the late response, the confirmed
  replacement and the stale close are critical. Inventories: critical 40 to 44, full 237 to 245.
  `pos-workspace.no-write.spec.ts` (UM-01) now asserts the single recorded
  revocation request and the «Sesión cerrada.» notice.
- **Auth gate** (real backend, ephemeral PostgreSQL): the guard allows only
  `POST` to exactly `/api/v1/auth/logout` (no query, no fragment, no trailing
  slash, no credentials in the URL, same origin). A new project `session` runs
  `@no-write logout revokes the real session and the closed credential is
  rejected`: it logs in with its own session (so the shared storage state is not
  revoked), closes it and replays the closed token with a Node `fetch`, expecting
  200 before and 401 after (the browser guard flags 401 responses, so the replay
  is not made from the page). Inventory: 5 scenarios plus setup (the fifth, `@no-write replacing the stored
  session revokes only the replaced real session`, signs in twice in the same
  browser and checks, with Node `fetch` and booleans so that no bearer is printed:
  the previous credential was valid, the new one differs, the revocation carried
  the replaced credential and answered 204, the previous one then answers 401, the
  new one 200 and an independent session of the same account 200; it then closes
  through the menu as before), and 15 safety
  tests (12 before, plus three covering the exact logout allowlist, real revocation scoped to the presented session, and 401 `invalid_token` for a
  correctly signed token without a session or in the former format).
  `safety-policy.cjs` requires the three projects and these titles.
- **Commercial gate** (recovery, real backend): two flows can now emit the exact
  logout POST (the user menu and the replacement of a stored session), so
  revocations are counted apart from commercial writes. `posts` still excludes
  login and logout, so every exact assertion on sales, operations, payments, cash,
  stock and documents is untouched. `guardContext` accepts the exact logout only
  when a scenario has claimed it first (`logout(page)` in
  `e2e/helpers/recovery-commercial.ts`); an unclaimed one is aborted and flagged
  `UNEXPECTED_REVOCATION`, a variant with query or userinfo stays
  `UNAPPROVED_POST`, and the `qa` fixture flags `REVOCATION_ACCOUNTING_MISMATCH` if
  a claimed revocation never fired or one was observed without a claim. For each
  claimed revocation the helper asserts, in memory, that it carried the bearer of
  the session that was closed and answered 204, then the 204, `no-store`, the
  landing on `/login` and the 401 replay as before. E2E 5 declares exactly two
  revocations (`expectRevocations(page, 2)`); no other scenario revokes (every
  Commercial scenario starts from an empty browser, so none replaces a session).
  Bearers are never written to reports or assertion messages. The backend side is
  unchanged (`RecoveryQaFilter.java:112-114`, variants in
  `RecoveryQaFilterTest.java:96-102`), and commercial state cannot change through
  the logout.
- `e2e/guards/dangerous-endpoints.ts` is unused and was not changed.
- **Provenance of the Commercial gate on this Windows host.** The runner reads
  Git only at `run-recovery.mjs` (`git rev-parse HEAD` and `git status`) to stamp
  `summary.revision`; the staged frontend, the backend jar and the image are built
  from the working-tree copy, never from Git. The short-root copy used locally
  (`C:\Users\USUARIO\iq\erp-pos`) is an older independent clone, so the default
  stamp showed its stale HEAD. An uncommitted candidate has no SHA of its own: the
  honest stamp is the baseline HEAD with `dirty: true`. To get it without touching
  any `.git`, launch the gate with `GIT_DIR` set to the real repository, `GIT_WORK_TREE`
  set to the copy and `GIT_OPTIONAL_LOCKS=0`, after verifying that the copy is
  byte-identical to the repository tree (excluding `.git`, `node_modules`,
  `target`, `dist`, caches and logs). CI is unaffected: `ci.yml` asserts
  `revision.commit == GITHUB_SHA` on a real checkout.

Unit tests: 1214 cases in 58 suites (1183 in 57 before the replacement correction, 1132 in 56
before SEC-SESSION-1C). New or extended: `auth.replacement.spec.ts` (new: exact revocation of
the replaced credential, no revocation for a rejected, lost, cancelled, ownership-lost or
storage-failed sign-in, the same bearer coming back, concurrent and consecutive replacements,
late 204/401/403/429/500/503/lost answers, the 10 s timeout, component destruction and no 401
recursion), `auth.signout.spec.ts` (stale view returns `'superseded'` and leaves the new
identity stored, verifiable and in use), `jwt.interceptor.spec.ts` (revocation context: exact
dispatch, 18 refused variants, no leakage, ordinary requests unaffected),
`login.component.spec.ts` (pending, confirmed, 401, 503, lost and quota
messages), `role.guard.spec.ts` and `layout.component.spec.ts`. Two historical
expectations changed on purpose and are documented in the change record: closing
from the menu now issues the revocation request, and the cold-start 401 case
shows the ended notice. Six historical specs that sign in over a stored credential
(`auth.service.spec.ts`, `session-ownership.spec.ts`, `transfers-page.component.spec.ts`,
`login.component.spec.ts`, `low-stock-report-page.component.spec.ts` and
`reports-dashboard-page.component.spec.ts`) now also assert and settle the revocation of
the replaced credential with its own bearer (`http.verify()` flagged the new open
request); none of their original assertions was removed or weakened, and the
`session-ownership.spec.ts` helper fails if a sign-in over a different credential does
not revoke exactly that credential.

Backend counterparts (`./mvnw test`): `SessionTokenCodecTest`,
`SessionSecurityConfigurationTest`, `SessionAdmissionServiceTest`,
`AuthSessionPostgresIntegrationTest`, `AuthSessionConcurrencyIntegrationTest`,
`AuthSessionStoreFailureIntegrationTest`, `AuthSessionTwoInstancesIntegrationTest`,
`AuthSessionMigrationTest`, `AuthHttpContractIntegrationTest`,
`AuthAuditLoggingIntegrationTest`, `SessionTouchDispatcherTest`,
`AuthSessionPoolExhaustionIntegrationTest` (test-only pool of 2 with a 1.5 s acquisition
timeout; it proves the fail-closed 503 and the recovery on release, not a 30 s wait: the
ordinary configuration keeps the HikariCP default of 30 s, which the test only asserts and
never waits out), `SessionCutoverSimulationIntegrationTest`
(synthetic keys, no real runbook) and the extended `E2eQaSafetyTest` and
`RecoveryQaFilterTest` (exact logout allowed, every variant denied).

## CI order

For full runs, GitHub Actions reads Node from `frontend/.nvmrc`. The frontend
and both QA jobs verify the native Linux x64 glibc pnpm archive, its SLSA
provenance and its executable before exposing `PNPM_BIN`. Each job installs
from the frozen lockfile into its own local store without a remote pnpm cache.

The shared [bootstrap action](../.github/actions/setup-inktoy-pnpm/action.yml)
uses `github.token` only to fetch attestations with the jobs' existing
`contents: read` permissions. CI requires GitHub CLI `2.102.0` or newer. The
archive/executable SHA-256 and SLSA checks remain independent of download
authentication, and credentials are removed before `gh attestation verify`.

The attestation API query permits at most three attempts within 300 seconds.
It respects valid `Retry-After` and quota-reset values and retries only
identified rate limits or selected transient HTTP/transport failures.
Unknown 403, 401/404, invalid JSON/bundles and failed provenance checks stop
the bootstrap. Inspect the sanitized HTTP diagnostics before requesting a
workflow retry; preserve verification and permissions when diagnosing a failure.
[CI-ATTEST-1 closure](https://github.com/Brian0261/erp-pos/pull/32#issuecomment-6966826480)
records real-runner token/SLSA validation and the remaining external
availability risk; it does not guarantee that every future request will succeed.

The frontend job then runs:

1. Install Chromium with `pnpm exec playwright install --with-deps chromium`
   after checking that the Playwright CLI is 1.61.1.
2. Run `pnpm test` once and verify the JSON report against the unit file inventory.
3. Run `pnpm run build`.
4. Reuse Chromium for the billing-series and internal-note Playwright jobs.
5. Run `pnpm run qa:selftest`, then `pnpm run e2e:focal:critical`, which builds
   its own production bundle (the `Build frontend` output is deliberately not
   reused, so the build that is tested is always the one the runner just made
   from this checkout). Neither step has `continue-on-error`, both run only when
   the classifier reports `full`, and each has a step timeout that only bounds a
   hang. The minimized `focal-evidence.json` is uploaded as an artifact kept for
   7 days after a pass or a failure; uploading it is not a gate.

A job that skips these steps because the classifier reported `docs_only` is the
only permitted omission. If the classifier fails or is missing, the job fails in
its first step.

The QA jobs invoke `qa-toolchain.mjs launch auth|recovery` with the verified
absolute pnpm path. Commercial CI requires schema v3 with pnpm on both the
host and the QA image. It checks the checkout commit (including the test
merge commit for a PR), lockfile and observed Docker browser image before
accepting the result. The historical v1, v2 and v3 evidence remains readable.
