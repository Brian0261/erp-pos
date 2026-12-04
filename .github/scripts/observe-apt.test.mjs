import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { beginSampling, createObserver, parseSocketSnapshot, SOCKET_OFFSETS } from './observe-apt.mjs';

const host = 'azure.archive.ubuntu.com';
const item = 'Get:7 http://azure.archive.ubuntu.com/ubuntu resolute-updates/main amd64v3 libsample amd64 1.2-3ubuntu1 [123 kB]';
const chrome = 'Downloading Chrome for Testing 149.0.7827.55 (playwright chromium v1228) from https://cdn.playwright.dev/builds/cft/chromium.zip';
const ffmpeg = 'FFmpeg (playwright ffmpeg v1011) downloaded to /home/runner/.cache/ms-playwright/ffmpeg-1011';
const fixture = [
  'Installing dependencies...',
  'Hit:2 http://azure.archive.ubuntu.com/ubuntu resolute InRelease',
  'Fetched 5448 kB in 1s (11.0 MB/s)',
  'Need to get 35.1 MB of archives.',
];
const script = fileURLToPath(new URL('observe-apt.mjs', import.meta.url));

function acquire(options) {
  const observer = createObserver(options);
  fixture.forEach((line, index) => observer.ingest(line, index * 1000));
  return observer;
}

function onNextTurn() {
  return new Promise(resolve => setImmediate(resolve));
}

test('keeps index, archive, dpkg and browser phase boundaries and APT aggregates', () => {
  const observer = acquire();
  observer.ingest(item, 4500);
  observer.ingest('Fetched 35.1 MB in 1s (49.0 MB/s)', 5500);
  observer.ingest('Setting up libsample:amd64 (1.2-3ubuntu1) ...', 5600);
  observer.ingest(chrome, 5900);
  observer.ingest(ffmpeg, 6000);
  const { events } = observer.result();
  assert.deepEqual(events.filter(event => event.type === 'phase').map(event => event.phase),
    ['indices', 'archives', 'dpkg', 'browser']);
  assert.deepEqual(events.filter(event => event.type === 'apt_summary').map(event => [
    event.phase, event.bytes, event.aptSeconds, event.aptBytesPerSec,
  ]), [['indices', 5_448_000, 1, 11_000_000], ['archives', 35_100_000, 1, 49_000_000]]);
  assert.equal(events.find(event => event.type === 'get_marker').declaredBytes, 123_000);
  assert.equal(events.at(-1).component, 'FFmpeg');
});

test('detects a quiet transfer once at 90 s from package acquisition', () => {
  const calls = [];
  const observer = acquire({ captureSlow: result => calls.push(result) });
  observer.ingest(item, 4000);
  observer.tick(34_000);
  assert.equal(observer.result().events.at(-1).type, 'no_apt_marker');
  observer.tick(92_999);
  assert.equal(calls.length, 0);
  observer.tick(93_000);
  observer.tick(94_000);
  assert.deepEqual(calls, [{ host, peer: null }]);
  assert.equal(observer.result().events.at(-1).elapsedMs, 90_000);
});

test('leaves slow indices, dpkg, zero pending bytes and browser outside the package timer', () => {
  const observer = createObserver();
  observer.ingest('Installing dependencies...', 0);
  observer.tick(120_000);
  observer.ingest('Need to get 0 B of archives.', 120_000);
  observer.tick(230_000);
  observer.ingest('Setting up libsample (1.2-3ubuntu1) ...', 231_000);
  observer.tick(350_000);
  observer.ingest(chrome, 351_000);
  observer.tick(500_000);
  assert.ok(!observer.result().events.some(event => event.type === 'observation_threshold'));
});

test('records a retry candidate and associates an explicit HTTP status only with an accepted Err', () => {
  const candidates = [];
  const observer = acquire({ captureSlow: candidate => candidates.push(candidate) });
  observer.ingest(item.replace('Get:', 'Ign:'), 4500);
  observer.ingest(item, 5000);
  observer.ingest(item.replace('Get:', 'Err:').replace(' [123 kB]', ''), 5500);
  observer.ingest('503 Service Unavailable [IP: 185.125.190.83 80]', 5600);
  observer.ingest('401 Unauthorized', 5700);
  observer.tick(93_000);
  assert.deepEqual(observer.result().events.filter(event => event.type === 'http_from_error').map(event => event.status), [503]);
  assert.equal(observer.result().events.filter(event => event.type === 'ignore_marker').length, 1);
  assert.deepEqual(candidates, [{ host, peer: { host, address: '185.125.190.83' } }]);
});

test('discards authentication-shaped input, userinfo, query strings and unapproved hosts', () => {
  const observer = acquire();
  const before = observer.result().events.length;
  for (const line of [
    'Authorization: SYNTHETIC-CANARY', 'Cookie: SYNTHETIC-CANARY',
    item.replace('http://', 'http://user:SYNTHETIC-CANARY@'),
    item.replace('/ubuntu', '/ubuntu?SYNTHETIC-CANARY'), item.replace(host, 'internal.invalid'), item.repeat(100),
  ]) observer.ingest(line, 4100);
  assert.equal(observer.result().events.length, before);
});

test('caps text events and still stops sampling when the archive phase ends', () => {
  const phases = [];
  const observer = acquire({ changePhase: phase => phases.push(phase) });
  for (let i = 0; i < 450; i++) observer.ingest(item, 4000 + i);
  observer.ingest('Fetched 35.1 MB in 4min 32s (129 kB/s)', 276_000);
  assert.equal(observer.result().events.length, 320);
  assert.ok(observer.result().dropped > 100);
  assert.equal(phases.at(-1), 'dpkg');
});

test('ignores reserved IPv4 and IPv6 peers even when supplied by the resolver', () => {
  const entries = [
    '0 0 172.16.2.10:51000 185.125.190.83:80 sk:fe4 rtt:31.5/2 retrans:0/3 bytes_received:68000 lastrecv:9100',
    '0 0 [fd00::1234]:51001 [2620:2d:4000:1::103]:443 bytes_received:27372 extra:SYNTHETIC-CANARY',
    '0 0 1.1.1.1:51000 10.0.0.1:443 rtt:1.1/2',
    '0 0 [fd00::1234]:51001 [2001:db8::123]:443 bytes_received:4321',
    '0 0 1.1.1.1:51000 8.8.8.8:443 rtt:2.1/2',
  ];
  const approved = new Set(['185.125.190.83', '2620:2d:4000:1::103', '10.0.0.1', '2001:db8::123']);
  const sockets = parseSocketSnapshot(entries.join('\n'), approved);
  assert.deepEqual(sockets.map(row => row.bytesReceived), [68000, 27372]);
  assert.deepEqual(sockets.map(row => row.txRetransTotal), [3, null]);
  assert.doesNotMatch(JSON.stringify(sockets), /172\.16|fd00|CANARY|10\.0\.0\.1|2001:db8/);
});

test('uses one bounded resolver lookup and twelve nonoverlapping samples with per-socket deltas', async () => {
  const reports = [];
  const calls = [];
  const timers = [];
  let at = 0;
  let counter = 0;
  const cancel = beginSampling({
    host,
    report: event => reports.push(event),
    async run(path, args, timeout) {
      calls.push({ path, args, timeout });
      if (path.endsWith('getent')) return '185.125.190.83 STREAM mirror\n10.0.0.1 STREAM mirror\n';
      counter += 5000;
      return '0 0 10.0.0.2:50000 185.125.190.83:80 sk:afe bytes_received:' + counter;
    },
    now: () => at,
    later(fn, delay) { timers.push({ fn, delay }); },
  });
  try {
    await onNextTurn();
    for (const offset of SOCKET_OFFSETS.slice(1)) {
      const { fn, delay } = timers.shift();
      at += delay;
      assert.equal(at, offset);
      fn();
      await onNextTurn();
    }
    assert.equal(timers.length, 0);
    assert.deepEqual(calls[0], { path: '/usr/bin/getent', args: ['ahosts', host], timeout: 2000 });
    assert.equal(calls.length, 13);
    assert.ok(calls.slice(1).every(call => call.path.endsWith('/ss') && call.timeout === 750));
    assert.equal(reports.length, 12);
    assert.equal(reports[0].sockets[0].receivedDelta, null);
    assert.equal(reports[1].sockets[0].receivedDelta, 5000);
    assert.equal(reports[1].sockets[0].socketTag, reports[0].sockets[0].socketTag);
    assert.doesNotMatch(JSON.stringify(reports), /afe|10\.0\.0\.2|:50000"/);
  } finally {
    cancel();
  }
});

test('cancels an in-flight sample and uses an APT error candidate without DNS', async () => {
  const reports = [];
  const calls = [];
  let reply;
  const cancel = beginSampling({
    host, peer: { host, address: '185.125.190.83' }, report: event => reports.push(event),
    run: (...args) => { calls.push(args); return new Promise(resolve => { reply = resolve; }); },
  });
  assert.match(calls[0][0], /\/ss$/);
  cancel();
  assert.equal(calls[0][3].aborted, true);
  reply('0 0 10.0.0.2:50000 185.125.190.83:80 bytes_received:16800');
  await onNextTurn();
  assert.deepEqual(reports, []);
});

test('an unavailable socket command produces a typed record rather than an invented measurement', async () => {
  const reports = [];
  const cancel = beginSampling({
    host, peer: { host, address: '185.125.190.83' }, report: event => reports.push(event),
    run: async () => null,
  });
  try {
    await onNextTurn();
    assert.deepEqual(reports, [{ type: 'tcp_sample', host, correlation: 'unavailable',
      sockets: [], reason: 'socket_query_failed' }]);
  } finally { cancel(); }
});

test('CLI writes limited NDJSON and uses Bash status for the final event', t => {
  const directory = mkdtempSync(join(tmpdir(), 'inktoy-apt-test-'));
  const file = join(directory, 'capture.ndjson');
  t.after(() => { rmSync(file, { force: true }); rmdirSync(directory); });
  const input = fixture.join('\n') + '\n' + item.repeat(800) + '\n' + ('SYNTHETIC-CANARY' + 'X'.repeat(6000) + '\n').repeat(700)
    + (item + '\n').repeat(450) + 'Fetched 35.1 MB in 21min 36s (27.1 kB/s)\n';
  const observed = spawnSync(process.execPath, ['--max-old-space-size=32', script, 'capture', file], { input, encoding: 'utf8', timeout: 5000 });
  assert.equal(observed.status, 0, observed.stderr);
  const finished = spawnSync(process.execPath, [script, 'finish', file, '42', '9'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(finished.status, 0, finished.stderr);
  const body = readFileSync(file, 'utf8');
  assert.ok(Buffer.byteLength(body) <= 256 * 1024);
  assert.doesNotMatch(body + observed.stdout + observed.stderr, /SYNTHETIC-CANARY|http:\/\//);
  const events = body.trimEnd().split('\n').map(JSON.parse);
  assert.equal(events[0].type, 'start');
  const close = events.at(-2);
  assert.equal(close.type, 'capture_end');
  assert.ok(close.dropped > 100 && close.ignoredLong > 700);
  assert.equal(events.at(-1).installerExit, 42);
  assert.equal(events.at(-1).observer, 'degraded');
});

test('refuses to finalize missing, malformed or preexisting captures', t => {
  const directory = mkdtempSync(join(tmpdir(), 'inktoy-apt-invalid-'));
  const file = join(directory, 'capture.ndjson');
  t.after(() => { rmSync(file, { force: true }); rmdirSync(directory); });
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { input: '', timeout: 5000 }).status;
  assert.notEqual(run('finish', file, '0', '0'), 0);
  writeFileSync(file, '{"type":"partial"');
  assert.notEqual(run('finish', file, '0', '0'), 0);
  assert.notEqual(run('capture', file), 0);
  assert.equal(readFileSync(file, 'utf8'), '{"type":"partial"');
});


test('classifies representative diagnostics with a closed vocabulary and no source text', () => {
  const observer = acquire();
  const examples = [
    ["E: The repository 'http://invalid:user-canary@example.invalid resolute InRelease' is not signed.", 'repository_signature'],
    ['E: Write error - write (28: No space left on device)', 'disk_space'],
    ['W: GPG error: http://user-canary@example.invalid NO_PUBKEY A0B1C2D3', 'signature_verification', 'warning'],
    ['E: Failed to fetch http://example.invalid/pkg.deb  Hash Sum mismatch', 'integrity'],
    ["E: Failed to fetch http://example.invalid/pkg.deb  Temporary failure resolving 'my-canary'", 'dns'],
    ['E: Could not connect to example.invalid:80 (111: Connection refused)', 'connection_refused'],
    ['E: Could not connect to example.invalid:80 (110: Connection timed out)', 'timeout'],
    ['E: Failed to fetch http://example.invalid/pkg.deb', 'package_acquisition'],
    ['E: Unable to correct problems, you have held broken packages.', 'dependencies'],
    ['dpkg: error processing package example (--configure):', 'dpkg'],
    ['E: Unfamiliar explicit error /home/user-canary', 'unclassified'],
  ];
  examples.forEach(([line], i) => assert.ok(observer.ingest(line, 4000 + i)));
  const { diagnostics } = observer.result();
  assert.deepEqual(diagnostics.map(d => [d.category, d.severity]), examples.map(([, category, severity]) => [category, severity ?? 'error']));
  for (const diagnostic of diagnostics) {
    assert.deepEqual(Object.keys(diagnostic).sort(), ['atMs', 'category', 'count', 'phase', 'severity']);
  }
  assert.doesNotMatch(JSON.stringify(diagnostics), /canary|example\.invalid|https?:|\/home/);
});

test('distinguishes warnings and retry details from errors and keeps browser diagnosis specific', () => {
  const observer = acquire();
  observer.ingest(item.replace('Get:', 'Err:'), 4000);
  observer.ingest("  Temporary failure resolving 'canary.invalid'", 4001);
  observer.ingest('W: Some index files failed to download. They have been ignored.', 4100);
  observer.ingest('Fetched 35.1 MB in 1s (49.0 MB/s)', 5000);
  observer.ingest(chrome, 5100);
  observer.ingest('Error: Download failed: server returned code 502. URL: https://canary.invalid/', 5200);
  observer.ingest('Failed to install browsers', 5300);
  observer.ingest('Error: Failed to download Chrome for Testing 149.0.7827.55, caused by', 5400);
  assert.deepEqual(observer.result().diagnostics.map(d => [d.phase, d.category, d.severity]), [
    ['archives', 'dns', 'attempt'],
    ['archives', 'package_acquisition', 'warning'],
    ['browser', 'browser_download', 'attempt'],
    ['browser', 'unclassified', 'error'],
    ['browser', 'browser_download', 'error'],
  ]);
});

test('critical diagnostics outlive the ordinary event cap in the artifact and safe console', t => {
  const directory = mkdtempSync(join(tmpdir(), 'inktoy-apt-diagnostic-'));
  const file = join(directory, 'capture.ndjson');
  t.after(() => { rmSync(file, { force: true }); rmdirSync(directory); });
  const secret = 'SYNTHETIC-CANARY';
  const input = fixture.join('\n') + '\n' + (item + '\n').repeat(1000)
    + 'Authorization: ' + secret + ' No space left on device\n'
    + "E: The repository 'http://" + secret + "@example.invalid/ubuntu' is not signed.\n"
    + ('E: Write error - write (28: No space left on device)\n').repeat(200);
  const observed = spawnSync(process.execPath, [script, 'capture', file], { input, encoding: 'utf8', timeout: 5000 });
  assert.equal(observed.status, 0, observed.stderr);
  assert.match(observed.stdout, /diagnostic: error repository_signature phase=archives/);
  assert.equal(observed.stdout.match(/diagnostic: error disk_space/g)?.length, 1);
  const finished = spawnSync(process.execPath, [script, 'finish', file, '100', '0'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(finished.status, 0);
  const body = readFileSync(file, 'utf8');
  const records = body.trimEnd().split('\n').map(JSON.parse);
  assert.ok(Buffer.byteLength(body) <= 262_144);
  assert.doesNotMatch(body + observed.stdout + observed.stderr, /SYNTHETIC-CANARY|No space left|http:\/\//);
  assert.deepEqual(records.find(record => record.type === 'diagnostics').entries.map(d => [d.category, d.count]), [
    ['repository_signature', 1], ['disk_space', 200],
  ]);
  assert.equal(records.at(-2).complete, true);
  assert.equal(records.at(-1).installerExit, 100);
  assert.equal(records.at(-1).observer, 'ok');
});

test('marks a partial artifact degraded even when the observer exited early with zero', t => {
  const directory = mkdtempSync(join(tmpdir(), 'inktoy-apt-early-'));
  const file = join(directory, 'capture.ndjson');
  t.after(() => { rmSync(file, { force: true }); rmdirSync(directory); });
  writeFileSync(file, '{"schema":1,"type":"start"}\n');
  const finished = spawnSync(process.execPath, [script, 'finish', file, '42', '0'], { encoding: 'utf8', timeout: 5000 });
  assert.equal(finished.status, 0);
  assert.match(finished.stderr, /APT observation incomplete/);
  const result = readFileSync(file, 'utf8').trimEnd().split('\n').map(JSON.parse).at(-1);
  assert.equal(result.installerExit, 42);
  assert.equal(result.observer, 'degraded');
});
