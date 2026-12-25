import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// PREPROD-GATE-1 P1 · H-31. COMPORTAMIENTO REAL de validate-config.sh ante parejas de certificado y clave: ejecuta el script OFICIAL sobre una PKI SINTETICA.
// No necesita root: el propietario y el modo los cubre tls-key-contract.test.mjs (que exige la salida exacta como root); aqui solo se miran los codigos de
// la pareja, y se comprueba que los de propietario siguen apareciendo a la vez (la comprobacion nueva no oculta ninguna anterior).

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPTS = join(REPO, 'deploy', 'production', 'scripts');
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', timeout: 60_000, ...options });
const skipReason = process.platform !== 'linux' ? 'requires Linux (stat GNU): run it in the QA Linux image'
  : run('bash', ['-c', 'command -v openssl >/dev/null 2>&1']).status !== 0 ? 'requires openssl' : false;

const FIXTURE = String.raw`
set -Eeuo pipefail
root="$1"; scripts="$2"; umask 077
pki() { bash "$scripts/make-internal-pki.sh" --out "$root/$1" --ca-key-out "$root/$1-ca.key" --nginx-host erp-qa.localhost --days 30 >/dev/null; }
mkdir -p "$root/config"; pki a; pki b
cd "$root"
openssl req -x509 -newkey rsa:2048 -nodes -keyout rsa.key -out rsa.crt -days 30 -subj /CN=erp-qa.localhost 2>/dev/null
openssl pkcs8 -topk8 -in a/nginx-tls/privkey.pem -passout pass:qa-only -out encrypted.key
openssl x509 -in a/nginx-tls/fullchain.pem -outform DER -out der.crt
openssl pkey -in a/nginx-tls/privkey.pem -outform DER -out der.key
openssl pkey -in a/nginx-tls/privkey.pem -pubout -out public.key
{ cat a/pg-tls/ca.crt; openssl x509 -in a/nginx-tls/fullchain.pem; } > reversed.pem
head -c 200 a/nginx-tls/fullchain.pem > truncated.crt; head -c 90 a/nginx-tls/privkey.pem > truncated.key
echo 'not a pem' > text.pem; : > empty.pem
digest="sha256:$(openssl rand -hex 32)"
cat > env <<ENV
INKTOY_DATA_DIR=$root/data
INKTOY_CONFIG_DIR=$root/config
INKTOY_SECRETS_DIR=$root/secrets
INKTOY_BACKEND_IMAGE=$digest
INKTOY_FRONTEND_IMAGE=$digest
INKTOY_POSTGRES_IMAGE=$digest
APP_DEPLOYMENT_PROFILE=preprod
AUTH_ENVIRONMENT=preprod
ERP_PUBLIC_ORIGIN=https://erp-qa.localhost
INKTOY_PRIVATE_BIND_IP=10.8.0.1
ENV
`;

const PAIR_CODE = /^(?:NGINX|PG)_(?:KEY_CERT_MISMATCH|KEY_INVALID|CERT_INVALID)$|^OPENSSL_MISSING$/;

describe('PREPROD-GATE-1 P1 · H-31: validate-config.sh exige que cada certificado y su clave sean pareja (comportamiento real)', { skip: skipReason }, () => {
  let root;
  const file = name => join(root, name);
  const put = (source, target) => { rmSync(file(`secrets/${target}`), { force: true }); assert.equal(run('cp', [file(source), file(`secrets/${target}`)]).status, 0); };
  const validate = (env = process.env) => {
    const result = run('bash', [join(SCRIPTS, 'validate-config.sh'), '--config', file('config'), '--secrets', file('secrets'), '--env', file('env')], { env, input: '' });
    const output = `${result.stdout}${result.stderr}`;
    assert.ok(!/BEGIN|PRIVATE|[A-Za-z0-9+/]{40,}/.test(output), 'validate-config.sh must not print key or certificate material');
    assert.equal(result.stderr, '', 'validate-config.sh must not leak openssl errors or prompts');
    const codes = result.stdout.split('\n').filter(line => line.startsWith('FAIL ')).map(line => line.slice(5));
    assert.equal(result.status, 1, 'the partial synthetic tree never passes as a whole');
    assert.match(result.stdout, /^VALIDATE_CONFIG_RESULT: FAIL failures=\d+$/m, 'the validator must reach its end');
    return { pair: codes.filter(code => PAIR_CODE.test(code)).sort(), codes };
  };

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'inktoy-tlspair-'));
    const built = run('bash', ['-c', FIXTURE, 'fixture', root, SCRIPTS]);
    assert.equal(built.status, 0, `synthetic fixture failed: ${built.stderr}`);
  });
  beforeEach(() => { rmSync(file('secrets'), { recursive: true, force: true }); assert.equal(run('cp', ['-r', file('a'), file('secrets')]).status, 0); });
  after(() => rmSync(root, { recursive: true, force: true }));

  it('accepts a matching pair, EC or RSA, and a certificate followed by its chain', () => {
    assert.equal(readFileSync(file('secrets/nginx-tls/fullchain.pem'), 'utf8').match(/BEGIN CERTIFICATE/g).length, 2);
    assert.deepEqual(validate().pair, []);
    put('rsa.crt', 'nginx-tls/fullchain.pem'); put('rsa.key', 'nginx-tls/privkey.pem');
    assert.deepEqual(validate().pair, []);
  });

  it('rejects a certificate with another key, for Nginx and for PostgreSQL, each with its own code', () => {
    put('b/nginx-tls/privkey.pem', 'nginx-tls/privkey.pem');
    assert.deepEqual(validate().pair, ['NGINX_KEY_CERT_MISMATCH']);
    put('b/pg-tls/server.key', 'pg-tls/server.key');
    assert.deepEqual(validate().pair, ['NGINX_KEY_CERT_MISMATCH', 'PG_KEY_CERT_MISMATCH']);
    put('rsa.key', 'nginx-tls/privkey.pem'); put('a/pg-tls/server.key', 'pg-tls/server.key');
    assert.deepEqual(validate().pair, ['NGINX_KEY_CERT_MISMATCH'], 'another key type is a mismatch too');
  });

  it('a renewal passes only when both files are replaced: half a renewal is rejected in either order', () => {
    put('b/nginx-tls/fullchain.pem', 'nginx-tls/fullchain.pem');
    assert.deepEqual(validate().pair, ['NGINX_KEY_CERT_MISMATCH']);
    put('b/nginx-tls/privkey.pem', 'nginx-tls/privkey.pem');
    assert.deepEqual(validate().pair, []);
    put('a/nginx-tls/fullchain.pem', 'nginx-tls/fullchain.pem');
    assert.deepEqual(validate().pair, ['NGINX_KEY_CERT_MISMATCH']);
  });

  it('checks the first certificate of the file, the one Nginx serves: a chain in the wrong order is rejected', () => {
    put('reversed.pem', 'nginx-tls/fullchain.pem');
    assert.deepEqual(validate().pair, ['NGINX_KEY_CERT_MISMATCH']);
  });

  it('rejects unusable files: text, truncated, DER, public or encrypted key (without asking for a passphrase), empty', () => {
    for (const key of ['text.pem', 'truncated.key', 'der.key', 'public.key', 'encrypted.key', 'a/nginx-tls/fullchain.pem']) {
      put(key, 'nginx-tls/privkey.pem'); assert.deepEqual(validate().pair, ['NGINX_KEY_INVALID'], key);
    }
    put('a/nginx-tls/privkey.pem', 'nginx-tls/privkey.pem');
    for (const cert of ['text.pem', 'truncated.crt', 'der.crt', 'empty.pem', 'a/nginx-tls/privkey.pem']) {
      put(cert, 'nginx-tls/fullchain.pem'); assert.deepEqual(validate().pair, ['NGINX_CERT_INVALID'], cert);
    }
    put('a/nginx-tls/fullchain.pem', 'nginx-tls/fullchain.pem'); put('empty.pem', 'pg-tls/server.key'); put('text.pem', 'pg-tls/server.crt');
    assert.deepEqual(validate().pair, ['PG_CERT_INVALID', 'PG_KEY_INVALID']);
  });

  it('absent or empty Nginx keys keep their previous code and are not reported twice', () => {
    rmSync(file('secrets/nginx-tls/privkey.pem'));
    let outcome = validate(); assert.deepEqual(outcome.pair, []); assert.ok(outcome.codes.includes('FILE_MISSING:nginx-tls/privkey.pem'));
    put('empty.pem', 'nginx-tls/privkey.pem');
    outcome = validate(); assert.deepEqual(outcome.pair, []); assert.ok(outcome.codes.includes('NGINX_KEY_EMPTY'));
    put('a/nginx-tls/privkey.pem', 'nginx-tls/privkey.pem'); rmSync(file('secrets/nginx-tls/fullchain.pem'));
    outcome = validate(); assert.deepEqual(outcome.pair, []); assert.ok(outcome.codes.includes('FILE_MISSING:nginx-tls/fullchain.pem'));
  });

  it('does not hide the permission contract: a mismatched key with a wrong mode reports both', () => {
    put('b/nginx-tls/privkey.pem', 'nginx-tls/privkey.pem'); chmodSync(file('secrets/nginx-tls/privkey.pem'), 0o640);
    const { codes } = validate();
    for (const code of ['NGINX_KEY_MODE', 'NGINX_KEY_CERT_MISMATCH']) assert.ok(codes.includes(code), code);
  });

  it('fails closed when openssl is not installed', () => {
    const bin = file('bin-without-openssl'); mkdirSync(bin);
    const listed = run('bash', ['-c', 'compgen -c | sort -u | while read -r c; do p="$(type -P "$c")" && [ "$c" != openssl ] && printf "%s\\t%s\\n" "$c" "$p"; done; true']).stdout;
    for (const line of listed.split('\n').filter(Boolean)) { const [name, path] = line.split('\t'); try { symlinkSync(path, join(bin, name)); } catch { /* nombre repetido */ } }
    assert.ok(!run('bash', ['-c', 'command -v openssl'], { env: { ...process.env, PATH: bin } }).stdout, 'the restricted PATH must not reach openssl');
    assert.deepEqual(validate({ ...process.env, PATH: bin }).pair, ['OPENSSL_MISSING']);
    assert.ok(!bin.includes(delimiter));
  });
});
