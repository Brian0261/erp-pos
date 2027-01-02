import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sha, sigV4 } from './sigv4.mjs';

// PREPROD-GATE-1. COMPORTAMIENTO de aws/verify-permissions.sh contra un S3 FALSO y local que aplica las politicas de las plantillas y, segun el bucket, una
// version mal configurada de ellas. TLS, curl y firma SigV4 reales. No demuestra que AWS las aplique igual: eso lo hace el propio script en el Bloque 4.

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = join(REPO, 'deploy', 'production', 'aws', 'verify-permissions.sh');
const skipReason = process.platform !== 'linux' ? 'requires Linux (bash, curl with --aws-sigv4): run it in the QA Linux image' : false;
const KEY = `AKIA${randomBytes(16).toString('hex').toUpperCase().slice(0, 16)}`; const SECRET = randomBytes(30).toString('base64');
const policy = name => JSON.parse(readFileSync(join(REPO, 'deploy', 'production', 'aws', `iam-${name}-policy.json`), 'utf8').replaceAll('@ENVIRONMENT@', 'preprod')).Statement;
// Accion y recurso de cada solicitud, como las evalua IAM (el nombre del bucket lo fija cada prueba y aqui no interviene).
const wanted = (method, url) => {
  const query = url.searchParams; const key = decodeURIComponent(url.pathname.slice(1));
  if (key === '') return [query.has('versions') ? 's3:ListBucketVersions' : query.has('object-lock') ? 's3:GetBucketObjectLockConfiguration' : 's3:ListBucket', ''];
  return [{ GET: 's3:GetObject', PUT: 's3:PutObject', DELETE: query.has('versionId') ? 's3:DeleteObjectVersion' : 's3:DeleteObject' }[method], key];
};
const allowed = (statements, [action, key]) => statements.some(({ Action, Resource }) => [Action].flat().includes(action)
  && [Resource].flat().some(arn => { const [, path = ''] = /^arn:aws:s3:::@BUCKET@\/?(.*)$/.exec(arn) ?? []; return key === '' ? path === '' : path.endsWith('*') && key.startsWith(path.slice(0, -1)); }));

describe('PREPROD-GATE-1: verify-permissions.sh', { skip: skipReason, concurrency: true }, () => {
  let root; let server; let port; let runs = 0; const seen = new Map();
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'inktoy-permissions-')); mkdirSync(join(root, 'bin'));
    const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=qa', '-addext',
      'subjectAltName=DNS:*.s3.us-east-2.amazonaws.com,DNS:monitoring.us-east-2.amazonaws.com', '-keyout', 'tls.key', '-out', 'tls.crt'], { cwd: root, encoding: 'utf8' }); assert.equal(made.status, 0, made.stderr);
    const real = spawnSync('bash', ['-c', 'command -v curl'], { encoding: 'utf8' }).stdout.trim();
    writeFileSync(join(root, 'bin', 'curl'), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "$QA_DIR/argv"\nexec ${real} -q --connect-to "::127.0.0.1:$QA_PORT" --cacert "${join(root, 'tls.crt')}" "$@"\n`); chmodSync(join(root, 'bin', 'curl'), 0o755);
    server = createServer({ key: readFileSync(join(root, 'tls.key')), cert: readFileSync(join(root, 'tls.crt')) }, (req, res) => {
      const chunks = []; req.on('data', chunk => chunks.push(chunk)); req.on('end', () => {
        const refuse = (status, code) => { res.writeHead(status, { 'content-type': 'application/xml' }); res.end(`<Error><Code>${code}</Code><Message>arn:aws:iam::123456789012:user/qa ${KEY}</Message></Error>`); };
        const url = new URL(req.url, `https://${req.headers.host}`); const body = Buffer.concat(chunks); const [bucket, service] = req.headers.host.split('.');
        const [, id, scope, signed, signature] = /Credential=([^/]+)\/([^,]+), ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]{64})$/.exec(req.headers.authorization ?? '') ?? [];
        if (id !== KEY) return refuse(403, 'InvalidAccessKeyId');
        const query = [...req.url.split('?').slice(1).join('?').split('&')].filter(Boolean).sort().join('&');
        if (req.headers['x-amz-content-sha256'] && req.headers['x-amz-content-sha256'] !== sha(body)) return refuse(400, 'XAmzContentSHA256Mismatch');
        if (signature !== sigV4({ secret: SECRET, method: req.method, path: url.pathname, query, headers: req.headers, signed: signed.split(';'), body, date: req.headers['x-amz-date'], scope })) return refuse(403, 'SignatureDoesNotMatch');
        if (bucket === 'monitoring') return new URLSearchParams(body.toString()).get('Namespace') === 'InkToy/preprod' ? res.writeHead(200).end() : refuse(403, 'AccessDenied');
        assert.equal(service, 's3'); const [, identity, fault] = bucket.split('-'); const request = wanted(req.method, url); const [action, key] = request;
        seen.set(bucket, [...(seen.get(bucket) ?? []), `${action} ${key.replace(/prueba-\w+$/, 'prueba')}${req.headers['x-amz-bypass-governance-retention'] ? ' bypass' : ''}`]);
        const statements = [...policy(identity), ...({ version: [{ Action: 's3:DeleteObjectVersion', Resource: 'arn:aws:s3:::@BUCKET@/inktoy/*' }], prefix: [{ Action: 's3:PutObject', Resource: 'arn:aws:s3:::@BUCKET@/inktoy/*' }],
          write: [{ Action: ['s3:PutObject', 's3:DeleteObject'], Resource: 'arn:aws:s3:::@BUCKET@/inktoy/*' }], list: [{ Action: 's3:ListBucket', Resource: 'arn:aws:s3:::@BUCKET@' }] }[fault] ?? [])];
        if (fault === 'ip' || !allowed(statements, request)) return refuse(403, 'AccessDenied');
        if (action === 's3:PutObject' && !req.headers['content-md5']) return refuse(400, 'InvalidRequest');     // como S3 con retencion por defecto
        return res.writeHead(action === 's3:DeleteObject' ? 204 : 200, action === 's3:PutObject' && fault !== 'sinversiones' ? { 'x-amz-version-id': 'v1.QA_-x' } : {}).end();
      });
    });
    await new Promise(done => server.listen(0, '127.0.0.1', done)); port = server.address().port;
  });
  after(() => { server.closeAllConnections(); server.close(); rmSync(root, { recursive: true, force: true }); });

  const check = async (identity, { fault = 'ok', secret = SECRET, key = KEY, cred = `access_key_id=${key}\nsecret_access_key=${secret}\n`, onPort = port } = {}) => {
    const dir = join(root, `run-${++runs}`); mkdirSync(dir); writeFileSync(join(dir, 'cred'), cred); const bucket = `qa-${identity}-${fault}`;
    const child = spawn('bash', [SCRIPT, '--identity', identity, '--credentials-file', join(dir, 'cred'), '--region', 'us-east-2', '--bucket', bucket, '--environment', 'preprod'],
      { env: { PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}`, QA_DIR: dir, QA_PORT: String(onPort), TMPDIR: dir } });
    let out = ''; child.stdout.on('data', data => { out += data; }); child.stderr.on('data', data => { out += data; }); const status = await new Promise(done => { child.on('close', done); });
    for (const text of [out, spawnSync('cat', [join(dir, 'argv')], { encoding: 'utf8' }).stdout]) assert.ok(!text.includes(KEY) && !text.includes(SECRET) && !/arn:aws|123456789012/.test(text), 'no credential, account or user may leak');
    return { status, out, failed: out.split('\n').filter(line => line.startsWith('FALLO')) };
  };

  it('accepts the three identities as written in the templates, with either credentials file', async () => {
    const pgbackrest = `[global]\nrepo1-s3-key=${KEY}\nrepo1-s3-key-secret=${SECRET}\nrepo1-cipher-pass=${randomBytes(24).toString('base64')}\n`;
    for (const [identity, options] of [['backup', { cred: pgbackrest }], ['recovery', {}], ['monitor', {}]]) {
      const run = await check(identity, options); assert.equal(run.status, 0, run.out); assert.match(run.out, new RegExp(`\nPERMISSIONS_OK identity=${identity}\n$`)); assert.deepEqual(run.failed, []);
    }
    assert.deepEqual(seen.get('qa-backup-ok'), ['s3:ListBucket ', ...['PutObject', 'GetObject', 'DeleteObject', 'DeleteObjectVersion'].map(action => `s3:${action} inktoy/preprod/permisos/prueba`),
      's3:DeleteObjectVersion inktoy/preprod/permisos/prueba bypass', 's3:PutObject inktoy/permisos-fuera-de-prefijo', 's3:ListBucketVersions ', 's3:GetBucketObjectLockConfiguration ']);
  });

  it('names exactly the permission that is wider than it should be', async () => {
    for (const [identity, fault, expected] of [['backup', 'version', [/borrar una version concreta/, /saltando la retencion/]], ['backup', 'prefix', [/fuera de su prefijo/]], ['recovery', 'write', [/DENEGADO {2}escribir/, /DENEGADO {2}borrar/]], ['monitor', 'list', [/listar el bucket de copias/]]]) {
      const run = await check(identity, { fault }); assert.equal(run.status, 1, run.out); assert.equal(run.failed.length, expected.length, run.out); expected.forEach((line, index) => assert.match(run.failed[index], line)); assert.match(run.out, /PERMISSIONS_FAILED/);
    }
  });

  it('a rejected credential, a wrong source address or a dead network never count as a denied permission', async () => {
    for (const options of [{ key: `AKIA${'B'.repeat(16)}` }, { secret: randomBytes(30).toString('base64') }, { onPort: 1 }]) {
      const run = await check('monitor', options); assert.equal(run.status, 1); assert.equal(run.failed.length, 2, run.out);
    }
    const blocked = await check('backup', { fault: 'ip' }); assert.equal(blocked.status, 1); assert.ok(blocked.failed.some(line => /PERMITIDO listar su bucket \(http=403 code=AccessDenied\)/.test(line)), blocked.out);
    // Aqui solo fallan permisos que debian concederse: tambien es un resultado negativo.
    const useless = await check('recovery', { fault: 'ip' }); assert.equal(useless.status, 1, useless.out); assert.equal(useless.failed.length, 3); assert.match(useless.out, /PERMISSIONS_FAILED/);
  });

  it('reports a bucket without versioning, and refuses malformed input before sending anything', async () => {
    const run = await check('backup', { fault: 'sinversiones' }); assert.equal(run.status, 1); assert.match(run.failed.join('\n'), /versionado sin activar/);
    for (const options of [{ cred: '' }, { key: 'corta' }]) { const refused = await check('recovery', { ...options, fault: 'formato' }); assert.equal(refused.status, 2); assert.equal(seen.get('qa-recovery-formato'), undefined); }
  });
});
