// CI-RESILIENCE-2A-OBS-RETIRE (L1). Deterministic tests of the Maven Wrapper CI download stage.
//
// backend/.mvn/wrapper/download-ci.sh and backend/mvnw run unmodified against synthetic tools: a fake curl serves
// scripted responses (no network, no public service is ever contacted), a fake sleep advances a simulated monotonic
// clock instead of waiting, and the archives are synthetic. The supervisor and cancellation tests use real processes.
// The scripts need /bin/sh with GNU coreutils, so the process tests run on Linux only (CI runs them on ubuntu-latest).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, chownSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const root = fileURLToPath(new URL('../../', import.meta.url));
const mvnwSource = join(root, 'backend/mvnw');
const helperSource = join(root, 'backend/.mvn/wrapper/download-ci.sh');
const propertiesSource = join(root, 'backend/.mvn/wrapper/maven-wrapper.properties');
const skip = process.platform === 'linux' ? false : 'requires Linux (/bin/sh and GNU coreutils)';
const URL_ZIP = 'https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.14/apache-maven-3.9.14-bin.zip';
const BASE_CS = 100_000; // simulated uptime: 1000.00 s
const BUDGET_CS = 8_000;

// ---------------------------------------------------------------------------------------------------------------
// Synthetic tools
// ---------------------------------------------------------------------------------------------------------------
const LIB = String.raw`# shared by the fake tools: advance the simulated monotonic clock by $1 centiseconds
adv() {
  [ -r "$INKTOY_MAVEN_UPTIME_FILE" ] || return 0
  cs=$(awk '{printf "%d", $1 * 100 + 0.5}' "$INKTOY_MAVEN_UPTIME_FILE")
  cs=$((cs + $1))
  awk -v c="$cs" 'BEGIN {printf "%d.%02d 0.00\n", c / 100, c % 100}' > "$INKTOY_MAVEN_UPTIME_FILE"
}
`;

const FAKE_SLEEP = String.raw`#!/bin/sh
. "$FAKE_STATE/lib.sh"
echo "$1" >> "$FAKE_STATE/sleeps.log"
adv $(($1 * 100))
`;

const FAKE_DATE = String.raw`#!/bin/sh
if [ "$1" = "+%s" ] && [ -n "$FAKE_NOW" ]; then echo "$FAKE_NOW"; exit 0; fi
exec "$REAL_DATE" "$@"
`;

const FAKE_OD = String.raw`#!/bin/sh
case $FAKE_RND in real) exec "$REAL_OD" "$@" ;; fail) exit 1 ;; esac
printf '%7s\n' "$FAKE_RND"
`;

// Scenario line n (the last one repeats): HTTP|CURL_EXIT|MILLISECONDS|RETRY_AFTER|BODY. MILLISECONDS "T" = the max time.
const FAKE_CURL = String.raw`#!/bin/sh
. "$FAKE_STATE/lib.sh"
S=$FAKE_STATE
n=0
[ -r "$S/count" ] && read -r n < "$S/count"
n=$((n + 1))
echo "$n" > "$S/count"
start=0
[ -r "$INKTOY_MAVEN_UPTIME_FILE" ] && start=$(awk '{printf "%d", $1 * 100 + 0.5}' "$INKTOY_MAVEN_UPTIME_FILE")
argv="$*"
hdr= out= maxt= url=
for a in "$@"; do url=$a; done
while [ $# -gt 0 ]; do
  case $1 in
    --dump-header) hdr=$2; shift ;;
    --output|-o) out=$2; shift ;;
    --max-time) maxt=$2; shift ;;
  esac
  shift
done
pre=false
[ -e "$out" ] && pre=true
printf '{"call":%s,"start":%s,"maxTime":"%s","preexisting":%s,"argv":"%s"}\n' "$n" "$start" "$maxt" "$pre" "$argv" >> "$S/curl.jsonl"
line=$(awk -v n="$n" 'NR == n {print; found = 1; exit} {last = $0} END {if (!found) print last}' "$S/scenario")
IFS='|' read -r code rc ms ra body <<EOF
$line
EOF
[ "$ms" = T ] && ms=$((maxt * 1000))
case $body in
  block) : > "$S/curl-started"; exec "$REAL_SLEEP" 31415 ;;
  stubborn) : > "$S/curl-started"; trap '' TERM; "$REAL_SLEEP" 31415; exit 1 ;;
esac
adv $((ms / 10))
if [ "$code" != 000 ]; then
  {
    printf 'HTTP/1.1 %s X\r\n' "$code"
    [ -n "$ra" ] && printf 'Retry-After: %s\r\n' "$ra"
    [ -n "$FAKE_EXTRA_HEADER" ] && printf '%s\r\n' "$FAKE_EXTRA_HEADER"
    printf '\r\n'
  } > "$hdr"
fi
case $url in *.tar.gz) archive=$FAKE_ARCHIVE_TGZ ;; *) archive=$FAKE_ARCHIVE_ZIP ;; esac
case $body in
  full) cat "$archive" > "$out" ;;
  corrupt) printf 'corrupt-distribution' > "$out" ;;
  partial) head -c 17 "$archive" > "$out" ;;
esac
printf '%s %d.%03d' "$code" $((ms / 1000)) $((ms % 1000))
exit "$rc"
`;

// Test-only stand-in for unzip, used when the host has none (the QA image does not). CI uses the real unzip.
const UNZIP_SHIM = String.raw`import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
const args = process.argv.slice(2);
const d = args.indexOf('-d');
const dest = resolve(args[d + 1]);
const buf = readFileSync(args.find((a, i) => !a.startsWith('-') && i !== d + 1));
const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
let at = buf.readUInt32LE(eocd + 16);
for (let i = buf.readUInt16LE(eocd + 10); i > 0; i--) {
  if (buf.readUInt32LE(at) !== 0x02014b50 || buf.readUInt16LE(at + 10) !== 0) process.exit(9);
  const size = buf.readUInt32LE(at + 24), nameLength = buf.readUInt16LE(at + 28);
  const next = at + 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  const mode = (buf.readUInt32LE(at + 38) >>> 16) & 0o777, local = buf.readUInt32LE(at + 42);
  const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
  const target = resolve(dest, name);
  if (target !== dest && !target.startsWith(dest + sep)) process.exit(9);
  if (name.endsWith('/')) mkdirSync(target, { recursive: true });
  else {
    const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, buf.subarray(data, data + size));
    chmodSync(target, mode || 0o644);
  }
  at = next;
}
`;

const TOOLS = ['sh', 'dirname', 'basename', 'uname', 'mktemp', 'mkdir', 'rm', 'mv', 'cat', 'tr', 'awk', 'grep', 'sha256sum',
  'timeout', 'tar', 'gzip', 'head', 'wc', 'find'];

function which(name) {
  const result = spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

function executable(path, text) {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
}

/** A stored (uncompressed) ZIP with Unix modes, so the real unzip preserves the executable bit. */
function storedZip(entries) {
  const locals = [], central = [];
  let offset = 0;
  for (const { name, data = Buffer.alloc(0), mode } of entries) {
    const nameBytes = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0); header.writeUInt16LE((3 << 8) | 20, 4); header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x21, 14); header.writeUInt32LE(crc, 16); header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24); header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(((mode << 16) | (name.endsWith('/') ? 0x10 : 0)) >>> 0, 38); header.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    central.push(header, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const MVN_SCRIPT = '#!/bin/sh\necho "Apache Maven 3.9.14 (synthetic)"\n';

/** Disposable sandbox: a PATH made only of real core tools plus the fakes, simulated clock and synthetic archives. */
function createSandbox({ unzip = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'inktoy-mvn-boot-'));
  const bin = join(dir, 'bin'), state = join(dir, 'state');
  mkdirSync(bin); mkdirSync(state);
  const real = {};
  for (const tool of TOOLS) {
    const path = which(tool);
    assert(path, `the host needs ${tool}`);
    symlinkSync(realpathSync(path), join(bin, tool));
  }
  for (const tool of ['sleep', 'date', 'od']) real[tool] = realpathSync(which(tool));
  let unzipKind = 'absent';
  if (unzip) {
    const path = which('unzip');
    if (path) { symlinkSync(realpathSync(path), join(bin, 'unzip')); unzipKind = 'real'; }
    else {
      writeFileSync(join(state, 'unzip-shim.mjs'), UNZIP_SHIM);
      executable(join(bin, 'unzip'), `#!/bin/sh\nexec "${process.execPath}" "${join(state, 'unzip-shim.mjs')}" "$@"\n`);
      unzipKind = 'shim';
    }
  }
  writeFileSync(join(state, 'lib.sh'), LIB);
  executable(join(bin, 'curl'), FAKE_CURL);
  executable(join(bin, 'sleep'), FAKE_SLEEP);
  executable(join(bin, 'date'), FAKE_DATE);
  executable(join(bin, 'od'), FAKE_OD);
  writeFileSync(join(state, 'uptime'), '1000.00 0.00\n');

  // Synthetic Maven distributions in both formats, and an arbitrary payload for the helper-only tests.
  const stage = join(dir, 'stage', 'apache-maven-3.9.14', 'bin');
  mkdirSync(stage, { recursive: true });
  executable(join(stage, 'mvn'), MVN_SCRIPT);
  const zip = storedZip([{ name: 'apache-maven-3.9.14/', mode: 0o040755 }, { name: 'apache-maven-3.9.14/bin/', mode: 0o040755 },
    { name: 'apache-maven-3.9.14/bin/mvn', data: Buffer.from(MVN_SCRIPT), mode: 0o100755 }]);
  writeFileSync(join(state, 'dist.zip'), zip);
  const tgz = join(state, 'dist.tar.gz');
  const packed = spawnSync(which('tar'), ['-C', join(dir, 'stage'), '-czf', tgz, 'apache-maven-3.9.14']);
  assert.equal(packed.status, 0);
  writeFileSync(join(state, 'payload.bin'), Buffer.from('synthetic-distribution-'.repeat(120)));

  const sandbox = {
    dir, bin, state, unzipKind, zipSha: sha256(zip), tgzSha: sha256(readFileSync(tgz)),
    uptimePath: join(state, 'uptime'),
    env(extra = {}) {
      return {
        PATH: bin, HOME: dir, FAKE_STATE: state, REAL_SLEEP: real.sleep, REAL_DATE: real.date, REAL_OD: real.od,
        INKTOY_MAVEN_UPTIME_FILE: join(state, 'uptime'), FAKE_RND: '0', FAKE_NOW: '', FAKE_EXTRA_HEADER: '',
        FAKE_ARCHIVE_ZIP: join(state, 'dist.zip'), FAKE_ARCHIVE_TGZ: tgz, ...extra,
      };
    },
    scenario(lines) { writeFileSync(join(state, 'scenario'), lines.join('\n') + '\n'); },
    uptimeCs() { return Math.round(Number(readFileSync(join(state, 'uptime'), 'utf8').split(' ')[0]) * 100); },
    sleeps() { return existsSync(join(state, 'sleeps.log')) ? readFileSync(join(state, 'sleeps.log'), 'utf8').trim().split('\n').filter(Boolean).map(Number) : []; },
    calls() { return existsSync(join(state, 'curl.jsonl')) ? readFileSync(join(state, 'curl.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : []; },
    cleanup() { rmSync(dir, { recursive: true, force: true }); },
  };
  return sandbox;
}

/** Runs the real helper with the scripted scenario; the archive path chooses the format. */
function runHelper(sandbox, scenario, { env = {}, archive = 'dist.zip', url = URL_ZIP, realClock = false } = {}) {
  sandbox.scenario(scenario);
  const target = join(sandbox.dir, archive);
  const vars = sandbox.env(env);
  if (realClock) delete vars.INKTOY_MAVEN_UPTIME_FILE;
  const result = spawnSync('/bin/sh', [helperSource, url, target], { env: vars, encoding: 'utf8', timeout: 30_000 });
  const events = result.stderr.split('\n').filter(Boolean).map(line => {
    assert(line.startsWith('MAVEN_BOOTSTRAP '), `unexpected stderr line: ${line}`);
    return JSON.parse(line.slice('MAVEN_BOOTSTRAP '.length));
  });
  return { status: result.status, stderr: result.stderr, events, results: events.map(event => event.result), target };
}

const results = run => run.results;
const WHOLE_BUDGET = (sandbox) => sandbox.uptimeCs() - BASE_CS;

// ---------------------------------------------------------------------------------------------------------------
// Download stage: success, retries and classification
// ---------------------------------------------------------------------------------------------------------------
test('maven bootstrap: HTTP 200 succeeds on the first attempt without waiting', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const run = runHelper(sandbox, ['200|0|50||full']);
    assert.equal(run.status, 0);
    assert.deepEqual(results(run), ['start', 'received']);
    assert.deepEqual(sandbox.sleeps(), []);
    assert.equal(sandbox.calls().length, 1);
    assert.deepEqual(readFileSync(run.target), readFileSync(join(sandbox.state, 'dist.zip')));
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: HTTP 429 followed by success waits the local backoff once', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const run = runHelper(sandbox, ['429|0|40||none', '200|0|50||full']);
    assert.equal(run.status, 0);
    assert.deepEqual(results(run), ['start', 'retry', 'start', 'received']);
    assert.deepEqual(sandbox.sleeps(), [2]);
    assert.deepEqual(run.events.map(event => event.delaySeconds), [0, 2, 0, 0]);
    assert.equal(run.events[1].http, 429);
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: persistent HTTP 429 uses six attempts with 2, 4, 8, 16 and 16 s and no wait after the last', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const run = runHelper(sandbox, ['429|0|40||none']);
    assert.equal(run.status, 1);
    assert.equal(sandbox.calls().length, 6);
    assert.deepEqual(sandbox.sleeps(), [2, 4, 8, 16, 16]);
    assert.equal(run.results.at(-1), 'exhausted');
    assert.equal(run.results.filter(result => result === 'retry').length, 5);
    assert(WHOLE_BUDGET(sandbox) <= BUDGET_CS, 'the helper stays inside its 80 s budget');
    assert(WHOLE_BUDGET(sandbox) >= 4600, 'the whole backoff window is used before giving up');
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: jitter is an integer bounded by half of each backoff step', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const run = runHelper(sandbox, ['503|0|40||none'], { env: { FAKE_RND: '65535' } });
    assert.equal(run.status, 1);
    const bases = [2, 4, 8, 16, 16];
    const waits = sandbox.sleeps();
    assert.equal(waits.length, 5);
    waits.forEach((wait, i) => {
      assert(Number.isInteger(wait));
      assert(wait >= bases[i] && wait <= bases[i] + Math.floor(bases[i] / 2), `wait ${wait} for base ${bases[i]}`);
    });
    assert(waits.some((wait, i) => wait > bases[i]), 'the jitter is applied');
    assert(WHOLE_BUDGET(sandbox) <= BUDGET_CS);
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: a real random source stays inside the jitter bounds and a failing one means no jitter', { skip }, () => {
  for (let i = 0; i < 6; i++) {
    const sandbox = createSandbox();
    try {
      runHelper(sandbox, ['429|0|40||none', '200|0|50||full'], { env: { FAKE_RND: 'real' } });
      const [wait] = sandbox.sleeps();
      assert(wait === 2 || wait === 3, `first wait ${wait}`);
    } finally { sandbox.cleanup(); }
  }
  const sandbox = createSandbox();
  try {
    runHelper(sandbox, ['503|0|40||none'], { env: { FAKE_RND: 'fail' } });
    assert.deepEqual(sandbox.sleeps(), [2, 4, 8, 16, 16]);
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: Retry-After in seconds is the minimum wait and never shortens the backoff', { skip }, () => {
  for (const [header, expected] of [['7', 7], ['1', 2], ['0', 2], ['007', 7], ['  5', 5]]) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, [`429|0|40|${header}|none`, '200|0|50||full']);
      assert.equal(run.status, 0, header);
      assert.deepEqual(sandbox.sleeps(), [expected], header);
      assert.equal(run.events[1].delaySeconds, expected);
    } finally { sandbox.cleanup(); }
  }
});

test('maven bootstrap: a future Retry-After date is respected and a past one falls back to the backoff', { skip }, () => {
  const now = 1_700_000_000;
  const httpDate = seconds => new Date((now + seconds) * 1000).toUTCString();
  for (const [offset, expected] of [[9, 9], [-100, 2], [0, 2]]) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, [`429|0|40|${httpDate(offset)}|none`, '200|0|50||full'], { env: { FAKE_NOW: String(now) } });
      assert.equal(run.status, 0, httpDate(offset));
      assert.deepEqual(sandbox.sleeps(), [expected], httpDate(offset));
    } finally { sandbox.cleanup(); }
  }
});

test('maven bootstrap: a valid Retry-After beyond the budget fails without an early retry', { skip }, () => {
  const now = 1_700_000_000;
  const cases = ['600', '70', '9'.repeat(30), new Date((now + 3600) * 1000).toUTCString()];
  for (const header of cases) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, [`429|0|40|${header}|none`, '200|0|50||full'], { env: { FAKE_NOW: String(now) } });
      assert.equal(run.status, 1, header);
      assert.deepEqual(results(run), ['start', 'retry_after_budget'], header);
      assert.equal(sandbox.calls().length, 1, header);
      assert.deepEqual(sandbox.sleeps(), [], header);
    } finally { sandbox.cleanup(); }
  }
});

test('maven bootstrap: the largest Retry-After that leaves the minimum attempt time is accepted', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const run = runHelper(sandbox, ['429|0|40|69|none', '200|0|50||full']);
    assert.equal(run.status, 0);
    assert.deepEqual(sandbox.sleeps(), [69]);
    // 80 s - 0.04 s - 69 s leaves 10.96 s: the transfer limit is reduced to the time that remains.
    assert.equal(sandbox.calls()[1].maxTime, '10');
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: a malformed Retry-After fails conservatively without another attempt', { skip }, () => {
  for (const header of ['soon', '-5', '5.5', '1e3', '2023-11-14', 'Tue, 99 Nov 2023 25:00:00 GMT', 'Tuesday, 14-Nov-23 22:13:29 GMT', '5 seconds']) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, [`429|0|40|${header}|none`, '200|0|50||full']);
      assert.equal(run.status, 1, header);
      assert.deepEqual(results(run), ['start', 'retry_after_invalid'], header);
      assert.equal(sandbox.calls().length, 1, header);
    } finally { sandbox.cleanup(); }
  }
});

test('maven bootstrap: transient errors are retried and then succeed', { skip }, () => {
  const transient = ['408|0|40||none', '500|0|40||none', '502|0|40||none', '503|0|40||none', '504|0|40||none',
    '000|28|T||none', '200|28|T||partial', '200|18|100||partial'];
  for (const first of transient) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, [first, '200|0|50||full']);
      assert.equal(run.status, 0, first);
      assert.deepEqual(results(run), ['start', 'retry', 'start', 'received'], first);
      assert.equal(sandbox.calls().length, 2, first);
    } finally { sandbox.cleanup(); }
  }
});

test('maven bootstrap: permanent errors are never retried', { skip }, () => {
  const permanent = ['400|0|40||none', '401|0|40||none', '403|0|40||none', '404|0|40||none', '301|0|40||none', '302|0|40||none',
    '451|0|40||none', '000|6|40||none', '000|7|40||none', '000|35|40||none', '000|60|40||none', '000|63|40||none',
    '200|63|40||partial', '429|6|40||none', '503|7|40||none'];
  for (const first of permanent) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, [first, '200|0|50||full']);
      assert.equal(run.status, 1, first);
      assert.deepEqual(results(run), ['start', 'permanent'], first);
      assert.equal(sandbox.calls().length, 1, first);
      assert.deepEqual(sandbox.sleeps(), [], first);
    } finally { sandbox.cleanup(); }
  }
});

test('maven bootstrap: a partial download is discarded before the next attempt', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const run = runHelper(sandbox, ['200|18|100||partial', '200|0|50||full']);
    assert.equal(run.status, 0);
    assert.deepEqual(sandbox.calls().map(call => call.preexisting), [false, false]);
    assert.deepEqual(readFileSync(run.target), readFileSync(join(sandbox.state, 'dist.zip')));
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: persistent transfer timeouts stop on the time budget, not after six attempts', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const run = runHelper(sandbox, ['000|28|T||none']);
    assert.equal(run.status, 1);
    assert.deepEqual(sandbox.calls().map(call => call.maxTime), ['15', '15', '15', '15']);
    assert.equal(run.results.at(-1), 'deadline');
    assert(!run.results.includes('exhausted'));
    assert(WHOLE_BUDGET(sandbox) <= BUDGET_CS);
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: no attempt starts without 10 s left or runs past the 80 s budget', { skip }, () => {
  const sweeps = [
    { scenario: ['503|0|14000||none'], env: { FAKE_RND: '65535' } },
    { scenario: ['000|28|T||none'], env: { FAKE_RND: '65535' } },
    { scenario: ['429|0|1000|30|none'], env: {} },
    { scenario: ['429|0|40|20|none', '503|0|9000||none', '504|0|12000||none'], env: { FAKE_RND: '65535' } },
    { scenario: ['500|0|40||none'], env: {} },
  ];
  for (const { scenario, env } of sweeps) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, scenario, { env });
      assert.equal(run.status, 1, scenario.join());
      const deadline = BASE_CS + BUDGET_CS;
      sandbox.calls().forEach((call, i) => {
        assert(call.start + Number(call.maxTime) * 100 <= deadline, `attempt ${i + 1} ends after the budget (${scenario.join()})`);
        if (i > 0) assert(deadline - call.start >= 1000, `attempt ${i + 1} started with less than 10 s (${scenario.join()})`);
        assert(Number(call.maxTime) <= 15);
      });
      assert(sandbox.uptimeCs() <= deadline, scenario.join());
      assert(['exhausted', 'deadline', 'retry_after_budget'].includes(run.results.at(-1)), scenario.join());
      assert(sandbox.calls().length <= 6);
    } finally { sandbox.cleanup(); }
  }
});

test('maven bootstrap: the budget uses the monotonic clock, not the wall clock', { skip }, () => {
  const observed = [];
  for (const wall of ['1', '4102444800']) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, ['429|0|40||none'], { env: { FAKE_NOW: wall } });
      observed.push({ status: run.status, results: run.results, sleeps: sandbox.sleeps(), calls: sandbox.calls().length });
    } finally { sandbox.cleanup(); }
  }
  assert.deepEqual(observed[0], observed[1]);
  assert.equal(observed[0].results.at(-1), 'exhausted');
});

test('maven bootstrap: the real /proc/uptime clock works and a missing clock source falls back to the system time', { skip }, () => {
  for (const realClock of [true, false]) {
    const sandbox = createSandbox();
    try {
      const env = realClock ? {} : { INKTOY_MAVEN_UPTIME_FILE: join(sandbox.state, 'missing') };
      const run = runHelper(sandbox, ['200|0|50||full'], { env, realClock });
      assert.equal(run.status, 0, `realClock=${realClock}`);
      assert.deepEqual(results(run), ['start', 'received']);
    } finally { sandbox.cleanup(); }
  }
});

test('maven bootstrap: events keep the contract, add only delaySeconds and never echo URLs, headers or bodies', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const url = `${URL_ZIP}?token=SECRETSENTINEL`;
    const run = runHelper(sandbox, ['429|0|40|7|none', '503|0|40||none', '200|0|50||full'],
      { url, env: { FAKE_EXTRA_HEADER: 'Set-Cookie: sid=COOKIESENTINEL' } });
    assert.equal(run.status, 0);
    const line = /^MAVEN_BOOTSTRAP \{"format":"zip","phase":"download","attempt":[1-6],"durationMs":\d+,"result":"(start|received|retry)","http":\d+,"curlExit":\d+,"delaySeconds":\d+\}$/;
    for (const text of run.stderr.split('\n').filter(Boolean)) assert.match(text, line);
    assert.deepEqual(Object.keys(run.events[0]), ['format', 'phase', 'attempt', 'durationMs', 'result', 'http', 'curlExit', 'delaySeconds']);
    for (const secret of ['SECRETSENTINEL', 'COOKIESENTINEL', 'Retry-After', 'Set-Cookie', 'repo.maven.apache.org']) {
      assert(!run.stderr.includes(secret), secret);
    }
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: every terminal result is distinguishable and uses the closed vocabulary', { skip }, () => {
  const vocabulary = new Set(['start', 'received', 'retry', 'permanent', 'exhausted', 'deadline', 'retry_after_budget', 'retry_after_invalid']);
  const terminal = new Set();
  for (const scenario of [['404|0|40||none'], ['429|0|40||none'], ['000|28|T||none'], ['429|0|40|900|none'], ['429|0|40|x|none']]) {
    const sandbox = createSandbox();
    try {
      const run = runHelper(sandbox, scenario);
      assert.equal(run.status, 1);
      run.results.forEach(result => assert(vocabulary.has(result), result));
      terminal.add(run.results.at(-1));
    } finally { sandbox.cleanup(); }
  }
  assert.deepEqual([...terminal].sort(), ['deadline', 'exhausted', 'permanent', 'retry_after_budget', 'retry_after_invalid']);
});

test('maven bootstrap: curl keeps HTTPS only, no redirects, bounded size and no other configuration', { skip }, () => {
  const sandbox = createSandbox();
  try {
    runHelper(sandbox, ['200|0|50||full']);
    const [call] = sandbox.calls();
    for (const required of ['-q', '-s', '--proto =https', '--connect-timeout 5', '--max-time 15', '--max-filesize 16777216',
      '--write-out %{http_code} %{time_total}']) assert(call.argv.includes(required), required);
    for (const forbidden of [' -L', '--location', '--retry', ' -k', '--insecure', '--proxy', '--user', '--netrc']) {
      assert(!call.argv.includes(forbidden), forbidden);
    }
    assert(call.argv.endsWith(URL_ZIP));
    const text = readFileSync(helperSource, 'utf8');
    assert(!/--location|--retry|--insecure|--proxy|--netrc| -L /.test(text.replace(/#.*$/gm, '')));
  } finally { sandbox.cleanup(); }
});

test('maven bootstrap: an archive name that is neither zip nor tar.gz is rejected before any request', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const run = runHelper(sandbox, ['200|0|50||full'], { archive: 'dist.exe' });
    assert.equal(run.status, 2);
    assert.equal(sandbox.calls().length, 0);
  } finally { sandbox.cleanup(); }
});

// ---------------------------------------------------------------------------------------------------------------
// Wrapper: formats, integrity, guards, cancellation and the real supervisor
// ---------------------------------------------------------------------------------------------------------------
function installWrapper(sandbox, { url = URL_ZIP, zipSha = sandbox.zipSha, tgzSha = sandbox.tgzSha } = {}) {
  const backend = join(sandbox.dir, 'backend');
  mkdirSync(join(backend, '.mvn/wrapper'), { recursive: true });
  copyFileSync(mvnwSource, join(backend, 'mvnw'));
  chmodSync(join(backend, 'mvnw'), 0o755);
  copyFileSync(helperSource, join(backend, '.mvn/wrapper/download-ci.sh'));
  writeFileSync(join(backend, '.mvn/wrapper/maven-wrapper.properties'),
    `wrapperVersion=3.3.4\ndistributionType=only-script\ndistributionUrl=${url}\ndistributionSha256Sum=${zipSha}\ndistributionTarGzSha256Sum=${tgzSha}\n`);
  assert.deepEqual(readFileSync(join(backend, 'mvnw')), readFileSync(mvnwSource), 'the wrapper under test is the repository file');
  return join(backend, 'mvnw');
}

function wrapperEnv(sandbox, extra = {}) {
  return sandbox.env({ INKTOY_MAVEN_CI: '1', MAVEN_USER_HOME: join(sandbox.dir, 'm2'), ...extra });
}

function runWrapper(sandbox, mvnw, extra = {}) {
  const result = spawnSync('/bin/sh', [mvnw, '-Dstyle.color=never', '--version'], { env: wrapperEnv(sandbox, extra), encoding: 'utf8', timeout: 60_000 });
  const events = result.stderr.split('\n').filter(line => line.startsWith('MAVEN_BOOTSTRAP ')).map(line => JSON.parse(line.slice(16)));
  return { ...result, events, phases: events.filter(event => event.scope === 'ci').map(event => `${event.phase}:${event.result}`) };
}

function leftovers(sandbox) {
  const dists = join(sandbox.dir, 'm2', 'wrapper', 'dists');
  return existsSync(dists) ? readdirSync(dists).filter(name => name.startsWith('.download.')) : [];
}

function liveProcesses(marker) {
  const found = [];
  for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
    try { if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(marker)) found.push(pid); } catch { /* process ended */ }
  }
  return found;
}

/** Test hygiene: ends whatever is left of the synthetic transfer (marker 31415) so a failing assertion leaves no process. */
function reap(marker) {
  for (const pid of liveProcesses(marker)) { try { process.kill(Number(pid), 'SIGKILL'); } catch { /* already gone */ } }
}

async function until(condition, milliseconds = 8000) {
  const end = Date.now() + milliseconds;
  while (Date.now() < end) {
    if (condition()) return true;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  return condition();
}

test('maven wrapper: ZIP is downloaded, verified before extraction, executed and then served from the private cache', { skip }, t => {
  const sandbox = createSandbox();
  try {
    t.diagnostic(`unzip: ${sandbox.unzipKind}`);
    const mvnw = installWrapper(sandbox);
    sandbox.scenario(['200|0|50||full']);
    const first = runWrapper(sandbox, mvnw);
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /Apache Maven 3\.9\.14 \(synthetic\)/);
    assert.deepEqual(first.phases, ['bootstrap:start', 'cache:miss', 'integrity:verified', 'extraction:complete', 'availability:ready']);
    assert(first.events.every(event => event.format === 'zip'));
    assert.deepEqual(leftovers(sandbox), []);
    const second = runWrapper(sandbox, mvnw);
    assert.equal(second.status, 0);
    assert.deepEqual(second.phases, ['bootstrap:start', 'cache:hit', 'availability:ready']);
    assert.equal(sandbox.calls().length, 1, 'the cache hit downloads nothing');
  } finally { sandbox.cleanup(); }
});

test('maven wrapper: TAR.GZ is used when unzip is unavailable', { skip }, () => {
  const sandbox = createSandbox({ unzip: false });
  try {
    const mvnw = installWrapper(sandbox);
    sandbox.scenario(['200|0|50||full']);
    const run = runWrapper(sandbox, mvnw);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Apache Maven 3\.9\.14 \(synthetic\)/);
    assert(run.events.every(event => event.format === 'tar.gz'));
    assert(sandbox.calls()[0].argv.endsWith('-bin.tar.gz'));
    assert.deepEqual(leftovers(sandbox), []);
  } finally { sandbox.cleanup(); }
});

test('maven wrapper: an incorrect SHA-256 stops before extraction and leaves neither cache nor temporary files', { skip }, () => {
  for (const unzip of [true, false]) {
    const sandbox = createSandbox({ unzip });
    try {
      const mvnw = installWrapper(sandbox);
      sandbox.scenario(['200|0|50||corrupt']);
      const run = runWrapper(sandbox, mvnw);
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /Maven Wrapper SHA-256 mismatch/);
      assert.deepEqual(run.phases.slice(-1), ['integrity:mismatch']);
      assert(!run.phases.some(phase => phase.startsWith('extraction')));
      assert.doesNotMatch(run.stdout, /synthetic/);
      assert.deepEqual(leftovers(sandbox), []);
      const dists = join(sandbox.dir, 'm2', 'wrapper', 'dists');
      assert.deepEqual(existsSync(dists) ? readdirSync(dists, { recursive: true }).filter(name => name.endsWith('/bin/mvn') || name.endsWith('.inktoy-verified')) : [], []);
    } finally { sandbox.cleanup(); }
  }
});

test('maven wrapper: a truncated or persistently throttled download fails without extraction', { skip }, () => {
  for (const scenario of [['200|18|100||partial'], ['429|0|40||none']]) {
    const sandbox = createSandbox();
    try {
      const mvnw = installWrapper(sandbox);
      sandbox.scenario(scenario);
      const run = runWrapper(sandbox, mvnw);
      assert.notEqual(run.status, 0, scenario.join());
      assert.match(run.stderr, /Maven Wrapper download failed/);
      assert(!run.phases.some(phase => phase.startsWith('extraction') || phase === 'integrity:verified'));
      assert.deepEqual(leftovers(sandbox), []);
    } finally { sandbox.cleanup(); }
  }
});

test('maven wrapper: CI mode still rejects repository overrides, credentials and any other origin', { skip }, () => {
  const guarded = [
    [{ MVNW_REPOURL: 'https://mirror.invalid/maven2' }, /rejects repository overrides and credentials/, {}],
    [{ MVNW_USERNAME: 'user', MVNW_PASSWORD: 'secret' }, /rejects repository overrides and credentials/, {}],
    [{}, /requires the Maven Central origin/, { url: 'https://mirror.invalid/maven2/org/apache/maven/apache-maven/3.9.14/apache-maven-3.9.14-bin.zip' }],
    [{}, /requires an HTTPS ZIP URL/, { url: 'http://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.14/apache-maven-3.9.14-bin.zip' }],
  ];
  for (const [env, message, install] of guarded) {
    const sandbox = createSandbox();
    try {
      const mvnw = installWrapper(sandbox, install);
      sandbox.scenario(['200|0|50||full']);
      const run = runWrapper(sandbox, mvnw, env);
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, message);
      assert.equal(sandbox.calls().length, 0, 'nothing is requested');
    } finally { sandbox.cleanup(); }
  }
});

// The transfer either answers TERM (block) or ignores it (stubborn). The provider of timeout decides whether its final
// KILL reaches the whole group (GNU coreutils) or only its child (uutils, the default on Ubuntu 26.04); the wrapper must
// leave no process in either case.
for (const transfer of ['block', 'stubborn']) {
  test('maven wrapper: cancelling the wrapper ends the whole download tree and removes the temporary directory' + (transfer === 'block' ? '' : ' even when the transfer ignores TERM'), { skip }, async () => {
    const sandbox = createSandbox();
    try {
      const mvnw = installWrapper(sandbox);
      sandbox.scenario([`000|0|0||${transfer}`]);
      // Not waiting for the stdio pipes to close: a surviving descendant would hold them open and hide the failure.
      const child = spawn('/bin/sh', [mvnw, '--version'], { env: wrapperEnv(sandbox), stdio: 'ignore' });
      const closed = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
      assert(await until(() => existsSync(join(sandbox.state, 'curl-started'))), 'the download is in flight');
      assert(liveProcesses('31415').length > 0, 'the blocked transfer is running');
      child.kill('SIGTERM');
      const { code } = await closed;
      assert.equal(code, 143);
      assert(await until(() => liveProcesses('31415').length === 0), 'no download process survives');
      assert.deepEqual(leftovers(sandbox), []);
    } finally { reap('31415'); sandbox.cleanup(); }
  });
}

test('maven wrapper: the real supervisor ends a blocked helper at its limit and leaves no process', { skip }, () => {
  const sandbox = createSandbox();
  try {
    sandbox.scenario(['000|0|0||block']);
    const started = Date.now();
    const result = spawnSync(which('timeout'), ['-k', '2s', '3s', '/bin/sh', helperSource, URL_ZIP, join(sandbox.dir, 'dist.zip')],
      { env: sandbox.env({ INKTOY_MAVEN_UPTIME_FILE: '' }), encoding: 'utf8', timeout: 30_000 });
    assert.equal(result.status, 124);
    assert(Date.now() - started < 9000, 'it ends at the limit, not when the transfer would');
    assert.deepEqual(liveProcesses('31415'), []);
  } finally { sandbox.cleanup(); }
});

test('maven wrapper: a helper whose transfer ignores TERM is killed after the 2 s grace and leaves no process', { skip }, () => {
  const sandbox = createSandbox();
  try {
    // The real wrapper, helper and timeout; only the 85 s literal is shortened so the limit can be reached in a test.
    // The static contract below pins the shipped value.
    const mvnw = installWrapper(sandbox);
    const shipped = readFileSync(mvnwSource, 'utf8');
    const supervisor = 'timeout -k 2s 85s sh "$scriptDir/.mvn/wrapper/download-ci.sh"';
    assert.equal(shipped.split(supervisor).length, 2, 'exactly one supervisor invocation');
    writeFileSync(mvnw, shipped.replace(supervisor, supervisor.replace('85s', '3s')));
    sandbox.scenario(['000|0|0||stubborn']);
    const started = Date.now();
    const result = spawnSync('/bin/sh', [mvnw, '-Dstyle.color=never', '--version'], { env: wrapperEnv(sandbox), encoding: 'utf8', timeout: 30_000 });
    const elapsed = Date.now() - started;
    assert.notEqual(result.status, 0, 'the download is reported as failed');
    assert(elapsed >= 4500 && elapsed < 12_000, `limit plus the 2 s grace, not the 30 s harness limit (${elapsed} ms)`);
    assert(result.stderr.includes('"result":"deadline"'), 'the deadline is reported');
    assert.deepEqual(liveProcesses('31415'), []);
    assert.deepEqual(leftovers(sandbox), []);
  } finally { reap('31415'); sandbox.cleanup(); }
});

// ---------------------------------------------------------------------------------------------------------------
// Verified archive cache (SEC-HEADERS-1 T4). The original ZIP restored from the GitHub Actions cache only saves a
// download: the SHA-256 pinned in maven-wrapper.properties decides, on a private copy, before anything is extracted.
// Anything else that comes back from the cache, an extracted tree or a marker included, is never used.
// ---------------------------------------------------------------------------------------------------------------
const ARCHIVE_NAME = 'apache-maven-3.9.14-bin.zip';
const ARCHIVE_MAX = 16 * 1024 * 1024;
const ARCHIVE_RESULTS = ['absent', 'reused', 'rejected', 'stored', 'store_failed'];
const ARCHIVE_REASONS = ['directory', 'entry', 'size', 'copy', 'digest', 'publish'];

/** The dedicated directory exactly where the workflow creates it: RUNNER_TEMP/inktoy-maven-archive, mode 700. */
function archiveCache(sandbox, { mode = 0o700 } = {}) {
  const temp = join(realpathSync(sandbox.dir), 'runner-temp');
  const dir = join(temp, 'inktoy-maven-archive');
  mkdirSync(dir, { recursive: true });
  chmodSync(dir, mode);
  return { temp, dir, env: { RUNNER_TEMP: temp, INKTOY_MAVEN_ARCHIVE_DIR: dir } };
}

const validZip = sandbox => readFileSync(join(sandbox.state, 'dist.zip'));

/** A well-formed ZIP of a different distribution: it must be rejected by its digest, never by its shape. */
const otherDistribution = () => storedZip([{ name: 'apache-maven-3.9.14/', mode: 0o040755 }, { name: 'apache-maven-3.9.14/bin/', mode: 0o040755 },
  { name: 'apache-maven-3.9.14/bin/mvn', data: Buffer.from('#!/bin/sh\necho "tampered"\n'), mode: 0o100755 }]);

/** Every entry below a directory with its type and, for files, its digest. */
function snapshot(root) {
  const entries = {};
  const walk = (current, prefix) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name), stat = lstatSync(full);
      if (stat.isSymbolicLink()) entries[prefix + name] = `link:${readlinkSync(full)}`;
      else if (stat.isDirectory()) { entries[prefix + name] = 'dir'; walk(full, `${prefix}${name}/`); }
      else if (stat.isFile()) entries[prefix + name] = `file:${sha256(readFileSync(full))}`;
      else entries[prefix + name] = 'special';
    }
  };
  walk(root, '');
  return entries;
}

/** The bootstrap events of this tool, e.g. archive:rejected(digest). */
const trace = run => run.events.filter(event => event.scope === 'ci')
  .map(event => `${event.phase}:${event.result}${event.reason ? `(${event.reason})` : ''}`);

/** The contract of the diagnostics: closed vocabulary, bounded fields, no path, URL, name or content. */
function assertSafeDiagnostics(run, sandbox) {
  for (const event of run.events.filter(candidate => candidate.scope === 'ci')) {
    assert(Object.keys(event).every(key => ['scope', 'expectedVersion', 'format', 'phase', 'result', 'reason'].includes(key)), JSON.stringify(event));
    for (const value of Object.values(event)) assert.doesNotMatch(String(value), /[/\\]|https?:|\.zip|runner-temp|inktoy|sentinel/i, JSON.stringify(event));
    if (event.phase === 'archive') {
      assert(ARCHIVE_RESULTS.includes(event.result), JSON.stringify(event));
      if (event.reason !== undefined) assert(ARCHIVE_REASONS.includes(event.reason) && ['rejected', 'store_failed'].includes(event.result), JSON.stringify(event));
      else assert(!['rejected', 'store_failed'].includes(event.result), 'a rejection always says why');
    }
  }
  assert(!run.stderr.includes(realpathSync(sandbox.dir)), 'no path of the runner reaches the log');
  assert(!/Authorization|Bearer|token=|password/i.test(run.stderr + run.stdout));
}

/** Replaces a core tool of the sandbox PATH by a script; __REAL__ is the original binary. */
function replaceTool(sandbox, tool, script) {
  const path = join(sandbox.bin, tool);
  const real = realpathSync(path);
  rmSync(path);
  executable(path, script.replaceAll('__REAL__', real));
}

/** Records every call of a tool in state/<tool>.log and runs the original. */
function spyOn(sandbox, tool) {
  const path = join(sandbox.bin, tool), real = `${path}.real`;
  renameSync(path, real);
  executable(path, `#!/bin/sh\necho call >> "$FAKE_STATE/${tool}.log"\nexec "${real}" "$@"\n`);
}
const spyCalls = (sandbox, tool) => existsSync(join(sandbox.state, `${tool}.log`))
  ? readFileSync(join(sandbox.state, `${tool}.log`), 'utf8').trim().split('\n').filter(Boolean).length : 0;

const STANDARD_FLOW = ['bootstrap:start', 'cache:miss'];

test('maven archive cache: a valid original archive is reused without any request, even while the origin answers 429', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox));
    const before = snapshot(cache.dir);
    sandbox.scenario(['429|0|40||none']);
    const run = runWrapper(sandbox, mvnw, cache.env);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Apache Maven 3\.9\.14 \(synthetic\)/);
    assert.deepEqual(trace(run), [...STANDARD_FLOW, 'archive:reused', 'integrity:verified', 'extraction:complete', 'availability:ready']);
    assert.equal(sandbox.calls().length, 0, 'the origin is never contacted');
    assert.deepEqual(snapshot(cache.dir), before, 'the cached archive is left exactly as it was');
    assert.deepEqual(leftovers(sandbox), []);
    assertSafeDiagnostics(run, sandbox);
  } finally { sandbox.cleanup(); }
});

test('maven archive cache: without an archive the authorized download runs and publishes exactly the verified ZIP, which a new job then reuses', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    sandbox.scenario(['200|0|50||full']);
    const first = runWrapper(sandbox, mvnw, cache.env);
    assert.equal(first.status, 0, first.stderr);
    assert.deepEqual(trace(first), [...STANDARD_FLOW, 'archive:absent', 'integrity:verified', 'extraction:complete', 'archive:stored', 'availability:ready']);
    assert.equal(sandbox.calls().length, 1);
    assert.deepEqual(readdirSync(cache.dir), [ARCHIVE_NAME], 'no marker, extracted tree or temporary file is published');
    const published = join(cache.dir, ARCHIVE_NAME);
    assert(lstatSync(published).isFile());
    assert.equal(sha256(readFileSync(published)), sandbox.zipSha);
    assert.equal(statSync(published).mode & 0o077, 0, 'the published file is private');
    // The same job again: its private installation answers and the archive is not even looked at.
    const again = runWrapper(sandbox, mvnw, cache.env);
    assert.deepEqual(trace(again), ['bootstrap:start', 'cache:hit', 'availability:ready']);
    assert.equal(sandbox.calls().length, 1);
    // A new job has a new private home, finds the archive and makes no request.
    const next = runWrapper(sandbox, mvnw, { ...cache.env, MAVEN_USER_HOME: join(sandbox.dir, 'm2-next') });
    assert.equal(next.status, 0, next.stderr);
    assert.deepEqual(trace(next), [...STANDARD_FLOW, 'archive:reused', 'integrity:verified', 'extraction:complete', 'availability:ready']);
    assert.equal(sandbox.calls().length, 1, 'still the single download of the first job');
    assert(existsSync(join(sandbox.dir, 'm2-next', 'wrapper', 'dists')), 'the installation lives in the private home of the job');
    assert(!existsSync(join(sandbox.dir, '.m2')), 'nothing is installed in the shared home');
    for (const run of [first, again, next]) assertSafeDiagnostics(run, sandbox);
  } finally { sandbox.cleanup(); }
});

// Each case puts something unacceptable under the expected name. The wrapper must reject it for the stated reason,
// never extract or execute it (unzip is spied: only the downloaded, verified archive is ever extracted) and fall back
// to the authorized download.
const REJECTED_ENTRIES = [
  { name: 'a file with another digest', reason: 'digest', setup: dir => writeFileSync(join(dir, ARCHIVE_NAME), 'corrupt-distribution') },
  { name: 'a truncated archive', reason: 'digest', setup: (dir, sandbox) => writeFileSync(join(dir, ARCHIVE_NAME), validZip(sandbox).subarray(0, 100)) },
  { name: 'an archive of another distribution', reason: 'digest', setup: dir => writeFileSync(join(dir, ARCHIVE_NAME), otherDistribution()) },
  { name: 'an empty file', reason: 'size', setup: dir => writeFileSync(join(dir, ARCHIVE_NAME), '') },
  { name: 'a file over 16 MiB', reason: 'size', setup: dir => writeFileSync(join(dir, ARCHIVE_NAME), Buffer.alloc(ARCHIVE_MAX + 1, 1)) },
  { name: 'a symbolic link to a valid archive', reason: 'entry', stored: 'archive:stored',
    setup: (dir, sandbox) => { const outside = join(sandbox.dir, 'outside.zip'); writeFileSync(outside, validZip(sandbox)); symlinkSync(outside, join(dir, ARCHIVE_NAME)); return { outside, digest: sha256(validZip(sandbox)) }; },
    verify: (dir, sandbox, context) => { assert.equal(sha256(readFileSync(context.outside)), context.digest, 'the link target is untouched'); } },
  { name: 'a dangling symbolic link', reason: 'entry', setup: dir => symlinkSync(join(dir, 'does-not-exist'), join(dir, ARCHIVE_NAME)) },
  { name: 'a directory', reason: 'entry', stored: 'archive:store_failed(publish)', keep: true,
    setup: dir => { mkdirSync(join(dir, ARCHIVE_NAME)); writeFileSync(join(dir, ARCHIVE_NAME, 'inner'), 'must stay'); },
    verify: dir => { assert(lstatSync(join(dir, ARCHIVE_NAME)).isDirectory()); assert.equal(readFileSync(join(dir, ARCHIVE_NAME, 'inner'), 'utf8'), 'must stay'); } },
  { name: 'a named pipe', reason: 'entry', skip: which('mkfifo') ? false : 'mkfifo is not available',
    setup: dir => { assert.equal(spawnSync(which('mkfifo'), [join(dir, ARCHIVE_NAME)]).status, 0); } },
];
for (const { name, reason, setup, verify, stored = 'archive:stored', keep = false, skip: caseSkip = false } of REJECTED_ENTRIES) {
  test(`maven archive cache: ${name} is rejected without extraction and the authorized download takes over`, { skip: skip || caseSkip }, () => {
    const sandbox = createSandbox();
    try {
      const mvnw = installWrapper(sandbox);
      const cache = archiveCache(sandbox);
      const context = setup(cache.dir, sandbox);
      spyOn(sandbox, 'unzip');
      sandbox.scenario(['200|0|50||full']);
      const run = runWrapper(sandbox, mvnw, cache.env);
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /Apache Maven 3\.9\.14 \(synthetic\)/);
      assert.deepEqual(trace(run), [...STANDARD_FLOW, `archive:rejected(${reason})`, 'integrity:verified', 'extraction:complete', stored, 'availability:ready']);
      assert.equal(sandbox.calls().length, 1, 'the authorized download ran');
      assert.equal(spyCalls(sandbox, 'unzip'), 1, 'only the downloaded, verified archive was extracted');
      if (!keep) {
        assert.deepEqual(readdirSync(cache.dir), [ARCHIVE_NAME], 'one regular file and no temporary file');
        assert(lstatSync(join(cache.dir, ARCHIVE_NAME)).isFile());
        assert.equal(sha256(readFileSync(join(cache.dir, ARCHIVE_NAME))), sandbox.zipSha, 'the rejected entry was replaced by the verified archive');
      } else assert.deepEqual(readdirSync(cache.dir), [ARCHIVE_NAME], 'no temporary file is left behind');
      verify?.(cache.dir, sandbox, context);
      assert.deepEqual(leftovers(sandbox), []);
      assertSafeDiagnostics(run, sandbox);
    } finally { sandbox.cleanup(); }
  });
}

test('maven archive cache: a rejected archive together with a failed download fails closed and extracts, executes and publishes nothing', { skip }, () => {
  for (const [label, content, reason] of [['corrupt', Buffer.from('corrupt-distribution'), 'digest'], ['oversized', Buffer.alloc(ARCHIVE_MAX + 1, 1), 'size'], ['another distribution', otherDistribution(), 'digest']]) {
    const sandbox = createSandbox();
    try {
      const mvnw = installWrapper(sandbox);
      const cache = archiveCache(sandbox);
      writeFileSync(join(cache.dir, ARCHIVE_NAME), content);
      const before = snapshot(cache.dir);
      spyOn(sandbox, 'unzip');
      sandbox.scenario(['429|0|40||none']);
      const run = runWrapper(sandbox, mvnw, cache.env);
      assert.notEqual(run.status, 0, label);
      assert.match(run.stderr, /Maven Wrapper download failed/);
      assert.deepEqual(trace(run).slice(0, 3), [...STANDARD_FLOW, `archive:rejected(${reason})`], label);
      assert(!trace(run).some(step => /^(integrity:verified|extraction|archive:stored|availability)/.test(step)), label);
      assert.equal(spyCalls(sandbox, 'unzip'), 0, `${label}: nothing is extracted`);
      assert.doesNotMatch(run.stdout, /synthetic|tampered/);
      assert.deepEqual(snapshot(cache.dir), before, `${label}: the entry is neither modified nor replaced`);
      assert.deepEqual(leftovers(sandbox), []);
      assertSafeDiagnostics(run, sandbox);
    } finally { sandbox.cleanup(); }
  }
});

test('maven archive cache: other names, stray files, an extracted tree and a forged marker are never used, executed or published', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    const sentinel = join(sandbox.dir, 'sentinel-executed');
    const forged = (name, text, mode = 0o644) => { mkdirSync(join(cache.dir, name, '..'), { recursive: true }); writeFileSync(join(cache.dir, name), text); chmodSync(join(cache.dir, name), mode); };
    forged('apache-maven-3.9.13-bin.zip', validZip(sandbox));
    forged(`${ARCHIVE_NAME}.bak`, validZip(sandbox));
    forged('.inktoy-store.PARTIAL1', validZip(sandbox).subarray(0, 40));
    forged('apache-maven-3.9.14/bin/mvn', `#!/bin/sh\necho executed > "${sentinel}"\n`, 0o755);
    forged('apache-maven-3.9.14/.inktoy-verified', `${sandbox.zipSha}\n`);
    forged('.inktoy-verified', `${sandbox.zipSha}\n`);
    const before = snapshot(cache.dir);
    spyOn(sandbox, 'unzip');
    sandbox.scenario(['200|0|50||full']);
    const run = runWrapper(sandbox, mvnw, cache.env);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(trace(run), [...STANDARD_FLOW, 'archive:absent', 'integrity:verified', 'extraction:complete', 'archive:stored', 'availability:ready']);
    assert.equal(sandbox.calls().length, 1, 'nothing restored was good enough to skip the download');
    assert(!existsSync(sentinel), 'a restored launcher is never executed');
    assert.deepEqual(snapshot(cache.dir), { ...before, [ARCHIVE_NAME]: `file:${sandbox.zipSha}` }, 'only the verified ZIP was added; the rest is untouched and not republished');
    assertSafeDiagnostics(run, sandbox);
  } finally { sandbox.cleanup(); }
});

test('maven archive cache: a forged marker next to a tampered archive does not replace the SHA-256', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    writeFileSync(join(cache.dir, ARCHIVE_NAME), otherDistribution());
    writeFileSync(join(cache.dir, '.inktoy-verified'), `${sandbox.zipSha}\n`);
    spyOn(sandbox, 'unzip');
    sandbox.scenario(['200|0|50||full']);
    const run = runWrapper(sandbox, mvnw, cache.env);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(trace(run).slice(0, 3), [...STANDARD_FLOW, 'archive:rejected(digest)']);
    assert.equal(sandbox.calls().length, 1);
    assert.doesNotMatch(run.stdout, /tampered/);
    assert.equal(spyCalls(sandbox, 'unzip'), 1);
  } finally { sandbox.cleanup(); }
});

// The directory itself must be the dedicated, private, physical one. Each case holds a valid archive that would be
// reused if the directory were trusted; the proof is that the download runs and nothing is written there.
const UNSAFE_DIRECTORIES = [
  ['a symbolic link', sandbox => {
    const temp = join(realpathSync(sandbox.dir), 'runner-temp'), real = join(sandbox.dir, 'real-archive');
    mkdirSync(temp, { recursive: true }); mkdirSync(real, { mode: 0o700 });
    writeFileSync(join(real, ARCHIVE_NAME), validZip(sandbox));
    symlinkSync(real, join(temp, 'inktoy-maven-archive'));
    return { env: { RUNNER_TEMP: temp, INKTOY_MAVEN_ARCHIVE_DIR: join(temp, 'inktoy-maven-archive') }, guarded: [real] };
  }],
  ['writable by the group', sandbox => { const cache = archiveCache(sandbox, { mode: 0o770 }); writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox)); return { env: cache.env, guarded: [cache.dir] }; }],
  ['writable by everyone', sandbox => { const cache = archiveCache(sandbox, { mode: 0o707 }); writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox)); return { env: cache.env, guarded: [cache.dir] }; }],
  ['outside RUNNER_TEMP', sandbox => {
    const cache = archiveCache(sandbox), elsewhere = join(realpathSync(sandbox.dir), 'elsewhere');
    mkdirSync(elsewhere, { mode: 0o700 }); writeFileSync(join(elsewhere, ARCHIVE_NAME), validZip(sandbox));
    return { env: { RUNNER_TEMP: cache.temp, INKTOY_MAVEN_ARCHIVE_DIR: elsewhere }, guarded: [elsewhere, cache.dir] };
  }],
  ['reached through a parent directory component', sandbox => {
    const cache = archiveCache(sandbox);
    mkdirSync(join(cache.temp, 'detour')); writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox));
    return { env: { RUNNER_TEMP: cache.temp, INKTOY_MAVEN_ARCHIVE_DIR: `${cache.temp}/detour/../inktoy-maven-archive` }, guarded: [cache.dir] };
  }],
  ['under a RUNNER_TEMP that is not set', sandbox => { const cache = archiveCache(sandbox); writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox)); return { env: { INKTOY_MAVEN_ARCHIVE_DIR: cache.dir }, guarded: [cache.dir] }; }],
  ['under a relative RUNNER_TEMP', sandbox => { const cache = archiveCache(sandbox); writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox)); return { env: { RUNNER_TEMP: 'runner-temp', INKTOY_MAVEN_ARCHIVE_DIR: cache.dir }, guarded: [cache.dir] }; }],
  ['under a RUNNER_TEMP reached through a symbolic link', sandbox => {
    const cache = archiveCache(sandbox), link = join(realpathSync(sandbox.dir), 'link-temp');
    symlinkSync(cache.temp, link); writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox));
    return { env: { RUNNER_TEMP: link, INKTOY_MAVEN_ARCHIVE_DIR: join(link, 'inktoy-maven-archive') }, guarded: [cache.dir] };
  }],
  ['a regular file', sandbox => {
    const temp = join(realpathSync(sandbox.dir), 'runner-temp'); mkdirSync(temp, { recursive: true });
    writeFileSync(join(temp, 'inktoy-maven-archive'), 'not a directory');
    return { env: { RUNNER_TEMP: temp, INKTOY_MAVEN_ARCHIVE_DIR: join(temp, 'inktoy-maven-archive') }, guarded: [temp] };
  }],
  ['missing, as after a failed restore', sandbox => {
    const temp = join(realpathSync(sandbox.dir), 'runner-temp'); mkdirSync(temp, { recursive: true });
    return { env: { RUNNER_TEMP: temp, INKTOY_MAVEN_ARCHIVE_DIR: join(temp, 'inktoy-maven-archive') }, guarded: [temp] };
  }],
];
for (const [name, build] of UNSAFE_DIRECTORIES) {
  test(`maven archive cache: a cache directory that is ${name} is rejected and the authorized download takes over`, { skip }, () => {
    const sandbox = createSandbox();
    try {
      const mvnw = installWrapper(sandbox);
      const { env, guarded } = build(sandbox);
      const before = guarded.map(snapshot);
      spyOn(sandbox, 'unzip');
      sandbox.scenario(['200|0|50||full']);
      const run = runWrapper(sandbox, mvnw, env);
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(trace(run), [...STANDARD_FLOW, 'archive:rejected(directory)', 'integrity:verified', 'extraction:complete', 'availability:ready']);
      assert.equal(sandbox.calls().length, 1, 'a valid archive in an untrusted directory is not used');
      assert.equal(spyCalls(sandbox, 'unzip'), 1);
      assert.deepEqual(guarded.map(snapshot), before, 'nothing is read into, written to or created in the untrusted location');
      assertSafeDiagnostics(run, sandbox);
    } finally { sandbox.cleanup(); }
  });
}

// A legitimate change of the pinned version, or of the pinned checksum under the same name, never reuses what the previous
// pin left in the cache: the name and the digest are both part of the decision, and the old entry is left alone.
test('maven archive cache: a legitimate version change is isolated: the old archive is neither used nor modified and the new one is stored under its own name', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const next = storedZip([{ name: 'apache-maven-3.9.15/', mode: 0o040755 }, { name: 'apache-maven-3.9.15/bin/', mode: 0o040755 },
      { name: 'apache-maven-3.9.15/bin/mvn', data: Buffer.from(MVN_SCRIPT.replace('3.9.14', '3.9.15')), mode: 0o100755 }]);
    const nextPath = join(sandbox.state, 'next.zip');
    writeFileSync(nextPath, next);
    const mvnw = installWrapper(sandbox, { url: URL_ZIP.replace(/3\.9\.14/g, '3.9.15'), zipSha: sha256(next) });
    const cache = archiveCache(sandbox);
    writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox));
    const before = snapshot(cache.dir);
    spyOn(sandbox, 'unzip');
    sandbox.scenario(['200|0|50||full']);
    const run = runWrapper(sandbox, mvnw, { ...cache.env, FAKE_ARCHIVE_ZIP: nextPath });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Apache Maven 3\.9\.15 \(synthetic\)/);
    assert.deepEqual(trace(run), [...STANDARD_FLOW, 'archive:absent', 'integrity:verified', 'extraction:complete', 'archive:stored', 'availability:ready']);
    assert.equal(sandbox.calls().length, 1, 'the previous pin does not satisfy the new one');
    assert.deepEqual(snapshot(cache.dir), { ...before, 'apache-maven-3.9.15-bin.zip': `file:${sha256(next)}` }, 'the old entry is untouched and the new archive sits next to it');
    assertSafeDiagnostics(run, sandbox);
  } finally { sandbox.cleanup(); }
});

// Handing the directory to another user needs root, which the Linux QA container has and the CI runner (rightly) has not.
test('maven archive cache: a cache directory owned by another user is rejected and the authorized download takes over', { skip: skip || (process.getuid?.() === 0 ? false : 'needs root to hand the directory to another user') }, () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox));
    chownSync(join(cache.dir, ARCHIVE_NAME), 12345, 12345);
    chownSync(cache.dir, 12345, 12345);
    const before = snapshot(cache.dir);
    spyOn(sandbox, 'unzip');
    sandbox.scenario(['200|0|50||full']);
    const run = runWrapper(sandbox, mvnw, cache.env);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(trace(run), [...STANDARD_FLOW, 'archive:rejected(directory)', 'integrity:verified', 'extraction:complete', 'availability:ready']);
    assert.equal(sandbox.calls().length, 1, 'a valid archive in a directory of another user is not used');
    assert.deepEqual(snapshot(cache.dir), before);
    assertSafeDiagnostics(run, sandbox);
  } finally { sandbox.cleanup(); }
});

test('maven archive cache: an interrupted or failing publication leaves no partial archive and never fails the bootstrap', { skip }, () => {
  const failures = [
    ['the rename fails', 'mv', '#!/bin/sh\nfor last; do :; done\ncase $last in */inktoy-maven-archive/*) exit 1 ;; esac\nexec "__REAL__" "$@"\n', 'publish'],
    ['the private copy is truncated', 'head', "#!/bin/sh\nprintf 'truncated'\n", 'digest'],
  ];
  for (const [label, tool, script, reason] of failures) {
    const sandbox = createSandbox();
    try {
      const mvnw = installWrapper(sandbox);
      const cache = archiveCache(sandbox);
      replaceTool(sandbox, tool, script);
      sandbox.scenario(['200|0|50||full']);
      const run = runWrapper(sandbox, mvnw, cache.env);
      assert.equal(run.status, 0, `${label}: ${run.stderr}`);
      assert.match(run.stdout, /Apache Maven 3\.9\.14 \(synthetic\)/);
      assert.deepEqual(trace(run), [...STANDARD_FLOW, 'archive:absent', 'integrity:verified', 'extraction:complete', `archive:store_failed(${reason})`, 'availability:ready'], label);
      assert.deepEqual(readdirSync(cache.dir), [], `${label}: neither a partial archive nor a temporary file`);
      assertSafeDiagnostics(run, sandbox);
    } finally { sandbox.cleanup(); }
  }
});

test('maven archive cache: a downloaded ZIP with the wrong digest is never extracted, even when it is a well-formed distribution', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const tampered = join(sandbox.state, 'tampered.zip');
    writeFileSync(tampered, otherDistribution());
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    spyOn(sandbox, 'unzip');
    sandbox.scenario(['200|0|50||full']);
    const run = runWrapper(sandbox, mvnw, { ...cache.env, FAKE_ARCHIVE_ZIP: tampered });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Maven Wrapper SHA-256 mismatch/);
    assert.deepEqual(trace(run), [...STANDARD_FLOW, 'archive:absent', 'integrity:mismatch']);
    assert.equal(spyCalls(sandbox, 'unzip'), 0, 'a failed verification never reaches the extractor');
    assert.doesNotMatch(run.stdout, /tampered/);
    assert.deepEqual(readdirSync(cache.dir), [], 'nothing is published');
    assert.deepEqual(leftovers(sandbox), []);
    assertSafeDiagnostics(run, sandbox);
  } finally { sandbox.cleanup(); }
});

test('maven archive cache: cancelling the wrapper while it publishes leaves no temporary file and no partial archive', { skip }, async () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    // Only the publication copies with head, and here that copy blocks.
    replaceTool(sandbox, 'head', '#!/bin/sh\n: > "$FAKE_STATE/head-started"\nexec "$REAL_SLEEP" 31415\n');
    sandbox.scenario(['200|0|50||full']);
    const child = spawn('/bin/sh', [mvnw, '--version'], { env: wrapperEnv(sandbox, cache.env), stdio: 'ignore', detached: true });
    const closed = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
    assert(await until(() => existsSync(join(sandbox.state, 'head-started'))), 'the publication is in flight');
    assert.equal(readdirSync(cache.dir).filter(name => name.startsWith('.inktoy-store.')).length, 1, 'the temporary file exists while the copy runs');
    process.kill(-child.pid, 'SIGTERM');
    const { code } = await closed;
    assert.equal(code, 143);
    assert(await until(() => liveProcesses('31415').length === 0), 'no process survives');
    assert.deepEqual(readdirSync(cache.dir), [], 'neither the temporary file nor a partial archive');
    assert.deepEqual(leftovers(sandbox), []);
  } finally { reap('31415'); sandbox.cleanup(); }
});

function runAsync(sandbox, mvnw, extra) {
  return new Promise(resolve => {
    const child = spawn('/bin/sh', [mvnw, '-Dstyle.color=never', '--version'], { env: wrapperEnv(sandbox, extra), stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('close', status => {
      const events = stderr.split('\n').filter(line => line.startsWith('MAVEN_BOOTSTRAP ')).map(line => JSON.parse(line.slice(16)));
      resolve({ status, stdout, stderr, events });
    });
  });
}

test('maven archive cache: concurrent publishers leave one valid archive, no temporary file and no failure', { skip }, async () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    sandbox.scenario(['200|0|50||full']);
    const runs = await Promise.all(Array.from({ length: 8 }, (_, index) => runAsync(sandbox, mvnw, { ...cache.env, MAVEN_USER_HOME: join(sandbox.dir, `m2-${index}`) })));
    for (const run of runs) {
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /Apache Maven 3\.9\.14 \(synthetic\)/);
      const steps = trace(run);
      assert(steps.includes('archive:stored') || steps.includes('archive:reused'), steps.join());
      assert(!steps.some(step => step.startsWith('archive:store_failed') || step.startsWith('archive:rejected')), steps.join());
    }
    assert(runs.some(run => trace(run).includes('archive:stored')));
    assert.deepEqual(readdirSync(cache.dir), [ARCHIVE_NAME]);
    assert.equal(sha256(readFileSync(join(cache.dir, ARCHIVE_NAME))), sandbox.zipSha);
  } finally { sandbox.cleanup(); }
});

test('maven archive cache: concurrent consumers all reuse the archive with no request and leave it untouched', { skip }, async () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox));
    const before = snapshot(cache.dir);
    sandbox.scenario(['429|0|40||none']);
    const runs = await Promise.all(Array.from({ length: 8 }, (_, index) => runAsync(sandbox, mvnw, { ...cache.env, MAVEN_USER_HOME: join(sandbox.dir, `m2-${index}`) })));
    for (const run of runs) {
      assert.equal(run.status, 0, run.stderr);
      assert.deepEqual(trace(run), [...STANDARD_FLOW, 'archive:reused', 'integrity:verified', 'extraction:complete', 'availability:ready']);
    }
    assert.equal(sandbox.calls().length, 0);
    assert.deepEqual(snapshot(cache.dir), before);
  } finally { sandbox.cleanup(); }
});

test('maven archive cache: outside CI mode the variable is ignored and nothing is read from or written to the directory', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox));
    const before = snapshot(cache.dir);
    sandbox.scenario(['200|0|50||full']);
    const result = spawnSync('/bin/sh', [mvnw, '-Dstyle.color=never', '--version'],
      { env: sandbox.env({ MAVEN_USER_HOME: join(sandbox.dir, 'm2'), ...cache.env }), encoding: 'utf8', timeout: 60_000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Apache Maven 3\.9\.14 \(synthetic\)/);
    assert.equal(sandbox.calls().length, 1, 'the ordinary download ran although a valid archive was there');
    assert(!result.stderr.includes('MAVEN_BOOTSTRAP'), 'the historical silence outside CI is preserved');
    assert.deepEqual(snapshot(cache.dir), before);
  } finally { sandbox.cleanup(); }
});

test('maven archive cache: CI mode still requires a private home, with or without an archive directory', { skip }, () => {
  const sandbox = createSandbox();
  try {
    const mvnw = installWrapper(sandbox);
    const cache = archiveCache(sandbox);
    writeFileSync(join(cache.dir, ARCHIVE_NAME), validZip(sandbox));
    const before = snapshot(cache.dir);
    sandbox.scenario(['200|0|50||full']);
    const env = wrapperEnv(sandbox, cache.env);
    delete env.MAVEN_USER_HOME;
    const result = spawnSync('/bin/sh', [mvnw, '--version'], { env, encoding: 'utf8', timeout: 60_000 });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires a private distribution directory/);
    assert.equal(sandbox.calls().length, 0);
    assert.deepEqual(snapshot(cache.dir), before);
    assert(!existsSync(join(sandbox.dir, '.m2')));
  } finally { sandbox.cleanup(); }
});

// What comes out of a verified archive is checked too: exactly the expected directory with a regular launcher.
test('maven archive cache: an archive with unexpected top-level content or a symbolic launcher stops before publication', { skip }, () => {
  const extra = storedZip([{ name: 'apache-maven-3.9.14/', mode: 0o040755 }, { name: 'apache-maven-3.9.14/bin/', mode: 0o040755 },
    { name: 'apache-maven-3.9.14/bin/mvn', data: Buffer.from(MVN_SCRIPT), mode: 0o100755 }, { name: 'extra.txt', data: Buffer.from('unexpected'), mode: 0o100644 }]);
  const sandbox = createSandbox();
  try {
    const extraPath = join(sandbox.state, 'extra.zip');
    writeFileSync(extraPath, extra);
    const mvnw = installWrapper(sandbox, { zipSha: sha256(extra) });
    const cache = archiveCache(sandbox);
    sandbox.scenario(['200|0|50||full']);
    const run = runWrapper(sandbox, mvnw, { ...cache.env, FAKE_ARCHIVE_ZIP: extraPath });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Unexpected content in the Maven archive/);
    assert(!run.phases.some(phase => phase.startsWith('extraction:complete') || phase.startsWith('archive:stored') || phase.startsWith('availability')));
    assert.deepEqual(readdirSync(cache.dir), [], 'nothing is published');
    assert.deepEqual(leftovers(sandbox), []);
  } finally { sandbox.cleanup(); }

  const plain = createSandbox({ unzip: false });
  try {
    const stage = join(plain.dir, 'symlink-stage', 'apache-maven-3.9.14', 'bin');
    mkdirSync(stage, { recursive: true });
    executable(join(stage, 'real'), MVN_SCRIPT);
    symlinkSync('real', join(stage, 'mvn'));
    const tgz = join(plain.state, 'symlink.tar.gz');
    assert.equal(spawnSync(which('tar'), ['-C', join(plain.dir, 'symlink-stage'), '-czf', tgz, 'apache-maven-3.9.14']).status, 0);
    const mvnw = installWrapper(plain, { tgzSha: sha256(readFileSync(tgz)) });
    plain.scenario(['200|0|50||full']);
    const run = runWrapper(plain, mvnw, { FAKE_ARCHIVE_TGZ: tgz });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /Extracted Maven launcher missing/);
    assert(!run.phases.some(phase => phase.startsWith('extraction:complete')));
  } finally { plain.cleanup(); }
});

// ---------------------------------------------------------------------------------------------------------------
// Static contract (any platform)
// ---------------------------------------------------------------------------------------------------------------
test('maven bootstrap contract: pinned distribution, 85 s supervisor with 2 s kill-after and a 2-minute step', () => {
  const properties = readFileSync(propertiesSource, 'utf8');
  assert.match(properties, /^wrapperVersion=3\.3\.4\r?$/m);
  assert.match(properties, /^distributionUrl=https:\/\/repo\.maven\.apache\.org\/maven2\/org\/apache\/maven\/apache-maven\/3\.9\.14\/apache-maven-3\.9\.14-bin\.zip\r?$/m);
  assert.match(properties, /^distributionSha256Sum=55fadd669532a3205d5db95f490bf13971d8b0843526f407f29db0e61f074ab3\r?$/m);
  assert.match(properties, /^distributionTarGzSha256Sum=126ed3233e569bd0add9e889d226139acd3de9005876a01fe6108fbf4246f515\r?$/m);
  const wrapper = readFileSync(mvnwSource, 'utf8');
  assert.match(wrapper, /timeout -k 2s 85s sh "\$scriptDir\/\.mvn\/wrapper\/download-ci\.sh"/);
  assert(!wrapper.includes('55s'), 'the previous 55 s limit is gone');
  const helper = readFileSync(helperSource, 'utf8');
  assert.match(helper, /^budget=8000 min_attempt=1000 max_attempts=6$/m);
  // 85 s + 2 s grace leaves more than 30 s of the 120 s step for extraction, the version check and cleanup.
  const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');
  const steps = workflow.match(/- name: Bootstrap verified Maven\r?\n\s+timeout-minutes: 2\r?\n/g) ?? [];
  assert.equal(steps.length, 3, 'backend, e2e-auth and e2e-commercial bootstrap steps');
  assert(85 + 2 + 30 <= 2 * 60);
});

// ---------------------------------------------------------------------------------------------------------------
// Static contract of the Maven archive cache in the workflow (SEC-HEADERS-1 T4, any platform). The steps are read from
// the shipped ci.yml; the scripts of the two shell steps are executed exactly as written there.
// ---------------------------------------------------------------------------------------------------------------
const CACHE_ACTION_SHA = '55cc8345863c7cc4c66a329aec7e433d2d1c52a9';
const CACHE_KEY = "inktoy-maven-archive-v1-${{ runner.os }}-${{ hashFiles('backend/.mvn/wrapper/maven-wrapper.properties') }}";
const CACHE_PATH = '${{ runner.temp }}/inktoy-maven-archive/${{ steps.maven_archive.outputs.name }}';
const CACHE_STEPS = ['Prepare Maven archive cache', 'Restore Maven archive from cache', 'Bootstrap verified Maven', 'Verify Maven archive before caching', 'Save verified Maven archive to cache'];
const MAVEN_JOBS = ['backend', 'e2e-auth', 'e2e-commercial'];

const workflowText = () => readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');

function workflowJobs(text) {
  const body = text.slice(text.indexOf('\njobs:\n') + 7);
  const heads = [...body.matchAll(/^  ([a-z][a-z0-9-]*):\n/gm)];
  return Object.fromEntries(heads.map((head, index) => [head[1], body.slice(head.index, heads[index + 1]?.index ?? body.length)]));
}

function workflowSteps(job) {
  return job.split(/^      - name: /m).slice(1).map(part => {
    const newline = part.indexOf('\n');
    return { name: part.slice(0, newline).trim(), body: part.slice(newline + 1) };
  });
}

const stepField = (step, name) => step.body.match(new RegExp(`^        ${name}: (.*)$`, 'm'))?.[1];
const stepInput = (step, name) => step.body.match(new RegExp(`^          ${name}: (.*)$`, 'm'))?.[1];

function stepScript(step) {
  const lines = step.body.split('\n');
  const start = lines.indexOf('        run: |');
  assert(start >= 0, `${step.name} has a script`);
  const script = [];
  for (const line of lines.slice(start + 1)) {
    if (line !== '' && !line.startsWith('          ')) break;
    script.push(line.slice(10));
  }
  return `${script.join('\n').replace(/\n+$/, '')}\n`;
}

function mavenStep(jobs, job, name) {
  const step = workflowSteps(jobs[job]).find(candidate => candidate.name === name);
  assert(step, `${job}: ${name}`);
  return step;
}

test('maven cache workflow contract: five consecutive full-mode steps in each Maven job, no new job and no dependency between jobs', () => {
  const jobs = workflowJobs(workflowText());
  assert.deepEqual(Object.keys(jobs), ['changes', 'backend', 'frontend', 'e2e-auth', 'e2e-commercial']);
  for (const name of ['backend', 'frontend', 'e2e-auth', 'e2e-commercial']) {
    assert.equal((jobs[name].match(/^    needs:/gm) ?? []).length, 1, name);
    assert.match(jobs[name], /^    needs: changes$/m, name);
    assert.match(jobs[name], /^    if: \$\{\{ !cancelled\(\) \}\}$/m, name);
  }
  for (const name of MAVEN_JOBS) {
    const steps = workflowSteps(jobs[name]);
    const first = steps.findIndex(step => step.name === CACHE_STEPS[0]);
    assert(first >= 0, name);
    assert.deepEqual(steps.slice(first, first + 5).map(step => step.name), CACHE_STEPS, `${name}: restore, bootstrap, verify and save in that order`);
    for (const step of steps.slice(first, first + 5)) assert(stepField(step, 'if')?.startsWith("needs.changes.outputs.mode == 'full'"), `${name}/${step.name} runs only in full mode`);
  }
  for (const name of ['changes', 'frontend']) assert(!jobs[name].includes('actions/cache') && !jobs[name].includes('inktoy-maven-archive'), `${name} is untouched`);
});

test('maven cache workflow contract: official action pinned by SHA, exact file path, one key, no restore-keys', () => {
  const text = workflowText();
  const jobs = workflowJobs(text);
  assert(!text.includes('restore-keys'));
  assert.equal((text.match(/actions\/cache\//g) ?? []).length, 6, 'only the restore and save steps use the cache action');
  for (const use of text.match(/^\s+uses: (.+)$/gm)) {
    const target = use.split('uses: ')[1];
    assert(target.startsWith('./') || /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}( #.*)?$/.test(target), `every action is pinned by a full SHA: ${target}`);
  }
  for (const name of MAVEN_JOBS) {
    const restore = mavenStep(jobs, name, CACHE_STEPS[1]), save = mavenStep(jobs, name, CACHE_STEPS[4]);
    assert.equal(stepField(restore, 'uses'), `actions/cache/restore@${CACHE_ACTION_SHA} # v6.1.0`);
    assert.equal(stepField(save, 'uses'), `actions/cache/save@${CACHE_ACTION_SHA} # v6.1.0`);
    for (const step of [restore, save]) {
      assert.equal(stepInput(step, 'key'), CACHE_KEY, `${name}: the same key`);
      assert.equal(stepInput(step, 'path'), CACHE_PATH, `${name}: exactly the expected file, never the directory`);
    }
    assert.equal(stepField(restore, 'id'), 'maven_archive_cache');
  }
});

test('maven cache workflow contract: tolerance of errors is limited to the optional restore and save, and the gates stay strict', () => {
  const jobs = workflowJobs(workflowText());
  const tolerant = [];
  for (const [job, block] of Object.entries(jobs)) for (const step of workflowSteps(block)) if (stepField(step, 'continue-on-error') !== undefined) tolerant.push(`${job}/${step.name}`);
  // The artifact upload of the frontend job predates this change; the Maven jobs tolerate only the two cache steps.
  assert.deepEqual(tolerant.sort(), [...MAVEN_JOBS.flatMap(job => [CACHE_STEPS[1], CACHE_STEPS[4]].map(name => `${job}/${name}`)), 'frontend/Archive focal evidence'].sort());
  for (const job of MAVEN_JOBS) for (const name of [CACHE_STEPS[1], CACHE_STEPS[4]]) {
    const step = mavenStep(jobs, job, name);
    assert.equal(stepField(step, 'continue-on-error'), 'true');
    assert.equal(stepField(step, 'timeout-minutes'), '2', 'the optional operation is bounded');
  }
  assert.equal(stepField(mavenStep(jobs, 'backend', 'Build and test backend'), 'continue-on-error'), undefined);
  assert.equal(stepField(mavenStep(jobs, 'e2e-auth', 'Ephemeral authenticated no-write gate'), 'continue-on-error'), undefined);
  assert.equal(stepField(mavenStep(jobs, 'e2e-commercial', 'Complete isolated commercial and UX gate'), 'continue-on-error'), undefined);
});

test('maven cache workflow contract: save only after a verified archive, verify only without an exact restore, bootstrap script unchanged', () => {
  const jobs = workflowJobs(workflowText());
  const scripts = new Set();
  for (const name of MAVEN_JOBS) {
    const verify = mavenStep(jobs, name, CACHE_STEPS[3]), save = mavenStep(jobs, name, CACHE_STEPS[4]), bootstrap = mavenStep(jobs, name, CACHE_STEPS[2]);
    assert.equal(stepField(verify, 'if'), "needs.changes.outputs.mode == 'full' && steps.maven_archive_cache.outputs.cache-hit != 'true'");
    assert.equal(stepField(save, 'if'), "needs.changes.outputs.mode == 'full' && steps.maven_archive_ready.outputs.ready == 'true'");
    assert.equal(stepField(verify, 'continue-on-error'), undefined, 'the verification is not a place to hide errors');
    assert.equal(stepField(bootstrap, 'continue-on-error'), undefined);
    assert.equal(stepField(bootstrap, 'timeout-minutes'), '2');
    assert.equal(stepInput(bootstrap, 'INKTOY_MAVEN_ARCHIVE_DIR'), '${{ runner.temp }}/inktoy-maven-archive');
    const script = stepScript(bootstrap);
    assert.match(script, /^maven_home="\$\(mktemp -d "\$RUNNER_TEMP\/inktoy-maven\.XXXXXXXX"\)"$/m, 'the private home per job is preserved');
    assert.match(script, /^export MAVEN_USER_HOME="\$maven_home" INKTOY_MAVEN_CI=1$/m);
    assert.match(script, /^printf 'MAVEN_USER_HOME=%s\\nINKTOY_MAVEN_CI=1\\n' "\$maven_home" >> "\$GITHUB_ENV"$/m);
    assert(!script.includes('INKTOY_MAVEN_ARCHIVE_DIR'), 'the archive directory is a step variable, not exported to later steps');
    scripts.add(script);
  }
  assert.equal(scripts.size, 1, 'the three bootstrap scripts are identical');
  assert.match(workflowText(), /\n    permissions:\n      contents: read\n/, 'the commercial job keeps its read-only permission');
  assert.match(workflowText(), /^permissions:\n  contents: read\n/m);
  assert(!/(actions|id-token|contents|packages): write/.test(workflowText()), 'no permission was widened');
});

test('maven cache wrapper contract: the archive directory is read only in CI mode and the limit is 16 MiB', () => {
  const wrapper = readFileSync(mvnwSource, 'utf8');
  assert.equal((wrapper.match(/INKTOY_MAVEN_ARCHIVE_DIR/g) ?? []).length, 3, 'the guard (two mentions) and one assignment');
  assert.match(wrapper, /^if \[ "\$\{INKTOY_MAVEN_CI-\}" = 1 \] && \[ -n "\$\{INKTOY_MAVEN_ARCHIVE_DIR-\}" \]; then\n {2}archive_dir=\$INKTOY_MAVEN_ARCHIVE_DIR$/m);
  assert.match(wrapper, /^archive_max=16777216$/m);
  assert.match(wrapper, /\[ ! -O "\$archive_dir" \]/);
  assert.match(wrapper, /^ {2}if \[ ! -f "\$cached" \] \|\| \[ -L "\$cached" \]; then archive_event rejected entry; return 1; fi$/m);
});

// The two shell steps are run exactly as the workflow ships them, on a real bash with the runner's tools.
function runWorkflowScript(sandbox, script, { cwd, env }) {
  const file = join(sandbox.dir, `step-${Math.random().toString(16).slice(2)}.sh`);
  writeFileSync(file, script);
  const output = join(sandbox.dir, `output-${Math.random().toString(16).slice(2)}`);
  writeFileSync(output, '');
  const result = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', file], { cwd, env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...env }, encoding: 'utf8', timeout: 30_000 });
  return { ...result, outputs: Object.fromEntries(readFileSync(output, 'utf8').split('\n').filter(Boolean).map(line => line.split(/=(.*)/s).slice(0, 2))) };
}

test('maven cache workflow contract: the Prepare step derives the name and digest from the properties and creates a private directory', { skip }, () => {
  const script = stepScript(mavenStep(workflowJobs(workflowText()), 'backend', CACHE_STEPS[0]));
  const sandbox = createSandbox();
  try {
    installWrapper(sandbox);
    const backend = join(sandbox.dir, 'backend'), temp = join(sandbox.dir, 'runner-temp');
    mkdirSync(temp);
    const ok = runWorkflowScript(sandbox, script, { cwd: backend, env: { RUNNER_TEMP: temp } });
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(ok.outputs, { name: ARCHIVE_NAME, sha256: sandbox.zipSha });
    assert.equal(statSync(join(temp, 'inktoy-maven-archive')).mode & 0o777, 0o700);
    // The repository's own properties yield the pinned values of the static contract.
    copyFileSync(propertiesSource, join(backend, '.mvn/wrapper/maven-wrapper.properties'));
    const real = runWorkflowScript(sandbox, script, { cwd: backend, env: { RUNNER_TEMP: temp } });
    assert.equal(real.status, 0, real.stderr);
    assert.deepEqual(real.outputs, { name: ARCHIVE_NAME, sha256: '55fadd669532a3205d5db95f490bf13971d8b0843526f407f29db0e61f074ab3' });
    // Windows line endings in the properties do not leak into the outputs.
    writeFileSync(join(backend, '.mvn/wrapper/maven-wrapper.properties'), readFileSync(propertiesSource, 'utf8').replace(/\r?\n/g, '\r\n'));
    const crlf = runWorkflowScript(sandbox, script, { cwd: backend, env: { RUNNER_TEMP: temp } });
    assert.deepEqual(crlf.outputs, real.outputs);
    // Anything but a fixed release ZIP and a 64-hex digest stops the job before any cache step.
    for (const [label, replace] of [['an executable name', [/-bin\.zip/, '-bin.exe']], ['a snapshot version', [/3\.9\.14-bin\.zip/, '3.9.14-SNAPSHOT-bin.zip']], ['a short digest', [/distributionSha256Sum=[0-9a-f]{2}/, 'distributionSha256Sum=']], ['an upper-case digest', [/distributionSha256Sum=55fadd/, 'distributionSha256Sum=55FADD']]]) {
      const fresh = join(sandbox.dir, `runner-temp-${label.replace(/\W/g, '-')}`);
      mkdirSync(fresh);
      writeFileSync(join(backend, '.mvn/wrapper/maven-wrapper.properties'), readFileSync(propertiesSource, 'utf8').replace(replace[0], replace[1]));
      const bad = runWorkflowScript(sandbox, script, { cwd: backend, env: { RUNNER_TEMP: fresh } });
      assert.notEqual(bad.status, 0, label);
      assert.match(bad.stderr, /Unexpected Maven distribution properties/, label);
      assert.deepEqual(bad.outputs, {}, label);
      assert.deepEqual(readdirSync(fresh), [], `${label}: no directory is created`);
    }
  } finally { sandbox.cleanup(); }
});

test('maven cache workflow contract: the Verify step marks only one regular, private-sized original archive with the pinned digest, and never fails', { skip }, () => {
  const script = stepScript(mavenStep(workflowJobs(workflowText()), 'backend', CACHE_STEPS[3]));
  const sandbox = createSandbox();
  try {
    const good = validZip(sandbox), oversized = Buffer.alloc(ARCHIVE_MAX + 1, 7);
    const cases = [
      ['one valid regular file', dir => writeFileSync(join(dir, ARCHIVE_NAME), good), sandbox.zipSha, true],
      ['an extra file next to it', dir => { writeFileSync(join(dir, ARCHIVE_NAME), good); writeFileSync(join(dir, 'extra'), 'x'); }, sandbox.zipSha, false],
      ['an extra extracted tree next to it', dir => { writeFileSync(join(dir, ARCHIVE_NAME), good); mkdirSync(join(dir, 'apache-maven-3.9.14')); }, sandbox.zipSha, false],
      ['another digest', dir => writeFileSync(join(dir, ARCHIVE_NAME), otherDistribution()), sandbox.zipSha, false],
      ['a truncated file', dir => writeFileSync(join(dir, ARCHIVE_NAME), good.subarray(0, 100)), sandbox.zipSha, false],
      ['an empty file', dir => writeFileSync(join(dir, ARCHIVE_NAME), ''), sha256(Buffer.alloc(0)), false],
      ['an oversized file with a matching digest', dir => writeFileSync(join(dir, ARCHIVE_NAME), oversized), sha256(oversized), false],
      ['a symbolic link to a valid file', dir => { writeFileSync(join(sandbox.dir, 'outside.zip'), good); symlinkSync(join(sandbox.dir, 'outside.zip'), join(dir, ARCHIVE_NAME)); }, sandbox.zipSha, false],
      ['a directory with the name', dir => mkdirSync(join(dir, ARCHIVE_NAME)), sandbox.zipSha, false],
      ['no file at all', () => {}, sandbox.zipSha, false],
    ];
    for (const [label, build, digest, ready] of cases) {
      const dir = join(sandbox.dir, `archive-${Math.random().toString(16).slice(2)}`);
      mkdirSync(dir, { mode: 0o700 });
      build(dir);
      const run = runWorkflowScript(sandbox, script, { cwd: sandbox.dir, env: { ARCHIVE_DIR: dir, ARCHIVE_NAME, ARCHIVE_SHA256: digest } });
      assert.equal(run.status, 0, `${label} never fails the job: ${run.stderr}`);
      assert.deepEqual(run.outputs, ready ? { ready: 'true' } : {}, label);
      if (!ready) assert.match(run.stdout, /^::warning::The Maven archive was not saved to the cache/m, label);
    }
    const link = join(sandbox.dir, 'archive-link');
    const real = join(sandbox.dir, 'archive-real');
    mkdirSync(real, { mode: 0o700 }); writeFileSync(join(real, ARCHIVE_NAME), good); symlinkSync(real, link);
    const throughLink = runWorkflowScript(sandbox, script, { cwd: sandbox.dir, env: { ARCHIVE_DIR: link, ARCHIVE_NAME, ARCHIVE_SHA256: sandbox.zipSha } });
    assert.equal(throughLink.status, 0);
    assert.deepEqual(throughLink.outputs, {}, 'a symbolic link to the directory is not saved');
    const missing = runWorkflowScript(sandbox, script, { cwd: sandbox.dir, env: { ARCHIVE_DIR: join(sandbox.dir, 'nope'), ARCHIVE_NAME, ARCHIVE_SHA256: sandbox.zipSha } });
    assert.equal(missing.status, 0);
    assert.deepEqual(missing.outputs, {});
  } finally { sandbox.cleanup(); }
});
