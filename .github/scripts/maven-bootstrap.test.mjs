// CI-RESILIENCE-2A-OBS-RETIRE (L1). Deterministic tests of the Maven Wrapper CI download stage.
//
// backend/.mvn/wrapper/download-ci.sh and backend/mvnw run unmodified against synthetic tools: a fake curl serves
// scripted responses (no network, no public service is ever contacted), a fake sleep advances a simulated monotonic
// clock instead of waiting, and the archives are synthetic. The supervisor and cancellation tests use real processes.
// The scripts need /bin/sh with GNU coreutils, so the process tests run on Linux only (CI runs them on ubuntu-latest).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
    --output) out=$2; shift ;;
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
  'timeout', 'tar', 'gzip', 'head'];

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
