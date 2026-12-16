// Compares eligible login bursts against an exported baseline on a single disposable PostgreSQL 16.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { delimiter, resolve } from "node:path";
import { setTimeout as pollDelay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const [baselineJar, candidateJar, reportPath, profile = "mixed", maintenanceBundle] = process.argv.slice(2);
if (!baselineJar || !candidateJar || !reportPath || !["mixed", "argon"].includes(profile)
    || (profile === "argon" && !maintenanceBundle)) {
  throw new Error("Uso: node measure-credential-login.mjs BASE.jar CAND.jar REPORTE.json [mixed|argon] [BUNDLE]");
}

const run = randomBytes(6).toString("hex");
const image = "postgres:16-alpine";
const postgresPassword = randomBytes(24).toString("hex");
const password = "QA palabra sintética " + randomBytes(20).toString("hex");
const usernames = Array.from({ length: 8 }, (_, index) => "credential_qa_" + index);
const authKey = randomBytes(32).toString("base64");
const origin = "http://erp-credential-qa.localhost:8080";
const apps = [
  { name: "baseline", db: "qa_baseline", jar: baselineJar, port: 18081, rounds: [] },
  { name: "candidate", db: "qa_candidate", jar: candidateJar, port: 18082, rounds: [] },
];

function docker(args, options = {}) {
  return execFileSync("docker", args, {
    stdio: ["pipe", "pipe", "pipe"], encoding: "utf8", timeout: 30000, ...options,
  }).trim();
}

function db(container, name, input) {
  return docker(["exec", "-i", container, "psql", "-X", "-qAt", "-U", "qa_perf", "-d", name, "-v", "ON_ERROR_STOP=1"],
    { input });
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * p) - 1];
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid] + sorted[mid - 1]) / 2 : sorted[mid];
}

function hostUsage(pid) {
  if (process.platform !== "win32") return null;
  const command = "Get-Process -Id " + pid + " | Select-Object CPU,PeakWorkingSet64 | ConvertTo-Json -Compress";
  return JSON.parse(execFileSync("powershell", ["-NoProfile", "-Command", command], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 5000,
  }));
}

function jvmEnv(pgPort, app) {
  const env = {};
  for (const key of ["Path", "PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "LOCALAPPDATA", "JAVA_HOME"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return {
    ...env,
    DB_HOST: "127.0.0.1",
    DB_PORT: pgPort,
    DB_NAME: app.db,
    DB_USER: "qa_perf",
    DB_PASSWORD: postgresPassword,
    AUTH_ENVIRONMENT: "qa",
    AUTH_THROTTLE_KEY: authKey,
    APP_DEPLOYMENT_PROFILE: "qa",
    ERP_PUBLIC_ORIGIN: origin,
    HARDEN_DEFAULT_SEED_USERS: "true",
    HARDEN_DEFAULT_SEED_USERS_INCLUDE_ADMIN: "true",
  };
}

async function ready(probe, description, retries = 300) {
  for (let i = 0; i < retries; i++) {
    try {
      if (await probe()) return;
    } catch {
      // Only the disposable process is probed, and the loop is bounded.
    }
    await pollDelay(150);
  }
  throw new Error(description);
}

async function loginBurst(app, sameUser) {
  const start = performance.now();
  const attempts = await Promise.all(usernames.map(async (name) => {
    const begin = performance.now();
    const response = await fetch("http://127.0.0.1:" + app.port + "/api/v1/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ usernameOrEmail: sameUser ? usernames[0] : name, password }),
      signal: AbortSignal.timeout(5000),
    });
    await response.arrayBuffer();
    return { status: response.status, ms: performance.now() - begin };
  }));
  return {
    p95: percentile(attempts.map(({ ms }) => ms), 0.95),
    p50: percentile(attempts.map(({ ms }) => ms), 0.50),
    elapsedMs: performance.now() - start,
    statuses: attempts.map(({ status }) => status),
  };
}

async function main() {
  let container;
  try {
    container = docker(["run", "--rm", "-d", "--name", "inktoy-credential-bench-" + run,
      "--label", "com.inktoy.qa=sec-credential-1", "--cpus", "2", "--memory", "1g",
      "-p", "127.0.0.1::5432", "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_USER=qa_perf",
      "-e", "POSTGRES_DB=qa_baseline", image, "-c", "log_lock_waits=on", "-c", "deadlock_timeout=200ms",
      "-c", "log_parameter_max_length=0", "-c", "log_parameter_max_length_on_error=0"],
      { env: { ...process.env, POSTGRES_PASSWORD: postgresPassword } });
    const host = docker(["port", container, "5432/tcp"]);
    if (!/^127\.0\.0\.1:\d+$/.test(host)) throw new Error("QA_POSTGRES_LOOPBACK_REQUIRED");
    const pgPort = host.split(":")[1];
    await ready(() => docker(["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "qa_perf", "-d", "qa_baseline"]).includes("accepting connections"),
      "QA_POSTGRES_NOT_READY", 100);
    db(container, "qa_baseline", "create database qa_candidate;");

    for (const app of apps) {
      app.errors = { pool: 0, deadlocks: 0, startup: 0 };
      const argonOnly = app.name === "candidate" && profile === "argon";
      app.process = spawn("java", ["-Xms512m", "-Xmx512m", "-jar", app.jar,
        "--server.address=127.0.0.1", "--server.port=" + app.port,
        "--app.ecommerce.image-storage.provider=none", "--app.security.auth.argon-login-only=" + argonOnly],
        { env: jvmEnv(pgPort, app), stdio: ["ignore", "pipe", "pipe"] });
      for (const stream of [app.process.stdout, app.process.stderr]) {
        stream.on("data", (data) => {
          const log = String(data);
          app.errors.pool += Number(/Connection is not available|pool.*exhausted/i.test(log));
          app.errors.deadlocks += Number(/deadlock detected/i.test(log));
          app.errors.startup += Number(/APPLICATION FAILED TO START/i.test(log));
        });
      }
      await ready(async () => {
        if (app.process.exitCode !== null) return false;
        return (await fetch("http://127.0.0.1:" + app.port + "/api/v1/health/db",
          { signal: AbortSignal.timeout(1000) })).ok;
      }, "QA_APPLICATION_NOT_READY_" + app.name);

      // IDs and password are synthetic, and SQL is sent over stdin, never as command arguments.
      const values = usernames.map((name) => "('" + name + "','" + name + "@synthetic.invalid')").join(",");
      if (argonOnly) {
        const cp = resolve(maintenanceBundle, "credential-maintenance.jar") + delimiter + resolve(maintenanceBundle, "lib/*");
        execFileSync("java", ["--class-path", cp, fileURLToPath(new URL("./CredentialBenchmarkSeed.java", import.meta.url))], {
          stdio: ["ignore", "pipe", "pipe"], timeout: 30000, env: {
            ...jvmEnv(pgPort, app), INKTOY_BENCH_PORT: pgPort, INKTOY_BENCH_DB_PASSWORD: postgresPassword,
            INKTOY_BENCH_PASSWORD: password,
          },
        });
      } else {
        db(container, app.db, "insert into users(username,email,password_hash) select u,e,crypt('" + password
          + "',gen_salt('bf',10)) from (values " + values + ") t(u,e);");
      }
      app.maxPoolConnections = 0;
    }

    const durable = db(container, "qa_baseline", "select current_setting('fsync'), current_setting('synchronous_commit');");
    if (durable !== "on|on") throw new Error("QA_DURABLE_POSTGRES_REQUIRED");
    for (let round = 0; round < 13; round++) {
      if (round === 3) for (const app of apps) app.before = hostUsage(app.process.pid);
      const order = round % 2 === 0 ? apps : [...apps].reverse();
      for (const app of order) {
        const result = {};
        for (const scenario of ["distinct", "same"]) {
          // Each burst starts in its own eligible quota window. The thresholds themselves remain intact.
          db(container, app.db, "truncate auth_login_throttle; delete from auth_sessions;");
          result[scenario] = await loginBurst(app, scenario === "same");
        }
        if (round >= 3) {
          const count = db(container, app.db, "select count(*) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid();");
          app.maxPoolConnections = Math.max(app.maxPoolConnections, Number(count));
          app.rounds.push(result);
        }
      }
    }

    const summary = Object.fromEntries(["distinct", "same"].map((scenario) => {
      const [baselineP95, candidateP95] = apps.map((app) => median(app.rounds.map((round) => round[scenario].p95)));
      return [scenario, { baselineP95, candidateP95, delta: candidateP95 - baselineP95 }];
    }));
    const pg = db(container, "qa_baseline",
      "select coalesce(sum(deadlocks),0) from pg_stat_database where datname in ('qa_baseline','qa_candidate');");
    const logs = spawnSync("docker", ["logs", container], { encoding: "utf8", timeout: 10000 });
    if (logs.status !== 0) throw new Error("QA_POSTGRES_LOG_METRICS_UNAVAILABLE");
    const waits = ((logs.stdout + logs.stderr).match(/still waiting for .* after|acquired .* after/gi) ?? []).length;
    const stable = apps.every((app) => Object.values(app.errors).every((value) => value === 0)
      && app.rounds.every((round) => Object.values(round).every((burst) => burst.statuses.every((status) => status === 200))));
    const pass = stable && pg === "0" && waits === 0
      && Object.values(summary).every(({ candidateP95, delta }) => candidateP95 <= 200 && delta <= 30);
    writeFileSync(reportPath, JSON.stringify({
      profile, concurrency: 8, warmupRounds: 3, rounds: 10, durable: true, postgresImage: image,
      pass, summary, deadlocks: Number(pg), longLockWaits: waits,
      apps: apps.map((app) => {
        const usage = hostUsage(app.process.pid);
        return { name: app.name, rounds: app.rounds, errors: app.errors, maxPoolConnectionsSampled: app.maxPoolConnections,
          peakWorkingSetBytes: usage?.PeakWorkingSet64, cpuSecondsDuringMeasuredRounds: usage && usage.CPU - app.before.CPU };
      }),
    }, null, 2) + "\n", { flag: "wx" });
    process.stdout.write(JSON.stringify({ pass, summary }) + "\n");
    if (!pass) process.exitCode = 1;
  } finally {
    for (const { process: child } of apps) child?.kill();
    if (container) docker(["rm", "-f", container]);
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write(/^QA_[A-Za-z0-9_]+$/.test(error.message) ? error.message + "\n" : "QA_CREDENTIAL_BENCH_FAILED\n");
  process.exitCode = 2;
}
