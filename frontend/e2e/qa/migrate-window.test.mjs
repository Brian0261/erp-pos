import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// PREPROD-GATE-1 P1 · B-18. COMPORTAMIENTO de migrate.sh: espera acotada a PostgreSQL y cierre de la ventana del migrador ante cualquier fallo.
// Ejecuta el script OFICIAL con un `docker` de prueba en el PATH que registra cada orden y simula cada fallo: sin Docker, sin red y sin base de datos.
// El comportamiento contra PostgreSQL real se acredita aparte (docs/qa/PREPROD_GATE_1_QA.md, 5.23): aqui se fija la SECUENCIA, que es la que podia regresar.

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const skipReason = process.platform !== 'linux' ? 'requires Linux (bash, exec bits and signals): run it in the QA Linux image' : false;

// Cada orden queda en $QA_LOG como una linea. Los ganchos QA_* deciden que falla; los contadores viven en archivos de $QA_STATE.
const DOCKER_STUB = String.raw`#!/usr/bin/env bash
args="$*"
bump() { local n; n=$(( $(cat "$QA_STATE/$1" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$QA_STATE/$1"; echo "$n"; }
case "$args" in
  *" stop frontend backend"*) echo STOP_WRITERS >> "$QA_LOG" ;;
  *"--profile migrate up "*) echo "MIGRATE_UP" >> "$QA_LOG"; [ -z "$QA_MIGRATE_HANG" ] || { touch "$QA_STATE/hanging"; sleep 30; }; exit "$QA_MIGRATE_RC" ;;
  *"--profile migrate logs"*) echo "Successfully applied 34 migrations" ;;
  *"--profile migrate stop"*) echo MIGRATE_STOP >> "$QA_LOG" ;;
  *"--profile migrate rm "*) echo MIGRATE_RM >> "$QA_LOG" ;;
  *" up -d --wait --wait-timeout "*" postgres") echo "PG_UP $(sed -E 's/.*--wait-timeout ([0-9]+) postgres/\1/' <<< "$args")" >> "$QA_LOG"; exit "$QA_PG_UP_RC" ;;
  *" up -d postgres") echo PG_UP_WITHOUT_WAIT >> "$QA_LOG" ;;
  *" up -d --wait --wait-timeout "*) echo STACK_UP >> "$QA_LOG" ;;
  *"SELECT current_setting('listen_addresses') <> ''") n="$(bump probes)"; echo "PROBE" >> "$QA_LOG"
     if [ "$n" -le "$QA_TEMP_PROBES" ]; then echo f; elif [ "$n" -le "$((QA_TEMP_PROBES + QA_DOWN_PROBES))" ]; then echo 'psql: error: connection refused' >&2; exit 2; else echo t; fi ;;
  *"ALTER ROLE inktoy_migrator LOGIN"*) echo WINDOW_OPEN >> "$QA_LOG"; exit "$QA_ENABLE_RC" ;;
  *"ALTER ROLE inktoy_migrator NOLOGIN"*) n="$(bump nologin)"; [ "$n" -gt "$QA_CLOSE_FAILS" ] || { echo CLOSE_FAILED >> "$QA_LOG"; exit 2; }; echo NOLOGIN >> "$QA_LOG" ;;
  *"REVOKE inktoy_credential_owner FROM inktoy_migrator; REVOKE CREATE ON SCHEMA public FROM inktoy_credential_owner"*) [[ "$args" == *pg_terminate_backend* ]] && echo SESSIONS_CLOSED >> "$QA_LOG"; echo REVOKED >> "$QA_LOG" ;;
  *" exec -T postgres psql "*" -d inktoy") grep -q HARDEN_OK && echo HARDEN >> "$QA_LOG"; [ "$QA_HARDEN_RC" = 0 ] && echo HARDEN_OK; exit "$QA_HARDEN_RC" ;;
  *) echo "UNEXPECTED $args" >> "$QA_LOG"; exit 97 ;;
esac
`;

const CLOSED = ['NOLOGIN', 'MIGRATE_RM', 'SESSIONS_CLOSED', 'REVOKED'];

describe('PREPROD-GATE-1 P1 · B-18: migrate.sh espera a PostgreSQL con limite y nunca deja abierta la ventana del migrador', { skip: skipReason }, () => {
  let root; let runs = 0;
  before(() => {
    root = mkdtempSync(join(tmpdir(), 'inktoy-migrate-'));
    mkdirSync(join(root, 'bin')); writeFileSync(join(root, 'bin', 'docker'), DOCKER_STUB); chmodSync(join(root, 'bin', 'docker'), 0o755);
    cpSync(join(REPO, 'deploy', 'production', 'scripts'), join(root, 'official', 'scripts'), { recursive: true });
    cpSync(join(REPO, 'deploy', 'production', 'postgres'), join(root, 'official', 'postgres'), { recursive: true });
    // Copia identica salvo los DOS limites (180 s y 60 s), acortados para poder agotarlos.
    cpSync(join(root, 'official'), join(root, 'short'), { recursive: true });
    const path = join(root, 'short', 'scripts', 'migrate.sh'); let text = readFileSync(path, 'utf8');
    for (const [from, to] of [['\npg_wait=180 ', '\npg_wait=2 '], ['wait_pg 60 ', 'wait_pg 1 ']]) {
      assert.equal(text.split(from).length, 2, `anchor must occur exactly once: ${from}`); text = text.replace(from, to);
    }
    writeFileSync(path, text);
    writeFileSync(join(root, 'env'), 'A=1\n');
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  const setup = (hooks, variant) => {
    const state = join(root, `run-${++runs}`); mkdirSync(state); const log = join(state, 'log'); writeFileSync(log, '');
    const env = { ...process.env, PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}`, QA_LOG: log, QA_STATE: state, QA_PG_UP_RC: '0', QA_TEMP_PROBES: '0', QA_DOWN_PROBES: '0',
      QA_ENABLE_RC: '0', QA_MIGRATE_RC: '0', QA_MIGRATE_HANG: '', QA_HARDEN_RC: '0', QA_CLOSE_FAILS: '0', ...hooks };
    delete env.INKTOY_COMPOSE_OVERRIDE;
    return { state, env, args: [join(root, variant, 'scripts', 'migrate.sh'), '--env-file', join(root, 'env'), '--profile-file', join(root, 'env')], steps: () => readFileSync(log, 'utf8').split('\n').filter(Boolean) };
  };
  const migrate = (hooks = {}, { variant = 'official', args = ['--no-start'] } = {}) => {
    const run = setup(hooks, variant);
    const result = spawnSync('bash', [...run.args, ...args], { encoding: 'utf8', env: run.env, timeout: 60_000 });
    assert.ok(!run.steps().some(step => step.startsWith('UNEXPECTED')), run.steps().join('\n'));
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, steps: run.steps() };
  };

  it('waits for the healthcheck with a limit and for the final server BEFORE opening the window, and closes it on success', () => {
    const run = migrate();
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(run.steps, ['STOP_WRITERS', 'PG_UP 180', 'PROBE', 'WINDOW_OPEN', 'MIGRATE_UP', 'MIGRATE_STOP', 'HARDEN', ...CLOSED]);
    assert.match(run.stdout, /HARDEN_OK\nMIGRATE_OK\n$/);
  });

  it('starts the stack only without --no-start and only after the window is closed', () => {
    const run = migrate({}, { args: [] });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(run.steps.slice(-5), [...CLOSED, 'STACK_UP']);
  });

  it('does not take the temporary initdb server (healthy, listen_addresses empty) nor its restart for the final one', () => {
    const run = migrate({ QA_TEMP_PROBES: '2', QA_DOWN_PROBES: '1' });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.steps.filter(step => step === 'PROBE').length, 4);
    assert.ok(run.steps.lastIndexOf('PROBE') < run.steps.indexOf('WINDOW_OPEN'), 'the window opens only after the final server answers');
  });

  it('fails explicitly, without opening the window or migrating, when PostgreSQL never becomes healthy', () => {
    const run = migrate({ QA_PG_UP_RC: '1' });
    assert.equal(run.status, 1);
    assert.deepEqual(run.steps, ['STOP_WRITERS', 'PG_UP 180']);
    assert.match(run.stderr, /MIGRATE_ERROR: PostgreSQL no quedo preparado \(limite 180s\)/);
    assert.ok(!/MIGRATE_OK/.test(run.stdout));
  });

  it('the wait is bounded: a server that stays temporary exhausts the limit and fails without opening the window', () => {
    const started = Date.now(); const run = migrate({ QA_TEMP_PROBES: '9999' }, { variant: 'short' });
    assert.equal(run.status, 1);
    assert.ok(Date.now() - started < 15_000, 'the limit must end the wait');
    assert.match(run.stderr, /MIGRATE_ERROR: PostgreSQL no quedo preparado \(limite 2s\)/);
    assert.ok(!run.steps.includes('WINDOW_OPEN') && !run.steps.includes('MIGRATE_UP'), run.steps.join(','));
  });

  it('closes the whole window (LOGIN, container, sessions, membership and CREATE) when enabling, migrating or hardening fails', () => {
    for (const [hooks, last] of [[{ QA_ENABLE_RC: '2' }, 'WINDOW_OPEN'], [{ QA_MIGRATE_RC: '1' }, 'MIGRATE_UP'], [{ QA_HARDEN_RC: '3' }, 'HARDEN']]) {
      const run = migrate(hooks);
      assert.notEqual(run.status, 0, last);
      assert.deepEqual(run.steps.slice(run.steps.indexOf(last)), [last, ...CLOSED], `failure at ${last}`);
      assert.match(run.stderr, /MIGRATE_FAILED rc=/);
      assert.ok(!/MIGRATE_OK/.test(run.stdout) && !/MIGRATE_WINDOW_OPEN/.test(run.stderr));
    }
  });

  it('closes the window when the operator session is cut (SIGHUP, SIGINT or SIGTERM) in the middle of a migration', async () => {
    for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM']) {
      const run = setup({ QA_MIGRATE_HANG: '1' }, 'official');
      const child = spawn('bash', [...run.args, '--no-start'], { env: run.env, stdio: 'ignore', detached: true });
      const closed = new Promise(done => { child.on('exit', (code, by) => done({ code, by })); });
      for (let i = 0; i < 200 && !existsSync(join(run.state, 'hanging')); i += 1) await delay(50);
      assert.ok(existsSync(join(run.state, 'hanging')), 'the migration must be in progress');
      process.kill(-child.pid, signal);   // al grupo, como hace el terminal al cerrarse
      const outcome = await closed;
      assert.ok(outcome.by !== null || outcome.code !== 0, `${signal} must not look like a success`);
      assert.deepEqual(run.steps().slice(-4), CLOSED, signal);
    }
  });

  it('retries the closing once PostgreSQL answers again', () => {
    const run = migrate({ QA_MIGRATE_RC: '1', QA_CLOSE_FAILS: '1' });
    assert.notEqual(run.status, 0);
    assert.ok(run.steps.includes('CLOSE_FAILED'));
    assert.deepEqual(run.steps.slice(-5), ['PROBE', ...CLOSED]);
    assert.ok(!/MIGRATE_WINDOW_OPEN/.test(run.stderr));
  });

  it('never leaves the window open in silence: if it cannot be closed it says so and fails, even after a successful migration', () => {
    for (const hooks of [{ QA_CLOSE_FAILS: '9' }, { QA_CLOSE_FAILS: '9', QA_MIGRATE_RC: '1' }]) {
      const run = migrate(hooks, { variant: 'short' });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /MIGRATE_WINDOW_OPEN: no se pudo retirar el acceso temporal del migrador/);
      assert.ok(!/MIGRATE_OK/.test(run.stdout));
    }
  });
});
