import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// PREPROD-GATE-1 P6. COMPORTAMIENTO de monitor.sh: que mide, que NO inventa y que deja escrito para el publicador. Ejecuta el script OFICIAL con un
// `docker`, un `df` y un firewall de prueba. /proc, openssl y python3 son los reales. El paso del tiempo se simula moviendo las marcas del archivo de estado.

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const skipReason = process.platform !== 'linux' ? 'requires Linux (/proc, bash, GNU date): run it in the QA Linux image' : false;
const ALL = ['BackupAgeSeconds', 'ChecksInCrit', 'CpuUsedPercent', 'DiskUsedPercent', 'FullBackupAgeSeconds', 'MemoryAvailablePercent', 'PgWalMegabytes', 'TlsCertDaysLeft', 'UnhealthyServices', 'UnprotectedWalSeconds'];
const DOCKER = String.raw`#!/usr/bin/env bash
case "$*" in
  *" ps -q "*) echo "\${@: -1}" ;;
  "inspect "*) case " $QA_SICK " in *" \${@: -1} "*) echo unhealthy ;; *) echo healthy ;; esac ;;
  *"du -sm"*) [ -n "$QA_WAL_MB" ] && echo "$QA_WAL_MB" || exit 1 ;;
  *pg_stat_archiver*) [ -n "$QA_ARCH" ] && echo "$QA_ARCH" || exit 2 ;;
  *pg_walfile_name*) [ -n "$QA_CUR" ] && echo "$QA_CUR" || exit 2 ;;
  *"timeout 20 pgbackrest"*info*) [ -s "$QA_INFO" ] && cat "$QA_INFO" || exit 124 ;;
  *) echo "UNEXPECTED $*" >&2; exit 97 ;;
esac
`.replaceAll('\\$', '$');
const seg = (number, timeline = 1) => `${timeline.toString(16).padStart(8, '0')}${Math.floor(number / 256).toString(16).padStart(8, '0')}${(number % 256).toString(16).padStart(8, '0')}`.toUpperCase();
const now = () => Math.floor(Date.now() / 1000);

describe('PREPROD-GATE-1 P6: monitor.sh', { skip: skipReason, concurrency: true }, () => {
  let root; let served; let runs = 0; const PORT = 20000 + (process.pid % 20000);
  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'inktoy-monitor-')); mkdirSync(join(root, 'bin')); mkdirSync(join(root, 'prod', 'firewall'), { recursive: true });
    cpSync(join(REPO, 'deploy', 'production', 'scripts'), join(root, 'prod', 'scripts'), { recursive: true });
    const script = (path, text) => { writeFileSync(path, text); chmodSync(path, 0o755); };
    script(join(root, 'bin', 'docker'), DOCKER); script(join(root, 'bin', 'timedatectl'), '#!/bin/sh\necho yes\n');
    script(join(root, 'bin', 'df'), '#!/bin/sh\n[ "$2" = / ] && pct="$QA_DISK_ROOT" || pct="$QA_DISK_DATA"\n[ -n "$pct" ] || exit 1\nprintf "Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/qa 100 1 99 %s%% /\\n" "$pct"\n');
    script(join(root, 'bin', 'curl'), '#!/bin/sh\necho "$*" >> "$QA_DIR/heartbeat"\n');
    script(join(root, 'prod', 'firewall', 'inktoy-firewall.sh'), '#!/bin/sh\n[ -z "$QA_FW_BAD" ] || { echo "FIREWALL_CHECK_FAIL: prueba" >&2; exit 1; }\necho FIREWALL_CHECK_OK\n');
    for (const days of [5, 12, 16, 60]) {
      const run = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', String(days), '-subj', '/CN=erp.example.test', '-keyout', `${days}.key`, '-out', `${days}.crt`], { cwd: root, encoding: 'utf8' }); assert.equal(run.status, 0, run.stderr);
    }
    // Certificado SERVIDO: 16 dias (el del archivo puede ser mas nuevo si Nginx no recargo).
    served = spawn('openssl', ['s_server', '-accept', `127.0.0.1:${PORT}`, '-cert', '16.crt', '-key', '16.key', '-quiet'], { cwd: root, stdio: 'ignore' });
    for (let i = 0; i < 100 && spawnSync('bash', ['-c', `exec 3<>/dev/tcp/127.0.0.1/${PORT}`]).status !== 0; i += 1) await delay(50);
  });
  after(() => { served?.kill('SIGKILL'); rmSync(root, { recursive: true, force: true }); });

  const info = (max, { full = 3 * 86400, last = 3600 } = {}) => JSON.stringify([{ archive: [{ max }], backup: full === null ? [] : [{ type: 'full', timestamp: { stop: now() - full } }, { type: 'diff', timestamp: { stop: now() - last } }] }]);
  const setup = () => {
    const dir = join(root, `run-${++runs}`); mkdirSync(join(dir, 'state'), { recursive: true }); writeFileSync(join(dir, 'state', 'cpu'), '0 0 0\n');
    writeFileSync(join(dir, 'env'), `INKTOY_DATA_DIR=${dir}\nERP_PUBLIC_ORIGIN=https://erp.example.test:${PORT}\nINKTOY_PRIVATE_BIND_IP=127.0.0.1\nINKTOY_HTTPS_PORT=${PORT}\n`); return dir;
  };
  const monitor = async (hooks = {}, { dir = setup(), repo = info(seg(9)), args = ['--tls-cert', join(root, '60.crt')] } = {}) => {
    writeFileSync(join(dir, 'info'), repo);
    const env = { PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}`, QA_DIR: dir, QA_INFO: join(dir, 'info'), QA_SICK: '', QA_WAL_MB: '64', QA_ARCH: '0|12|0', QA_CUR: seg(10), QA_FW_BAD: '', QA_DISK_ROOT: '41', QA_DISK_DATA: '40', ...hooks };
    const child = spawn('bash', [join(root, 'prod', 'scripts', 'monitor.sh'), '--env-file', join(dir, 'env'), '--profile-file', join(dir, 'env'), '--state-dir', join(dir, 'state'), '--metrics-file', join(dir, 'metrics'), ...args], { env });
    let stdout = ''; let stderr = ''; child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
    const status = await new Promise(done => { child.on('close', done); }); assert.ok(!stderr.includes('UNEXPECTED'), stderr);
    const text = existsSync(join(dir, 'metrics')) ? readFileSync(join(dir, 'metrics'), 'utf8') : ''; const values = Object.fromEntries(text.split('\n').filter(Boolean).map(line => line.split('=')));
    const crit = stdout.split('\n').filter(line => line.startsWith('CRIT ')); assert.equal(Number(values.ChecksInCrit), crit.length, stdout); assert.equal(status, crit.length ? 1 : 0, stdout + stderr);
    return { dir, status, stdout, text, values, crit: crit.map(line => line.split(' ')[1]) };
  };
  const elapse = (dir, seconds) => { const path = join(dir, 'state', 'wal.json'); const state = JSON.parse(readFileSync(path, 'utf8')); state.seen = state.seen.map(([at, name]) => [at - seconds, name]); writeFileSync(path, JSON.stringify(state)); };

  it('healthy host: exactly the ten metrics, whole numbers, readable by the publisher, no CRIT', async () => {
    const run = await monitor(); assert.deepEqual(run.crit, []); const { collected_at: at, ...metrics } = run.values;
    assert.deepEqual(Object.keys(metrics).sort(), ALL); assert.ok(Math.abs(now() - Number(at)) < 10); assert.match(run.text, /^(?:[A-Za-z_]+=\d+\n){11}$/);
    assert.equal(statSync(join(run.dir, 'metrics')).mode & 0o777, 0o644); assert.equal(metrics.PgWalMegabytes, '64'); assert.equal(metrics.UnhealthyServices, '0'); assert.equal(metrics.UnprotectedWalSeconds, '0'); assert.equal(metrics.DiskUsedPercent, '41');
    for (const name of ['CpuUsedPercent', 'MemoryAvailablePercent']) assert.ok(Number(metrics[name]) <= 100, name);
  });

  it('continuous activity with healthy archiving stays OK for as long as it lasts (the gap is always one segment)', async () => {
    const dir = setup();
    for (let minute = 0; minute < 8; minute += 1) {
      const run = await monitor({ QA_CUR: seg(300 + minute) }, { dir, repo: info(seg(299 + minute)) });
      assert.match(run.stdout, /^OK repo_wal_gap 1 /m, `minute ${minute}`); assert.ok(Number(run.values.UnprotectedWalSeconds) < 60, run.text); elapse(dir, 60);
    }
  });

  it('archiving stopped: the unprotected time grows from the FIRST unprotected segment and becomes CRIT, then clears', async () => {
    const dir = setup(); const ages = [];
    for (const cur of [21, 21, 21, 21, 21, 21]) { const run = await monitor({ QA_CUR: seg(cur) }, { dir, repo: info(seg(20)) }); ages.push([Number(run.values.UnprotectedWalSeconds), run.crit.includes('repo_wal_gap')]); elapse(dir, 60); }
    assert.ok(ages[4][0] >= 240 && ages[5][0] >= 300, String(ages)); assert.deepEqual([ages[3][1], ages[5][1]], [false, true]);
    assert.deepEqual((await monitor({ QA_CUR: seg(23) }, { dir, repo: info(seg(20)) })).crit, ['repo_wal_gap'], 'two or more segments are CRIT at once');
    const ok = await monitor({ QA_CUR: seg(24) }, { dir, repo: info(seg(23)) }); assert.deepEqual(ok.crit, []); assert.ok(Number(ok.values.UnprotectedWalSeconds) < 60);
  });

  it('repository unreachable: CRIT, and the time keeps running from the last VERIFIED segment; backup ages are omitted', async () => {
    const dir = setup(); await monitor({ QA_CUR: seg(31) }, { dir, repo: info(seg(30)) }); elapse(dir, 400);
    const run = await monitor({ QA_CUR: seg(33) }, { dir, repo: '' }); assert.deepEqual(run.crit, ['repo_wal_gap', 'last_backup_age_s', 'last_full_backup_age_s']); assert.match(run.stdout, /repo_wal_gap unavailable/);
    assert.ok(Number(run.values.UnprotectedWalSeconds) >= 400); assert.ok(!('BackupAgeSeconds' in run.values) && !('FullBackupAgeSeconds' in run.values));
    // Respuesta REAL de pgBackRest 2.60.2 cuando no llega al repositorio: codigo de salida 0, listas vacias y estado 99.
    const answer = JSON.stringify([{ archive: [], backup: [], cipher: 'aes-256-cbc', db: [], name: 'inktoy', repo: [{ key: 1, status: { code: 99, message: "[HostConnectError] unable to get address for 'qa.invalid'" } }], status: { code: 99, message: 'other' } }]);
    const silent = await monitor({ QA_CUR: seg(33) }, { dir, repo: answer }); assert.deepEqual(silent.crit, run.crit); assert.match(silent.stdout, /repo_wal_gap unavailable/); assert.ok(Number(silent.values.UnprotectedWalSeconds) >= 400);
    // Base sin actividad y todo protegido: mientras el repositorio no responda no hay nada nuevo sin proteger, y el ultimo maximo conocido lo demuestra.
    const idle = setup(); await monitor({ QA_CUR: seg(9) }, { dir: idle }); await monitor({ QA_CUR: seg(9) }, { dir: idle, repo: '' }); elapse(idle, 400);
    assert.equal((await monitor({ QA_CUR: seg(9) }, { dir: idle, repo: '' })).values.UnprotectedWalSeconds, '0');
  });

  it('nothing archived yet, database behind the repository and new timeline after a recovery are not healthy', async () => {
    assert.ok((await monitor({}, { repo: info(null) })).crit.includes('repo_wal_gap')); assert.ok((await monitor({ QA_CUR: seg(5) }, { repo: info(seg(9)) })).crit.includes('repo_wal_gap'));
    const dir = setup(); await monitor({ QA_CUR: seg(5, 2) }, { dir, repo: info(seg(9)) }); elapse(dir, 300); assert.ok(Number((await monitor({ QA_CUR: seg(5, 2) }, { dir, repo: info(seg(9)) })).values.UnprotectedWalSeconds) >= 300);
    assert.deepEqual((await monitor({ QA_CUR: seg(6, 2) }, { dir, repo: info(seg(5, 2)) })).crit, []);
  });

  it('PostgreSQL does not answer: no invented zeros, every reading that failed is CRIT and its metric is missing', async () => {
    const run = await monitor({ QA_WAL_MB: '', QA_ARCH: '', QA_CUR: '', QA_SICK: 'postgres' }); assert.deepEqual(run.crit, ['container:postgres', 'pg_wal_mb', 'pg_archiver_failing', 'repo_wal_gap']);
    assert.equal(run.values.UnhealthyServices, '1'); for (const name of ['PgWalMegabytes', 'UnprotectedWalSeconds']) assert.ok(!(name in run.values), name);
  });

  it('a damaged state file does not stop the monitor', async () => {
    const dir = setup(); writeFileSync(join(dir, 'state', 'wal.json'), '{"max": 1'); writeFileSync(join(dir, 'state', 'cpu'), 'x\n'); const run = await monitor({}, { dir }); assert.deepEqual(run.crit, []); assert.ok(!('CpuUsedPercent' in run.values));
    assert.match(run.stdout, /^OK cpu_used_pct pending/m); assert.ok('CpuUsedPercent' in (await monitor({}, { dir })).values, 'the next run has a reference');
  });

  it('thresholds: disk, backups, pg_wal, firewall and services', async () => {
    const full = await monitor({ QA_DISK_DATA: '85' }); assert.equal(full.values.DiskUsedPercent, '85'); assert.equal(full.crit.length, 1); const lost = await monitor({ QA_DISK_DATA: '' }); assert.equal(lost.crit.length, 1); assert.ok(!('DiskUsedPercent' in lost.values), 'half a reading is not a reading');
    assert.deepEqual((await monitor({}, { repo: info(seg(9), { last: 176400, full: 1209600 }) })).crit, ['last_backup_age_s', 'last_full_backup_age_s']); assert.deepEqual((await monitor({ QA_WAL_MB: '3000' })).crit, ['pg_wal_mb']);
    assert.deepEqual((await monitor({ QA_FW_BAD: '1' })).crit, ['firewall_hooked']); const sick = await monitor({ QA_SICK: 'backend frontend' }); assert.equal(sick.values.UnhealthyServices, '2'); assert.deepEqual((await monitor({ QA_ARCH: '7|30|1' })).crit, ['pg_archiver_failing']);
  });

  it('certificates: the one that expires first counts, and the one Nginx SERVES counts too', async () => {
    const tls = async (...args) => { const run = await monitor({}, { args }); return [run.values.TlsCertDaysLeft, run.stdout.split('\n').find(line => line.includes('tls_cert_days_left'))?.split(' ')[0], run.crit]; };
    const file = days => ['--tls-cert', join(root, `${days}.crt`)]; const left = days => value => assert.ok([days, days - 1].includes(Number(value)), `${value} ~ ${days}`);
    let [days, level] = await tls(...file(60), ...file(12)); left(12)(days); assert.equal(level, 'WARN'); [days, level] = await tls(...file(5)); left(5)(days); assert.equal(level, 'CRIT');
    [days, level] = await tls(...file(60), '--tls-served'); left(16)(days); assert.equal(level, 'OK', 'renewed on disk but Nginx still serves the old one');
    const [, , crit] = await tls(...file(60), '--tls-cert', join(root, 'no-existe.crt')); assert.deepEqual(crit, ['tls_cert_unreadable']); const [none, , bad] = await tls('--tls-cert', join(root, '60.key')); assert.equal(none, undefined); assert.deepEqual(bad, ['tls_cert_unreadable']);
  });

  it('a run that does not finish leaves the previous file untouched, so the publisher will see it as old', async () => {
    const run = await monitor(); const before = run.text; const bin = join(run.dir, 'bin'); mkdirSync(bin); writeFileSync(join(bin, 'python3'), '#!/bin/sh\nexit 1\n'); chmodSync(join(bin, 'python3'), 0o755);
    const again = spawnSync('bash', [join(root, 'prod', 'scripts', 'monitor.sh'), '--env-file', join(run.dir, 'env'), '--profile-file', join(run.dir, 'env'), '--state-dir', join(run.dir, 'state'), '--metrics-file', join(run.dir, 'metrics')], { encoding: 'utf8', env: { PATH: `${bin}${delimiter}${join(root, 'bin')}${delimiter}${process.env.PATH}`, QA_DIR: run.dir, QA_INFO: join(run.dir, 'info'), QA_SICK: '', QA_WAL_MB: '1', QA_ARCH: '0|1|0', QA_CUR: seg(10), QA_FW_BAD: '', QA_DISK_ROOT: '41', QA_DISK_DATA: '40' } });
    assert.notEqual(again.status, 0); assert.equal(readFileSync(join(run.dir, 'metrics'), 'utf8'), before);
  });

  it('the alternative external heartbeat is still called only without CRIT, and the monitor never talks to AWS', async () => {
    const good = await monitor({}, { args: ['--heartbeat-url', 'https://latido.invalid/x'] }); assert.match(readFileSync(join(good.dir, 'heartbeat'), 'utf8'), /latido\.invalid/);
    const bad = await monitor({ QA_SICK: 'backend' }, { args: ['--heartbeat-url', 'https://latido.invalid/x'] }); assert.ok(!existsSync(join(bad.dir, 'heartbeat')));
    assert.ok(!/amazonaws|aws-sigv4/.test(readFileSync(join(REPO, 'deploy', 'production', 'scripts', 'monitor.sh'), 'utf8')));
  });
});
