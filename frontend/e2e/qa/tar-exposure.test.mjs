import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { EVALUATED_CHAIN, evaluateTarExposure, isAffectedTar, loadTarSources, parseLockGraph, parseMaps, scriptUsage, shellCommands, TAR_FIXED_FROM, VERSION_FLOORS, workflowScripts } from './tar-exposure.mjs';

// PREPROD-GATE-1 P1 (B6b). Pruebas ESTATICAS (sin red, Docker ni navegador) del control sobre el paquete npm `tar`.
// Un resultado verde significa «las condiciones evaluadas siguen vigentes», NO «no hay vulnerabilidad»: los avisos siguen abiertos en el escaneo.
// Cada garantia tiene su mutacion negativa sobre una copia en memoria de las fuentes reales, con el codigo EXACTO que debe aparecer. Se comparan
// los hallazgos que ANADE cada mutacion: si el repositorio incumple algo, lo dice la primera prueba y no el resto.
const sources = loadTarSources();
const current = evaluateTarExposure(sources);

const LOCK = 'frontend/pnpm-lock.yaml'; const WORKSPACE = 'frontend/pnpm-workspace.yaml'; const DOCKERFILE = 'frontend/Dockerfile'; const CI = '.github/workflows/ci.yml';

function replaceOnce(text, from, to) {
  const index = text.indexOf(from);
  assert.ok(index >= 0 && text.indexOf(from, index + 1) < 0, `mutation anchor must occur exactly once: ${from}`);
  return text.slice(0, index) + to + text.slice(index + from.length);
}
const withText = (group, path, change) => ({ ...sources, [group]: { ...sources[group], [path]: change(sources[group][path]) } });
const withScripts = extra => ({ ...sources, packageJson: { ...sources.packageJson, scripts: { ...sources.packageJson.scripts, ...extra } } });
const withWorkspace = change => ({ ...sources, workspace: change(sources.workspace) });
// Cadena de Angular 21 que evaluo B6b. El repositorio ya no la acepta (EVALUATED_CHAIN esta vacia): aqui solo sirve de cadena aceptada sintetica
// para seguir probando las reglas que dependen de un `tar` afectado.
const ANGULAR_21_CHAIN = [
  '(devDependencies) > @angular/cli@21.2.29', '@angular/cli@21.2.29 > pacote@21.5.1', 'pacote@21.5.1 > tar@7.5.24',
  'pacote@21.5.1 > @npmcli/run-script@10.0.4', '@npmcli/run-script@10.0.4 > node-gyp@12.4.0', 'node-gyp@12.4.0 > tar@7.5.24',
];
const added = mutated => evaluateTarExposure(mutated, ANGULAR_21_CHAIN).findings.filter(finding => !current.findings.includes(finding));
const expectOnly = (mutated, ...expected) => assert.deepEqual(added(mutated).sort(), expected.sort());

// Lockfile sintetico minimo: permite cambiar el grafo sin depender de las versiones de Angular que haya en cada momento.
const integrity = `{integrity: sha512-${'A'.repeat(86)}==}`;
function lockfile({ dependencies = {}, devDependencies = {}, nodes }) {
  const block = (name, entries, pad) => (Object.keys(entries).length ? `${pad}${name}:\n${Object.entries(entries).map(([key, value]) => `${pad}  '${key}':${typeof value === 'string' ? ` ${value}` : `\n${pad}    specifier: ${value.version}\n${pad}    version: ${value.version}`}\n`).join('')}` : '');
  const direct = entries => Object.fromEntries(Object.entries(entries).map(([key, version]) => [key, { version }]));
  return `lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n${block('dependencies', direct(dependencies), '    ')}${block('devDependencies', direct(devDependencies), '    ')}\npackages:\n\n`
    + Object.keys(nodes).map(key => `  '${key}':\n    resolution: ${integrity}\n`).join('')
    + `\nsnapshots:\n\n${Object.entries(nodes).map(([key, entries]) => (Object.keys(entries).length ? `  '${key}':\n${block('dependencies', entries, '    ')}` : `  '${key}': {}\n`)).join('')}`;
}
const evaluatedNodes = (tar = '7.5.24') => ({
  '@angular/cli@21.2.29': { pacote: '21.5.1' }, 'pacote@21.5.1': { tar, '@npmcli/run-script': '10.0.4' },
  '@npmcli/run-script@10.0.4': { 'node-gyp': '12.4.0' }, 'node-gyp@12.4.0': { tar }, [`tar@${tar}`]: {}, 'rxjs@7.8.1': {},
});
const withLock = options => ({ ...sources, lockfile: lockfile({ dependencies: { rxjs: '7.8.1' }, devDependencies: { '@angular/cli': '21.2.29' }, ...options }) });

describe('PREPROD-GATE-1 P1 (B6b): npm `tar` exposure conditions', () => {
  it('the repository keeps every evaluated condition', () => {
    assert.deepEqual(current.findings, []);
    // Mientras haya un `tar` afectado, la cadena leida del lockfile es parte de la evaluada; sin el, no queda cadena que vigilar.
    assert.equal(current.chain.length > 0, current.state === 'affected');
    assert.ok(current.chain.every(edge => EVALUATED_CHAIN.includes(edge)));
  });

  it('the synthetic lockfile of these tests reproduces the evaluated chain', () => {
    const synthetic = withLock({ nodes: evaluatedNodes() }); const { state, chain } = evaluateTarExposure(synthetic, ANGULAR_21_CHAIN);
    assert.deepEqual([state, added(synthetic), [...chain].sort()], ['affected', [], [...ANGULAR_21_CHAIN].sort()]);
  });

  it('the repository no longer resolves `tar`, `pacote` or `node-gyp`, and bringing back the Angular 21 chain is a regression', () => {
    const names = [...parseLockGraph(sources.lockfile).edges.keys()].map(key => /^(?:@[^/]+\/)?[^@]+/.exec(key)[0]);
    assert.deepEqual([current.state, names.filter(name => ['tar', 'pacote', 'node-gyp'].includes(name)), EVALUATED_CHAIN], ['absent', [], []]);
    const findings = evaluateTarExposure(withLock({ nodes: evaluatedNodes() })).findings.filter(finding => finding.includes('CHAIN_NOT_EVALUATED'));
    assert.deepEqual(findings.sort(), ANGULAR_21_CHAIN.map(edge => `${LOCK}: CHAIN_NOT_EVALUATED:${edge}`).sort());
  });

  it('the fixed floor is compared by version, not by text', () => {
    assert.deepEqual(['7.5.24', '7.10.0', '8.0.2', '8.1.8'].map(isAffectedTar), [true, true, true, true]);
    assert.deepEqual([TAR_FIXED_FROM, '8.1.12', '8.10.0', '9.0.0', '10.0.0'].map(isAffectedTar), [false, false, false, false, false]);
    assert.throws(() => isAffectedTar('8.x'), /TAR_VERSION_UNREADABLE/);
  });
});

describe('dependencies', () => {
  it('`tar` in the production graph is rejected in any version, direct or transitive', () => {
    for (const tar of ['7.5.24', '8.1.12']) {
      const found = evaluateTarExposure(withLock({ dependencies: { rxjs: '7.8.1', archiver: '1.0.0' }, devDependencies: {}, nodes: { 'rxjs@7.8.1': {}, 'archiver@1.0.0': { tar }, [`tar@${tar}`]: {} } })).findings;
      assert.ok(found.includes(`${LOCK}: TAR_IN_PRODUCTION_DEPENDENCIES:tar@${tar}`));
    }
  });

  it('a new importer, a direct dependency or an unevaluated version of the chain is rejected', () => {
    expectOnly(withLock({ devDependencies: { '@angular/cli': '21.2.29', other: '1.0.0' }, nodes: { ...evaluatedNodes(), 'other@1.0.0': { tar: '7.5.24' } } }),
      `${LOCK}: CHAIN_NOT_EVALUATED:(devDependencies) > other@1.0.0`, `${LOCK}: CHAIN_NOT_EVALUATED:other@1.0.0 > tar@7.5.24`);
    expectOnly(withLock({ devDependencies: { '@angular/cli': '21.2.29', tar: '7.5.24' }, nodes: evaluatedNodes() }), `${LOCK}: CHAIN_NOT_EVALUATED:(devDependencies) > tar@7.5.24`);
    expectOnly(withLock({ nodes: evaluatedNodes('7.5.22') }), `${LOCK}: CHAIN_NOT_EVALUATED:pacote@21.5.1 > tar@7.5.22`, `${LOCK}: CHAIN_NOT_EVALUATED:node-gyp@12.4.0 > tar@7.5.22`);
  });

  it('an alias does not hide `tar`', () => {
    expectOnly(withLock({ devDependencies: { '@angular/cli': '21.2.29', other: '1.0.0' }, nodes: { ...evaluatedNodes(), 'other@1.0.0': { untar: 'tar@7.5.24' } } }),
      `${LOCK}: CHAIN_NOT_EVALUATED:(devDependencies) > other@1.0.0`, `${LOCK}: CHAIN_NOT_EVALUATED:other@1.0.0 > tar@7.5.24`);
  });

  it('removing `tar`, correcting it or shortening the chain is never blocked', () => {
    const removed = { devDependencies: { '@angular/cli': '22.3.2' }, nodes: { 'rxjs@7.8.1': {}, '@angular/cli@22.3.2': {} } };
    const partial = { ...evaluatedNodes(), 'node-gyp@12.4.0': { tar: '8.1.12' }, 'tar@8.1.12': {} };
    for (const [options, state] of [[removed, 'absent'], [{ nodes: evaluatedNodes('8.1.12') }, 'corrected'], [{ nodes: partial }, 'affected']]) {
      assert.deepEqual([evaluateTarExposure(withLock(options)).state, added(withLock(options))], [state, []]);
    }
  });

  it('a package held by an override cannot fall below its corrected version', () => {
    const ws = [...parseLockGraph(sources.lockfile).edges.keys()].filter(key => /^ws@/.test(key));
    assert.ok(ws.length > 0 && sources.workspace.includes(`'ws@8': '${VERSION_FLOORS.ws}'`), 'the override and its floor must match while `ws` is resolved');
    const nodes = version => ({ 'rxjs@7.8.1': {}, 'other@1.0.0': { ws: version }, [`ws@${version}`]: {} });
    for (const version of ['7.5.13', '8.9.0', '8.21.3']) expectOnly(withLock({ devDependencies: { other: '1.0.0' }, nodes: nodes(version) }), `${LOCK}: VERSION_BELOW_FLOOR:ws@${version}`);
    for (const version of [VERSION_FLOORS.ws, '8.100.0', '9.0.0']) expectOnly(withLock({ devDependencies: { other: '1.0.0' }, nodes: nodes(version) }));
  });

  it('packages must come from the registry with their integrity, and `tar` cannot arrive bundled', () => {
    const [entry] = /^ {4}resolution: \{integrity: sha512-[^}]+\}$/m.exec(sources.lockfile);
    const mutate = value => ({ ...sources, lockfile: sources.lockfile.replace(entry, value) });
    for (const value of ['    resolution: {tarball: https://example.invalid/x.tgz}', `${entry.slice(0, -1)}, tarball: https://example.invalid/x.tgz}`]) {
      const found = added(mutate(value)); assert.equal(found.length, 1); assert.match(found[0], /PACKAGE_WITHOUT_REGISTRY_INTEGRITY:/);
    }
    const found = added(mutate(`${entry}\n    bundledDependencies:\n      - tar`)); assert.equal(found.length, 1); assert.match(found[0], /TAR_BUNDLED:/);
  });
});

describe('installation restrictions', () => {
  it('no build script is allowed and no install setting is relaxed, removed or added without evaluation', () => {
    const build = /^ {2}('[^']+'): false$/m.exec(sources.workspace);
    expectOnly(withWorkspace(text => text.replace(build[0], `  ${build[1]}: true`)), `${WORKSPACE}: BUILD_SCRIPT_ALLOWED:${build[1].slice(1, -1)}`);
    expectOnly(withWorkspace(text => replaceOnce(text, 'strictDepBuilds: true', 'strictDepBuilds: false')), `${WORKSPACE}: INSTALL_SETTING_RELAXED:strictDepBuilds`);
    expectOnly(withWorkspace(text => replaceOnce(text, 'ignorePnpmfile: true\n', '')), `${WORKSPACE}: INSTALL_SETTING_RELAXED:ignorePnpmfile`);
    expectOnly(withWorkspace(text => replaceOnce(text, 'nodeLinker: isolated', 'nodeLinker: hoisted')), `${WORKSPACE}: INSTALL_SETTING_RELAXED:nodeLinker`);
    expectOnly(withWorkspace(text => `dangerouslyAllowAllBuilds: true\n${text}`), `${WORKSPACE}: INSTALL_SETTING_NOT_EVALUATED:dangerouslyAllowAllBuilds`);
    expectOnly({ ...sources, packageJson: { ...sources.packageJson, pnpm: {} } }, 'frontend/package.json: INSTALL_SETTING_NOT_EVALUATED:pnpm');
    expectOnly(withScripts({ postinstall: 'node setup.mjs' }), 'frontend/package.json: INSTALL_LIFECYCLE_SCRIPT:postinstall');
  });

  it('every install stays frozen, also in CI, and nothing relaxes it from the command line or the environment', () => {
    const frozen = '/opt/pnpm/pnpm install --frozen-lockfile';
    for (const command of ['/opt/pnpm/pnpm install', '/opt/pnpm/pnpm install --no-frozen-lockfile', `${frozen} --config.strictDepBuilds=false`, `${frozen} --dangerously-allow-all-builds`]) {
      expectOnly(withText('dockerfiles', DOCKERFILE, text => replaceOnce(text, frozen, command)), `${DOCKERFILE}: INSTALL_NOT_FROZEN_OR_RELAXED`);
    }
    expectOnly(withText('workflows', CI, text => replaceOnce(text, 'install) run_verified_pnpm install --frozen-lockfile', 'install) run_verified_pnpm install')), `${CI}: INSTALL_NOT_FROZEN_OR_RELAXED`);
    expectOnly(withText('dockerfiles', DOCKERFILE, text => replaceOnce(text, 'CI=true', 'CI=true PNPM_CONFIG_STRICT_DEP_BUILDS=false')), `${DOCKERFILE}: PNPM_ENV_NOT_EVALUATED:PNPM_CONFIG_STRICT_DEP_BUILDS`);
    expectOnly(withText('workflows', CI, text => text.replace(/^( +)INKTOY_FRONTEND_TASK: install$/m, '$&\n$1PNPM_CONFIG_IGNORE_PNPMFILE: "false"')), `${CI}: PNPM_ENV_NOT_EVALUATED:PNPM_CONFIG_IGNORE_PNPMFILE`);
    assert.deepEqual(added(withText('workflows', CI, text => text.replace(/^( +)INKTOY_FRONTEND_TASK: install$/m, '$&\n$1PNPM_CONFIG_IGNORE_PNPMFILE: "true"'))), []);
  });
});

describe('production image', () => {
  it('only the static browser output leaves the build stage, which has no network', () => {
    const output = 'COPY --from=build /app/dist/erp-pos-frontend/browser/ /usr/share/nginx/html/\nEXPOSE 8080 8443';
    const steps = `${DOCKERFILE}: PREPROD_NGINX_DOCKERFILE_PRODUCTION_STEPS`;
    expectOnly(withText('dockerfiles', DOCKERFILE, text => replaceOnce(text, output, `COPY --from=build /app/node_modules/ /opt/node_modules/\n${output}`)), steps, `${DOCKERFILE}: IMAGE_COPIES_BEYOND_BROWSER_OUTPUT`);
    // La etapa final (local) no tiene lista exacta de pasos: la protege este control.
    const last = 'COPY --from=build /app/dist/erp-pos-frontend/browser/ /usr/share/nginx/html/\n\nEXPOSE 80\n';
    expectOnly(withText('dockerfiles', DOCKERFILE, text => replaceOnce(text, last, `COPY --from=build /app/ /app/\n${last}`)), `${DOCKERFILE}: IMAGE_COPIES_BEYOND_BROWSER_OUTPUT`);
    expectOnly(withText('dockerfiles', DOCKERFILE, text => replaceOnce(text, last, `${last}RUN pnpm install --frozen-lockfile\n`)), `${DOCKERFILE}: IMAGE_RUNS_PACKAGE_TOOL`);
    expectOnly(withText('dockerfiles', DOCKERFILE, text => replaceOnce(text, 'RUN --network=none PNPM_CONFIG_OFFLINE=true', 'RUN PNPM_CONFIG_OFFLINE=true')), `${DOCKERFILE}: BUILD_WITH_NETWORK`);
  });
});

// Las herramientas solo importan mientras haya un `tar` afectado: se prueban sobre el lockfile sintetico para que la suite siga siendo valida
// el dia que el repositorio deje de tenerlo.
describe('tools that reach `tar`', () => {
  const affected = withLock({ nodes: evaluatedNodes() });
  const absent = withLock({ devDependencies: {}, nodes: { 'rxjs@7.8.1': {} } });
  const script = body => base => ({ ...base, packageJson: { ...base.packageJson, scripts: { ...base.packageJson.scripts, extra: body } } });
  const step = run => base => ({ ...base, workflows: { ...base.workflows, 'extra.yml': `jobs:\n  x:\n    steps:\n      - run: ${run}\n` } });
  const runner = code => base => ({ ...base, scripts: { ...base.scripts, 'extra.mjs': code } });

  it('is rejected wherever it is invoked, and stops being checked when `tar` is gone', () => {
    for (const [change, finding] of [
      [script('ng update @angular/core'), 'frontend/package.json#extra: TOOL_NOT_EVALUATED:ng update'],
      [script('cross=1 ng build && ng add @angular/material'), 'frontend/package.json#extra: TOOL_NOT_EVALUATED:ng add'],
      [script('node ./node_modules/@angular/cli/bin/ng.js new demo'), 'frontend/package.json#extra: TOOL_NOT_EVALUATED:ng new'],
      [script('pnpm exec ng update'), 'frontend/package.json#extra: TOOL_NOT_EVALUATED:ng update'],
      [step('pnpm dlx create-something'), 'extra.yml: TOOL_NOT_EVALUATED:pnpm dlx'],
      [step('|\n          set -e\n          if true; then\n            timeout 60 npx --yes something\n          fi'), 'extra.yml: TOOL_NOT_EVALUATED:npx'],
      [step('bash -c "cd /tmp && node-gyp rebuild"'), 'extra.yml: TOOL_NOT_EVALUATED:node-gyp'],
      [step('echo "$(npm view tar version)"'), 'extra.yml: TOOL_NOT_EVALUATED:npm'],
      [step('docker run --rm image npx something'), 'extra.yml: TOOL_NOT_EVALUATED:npx'],
      [runner("spawn('docker', ['exec', id, 'node', 'node_modules/@angular/cli/bin/ng.js', 'update']);"), 'extra.mjs: TOOL_NOT_EVALUATED:ng update'],
      [runner("const args = ['exec', id, 'npx', 'x']; run(args);"), 'extra.mjs: TOOL_NOT_EVALUATED:npx'],
      [runner("export default { webServer: { command: `npx serve ${port}` } };"), 'extra.mjs: TOOL_NOT_EVALUATED:npx'],
      [runner("import { x } from 'tar';"), 'extra.mjs: TOOL_MODULE_IMPORTED:tar'],
      [runner("const pacote = await import('pacote');"), 'extra.mjs: TOOL_MODULE_IMPORTED:pacote'],
    ]) {
      expectOnly(change(affected), finding);
      expectOnly(change(absent));
    }
  });

  it('the evaluated commands, the system `tar` and mentions in text are accepted', () => {
    for (const change of [
      script('ng serve --port 4201'), script('ng test --watch=false'), script('pnpm run build'), step('tar -xzf /tmp/pnpm.tar.gz -C /opt/pnpm'),
      step("echo 'do not run npx or ng update here'"), step('grep -c npm README.md # npx something'), runner("log('ng update is not evaluated', { tool: 'npx' });"), runner("import { x } from './tar-helper.mjs';"),
    ]) expectOnly(change(affected));
  });
});

describe('readers', () => {
  it('fail closed on syntax or sources they do not understand', () => {
    for (const text of ['a: |\n  b\n', 'a: &x b\n', 'a\n', 'a: 1\na: 2\n']) assert.throws(() => parseMaps(text), /TAR_YAML_/);
    assert.throws(() => parseLockGraph('lockfileVersion: 9\n'), /TAR_LOCKFILE_SHAPE/);
    assert.throws(() => parseLockGraph(lockfile({ dependencies: { a: '1.0.0' }, nodes: { 'b@1.0.0': {} } })), /TAR_LOCKFILE_DANGLING/);
    assert.throws(() => loadTarSources('does-not-exist'), /ENOENT/);
  });

  it('see the real commands of the repository (an empty reading would make the control useless)', () => {
    const ci = workflowScripts(sources.workflows[CI]).flatMap(shellCommands);
    assert.ok(ci.some(words => words[0] === 'run_verified_pnpm' && words[1] === 'install' && words.includes('--frozen-lockfile')));
    const qa = scriptUsage('run-qa.mjs', sources.scripts['frontend/e2e/qa/run-qa.mjs']).calls;
    assert.ok(qa.some(({ tool, args }) => tool === 'ng' && args[0] === 'serve') && qa.some(({ tool, args }) => tool === 'pnpm' && args[0] === 'run'));
    assert.ok(scriptUsage('playwright.config.ts', sources.scripts['frontend/playwright.config.ts']).calls.some(({ tool }) => tool === 'ng'));
    assert.ok(parseLockGraph(sources.lockfile).edges.size > 100);
  });
});
