#!/usr/bin/env node
// PREPROD-GATE-1 P1 — Evaluador de politica del security scan. Sin dependencias (solo modulos integrados de Node).
//
// Recibe la evidencia que produce trivy-scan.sh y decide el veredicto. Falla de forma CERRADA: un informe ausente, un paso del escaner
// con rc != 0, una base desactualizada, una cobertura incompleta o una identidad que no cuadra son fallos de la evaluacion
// (FAIL_INCOMPLETE, exit 2) y nunca "sin hallazgos". Los HIGH/CRITICAL sin excepcion valida (con o sin parche) son FAIL_POLICY (exit 1).
//
//   evaluate        --scan DIR [--policy F] [--exceptions F] [--scanner-env F] [--now ISO] [--allow-dirty] [--result F] [--summary F]
//                   [--public-out DIR] [--detail]   (stdout: resumen PUBLICO agregado; --detail imprime el detallado, solo para uso local)
//   check-evidence  --scan DIR --release DIR (--seal SHA256 | --integrity-only) [--repo DIR | --no-repo-check] [--policy F] [--now ISO]
//                   (puerta previa al despliegue: REEVALUA la evidencia cruda con la politica y excepciones vigentes y la hora de aprobacion)
//   jar-info        --jar FILE                                          (JSON {sha256,size,entries,libs[]} del JAR de Spring Boot)
//
// Integridad no es autenticidad: los hashes que viajan DENTRO de la evidencia solo demuestran que sus partes no cambiaron entre si. La
// autenticidad exige un sello (SHA-256 de policy-result.json) registrado por un canal independiente del archivo (--seal).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
const IMAGES = ['backend', 'frontend', 'postgres'];
export const ARTIFACTS = ['backend-image', 'frontend-image', 'postgres-image', 'frontend-lockfile-prod', 'frontend-lockfile-all', 'dockerfiles'];
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNKNOWN'];
const DAY = 24 * 3600 * 1000;
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
/** SHA-256 del contenido con fin de linea normalizado (CRLF -> LF): igual en Windows y Linux y con `core.autocrlf`. */
export const normalizedSha256 = (buf) => sha256(Buffer.from(String(buf instanceof Buffer ? buf.toString('utf8') : buf).replace(/\r\n/g, '\n'), 'utf8'));
const numericVersion = (v) => String(v).split('.').map((x) => (/^\d+$/.test(x) ? Number(x) : NaN));
/** Compara versiones numericas (17.0.21.1 >= 17.0.21). NaN si alguna no es numerica. */
export function compareVersions(a, b) {
  const x = numericVersion(a), y = numericVersion(b);
  if (x.some(Number.isNaN) || y.some(Number.isNaN)) return NaN;
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return Math.sign(d); }
  return 0;
}
export function parseJavaRelease(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) { const m = /^([A-Z_]+)="?([^"]*)"?$/.exec(line); if (m) out[m[1]] = m[2]; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------------------------------------------------------
export function parseEnvFile(text) {
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
  if (!m) return NaN;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(t).toISOString().slice(0, 10) === s ? t : NaN;
}

export function jarInfo(jarPath) {
  const buf = readFileSync(jarPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('JAR_NOT_A_ZIP');
  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdOffset === 0xffffffff) throw new Error('JAR_ZIP64_UNSUPPORTED');
  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('JAR_CORRUPT_CENTRAL_DIRECTORY');
    const n = buf.readUInt16LE(p + 28), x = buf.readUInt16LE(p + 30), c = buf.readUInt16LE(p + 32);
    entries.push(buf.toString('utf8', p + 46, p + 46 + n));
    p += 46 + n + x + c;
  }
  const libs = entries.filter((e) => /^BOOT-INF\/lib\/[^/]+\.jar$/.test(e)).map((e) => e.slice('BOOT-INF/lib/'.length)).sort();
  return { sha256: sha256(buf), size: buf.length, entries: entries.length, libs };
}

class Collector {
  constructor(base) { this.errors = []; this.base = base; }
  add(code, message) { this.errors.push({ code, message }); }
}

function readJson(file, c, code) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    c.add(code, `${relative(c.base, file).split(sep).join('/')}: ${e.code === 'ENOENT' ? 'no existe' : 'JSON invalido o ilegible'}`);
    return null;
  }
}

function listFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p)); else if (e.isFile()) out.push(p);
  }
  return out;
}

function parseSums(path) {
  return new Map(readFileSync(path, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(l);
    if (!m) throw new Error('SUMS_INVALID_LINE');
    return [m[2], m[1]];
  }));
}

// ---------------------------------------------------------------------------------------------------------------------------
// Excepciones: validacion estricta (alcance exacto, sin comodines, con responsable, aprobador, referencia y vencimiento)
// ---------------------------------------------------------------------------------------------------------------------------
const EXC_REQUIRED = ['id', 'artifact', 'component', 'justification', 'owner', 'approvedBy', 'approvalRef', 'createdAt', 'expiresAt'];
const EXC_ALLOWED = new Set([...EXC_REQUIRED, 'version']);

export function validateExceptions(doc, policy, now) {
  const errors = [];
  const valid = [];
  if (!doc || doc.schemaVersion !== 1 || !Array.isArray(doc.exceptions)) {
    return { errors: ['EXCEPTIONS_SCHEMA: se espera {schemaVersion:1, exceptions:[]}'], valid };
  }
  const seen = new Set();
  doc.exceptions.forEach((x, i) => {
    const at = `exceptions[${i}]`;
    if (!x || typeof x !== 'object' || Array.isArray(x)) { errors.push(`${at}: no es un objeto`); return; }
    for (const k of Object.keys(x)) if (!EXC_ALLOWED.has(k)) errors.push(`${at}: campo desconocido '${k}'`);
    for (const k of EXC_REQUIRED) if (typeof x[k] !== 'string' || x[k].trim() === '') errors.push(`${at}: falta '${k}'`);
    if (typeof x.version !== 'undefined' && (typeof x.version !== 'string' || x.version.trim() === '')) errors.push(`${at}: 'version' vacio`);
    if (!ARTIFACTS.includes(x.artifact)) errors.push(`${at}: artifact '${x.artifact}' desconocido`);
    for (const k of ['id', 'component', 'version']) if (typeof x[k] === 'string' && /[*?]/.test(x[k])) errors.push(`${at}: '${k}' no admite comodines`);
    if (typeof x.justification === 'string' && x.justification.trim().length < 30) errors.push(`${at}: justification demasiado corta (>= 30 caracteres)`);
    const c = parseDay(x.createdAt);
    const e = parseDay(x.expiresAt);
    if (Number.isNaN(c)) errors.push(`${at}: createdAt invalida (YYYY-MM-DD)`);
    if (Number.isNaN(e)) errors.push(`${at}: expiresAt invalida (YYYY-MM-DD)`);
    if (!Number.isNaN(c) && !Number.isNaN(e)) {
      if (e < c) errors.push(`${at}: expiresAt anterior a createdAt`);
      if ((e - c) / DAY > policy.exceptions.maxLifetimeDays) errors.push(`${at}: vigencia mayor a ${policy.exceptions.maxLifetimeDays} dias`);
      if (c > now.getTime()) errors.push(`${at}: createdAt en el futuro`);
    }
    const key = [x.id, x.artifact, x.component, x.version ?? ''].join('|');
    if (seen.has(key)) errors.push(`${at}: duplicada (${key})`);
    seen.add(key);
    valid.push({ ...x, _expiresMs: e, _index: i });
  });
  return { errors, valid: errors.length ? [] : valid };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Hallazgos
// ---------------------------------------------------------------------------------------------------------------------------
function collectFindings(report, artifact) {
  const found = [];
  for (const r of report.Results ?? []) {
    for (const v of r.Vulnerabilities ?? []) {
      found.push({ kind: 'vulnerability', artifact, id: v.VulnerabilityID, severity: v.Severity ?? 'UNKNOWN', component: v.PkgName, version: v.InstalledVersion ?? '-', fixedVersion: v.FixedVersion ?? '', status: v.Status ?? '', title: (v.Title ?? '').slice(0, 140), path: v.PkgPath ?? '' });
    }
    for (const s of r.Secrets ?? []) {
      found.push({ kind: 'secret', artifact, id: s.RuleID, severity: s.Severity ?? 'UNKNOWN', component: r.Target, version: '-', fixedVersion: '', status: '', title: (s.Title ?? '').slice(0, 140), path: r.Target });
    }
    for (const m of r.Misconfigurations ?? []) {
      if (m.Status === 'FAIL') found.push({ kind: 'misconfiguration', artifact, id: m.ID, severity: m.Severity ?? 'UNKNOWN', component: r.Target, version: '-', fixedVersion: '', status: 'FAIL', title: (m.Title ?? '').slice(0, 140), path: r.Target });
    }
  }
  return found;
}

const findingKey = (f) => [f.id, f.artifact, f.component, f.version].join('|');

// ---------------------------------------------------------------------------------------------------------------------------
// Evaluacion
// ---------------------------------------------------------------------------------------------------------------------------
export function evaluate({ scanDir, policy, exceptionsDoc, scannerEnv, now = new Date(), allowDirty = false }) {
  const c = new Collector(scanDir);
  const at = (...p) => join(scanDir, ...p);
  const findings = [];
  const coverage = {};
  const identity = {};

  // 1) El escaner: pasos, version y bases.
  const status = readJson(at('scan-status.json'), c, 'SCAN_STATUS_MISSING');
  const required = [...IMAGES.flatMap((n) => [`image-${n}`, `sbom-${n}`]), 'fs-frontend-prod', 'fs-frontend-all', 'config-dockerfiles', 'extract-jar', 'extract-jre'];
  const steps = new Map((status?.steps ?? []).map((s) => [s.name, s.rc]));
  if (status) {
    for (const name of required) {
      if (!steps.has(name)) c.add('SCAN_STEP_MISSING', `no hay registro del paso '${name}'`);
      else if (steps.get(name) !== 0) c.add('SCAN_STEP_FAILED', `el paso '${name}' termino con rc=${steps.get(name)}`);
    }
  }
  const tool = readJson(at('tool.json'), c, 'TOOL_MISSING');
  if (tool && (tool.trivyVersion !== scannerEnv.TRIVY_VERSION || tool.trivyImage !== scannerEnv.TRIVY_IMAGE)) {
    c.add('TOOL_MISMATCH', 'tool.json no coincide con scanner.env (version/digest de Trivy)');
  }
  // Procedencia del escaner: la firma cosign de ESTA imagen (digest) debe haberse verificado poco antes del escaneo y constar en la evidencia.
  const ver = readJson(at('identity', 'scanner-verification.json'), c, 'SCANNER_UNVERIFIED');
  if (ver) {
    const verifiedAt = Date.parse(ver.verifiedAt);
    const scannedAt = Date.parse(tool?.scannedAt);
    if (ver.result !== 'verified' || ver.image !== scannerEnv.TRIVY_IMAGE || ver.signer !== scannerEnv.TRIVY_SIGNER_IDENTITY || ver.cosignImage !== scannerEnv.COSIGN_IMAGE) {
      c.add('SCANNER_UNVERIFIED', 'el registro de verificacion no corresponde a la imagen, la identidad firmante o el cosign de scanner.env');
    } else if (Number.isNaN(verifiedAt) || Number.isNaN(scannedAt) || scannedAt < verifiedAt || (scannedAt - verifiedAt) / 3600000 > policy.scanner.maxVerificationAgeHours) {
      c.add('SCANNER_UNVERIFIED', `la firma del escaner no se verifico en las ${policy.scanner.maxVerificationAgeHours} h previas al escaneo`);
    }
  }
  const dbs = {};
  for (const [name, file, dateField] of [['trivyDb', 'trivy-db.json', 'UpdatedAt'], ['javaDb', 'java-db.json', 'UpdatedAt'], ['checks', 'checks.json', 'DownloadedAt']]) {
    const m = readJson(at('db', file), c, 'DB_MISSING');
    if (!m) continue;
    const t = Date.parse(m[dateField]);
    if (Number.isNaN(t)) { c.add('DB_INVALID', `${name}: ${dateField} ausente o invalida`); continue; }
    const ageH = (now.getTime() - t) / 3600000;
    dbs[name] = { [dateField]: m[dateField], ageHours: Math.round(ageH * 10) / 10 };
    if (ageH < -1) c.add('DB_INVALID', `${name}: fecha en el futuro`);
    else if (ageH > policy.databases.maxAgeHours[name]) c.add('DB_STALE', `${name}: ${Math.round(ageH)} h de antiguedad (maximo ${policy.databases.maxAgeHours[name]} h)`);
    if (name === 'trivyDb' && m.Version !== 2) c.add('DB_INVALID', 'trivyDb: Version != 2');
    if (name === 'javaDb' && m.Version !== 1) c.add('DB_INVALID', 'javaDb: Version != 1');
  }

  // 2) Release e identidad.
  const manifest = readJson(at('release', 'release-manifest.json'), c, 'RELEASE_MANIFEST_MISSING');
  let sums = new Map();
  let recomputed = new Map();
  try { sums = parseSums(at('release', 'SHA256SUMS')); } catch { c.add('RELEASE_SUMS_MISSING', 'release/SHA256SUMS ausente o ilegible'); }
  try { recomputed = parseSums(at('identity', 'tars.sha256')); } catch { c.add('IDENTITY_TARS_MISSING', 'identity/tars.sha256 ausente o ilegible'); }
  if (manifest) {
    if (manifest.dirty !== false && !allowDirty) c.add('RELEASE_DIRTY', 'el release se construyo con el arbol sucio: no es un artefacto desplegable');
    if (!/^[0-9a-f]{40}$/.test(manifest.revision ?? '') || !/^[0-9a-f]{40}$/.test(manifest.tree ?? '')) c.add('RELEASE_MANIFEST_INVALID', 'revision/tree invalidos');
    for (const rel of policy.coverage.sources) if (!/^[0-9a-f]{64}$/.test(manifest.sources?.[rel] ?? '')) c.add('RELEASE_MANIFEST_INVALID', `el manifiesto no registra el hash de ${rel} (release construido sin 'sources')`);
  }
  // Los insumos que vio el escaner (copias exactas en identity/sources) deben ser los del release: lockfile y Dockerfile de OTRO commit no valen.
  const sourceHashes = {};
  for (const rel of policy.coverage.sources) {
    const f = at('identity', 'sources', ...rel.split('/'));
    if (!existsSync(f)) { c.add('SOURCES_MISSING', `identity/sources/${rel} ausente`); continue; }
    sourceHashes[rel] = normalizedSha256(readFileSync(f));
    if (manifest?.sources?.[rel] && sourceHashes[rel] !== manifest.sources[rel]) c.add('SOURCES_MISMATCH', `${rel}: el archivo escaneado no es el que se uso para construir el release`);
  }

  // 3) Imagenes.
  const jar = readJson(at('identity', 'app-jar.json'), c, 'JAR_INFO_MISSING');
  for (const n of IMAGES) {
    const art = `${n}-image`;
    const cfg = policy.coverage.images[n];
    const rep = readJson(at('trivy', `image-${n}.json`), c, 'REPORT_MISSING');
    if (!rep) continue;
    if (rep.SchemaVersion !== 2 || rep.ArtifactType !== 'container_image') c.add('REPORT_INVALID', `${n}: SchemaVersion/ArtifactType inesperados`);
    findings.push(...collectFindings(rep, art));
    const md = rep.Metadata ?? {};
    const results = rep.Results ?? [];
    const os = results.find((r) => r.Class === 'os-pkgs');
    const osPkgs = os?.Packages ?? [];
    const jarRes = results.find((r) => r.Class === 'lang-pkgs' && r.Type === 'jar');
    const pkgCount = results.reduce((a, r) => a + (r.Packages?.length ?? 0), 0);
    coverage[art] = { osFamily: md.OS?.Family ?? null, osName: md.OS?.Name ?? null, osPackages: osPkgs.length, javaPackages: jarRes?.Packages?.length ?? 0, totalPackages: pkgCount };
    if (md.OS?.Family !== cfg.osFamily) c.add('COVERAGE_OS', `${n}: familia de SO '${md.OS?.Family}' (se esperaba ${cfg.osFamily})`);
    if (md.OS?.EOSL === true) c.add('OS_EOSL', `${n}: el SO esta fuera de soporte (EOSL): Trivy ya no rastrea sus vulnerabilidades`);
    if (!osPkgs.length) c.add('COVERAGE_OS', `${n}: el escaneo no detecto paquetes del SO`);
    const names = new Set(osPkgs.map((p) => p.Name));
    for (const req of cfg.requiredPackages) if (!names.has(req)) c.add('COVERAGE_CANARY', `${n}: no se detecto el paquete esperado '${req}'`);
    if (cfg.requireJavaJar) {
      const libs = (jarRes?.Packages ?? []).map((p) => p.FilePath ?? '').filter((f) => /\/BOOT-INF\/lib\/[^/]+\.jar$/.test(f)).map((f) => f.slice(f.lastIndexOf('/') + 1)).sort();
      if (!jarRes) c.add('COVERAGE_JAVA', `${n}: no hay resultados Java (el JAR no se analizo)`);
      else if (jar) {
        const expected = jar.libs ?? [];
        const missing = expected.filter((l) => !libs.includes(l));
        const extra = libs.filter((l) => !expected.includes(l));
        if (missing.length || extra.length || !expected.length) c.add('COVERAGE_JAVA', `${n}: dependencias del JAR vs analizadas: faltan ${missing.length}, sobran ${extra.length}, JAR=${expected.length}`);
        coverage[art].jarLibs = expected.length;
        coverage[art].jarLibsAnalyzed = new Set(libs).size;
      }
    }
    // Identidad: release-manifest <-> tar <-> informe <-> SBOM <-> JAR.
    const idx = readJson(at('identity', `${n}.index.json`), c, 'IDENTITY_MISSING');
    const man = readJson(at('identity', `${n}.manifest.json`), c, 'IDENTITY_MISSING');
    const cfgDigest = /^blobs\/sha256\/([0-9a-f]{64})$/.exec(man?.[0]?.Config ?? '')?.[1];
    const mf = manifest?.images?.[n];
    const idxDigests = (idx?.manifests ?? []).map((m) => m.digest);
    const tarName = `inktoy-${n}.tar`;
    const info = { tar: tarName, tarSha256: recomputed.get(tarName) ?? null, manifestId: mf?.id ?? null, configDigest: cfgDigest ? `sha256:${cfgDigest}` : null, indexDigests: idxDigests };
    if (!mf || !cfgDigest) c.add('IDENTITY_INCOMPLETE', `${n}: falta el id del manifiesto o la configuracion del tar`);
    else {
      if (mf.id !== info.configDigest && !idxDigests.includes(mf.id)) c.add('IDENTITY_ID', `${n}: el id del manifiesto (${mf.id}) no corresponde al tar escaneado`);
      if (md.ImageID !== info.configDigest) c.add('IDENTITY_REPORT', `${n}: el ImageID del informe de Trivy no coincide con la configuracion del tar`);
      if (!(md.RepoTags ?? []).includes(mf.tag)) c.add('IDENTITY_TAG', `${n}: la etiqueta ${mf.tag} no esta en el tar escaneado`);
    }
    if (!recomputed.get(tarName) || recomputed.get(tarName) !== sums.get(tarName)) c.add('IDENTITY_TAR_SHA', `${n}: el SHA-256 del .tar no coincide con SHA256SUMS del release`);
    const labels = md.ImageConfig?.config?.Labels ?? {};
    for (const [label, field] of Object.entries(cfg.labels ?? {})) {
      if (manifest && labels[label] !== manifest[field]) c.add('IDENTITY_LABELS', `${n}: la etiqueta OCI ${label} no coincide con ${field} del manifiesto`);
    }
    // SBOM.
    const sbom = readJson(at('sbom', `${n}.cdx.json`), c, 'SBOM_MISSING');
    if (sbom) {
      const props = new Map((sbom.metadata?.component?.properties ?? []).map((p) => [p.name, p.value]));
      const comps = sbom.components?.length ?? 0;
      const sbomTool = sbom.metadata?.tools?.components?.find((t) => t.name === 'trivy')?.version;
      if (sbom.bomFormat !== 'CycloneDX') c.add('SBOM_INVALID', `${n}: no es CycloneDX`);
      if (sbomTool !== scannerEnv.TRIVY_VERSION) c.add('SBOM_TOOL', `${n}: el SBOM fue generado por Trivy ${sbomTool}, no ${scannerEnv.TRIVY_VERSION}`);
      if (props.get('aquasecurity:trivy:ImageID') !== md.ImageID) c.add('IDENTITY_SBOM', `${n}: el ImageID del SBOM no coincide con el del informe`);
      if (comps < pkgCount) c.add('SBOM_INCOMPLETE', `${n}: el SBOM tiene ${comps} componentes y el informe ${pkgCount} paquetes`);
      info.sbom = { components: comps, sha256: sha256(readFileSync(at('sbom', `${n}.cdx.json`))), serialNumber: sbom.serialNumber ?? null };
    }
    identity[n] = info;
  }
  if (jar && manifest?.images?.backend) {
    if (jar.sha256 !== manifest.images.backend.app_jar_sha256) c.add('IDENTITY_JAR', 'el SHA-256 del JAR extraido de la imagen no coincide con app_jar_sha256 del manifiesto');
    identity.backendJar = { sha256: jar.sha256, size: jar.size, manifestSha256: manifest.images.backend.app_jar_sha256 };
  }

  // 3b) JRE de Temurin (H-20): Trivy no lo analiza. Control complementario a nivel de VERSION frente al aviso oficial vigente.
  const jreCfg = policy.runtime.jre;
  const reviewAge = (now.getTime() - parseDay(jreCfg.reviewedAt)) / DAY;
  if (Number.isNaN(reviewAge) || reviewAge < -1 || reviewAge > jreCfg.maxReviewAgeDays) c.add('JRE_POLICY_STALE', `la revision del control del JRE (${jreCfg.reviewedAt}) supera ${jreCfg.maxReviewAgeDays} dias: revisar el ultimo Oracle CPU / Temurin y actualizar policy.json`);
  let jreText = null;
  try { jreText = readFileSync(at('identity', 'jre-release.txt'), 'utf8'); } catch { c.add('COVERAGE_JRE', 'identity/jre-release.txt ausente: no se pudo leer el archivo release del JRE de la imagen'); }
  if (jreText !== null) {
    const rel = parseJavaRelease(jreText);
    if (rel.IMPLEMENTOR !== jreCfg.implementor || rel.IMAGE_TYPE !== 'JRE') c.add('COVERAGE_JRE', `el JRE no es ${jreCfg.implementor}/JRE (${rel.IMPLEMENTOR ?? '?'}/${rel.IMAGE_TYPE ?? '?'})`);
    const cmp = compareVersions(rel.JAVA_VERSION ?? '', jreCfg.minimumVersion);
    if (Number.isNaN(cmp) || cmp < 0 || String(rel.JAVA_VERSION).split('.')[0] !== String(jreCfg.line)) c.add('JRE_OUTDATED', `JRE ${rel.JAVA_VERSION ?? '?'} < ${jreCfg.minimumVersion} (parche del aviso oficial) o linea distinta de ${jreCfg.line}`);
    if (manifest && manifest.bases?.backend_runtime !== jreCfg.baseImage) c.add('COVERAGE_JRE', 'la base de ejecucion del backend (manifiesto) no es la fijada en policy.json');
    coverage.jre = { version: rel.JAVA_VERSION ?? null, minimumVersion: jreCfg.minimumVersion, basis: 'version-level (Trivy no cubre el JRE)', reviewedAt: jreCfg.reviewedAt };
  }

  // 4) Lockfile del frontend y Dockerfiles.
  const lockPkgs = {};
  for (const scope of ['prod', 'all']) {
    const rep = readJson(at('trivy', `fs-frontend-${scope}.json`), c, 'REPORT_MISSING');
    if (!rep) continue;
    const art = `frontend-lockfile-${scope}`;
    findings.push(...collectFindings(rep, art));
    const res = (rep.Results ?? []).find((r) => r.Type === 'pnpm');
    lockPkgs[scope] = new Set((res?.Packages ?? []).map((p) => `${p.Name}@${p.Version}`));
    coverage[art] = { packages: lockPkgs[scope].size };
    if (!lockPkgs[scope].size) c.add('COVERAGE_LOCKFILE', `${art}: Trivy no analizo pnpm-lock.yaml`);
  }
  if (lockPkgs.all && lockPkgs.all.size < policy.coverage.minLockfilePackages) c.add('COVERAGE_LOCKFILE', `frontend-lockfile-all: ${lockPkgs.all.size} paquetes (< ${policy.coverage.minLockfilePackages})`);
  if (lockPkgs.all && lockPkgs.prod) {
    for (const k of lockPkgs.prod) if (!lockPkgs.all.has(k)) { c.add('COVERAGE_LOCKFILE', 'el alcance prod no es un subconjunto del completo'); break; }
  }
  try {
    const docs = readFileSync(at('identity', 'sources', 'frontend', 'pnpm-lock.yaml'), 'utf8').replace(/\r\n/g, '\n').split(/^---\s*$/m);
    const sec = docs[docs.length - 1].split(/^packages:\n/m)[1]?.split(/^snapshots:/m)[0] ?? '';
    const keys = new Set([...sec.matchAll(/^ {2}(['"]?)(@?[^\s'"][^\n]*?)\1:\s*$/gm)].map((m) => m[2]));
    if (lockPkgs.all) {
      const missing = [...keys].filter((k) => !lockPkgs.all.has(k));
      if (!keys.size || missing.length) c.add('COVERAGE_LOCKFILE', `pnpm-lock.yaml: ${missing.length} de ${keys.size} entradas sin analizar`);
      if (coverage['frontend-lockfile-all']) coverage['frontend-lockfile-all'].lockfileEntries = keys.size;
    }
    identity.lockfile = { sha256: sha256(readFileSync(at('identity', 'sources', 'frontend', 'pnpm-lock.yaml'))) };
  } catch { c.add('COVERAGE_LOCKFILE', 'identity/sources/frontend/pnpm-lock.yaml ausente o ilegible'); }
  identity.sources = sourceHashes;
  const cfgRep = readJson(at('trivy', 'config-dockerfiles.json'), c, 'REPORT_MISSING');
  if (cfgRep) {
    findings.push(...collectFindings(cfgRep, 'dockerfiles'));
    const targets = (cfgRep.Results ?? []).filter((r) => r.Type === 'dockerfile').map((r) => r.Target).sort();
    coverage.dockerfiles = { files: targets };
    const want = [...policy.coverage.dockerfiles].sort();
    if (JSON.stringify(targets) !== JSON.stringify(want)) c.add('COVERAGE_DOCKERFILES', `Dockerfiles analizados [${targets}] != esperados [${want}]`);
  }

  // 5) Politica: severidades, secretos y excepciones.
  const { errors: excErrors, valid: excValid } = validateExceptions(exceptionsDoc, policy, now);
  for (const e of excErrors) c.add('EXCEPTIONS_INVALID', e);
  const failOn = new Set(policy.failOnSeverities);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const totals = {};
  for (const a of ARTIFACTS) totals[a] = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  const merged = new Map();
  for (const f of findings) {
    if (totals[f.artifact]) totals[f.artifact][SEVERITIES.includes(f.severity) ? f.severity : 'UNKNOWN']++;
    const gated = f.kind === 'secret' ? policy.failOnAnySecret : failOn.has(f.severity);
    if (!gated) continue;
    const k = findingKey(f);
    if (merged.has(k)) {
      const m = merged.get(k);
      if (f.path && !m.paths.includes(f.path)) m.paths.push(f.path);
    } else merged.set(k, { ...f, paths: f.path ? [f.path] : [] });
  }
  const violations = [];
  const suppressed = [];
  const used = new Set();
  for (const f of merged.values()) {
    delete f.path;
    const cand = excValid.filter((x) => x.id === f.id && x.artifact === f.artifact && x.component === f.component && (x.version === undefined || x.version === f.version));
    const live = cand.find((x) => x._expiresMs >= today);
    if (live) {
      used.add(live._index);
      suppressed.push({ ...f, exception: { owner: live.owner, approvedBy: live.approvedBy, approvalRef: live.approvalRef, expiresAt: live.expiresAt } });
    } else violations.push(cand.length ? { ...f, reason: `excepcion vencida el ${cand[0].expiresAt}` } : f);
  }
  const rank = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
  violations.sort((a, b) => rank[a.severity] - rank[b.severity] || a.artifact.localeCompare(b.artifact) || a.component.localeCompare(b.component) || a.id.localeCompare(b.id));
  const expiredUnused = excValid.filter((x) => x._expiresMs < today && !used.has(x._index)).map((x) => ({ id: x.id, artifact: x.artifact, expiresAt: x.expiresAt }));
  const unused = excValid.filter((x) => x._expiresMs >= today && !used.has(x._index)).map((x) => ({ id: x.id, artifact: x.artifact, component: x.component }));

  const integrityErrors = c.errors;
  const state = integrityErrors.length ? 'FAIL_INCOMPLETE' : violations.length ? 'FAIL_POLICY' : 'PASS';
  return {
    schemaVersion: 1, options: { allowDirty: Boolean(allowDirty) }, status: state, exitCode: { PASS: 0, FAIL_POLICY: 1, FAIL_INCOMPLETE: 2 }[state], generatedAt: now.toISOString(),
    scanner: { version: scannerEnv.TRIVY_VERSION, image: scannerEnv.TRIVY_IMAGE, signer: scannerEnv.TRIVY_SIGNER_IDENTITY },
    release: manifest ? { revision: manifest.revision, tree: manifest.tree, dirty: manifest.dirty, tars: Object.fromEntries(recomputed) } : null,
    policy: { failOnSeverities: policy.failOnSeverities, failOnAnySecret: policy.failOnAnySecret },
    databases: dbs, coverage, identity, totals,
    violations, suppressed, exceptions: { configured: excValid.length, expiredUnused, unused },
    steps: (status?.steps ?? []).map((x) => ({ name: x.name, rc: x.rc })),
    integrityErrors,
  };
}

export function evidenceHashes(scanDir, skip = []) {
  const files = {};
  for (const f of listFiles(scanDir).sort()) {
    const rel = relative(scanDir, f).split(sep).join('/');
    if (!skip.some((x) => (x.endsWith('/') ? rel.startsWith(x) : rel === x))) files[rel] = sha256(readFileSync(f));
  }
  return files;
}

export function renderSummary(r) {
  const L = [];
  const label = { PASS: 'PASS', FAIL_POLICY: 'FAIL (politica)', FAIL_INCOMPLETE: 'FAIL (evaluacion incompleta o invalida)' }[r.status];
  L.push(`## Security scan: ${label}`, '');
  L.push(`Trivy ${r.scanner.version} (digest fijado). Politica: falla ante ${r.policy.failOnSeverities.join('/')}${r.policy.failOnAnySecret ? ' y cualquier secreto' : ''}, sin excluir hallazgos sin parche.`);
  if (r.release) L.push(`Release: revision \`${r.release.revision.slice(0, 12)}\`, arbol \`${r.release.tree.slice(0, 12)}\`, arbol limpio: ${r.release.dirty === false}.`);
  L.push('', '| Artefacto | CRITICAL | HIGH | MEDIUM | LOW | UNKNOWN |', '|---|---:|---:|---:|---:|---:|');
  for (const [a, t] of Object.entries(r.totals)) L.push(`| ${a} | ${t.CRITICAL} | ${t.HIGH} | ${t.MEDIUM} | ${t.LOW} | ${t.UNKNOWN} |`);
  L.push('', `Hallazgos bloqueantes activos: **${r.violations.length}** (id + componente + version distintos); suprimidos por excepcion autorizada: ${r.suppressed.length}.`);
  if (r.integrityErrors.length) {
    L.push('', '### Errores de evaluacion (cobertura, bases, identidad o escaner)', ...r.integrityErrors.slice(0, 30).map((e) => `- \`${e.code}\`: ${e.message}`));
  }
  if (r.violations.length) {
    const byPkg = new Map();
    for (const v of r.violations) {
      const k = `${v.artifact} / ${v.component} ${v.version}`;
      const e = byPkg.get(k) ?? { c: 0, h: 0, fix: new Set() };
      if (v.severity === 'CRITICAL') e.c++; else e.h++;
      if (v.fixedVersion) e.fix.add(v.fixedVersion.split(',')[0].trim());
      byPkg.set(k, e);
    }
    L.push('', '### Principales componentes con hallazgos bloqueantes', '| Artefacto / componente | CRIT | HIGH | Primera version corregida |', '|---|---:|---:|---|');
    for (const [k, e] of [...byPkg].sort((a, b) => b[1].c * 1000 + b[1].h - (a[1].c * 1000 + a[1].h)).slice(0, 15)) {
      L.push(`| ${k} | ${e.c} | ${e.h} | ${[...e.fix].slice(0, 2).join(', ') || 'sin parche'} |`);
    }
  }
  L.push('', '### Cobertura', ...Object.entries(r.coverage).map(([k, v]) => `- ${k}: ${JSON.stringify(v)}`));
  L.push('', `Bases: ${Object.entries(r.databases).map(([k, v]) => `${k} ${v.ageHours} h`).join(', ')}.`);
  return `${L.join('\n')}\n`;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Resumen PUBLICO (el que va al job summary y al artefacto del CI, que en un repositorio publico es de lectura publica).
// SOLO agregados: sin CVE, componentes, versiones, rutas, titulos, mensajes de error ni coincidencias de secretos.
// ---------------------------------------------------------------------------------------------------------------------------
const numbersOnly = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number'));
export function publicReport(r, evidenceSeal = null) {
  const bySeverity = {}; const byKind = {};
  for (const v of r.violations) { bySeverity[v.severity] = (bySeverity[v.severity] ?? 0) + 1; byKind[v.kind] = (byKind[v.kind] ?? 0) + 1; }
  const errs = {};
  for (const e of r.integrityErrors) errs[e.code] = (errs[e.code] ?? 0) + 1;
  return {
    schemaVersion: 1, kind: 'public-security-scan-summary', status: r.status, exitCode: r.exitCode, generatedAt: r.generatedAt,
    scanner: { version: r.scanner.version, image: r.scanner.image },
    release: r.release ? { revision: r.release.revision, tree: r.release.tree, dirty: r.release.dirty } : null,
    policy: r.policy,
    databases: Object.fromEntries(Object.entries(r.databases).map(([k, v]) => [k, v.ageHours])),
    totals: r.totals,
    blocking: { active: r.violations.length, suppressedByException: r.suppressed.length, bySeverity, byKind },
    coverage: Object.fromEntries(Object.entries(r.coverage).map(([k, v]) => [k, { ...numbersOnly(v), ...(Array.isArray(v.files) ? { files: v.files.length } : {}), ...(k === 'jre' ? { version: v.version, minimumVersion: v.minimumVersion } : {}) }])),
    steps: r.steps,
    integrityErrors: Object.entries(errs).map(([code, count]) => ({ code, count })),
    evidenceSeal,
  };
}

export function renderPublicSummary(p) {
  const label = { PASS: 'PASS', FAIL_POLICY: 'FAIL (politica)', FAIL_INCOMPLETE: 'FAIL (evaluacion incompleta o invalida)' }[p.status];
  const L = [`## Security scan: ${label}`, ''];
  L.push(`Trivy ${p.scanner.version} (digest fijado). Politica: falla ante ${p.policy.failOnSeverities.join('/')}${p.policy.failOnAnySecret ? ' y cualquier secreto' : ''}, con o sin parche disponible.`);
  if (p.release) L.push(`Release: revision \`${p.release.revision.slice(0, 12)}\`, arbol limpio: ${p.release.dirty === false}.`);
  L.push('', '| Artefacto | CRITICAL | HIGH | MEDIUM | LOW | UNKNOWN |', '|---|---:|---:|---:|---:|---:|');
  for (const [a, t] of Object.entries(p.totals)) L.push(`| ${a} | ${t.CRITICAL} | ${t.HIGH} | ${t.MEDIUM} | ${t.LOW} | ${t.UNKNOWN} |`);
  L.push('', `Hallazgos bloqueantes activos: **${p.blocking.active}** (suprimidos por excepcion autorizada: ${p.blocking.suppressedByException}).`);
  if (p.integrityErrors.length) L.push('', '### Errores de evaluacion', ...p.integrityErrors.map((e) => `- \`${e.code}\` x${e.count}`));
  const failed = p.steps.filter((s) => s.rc !== 0);
  if (failed.length) L.push('', `Pasos del escaner con error: ${failed.map((s) => `\`${s.name}\` (rc=${s.rc})`).join(', ')}.`);
  L.push('', 'El detalle por componente no se publica (repositorio publico): se obtiene ejecutando el escaneo en local (docs/deployment/SECURITY_SCAN.md).');
  L.push('', `Bases: ${Object.entries(p.databases).map(([k, v]) => `${k} ${v} h`).join(', ')}.`);
  return `${L.join('\n')}\n`;
}

/** Sello: SHA-256 de policy-result.json. Se registra por un canal independiente (ticket de aprobacion) y se exige en check-evidence. */
export const evidenceSeal = (resultBytes) => sha256(resultBytes);

// ---------------------------------------------------------------------------------------------------------------------------
// Puerta previa al despliegue
// ---------------------------------------------------------------------------------------------------------------------------
export const DERIVED_SKIP = ['policy-result.json', 'summary.md', 'public/'];   // salidas derivadas de la evidencia (se regeneran), no parte de ella
const STORED_DERIVED = ['scanner', 'release', 'policy', 'coverage', 'identity', 'totals', 'violations', 'suppressed', 'steps', 'integrityErrors'];

/**
 * Decide si una evidencia sirve para APROBAR el despliegue de `releaseDir`. No confia en el veredicto guardado: reevalua la evidencia cruda
 * con la politica, las excepciones y el escaner VIGENTES y la hora de aprobacion (bases y excepciones caducan solas), y exige que:
 *  - el sello independiente coincida (autenticidad) o se acepte de forma explicita `integrityOnly` (solo integridad);
 *  - la reevaluacion sea PASS y coincida con lo guardado (un FAIL editado a PASS, o un resumen manipulado, no pasan);
 *  - el release a desplegar sea EXACTAMENTE el escaneado (tars, manifiesto) y sus insumos (lockfile, Dockerfile) los del release;
 *  - el script y la definicion del escaner sean los vigentes (`current`) y el checkout sea el commit del release (`repo`).
 * Devuelve { problems, warnings, evaluation, seal }.
 */
export function checkEvidence({ scanDir, releaseDir, policy, exceptionsDoc, scannerEnv, now = new Date(), verifyTars = true, seal = null, integrityOnly = false, current = null, repo = null, allowNoRepo = false }) {
  const problems = []; const warnings = [];
  let bytes; let stored;
  try { bytes = readFileSync(join(scanDir, 'policy-result.json')); stored = JSON.parse(bytes.toString('utf8')); } catch { return { problems: ['policy-result.json ausente o ilegible'], warnings, evaluation: null, seal: null }; }
  const actualSeal = evidenceSeal(bytes);
  if (seal) { if (String(seal).toLowerCase().replace(/^sha256:/, '') !== actualSeal) problems.push('el sello registrado de forma independiente NO coincide con policy-result.json (evidencia modificada o distinta de la aprobada)'); }
  else if (integrityOnly) warnings.push('INTEGRITY_ONLY: se comprobo la integridad interna de la evidencia, NO su autenticidad (sin sello independiente un tercero pudo rehacerla completa)');
  else problems.push('falta --seal (sello obtenido por un canal independiente de la evidencia) o --integrity-only (aceptar solo integridad)');

  // 1) La evidencia cruda no cambio despues de evaluarse (integridad interna; NO es autenticidad: el hash vive en el mismo archivo).
  const storedFiles = stored.evidenceFiles ?? {};
  const actual = evidenceHashes(scanDir, DERIVED_SKIP);
  for (const k of new Set([...Object.keys(storedFiles), ...Object.keys(actual)])) if (storedFiles[k] !== actual[k]) problems.push(`la evidencia cambio despues de evaluarse: ${k}`);

  // 2) Reevaluacion con la politica vigente y la hora de APROBACION (bases y excepciones se miden hoy, no el dia del escaneo).
  const ev = evaluate({ scanDir, policy, exceptionsDoc, scannerEnv, now, allowDirty: false });   // veredicto de DESPLIEGUE: siempre estricto
  // Consistencia del resultado guardado: se reevalua con la MISMA opcion con la que se genero (una evidencia de QA local hecha con --allow-dirty
  // no es "manipulada", es no desplegable: ya lo dice ev con RELEASE_DIRTY). Declarar allowDirty falso o verdadero a mano no cambia el veredicto
  // estricto, y cualquier cambio del archivo rompe el sello.
  const evStored = stored.options?.allowDirty === true ? evaluate({ scanDir, policy, exceptionsDoc, scannerEnv, now, allowDirty: true }) : ev;
  if (ev.status !== 'PASS') problems.push(`la reevaluacion con la politica, las excepciones y la hora de aprobacion da ${ev.status} (${ev.violations.length} bloqueantes, ${ev.integrityErrors.length} errores de evaluacion${ev.integrityErrors.length ? `: ${[...new Set(ev.integrityErrors.map((e) => e.code))].join(', ')}` : ''})`);
  if (stored.status !== evStored.status) problems.push(`el veredicto guardado (${stored.status}) no coincide con la reevaluacion (${evStored.status})`);
  for (const k of STORED_DERIVED) if (JSON.stringify(stored[k]) !== JSON.stringify(evStored[k])) problems.push(`policy-result.json no coincide con la reevaluacion en '${k}' (resultado manipulado)`);
  const age = (now.getTime() - Date.parse(stored.generatedAt)) / 3600000;
  if (!(age >= -1 && age <= policy.evidence.maxAgeHoursForDeploy)) problems.push(`evidencia fuera de vigencia (${Math.round(age)} h; maximo ${policy.evidence.maxAgeHoursForDeploy} h)`);
  const summaryFile = join(scanDir, 'summary.md');
  if (existsSync(summaryFile) && readFileSync(summaryFile, 'utf8') !== renderSummary(stored)) problems.push('summary.md no corresponde a policy-result.json (resumen manipulado)');
  const pubFile = join(scanDir, 'public', 'public-summary.json');
  if (existsSync(pubFile) && JSON.stringify(JSON.parse(readFileSync(pubFile, 'utf8'))) !== JSON.stringify(publicReport(stored, actualSeal))) problems.push('public/public-summary.json no corresponde a policy-result.json (resumen manipulado)');

  // 3) El release a desplegar es el que se escaneo.
  const sumsFile = join(releaseDir, 'SHA256SUMS');
  if (!existsSync(sumsFile)) { problems.push('el release a desplegar no tiene SHA256SUMS'); return { problems, warnings, evaluation: ev, seal: actualSeal }; }
  let sums;
  try { sums = parseSums(sumsFile); } catch { problems.push('SHA256SUMS del release a desplegar es ilegible'); return { problems, warnings, evaluation: ev, seal: actualSeal }; }
  for (const n of IMAGES) {
    const f = `inktoy-${n}.tar`;
    if (stored.release?.tars?.[f] !== sums.get(f)) problems.push(`${f}: el release a desplegar NO es el que se escaneo`);
    if (verifyTars) {
      const p = join(releaseDir, f);
      if (!existsSync(p) || sha256(readFileSync(p)) !== sums.get(f)) problems.push(`${f}: el archivo no coincide con SHA256SUMS`);
    }
  }
  const mf = join(releaseDir, 'release-manifest.json');
  if (!existsSync(mf) || sha256(readFileSync(mf)) !== sums.get('release-manifest.json')) problems.push('release-manifest.json no coincide con SHA256SUMS');
  const scannedMf = join(scanDir, 'release', 'release-manifest.json');
  if (existsSync(scannedMf) && existsSync(mf) && sha256(readFileSync(scannedMf)) !== sha256(readFileSync(mf))) problems.push('el manifiesto escaneado difiere del del release a desplegar');

  // 4) El escaneo uso el script y la definicion de escaner vigentes (si no, otra herramienta pudo producir la evidencia).
  let inputs = null;
  try { inputs = JSON.parse(readFileSync(join(scanDir, 'identity', 'inputs.json'), 'utf8')); } catch { problems.push('identity/inputs.json ausente o ilegible'); }
  if (inputs && current) {
    if (inputs.scanScriptSha256 !== current.scanScriptSha256) problems.push('la evidencia se produjo con una version distinta de trivy-scan.sh');
    if (inputs.scannerEnvSha256 !== current.scannerEnvSha256) problems.push('la evidencia se produjo con otra definicion del escaner (scanner.env)');
  } else if (inputs) warnings.push('SCANNER_DEFINITION_NOT_COMPARED: no se compararon trivy-scan.sh ni scanner.env vigentes');

  // 5) El checkout desde el que se aprueba es el commit del release y sus archivos de seguridad no estan modificados.
  if (repo) {
    if (repo.head !== ev.release?.revision) problems.push(`el checkout (${String(repo.head).slice(0, 12)}) no es el commit del release (${String(ev.release?.revision).slice(0, 12)})`);
    if (repo.modified?.length) problems.push(`archivos de seguridad modificados respecto al commit: ${repo.modified.join(', ')}`);
  } else if (!allowNoRepo) problems.push('checkout no verificado: use --repo (o --no-repo-check, que lo deja como advertencia)');
  else warnings.push('CHECKOUT_NOT_VERIFIED: no se comprobo que la politica y el script vigentes sean los del commit del release');
  return { problems, warnings, evaluation: ev, seal: actualSeal };
}

/** Estado Git del checkout para la puerta: HEAD y archivos de seguridad/insumos modificados (rastreados). */
export function repoState(repoDir, policy) {
  const git = (...a) => execFileSync('git', ['-C', repoDir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });   // sin trim(): " M ruta" empieza por un espacio significativo
  const paths = ['deploy/production/security', 'deploy/production/scripts/build-release.sh', ...policy.coverage.sources];
  const modified = git('status', '--porcelain', '--untracked-files=normal', '--', ...paths).split('\n').filter(Boolean).map((l) => l.slice(3));
  return { head: git('rev-parse', 'HEAD').trim(), modified };
}

// ---------------------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------------------
function main(argv) {
  const cmd = argv[0];
  const { values: o } = parseArgs({
    args: argv.slice(1),
    options: {
      scan: { type: 'string' }, release: { type: 'string' }, jar: { type: 'string' }, policy: { type: 'string', default: join(here, 'policy.json') },
      exceptions: { type: 'string', default: join(here, 'exceptions.json') }, 'scanner-env': { type: 'string', default: join(here, 'scanner.env') },
      now: { type: 'string' }, 'allow-dirty': { type: 'boolean', default: false }, result: { type: 'string' }, summary: { type: 'string' },
      'public-out': { type: 'string' }, detail: { type: 'boolean', default: false }, seal: { type: 'string' }, 'integrity-only': { type: 'boolean', default: false },
      repo: { type: 'string' }, 'no-repo-check': { type: 'boolean', default: false },
    },
  });
  const now = o.now ? new Date(o.now) : new Date();
  if (Number.isNaN(now.getTime())) { console.error('EVALUATE_ERROR: --now invalido'); return 2; }
  try {
    if (cmd === 'jar-info') { process.stdout.write(`${JSON.stringify(jarInfo(o.jar))}\n`); return 0; }
    const policy = JSON.parse(readFileSync(o.policy, 'utf8'));
    if (cmd === 'check-evidence') {
      const nsha = (f) => normalizedSha256(readFileSync(f));
      const repoDir = resolve(o.repo ?? join(here, '..', '..', '..'));
      const { problems, warnings, seal } = checkEvidence({
        scanDir: resolve(o.scan), releaseDir: resolve(o.release), policy, exceptionsDoc: JSON.parse(readFileSync(o.exceptions, 'utf8')),
        scannerEnv: parseEnvFile(readFileSync(o['scanner-env'], 'utf8')), now, seal: o.seal ?? null, integrityOnly: o['integrity-only'],
        current: { scanScriptSha256: nsha(join(here, 'trivy-scan.sh')), scannerEnvSha256: nsha(o['scanner-env']) },
        repo: o['no-repo-check'] ? null : repoState(repoDir, policy), allowNoRepo: o['no-repo-check'],
      });
      for (const w of warnings) console.error(`WARNING ${w}`);
      if (problems.length) { console.error(`EVIDENCE_NOT_VALID_FOR_DEPLOY:\n- ${problems.join('\n- ')}`); return 1; }
      console.log(`EVIDENCE_VALID_FOR_DEPLOY: reevaluada PASS con la politica vigente, mismo release (tars, manifiesto e insumos); sello=sha256:${seal}${warnings.length ? ` (con ${warnings.length} advertencia(s))` : ''}`);
      return 0;
    }
    if (cmd !== 'evaluate') { console.error('uso: evaluate-scan.mjs evaluate|check-evidence|jar-info ...'); return 2; }
    const scanDir = resolve(o.scan);
    const r = evaluate({
      scanDir, policy, exceptionsDoc: JSON.parse(readFileSync(o.exceptions, 'utf8')),
      scannerEnv: parseEnvFile(readFileSync(o['scanner-env'], 'utf8')), now, allowDirty: o['allow-dirty'],
    });
    r.evidenceFiles = evidenceHashes(scanDir, DERIVED_SKIP);
    const resultPath = o.result ?? join(scanDir, 'policy-result.json');
    const resultBytes = Buffer.from(`${JSON.stringify(r, null, 2)}\n`);
    writeFileSync(resultPath, resultBytes);
    const seal = evidenceSeal(resultBytes);
    const detailed = renderSummary(r);
    writeFileSync(o.summary ?? join(scanDir, 'summary.md'), detailed);
    const pub = publicReport(r, seal);
    const pubDir = resolve(o['public-out'] ?? join(scanDir, 'public'));
    mkdirSync(pubDir, { recursive: true });
    writeFileSync(join(pubDir, 'public-summary.json'), `${JSON.stringify(pub, null, 2)}\n`);
    const pubMd = renderPublicSummary(pub);
    writeFileSync(join(pubDir, 'public-summary.md'), pubMd);
    // stdout alimenta el job summary y el log del CI (publicos): solo el resumen agregado. El detalle es solo para uso local (--detail).
    process.stdout.write(o.detail ? `${detailed}\nEVIDENCE_SEAL=sha256:${seal}\n` : `${pubMd}\nEVIDENCE_SEAL=sha256:${seal}\n`);
    return r.exitCode;
  } catch (e) { console.error(`EVALUATE_ERROR: ${e.message}`); return 2; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
