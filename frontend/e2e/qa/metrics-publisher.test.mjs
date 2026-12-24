import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// PREPROD-GATE-1 P6. COMPORTAMIENTO de publish-metrics.sh contra un CloudWatch FALSO y local: TLS real, curl real y firma SigV4 comprobada con una
// implementacion independiente (la de este archivo), anclada al ejemplo publicado por AWS. Sin AWS, sin credenciales reales y sin red externa.
// El script se ejecuta sin cambios: un `curl` de prueba en el PATH solo redirige la conexion y anade la CA sintetica.

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = join(REPO, 'deploy', 'production', 'scripts', 'publish-metrics.sh');
const skipReason = process.platform !== 'linux' ? 'requires Linux (bash, curl with --aws-sigv4): run it in the QA Linux image' : false;
const NAMES = ['BackupAgeSeconds', 'ChecksInCrit', 'CpuUsedPercent', 'DiskUsedPercent', 'FullBackupAgeSeconds', 'MemoryAvailablePercent', 'PgWalMegabytes', 'TlsCertDaysLeft', 'UnhealthyServices', 'UnprotectedWalSeconds'];

const sha = value => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();
const sigV4 = ({ secret, method, path, query, headers, signed, body, date, scope }) => {
  const canonical = [method, path, query, ...signed.map(name => `${name}:${headers[name].trim().replace(/ +/g, ' ')}`), '', signed.join(';'), sha(body)].join('\n');
  const [day, region, service] = scope.split('/');
  const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), service), 'aws4_request');
  return hmac(key, ['AWS4-HMAC-SHA256', date, scope, sha(canonical)].join('\n')).toString('hex');
};
// Credencial sintetica por ejecucion: nada con forma de clave queda escrito en el repositorio.
const KEY = `AKIA${randomBytes(16).toString('hex').toUpperCase().slice(0, 16)}`;
const SECRET = randomBytes(30).toString('base64');

describe('PREPROD-GATE-1 P6: publish-metrics.sh', { skip: skipReason, concurrency: true }, () => {
  let root; let server; let port; let runs = 0;
  const requests = new Map();
  const reply = (res, status, code) => { res.writeHead(status, { 'content-type': 'text/xml' }); res.end(code ? `<ErrorResponse><Error><Code>${code}</Code><Message>User: arn:aws:iam::123456789012:user/qa ${KEY}</Message></Error></ErrorResponse>` : '<PutMetricDataResponse/>'); };

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'inktoy-metrics-')); mkdirSync(join(root, 'bin'));
    const ssl = (...args) => { const run = spawnSync('openssl', args, { cwd: root, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr); };
    for (const [name, host] of [['tls', 'monitoring.us-east-2.amazonaws.com'], ['other', 'otro.invalid']]) {
      ssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host}`, '-keyout', `${name}.key`, '-out', `${name}.crt`);
    }
    const real = spawnSync('bash', ['-c', 'command -v curl'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(join(root, 'bin', 'curl'), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "$QA_DIR/argv"\nexec ${real} -q --connect-to "::$QA_CONNECT" --cacert "$QA_CA" "$@"\n`); chmodSync(join(root, 'bin', 'curl'), 0o755);
    // Copia identica salvo los limites de tiempo de curl, para agotarlos sin esperar diez segundos.
    let text = readFileSync(SCRIPT, 'utf8');
    for (const [from, to] of [['--connect-timeout 5 ', '--connect-timeout 1 '], ['--max-time 10 ', '--max-time 1 ']]) { assert.equal(text.split(from).length, 2, `anchor must occur exactly once: ${from}`); text = text.replace(from, to); }
    writeFileSync(join(root, 'short.sh'), text);
    server = createServer({ key: readFileSync(join(root, 'tls.key')), cert: readFileSync(join(root, 'tls.crt')) }, (req, res) => {
      const chunks = []; req.on('data', chunk => chunks.push(chunk)); req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8'); const auth = /Credential=([^/]+)\/([^,]+), ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]{64})$/.exec(req.headers.authorization ?? '');
        const [, id, scope, signedHeaders, signature] = auth ?? []; const form = new URLSearchParams(body);
        const mode = form.get([...form.keys()].find(name => form.get(name) === 'ChecksInCrit').replace('MetricName', 'Value'));
        requests.set(mode, [...(requests.get(mode) ?? []), { req, body, id, scope }]);
        const valid = id === KEY && signature === sigV4({ secret: SECRET, method: req.method, path: '/', query: '', headers: req.headers, signed: signedHeaders.split(';'), body, date: req.headers['x-amz-date'], scope });
        if (!valid) return reply(res, 403, id === KEY ? 'SignatureDoesNotMatch' : 'InvalidClientTokenId');
        if (mode === '9001' || mode === '9005') return reply(res, 503, 'ServiceUnavailable');
        if (mode === '9002') return undefined;                                              // acepta y no contesta
        if (mode === '9003') return res.writeHead(302, { location: 'https://otro.invalid/' }).end();
        if (mode === '9004') return reply(res, 400, 'Throttling');
        return reply(res, 200);
      });
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done)); port = server.address().port;
  });
  after(() => { server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force: true }); });

  // `mode` viaja como valor de ChecksInCrit: identifica la solicitud de cada caso.
  const sample = (mode, { age = 5, drop = [], extra = '' } = {}) => [`collected_at=${Math.floor(Date.now() / 1000) - age}`, `ChecksInCrit=${mode}`,
    ...NAMES.filter(name => name !== 'ChecksInCrit' && !drop.includes(name)).map((name, index) => `${name}=${index + 1}`)].join('\n') + `\n${extra}`;
  const setup = () => { const dir = join(root, `run-${++runs}`); mkdirSync(join(dir, 'state'), { recursive: true }); return dir; };
  const publish = async (content, { dir = setup(), secret = SECRET, key = KEY, cred = `access_key_id=${key}\nsecret_access_key=${secret}\n`, connect = `127.0.0.1:${port}`, ca = 'tls.crt', script = SCRIPT, args = [] } = {}) => {
    if (content !== null) writeFileSync(join(dir, 'metrics'), content);
    if (cred !== null) writeFileSync(join(dir, 'cred'), cred);
    const child = spawn('bash', [script, '--metrics-file', join(dir, 'metrics'), '--credentials-file', join(dir, 'cred'), '--state-dir', join(dir, 'state'), '--region', 'us-east-2', '--namespace', 'InkToy/preprod', ...args],
      { env: { PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}`, QA_DIR: dir, QA_CONNECT: connect, QA_CA: join(root, ca), TMPDIR: dir } });
    let stdout = ''; let stderr = ''; child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
    const status = await new Promise(done => { child.on('close', done); });
    const argv = existsSync(join(dir, 'argv')) ? readFileSync(join(dir, 'argv'), 'utf8') : '';
    for (const text of [stdout, stderr, argv]) assert.ok(!text.includes(KEY) && !text.includes(SECRET) && !/arn:aws|123456789012/.test(text), 'no credential, account or user may leak');
    return { status, stdout, stderr, calls: argv.split('\n').filter(Boolean).length, dir };
  };
  const refused = async (reason, content, options) => { const run = await publish(content, options); assert.equal(run.status, 1, run.stdout); assert.match(run.stderr, new RegExp(`^METRICS_NOT_PUBLISHED reason=${reason}`)); return run; };

  it('the independent SigV4 verifier reproduces the signature published by AWS', () => {
    const headers = { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', host: 'iam.amazonaws.com', 'x-amz-date': '20150830T123600Z' };
    assert.equal(sigV4({ secret: ['wJalrXUtnFEMI', 'K7MDENG+bPxRfiCYEXAMPLEKEY'].join('/'), method: 'GET', path: '/', query: 'Action=ListUsers&Version=2010-05-08', headers, signed: Object.keys(headers), body: '', date: '20150830T123600Z', scope: '20150830/us-east-1/iam/aws4_request' }),
      '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7');
  });

  it('sends the ten metrics in ONE signed request, with the time of the measurement and no dimensions', async () => {
    const run = await publish(sample(100, { age: 40 }));
    assert.equal(run.status, 0, run.stderr); assert.equal(run.stdout, 'METRICS_PUBLISHED count=10 absent=\n'); assert.equal(run.calls, 1);
    const [{ req, body, scope }, ...more] = requests.get('100'); assert.equal(more.length, 0);
    assert.equal(req.method, 'POST'); assert.equal(req.headers.host, 'monitoring.us-east-2.amazonaws.com'); assert.match(scope, /^\d{8}\/us-east-2\/monitoring\/aws4_request$/);
    const form = new URLSearchParams(body); assert.equal(form.get('Action'), 'PutMetricData'); assert.equal(form.get('Version'), '2010-08-01'); assert.equal(form.get('Namespace'), 'InkToy/preprod');
    assert.deepEqual(NAMES.map((_, index) => form.get(`MetricData.member.${index + 1}.MetricName`)), NAMES);
    assert.equal([...form.keys()].length, 3 + 10 * 4); assert.ok(!/Dimension|StorageResolution/.test(body));
    const age = (Date.now() - Date.parse(form.get('MetricData.member.1.Timestamp'))) / 1000; assert.ok(age >= 39 && age < 60, `timestamp is the collection time (${age})`);
  });

  it('omits what could not be measured and says so: never a made-up value', async () => {
    const run = await publish(sample(101, { drop: ['TlsCertDaysLeft', 'BackupAgeSeconds'] }));
    assert.equal(run.stdout, 'METRICS_PUBLISHED count=8 absent=BackupAgeSeconds,TlsCertDaysLeft\n'); assert.ok(!/TlsCertDaysLeft|BackupAgeSeconds/.test(requests.get('101')[0].body.replaceAll('FullBackupAgeSeconds', '')));
  });

  it('never repeats an old sample nor sends one without the heartbeat: a stopped monitor must show as missing data', async () => {
    await refused('STALE', sample(110, { age: 91 })); await refused('STALE', sample(110, { age: -30 })); await refused('NO_METRICS', null);
    await refused('INVALID_METRICS', 'collected_at=1\nCpuUsedPercent=5\n'); await refused('INVALID_METRICS', ''); assert.equal(requests.get('110'), undefined);
  });

  it('is a closed list: anything other than the ten names with whole numbers is rejected before connecting', async () => {
    for (const extra of ['Cliente=5\n', 'ChecksInCrit=1\n', 'CpuUsedPercent=Juan\n', 'texto libre\n', 'DiskUsedPercent=1&Namespace=X\n', '=5\n']) {
      const run = await refused('INVALID_METRICS', sample(120, { extra })); assert.equal(run.calls, 0, extra);
    }
  });

  it('AWS unavailable, throttled, silent or redirecting: one attempt, a reason, and no retry loop', async () => {
    const started = Date.now();
    const results = await Promise.all([refused('HTTP_503 code=ServiceUnavailable', sample(9001)), refused('TIMEOUT', sample(9002), { script: join(root, 'short.sh') }), refused('HTTP_302 code=none', sample(9003)), refused('HTTP_400 code=Throttling', sample(9004))]);
    for (const run of results) assert.equal(run.calls, 1);
    for (const mode of ['9001', '9002', '9003', '9004']) assert.equal(requests.get(mode).length, 1, `${mode}: curl must not retry on its own either`);
    assert.ok(Date.now() - started < 10_000);
  });

  it('network down: name that does not resolve and refused connection', async () => {
    await refused('NETWORK curl=6', sample(130), { connect: 'no-existe.invalid:443' }); await refused('NETWORK curl=7', sample(130), { connect: '127.0.0.1:1' });
  });

  it('does not send to an endpoint whose certificate is not trusted', async () => { await refused('TLS curl=60', sample(140), { ca: 'other.crt' }); assert.equal(requests.get('140'), undefined); });

  it('invalid credentials: wrong secret, unknown key, bad format and missing file', async () => {
    await refused('HTTP_403 code=SignatureDoesNotMatch', sample(150), { secret: randomBytes(30).toString('base64') });
    await refused('HTTP_403 code=InvalidClientTokenId', sample(151), { key: `AKIA${'Z'.repeat(16)}` });
    for (const cred of ['', `access_key_id=${KEY}\n`, `access_key_id=${KEY}\nsecret_access_key=corta\n`, `access_key_id=${KEY}\nsecret_access_key=${SECRET.slice(0, 39)}"\n`]) assert.equal((await refused('CREDENTIALS_FORMAT', sample(152), { cred })).calls, 0);
    assert.equal((await refused('CREDENTIALS_UNREADABLE', sample(152), { cred: null })).calls, 0);
  });

  it('limits the frequency, also after a failure, and recovers by itself on a later run', async () => {
    const dir = setup(); await refused('HTTP_503', sample(9005), { dir });
    const second = await publish(sample(160), { dir }); assert.equal(second.status, 0); assert.equal(second.stdout, 'METRICS_SKIPPED reason=RATE_LIMIT\n'); assert.equal(second.calls, 1);
    writeFileSync(join(dir, 'state', 'last'), `${Math.floor(Date.now() / 1000) - 31}\n`); assert.match((await publish(sample(160), { dir })).stdout, /^METRICS_PUBLISHED/);
    for (const broken of ['basura', `${Math.floor(Date.now() / 1000) + 5000}`]) { writeFileSync(join(dir, 'state', 'last'), broken); assert.match((await publish(sample(161), { dir })).stdout, /^METRICS_PUBLISHED/, 'a damaged or future mark must not silence the heartbeat'); }
  });

  it('rejects another namespace or region', async () => {
    for (const args of [['--namespace', 'AWS/EC2'], ['--namespace', 'InkToy/otro'], ['--region', 'x.evil.invalid/'], ['--region', '']]) { const run = await publish(sample(170), { args }); assert.equal(run.status, 2); assert.equal(run.calls, 0); }
  });
});
