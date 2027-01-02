// PREPROD-GATE-1 P1 — Pruebas estaticas del workflow security-scan.yml, de trivy-scan.sh y de scanner.env.
//
// No ejecutan nada ni usan red: leen los archivos y comprueban los invariantes de seguridad que no deben regresar (permisos minimos,
// sin pull_request_target, acciones por SHA, entradas no confiables solo via `env`, escaner fijado por digest, escaneo sin red).
// Cada prueba tiene su contraparte negativa sobre un texto degradado, para que la comprobacion no pueda volverse vacua.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8').replace(/\r\n/g, '\n');
const workflow = read('.github', 'workflows', 'security-scan.yml');
const ci = read('.github', 'workflows', 'ci.yml');
const script = read('deploy', 'production', 'security', 'trivy-scan.sh');
const envText = read('deploy', 'production', 'security', 'scanner.env');
const env = Object.fromEntries(envText.split('\n').map((l) => /^([A-Z_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));

// ---------------------------------------------------------------------------------------------------------------------------
// Comprobaciones (funciones puras, reutilizadas contra textos degradados)
// ---------------------------------------------------------------------------------------------------------------------------
const FORBIDDEN = [/pull_request_target/, /secrets\./, /continue-on-error/, /trivy-action/, /setup-trivy/, /docker\.sock/, /--privileged/, /:\s*write\b/, /workflow_run/];
const forbiddenHits = (text) => FORBIDDEN.filter((re) => re.test(text.replace(/^\s*#.*$/gm, ''))).map(String);

const usesLines = (text) => [...text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)].map((m) => ({ ref: m[1], rest: m[2] }));
const unpinned = (text) => usesLines(text).filter((u) => !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(u.ref) || !/^\s*#\s*v\d/.test(u.rest)).map((u) => u.ref);

function runBlocks(text) { // cuerpo de cada `run:` (una linea o bloque `|`/`>`/`>-`)
  const lines = text.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (/^[|>][+-]?$/.test(m[2])) {
      const body = [];
      const indent = m[1].length;
      for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || lines[j].search(/\S/) > indent); j++) body.push(lines[j]);
      blocks.push(body.join('\n'));
    } else blocks.push(m[2]);
  }
  return blocks;
}
const injectionHits = (text) => runBlocks(text).filter((b) => b.includes('${{'));

function jobs(text) {
  const body = text.split(/^jobs:\n/m)[1] ?? '';
  const out = {};
  let name = null;
  for (const line of body.split('\n')) {
    const m = /^ {2}([a-z][\w-]*):\s*$/.exec(line);
    if (m) { name = m[1]; out[name] = ''; } else if (name) out[name] += `${line}\n`;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Workflow
// ---------------------------------------------------------------------------------------------------------------------------
test('el workflow no usa construcciones prohibidas (pull_request_target, secretos, continue-on-error, trivy-action, escritura)', () => {
  assert.deepEqual(forbiddenHits(workflow), []);
  for (const bad of ['on: pull_request_target', 'x: ${{ secrets.TOKEN }}', 'continue-on-error: true', 'uses: aquasecurity/trivy-action@v0', 'contents: write', '-v /var/run/docker.sock:/s']) {
    assert.ok(forbiddenHits(`${workflow}\n${bad}\n`).length > 0, `la comprobacion no detecto: ${bad}`);
  }
});

test('permisos: GITHUB_TOKEN de solo lectura a nivel de workflow y sin permisos adicionales por job', () => {
  assert.equal((workflow.match(/^permissions:\n {2}contents: read\n/gm) ?? []).length, 1);
  assert.equal((workflow.match(/^[ \t]+permissions:/gm) ?? []).length, 0, 'ningun job eleva permisos');
  assert.ok(!/id-token|security-events|packages:|actions: write/.test(workflow));
});

test('toda accion de terceros esta fijada por SHA completo con su version, y solo se usan las dos verificadas', () => {
  assert.deepEqual(unpinned(workflow), []);
  const used = new Set(usesLines(workflow).map((u) => u.ref.split('@')[0]));
  assert.deepEqual([...used].sort(), ['actions/checkout', 'actions/upload-artifact']);
  assert.ok(unpinned('uses: actions/checkout@v4\n').length === 1);
  assert.ok(unpinned('uses: actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803\n').length === 1, 'un SHA sin comentario de version no basta');
});

test('cada checkout descarta las credenciales y no hay checkout fuera de las acciones fijadas', () => {
  const checkouts = (workflow.match(/uses: actions\/checkout@/g) ?? []).length;
  assert.ok(checkouts >= 2);
  assert.equal((workflow.match(/persist-credentials: false/g) ?? []).length, checkouts);
});

test('las entradas del evento solo llegan a los scripts por variables de entorno (sin ${{ }} dentro de run)', () => {
  assert.ok(runBlocks(workflow).length >= 8);
  assert.deepEqual(injectionHits(workflow), []);
  assert.equal(injectionHits('      - run: echo "${{ github.event.pull_request.title }}"\n').length, 1);
  assert.equal(injectionHits('        run: |\n          echo ${{ github.head_ref }}\n').length, 1);
});

test('todo job tiene limite de tiempo, el workflow tiene concurrencia y los artefactos tienen retencion acotada', () => {
  const all = jobs(workflow);
  assert.deepEqual(Object.keys(all).sort(), ['changes', 'scan']);
  for (const [name, body] of Object.entries(all)) assert.match(body, /^\s{4}timeout-minutes: \d+$/m, `job ${name} sin timeout-minutes`);
  assert.match(workflow, /^concurrency:\n {2}group: .+\n {2}cancel-in-progress: .+$/m);
  const uploads = workflow.split('uses: actions/upload-artifact@').slice(1);
  assert.equal(uploads.length, 1, 'un unico artefacto: el resumen publico');
  for (const u of uploads) {
    const days = Number(/retention-days: (\d+)/.exec(u)?.[1]);
    assert.ok(days >= 1 && days <= 14, `retention-days fuera de rango: ${days}`);
    assert.match(u, /if-no-files-found: warn/);
  }
});

test('disparadores: PR a master, push a master, manual y programado semanal; el escaneo no se omite por paths', () => {
  assert.match(workflow, /^on:\n {2}pull_request:\n {4}branches: \["master"\]\n {2}push:\n {4}branches: \["master"\]\n {2}workflow_dispatch:/m);
  assert.match(workflow, /^ {2}schedule:\n.*\n {4}- cron: "\d+ \d+ \* \* \d"$/m);
  assert.ok(!/paths(-ignore)?:/.test(workflow), 'paths/paths-ignore dejaria el check pendiente si algun dia se vuelve requerido');
  assert.match(workflow, /^ {4}if: \$\{\{ !cancelled\(\) \}\}$/m);
});

test('la regla de "solo documentacion" coincide con la de ci.yml', () => {
  const rule = 'README.md|docs/*.md) ;;';
  assert.ok(ci.includes(rule) && workflow.includes(rule));
  assert.match(workflow, /\[\[ \$\{BASH_REMATCH\[1\]\} == 100644 && \$\{BASH_REMATCH\[2\]\} == 100644 && \$\{BASH_REMATCH\[3\]\} == M \]\] \|\| full/);
});

test('el orden de los pasos respeta la frontera de red: verificar, bases, construir, escanear sin red, evaluar, subir', () => {
  const order = ['Policy self-tests', 'Verify the pinned scanner', 'Download public vulnerability databases', 'Build the production release images', 'Scan the exact release artifacts', 'Evaluate the security policy', 'Upload the public summary only'];
  const idx = order.map((n) => workflow.indexOf(`- name: ${n}`));
  assert.ok(idx.every((i) => i > 0), `faltan pasos: ${idx}`);
  assert.deepEqual([...idx].sort((a, b) => a - b), idx);
  assert.match(workflow, /name: Evaluate the security policy\n\s+if: \$\{\{ !cancelled\(\) && steps\.scan\.outcome != 'skipped' \}\}/, 'el resumen tambien se genera tras un escaneo fallido');
  assert.match(workflow, /evaluate-scan\.mjs evaluate --scan "\$RUNNER_TEMP\/scan" \| tee -a "\$GITHUB_STEP_SUMMARY"/);
  assert.match(workflow, /^defaults:\n {2}run:\n {4}shell: bash$/m, 'bash con pipefail para que `| tee` no oculte el fallo del evaluador');
});

// Rutas que el workflow publica (artefactos de Actions: de lectura PUBLICA en un repositorio publico).
const uploadSteps = (text) => text.split('uses: actions/upload-artifact@').slice(1);
const publishedPaths = (text) => uploadSteps(text).map((u) => /^\s+path: (.+)$/m.exec(u)?.[1].trim() ?? '');
const PUBLIC_PATH = /^\$\{\{ runner\.temp \}\}\/scan\/public\/$/;
const leakyPublication = (text) => publishedPaths(text).filter((p) => !PUBLIC_PATH.test(p));

test('PRIVACIDAD: el unico artefacto publicado es el resumen agregado; nunca imagenes, informes de Trivy, SBOM ni logs', () => {
  assert.deepEqual(publishedPaths(workflow), ['${{ runner.temp }}/scan/public/']);
  assert.deepEqual(leakyPublication(workflow), []);
  const code = workflow.replace(/^\s*#.*$/gm, '');
  assert.ok(!/upload_release_images|Upload the scanned release/.test(code), 'sin subida opcional de las imagenes del release (decision pendiente del propietario)');
  assert.ok(!/\.tar\b|\/release\/?\s*$/m.test(publishedPaths(workflow).join('\n')));
  assert.ok(!/--detail/.test(code), 'el log y el job summary publicos solo llevan el resumen agregado');
  // Contrapartes: la comprobacion detecta cada fuga posible.
  for (const bad of ['${{ runner.temp }}/scan/', '${{ runner.temp }}/release/', '${{ runner.temp }}/scan/trivy/', '${{ runner.temp }}/scan/sbom/', '${{ runner.temp }}/trivy-cache/', '${{ runner.temp }}/release/inktoy-backend.tar']) {
    assert.deepEqual(leakyPublication(workflow.replace('${{ runner.temp }}/scan/public/', bad)), [bad], `no detecto la fuga: ${bad}`);
  }
  assert.equal(leakyPublication(`${workflow}\n      - uses: actions/upload-artifact@${'a'.repeat(40)} # v7\n        with:\n          path: \${{ runner.temp }}/release/\n`).length, 1, 'un segundo artefacto con otra ruta se detecta');
});

// ---------------------------------------------------------------------------------------------------------------------------
// Escaner fijado
// ---------------------------------------------------------------------------------------------------------------------------
test('scanner.env: Trivy y cosign fijados por digest, identidad de firma ligada al tag exacto y bases del publicador oficial', () => {
  assert.match(env.TRIVY_IMAGE, /^ghcr\.io\/aquasecurity\/trivy@sha256:[0-9a-f]{64}$/);
  assert.match(env.COSIGN_IMAGE, /^ghcr\.io\/sigstore\/cosign\/cosign@sha256:[0-9a-f]{64}$/);
  assert.equal(env.TRIVY_SIGNER_IDENTITY, `https://github.com/aquasecurity/trivy/.github/workflows/reusable-release.yaml@refs/tags/v${env.TRIVY_VERSION}`);
  assert.equal(env.TRIVY_OIDC_ISSUER, 'https://token.actions.githubusercontent.com');
  assert.ok(!/:latest|aquasec\/trivy:/.test(envText.replace(/^#.*$/gm, '')));
  // Versiones con incidente conocido (GHSA-69fq-xp46-6x23): binario 0.69.4 e imagenes 0.69.5/0.69.6 de Docker Hub.
  assert.ok(!['0.69.4', '0.69.5', '0.69.6'].includes(env.TRIVY_VERSION));
  for (const k of ['TRIVY_DB_REPOSITORY', 'TRIVY_JAVA_DB_REPOSITORY', 'TRIVY_CHECKS_REPOSITORY']) assert.match(env[k], /^ghcr\.io\/aquasecurity\//, `${k}: el repositorio oficial va primero`);
});

test('trivy-scan.sh: escaneo sin red, sin privilegios, sin telemetria y sin excluir hallazgos', () => {
  const code = script.replace(/^\s*#.*$/gm, '');
  for (const must of ['--network none', '--cap-drop ALL', 'no-new-privileges', '--read-only', '--user "$uid:$gid"', '--exit-code 0', '--disable-telemetry', '--skip-version-check',
    '--skip-db-update', '--skip-java-db-update', '--skip-check-update', '--offline-scan', '--ignorefile ""', '--list-all-pkgs', '--include-dev-deps', '--scanners vuln,secret,misconfig']) {
    assert.ok(code.includes(must), `falta ${must}`);
  }
  for (const bad of ['--ignore-unfixed', '--privileged', 'docker.sock', '--cap-add', 'curl ', 'wget ', '--insecure', '--skip-files', '--skip-dirs', '--severity HIGH,CRITICAL', '-e GITHUB_TOKEN', '--env-file']) {
    assert.ok(!code.includes(bad), `no debe contener ${bad}`);
  }
  const phase = (name) => code.slice(code.indexOf(`${name})\n`));
  assert.ok(!phase('update-db').slice(0, phase('update-db').indexOf('scan)\n')).includes('--network none'), 'update-db necesita red (descarga de bases) y lo declara asi');
  assert.match(phase('scan'), /t=\(docker run "\$\{sandbox\[@\]\}" --network none /, 'la fase scan escanea sin red');
  assert.ok(!/"\$TRIVY_IMAGE:/.test(code) && !/trivy:[0-9]/.test(code), 'Trivy solo se invoca por la variable con digest');
  assert.match(code, /certificate-identity "\$TRIVY_SIGNER_IDENTITY"/);
  assert.match(code, /sha256sum -c SHA256SUMS/, 'el release se verifica antes de escanear');
  assert.match(code, /grep -q '"rc":\[1-9\]'.*exit 1/, 'un paso del escaner fallido hace fallar la fase scan');
});

test('la fase scan no monta el repositorio completo ni el socket de Docker: solo insumos copiados en solo lectura', () => {
  const scan = script.slice(script.indexOf('scan)\n'));
  const line = scan.split('\n').find((l) => l.includes('t=(docker run'));
  const mounts = line.split(' -v ').slice(1).map((c) => c.replace(/ "\$TRIVY_IMAGE"\)$/, ''));
  assert.equal(mounts.length, 5);
  for (const m of mounts) assert.ok(/:ro"$/.test(m) || /:\/out"$/.test(m), `montaje no read-only ni /out: ${m}`);
  assert.equal(mounts.filter((m) => /:\/out"$/.test(m)).length, 1, 'un unico montaje escribible: la evidencia');
  assert.ok(!mounts.some((m) => m.includes('$repo')), 'el repositorio no se monta: se copian solo los insumos');
});

// ---------------------------------------------------------------------------------------------------------------------------
// Procedencia del escaner e insumos en la evidencia; el escaneo nunca se filtra ni se recorta
// ---------------------------------------------------------------------------------------------------------------------------
const flagValues = (text, flag) => [...text.replace(/^\s*#.*$/gm, '').matchAll(new RegExp(`${flag}[ =]("[^"]*"|\\S+)`, 'g'))].map((m) => m[1]);
const FULL_SEVERITIES = 'UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL';
const trimmedScan = (text) => [...flagValues(text, '--severity').filter((v) => v !== FULL_SEVERITIES), ...flagValues(text, '--ignorefile').filter((v) => v !== '""'), ...flagValues(text, '--ignore-policy'), ...flagValues(text, '--ignore-status')];

test('trivy-scan.sh: toda invocacion usa TODAS las severidades y un ignorefile vacio (no puede recortarse el escaneo en silencio)', () => {
  assert.equal(flagValues(script, '--severity').length, 4, 'tres escaneos de imagen, dos de lockfile y uno de config, via la lista completa');
  assert.deepEqual(trimmedScan(script), []);
  for (const bad of ['--severity HIGH,CRITICAL', '--ignorefile .trivyignore', '--ignore-policy p.rego', '--ignore-status will_not_fix']) {
    assert.ok(trimmedScan(`${script}\n  x ${bad}\n`).length > 0, `no detecto: ${bad}`);
  }
});

test('trivy-scan.sh deja en la evidencia la procedencia del escaner, las copias exactas de los insumos y los hashes del script', () => {
  const code = script.replace(/^\s*#.*$/gm, '');
  assert.match(code, /scanner-verification\.json/);
  assert.match(code, /"result":"verified"/);
  assert.match(code, /identity\/sources/);
  assert.match(code, /identity\/inputs\.json/);
  assert.match(code, /scanScriptSha256/);
  assert.match(code, /\/opt\/java\/openjdk\/release/, 'H-20: version efectiva del JRE');
  assert.match(code, /"name\\":\\"extract-jre\\"/);
  // el escaner recibe las COPIAS registradas, no el repositorio: lo escaneado y lo registrado no pueden divergir
  assert.match(code, /cp "\$src\/frontend\/package\.json" "\$src\/frontend\/pnpm-lock\.yaml" "\$work\/src\/frontend\/"/);
  assert.doesNotMatch(code, /cp "\$repo\/frontend\/package\.json" "\$repo\/frontend\/pnpm-lock\.yaml" "\$work/);
  assert.match(workflow, /trivy-scan\.sh verify-scanner --cache "\$RUNNER_TEMP\/trivy-cache"/, 'el CI verifica la firma dentro de la cache que luego se escanea');
});

test('build-release.sh registra en el manifiesto los hashes de los insumos y la base de ejecucion (identidad del release)', () => {
  const build = read('deploy', 'production', 'scripts', 'build-release.sh');
  for (const rel of ['frontend/package.json', 'frontend/pnpm-lock.yaml', 'backend/Dockerfile', 'frontend/Dockerfile', 'deploy/production/postgres/Dockerfile']) {
    assert.ok(build.includes(`"${rel}": "$(norm_sha ${rel})"`), `el manifiesto no registra ${rel}`);
  }
  assert.match(build, /"backend_runtime": "\$\(grep -E '\^FROM ' backend\/Dockerfile \| tail -1 \| awk '\{print \$2\}'\)"/);
  assert.match(build, /norm_sha\(\) \{ tr -d '\\r'/, 'fin de linea normalizado: igual en Windows y Linux');
});
