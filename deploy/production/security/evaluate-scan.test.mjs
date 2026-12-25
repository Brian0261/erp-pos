// PREPROD-GATE-1 P1 — Pruebas deterministas del evaluador de politica del security scan (positivas y NEGATIVAS).
//
// Sin red, sin Docker y sin Trivy: construyen una evidencia sintetica coherente (la que produciria trivy-scan.sh), la degradan de una
// forma concreta y comprueban que el veredicto cambia de PASS a FAIL por la causa correcta. Usan la politica REAL del repositorio
// (policy.json): relajarla rompe estas pruebas a proposito. El reloj es fijo (`NOW`).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ARTIFACTS, DERIVED_SKIP, checkEvidence, compareVersions, evaluate, evidenceHashes, evidenceSeal, jarInfo, parseEnvFile, publicReport, renderPublicSummary, renderSummary, repoState, validateExceptions } from './evaluate-scan.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const policy = JSON.parse(readFileSync(join(here, 'policy.json'), 'utf8'));
const realExceptions = JSON.parse(readFileSync(join(here, 'exceptions.json'), 'utf8'));
const scannerEnv = parseEnvFile(readFileSync(join(here, 'scanner.env'), 'utf8'));
const NOW = new Date('2026-12-18T20:00:00Z');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600000).toISOString();

const REV = 'b'.repeat(40);
const TREE = 'c'.repeat(40);
const LIBS = ['a-1.0.jar', 'b-2.0.jar', 'c-3.0.jar'];
const LOCK = Array.from({ length: 120 }, (_, i) => `p${i}@1.0.${i}`);
// Insumos que el escaner vio (copias en identity/sources) y cuyos hashes registra el manifiesto del release al construirlo.
const LOCKFILE = `---\nlockfileVersion: '9.0'\npackages:\n\n  x@1.0.0:\n    resolution: {integrity: x}\n\nsnapshots:\n\n  x@1.0.0: {}\n---\nlockfileVersion: '9.0'\nimporters:\n  .: {}\npackages:\n\n${LOCK.map((k) => `  ${k}:\n    resolution: {integrity: ${k}}\n`).join('\n')}\nsnapshots:\n\n${LOCK.map((k) => `  ${k}: {}\n`).join('')}`;
const SOURCES = {
  'frontend/package.json': '{"name":"fixture"}\n', 'frontend/pnpm-lock.yaml': LOCKFILE, 'backend/Dockerfile': 'FROM scratch AS build\nFROM scratch\n',
  'frontend/Dockerfile': 'FROM scratch\n', 'deploy/production/postgres/Dockerfile': 'FROM scratch\n',
};
const SOURCE_HASHES = Object.fromEntries(Object.entries(SOURCES).map(([k, v]) => [k, sha(v)]));
const CURRENT = { scanScriptSha256: sha('script'), scannerEnvSha256: sha('scanner-env') };
const JRE_RELEASE = 'IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="17.0.21.1"\nIMAGE_TYPE="JRE"\nIMPLEMENTOR_VERSION="Temurin-17.0.21.1+2"\n';
const SECRET_VALUE = 'FAKE-SYNTHETIC-SECRET-7f3a91c2d8e04b55';   // sintetico: solo existe para comprobar que NUNCA sale en salidas del evaluador
const exc = (over = {}) => ({
  id: 'CVE-2099-0001', artifact: 'backend-image', component: 'libfoo', version: '1.0', justification: 'No alcanzable: la funcion afectada no se invoca; verificado en el analisis documentado.',
  owner: 'responsable-tecnico', approvedBy: 'propietario-del-producto', approvalRef: 'DECISION-001', createdAt: '2026-12-01', expiresAt: '2027-02-01', ...over,
});

/** Evidencia sintetica coherente. Devuelve el directorio de escaneo y el del release. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'inktoy-scan-'));
  const scan = join(root, 'scan');
  const release = join(root, 'release');
  for (const d of ['trivy', 'sbom', 'identity', 'db', 'release']) mkdirSync(join(scan, d), { recursive: true });
  mkdirSync(release, { recursive: true });
  const w = (rel, data) => writeFileSync(join(scan, rel), typeof data === 'string' ? data : `${JSON.stringify(data)}\n`);
  const images = {};
  const sums = [];
  for (const n of ['backend', 'frontend', 'postgres']) {
    const tar = `inktoy-${n}.tar`;
    writeFileSync(join(release, tar), `contenido-${n}`);
    sums.push(`${sha(`contenido-${n}`)} *${tar}`);
    const cfg = sha(`config-${n}`);
    const idxDigest = `sha256:${sha(`index-${n}`)}`;
    const tag = `inktoy-${n}:${REV}`;
    images[n] = { tag, id: idxDigest, env: `INKTOY_${n.toUpperCase()}_IMAGE`, ...(n === 'backend' ? { app_jar_sha256: sha('jar') } : {}) };
    const osByImage = { backend: ['ubuntu', '22.04', ['libssl3', 'ca-certificates', 'tzdata']], frontend: ['alpine', '3.24', ['nginx', 'busybox']], postgres: ['debian', '12', ['pgbackrest', 'postgresql-16', 'libpq5']] };
    const [family, osName, pkgs] = osByImage[n];
    const results = [{ Target: `/in/${tar} (${family})`, Class: 'os-pkgs', Type: family, Packages: pkgs.map((p) => ({ Name: p, Version: '1' })) }];
    if (n === 'backend') results.push({ Target: 'Java', Class: 'lang-pkgs', Type: 'jar', Packages: [...LIBS.map((l) => ({ Name: `g:${l}`, Version: '1', FilePath: `opt/app/app.jar/BOOT-INF/lib/${l}` })), { Name: 'com.erppos:backend', Version: '0', FilePath: 'opt/app/app.jar' }] });
    const labels = n === 'backend' ? { 'org.opencontainers.image.revision': REV, 'com.inktoy.source-tree': TREE } : n === 'postgres' ? { 'org.opencontainers.image.revision': REV } : {};
    const total = results.reduce((a, r) => a + r.Packages.length, 0);
    w(`trivy/image-${n}.json`, { SchemaVersion: 2, ArtifactType: 'container_image', Metadata: { ImageID: `sha256:${cfg}`, RepoTags: [tag], OS: { Family: family, Name: osName }, ImageConfig: { config: { Labels: labels } } }, Results: results });
    w(`sbom/${n}.cdx.json`, { bomFormat: 'CycloneDX', serialNumber: `urn:uuid:${n}`, metadata: { component: { properties: [{ name: 'aquasecurity:trivy:ImageID', value: `sha256:${cfg}` }] }, tools: { components: [{ name: 'trivy', version: scannerEnv.TRIVY_VERSION }] } }, components: Array.from({ length: total + 1 }, (_, i) => ({ name: `c${i}` })) });
    w(`identity/${n}.index.json`, { manifests: [{ digest: idxDigest }] });
    w(`identity/${n}.manifest.json`, [{ Config: `blobs/sha256/${cfg}`, RepoTags: [tag] }]);
  }
  const sumsText = `${sums.join('\n')}\n`;
  const manifest = { revision: REV, tree: TREE, dirty: false, images, bases: { backend_runtime: policy.runtime.jre.baseImage }, sources: SOURCE_HASHES };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(join(release, 'release-manifest.json'), manifestText);
  writeFileSync(join(release, 'SHA256SUMS'), `${sha(manifestText)} *release-manifest.json\n${sumsText}`);
  w('release/release-manifest.json', manifestText);
  w('release/SHA256SUMS', readFileSync(join(release, 'SHA256SUMS'), 'utf8'));
  w('identity/tars.sha256', sumsText);
  w('identity/app-jar.json', { sha256: sha('jar'), size: 1, entries: 5, libs: LIBS });
  for (const [rel, text] of Object.entries(SOURCES)) { mkdirSync(dirname(join(scan, 'identity/sources', rel)), { recursive: true }); w(`identity/sources/${rel}`, text); }
  w('identity/jre-release.txt', JRE_RELEASE);
  w('identity/inputs.json', CURRENT);
  w('identity/scanner-verification.json', { result: 'verified', image: scannerEnv.TRIVY_IMAGE, signer: scannerEnv.TRIVY_SIGNER_IDENTITY, issuer: scannerEnv.TRIVY_OIDC_ISSUER, cosignImage: scannerEnv.COSIGN_IMAGE, verifiedAt: hoursAgo(2) });
  const lockPkgs = (list) => ({ Results: [{ Target: 'pnpm-lock.yaml', Class: 'lang-pkgs', Type: 'pnpm', Packages: list.map((k) => ({ Name: k.slice(0, k.lastIndexOf('@')), Version: k.slice(k.lastIndexOf('@') + 1) })) }] });
  w('trivy/fs-frontend-prod.json', lockPkgs(LOCK.slice(0, 10)));
  w('trivy/fs-frontend-all.json', lockPkgs(LOCK));
  w('trivy/config-dockerfiles.json', { Results: policy.coverage.dockerfiles.map((t) => ({ Target: t, Class: 'config', Type: 'dockerfile', Misconfigurations: [] })) });
  w('db/trivy-db.json', { Version: 2, UpdatedAt: hoursAgo(6) });
  w('db/java-db.json', { Version: 1, UpdatedAt: hoursAgo(18) });
  w('db/checks.json', { DownloadedAt: hoursAgo(1) });
  w('tool.json', { trivyVersion: scannerEnv.TRIVY_VERSION, trivyImage: scannerEnv.TRIVY_IMAGE, scannedAt: hoursAgo(1) });
  const names = [...['backend', 'frontend', 'postgres'].flatMap((n) => [`image-${n}`, `sbom-${n}`]), 'fs-frontend-prod', 'fs-frontend-all', 'config-dockerfiles', 'extract-jar', 'extract-jre'];
  w('scan-status.json', { steps: names.map((name) => ({ name, rc: 0 })) });
  return { root, scan, release, read: (rel) => JSON.parse(readFileSync(join(scan, rel), 'utf8')), write: w, edit(rel, fn) { const d = JSON.parse(readFileSync(join(scan, rel), 'utf8')); fn(d); writeFileSync(join(scan, rel), `${JSON.stringify(d)}\n`); }, done: () => rmSync(root, { recursive: true, force: true }) };
}

function run(fx, over = {}) {
  return evaluate({ scanDir: fx.scan, policy, exceptionsDoc: realExceptions, scannerEnv, now: NOW, ...over });
}
const vuln = (over = {}) => ({ VulnerabilityID: 'CVE-2099-0001', PkgName: 'libfoo', InstalledVersion: '1.0', FixedVersion: '1.1', Status: 'fixed', Severity: 'HIGH', Title: 't', ...over });
function addVuln(fx, image, v) { fx.edit(`trivy/image-${image}.json`, (d) => { d.Results[0].Vulnerabilities = [...(d.Results[0].Vulnerabilities ?? []), v]; }); }
const withFixture = (fn) => async () => { const fx = fixture(); try { await fn(fx); } finally { fx.done(); } };
const codes = (r) => r.integrityErrors.map((e) => e.code);

// ---------------------------------------------------------------------------------------------------------------------------
// Positivas
// ---------------------------------------------------------------------------------------------------------------------------
test('la evidencia coherente y limpia da PASS (exit 0) y registra la identidad completa', withFixture((fx) => {
  const r = run(fx);
  assert.deepEqual(r.integrityErrors, []);
  assert.equal(r.status, 'PASS');
  assert.equal(r.exitCode, 0);
  assert.equal(r.violations.length, 0);
  assert.equal(r.identity.backendJar.sha256, sha('jar'));
  assert.equal(r.identity.backend.configDigest, `sha256:${sha('config-backend')}`);
  assert.equal(r.coverage['backend-image'].jarLibsAnalyzed, LIBS.length);
  assert.equal(r.coverage['frontend-lockfile-all'].lockfileEntries, LOCK.length);
}));

test('el id del manifiesto puede ser el digest del indice o el de la configuracion (almacen clasico o containerd)', withFixture((fx) => {
  fx.edit('release/release-manifest.json', () => {});
  const m = JSON.parse(readFileSync(join(fx.scan, 'release/release-manifest.json'), 'utf8'));
  m.images.frontend.id = `sha256:${sha('config-frontend')}`;
  fx.write('release/release-manifest.json', `${JSON.stringify(m)}\n`);
  assert.deepEqual(codes(run(fx)), []);
}));

test('MEDIUM, LOW y UNKNOWN se reportan pero no bloquean', withFixture((fx) => {
  for (const s of ['MEDIUM', 'LOW', 'UNKNOWN']) addVuln(fx, 'postgres', vuln({ VulnerabilityID: `CVE-2099-${s}`, Severity: s }));
  const r = run(fx);
  assert.equal(r.status, 'PASS');
  assert.deepEqual([r.totals['postgres-image'].MEDIUM, r.totals['postgres-image'].LOW, r.totals['postgres-image'].UNKNOWN], [1, 1, 1]);
}));

test('una excepcion valida suprime solo su hallazgo y queda en la evidencia con responsable y vencimiento', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());
  const r = run(fx, { exceptionsDoc: { schemaVersion: 1, exceptions: [exc()] } });
  assert.equal(r.status, 'PASS');
  assert.equal(r.suppressed.length, 1);
  assert.deepEqual([r.suppressed[0].exception.owner, r.suppressed[0].exception.approvedBy, r.suppressed[0].exception.expiresAt], ['responsable-tecnico', 'propietario-del-producto', '2027-02-01']);
  assert.equal(r.totals['backend-image'].HIGH, 1, 'la supresion no oculta el hallazgo en los totales');
}));

// ---------------------------------------------------------------------------------------------------------------------------
// Negativas: politica (FAIL_POLICY, exit 1)
// ---------------------------------------------------------------------------------------------------------------------------
test('HIGH con parche disponible bloquea', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());
  const r = run(fx);
  assert.equal(r.status, 'FAIL_POLICY');
  assert.equal(r.exitCode, 1);
  assert.equal(r.violations[0].id, 'CVE-2099-0001');
}));

test('CRITICAL SIN parche tambien bloquea (no se ignora lo que no tiene correccion)', withFixture((fx) => {
  addVuln(fx, 'postgres', vuln({ Severity: 'CRITICAL', FixedVersion: undefined, Status: 'affected' }));
  const r = run(fx);
  assert.equal(r.status, 'FAIL_POLICY');
  assert.equal(r.violations[0].fixedVersion, '');
}));

test('un HIGH en dependencias de desarrollo del frontend bloquea (el alcance completo esta bajo la politica)', withFixture((fx) => {
  fx.edit('trivy/fs-frontend-all.json', (d) => { d.Results[0].Vulnerabilities = [vuln({ PkgName: 'tar', InstalledVersion: '7.5.22' })]; });
  const r = run(fx);
  assert.equal(r.status, 'FAIL_POLICY');
  assert.equal(r.violations[0].artifact, 'frontend-lockfile-all');
}));

test('cualquier secreto bloquea, sea cual sea su severidad', withFixture((fx) => {
  fx.edit('trivy/image-frontend.json', (d) => { d.Results.push({ Target: 'etc/key.pem', Class: 'secret', Secrets: [{ RuleID: 'private-key', Severity: 'LOW', Title: 'k' }] }); });
  const r = run(fx);
  assert.equal(r.status, 'FAIL_POLICY');
  assert.equal(r.violations[0].kind, 'secret');
}));

test('una mala configuracion HIGH bloquea; las de severidad menor o las que pasan, no', withFixture((fx) => {
  fx.edit('trivy/config-dockerfiles.json', (d) => { d.Results[0].Misconfigurations = [{ ID: 'DS-0002', Severity: 'HIGH', Status: 'FAIL', Title: 'root' }, { ID: 'DS-0026', Severity: 'LOW', Status: 'FAIL', Title: 'hc' }, { ID: 'DS-0001', Severity: 'HIGH', Status: 'PASS', Title: 'ok' }]; });
  const r = run(fx);
  assert.equal(r.status, 'FAIL_POLICY');
  assert.deepEqual(r.violations.map((v) => v.id), ['DS-0002']);
}));

test('la excepcion no se extiende a otra version, otro componente ni otro artefacto', withFixture((fx) => {
  addVuln(fx, 'backend', vuln({ InstalledVersion: '2.0' }));
  addVuln(fx, 'backend', vuln({ PkgName: 'libbar' }));
  addVuln(fx, 'postgres', vuln());
  const r = run(fx, { exceptionsDoc: { schemaVersion: 1, exceptions: [exc()] } });
  assert.equal(r.status, 'FAIL_POLICY');
  assert.equal(r.violations.length, 3);
  assert.equal(r.suppressed.length, 0);
}));

test('una excepcion VENCIDA no suprime y el hallazgo vuelve a bloquear con la razon', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());
  const r = run(fx, { exceptionsDoc: { schemaVersion: 1, exceptions: [exc({ createdAt: '2026-10-01', expiresAt: '2026-12-17' })] } });
  assert.equal(r.status, 'FAIL_POLICY');
  assert.match(r.violations[0].reason, /vencida el 2026-12-17/);
}));

test('el dia del vencimiento la excepcion sigue vigente; al dia siguiente deja de estarlo', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());
  const doc = { schemaVersion: 1, exceptions: [exc({ createdAt: '2026-10-01', expiresAt: '2026-12-18' })] };
  assert.equal(run(fx, { exceptionsDoc: doc }).status, 'PASS');
  assert.equal(run(fx, { exceptionsDoc: doc, now: new Date('2026-12-19T00:00:01Z') }).status, 'FAIL_POLICY');
}));

test('una excepcion vencida sin hallazgo asociado se informa pero no bloquea', withFixture((fx) => {
  const r = run(fx, { exceptionsDoc: { schemaVersion: 1, exceptions: [exc({ createdAt: '2026-09-20', expiresAt: '2026-12-01' })] } });
  assert.equal(r.status, 'PASS');
  assert.equal(r.exceptions.expiredUnused.length, 1);
}));

// ---------------------------------------------------------------------------------------------------------------------------
// Negativas: excepciones invalidas (la evaluacion falla, nunca se aceptan "a medias")
// ---------------------------------------------------------------------------------------------------------------------------
for (const [name, bad] of [
  ['sin responsable', exc({ owner: '' })],
  ['sin aprobador', (() => { const e = exc(); delete e.approvedBy; return e; })()],
  ['sin referencia de aprobacion', exc({ approvalRef: ' ' })],
  ['con comodin en el componente', exc({ component: 'lib*' })],
  ['con comodin en el id', exc({ id: 'CVE-2099-*' })],
  ['con vigencia mayor a 90 dias', exc({ createdAt: '2026-12-01', expiresAt: '2027-06-01' })],
  ['que vence antes de crearse', exc({ createdAt: '2026-12-10', expiresAt: '2026-12-01' })],
  ['con fecha invalida', exc({ expiresAt: '2027-13-40' })],
  ['creada en el futuro', exc({ createdAt: '2027-01-01', expiresAt: '2027-02-01' })],
  ['con justificacion corta', exc({ justification: 'no aplica' })],
  ['con campo desconocido', { ...exc(), severity: 'HIGH' }],
  ['sobre un artefacto desconocido', exc({ artifact: 'todo' })],
]) {
  test(`una excepcion ${name} invalida la evaluacion (exit 2)`, withFixture((fx) => {
    const r = run(fx, { exceptionsDoc: { schemaVersion: 1, exceptions: [bad] } });
    assert.equal(r.status, 'FAIL_INCOMPLETE');
    assert.equal(r.exitCode, 2);
    assert.ok(codes(r).includes('EXCEPTIONS_INVALID'));
  }));
}

test('excepciones duplicadas y un esquema desconocido invalidan la evaluacion', withFixture((fx) => {
  assert.ok(codes(run(fx, { exceptionsDoc: { schemaVersion: 1, exceptions: [exc(), exc()] } })).includes('EXCEPTIONS_INVALID'));
  assert.ok(codes(run(fx, { exceptionsDoc: { schemaVersion: 2, exceptions: [] } })).includes('EXCEPTIONS_INVALID'));
  assert.ok(codes(run(fx, { exceptionsDoc: null })).includes('EXCEPTIONS_INVALID'));
}));

test('el archivo de excepciones versionado esta vacio y es valido (ninguna excepcion sin decision expresa)', () => {
  assert.equal(realExceptions.exceptions.length, 0);
  assert.deepEqual(validateExceptions(realExceptions, policy, NOW).errors, []);
  assert.ok(ARTIFACTS.length >= 6);
});

// ---------------------------------------------------------------------------------------------------------------------------
// Negativas: escaner, informes, bases y cobertura (FAIL_INCOMPLETE, exit 2)
// ---------------------------------------------------------------------------------------------------------------------------
test('un paso del escaner con rc != 0 falla la evaluacion aunque no haya hallazgos', withFixture((fx) => {
  fx.edit('scan-status.json', (d) => { d.steps.find((s) => s.name === 'image-postgres').rc = 1; });
  const r = run(fx);
  assert.equal(r.status, 'FAIL_INCOMPLETE');
  assert.ok(codes(r).includes('SCAN_STEP_FAILED'));
}));

test('un paso ausente o sin registro de estado falla la evaluacion', withFixture((fx) => {
  fx.edit('scan-status.json', (d) => { d.steps = d.steps.filter((s) => s.name !== 'sbom-backend'); });
  assert.ok(codes(run(fx)).includes('SCAN_STEP_MISSING'));
  rmSync(join(fx.scan, 'scan-status.json'));
  assert.ok(codes(run(fx)).includes('SCAN_STATUS_MISSING'));
}));

test('un informe ausente o con JSON invalido falla la evaluacion (no equivale a "sin hallazgos")', withFixture((fx) => {
  rmSync(join(fx.scan, 'trivy/image-backend.json'));
  writeFileSync(join(fx.scan, 'trivy/fs-frontend-all.json'), '{truncado');
  const r = run(fx);
  assert.equal(r.status, 'FAIL_INCOMPLETE');
  assert.equal(codes(r).filter((c) => c === 'REPORT_MISSING').length, 2);
}));

test('versiones o digest de Trivy distintos de los fijados fallan', withFixture((fx) => {
  fx.edit('tool.json', (d) => { d.trivyVersion = '0.69.4'; });
  assert.ok(codes(run(fx)).includes('TOOL_MISMATCH'));
  fx.edit('tool.json', (d) => { d.trivyVersion = scannerEnv.TRIVY_VERSION; d.trivyImage = 'ghcr.io/aquasecurity/trivy:latest'; });
  assert.ok(codes(run(fx)).includes('TOOL_MISMATCH'));
  fx.edit('tool.json', (d) => { d.trivyImage = scannerEnv.TRIVY_IMAGE; });
  fx.edit('sbom/backend.cdx.json', (d) => { d.metadata.tools.components[0].version = '0.69.4'; });
  assert.ok(codes(run(fx)).includes('SBOM_TOOL'));
}));

for (const [name, mutate, code] of [
  ['la base de vulnerabilidades esta desactualizada', (fx) => fx.edit('db/trivy-db.json', (d) => { d.UpdatedAt = hoursAgo(100); }), 'DB_STALE'],
  ['la base Java esta desactualizada', (fx) => fx.edit('db/java-db.json', (d) => { d.UpdatedAt = hoursAgo(121); }), 'DB_STALE'],
  ['los checks de configuracion estan desactualizados', (fx) => fx.edit('db/checks.json', (d) => { d.DownloadedAt = hoursAgo(400); }), 'DB_STALE'],
  ['falta la metadata de una base', (fx) => rmSync(join(fx.scan, 'db/java-db.json')), 'DB_MISSING'],
  ['la fecha de una base es invalida', (fx) => fx.edit('db/trivy-db.json', (d) => { d.UpdatedAt = 'ayer'; }), 'DB_INVALID'],
  ['la fecha de una base esta en el futuro', (fx) => fx.edit('db/trivy-db.json', (d) => { d.UpdatedAt = hoursAgo(-48); }), 'DB_INVALID'],
  ['la version de esquema de la base no es la esperada', (fx) => fx.edit('db/trivy-db.json', (d) => { d.Version = 1; }), 'DB_INVALID'],
]) {
  test(`falla la evaluacion si ${name}`, withFixture((fx) => {
    mutate(fx);
    const r = run(fx);
    assert.equal(r.status, 'FAIL_INCOMPLETE');
    assert.ok(codes(r).includes(code), `esperaba ${code}, obtuvo ${codes(r)}`);
  }));
}

for (const [name, mutate, code] of [
  ['el escaneo no detecto paquetes del SO', (fx) => fx.edit('trivy/image-postgres.json', (d) => { d.Results[0].Packages = []; }), 'COVERAGE_OS'],
  ['el SO detectado no es el esperado', (fx) => fx.edit('trivy/image-frontend.json', (d) => { d.Metadata.OS.Family = 'debian'; }), 'COVERAGE_OS'],
  ['falta un paquete canario (pgbackrest)', (fx) => fx.edit('trivy/image-postgres.json', (d) => { d.Results[0].Packages = d.Results[0].Packages.filter((p) => p.Name !== 'pgbackrest'); }), 'COVERAGE_CANARY'],
  ['el JAR no se analizo', (fx) => fx.edit('trivy/image-backend.json', (d) => { d.Results = d.Results.filter((r) => r.Type !== 'jar'); }), 'COVERAGE_JAVA'],
  ['una dependencia del JAR no se analizo', (fx) => fx.edit('trivy/image-backend.json', (d) => { d.Results[1].Packages = d.Results[1].Packages.filter((p) => !p.FilePath.endsWith('/b-2.0.jar')); }), 'COVERAGE_JAVA'],
  ['el JAR extraido lista una dependencia que Trivy no vio', (fx) => fx.edit('identity/app-jar.json', (d) => { d.libs.push('d-4.0.jar'); }), 'COVERAGE_JAVA'],
  ['el JAR extraido no tiene dependencias', (fx) => fx.edit('identity/app-jar.json', (d) => { d.libs = []; }), 'COVERAGE_JAVA'],
  ['el lockfile no se analizo', (fx) => fx.edit('trivy/fs-frontend-all.json', (d) => { d.Results = []; }), 'COVERAGE_LOCKFILE'],
  ['el lockfile tiene entradas que Trivy no analizo', (fx) => fx.edit('trivy/fs-frontend-all.json', (d) => { d.Results[0].Packages = d.Results[0].Packages.slice(0, 110); }), 'COVERAGE_LOCKFILE'],
  ['el alcance de produccion no es subconjunto del completo', (fx) => fx.edit('trivy/fs-frontend-prod.json', (d) => { d.Results[0].Packages.push({ Name: 'ajeno', Version: '9' }); }), 'COVERAGE_LOCKFILE'],
  ['no se analizaron todos los Dockerfile esperados', (fx) => fx.edit('trivy/config-dockerfiles.json', (d) => { d.Results.pop(); }), 'COVERAGE_DOCKERFILES'],
  ['el SO esta fuera de soporte (EOSL)', (fx) => fx.edit('trivy/image-postgres.json', (d) => { d.Metadata.OS.EOSL = true; }), 'OS_EOSL'],
  ['el SBOM tiene menos componentes que paquetes', (fx) => fx.edit('sbom/postgres.cdx.json', (d) => { d.components = d.components.slice(0, 2); }), 'SBOM_INCOMPLETE'],
  ['el SBOM no es CycloneDX', (fx) => fx.edit('sbom/postgres.cdx.json', (d) => { d.bomFormat = 'SPDX'; }), 'SBOM_INVALID'],
]) {
  test(`cobertura: falla si ${name}`, withFixture((fx) => {
    mutate(fx);
    const r = run(fx);
    assert.equal(r.status, 'FAIL_INCOMPLETE');
    assert.equal(r.exitCode, 2);
    assert.ok(codes(r).includes(code), `esperaba ${code}, obtuvo ${codes(r)}`);
  }));
}

test('el fallo de evaluacion prevalece sobre los hallazgos (no se aprueba ni se compensa)', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());
  fx.edit('db/trivy-db.json', (d) => { d.UpdatedAt = hoursAgo(500); });
  const r = run(fx);
  assert.equal(r.status, 'FAIL_INCOMPLETE');
  assert.equal(r.violations.length, 1, 'los hallazgos se siguen reportando');
}));

// ---------------------------------------------------------------------------------------------------------------------------
// Negativas: identidad (lo escaneado debe ser lo aprobado)
// ---------------------------------------------------------------------------------------------------------------------------
for (const [name, mutate, code] of [
  ['el id del manifiesto no corresponde al tar', (fx) => fx.edit('release/release-manifest.json', (d) => { d.images.backend.id = `sha256:${'9'.repeat(64)}`; }), 'IDENTITY_ID'],
  ['el SHA-256 del tar no coincide con SHA256SUMS', (fx) => fx.write('identity/tars.sha256', `${'0'.repeat(64)} *inktoy-frontend.tar\n`), 'IDENTITY_TAR_SHA'],
  ['el ImageID del informe de Trivy no es el del tar', (fx) => fx.edit('trivy/image-backend.json', (d) => { d.Metadata.ImageID = `sha256:${'1'.repeat(64)}`; }), 'IDENTITY_REPORT'],
  ['la etiqueta del manifiesto no esta en el tar', (fx) => fx.edit('trivy/image-postgres.json', (d) => { d.Metadata.RepoTags = ['otra:1']; }), 'IDENTITY_TAG'],
  ['el ImageID del SBOM no es el del informe', (fx) => fx.edit('sbom/frontend.cdx.json', (d) => { d.metadata.component.properties[0].value = `sha256:${'2'.repeat(64)}`; }), 'IDENTITY_SBOM'],
  ['el SHA-256 del JAR de la imagen no es el del manifiesto', (fx) => fx.edit('identity/app-jar.json', (d) => { d.sha256 = '3'.repeat(64); }), 'IDENTITY_JAR'],
  ['la revision OCI de la imagen no es la del manifiesto', (fx) => fx.edit('trivy/image-backend.json', (d) => { d.Metadata.ImageConfig.config.Labels['org.opencontainers.image.revision'] = 'd'.repeat(40); }), 'IDENTITY_LABELS'],
  ['el arbol OCI de la imagen no es el del manifiesto', (fx) => fx.edit('trivy/image-backend.json', (d) => { d.Metadata.ImageConfig.config.Labels['com.inktoy.source-tree'] = 'e'.repeat(40); }), 'IDENTITY_LABELS'],
  ['el release se construyo con el arbol sucio', (fx) => fx.edit('release/release-manifest.json', (d) => { d.dirty = true; }), 'RELEASE_DIRTY'],
  ['el manifiesto no trae revision valida', (fx) => fx.edit('release/release-manifest.json', (d) => { d.revision = 'HEAD'; }), 'RELEASE_MANIFEST_INVALID'],
  ['faltan los indices del tar', (fx) => rmSync(join(fx.scan, 'identity/backend.manifest.json')), 'IDENTITY_MISSING'],
  ['falta el SHA256SUMS del release', (fx) => rmSync(join(fx.scan, 'release/SHA256SUMS')), 'RELEASE_SUMS_MISSING'],
]) {
  test(`identidad: falla si ${name}`, withFixture((fx) => {
    mutate(fx);
    const r = run(fx);
    assert.equal(r.status, 'FAIL_INCOMPLETE');
    assert.ok(codes(r).includes(code), `esperaba ${code}, obtuvo ${codes(r)}`);
  }));
}

test('un release "sucio" solo se admite de forma explicita (corridas locales de QA)', withFixture((fx) => {
  fx.edit('release/release-manifest.json', (d) => { d.dirty = true; });
  assert.ok(codes(run(fx)).includes('RELEASE_DIRTY'));
  assert.deepEqual(codes(run(fx, { allowDirty: true })), []);
}));

// ---------------------------------------------------------------------------------------------------------------------------
// Procedencia del escaner, insumos del release y JRE (H-20): cada mutacion produce su error de evaluacion (FAIL_INCOMPLETE, exit 2)
// ---------------------------------------------------------------------------------------------------------------------------
const sourceEdit = (rel) => (fx) => fx.write(`identity/sources/${rel}`, `${SOURCES[rel]}# otro commit\n`);
const jre = (text) => (fx) => fx.write('identity/jre-release.txt', text);
const PROVENANCE_JRE_SOURCES = [
  ['falta el registro de verificacion del escaner', (fx) => rmSync(join(fx.scan, 'identity/scanner-verification.json')), 'SCANNER_UNVERIFIED'],
  ['la verificacion corresponde a otra imagen de Trivy', (fx) => fx.edit('identity/scanner-verification.json', (d) => { d.image = `ghcr.io/aquasecurity/trivy@sha256:${'0'.repeat(64)}`; }), 'SCANNER_UNVERIFIED'],
  ['la verificacion usa otra identidad firmante', (fx) => fx.edit('identity/scanner-verification.json', (d) => { d.signer = 'https://github.com/otro/repo/.github/workflows/x.yaml@refs/heads/main'; }), 'SCANNER_UNVERIFIED'],
  ['la verificacion no dice "verified"', (fx) => fx.edit('identity/scanner-verification.json', (d) => { d.result = 'skipped'; }), 'SCANNER_UNVERIFIED'],
  ['la verificacion se hizo con otro cosign', (fx) => fx.edit('identity/scanner-verification.json', (d) => { d.cosignImage = 'ghcr.io/sigstore/cosign/cosign@sha256:0'; }), 'SCANNER_UNVERIFIED'],
  ['la firma se verifico hace mas de 24 h respecto del escaneo', (fx) => fx.edit('identity/scanner-verification.json', (d) => { d.verifiedAt = hoursAgo(40); }), 'SCANNER_UNVERIFIED'],
  ['la verificacion es posterior al escaneo', (fx) => fx.edit('identity/scanner-verification.json', (d) => { d.verifiedAt = hoursAgo(0); }), 'SCANNER_UNVERIFIED'],
  ['el manifiesto no registra los insumos (release construido sin hashes)', (fx) => fx.edit('release/release-manifest.json', (d) => { delete d.sources; }), 'RELEASE_MANIFEST_INVALID'],
  ...Object.keys(SOURCES).map((rel) => [`el insumo ${rel} escaneado no es el del release`, sourceEdit(rel), 'SOURCES_MISMATCH']),
  ['falta la copia de un insumo escaneado', (fx) => rmSync(join(fx.scan, 'identity/sources/backend/Dockerfile')), 'SOURCES_MISSING'],
  ['no se pudo extraer el archivo release del JRE', (fx) => rmSync(join(fx.scan, 'identity/jre-release.txt')), 'COVERAGE_JRE'],
  ['el JRE es de Oracle y no de Temurin', jre('IMPLEMENTOR="Oracle Corporation"\nJAVA_VERSION="17.0.21.1"\nIMAGE_TYPE="JRE"\n'), 'COVERAGE_JRE'],
  ['la imagen trae un JDK completo y no un JRE', jre('IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="17.0.21.1"\nIMAGE_TYPE="JDK"\n'), 'COVERAGE_JRE'],
  ['el JRE es anterior al parche del aviso oficial (17.0.20.1)', jre('IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="17.0.20.1"\nIMAGE_TYPE="JRE"\n'), 'JRE_OUTDATED'],
  ['el JRE es de otra linea (21)', jre('IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="21.0.9"\nIMAGE_TYPE="JRE"\n'), 'JRE_OUTDATED'],
  ['la version del JRE no es interpretable', jre('IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="desconocida"\nIMAGE_TYPE="JRE"\n'), 'JRE_OUTDATED'],
  ['la base de ejecucion del backend no es la fijada en la politica', (fx) => fx.edit('release/release-manifest.json', (d) => { d.bases.backend_runtime = `eclipse-temurin:17-jre-jammy@sha256:${'0'.repeat(64)}`; }), 'COVERAGE_JRE'],
  ['el paso extract-jre fallo', (fx) => fx.edit('scan-status.json', (d) => { d.steps.find((s) => s.name === 'extract-jre').rc = 1; }), 'SCAN_STEP_FAILED'],
  ['falta el registro del paso extract-jre', (fx) => fx.edit('scan-status.json', (d) => { d.steps = d.steps.filter((s) => s.name !== 'extract-jre'); }), 'SCAN_STEP_MISSING'],
];
for (const [name, mutate, code] of PROVENANCE_JRE_SOURCES) {
  test(`procedencia/insumos/JRE: falla si ${name}`, withFixture((fx) => {
    mutate(fx);
    const r = run(fx);
    assert.equal(r.status, 'FAIL_INCOMPLETE');
    assert.ok(codes(r).includes(code), `esperaba ${code}, obtuvo ${codes(r)}`);
  }));
}

test('JRE: 17.0.21 y 17.0.21.1 cumplen; la revision de la politica del JRE caduca sola (control trimestral)', withFixture((fx) => {
  assert.deepEqual(codes(run(fx)), []);
  assert.equal(run(fx).coverage.jre.version, '17.0.21.1');
  jre('IMPLEMENTOR="Eclipse Adoptium"\nJAVA_VERSION="17.0.21"\nIMAGE_TYPE="JRE"\n')(fx);
  assert.deepEqual(codes(run(fx)), []);
  assert.ok(codes(run(fx, { now: new Date('2027-04-01T00:00:00Z') })).includes('JRE_POLICY_STALE'), 'la revision del 2026-12-18 no puede valer indefinidamente');
  assert.equal(compareVersions('17.0.21.1', '17.0.21'), 1);
  assert.equal(compareVersions('17.0.21', '17.0.21.0'), 0);
  assert.equal(compareVersions('17.0.20.1', '17.0.21'), -1);
  assert.ok(Number.isNaN(compareVersions('x', '17')));
}));

test('la evidencia declara el limite de cobertura del JRE: control de version, no analisis de CVE', withFixture((fx) => {
  assert.match(run(fx).coverage.jre.basis, /version-level.*no cubre el JRE/);
}));

// ---------------------------------------------------------------------------------------------------------------------------
// Puerta previa al despliegue (check-evidence): REEVALUA, no confia en el veredicto guardado
// ---------------------------------------------------------------------------------------------------------------------------
/** Reproduce lo que hace `evaluate` en la CLI (resultado + resumen + resumen publico) y fija el sello en fx.seal. */
function sealed(fx, over = {}) {
  const r = run(fx, over);
  r.evidenceFiles = evidenceHashes(fx.scan, DERIVED_SKIP);
  const bytes = Buffer.from(`${JSON.stringify(r, null, 2)}\n`);
  writeFileSync(join(fx.scan, 'policy-result.json'), bytes);
  fx.seal = evidenceSeal(bytes);
  writeFileSync(join(fx.scan, 'summary.md'), renderSummary(r));
  mkdirSync(join(fx.scan, 'public'), { recursive: true });
  writeFileSync(join(fx.scan, 'public', 'public-summary.json'), `${JSON.stringify(publicReport(r, fx.seal), null, 2)}\n`);
  return r;
}
const REPO_OK = { head: REV, modified: [] };
const gate = (fx, over = {}) => checkEvidence({ scanDir: fx.scan, releaseDir: fx.release, policy, exceptionsDoc: realExceptions, scannerEnv, now: NOW, seal: fx.seal, current: CURRENT, repo: REPO_OK, ...over });
const has = (g, re) => g.problems.some((p) => re.test(p));
const editResult = (fx, fn) => { const f = join(fx.scan, 'policy-result.json'); const d = JSON.parse(readFileSync(f, 'utf8')); fn(d); writeFileSync(join(fx.scan, 'policy-result.json'), `${JSON.stringify(d, null, 2)}\n`); };
const LATER = (h) => new Date(NOW.getTime() + h * 3600000);

test('check-evidence: PASS vigente, sellado, del mismo release, con el checkout del commit: es valido', withFixture((fx) => {
  assert.equal(sealed(fx).status, 'PASS');
  const g = gate(fx);
  assert.deepEqual(g.problems, []);
  assert.equal(g.seal, fx.seal);
}));

test('check-evidence: sin sello solo se acepta de forma EXPLICITA como "solo integridad" y deja una advertencia', withFixture((fx) => {
  sealed(fx);
  assert.ok(has(gate(fx, { seal: null }), /falta --seal/));
  const g = gate(fx, { seal: null, integrityOnly: true });
  assert.deepEqual(g.problems, []);
  assert.ok(g.warnings.some((w) => /INTEGRITY_ONLY/.test(w)));
}));

test('check-evidence: un sello distinto (evidencia no aprobada) se rechaza', withFixture((fx) => {
  sealed(fx);
  assert.ok(has(gate(fx, { seal: 'a'.repeat(64) }), /sello registrado de forma independiente NO coincide/));
  assert.deepEqual(gate(fx, { seal: `sha256:${fx.seal.toUpperCase()}` }).problems, [], 'acepta el prefijo sha256: y mayusculas');
}));

test('check-evidence: un FAIL editado a PASS en policy-result.json se detecta (reevaluacion, y ademas el sello)', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());
  assert.equal(sealed(fx).status, 'FAIL_POLICY');
  editResult(fx, (d) => { d.status = 'PASS'; d.exitCode = 0; });
  const g = gate(fx, { seal: null, integrityOnly: true });   // sin sello: lo detecta la reevaluacion
  assert.ok(has(g, /reevaluacion .* FAIL_POLICY/), g.problems.join(' | '));
  assert.ok(has(g, /veredicto guardado \(PASS\) no coincide con la reevaluacion \(FAIL_POLICY\)/));
  assert.ok(has(gate(fx), /sello registrado/), 'con el sello independiente tambien');
}));

test('check-evidence: un resultado "limpiado" (sin violaciones ni totales) tampoco pasa', withFixture((fx) => {
  addVuln(fx, 'backend', vuln({ Severity: 'CRITICAL' }));
  sealed(fx);
  editResult(fx, (d) => { d.status = 'PASS'; d.exitCode = 0; d.violations = []; d.totals['backend-image'].CRITICAL = 0; });
  const g = gate(fx, { seal: null, integrityOnly: true });
  assert.ok(has(g, /no coincide con la reevaluacion en 'violations'/));
  assert.ok(has(g, /no coincide con la reevaluacion en 'totals'/));
}));

test('check-evidence: un summary.md o un resumen publico manipulados se detectan', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());
  sealed(fx);
  writeFileSync(join(fx.scan, 'summary.md'), '## Security scan: PASS\n');
  assert.ok(has(gate(fx, { seal: null, integrityOnly: true }), /summary\.md no corresponde/));
  const pf = join(fx.scan, 'public', 'public-summary.json');
  const pub = JSON.parse(readFileSync(pf, 'utf8'));
  pub.status = 'PASS';
  writeFileSync(pf, `${JSON.stringify(pub, null, 2)}\n`);
  assert.ok(has(gate(fx, { seal: null, integrityOnly: true }), /public-summary\.json no corresponde/));
}));

test('check-evidence: una evaluacion INCOMPLETA editada a PASS no pasa (informe ausente o paso del escaner fallido)', withFixture((fx) => {
  rmSync(join(fx.scan, 'trivy/image-backend.json'));
  assert.equal(sealed(fx).status, 'FAIL_INCOMPLETE');
  editResult(fx, (d) => { d.status = 'PASS'; d.exitCode = 0; d.integrityErrors = []; });
  const g = gate(fx, { seal: null, integrityOnly: true });
  assert.ok(has(g, /reevaluacion .* FAIL_INCOMPLETE .*REPORT_MISSING/), g.problems.join(' | '));
}));

test('check-evidence: un paso del escaner con error inyectado despues de evaluar se detecta', withFixture((fx) => {
  sealed(fx);
  fx.edit('scan-status.json', (d) => { d.steps[0].rc = 1; });
  const g = gate(fx);
  assert.ok(has(g, /cambio despues de evaluarse: scan-status\.json/));
  assert.ok(has(g, /FAIL_INCOMPLETE .*SCAN_STEP_FAILED/));
}));

test('check-evidence: evidencia evaluada con una politica MAS laxa se rechaza (se reevalua con la vigente)', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());   // HIGH
  assert.equal(sealed(fx, { policy: { ...policy, failOnSeverities: ['CRITICAL'] } }).status, 'PASS', 'con la politica laxa pasaria');
  const g = gate(fx);
  assert.ok(has(g, /reevaluacion .* FAIL_POLICY/), g.problems.join(' | '));
  assert.ok(has(g, /no coincide con la reevaluacion en 'policy'/));
}));

test('check-evidence: evidencia evaluada con excepciones que ya no estan autorizadas se rechaza', withFixture((fx) => {
  addVuln(fx, 'backend', vuln());
  assert.equal(sealed(fx, { exceptionsDoc: { schemaVersion: 1, exceptions: [exc()] } }).status, 'PASS');
  assert.ok(has(gate(fx), /reevaluacion .* FAIL_POLICY/), 'con las excepciones vigentes (vacias) el hallazgo bloquea');
}));

test('check-evidence: una excepcion que VENCE despues del escaneo y antes de aprobar deja de suprimir', withFixture((fx) => {
  const doc = { schemaVersion: 1, exceptions: [exc({ createdAt: '2026-12-01', expiresAt: '2026-12-18' })] };
  addVuln(fx, 'backend', vuln());
  assert.equal(sealed(fx, { exceptionsDoc: doc }).status, 'PASS');
  assert.deepEqual(gate(fx, { exceptionsDoc: doc }).problems, [], 'el dia del escaneo la excepcion rige');
  const g = gate(fx, { exceptionsDoc: doc, now: LATER(30) });   // 30 h despues: ya es 2026-12-19; la evidencia sigue dentro de las 72 h
  assert.ok(has(g, /reevaluacion .* FAIL_POLICY/), g.problems.join(' | '));
  assert.ok(!has(g, /fuera de vigencia/), 'aislado: la causa es el vencimiento, no la edad de la evidencia');
}));

test('check-evidence: las bases de vulnerabilidades se miden a la hora de APROBAR (evidencia dentro de 72 h, bases vencidas)', withFixture((fx) => {
  sealed(fx);
  assert.deepEqual(gate(fx, { now: LATER(60) }).problems, [], 'trivyDb de 66 h: dentro del maximo de 72 h');
  const g = gate(fx, { now: LATER(70) });   // trivyDb de 76 h al aprobar
  assert.ok(has(g, /DB_STALE/), g.problems.join(' | '));
  assert.ok(!has(g, /fuera de vigencia/));
}));

test('check-evidence: evidencia vencida o con fecha futura se rechaza', withFixture((fx) => {
  sealed(fx);
  assert.ok(has(gate(fx, { now: LATER(80) }), /fuera de vigencia/));
  assert.ok(has(gate(fx, { now: LATER(-48) }), /fuera de vigencia/));
}));

test('check-evidence: rechaza un release distinto del escaneado (un .tar cambiado) y un SHA256SUMS de otro release', withFixture((fx) => {
  sealed(fx);
  writeFileSync(join(fx.release, 'inktoy-backend.tar'), 'contenido-distinto');
  assert.ok(has(gate(fx), /inktoy-backend\.tar/));
  writeFileSync(join(fx.release, 'inktoy-backend.tar'), 'contenido-backend');
  const sums = readFileSync(join(fx.release, 'SHA256SUMS'), 'utf8').replace(/^[0-9a-f]{64}( \*inktoy-postgres\.tar)/m, `${'f'.repeat(64)}$1`);
  writeFileSync(join(fx.release, 'SHA256SUMS'), sums);
  assert.ok(has(gate(fx), /NO es el que se escaneo/));
}));

test('check-evidence: evidencia cruda modificada despues de evaluarse', withFixture((fx) => {
  sealed(fx);
  fx.edit('trivy/image-backend.json', (d) => { d.tocado = true; });
  assert.ok(has(gate(fx), /cambio despues de evaluarse: trivy\/image-backend\.json/));
}));

test('LIMITE documentado: integridad no es autenticidad. Una evidencia FALSA pero coherente pasa "solo integridad" y la rechaza el sello', withFixture((fx) => {
  addVuln(fx, 'backend', vuln({ Severity: 'CRITICAL' }));
  assert.equal(sealed(fx).status, 'FAIL_POLICY');
  const honestSeal = fx.seal;
  // Quien controla la evidencia borra el hallazgo de la evidencia cruda y REHACE resultado, resumenes y hashes internos.
  fx.edit('trivy/image-backend.json', (d) => { d.Results[0].Vulnerabilities = []; });
  assert.equal(sealed(fx).status, 'PASS');
  assert.notEqual(fx.seal, honestSeal);
  assert.deepEqual(gate(fx, { seal: null, integrityOnly: true }).problems, [], 'los hashes internos no prueban autenticidad');
  assert.ok(has(gate(fx, { seal: honestSeal }), /sello registrado/), 'el sello registrado por un canal independiente si');
}));

test('check-evidence: un release construido con el arbol sucio no se aprueba', withFixture((fx) => {
  fx.edit('release/release-manifest.json', (d) => { d.dirty = true; });
  sealed(fx, { allowDirty: true });
  assert.ok(has(gate(fx), /RELEASE_DIRTY/));
}));

for (const rel of Object.keys(SOURCES)) {
  test(`check-evidence: el insumo ${rel} que no corresponde al release (otro commit) se rechaza, aun con la evidencia rehecha`, withFixture((fx) => {
    sealed(fx);
    sourceEdit(rel)(fx);
    assert.ok(has(gate(fx), /cambio despues de evaluarse: identity\/sources/));
    sealed(fx);   // el atacante rehace todo: sigue sin corresponder al hash que el manifiesto del release registro al construir
    assert.ok(has(gate(fx), /reevaluacion .* FAIL_INCOMPLETE .*SOURCES_MISMATCH/));
  }));
}

test('check-evidence: la evidencia debe venir del trivy-scan.sh y del scanner.env vigentes', withFixture((fx) => {
  sealed(fx);
  assert.ok(has(gate(fx, { current: { ...CURRENT, scanScriptSha256: sha('otro-script') } }), /version distinta de trivy-scan\.sh/));
  assert.ok(has(gate(fx, { current: { ...CURRENT, scannerEnvSha256: sha('otro-env') } }), /otra definicion del escaner/));
  rmSync(join(fx.scan, 'identity/inputs.json'));
  assert.ok(has(gate(fx), /inputs\.json ausente/));
}));

test('check-evidence: el checkout debe ser el commit del release y sus archivos de seguridad no estar modificados', withFixture((fx) => {
  sealed(fx);
  assert.ok(has(gate(fx, { repo: { head: 'd'.repeat(40), modified: [] } }), /no es el commit del release/));
  assert.ok(has(gate(fx, { repo: { head: REV, modified: ['deploy/production/security/policy.json'] } }), /archivos de seguridad modificados.*policy\.json/));
  assert.ok(has(gate(fx, { repo: null }), /checkout no verificado/));
  const g = gate(fx, { repo: null, allowNoRepo: true });
  assert.deepEqual(g.problems, []);
  assert.ok(g.warnings.some((w) => /CHECKOUT_NOT_VERIFIED/.test(w)));
}));

test('check-evidence: una evidencia legitima de QA local (--allow-dirty) se rechaza como NO DESPLEGABLE, no como "manipulada"', withFixture((fx) => {
  fx.edit('release/release-manifest.json', (d) => { d.dirty = true; });
  sealed(fx, { allowDirty: true });
  const g = gate(fx);
  assert.ok(has(g, /RELEASE_DIRTY/), g.problems.join(' | '));
  assert.ok(!has(g, /manipulado/), `no debe acusar manipulacion: ${g.problems.join(' | ')}`);
  // declarar allowDirty a mano en un resultado que no se genero asi no abre nada: el veredicto estricto sigue rechazando
  editResult(fx, (d) => { d.options = { allowDirty: false }; });
  assert.ok(has(gate(fx, { seal: null, integrityOnly: true }), /RELEASE_DIRTY/));
}));

test('repoState: nombres exactos de los archivos de seguridad modificados o sin seguimiento (regresion: se perdia la primera letra)', withFixture((fx) => {
  const files = ['frontend/package.json', 'frontend/pnpm-lock.yaml', 'backend/Dockerfile', 'frontend/Dockerfile', 'deploy/production/postgres/Dockerfile', 'deploy/production/scripts/build-release.sh', 'deploy/production/security/policy.json', 'README.md'];
  const repoDir = join(fx.root, 'wc');
  mkdirSync(repoDir, { recursive: true });
  for (const f of files) { mkdirSync(dirname(join(repoDir, f)), { recursive: true }); writeFileSync(join(repoDir, f), `${f}\n`); }
  execFileSync('git', ['-C', repoDir, 'init', '-q']);
  const g = (...a) => execFileSync('git', ['-C', repoDir, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  g('add', '-A'); g('commit', '-q', '-m', 'base');
  const head = g('rev-parse', 'HEAD').trim();
  assert.deepEqual(repoState(repoDir, policy), { head, modified: [] });
  writeFileSync(join(repoDir, 'backend/Dockerfile'), 'cambiado\n');                                  // primera linea de `git status`: la que perdia la letra
  writeFileSync(join(repoDir, 'frontend/pnpm-lock.yaml'), 'cambiado\n');
  writeFileSync(join(repoDir, 'deploy/production/security/nuevo.mjs'), 'sin seguimiento\n');     // untracked
  writeFileSync(join(repoDir, 'README.md'), 'fuera de los archivos de seguridad\n');               // no cuenta
  assert.deepEqual(repoState(repoDir, policy).modified.sort(), ['backend/Dockerfile', 'deploy/production/security/nuevo.mjs', 'frontend/pnpm-lock.yaml']);
}));

test('check-evidence: sin policy-result.json no hay evidencia', withFixture((fx) => {
  assert.deepEqual(gate(fx, { seal: null, integrityOnly: true }).problems, ['policy-result.json ausente o ilegible']);
}));

// ---------------------------------------------------------------------------------------------------------------------------
// Privacidad: el repositorio es publico. El resumen publico es solo agregado y un secreto nunca sale en ninguna salida
// ---------------------------------------------------------------------------------------------------------------------------
test('resumen publico: solo agregados; sin CVE, componentes, versiones, rutas, titulos ni identificadores de configuracion', withFixture((fx) => {
  addVuln(fx, 'backend', vuln({ PkgName: 'org.ejemplo:libfoo-interna', InstalledVersion: '9.9.9-interna', Title: 'titulo-interno-de-vulnerabilidad' }));
  fx.edit('trivy/config-dockerfiles.json', (d) => { d.Results[0].Misconfigurations = [{ ID: 'DS-0002', Severity: 'HIGH', Status: 'FAIL', Title: 'titulo-interno-de-configuracion' }]; });
  const r = sealed(fx);
  assert.equal(r.status, 'FAIL_POLICY');
  const pub = publicReport(r, fx.seal);
  const text = `${JSON.stringify(pub)}\n${renderPublicSummary(pub)}\n${readFileSync(join(fx.scan, 'public', 'public-summary.json'), 'utf8')}`;
  for (const needle of ['CVE-2099', 'libfoo', '9.9.9-interna', 'titulo-interno', 'DS-0002', 'backend/Dockerfile', 'libssl3', 'a-1.0.jar', 'p5@1.0.5', 'tzdata', 'inktoy-backend.tar']) {
    assert.ok(!text.includes(needle), `el resumen publico revela '${needle}'`);
  }
  assert.equal(pub.blocking.active, 2);
  assert.deepEqual(pub.blocking.bySeverity, { HIGH: 2 });
  assert.equal(pub.totals['backend-image'].HIGH, 1);
  assert.equal(pub.coverage.dockerfiles.files, 3, 'cuenta archivos, no los nombra');
  assert.equal(pub.evidenceSeal, fx.seal);
}));

test('un secreto sintetico BLOQUEA el gate y su valor, su ruta y su regla no aparecen en logs, resumenes ni artefactos publicos', withFixture((fx) => {
  fx.edit('trivy/image-frontend.json', (d) => {
    d.Results.push({ Target: 'etc/inktoy/app-secreto.key', Class: 'secret', Secrets: [{ RuleID: 'regla-sintetica-xyz', Severity: 'LOW', Title: 'Token sintetico', StartLine: 3, EndLine: 3, Match: `token=${SECRET_VALUE}`, Code: { Lines: [{ Number: 3, Content: `token=${SECRET_VALUE}`, IsCause: true }] } }] });
  });
  const rawReport = join(fx.scan, 'trivy/image-frontend.json');
  assert.ok(readFileSync(rawReport, 'utf8').includes(SECRET_VALUE), 'control: el informe crudo SI contiene el valor (solo vive en la evidencia local)');
  for (const extra of [[], ['--detail']]) {
    rmSync(join(fx.scan, 'public'), { recursive: true, force: true });
    const r = cli(['evaluate', '--scan', fx.scan, '--now', NOW.toISOString(), ...extra]);
    assert.equal(r.status, 1, `el secreto debe bloquear (exit 1): ${r.stdout}${r.stderr}`);
    assert.ok(!(r.stdout + r.stderr).includes(SECRET_VALUE), `stdout/stderr (${extra.join(' ') || 'publico'}) filtran el secreto`);
    for (const rel of readdirSync(fx.scan, { recursive: true })) {
      const f = join(fx.scan, rel);
      if (rel.replaceAll('\\', '/') === 'trivy/image-frontend.json' || !statSync(f).isFile()) continue;
      assert.ok(!readFileSync(f, 'utf8').includes(SECRET_VALUE), `${rel} contiene el valor del secreto`);
    }
  }
  const publicOut = `${readFileSync(join(fx.scan, 'public', 'public-summary.md'), 'utf8')}${readFileSync(join(fx.scan, 'public', 'public-summary.json'), 'utf8')}`;
  assert.ok(!/app-secreto|regla-sintetica|etc\/inktoy/.test(publicOut), 'el resumen publico no revela la ruta ni la regla del secreto');
  assert.equal(JSON.parse(readFileSync(join(fx.scan, 'public', 'public-summary.json'), 'utf8')).blocking.byKind.secret, 1, 'pero si cuenta que hay un secreto bloqueante');
}));

// ---------------------------------------------------------------------------------------------------------------------------
// JAR y CLI
// ---------------------------------------------------------------------------------------------------------------------------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(entries) { // ZIP "stored" minimo (suficiente para el directorio central)
  const locals = [];
  const central = [];
  let off = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name);
    const d = Buffer.from(data);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt32LE(crc32(d), 14); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(d.length, 22); l.writeUInt16LE(n.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt32LE(crc32(d), 16); cd.writeUInt32LE(d.length, 20); cd.writeUInt32LE(d.length, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(off, 42);
    locals.push(l, n, d); central.push(cd, n);
    off += 30 + n.length + d.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cdBuf, end]);
}

test('jar-info: lista las dependencias BOOT-INF/lib y calcula el SHA-256 del JAR', withFixture((fx) => {
  const p = join(fx.root, 'app.jar');
  const bytes = zip([['META-INF/MANIFEST.MF', 'x'], ['BOOT-INF/classes/A.class', 'y'], ['BOOT-INF/lib/zeta-1.jar', 'z'], ['BOOT-INF/lib/alfa-2.jar', 'w'], ['BOOT-INF/lib/', '']]);
  writeFileSync(p, bytes);
  const info = jarInfo(p);
  assert.deepEqual(info.libs, ['alfa-2.jar', 'zeta-1.jar']);
  assert.equal(info.sha256, sha(bytes));
  assert.equal(info.entries, 5);
  writeFileSync(p, 'no es un zip');
  assert.throws(() => jarInfo(p), /JAR_NOT_A_ZIP/);
}));

function cli(args) { return spawnSync(process.execPath, [join(here, 'evaluate-scan.mjs'), ...args], { encoding: 'utf8' }); }

const realCurrent = () => {
  const n = (f) => sha(readFileSync(join(here, f), 'utf8').replace(/\r\n/g, '\n'));
  return { scanScriptSha256: n('trivy-scan.sh'), scannerEnvSha256: n('scanner.env') };
};

test('CLI: codigos de salida 0 (PASS), 1 (politica) y 2 (evaluacion invalida); stdout es el resumen PUBLICO y --detail el detallado', withFixture((fx) => {
  const base = ['evaluate', '--scan', fx.scan, '--now', NOW.toISOString()];
  let r = cli(base);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Security scan: PASS/);
  assert.doesNotMatch(r.stdout, /### Cobertura/, 'stdout (log publico del CI) no lleva el detalle');
  assert.match(r.stdout, /EVIDENCE_SEAL=sha256:[0-9a-f]{64}/);
  const res = JSON.parse(readFileSync(join(fx.scan, 'policy-result.json'), 'utf8'));
  assert.equal(res.status, 'PASS');
  assert.ok(Object.keys(res.evidenceFiles).includes('trivy/image-backend.json'));
  assert.ok(!Object.keys(res.evidenceFiles).some((k) => k.startsWith('public/')), 'las salidas derivadas no forman parte de la evidencia');
  assert.match(readFileSync(join(fx.scan, 'summary.md'), 'utf8'), /### Cobertura/, 'el detalle queda en el directorio local');
  assert.ok(readFileSync(join(fx.scan, 'public', 'public-summary.md'), 'utf8').includes('Security scan: PASS'));
  assert.match(cli([...base, '--detail']).stdout, /### Cobertura/);
  addVuln(fx, 'backend', vuln({ Severity: 'CRITICAL' }));
  r = cli(base);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /FAIL \(politica\)/);
  rmSync(join(fx.scan, 'trivy/image-backend.json'));
  r = cli(base);
  assert.equal(r.status, 2);
  assert.match(r.stdout, /REPORT_MISSING/);
  assert.equal(cli(['evaluate', '--scan', fx.scan, '--now', 'no-es-fecha']).status, 2);
  assert.equal(cli(['desconocido']).status, 2);
}));

test('CLI check-evidence: exige sello (o "solo integridad" explicito) y el checkout; imprime el sello que se registra', withFixture((fx) => {
  fx.write('identity/inputs.json', realCurrent());
  const ev = cli(['evaluate', '--scan', fx.scan, '--now', NOW.toISOString()]);
  assert.equal(ev.status, 0, ev.stdout + ev.stderr);
  const seal = /EVIDENCE_SEAL=sha256:([0-9a-f]{64})/.exec(ev.stdout)[1];
  const chk = ['check-evidence', '--scan', fx.scan, '--release', fx.release, '--now', NOW.toISOString()];
  assert.equal(cli([...chk, '--no-repo-check']).status, 1, 'sin sello ni --integrity-only');
  let r = cli([...chk, '--seal', seal, '--no-repo-check']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, new RegExp(`EVIDENCE_VALID_FOR_DEPLOY.*sello=sha256:${seal}`));
  assert.match(r.stderr, /CHECKOUT_NOT_VERIFIED/);
  assert.equal(cli([...chk, '--seal', '0'.repeat(64), '--no-repo-check']).status, 1);
  r = cli([...chk, '--integrity-only', '--no-repo-check']);
  assert.equal(r.status, 0);
  assert.match(r.stderr, /INTEGRITY_ONLY/);
  r = cli([...chk, '--seal', seal, '--repo', fx.root]);   // un directorio que no es un checkout del commit del release
  assert.notEqual(r.status, 0, 'el checkout no verificable no aprueba');
}));
