import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CRITICAL_SCENARIOS, FOCAL_SCENARIOS, FOCAL_SPECS, TITLE_SEPARATOR, criticalFiles, criticalGrep, scenarioKey } from './focal-scenarios.mjs';
import { FocalReportError, reportScenarios, validateFocalReport, validateInventory } from './verify-playwright-report.mjs';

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

/** An inventory row `[file, "describe › … › title"]` as a report entry: the describe titles become nested suites. */
const entryOf = ([file, identity]) => {
  const parts = identity.split(TITLE_SEPARATOR);
  return { file, describes: parts.slice(0, -1), title: parts.at(-1) };
};
const criticalEntries = () => CRITICAL_SCENARIOS.map(entryOf);
/** The real full inventory (every focal identity, critical ones included), as a passing report. */
const fullEntries = () => FOCAL_SCENARIOS.map(entryOf);
const sameIdentity = (entry, [file, identity]) => entry.file === file && [...entry.describes, entry.title].join(TITLE_SEPARATOR) === identity;
// Not critical: only the full gate protects it.
const RV18 = ['pos-cart-revalidation.no-write.spec.ts', 'RV-18 changed credential or actor invalidates an open proposal without applying'];
const FULL = { exitCode: 0, selection: 'full' };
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
    const result = validateFocalReport(buildReport(fullEntries()), FULL);
    assert.equal(result.files, FOCAL_SPECS.length);
    assert.equal(result.scenarios, FOCAL_SCENARIOS.length);
  });

  it('does not depend on a fixed number of tests', () => {
    // A spec without critical identities: removing one that has some is caught earlier, by the missing critical identities.
    const fewer = fullEntries().filter(entry => entry.file !== 'pos-cart-revalidation.no-write.spec.ts');
    assert.ok(fewer.length < fullEntries().length);
    // A whole spec file absent is rejected by the file check, not by a total.
    rejects(buildReport(fewer), 'QA_FOCAL_SPEC_MISSING', FULL);
  });

  it('keys nested identities by their describe titles', () => {
    const keys = reportScenarios(buildReport(fullEntries())).map(({ key }) => key);
    assert.ok(keys.includes('commercial-dates.no-write.spec.ts::UTC' + TITLE_SEPARATOR + 'Lima dates, navigation, report and KPI 1440'));
    assert.ok(keys.includes('commercial-dates.no-write.spec.ts::America/Lima' + TITLE_SEPARATOR + 'Lima dates, navigation, report and KPI 1440'));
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

describe('full inventory identities', () => {
  const details = (report, options = FULL) => {
    try { validateFocalReport(report, options); } catch (error) { return error; }
    assert.fail('expected the report to be rejected');
  };

  it('keeps the shipped inventory sound: critical is a subset, files match, nothing is derived from a report', () => {
    const { scenarios, critical } = validateInventory({ specs: FOCAL_SPECS, scenarios: FOCAL_SCENARIOS, critical: CRITICAL_SCENARIOS });
    assert.ok(critical.every(key => scenarios.includes(key)));
    assert.deepEqual([...new Set(FOCAL_SCENARIOS.map(([file]) => file))].sort(), [...FOCAL_SPECS].sort());
    assert.ok(FOCAL_SCENARIOS.some(row => row[0] === RV18[0] && row[1] === RV18[1]), 'RV-18 is a non-critical inventory identity');
    assert.ok(!CRITICAL_SCENARIOS.some(row => row[0] === RV18[0] && row[1] === RV18[1]));
  });

  it('rejects removing a non-critical identity while its file keeps other scenarios', () => {
    const without = fullEntries().filter(entry => !sameIdentity(entry, RV18));
    assert.equal(without.length, FOCAL_SCENARIOS.length - 1);
    assert.ok(without.some(entry => entry.file === RV18[0]));
    const error = details(buildReport(without));
    assert.equal(error.code, 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING');
    assert.deepEqual(error.details, [scenarioKey(...RV18)]);
  });

  it('rejects an unauthorised rename of a non-critical identity', () => {
    const renamed = fullEntries().map(entry => sameIdentity(entry, RV18) ? { ...entry, title: entry.title + ' (renamed)' } : entry);
    const error = details(buildReport(renamed));
    assert.equal(error.code, 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING');
    assert.deepEqual(error.details, [scenarioKey(...RV18)]);
  });

  it('rejects substituting one identity for another even when the total is unchanged', () => {
    const substituted = fullEntries().map(entry => sameIdentity(entry, RV18) ? { ...entry, title: 'a different scenario' } : entry);
    assert.equal(substituted.length, FOCAL_SCENARIOS.length);
    assert.equal(validateFocalReport(buildReport(fullEntries()), FULL).scenarios, substituted.length);
    rejects(buildReport(substituted), 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING', FULL);
    // Nothing but the missing identity is reported against the shared totals; stats stay coherent.
    assert.equal(buildReport(substituted).stats.expected, FOCAL_SCENARIOS.length);
  });

  it('rejects removing a critical identity in the full selection too', () => {
    const [file, identity] = CRITICAL_SCENARIOS[0];
    const error = details(buildReport(fullEntries().filter(entry => !sameIdentity(entry, [file, identity]))));
    assert.equal(error.code, 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING');
    assert.deepEqual(error.details, [scenarioKey(file, identity)]);
  });

  it('rejects an identity that is not in the inventory, in a known file', () => {
    const extra = [...fullEntries(), { file: RV18[0], title: 'a scenario nobody inventoried' }];
    const error = details(buildReport(extra));
    assert.equal(error.code, 'QA_FOCAL_UNEXPECTED_SCENARIO');
    assert.deepEqual(error.details, [scenarioKey(RV18[0], 'a scenario nobody inventoried')]);
    // The critical selection keeps its exact comparison.
    rejects(buildReport([...criticalEntries(), { file: RV18[0], title: RV18[1] }]), 'QA_FOCAL_UNEXPECTED_SCENARIO');
  });

  it('tells equal titles apart by their describe path', () => {
    const rows = FOCAL_SCENARIOS.filter(([file]) => file === 'commercial-dates.no-write.spec.ts');
    const titles = rows.map(([, identity]) => identity.split(TITLE_SEPARATOR).at(-1));
    assert.ok(new Set(titles).size < titles.length, 'the same title repeats under several describes');
    const [dropped] = rows;
    const error = details(buildReport(fullEntries().filter(entry => !sameIdentity(entry, dropped))));
    assert.equal(error.code, 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING');
    assert.deepEqual(error.details, [scenarioKey(...dropped)]);
    // Moving a title to another describe is a different identity, not a match.
    const moved = fullEntries().map(entry => sameIdentity(entry, dropped) ? { ...entry, describes: ['Elsewhere'] } : entry);
    rejects(buildReport(moved), 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING', FULL);
  });

  it('rejects empty, duplicated and inconsistent inventories before looking at the report', () => {
    const report = buildReport(fullEntries());
    const ok = { specs: FOCAL_SPECS, scenarios: FOCAL_SCENARIOS, critical: CRITICAL_SCENARIOS };
    const inventory = (override, expected) => assert.throws(() => validateFocalReport(report, { ...FULL, ...override }),
      error => error instanceof FocalReportError && error.code === expected, expected + ' ' + JSON.stringify(Object.keys(override)));
    const [first] = FOCAL_SCENARIOS;
    inventory({ scenarios: [] }, 'QA_FOCAL_INVENTORY_EMPTY');
    inventory({ critical: [] }, 'QA_FOCAL_INVENTORY_EMPTY');
    inventory({ specs: [] }, 'QA_FOCAL_INVENTORY_EMPTY');
    inventory({ scenarios: [...FOCAL_SCENARIOS, first] }, 'QA_FOCAL_INVENTORY_DUPLICATE');
    inventory({ critical: [...CRITICAL_SCENARIOS, CRITICAL_SCENARIOS[0]] }, 'QA_FOCAL_INVENTORY_DUPLICATE');
    inventory({ specs: [...FOCAL_SPECS, FOCAL_SPECS[0]] }, 'QA_FOCAL_INVENTORY_DUPLICATE');
    inventory({ critical: [...CRITICAL_SCENARIOS, ['pos-workspace.no-write.spec.ts', 'absent from the full inventory']] }, 'QA_FOCAL_INVENTORY_INCONSISTENT');
    inventory({ scenarios: FOCAL_SCENARIOS.filter(row => !CRITICAL_SCENARIOS.some(c => c[0] === row[0] && c[1] === row[1])) }, 'QA_FOCAL_INVENTORY_INCONSISTENT');
    inventory({ scenarios: [...FOCAL_SCENARIOS, ['foreign.spec.ts', 'x']] }, 'QA_FOCAL_INVENTORY_INCONSISTENT');
    inventory({ specs: [...FOCAL_SPECS, 'unused.no-write.spec.ts'] }, 'QA_FOCAL_INVENTORY_INCONSISTENT');
    inventory({ scenarios: [...FOCAL_SCENARIOS, ['pos-workspace.no-write.spec.ts', '']] }, 'QA_FOCAL_INVENTORY_INCONSISTENT');
    inventory({ scenarios: [...FOCAL_SCENARIOS, 'not-a-row'] }, 'QA_FOCAL_INVENTORY_INCONSISTENT');
    inventory({ scenarios: null }, 'QA_FOCAL_INVENTORY_INCONSISTENT');
    // The same checks guard the critical selection.
    assert.throws(() => validateFocalReport(buildReport(criticalEntries()), { exitCode: 0, selection: 'critical', scenarios: [] }),
      error => error instanceof FocalReportError && error.code === 'QA_FOCAL_INVENTORY_EMPTY');
    assert.equal(validateFocalReport(report, { ...FULL, ...ok }).selection, 'full');
  });

  it('follows an explicitly updated inventory without any fixed total', () => {
    const specs = ['a.spec.ts', 'b.spec.ts'];
    const critical = [['a.spec.ts', 'guard']];
    const v1 = [['a.spec.ts', 'guard'], ['b.spec.ts', 'old name'], ['b.spec.ts', 'D › same']];
    const report = entries => buildReport(entries.map(entryOf));
    assert.equal(validateFocalReport(report(v1), { ...FULL, specs, critical, scenarios: v1 }).scenarios, 3);
    // Renaming a scenario and adding another are legitimate only through the inventory edit.
    const v2 = [['a.spec.ts', 'guard'], ['b.spec.ts', 'new name'], ['b.spec.ts', 'D › same'], ['b.spec.ts', 'added']];
    assert.equal(validateFocalReport(report(v2), { ...FULL, specs, critical, scenarios: v2 }).scenarios, 4);
    // The old inventory still expects the old name; the new one still expects the added identity.
    rejects(report(v2), 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING', { ...FULL, specs, critical, scenarios: v1 });
    rejects(report(v1), 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING', { ...FULL, specs, critical, scenarios: v2 });
    // An identity the inventory does not list is rejected even when everything it lists is present.
    rejects(report(v2), 'QA_FOCAL_UNEXPECTED_SCENARIO', { ...FULL, specs, critical, scenarios: v2.filter(row => row[1] !== 'added') });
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
      const full = join(directory, 'full.json');
      const noRv18 = join(directory, 'full-no-rv18.json');
      await writeFile(valid, JSON.stringify(buildReport(criticalEntries())));
      await writeFile(invalid, JSON.stringify(buildReport(criticalEntries().slice(1))));
      await writeFile(garbled, '{ not json');
      await writeFile(full, JSON.stringify(buildReport(fullEntries())));
      await writeFile(noRv18, JSON.stringify(buildReport(fullEntries().filter(entry => !sameIdentity(entry, RV18)))));

      const ok = run(valid, '0', 'critical');
      assert.equal(ok.status, 0);
      assert.match(ok.stdout, /Focal critical PASS/);

      const okFull = run(full, '0', 'full');
      assert.equal(okFull.status, 0);
      assert.match(okFull.stdout, /Focal full PASS: \d+ scenarios in 7 files/);
      // The defect behind this check: a full report that silently lost one non-critical identity.
      const lost = run(noRv18, '0', 'full');
      assert.equal(lost.status, 1);
      assert.match(lost.stderr, /^QA_FOCAL_REQUIRED_SCENARIOS_MISSING/m);
      assert.match(lost.stderr, /RV-18 changed credential or actor invalidates an open proposal without applying/);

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
