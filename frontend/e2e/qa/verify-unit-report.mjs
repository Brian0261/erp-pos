import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

function verify(report, expected) {
  const expectedFiles = new Set(expected);
  assert(expectedFiles.size > 0 && report.success === true, 'QA_UNIT_NO_VALID_RUN');
  assert(Array.isArray(report.testResults), 'QA_UNIT_INVALID_REPORT');
  const observedFiles = new Set();
  let count = 0;
  for (const file of report.testResults) {
    const name = relative(process.cwd(), resolve(file.name)).split(sep).join('/');
    assert(expectedFiles.has(name) && !observedFiles.has(name), 'QA_UNIT_UNEXPECTED_SUITE');
    observedFiles.add(name);
    assert(file.status === 'passed' && Array.isArray(file.assertionResults) && file.assertionResults.length > 0,
      'QA_UNIT_EMPTY_OR_FAILED_SUITE');
    assert(file.assertionResults.every(result => result.status === 'passed'), 'QA_UNIT_UNEXECUTED_CASE');
    count += file.assertionResults.length;
  }
  assert(observedFiles.size === expectedFiles.size, 'QA_UNIT_MISSING_SUITE');
  assert(count > 0 && count === report.numTotalTests && count === report.numPassedTests &&
    report.numFailedTests === 0 && report.numPendingTests === 0 && report.numTodoTests === 0,
    'QA_UNIT_INVALID_CASE_COUNTS');
  return 'Angular unit PASS: ' + count + ' cases, ' + observedFiles.size + ' files';
}

try {
  const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  console.log(verify(report, globSync('src/app/**/*.spec.ts')));
} catch (error) {
  const category = /^QA_UNIT_[A-Z_]+$/.test(error.message) ? error.message : 'QA_UNIT_INVALID_REPORT';
  console.error(category);
  process.exitCode = 1;
}
