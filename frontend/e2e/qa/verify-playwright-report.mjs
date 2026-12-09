import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { CRITICAL_SCENARIOS, FOCAL_SPECS, TITLE_SEPARATOR, scenarioKey } from './focal-scenarios.mjs';

/** A rejected report. `code` is the machine-readable category; `details` lists scenario identities only. */
export class FocalReportError extends Error {
  constructor(code, details = []) {
    super(code);
    this.code = code;
    this.details = details;
  }
}

const assert = (ok, code, details = []) => {
  if (!ok) throw new FocalReportError(code, details);
};

/**
 * Flattens a Playwright JSON report into one entry per test. The identity is the spec file name plus the describe
 * titles and the test title, so parameterised tests that repeat a title in different describes stay distinct.
 */
export function reportScenarios(report) {
  assert(report && typeof report === 'object' && Array.isArray(report.suites), 'QA_FOCAL_INVALID_REPORT');
  const scenarios = [];
  const walk = (suites, describes) => {
    for (const suite of suites) {
      assert(suite && typeof suite === 'object', 'QA_FOCAL_INVALID_REPORT');
      // A top-level suite is the spec file itself; its title is not part of the identity.
      const path = suite.file !== undefined && suite.title === suite.file ? [] : [...describes, suite.title];
      for (const spec of suite.specs ?? []) {
        assert(typeof spec?.file === 'string' && typeof spec.title === 'string' && Array.isArray(spec.tests), 'QA_FOCAL_INVALID_REPORT');
        for (const test of spec.tests) {
          const title = [...path, spec.title].join(TITLE_SEPARATOR);
          scenarios.push({ key: scenarioKey(spec.file, title), file: spec.file.replaceAll('\\', '/').split('/').at(-1), test });
        }
      }
      walk(suite.suites ?? [], path);
    }
  };
  walk(report.suites, []);
  return scenarios;
}

const passedOnce = test => test?.status === 'expected' && test.expectedStatus === 'passed' && Array.isArray(test.results)
  && test.results.length === 1 && test.results[0].status === 'passed' && test.results[0].retry === 0
  && !(test.results[0].errors ?? []).length && !test.results[0].error;

const missing = (required, observed) => required.filter(key => !observed.has(key));

/**
 * Pure and exported, so the negative cases are tested without a browser, a build or a server.
 *
 * `critical`: the report holds exactly the critical identities.
 * `full`: the report holds every focal spec file and nothing else, plus every critical identity.
 * In both modes each test passed on its first and only attempt: no failure, skip, flake, retry or interruption.
 * Totals are never compared against a fixed number; identity is the inventory.
 */
export function validateFocalReport(report, { exitCode, selection = 'critical', specs = FOCAL_SPECS, critical = CRITICAL_SCENARIOS } = {}) {
  assert(selection === 'critical' || selection === 'full', 'QA_FOCAL_INVALID_SELECTION');
  assert(exitCode === 0, 'QA_FOCAL_EXIT_CODE_NOT_ZERO');
  assert(report && Array.isArray(report.suites) && Array.isArray(report.errors) && report.errors.length === 0 && report.stats && typeof report.stats === 'object',
    'QA_FOCAL_INVALID_REPORT');
  const scenarios = reportScenarios(report);
  assert(scenarios.length > 0, 'QA_FOCAL_EMPTY_SELECTION');

  const keys = scenarios.map(({ key }) => key);
  const observed = new Set(keys);
  assert(observed.size === keys.length, 'QA_FOCAL_DUPLICATE_SCENARIO', keys.filter((key, index) => keys.indexOf(key) !== index));

  const required = critical.map(([file, title]) => scenarioKey(file, title));
  assert(new Set(required).size === required.length, 'QA_FOCAL_INVENTORY_DUPLICATE');
  assert(missing(required, observed).length === 0, 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING', missing(required, observed));
  if (selection === 'critical') {
    const expected = new Set(required);
    assert([...observed].every(key => expected.has(key)), 'QA_FOCAL_UNEXPECTED_SCENARIO', [...observed].filter(key => !expected.has(key)));
  } else {
    const files = new Set(scenarios.map(({ file }) => file));
    assert(specs.every(file => files.has(file)), 'QA_FOCAL_SPEC_MISSING', specs.filter(file => !files.has(file)));
    assert([...files].every(file => specs.includes(file)), 'QA_FOCAL_SPEC_UNEXPECTED', [...files].filter(file => !specs.includes(file)));
  }

  const notPassed = scenarios.filter(({ test }) => !passedOnce(test)).map(({ key }) => key);
  assert(notPassed.length === 0, 'QA_FOCAL_FAILED_SKIPPED_FLAKY_OR_RETRIED', notPassed);
  const { stats } = report;
  assert(stats.expected === scenarios.length && stats.unexpected === 0 && stats.flaky === 0 && stats.skipped === 0, 'QA_FOCAL_INCONSISTENT_REPORT_STATS');
  return { selection, scenarios: scenarios.length, files: new Set(scenarios.map(({ file }) => file)).size };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [path, exit, selection] = process.argv.slice(2);
  try {
    // The command line has no defaults: the caller states the selection and the exit code of the Playwright run.
    assert(selection === 'critical' || selection === 'full', 'QA_FOCAL_INVALID_SELECTION');
    const result = validateFocalReport(JSON.parse(readFileSync(path, 'utf8')), { exitCode: Number(exit), selection });
    console.log(`Focal ${result.selection} PASS: ${result.scenarios} scenarios in ${result.files} files`);
  } catch (error) {
    console.error(error instanceof FocalReportError ? error.code : 'QA_FOCAL_INVALID_REPORT');
    for (const detail of error.details ?? []) console.error('  ' + detail);
    process.exitCode = 1;
  }
}
