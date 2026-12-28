import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, chownSync, copyFileSync, lchownSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, before, after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// PREPROD-GATE-1 P1 · B4 cierre focal. COMPORTAMIENTO REAL (no texto) del contrato de la clave TLS de Nginx: UID 101, GID 101, modo 0400.
// Ejecuta los scripts OFICIALES de aprovisionamiento (make-internal-pki.sh, provision-config.sh, apply-secret-permissions.sh) sobre un arbol
// SINTETICO desechable y prueba validate-config.sh con una matriz positiva y negativa de modos, propietarios, grupos y ausencias.
// Necesita Linux como root (chown a UID/GID arbitrarios): en cualquier otro host se OMITE con motivo explicito. Se ejecuta en la imagen Linux de QA.
// Ningun archivo de clave se imprime ni se compara por contenido: solo propietario, grupo, modo y la presencia del marcador PEM.

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPTS = join(REPO, 'deploy', 'production', 'scripts');
const run = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', timeout: 120_000, ...options });
const haveCommand = name => run('bash', ['-c', `command -v ${name} >/dev/null 2>&1`]).status === 0;
const skipReason = process.platform !== 'linux' ? 'requires Linux (chown/stat GNU): run it in the QA Linux image'
  : process.getuid?.() !== 0 ? 'requires root (chown to arbitrary UID/GID)'
    : !haveCommand('openssl') ? 'requires openssl' : false;

const FIXTURE = String.raw`
set -Eeuo pipefail
root="$1"; scripts="$2"
umask 077
mkdir -p "$root/secrets" "$root/offline" "$root/keep"
for s in pg_bootstrap_password web_db_password migrator_db_password; do printf '%s' "$(openssl rand -hex 24)" > "$root/secrets/$s"; done
printf '%s' "$(openssl rand -hex 32)" > "$root/secrets/auth_throttle_key"
printf '[global]\nrepo1-cipher-pass=%s\n' "$(openssl rand -hex 24)" > "$root/secrets/pgbackrest-secrets.conf"
bash "$scripts/make-internal-pki.sh" --out "$root/secrets" --ca-key-out "$root/offline/ca.key" --nginx-host erp-qa.localhost --days 30 >/dev/null
bash "$scripts/provision-config.sh" --config "$root/config" --data "$root/data" --secrets "$root/secrets" --server-name erp-qa.localhost \
  --environment preprod --s3-endpoint qa.invalid --s3-region qa --s3-bucket qa --no-chown >/dev/null
digest() { printf 'sha256:%s' "$(openssl rand -hex 32)"; }
cat > "$root/inktoy.env" <<ENV
INKTOY_DATA_DIR=$root/data
INKTOY_CONFIG_DIR=$root/config
INKTOY_SECRETS_DIR=$root/secrets
INKTOY_BACKEND_IMAGE=$(digest)
INKTOY_FRONTEND_IMAGE=$(digest)
INKTOY_POSTGRES_IMAGE=$(digest)
APP_DEPLOYMENT_PROFILE=preprod
AUTH_ENVIRONMENT=preprod
ERP_PUBLIC_ORIGIN=https://erp-qa.localhost
INKTOY_PRIVATE_BIND_IP=10.8.0.1
ENV
cp -p "$root/secrets/nginx-tls/privkey.pem" "$root/keep/privkey.pem"
cp -p "$root/secrets/nginx-tls/fullchain.pem" "$root/keep/fullchain.pem"
`;

const OUTPUT_LINE = /^(FAIL [A-Za-z0-9_:./-]+|VALIDATE_CONFIG_RESULT: (PASS|FAIL failures=\d+))$/;

describe('PREPROD-GATE-1 P1 · B4 cierre focal: validate-config.sh exige el contrato exacto de la clave TLS (comportamiento real)', { skip: skipReason }, () => {
  let root; let secretValues;
  const keyPath = () => join(root, 'secrets', 'nginx-tls', 'privkey.pem');
  const certPath = () => join(root, 'secrets', 'nginx-tls', 'fullchain.pem');
  const identity = path => { const stat = lstatSync(path); return { uid: stat.uid, gid: stat.gid, mode: stat.mode & 0o7777 }; };

  const apply = (...extra) => {
    const result = run('bash', [join(SCRIPTS, 'apply-secret-permissions.sh'), '--secrets', join(root, 'secrets'), ...extra]);
    assert.equal(result.status, 0, `apply-secret-permissions.sh failed: ${result.stdout}${result.stderr}`);
    return result;
  };
  /** El estado de partida de cada prueba: la clave y el certificado de la PKI sintetica, con la matriz oficial de permisos. */
  const restore = () => {
    rmSync(keyPath(), { recursive: true, force: true }); rmSync(certPath(), { recursive: true, force: true });
    copyFileSync(join(root, 'keep', 'privkey.pem'), keyPath()); copyFileSync(join(root, 'keep', 'fullchain.pem'), certPath());
    apply();
  };
  const validate = () => {
    const result = run('bash', [join(SCRIPTS, 'validate-config.sh'), '--config', join(root, 'config'), '--secrets', join(root, 'secrets'), '--env', join(root, 'inktoy.env')]);
    const lines = result.stdout.split('\n').filter(Boolean);
    // Higiene: solo codigos; nunca contenido de claves ni valores de secretos.
    for (const line of lines) assert.match(line, OUTPUT_LINE, 'validate-config.sh must print only result codes');
    const all = `${result.stdout}${result.stderr}`;
    assert.ok(!/PRIVATE KEY|BEGIN /.test(all) && secretValues.every(value => !all.includes(value)), 'validate-config.sh must not print key or secret material');
    return { status: result.status, failures: lines.filter(line => line.startsWith('FAIL ')).map(line => line.slice(5)).sort(), result: lines.find(line => line.startsWith('VALIDATE_CONFIG_RESULT')) };
  };
  const setKey = ({ uid = 101, gid = 101, mode = 0o400 } = {}) => { chownSync(keyPath(), uid, gid); chmodSync(keyPath(), mode); };   // chown antes que chmod: chown borra setuid/setgid

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'inktoy-tlskey-'));
    const built = run('bash', ['-c', FIXTURE, 'fixture', root, SCRIPTS]);
    assert.equal(built.status, 0, `synthetic fixture failed: ${built.stderr}`);
    secretValues = ['pg_bootstrap_password', 'web_db_password', 'migrator_db_password', 'auth_throttle_key'].map(name => readFileSync(join(root, 'secrets', name), 'utf8'));
    restore();
  });
  afterEach(() => restore());
  after(() => rmSync(root, { recursive: true, force: true }));

  it('official provisioning leaves key 101:101 0400 and certificate root:root 0644 (public, a different file), and the validator passes', () => {
    assert.deepEqual(identity(keyPath()), { uid: 101, gid: 101, mode: 0o400 });
    assert.deepEqual(identity(certPath()), { uid: 0, gid: 0, mode: 0o644 });
    assert.deepEqual(identity(dirname(keyPath())), { uid: 0, gid: 0, mode: 0o755 });
    const keyText = readFileSync(keyPath(), 'utf8'); const certText = readFileSync(certPath(), 'utf8');
    assert.ok(/PRIVATE KEY/.test(keyText) && !/PRIVATE KEY/.test(certText), 'the key and the public chain must stay separate files');
    assert.deepEqual(validate(), { status: 0, failures: [], result: 'VALIDATE_CONFIG_RESULT: PASS' });
  });

  it('accepts exactly the contract (UID 101, GID 101, mode 0400) and nothing else about the key matters to the other checks', () => {
    setKey({ uid: 101, gid: 101, mode: 0o400 });
    assert.deepEqual(validate(), { status: 0, failures: [], result: 'VALIDATE_CONFIG_RESULT: PASS' });
  });

  it('rejects every mode other than 0400 for the right owner and group (the old pattern accepted 0440, 0640, 0600, 0200, 0000 ...)', () => {
    const modes = [0o000, 0o040, 0o200, 0o220, 0o240, 0o404, 0o440, 0o444, 0o500, 0o600, 0o640, 0o644, 0o660, 0o664, 0o666, 0o700, 0o750, 0o755, 0o777, 0o1400, 0o2400, 0o4400];
    for (const mode of modes) {
      setKey({ mode });
      assert.deepEqual(validate(), { status: 1, failures: ['NGINX_KEY_MODE'], result: 'VALIDATE_CONFIG_RESULT: FAIL failures=1' }, `mode ${mode.toString(8)}`);
    }
  });

  it('rejects a wrong owner or group even with mode 0400 (the old validator never looked at the GID)', () => {
    const cases = [[0, 101, ['NGINX_KEY_OWNER']], [101, 0, ['NGINX_KEY_GROUP']], [0, 0, ['NGINX_KEY_GROUP', 'NGINX_KEY_OWNER']], [999, 999, ['NGINX_KEY_GROUP', 'NGINX_KEY_OWNER']],
      [10001, 10001, ['NGINX_KEY_GROUP', 'NGINX_KEY_OWNER']], [65534, 101, ['NGINX_KEY_OWNER']], [101, 65534, ['NGINX_KEY_GROUP']], [100, 101, ['NGINX_KEY_OWNER']],
      [102, 101, ['NGINX_KEY_OWNER']], [101, 100, ['NGINX_KEY_GROUP']], [101, 102, ['NGINX_KEY_GROUP']]];
    for (const [uid, gid, expected] of cases) {
      setKey({ uid, gid });
      assert.deepEqual(validate().failures, expected, `owner ${uid}:${gid}`);
      assert.equal(validate().status, 1);
    }
  });

  it('rejects the wrong owner/group AND mode together with every applicable code (nothing is masked)', () => {
    setKey({ uid: 0, gid: 0, mode: 0o640 });
    assert.deepEqual(validate().failures, ['NGINX_KEY_GROUP', 'NGINX_KEY_MODE', 'NGINX_KEY_OWNER']);
  });

  it('rejects an absent key, an empty key, a directory in its place and a symlink to a valid key', () => {
    rmSync(keyPath(), { force: true });
    assert.deepEqual(validate(), { status: 1, failures: ['FILE_MISSING:nginx-tls/privkey.pem'], result: 'VALIDATE_CONFIG_RESULT: FAIL failures=1' });
    restore(); truncateSync(keyPath(), 0); setKey();
    assert.deepEqual(validate().failures, ['NGINX_KEY_EMPTY']);
    restore(); rmSync(keyPath(), { force: true }); mkdirSync(keyPath(), { mode: 0o700 });
    assert.deepEqual(validate().failures, ['FILE_MISSING:nginx-tls/privkey.pem']);
    restore(); const target = join(root, 'keep', 'privkey.pem'); chownSync(target, 101, 101); chmodSync(target, 0o400);
    rmSync(keyPath(), { force: true }); symlinkSync(target, keyPath()); lchownSync(keyPath(), 101, 101);
    const outcome = validate(); assert.equal(outcome.status, 1); assert.ok(outcome.failures.includes('NGINX_KEY_MODE'), 'a symlink is not the key file itself');
  });

  it('the applier repairs a key that was replaced by a renewal (the synthetic renewal leaves it 0640 owned by whoever issued it) and the validator then passes', () => {
    // make-internal-pki.sh emite la clave 0640 y propiedad de quien ejecuta: tras renovar HAY que reaplicar la matriz (documentado en el runbook).
    chownSync(keyPath(), 0, 0); chmodSync(keyPath(), 0o640);
    assert.deepEqual(validate().failures, ['NGINX_KEY_GROUP', 'NGINX_KEY_MODE', 'NGINX_KEY_OWNER']);
    apply();
    assert.deepEqual(validate(), { status: 0, failures: [], result: 'VALIDATE_CONFIG_RESULT: PASS' });
    assert.deepEqual(identity(keyPath()), { uid: 101, gid: 101, mode: 0o400 });
    assert.deepEqual(identity(certPath()), { uid: 0, gid: 0, mode: 0o644 });
  });

  it('the contract is tied to the image UID/GID: an applier run for another UID is rejected by the validator', () => {
    apply('--nginx-uid', '5000');
    assert.deepEqual(identity(keyPath()), { uid: 5000, gid: 5000, mode: 0o400 });
    assert.deepEqual(validate().failures, ['NGINX_KEY_GROUP', 'NGINX_KEY_OWNER']);
    apply();
    assert.equal(validate().status, 0);
  });
});
