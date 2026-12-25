import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// PREPROD-GATE-1, preparacion del bloque 4. Tres defectos del acceso al servidor hallados al ensayar el orden real de instalacion (Ubuntu 24.04, WireGuard,
// sshd, iptables y Docker reales en un entorno desechable). Aqui se fija la causa de cada uno; el ensayo completo esta en docs/qa/PREPROD_GATE_1_QA.md 5.24.

const PROD = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), 'deploy', 'production');
const read = (...path) => readFileSync(join(PROD, ...path), 'utf8');
const toNumber = ip => ip.split('.').reduce((total, octet) => total * 256 + Number(octet), 0);

describe('PREPROD-GATE-1 bloque 4: acceso al servidor', () => {
  it('the wg0 network covers both planes: a device added while running gets answers without its own route', () => {
    const [, address, bits] = /^Address = ([\d.]+)\/(\d+)$/m.exec(read('wireguard', 'wg0.conf.example')); const size = 2 ** (32 - Number(bits)); const start = Math.floor(toNumber(address) / size) * size;
    const planes = [...read('firewall', 'inktoy-firewall.sh').matchAll(/INKTOY_WG_(?:CASH|ADMIN)_NET:-([\d.]+)\/(\d+)/g)]; assert.equal(planes.length, 2);
    for (const [, network, width] of planes) { const first = toNumber(network); const last = first + 2 ** (32 - Number(width)) - 1; assert.ok(first >= start && last < start + size, `${network}/${width} is outside ${address}/${bits}`); }
  });

  it('the sshd file is read before the one of cloud-init: sshd keeps the FIRST value of each option', () => {
    const files = readdirSync(join(PROD, 'ssh')).filter(name => name.endsWith('.conf')); assert.deepEqual(files, ['10-inktoy.conf']); assert.ok(files[0] < '50-cloud-init.conf');
    const text = read('ssh', files[0]); for (const line of ['PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'PermitRootLogin no', 'AuthenticationMethods publickey', 'PubkeyAuthOptions verify-required', 'ListenAddress 10.77.0.1']) assert.match(text, new RegExp(`^${line}$`, 'm'));
  });

  it('the emergency rollback of the firewall works without the environment of the unit; apply still requires the interface', { skip: process.platform !== 'linux' ? 'requires Linux (bash): run it in the QA Linux image' : false }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'inktoy-fw-')); const log = join(dir, 'log');
    try {
      // `-C` (existe el enganche?) contesta que si una sola vez por cadena, como haria iptables tras borrarlo.
      for (const name of ['iptables', 'ip6tables']) { const path = join(dir, name); writeFileSync(path, `#!/bin/bash\n[ "$1" = --version ] && { echo "iptables v1.8.10 (nf_tables)"; exit 0; }\necho "${name} $*" >> "${log}"\nif [ "$2" = -C ]; then f="${dir}/${name}-$3"; [ -e "$f" ] && exit 1; touch "$f"; fi\nexit 0\n`); chmodSync(path, 0o755); }
      const run = (command, env = {}) => spawnSync('bash', [join(PROD, 'firewall', 'inktoy-firewall.sh'), command], { encoding: 'utf8', env: { PATH: `${dir}${delimiter}${process.env.PATH}`, ...env } });
      const removed = run('remove'); assert.equal(removed.status, 0, removed.stderr); assert.equal(removed.stdout, 'FIREWALL_REMOVED\n');
      const calls = readFileSync(log, 'utf8'); for (const hook of ['iptables -w -D INPUT -j INKTOY-INPUT', 'iptables -w -D DOCKER-USER -j INKTOY-FORWARD', 'ip6tables -w -D INPUT -j INKTOY-INPUT6']) assert.ok(calls.includes(`${hook}\n`), hook);
      rmSync(log); const refused = run('apply'); assert.notEqual(refused.status, 0); assert.match(refused.stderr, /INKTOY_EXT_IF/); assert.ok(!existsSync(log), 'nothing is touched without the interface');
      const applied = run('apply', { INKTOY_EXT_IF: 'ens3' }); assert.equal(applied.status, 0, applied.stderr); assert.match(applied.stdout, /FIREWALL_APPLIED/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
