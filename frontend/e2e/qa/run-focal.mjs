import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildFocalEvidence, writeFocalEvidence } from './focal-evidence.mjs';
import { FOCAL_SPECS, criticalFiles, criticalGrep } from './focal-scenarios.mjs';
import { QA_NODE_VERSION, parseQaFlags } from './qa-toolchain.mjs';
import { runSensitiveSessions } from './run-sensitive-sessions.mjs';
import { startStaticServer } from './static-serve.mjs';
import { FocalReportError, validateFocalReport } from './verify-playwright-report.mjs';

const FRONTEND = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const log = message => console.log('[FOCAL_QA] ' + message);

function run(args, { stdio }) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, args.command, { cwd: FRONTEND, env: args.env, stdio, shell: false });
    args.onChild?.(child);
    let output = '';
    child.stdout?.on('data', chunk => { output = (output + chunk).slice(-4000); });
    child.stderr?.on('data', chunk => { output = (output + chunk).slice(-4000); });
    child.once('error', fail);
    child.once('close', (code, signal) => done({ code: signal ? 128 : (code ?? 1), output }));
  });
}

/**
 * `--critical` or `--full`. Always builds the application first into a directory this process owns, serves exactly that
 * build on an operating-system assigned loopback port, runs Playwright against it and verifies the report by identity.
 * Nothing is reused between runs: no previous build, no previous server, no previous report.
 *
 * When `INKTOY_FOCAL_EVIDENCE_DIR` names an absolute directory, a compact sanitized summary (`focal-evidence.json`) is
 * written there on every outcome after the workspace exists, failures included. It only records the verdict of the
 * verifier: writing it can neither turn a failure into a pass nor a pass into a failure.
 */
export async function runFocal(argv) {
  const flags = parseQaFlags(argv, ['--critical', '--full']);
  if (flags.size !== 1) throw new Error('QA_FOCAL_SELECTION_REQUIRED');
  const selection = flags.has('--critical') ? 'critical' : 'full';
  if (process.version !== QA_NODE_VERSION) throw new Error('QA_NODE_VERSION_REQUIRED_22_23_4');

  const workspace = await mkdtemp(join(tmpdir(), 'inktoy-focal-'));
  const started = Date.now();
  const evidenceDirectory = process.env.INKTOY_FOCAL_EVIDENCE_DIR;
  const recorded = { exitCode: undefined, report: undefined, buildMs: undefined, testsMs: undefined };
  // Overwritten by the catch below on any failure and by the verifier's acceptance on success.
  let verification = { passed: false };
  let server;
  let cleanupServer;
  let child;
  let interrupted;
  const stop = signal => { interrupted = signal; child?.kill(signal); };
  const onInt = () => stop('SIGINT');
  const onTerm = () => stop('SIGTERM');
  process.once('SIGINT', onInt);
  process.once('SIGTERM', onTerm);
  try {
    log(`selection=${selection}; building the production bundle into a runner-owned directory`);
    const build = await run({
      command: [join(FRONTEND, 'node_modules/@angular/cli/bin/ng.js'), 'build', '--configuration=production', '--output-path', join(workspace, 'dist')],
      env: { ...process.env, NG_CLI_ANALYTICS: 'false' },
      onChild: spawned => { child = spawned; },
    }, { stdio: ['ignore', 'pipe', 'pipe'] });
    child = undefined;
    if (interrupted) throw new Error('QA_FOCAL_INTERRUPTED');
    if (build.code !== 0) {
      console.error(build.output.split('\n').slice(-15).join('\n'));
      throw new Error('QA_FOCAL_BUILD_FAILED');
    }
    recorded.buildMs = Date.now() - started;
    server = await startStaticServer({ root: join(workspace, 'dist', 'browser') });
    log(`build ready in ${Math.round(recorded.buildMs / 1000)}s; serving it on ${server.origin} (loopback, GET/HEAD, no proxy)`);

    const harness = await run({
      command: [join(FRONTEND, 'node_modules/@angular/cli/bin/ng.js'), 'build', '--configuration=production',
        '--browser=e2e/qa/cleanup-main.ts', '--ts-config=e2e/qa/tsconfig.cleanup.json', '--output-path', join(workspace, 'harness')],
      env: { ...process.env, NG_CLI_ANALYTICS: 'false' }, onChild: spawned => { child = spawned; },
    }, { stdio: ['ignore', 'pipe', 'pipe'] });
    child = undefined;
    if (harness.code || interrupted) {
      console.error(harness.output.slice(-800));
      throw new Error('QA_CLEANUP_FIXTURE_BUILD_FAILED');
    }
    cleanupServer = await startStaticServer({ root: join(workspace,'harness','browser') });
    await runSensitiveSessions(server.origin);
    const report = join(workspace, 'report.json');
    const files = selection === 'critical' ? criticalFiles() : [...FOCAL_SPECS];
    const command = [join(FRONTEND, 'node_modules/@playwright/test/cli.js'), 'test', '--config=playwright.focal.config.ts',
      ...(selection === 'critical' ? ['--grep', criticalGrep()] : []), ...files.map(file => 'e2e/specs/' + file)];
    const test = await run({
      command,
      env: { ...process.env, FOCAL_BASE_URL: server.origin, FOCAL_CLEANUP_URL: cleanupServer.origin, FOCAL_REPORT: report, FOCAL_OUTPUT: join(workspace, 'results') },
      onChild: spawned => { child = spawned; },
    }, { stdio: 'inherit' });
    child = undefined;
    recorded.exitCode = test.code;
    recorded.testsMs = Date.now() - started - recorded.buildMs;
    if (interrupted) throw new Error('QA_FOCAL_INTERRUPTED');

    recorded.report = JSON.parse(await readFile(report, 'utf8').catch(() => 'null'));
    const result = validateFocalReport(recorded.report, { exitCode: test.code, selection });
    verification = { passed: true };
    if (server.rejected.length) log(`API requests that reached the server and were rejected (the spec did not intercept them): ${[...new Set(server.rejected)].join(', ')}`);
    log(`PASS ${selection}: ${result.scenarios} scenarios in ${result.files} files, ${Math.round((Date.now() - started) / 1000)}s total`);
    return 0;
  } catch (error) {
    verification = { passed: false, error };
    throw error;
  } finally {
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
    child?.kill('SIGTERM');
    await cleanupServer?.close();
    await server?.close();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
    if (evidenceDirectory) await recordEvidence(evidenceDirectory, { selection, recorded, verification, totalMs: Date.now() - started });
  }
}

/** Never throws and never changes the verdict: an evidence problem is logged and the gate result stays as the verifier set it. */
async function recordEvidence(directory, { selection, recorded, verification, totalMs }) {
  try {
    const evidence = buildFocalEvidence({
      selection, env: process.env, nodeVersion: process.version, exitCode: recorded.exitCode, report: recorded.report, verification,
      timings: { buildMs: recorded.buildMs, testsMs: recorded.testsMs, totalMs },
    });
    await writeFocalEvidence(directory, evidence);
    log(`evidence written: result=${evidence.result}, ${evidence.scenarios.length} scenarios recorded`);
  } catch (error) {
    log(`evidence not written (${/^QA_[A-Z0-9_]+$/.test(error?.message ?? '') ? error.message : 'QA_FOCAL_EVIDENCE_FAILED'}); the gate result is unchanged`);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runFocal(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
    if (error instanceof FocalReportError) {
      console.error('[FOCAL_QA] ' + error.code);
      for (const detail of error.details) console.error('  ' + detail);
    } else {
      console.error('[FOCAL_QA] ' + (/^QA_[A-Z0-9_]+$/.test(error.message) ? error.message : 'QA_FOCAL_RUNNER_FAILED'));
    }
    process.exitCode = 1;
  });
}
