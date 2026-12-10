import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { FOCAL_EVIDENCE_FILE, KNOWN_CODES, buildFocalEvidence, writeFocalEvidence } from './focal-evidence.mjs';
import { CRITICAL_SCENARIOS, FOCAL_SCENARIOS, TITLE_SEPARATOR, scenarioKey } from './focal-scenarios.mjs';
import { FocalReportError, validateFocalReport } from './verify-playwright-report.mjs';

const passed = () => ({ status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 0, duration: 12.4, errors: [] }] });

/** Same shape as the verifier tests: `[file, "describe › … › title"]` rows become a Playwright JSON report. */
function reportOf(rows, { test = () => passed(), stats } = {}) {
  const files = new Map();
  for (const [file, identity] of rows) {
    const parts = identity.split(TITLE_SEPARATOR);
    if (!files.has(file)) files.set(file, { title: file, file, specs: [], suites: [] });
    let suite = files.get(file);
    for (const name of parts.slice(0, -1)) {
      let child = suite.suites.find(candidate => candidate.title === name);
      if (!child) { child = { title: name, file, specs: [], suites: [] }; suite.suites.push(child); }
      suite = child;
    }
    suite.specs.push({ title: parts.at(-1), file, tests: [test(file, identity)] });
  }
  return { suites: [...files.values()], errors: [], stats: stats ?? { expected: rows.length, unexpected: 0, flaky: 0, skipped: 0 } };
}

const SHA = 'a'.repeat(40);
const KEYS = CRITICAL_SCENARIOS.map(([file, title]) => scenarioKey(file, title));
const accept = report => { validateFocalReport(report, { exitCode: 0, selection: 'critical' }); return { passed: true }; };
const reject = (report, exitCode = 0, selection = 'critical') => {
  try { validateFocalReport(report, { exitCode, selection }); } catch (error) { return { passed: false, error }; }
  assert.fail('the verifier accepted a report that must be rejected');
};
const build = (extra = {}) => buildFocalEvidence({ selection: 'critical', nodeVersion: 'v22.23.4', exitCode: 0, timings: { buildMs: 12000, testsMs: 24000, totalMs: 37000 }, ...extra });

// Synthetic only: none of these is a real credential, address or file.
const SENSITIVE = [
  'password=Demo-1234', 'Authorization: Basic ZGVtbzpwYXNz', 'Cookie: session=demo123', 'client@example.invalid',
  'https://example.invalid?token=demo123', '/secret.txt', 'api_key=demo-test-123',
];
const assertNoSensitive = (value, label) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  for (const item of SENSITIVE) assert.ok(!text.includes(item), `${label}: leaked ${item}`);
};
const failing = (message, { via = 'error' } = {}) => ({
  status: 'unexpected', expectedStatus: 'passed',
  results: [{ status: 'failed', retry: 0, duration: 31, errors: via === 'errors' ? [{ message }] : [], ...(via === 'error' ? { error: { message } } : {}) }],
});

describe('focal evidence', () => {
  it('records an accepted critical run with identities, attempts and durations', () => {
    const report = reportOf(CRITICAL_SCENARIOS);
    const evidence = build({ report, verification: accept(report), env: { GITHUB_ACTIONS: 'true', GITHUB_SHA: SHA, GITHUB_EVENT_NAME: 'pull_request', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2' } });
    assert.equal(evidence.result, 'PASS');
    assert.equal(evidence.failure, null);
    assert.equal(evidence.commit, SHA);
    assert.deepEqual(evidence.ci, { event: 'pull_request', runId: '123', runAttempt: '2' });
    assert.equal(evidence.selection, 'critical');
    assert.deepEqual(evidence.inventory, {
      expected: CRITICAL_SCENARIOS.length, observed: CRITICAL_SCENARIOS.length, missing: 0, unexpected: 0, duplicated: 0,
      missingIds: [], unexpectedIds: [], unexpectedUnknown: 0, duplicatedIds: [], duplicatedUnknown: 0,
    });
    assert.deepEqual(evidence.playwright, { exitCode: 0, stats: { expected: CRITICAL_SCENARIOS.length, unexpected: 0, flaky: 0, skipped: 0 } });
    assert.deepEqual(evidence.timings, { buildMs: 12000, testsMs: 24000, totalMs: 37000 });
    assert.deepEqual(evidence.scenarios.map(({ id }) => id), KEYS);
    assert.deepEqual(evidence.scenarios[0], { id: KEYS[0], outcome: 'passed', attempts: 1, durationMs: 12 });
    assert.ok(evidence.scenarios.every(({ outcome, attempts, durationMs, diagnostic, known }) => outcome === 'passed' && attempts === 1 && durationMs === 12 && diagnostic === undefined && known === undefined));
  });

  it('uses the full inventory as the expected set of a full run', () => {
    const report = reportOf(FOCAL_SCENARIOS);
    const evidence = build({ selection: 'full', report, verification: { passed: true } });
    assert.equal(evidence.inventory.expected, FOCAL_SCENARIOS.length);
    assert.equal(evidence.inventory.missing, 0);
    assert.deepEqual(evidence.scenarios.map(({ id }) => id), FOCAL_SCENARIOS.map(([file, title]) => scenarioKey(file, title)));
  });

  it('preserves every known identity exactly, including slashes, accents and long titles', () => {
    for (const [file, title] of [...CRITICAL_SCENARIOS, ...FOCAL_SCENARIOS]) {
      const evidence = build({ report: reportOf([[file, title]]), verification: { passed: true } });
      assert.equal(evidence.scenarios[0].id, scenarioKey(file, title));
      assert.equal(evidence.scenarios[0].known, undefined);
    }
  });

  it('records a failed run: closed failure code, missing identity, per-scenario outcome, attempts and diagnostic category', () => {
    const [failed, skipped, flaky, retried] = KEYS;
    const test = (file, identity) => {
      const key = scenarioKey(file, identity);
      if (key === failed) return failing('Error: expect(received).toBe(expected)');
      if (key === skipped) return { status: 'skipped', expectedStatus: 'skipped', results: [{ status: 'skipped', retry: 0, duration: 0, errors: [] }] };
      if (key === flaky) return { status: 'flaky', expectedStatus: 'passed', results: [{ status: 'timedOut', retry: 0, duration: 5, errors: [] }, { status: 'passed', retry: 1, duration: 7, errors: [] }] };
      if (key === retried) return { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 0, duration: 1, errors: [] }, { status: 'passed', retry: 1, duration: 1, errors: [] }] };
      return passed();
    };
    const report = reportOf(CRITICAL_SCENARIOS.slice(1), { test, stats: { expected: CRITICAL_SCENARIOS.length - 4, unexpected: 1, flaky: 1, skipped: 1 } });
    const evidence = build({ report, exitCode: 1, verification: reject(report, 1) });
    const byId = new Map(evidence.scenarios.map(entry => [entry.id, entry]));
    assert.equal(evidence.result, 'FAIL');
    assert.equal(evidence.failure.code, 'QA_FOCAL_EXIT_CODE_NOT_ZERO');
    assert.equal(evidence.playwright.exitCode, 1);
    assert.deepEqual(evidence.playwright.stats, { expected: CRITICAL_SCENARIOS.length - 4, unexpected: 1, flaky: 1, skipped: 1 });
    assert.deepEqual(evidence.inventory.missingIds, [failed]);
    assert.equal(byId.has(failed), false);
    assert.deepEqual(byId.get(skipped), { id: skipped, outcome: 'skipped', attempts: 1, durationMs: 0, diagnostic: 'unspecified' });
    assert.deepEqual(byId.get(flaky), { id: flaky, outcome: 'flaky', attempts: 2, durationMs: 12, diagnostic: 'timeout' });
    assert.deepEqual(byId.get(retried), { id: retried, outcome: 'passed', attempts: 2, durationMs: 2, diagnostic: 'none' });
  });

  it('categorizes a failing scenario without copying its message', () => {
    const cases = [['Error: expect(locator).toBeVisible() failed', 'assertion'], ['Test timeout of 30000ms exceeded.', 'timeout'], ['page.goto: net::ERR_FAILED', 'error'], ['', 'unspecified']];
    for (const via of ['error', 'errors']) {
      for (const [message, category] of cases) {
        const report = reportOf(CRITICAL_SCENARIOS, { test: (file, identity) => (scenarioKey(file, identity) === KEYS[0] ? failing(message, { via }) : passed()) });
        const evidence = build({ report, exitCode: 1, verification: reject(report, 1) });
        const entry = evidence.scenarios[0];
        assert.deepEqual([entry.outcome, entry.diagnostic], ['failed', category], `${via}: ${message}`);
        assert.ok(!JSON.stringify(evidence).includes(message) || message === '');
      }
    }
  });

  it('never stores any of the synthetic sensitive values, wherever the report carries them', () => {
    const rows = [...CRITICAL_SCENARIOS];
    const report = reportOf(rows, {
      test: (file, identity) => {
        const index = KEYS.indexOf(scenarioKey(file, identity));
        const value = SENSITIVE[index];
        // Error text through `error.message`, `errors[].message`, stack, annotations, attachments, stdout/stderr and free text.
        return value === undefined ? passed() : {
          ...failing(value, { via: index % 2 ? 'errors' : 'error' }),
          annotations: [{ type: 'issue', description: value }],
          results: [{ status: 'failed', retry: 0, duration: 4, error: { message: value, stack: value }, errors: [{ message: value, stack: value }], stdout: [{ text: value }], stderr: [{ text: value }], attachments: [{ name: value, path: value }] }],
        };
      },
    });
    // Unexpected identities (title and spec file) carrying the values, one of them duplicated.
    for (const value of SENSITIVE) {
      report.suites.push({ title: value, file: value, specs: [{ title: 'unexpected ' + value, file: value, tests: [passed()] }], suites: [{ title: value, file: value, specs: [{ title: value, file: value, tests: [passed()] }], suites: [] }] });
    }
    report.suites.push({ title: 'dup.spec.ts', file: 'dup.spec.ts', specs: [{ title: SENSITIVE[0], file: 'dup.spec.ts', tests: [passed(), passed()] }], suites: [] });
    report.config = { rootDir: SENSITIVE[5], metadata: { value: SENSITIVE[2] } };
    const verification = reject(report, 1);
    const evidence = build({ report, exitCode: 1, verification, env: { GITHUB_ACTIONS: 'true', GITHUB_SHA: SHA, GITHUB_EVENT_NAME: SENSITIVE[4], GITHUB_RUN_ID: SENSITIVE[0], GITHUB_RUN_ATTEMPT: SENSITIVE[1], GITHUB_TOKEN: SENSITIVE[6], COOKIE: SENSITIVE[2] } });
    assertNoSensitive(evidence, 'evidence');
    // The same holds for the serialized file the runner writes.
    assertNoSensitive(JSON.stringify(evidence, null, 2), 'serialized');
    assert.equal(evidence.result, 'FAIL');
    assert.equal(evidence.failure.code, 'QA_FOCAL_EXIT_CODE_NOT_ZERO');
    assert.equal(evidence.scenarios.find(({ id }) => id === KEYS[0]).diagnostic, 'error');
    assert.deepEqual(evidence.ci, { event: null, runId: null, runAttempt: null });
  });

  it('keeps unexpected identities detected, counted and opaque, and unknown and known extras apart', () => {
    const unknown = SENSITIVE.map(value => ['client.spec.ts', 'extra ' + value]);
    const knownExtra = FOCAL_SCENARIOS.find(([file, title]) => !KEYS.includes(scenarioKey(file, title)));
    const report = reportOf([...CRITICAL_SCENARIOS, ...unknown, knownExtra]);
    const evidence = build({ report, verification: reject(report) });
    assert.equal(evidence.result, 'FAIL');
    assert.equal(evidence.failure.code, 'QA_FOCAL_UNEXPECTED_SCENARIO');
    assert.equal(evidence.inventory.unexpected, SENSITIVE.length + 1);
    assert.equal(evidence.inventory.unexpectedUnknown, SENSITIVE.length);
    assert.deepEqual(evidence.inventory.unexpectedIds, [scenarioKey(...knownExtra)]);
    // The verifier lists the offending identities, but the evidence only names inventory rows and counts the rest.
    assert.equal(evidence.failure.details.length, 1);
    assert.deepEqual(evidence.failure.details, [scenarioKey(...knownExtra)]);
    assert.equal(evidence.failure.detailsOmitted, SENSITIVE.length);
    assert.deepEqual(evidence.scenarios.filter(({ known }) => known === false).map(({ id }) => id), SENSITIVE.map((_, index) => 'unexpected-' + (index + 1)));
    assert.ok(evidence.scenarios.some(({ id }) => id === scenarioKey(...knownExtra)));
    assertNoSensitive(evidence, 'unexpected identities');
  });

  it('records missing and duplicated identities, known by name and unknown by count', () => {
    const rows = [...CRITICAL_SCENARIOS.slice(2), CRITICAL_SCENARIOS[2], ['y.spec.ts', SENSITIVE[0]], ['y.spec.ts', SENSITIVE[0]]];
    const report = reportOf(rows);
    const evidence = build({ report, verification: reject(report) });
    assert.equal(evidence.result, 'FAIL');
    assert.equal(evidence.failure.code, 'QA_FOCAL_DUPLICATE_SCENARIO');
    assert.deepEqual(evidence.inventory.missingIds, KEYS.slice(0, 2));
    assert.equal(evidence.inventory.missing, 2);
    assert.equal(evidence.inventory.duplicated, 2);
    assert.deepEqual(evidence.inventory.duplicatedIds, [KEYS[2]]);
    assert.equal(evidence.inventory.duplicatedUnknown, 1);
    assert.deepEqual(evidence.failure.details, [KEYS[2]]);
    assert.equal(evidence.failure.detailsOmitted, 1);
    assertNoSensitive(evidence, 'duplicates');
  });

  it('is a FAIL without scenarios when the report could not be read', () => {
    for (const report of [null, undefined, 'not a report', {}, { suites: 'x' }, { suites: [null] }]) {
      const evidence = build({ report, exitCode: 0, verification: { passed: false, error: new Error('QA_FOCAL_RUNNER_FAILED') } });
      assert.equal(evidence.result, 'FAIL');
      assert.equal(evidence.failure.code, 'QA_FOCAL_RUNNER_FAILED');
      assert.deepEqual(evidence.scenarios, []);
      assert.equal(evidence.inventory.observed, 0);
      assert.equal(evidence.inventory.missing, CRITICAL_SCENARIOS.length);
    }
  });

  it('records only known error codes; unknown codes, messages and details become the generic category', () => {
    const report = reportOf(CRITICAL_SCENARIOS);
    const codes = [...KNOWN_CODES];
    assert.ok(codes.includes('QA_FOCAL_BUILD_FAILED') && codes.includes('QA_FOCAL_REQUIRED_SCENARIOS_MISSING'));
    for (const code of codes) {
      assert.equal(build({ report, verification: { passed: false, error: new Error(code) } }).failure.code, code);
      assert.equal(build({ report, verification: { passed: false, error: new FocalReportError(code) } }).failure.code, code);
    }
    const unknown = ['QA_PASSWORD_DEMO_1234', 'QA_API_KEY_DEMO_TEST_123', ...SENSITIVE, '', undefined];
    for (const message of unknown) {
      for (const error of [new Error(message), new FocalReportError(message, SENSITIVE), { message, code: message, details: SENSITIVE }]) {
        const evidence = build({ report, verification: { passed: false, error } });
        assert.equal(evidence.failure.code, 'QA_FOCAL_RUNNER_FAILED');
        assert.deepEqual(evidence.failure.details, []);
        assertNoSensitive(evidence, 'unknown code');
        assert.ok(!JSON.stringify(evidence).includes('DEMO'));
      }
    }
  });

  it('never reports PASS unless the verifier accepted the report, whatever the report says', () => {
    const report = reportOf(CRITICAL_SCENARIOS);
    for (const verification of [undefined, null, {}, { passed: false }, { passed: 'true' }, { passed: 1 }]) {
      assert.equal(build({ report, verification }).result, 'FAIL');
    }
  });

  it('does not change the verdict or the diagnostic fields when the report carries sensitive free text', () => {
    const clean = reportOf(CRITICAL_SCENARIOS, { test: (file, identity) => (scenarioKey(file, identity) === KEYS[0] ? failing('x') : passed()) });
    const noisy = reportOf(CRITICAL_SCENARIOS, { test: (file, identity) => (scenarioKey(file, identity) === KEYS[0] ? failing('x ' + SENSITIVE.join(' ')) : passed()) });
    noisy.config = { token: SENSITIVE[6] };
    for (const [report, exitCode] of [[clean, 1], [noisy, 1]]) {
      const evidence = build({ report, exitCode, verification: reject(report, exitCode) });
      assert.equal(evidence.result, 'FAIL');
      assert.equal(evidence.failure.code, 'QA_FOCAL_EXIT_CODE_NOT_ZERO');
    }
    const strip = value => JSON.stringify(value);
    assert.equal(strip(build({ report: clean, exitCode: 1, verification: reject(clean, 1) })), strip(build({ report: noisy, exitCode: 1, verification: reject(noisy, 1) })));
    const ok = reportOf(CRITICAL_SCENARIOS);
    ok.config = { token: SENSITIVE[6] };
    assert.equal(build({ report: ok, verification: accept(ok) }).result, 'PASS');
  });

  it('records only validated commit, CI context and Node version', () => {
    const report = reportOf(CRITICAL_SCENARIOS);
    const hostile = build({
      report, verification: { passed: true }, nodeVersion: 'v22; rm -rf',
      env: { GITHUB_ACTIONS: 'true', GITHUB_SHA: 'not-a-sha', GITHUB_EVENT_NAME: 'issue_comment', GITHUB_RUN_ID: '12x', GITHUB_RUN_ATTEMPT: '', GITHUB_TOKEN: 'ghs_secret', DB_PASSWORD: 'secret' },
    });
    assert.equal(hostile.commit, null);
    assert.deepEqual(hostile.ci, { event: null, runId: null, runAttempt: null });
    assert.equal(hostile.node, null);
    assert.doesNotMatch(JSON.stringify(hostile), /ghs_secret|DB_PASSWORD|secret/);
    assert.equal(build({ report, verification: { passed: true }, env: { GITHUB_SHA: SHA } }).ci, null);
  });

  it('only emits fields of the allowlist', () => {
    const report = reportOf(CRITICAL_SCENARIOS);
    const evidence = build({ report, verification: { passed: true }, env: { GITHUB_ACTIONS: 'true', GITHUB_SHA: SHA } });
    assert.deepEqual(Object.keys(evidence), ['schemaVersion', 'gate', 'selection', 'result', 'failure', 'commit', 'ci', 'node', 'playwright', 'inventory', 'timings', 'scenarios']);
    assert.deepEqual(Object.keys(evidence.inventory), ['expected', 'observed', 'missing', 'unexpected', 'duplicated', 'missingIds', 'unexpectedIds', 'unexpectedUnknown', 'duplicatedIds', 'duplicatedUnknown']);
    const failedReport = reportOf(CRITICAL_SCENARIOS, { test: () => failing('x') });
    const failed = build({ report: failedReport, exitCode: 1, verification: reject(failedReport, 1) });
    assert.deepEqual(Object.keys(failed.failure), ['code', 'details', 'detailsOmitted']);
    assert.deepEqual(Object.keys(failed.scenarios[0]), ['id', 'outcome', 'attempts', 'durationMs', 'diagnostic']);
  });

  it('bounds the listed identities', () => {
    const report = reportOf(Array.from({ length: 80 }, (_, index) => ['x.no-write.spec.ts', 'extra ' + index]));
    const evidence = build({ report, verification: reject(report) });
    assert.equal(evidence.inventory.unexpected, 80);
    assert.equal(evidence.inventory.unexpectedUnknown, 80);
    assert.equal(evidence.inventory.missing, CRITICAL_SCENARIOS.length);
    assert.equal(evidence.inventory.missingIds.length, Math.min(50, CRITICAL_SCENARIOS.length));
    const full = build({ selection: 'full', report, verification: reject(report, 0, 'full') });
    assert.equal(full.inventory.missing, FOCAL_SCENARIOS.length);
    assert.equal(full.inventory.missingIds.length, 50);
  });
});

describe('writeFocalEvidence', () => {
  it('writes one file atomically in an absolute directory and refuses a relative one', async () => {
    const root = await mkdtemp(join(tmpdir(), 'inktoy-focal-evidence-test-'));
    try {
      const directory = join(root, 'nested', 'evidence');
      const evidence = build({ report: reportOf(CRITICAL_SCENARIOS), verification: { passed: true } });
      const target = await writeFocalEvidence(directory, evidence);
      assert.equal(target, join(directory, FOCAL_EVIDENCE_FILE));
      assert.deepEqual(await readdir(directory), [FOCAL_EVIDENCE_FILE]);
      assert.deepEqual(JSON.parse(await readFile(target, 'utf8')), evidence);
      for (const invalid of ['relative/evidence', '', undefined, null]) {
        await assert.rejects(writeFocalEvidence(invalid, evidence), /QA_FOCAL_EVIDENCE_DIRECTORY_INVALID/);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
