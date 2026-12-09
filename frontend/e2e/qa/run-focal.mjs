import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { FOCAL_SPECS, criticalFiles, criticalGrep } from './focal-scenarios.mjs';
import { QA_NODE_VERSION, parseQaFlags } from './qa-toolchain.mjs';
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
 */
export async function runFocal(argv) {
  const flags = parseQaFlags(argv, ['--critical', '--full']);
  if (flags.size !== 1) throw new Error('QA_FOCAL_SELECTION_REQUIRED');
  const selection = flags.has('--critical') ? 'critical' : 'full';
  if (process.version !== QA_NODE_VERSION) throw new Error('QA_NODE_VERSION_REQUIRED_22_23_4');

  const workspace = await mkdtemp(join(tmpdir(), 'inktoy-focal-'));
  let server;
  let child;
  let interrupted;
  const stop = signal => { interrupted = signal; child?.kill(signal); };
  const onInt = () => stop('SIGINT');
  const onTerm = () => stop('SIGTERM');
  process.once('SIGINT', onInt);
  process.once('SIGTERM', onTerm);
  try {
    const started = Date.now();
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
    server = await startStaticServer({ root: join(workspace, 'dist', 'browser') });
    log(`build ready in ${Math.round((Date.now() - started) / 1000)}s; serving it on ${server.origin} (loopback, GET/HEAD, no proxy)`);

    const report = join(workspace, 'report.json');
    const files = selection === 'critical' ? criticalFiles() : [...FOCAL_SPECS];
    const command = [join(FRONTEND, 'node_modules/@playwright/test/cli.js'), 'test', '--config=playwright.focal.config.ts',
      ...(selection === 'critical' ? ['--grep', criticalGrep()] : []), ...files.map(file => 'e2e/specs/' + file)];
    const test = await run({
      command,
      env: { ...process.env, FOCAL_BASE_URL: server.origin, FOCAL_REPORT: report, FOCAL_OUTPUT: join(workspace, 'results') },
      onChild: spawned => { child = spawned; },
    }, { stdio: 'inherit' });
    child = undefined;
    if (interrupted) throw new Error('QA_FOCAL_INTERRUPTED');

    const result = validateFocalReport(JSON.parse(await readFile(report, 'utf8').catch(() => 'null')), { exitCode: test.code, selection });
    if (server.rejected.length) log(`API requests that reached the server and were rejected (the spec did not intercept them): ${[...new Set(server.rejected)].join(', ')}`);
    log(`PASS ${selection}: ${result.scenarios} scenarios in ${result.files} files, ${Math.round((Date.now() - started) / 1000)}s total`);
    return 0;
  } finally {
    process.off('SIGINT', onInt);
    process.off('SIGTERM', onTerm);
    child?.kill('SIGTERM');
    await server?.close();
    await rm(workspace, { recursive: true, force: true, maxRetries: 3 });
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
