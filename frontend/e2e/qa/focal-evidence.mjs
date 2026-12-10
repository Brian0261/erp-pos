// Compact evidence of one focal gate run (`INKTOY_FOCAL_EVIDENCE_DIR`). It is derived from the Playwright JSON report
// that the runner deletes with its workspace, and it never changes the gate: the verdict comes from the verifier, this
// file only records it.
//
// Data minimization by allowlist. Every value in the output is one of: a number, a boolean, a member of a closed set
// (outcomes, diagnostic categories, error codes, CI events), a validated token (commit SHA, run numbers, Node version), or
// an identity that is literally a row of the versioned inventory (focal-scenarios.mjs). Nothing else is ever copied from
// the report or from an error: no error messages, stacks, annotations, titles or file names that are not inventory rows, no
// verifier details that are not inventory rows, no traces, attachments, stdout/stderr, environment, URLs or paths. An
// identity that is not in the inventory is recorded only as a count and, in the scenario list, under an opaque ordinal.
// Free text is never "sanitized" with patterns, it is simply not stored.

import { mkdir, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

import { CRITICAL_SCENARIOS, FOCAL_SCENARIOS, scenarioKey } from './focal-scenarios.mjs';
import { FocalReportError, reportScenarios } from './verify-playwright-report.mjs';

export const FOCAL_EVIDENCE_FILE = 'focal-evidence.json';
export const FOCAL_EVIDENCE_SCHEMA = 2;

const MAX_LISTED = 50;
const OUTCOMES = new Set(['passed', 'failed', 'timedOut', 'skipped', 'interrupted', 'flaky']);
const EVENTS = new Set(['pull_request', 'push', 'workflow_dispatch']);
/** Every code the verifier and the runner can raise while the evidence exists. Anything else is recorded as the generic one. */
export const KNOWN_CODES = Object.freeze(new Set([
  'QA_FOCAL_INVALID_REPORT', 'QA_FOCAL_EMPTY_SELECTION', 'QA_FOCAL_DUPLICATE_SCENARIO', 'QA_FOCAL_REQUIRED_SCENARIOS_MISSING',
  'QA_FOCAL_UNEXPECTED_SCENARIO', 'QA_FOCAL_SPEC_MISSING', 'QA_FOCAL_SPEC_UNEXPECTED', 'QA_FOCAL_FAILED_SKIPPED_FLAKY_OR_RETRIED',
  'QA_FOCAL_INCONSISTENT_REPORT_STATS', 'QA_FOCAL_EXIT_CODE_NOT_ZERO', 'QA_FOCAL_INVALID_SELECTION', 'QA_FOCAL_INVENTORY_EMPTY',
  'QA_FOCAL_INVENTORY_DUPLICATE', 'QA_FOCAL_INVENTORY_INCONSISTENT', 'QA_FOCAL_BUILD_FAILED', 'QA_FOCAL_INTERRUPTED',
  'QA_FOCAL_RUNNER_FAILED',
]));
const GENERIC_CODE = 'QA_FOCAL_RUNNER_FAILED';

const finite = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null);

const INVENTORY = new Set([...FOCAL_SCENARIOS, ...CRITICAL_SCENARIOS].map(([file, title]) => scenarioKey(file, title)));
const isInventory = key => INVENTORY.has(key);
const knownOnly = keys => keys.filter(isInventory).slice(0, MAX_LISTED);

const lastResult = test => (Array.isArray(test?.results) && test.results.length ? test.results[test.results.length - 1] : undefined);

function outcomeOf(test) {
  if (test?.status === 'expected') return test.expectedStatus === 'passed' ? 'passed' : 'unknown';
  if (test?.status === 'flaky' || test?.status === 'skipped') return test.status;
  const status = lastResult(test)?.status;
  return OUTCOMES.has(status) ? status : 'unknown';
}

/**
 * A closed category for a scenario that did not pass cleanly. The message is only inspected, never copied: the result is
 * one of five constants.
 */
function diagnosticOf(test) {
  const failed = (Array.isArray(test?.results) ? test.results : []).findLast(result => result?.status && result.status !== 'passed');
  if (!failed) return 'none';
  if (failed.status === 'timedOut') return 'timeout';
  const message = failed.error?.message ?? failed.errors?.[0]?.message;
  if (typeof message !== 'string' || message === '') return 'unspecified';
  const head = message.slice(0, 400);
  if (/\btimeout\b|timed out/i.test(head)) return 'timeout';
  if (/\bexpect\(|\bexpected\b/i.test(head)) return 'assertion';
  return 'error';
}

const failureOf = verification => {
  if (verification?.passed === true) return null;
  const error = verification?.error;
  const code = KNOWN_CODES.has(error?.code) && error instanceof FocalReportError ? error.code
    : KNOWN_CODES.has(error?.message) ? error.message : GENERIC_CODE;
  const details = error instanceof FocalReportError && Array.isArray(error.details) ? error.details.map(String) : [];
  return { code, details: knownOnly(details), detailsOmitted: details.filter(detail => !isInventory(detail)).length };
};

const diff = (left, right) => left.filter(key => !right.has(key));

/**
 * Pure. `verification` is `{ passed: true }` only when the verifier accepted the report, otherwise `{ passed: false, error }`;
 * an absent or malformed verification is a FAIL. `report` is the parsed Playwright report or anything else when it could
 * not be read; the evidence then records no scenarios instead of failing.
 */
export function buildFocalEvidence({ selection, env = {}, nodeVersion, exitCode, report, verification, timings = {} }) {
  const expected = (selection === 'critical' ? CRITICAL_SCENARIOS : FOCAL_SCENARIOS).map(([file, title]) => scenarioKey(file, title));
  let observed = [];
  try { observed = reportScenarios(report); } catch (error) { if (!(error instanceof FocalReportError)) throw error; }
  const keys = observed.map(({ key }) => key);
  const observedKeys = new Set(keys);
  const expectedKeys = new Set(expected);
  const missing = diff(expected, observedKeys);
  const unexpected = diff([...observedKeys], expectedKeys);
  const duplicated = [...observedKeys].filter(key => keys.indexOf(key) !== keys.lastIndexOf(key));

  const opaque = new Map();
  const reference = key => {
    if (isInventory(key)) return { id: key };
    if (!opaque.has(key)) opaque.set(key, 'unexpected-' + (opaque.size + 1));
    return { id: opaque.get(key), known: false };
  };
  const scenarios = observed.map(({ key, test }) => {
    const results = Array.isArray(test?.results) ? test.results : [];
    const outcome = outcomeOf(test);
    const entry = {
      ...reference(key),
      outcome,
      attempts: results.length,
      durationMs: results.reduce((sum, result) => sum + (finite(result?.duration) ?? 0), 0),
    };
    if (outcome !== 'passed' || results.length !== 1) entry.diagnostic = diagnosticOf(test);
    return entry;
  });

  const stats = report?.stats && typeof report.stats === 'object' ? report.stats : {};
  const failure = failureOf(verification);
  const github = env.GITHUB_ACTIONS === 'true';
  const digits = value => (/^[0-9]{1,20}$/.test(value ?? '') ? value : null);

  return {
    schemaVersion: FOCAL_EVIDENCE_SCHEMA,
    gate: 'e2e:focal',
    selection,
    result: failure ? 'FAIL' : 'PASS',
    failure,
    commit: /^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? '') ? env.GITHUB_SHA : null,
    ci: github ? { event: EVENTS.has(env.GITHUB_EVENT_NAME) ? env.GITHUB_EVENT_NAME : null, runId: digits(env.GITHUB_RUN_ID), runAttempt: digits(env.GITHUB_RUN_ATTEMPT) } : null,
    node: typeof nodeVersion === 'string' && /^v[0-9.]{1,20}$/.test(nodeVersion) ? nodeVersion : null,
    playwright: {
      exitCode: Number.isInteger(exitCode) ? exitCode : null,
      stats: Object.fromEntries(['expected', 'unexpected', 'flaky', 'skipped'].map(name => [name, finite(stats[name])])),
    },
    inventory: {
      expected: expected.length,
      observed: observed.length,
      missing: missing.length,
      unexpected: unexpected.length,
      duplicated: duplicated.length,
      missingIds: missing.slice(0, MAX_LISTED),
      // Only identities that are inventory rows are named (for instance a full-inventory identity found in a critical run).
      unexpectedIds: knownOnly(unexpected),
      unexpectedUnknown: unexpected.filter(key => !isInventory(key)).length,
      duplicatedIds: knownOnly(duplicated),
      duplicatedUnknown: duplicated.filter(key => !isInventory(key)).length,
    },
    timings: { buildMs: finite(timings.buildMs), testsMs: finite(timings.testsMs), totalMs: finite(timings.totalMs) },
    scenarios,
  };
}

/** Writes `<directory>/focal-evidence.json` atomically. The directory must be an absolute path chosen by the caller. */
export async function writeFocalEvidence(directory, evidence) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw new Error('QA_FOCAL_EVIDENCE_DIRECTORY_INVALID');
  await mkdir(directory, { recursive: true });
  const target = join(directory, FOCAL_EVIDENCE_FILE);
  const temporary = target + '.tmp';
  await writeFile(temporary, JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
  await rename(temporary, target);
  return target;
}
