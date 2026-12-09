import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CRITICAL_SCENARIOS, FOCAL_SPECS, TITLE_SEPARATOR, criticalFiles, criticalGrep, scenarioKey } from './focal-scenarios.mjs';
import { FocalReportError, reportScenarios, validateFocalReport } from './verify-playwright-report.mjs';

const VERIFIER = fileURLToPath(new URL('./verify-playwright-report.mjs', import.meta.url));

const passed = () => ({ status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 0, errors: [] }] });

/** Builds a Playwright JSON report from `{ file, describes?, title, test? }` entries. */
function buildReport(entries, { errors = [], stats } = {}) {
  const files = new Map();
  for (const { file, describes = [], title, test = passed() } of entries) {
    if (!files.has(file)) files.set(file, { title: file, file, specs: [], suites: [] });
    let suite = files.get(file);
    for (const name of describes) {
      let child = suite.suites.find(candidate => candidate.title === name);
      if (!child) { child = { title: name, file, specs: [], suites: [] }; suite.suites.push(child); }
      suite = child;
    }
    suite.specs.push({ title, file, tests: [test] });
  }
  const total = entries.length;
  const unexpected = entries.filter(({ test }) => test && test.status === 'unexpected').length;
  const skipped = entries.filter(({ test }) => test && test.status === 'skipped').length;
  const flaky = entries.filter(({ test }) => test && test.status === 'flaky').length;
  return {
    suites: [...files.values()],
    errors,
    stats: stats ?? { expected: total - unexpected - skipped - flaky, unexpected, skipped, flaky },
  };
}

const criticalEntries = () => CRITICAL_SCENARIOS.map(([file, title]) => ({ file, title }));
const fullEntries = () => [
  ...criticalEntries(),
  ...FOCAL_SPECS.map(file => ({ file, title: 'non-critical scenario of ' + file })),
  { file: 'commercial-dates.no-write.spec.ts', describes: ['UTC'], title: 'dates 1440' },
  { file: 'commercial-dates.no-write.spec.ts', describes: ['America/Lima'], title: 'dates 1440' },
];
const rejects = (report, code, options = { exitCode: 0, selection: 'critical' }) =>
  assert.throws(() => validateFocalReport(report, options), error => error instanceof FocalReportError && error.code === code, `expected ${code}`);

describe('focal inventory', () => {
  it('lists unique critical identities that all belong to focal specs', () => {
    const keys = CRITICAL_SCENARIOS.map(([file, title]) => scenarioKey(file, title));
    assert.ok(keys.length > 0);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(criticalFiles().every(file => FOCAL_SPECS.includes(file)));
    assert.equal(new Set(FOCAL_SPECS).size, FOCAL_SPECS.length);
  });

  it('builds a selector that matches every critical title', () => {
    const selector = new RegExp(criticalGrep());
    for (const [file, title] of CRITICAL_SCENARIOS) assert.match('chromium › ' + file + ' › ' + title, selector);
    assert.doesNotMatch('chromium › x.spec.ts › a title that is not critical', selector);
  });

  it('escapes regular expression characters in titles', () => {
    const selector = new RegExp(criticalGrep([['a.spec.ts', 'cost (1+1) [x] $5?']]));
    assert.match('a.spec.ts cost (1+1) [x] $5?', selector);
    assert.doesNotMatch('a.spec.ts cost 11 x 5', selector);
  });
});

describe('focal report verifier', () => {
  it('accepts exactly the critical scenarios', () => {
    const result = validateFocalReport(buildReport(criticalEntries()), { exitCode: 0, selection: 'critical' });
    assert.equal(result.scenarios, CRITICAL_SCENARIOS.length);
  });

  it('accepts a full run with every focal spec and describe-nested identities', () => {
    const result = validateFocalReport(buildReport(fullEntries()), { exitCode: 0, selection: 'full' });
    assert.equal(result.files, FOCAL_SPECS.length);
  });

  it('does not depend on a fixed number of tests', () => {
    const fewer = fullEntries().filter(({ title }) => !title.startsWith('non-critical scenario of pos-workspace'));
    assert.ok(fewer.length < fullEntries().length);
    // pos-workspace is still present through no scenario at all, so the file check is what rejects it, not a total.
    rejects(buildReport(fewer), 'QA_FOCAL_SPEC_MISSING', { exitCode: 0, selection: 'full' });
    const more = [...fullEntries(), ...Array.from({ length: 7 }, (_, index) => ({ file: FOCAL_SPECS[0], title: 'extra ' + index }))];
    assert.equal(validateFocalReport(buildReport(more), { exitCode: 0, selection: 'full' }).selection, 'full');
  });

  it('keys nested identities by their describe titles', () => {
    const keys = reportScenarios(buildReport(fullEntries())).map(({ key }) => key);
    assert.ok(keys.includes('commercial-dates.no-write.spec.ts::UTC' + TITLE_SEPARATOR + 'dates 1440'));
    assert.ok(keys.includes('commercial-dates.no-write.spec.ts::America/Lima' + TITLE_SEPARATOR + 'dates 1440'));
  });

  it('rejects an empty selection and invalid reports', () => {
    rejects(buildReport([]), 'QA_FOCAL_EMPTY_SELECTION');
    rejects({ suites: [{ title: 'a.spec.ts', file: 'a.spec.ts', specs: [], suites: [] }], errors: [], stats: {} }, 'QA_FOCAL_EMPTY_SELECTION');
    for (const invalid of [null, undefined, {}, { suites: 'x' }, { suites: [], errors: 'x', stats: {} }, { suites: [], errors: [] }, []]) {
      assert.throws(() => validateFocalReport(invalid, { exitCode: 0 }), error => error instanceof FocalReportError && error.code === 'QA_FOCAL_INVALID_REPORT');
    }
  });

  it('rejects a missing required identity in both modes', () => {
    const [removed, ...rest] = criticalEntries();
    rejects(buildReport(rest), 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING');
    const withoutIt = fullEntries().filter(entry => entry.file !== removed.file || entry.title !== removed.title);
    rejects(buildReport(withoutIt), 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING', { exitCode: 0, selection: 'full' });
  });

  it('rejects a renamed or substituted identity', () => {
    const [first, ...rest] = criticalEntries();
    rejects(buildReport([{ ...first, title: first.title + ' (renamed)' }, ...rest]), 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING');
  });

  it('rejects scenarios outside the critical selection and unexpected spec files', () => {
    rejects(buildReport([...criticalEntries(), { file: FOCAL_SPECS[0], title: 'not critical' }]), 'QA_FOCAL_UNEXPECTED_SCENARIO');
    rejects(buildReport([...fullEntries(), { file: 'billing-series-concurrency.spec.ts', title: 'foreign' }]), 'QA_FOCAL_SPEC_UNEXPECTED', { exitCode: 0, selection: 'full' });
  });

  it('rejects a duplicated identity', () => {
    const entries = criticalEntries();
    rejects(buildReport([...entries, entries[0]]), 'QA_FOCAL_DUPLICATE_SCENARIO');
  });

  it('rejects failed, skipped, flaky, retried, interrupted and error-carrying tests', () => {
    const variants = {
      failed: { status: 'unexpected', expectedStatus: 'passed', results: [{ status: 'failed', retry: 0, errors: [{ message: 'boom' }] }] },
      skipped: { status: 'skipped', expectedStatus: 'skipped', results: [{ status: 'skipped', retry: 0, errors: [] }] },
      flaky: { status: 'flaky', expectedStatus: 'passed', results: [{ status: 'failed', retry: 0, errors: [] }, { status: 'passed', retry: 1, errors: [] }] },
      retried: { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 1, errors: [] }] },
      twoAttempts: { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 0, errors: [] }, { status: 'passed', retry: 1, errors: [] }] },
      interrupted: { status: 'unexpected', expectedStatus: 'passed', results: [{ status: 'interrupted', retry: 0, errors: [] }] },
      timedOut: { status: 'unexpected', expectedStatus: 'passed', results: [{ status: 'timedOut', retry: 0, errors: [] }] },
      noResults: { status: 'expected', expectedStatus: 'passed', results: [] },
      expectedFailure: { status: 'expected', expectedStatus: 'failed', results: [{ status: 'failed', retry: 0, errors: [] }] },
      passedWithErrors: { status: 'expected', expectedStatus: 'passed', results: [{ status: 'passed', retry: 0, errors: [{ message: 'late' }] }] },
    };
    for (const [name, test] of Object.entries(variants)) {
      const entries = criticalEntries();
      entries[3] = { ...entries[3], test };
      assert.throws(() => validateFocalReport(buildReport(entries, { stats: { expected: entries.length - 1, unexpected: 0, skipped: 0, flaky: 0 } }), { exitCode: 0 }),
        error => error instanceof FocalReportError && error.code === 'QA_FOCAL_FAILED_SKIPPED_FLAKY_OR_RETRIED' && error.details.length === 1, name);
    }
  });

  it('rejects inconsistent statistics and report-level errors', () => {
    const entries = criticalEntries();
    for (const stats of [
      { expected: entries.length, unexpected: 1, skipped: 0, flaky: 0 },
      { expected: entries.length, unexpected: 0, skipped: 1, flaky: 0 },
      { expected: entries.length, unexpected: 0, skipped: 0, flaky: 1 },
      { expected: entries.length - 1, unexpected: 0, skipped: 0, flaky: 0 },
    ]) rejects(buildReport(entries, { stats }), 'QA_FOCAL_INCONSISTENT_REPORT_STATS');
    rejects(buildReport(entries, { errors: [{ message: 'global setup failed' }] }), 'QA_FOCAL_INVALID_REPORT');
  });

  it('rejects every exit code other than zero', () => {
    const report = buildReport(criticalEntries());
    for (const exitCode of [1, 2, 130, -1, NaN, undefined, null, '0']) rejects(report, 'QA_FOCAL_EXIT_CODE_NOT_ZERO', { exitCode, selection: 'critical' });
  });

  it('rejects an unknown selection', () => {
    rejects(buildReport(criticalEntries()), 'QA_FOCAL_INVALID_SELECTION', { exitCode: 0, selection: 'everything' });
  });
});

describe('focal verifier command line', () => {
  const run = (...args) => spawnSync(process.execPath, [VERIFIER, ...args], { encoding: 'utf8' });

  it('passes a valid report and fails closed otherwise', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'inktoy-focal-verifier-'));
    try {
      const valid = join(directory, 'valid.json');
      const invalid = join(directory, 'invalid.json');
      const garbled = join(directory, 'garbled.json');
      await writeFile(valid, JSON.stringify(buildReport(criticalEntries())));
      await writeFile(invalid, JSON.stringify(buildReport(criticalEntries().slice(1))));
      await writeFile(garbled, '{ not json');

      const ok = run(valid, '0', 'critical');
      assert.equal(ok.status, 0);
      assert.match(ok.stdout, /Focal critical PASS/);

      for (const args of [
        [invalid, '0', 'critical'],
        [valid, '1', 'critical'],
        [valid, undefined, 'critical'],
        [valid, '0', 'full'],
        [valid, '0', undefined],
        [garbled, '0', 'critical'],
        [join(directory, 'absent.json'), '0', 'critical'],
        [],
      ]) {
        const result = run(...args.filter(argument => argument !== undefined));
        assert.equal(result.status, 1, JSON.stringify(args));
        assert.match(result.stderr, /^QA_FOCAL_[A-Z_]+/m);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
