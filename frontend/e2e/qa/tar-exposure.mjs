import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { validateProductionDockerfile } from './nginx-production.mjs';

// PREPROD-GATE-1 P1 (B6b). Control ESTATICO de las condiciones que hoy limitan la exposicion del paquete npm `tar` (node-tar).
// - NO corrige ni descarta ninguna vulnerabilidad: el escaneo de seguridad sigue informandolas y A-14 no cambia por este control.
// - Habla del paquete npm `tar`, no del comando `tar` del sistema (el que prepara pnpm en los Dockerfiles y en la accion de CI es legitimo).
// - Trabaja sobre estructuras (grafo del lockfile, claves de configuracion, etapas de Docker, ordenes tokenizadas y AST de los runners), no sobre
//   busquedas de texto. Si aparece una sintaxis que no entiende, falla en vez de suponer.
// - Si `tar` desaparece o pasa a una version corregida, las reglas que solo existen por el (cadena evaluada y herramientas) dejan de aplicarse;
//   las restricciones de instalacion y de la imagen productiva se mantienen.

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Primera version de `tar` sin avisos conocidos al evaluar (2026-12-22). Por debajo se considera afectada. No sustituye al escaner. */
export const TAR_FIXED_FROM = '8.1.9';

/**
 * Cadena evaluada: aristas aceptadas hacia un `tar` afectado. Vacia desde B6c: Angular 22 retiro `tar`, `pacote` y `node-gyp` del grafo, asi que
 * cualquier `tar` afectado que vuelva a entrar es una regresion. Aceptar una arista exige medir antes que herramientas lo cargan.
 */
export const EVALUATED_CHAIN = [];

/**
 * Primera version sin aviso HIGH/CRITICAL de los paquetes que el toolchain volveria a traer afectados si se retirara su override. Ninguna version
 * resuelta puede quedar por debajo (`ws`: CVE-2026-140009; sin el override de `pnpm-workspace.yaml` entra 8.21.3). No sustituye al escaner.
 */
export const VERSION_FLOORS = { ws: '8.23.0' };

/** Ordenes de Angular CLI medidas sin cargar `tar`. `add`, `update`, `new` y cualquier otra no estan evaluadas. */
export const EVALUATED_NG_COMMANDS = ['build', 'serve', 'test'];

const INSTALL_SETTINGS = {
  packages: '[]', nodeLinker: 'isolated', pmOnFail: 'error', runtime: 'false', runtimeOnFail: 'error', verifyDepsBeforeRun: 'error',
  ignorePnpmfile: 'true', strictDepBuilds: 'true', sideEffectsCache: 'false',
};
const INSTALL_FLAGS = ['--frozen-lockfile', '--offline', '--store-dir'];
/** Variables `PNPM_CONFIG_*` evaluadas con cualquier valor; las que repiten un ajuste de arriba deben repetir tambien su valor. */
const PNPM_ENV = ['virtualStoreType', 'storeDir', 'cacheDir', 'updateNotifier', 'offline', 'managePackageManagerVersions'];
const PACKAGE_RUNNERS = ['npm', 'npx', 'pnpx', 'pnx', 'yarn', 'yarnpkg', 'corepack', 'bun', 'bunx', 'node-gyp', 'pacote'];
const TOOL_MODULES = ['tar', 'pacote', 'node-gyp', '@npmcli/run-script'];
const BROWSER_OUTPUT = '/app/dist/erp-pos-frontend/browser/';

const fail = code => { throw new Error(code); };
const lf = text => text.replace(/\r\n/g, '\n');

// --- Lectura --------------------------------------------------------------------------------------------------------

/** Los directorios se enumeran: un workflow, una accion, un script o un runner nuevos quedan cubiertos sin tocar este archivo. */
export function loadTarSources(repo = REPO) {
  const read = path => lf(readFileSync(join(repo, path), 'utf8'));
  const list = (dir, pattern) => {
    const found = readdirSync(join(repo, dir), { recursive: true }).map(name => posix.join(dir, String(name).replaceAll('\\', '/'))).filter(path => pattern.test(path)).sort();
    if (!found.length) fail(`TAR_SOURCES_EMPTY:${dir}`);
    return found;
  };
  const texts = paths => Object.fromEntries(paths.map(path => [path, read(path)]));
  return {
    packageJson: JSON.parse(read('frontend/package.json')), workspace: read('frontend/pnpm-workspace.yaml'), lockfile: read('frontend/pnpm-lock.yaml'),
    dockerfiles: texts(['frontend/Dockerfile', 'frontend/e2e/qa/Dockerfile']),
    workflows: texts([...list('.github/workflows', /\.ya?ml$/), ...list('.github/actions', /\.ya?ml$/)]),
    shell: texts(list('deploy/production', /\.sh$/)),
    // Sin los `*.test.mjs` (contienen ordenes prohibidas como controles negativos) ni este archivo (las enumera): no son rutas de ejecucion.
    scripts: texts([...list('frontend/e2e/qa', /(?<!\.test|tar-exposure)\.(?:mjs|cjs|ts)$/), ...readdirSync(join(repo, 'frontend')).filter(name => /^(?:playwright|vitest)\..*\.?(?:ts|cjs|mjs)$/.test(name)).map(name => `frontend/${name}`)]),
  };
}

/** Subconjunto de YAML que escribe pnpm: mapas por sangria con valores de una linea y listas de escalares (clave `- valor`). Todo lo demas se rechaza. */
export function parseMaps(text) {
  const root = {}; const stack = [{ indent: -1, node: root }];
  for (const line of lf(text).split('\n')) {
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    const item = /^( *)- +(\S+)\s*$/.exec(line);
    if (item) { while (stack.at(-1).indent >= item[1].length) stack.pop(); stack.at(-1).node[`- ${item[2]}`] = ''; continue; }
    const match = /^( *)('(?:[^']|'')+'|"[^"\\]+"|[^\s'"#&*!|>%@`-][^\s'"]*?):(?: +(.*?))?\s*$/.exec(line);
    if (!match || /^[|>&*!]/.test(match[3] ?? '')) fail('TAR_YAML_UNSUPPORTED');
    const indent = match[1].length;
    while (stack.at(-1).indent >= indent) stack.pop();
    const parent = stack.at(-1).node;
    const key = match[2].replace(/^(['"])(.*)\1$/, '$2');
    if (Object.hasOwn(parent, key)) fail('TAR_YAML_DUPLICATE_KEY');
    const value = (match[3] ?? '').replace(/\s+#.*$/, '').replace(/^(['"])(.*)\1$/, '$2');
    if (value === '') { parent[key] = {}; stack.push({ indent, node: parent[key] }); } else parent[key] = value;
  }
  return root;
}

// --- Grafo del lockfile ---------------------------------------------------------------------------------------------

const bare = key => key.replace(/\(.*$/, '');
const nameOf = key => /^(?:@[^/]+\/)?[^@]+/.exec(key)[0];
const versionOf = key => bare(key).slice(nameOf(key).length + 1);

function isBelow(version, floor) {
  const parts = value => (/^(\d+)\.(\d+)\.(\d+)$/.exec(value) ?? fail('TAR_VERSION_UNREADABLE')).slice(1).map(Number);
  const [have, want] = [parts(version), parts(floor)];
  const index = have.findIndex((value, i) => value !== want[i]);
  return index >= 0 && have[index] < want[index];
}
export const isAffectedTar = version => isBelow(version, TAR_FIXED_FROM);

/** Grafo resuelto: aristas `desde > hasta` e importadores separados en produccion y desarrollo. */
export function parseLockGraph(text) {
  const documents = lf(text).split(/^---\s*$/m).filter(part => part.trim()).map(parseMaps);
  const main = documents.at(-1);
  if (!main?.importers || !main.packages || !main.snapshots) fail('TAR_LOCKFILE_SHAPE');
  const resolve = (name, value) => {
    const version = typeof value === 'string' ? value : value.version;
    return [`${name}@${version}`, version].find(key => Object.hasOwn(main.snapshots, key)) ?? fail('TAR_LOCKFILE_DANGLING');
  };
  const targets = block => Object.entries(block ?? {}).filter(([, value]) => value !== '{}').map(([name, value]) => resolve(name, value));
  const edges = new Map(Object.entries(main.snapshots).map(([key, node]) => [key, node === '{}' ? [] : [...targets(node.dependencies), ...targets(node.optionalDependencies)]]));
  const importers = Object.values(main.importers);
  return {
    edges, packages: Object.assign({}, ...documents.map(document => document.packages ?? {})),
    production: importers.flatMap(node => [...targets(node.dependencies), ...targets(node.optionalDependencies)]),
    development: importers.flatMap(node => targets(node.devDependencies)),
  };
}

function reachable(edges, roots) {
  const seen = new Set(roots);
  for (const key of seen) for (const next of edges.get(key)) seen.add(next);
  return seen;
}

/** Aristas de todos los caminos que terminan en alguno de los `goals`. */
function chainTo(graph, goals) {
  const inside = new Set(goals);
  for (let size = -1; size !== inside.size;) { size = inside.size; for (const [key, next] of graph.edges) if (next.some(target => inside.has(target))) inside.add(key); }
  const chain = [];
  for (const [label, roots] of [['(dependencies)', graph.production], ['(devDependencies)', graph.development]]) for (const key of roots) if (inside.has(key)) chain.push(`${label} > ${bare(key)}`);
  for (const key of inside) for (const target of graph.edges.get(key)) if (inside.has(target)) chain.push(`${bare(key)} > ${bare(target)}`);
  return [...new Set(chain)];
}

// --- Ordenes --------------------------------------------------------------------------------------------------------

/** Tokeniza shell (comillas, continuaciones, comentarios, `$(...)` y heredocs) y devuelve ordenes simples como listas de palabras. */
export function shellCommands(source) {
  const text = lf(source).replace(/\\\n/g, ' ').replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?^\s*\2$/gm, '$3');
  const commands = []; let words = []; let word = null;
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  const endCommand = () => { endWord(); if (words.length) commands.push(words); words = []; };
  const nested = start => { // `start` apunta al parentesis de `$(`: devuelve el indice del cierre.
    let depth = 0; let quote = '';
    for (let i = start; i < text.length; i += 1) {
      if (quote) { if (text[i] === '\\' && quote === '"') i += 1; else if (text[i] === quote) quote = ''; continue; }
      if (text[i] === "'" || text[i] === '"') quote = text[i];
      else if (text[i] === '(') depth += 1;
      else if (text[i] === ')' && (depth -= 1) === 0) return i;
    }
    return text.length;
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === "'") { const end = text.indexOf("'", i + 1); word = (word ?? '') + text.slice(i + 1, end < 0 ? text.length : end); i = end < 0 ? text.length : end; continue; }
    if (char === '"') {
      word ??= '';
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
        if (text[i] === '\\') { i += 1; word += text[i] ?? ''; } else if (text[i] === '$' && text[i + 1] === '(' && text[i + 2] !== '(') { const end = nested(i + 1); commands.push(...shellCommands(text.slice(i + 2, end))); word += '$()'; i = end; } else word += text[i];
      }
      continue;
    }
    if (char === '$' && text[i + 1] === '(' && text[i + 2] !== '(') { const end = nested(i + 1); commands.push(...shellCommands(text.slice(i + 2, end))); word = `${word ?? ''}$()`; i = end; continue; }
    if (char === '\\') { i += 1; word = (word ?? '') + (text[i] ?? ''); continue; }
    if (char === '#' && word === null) { while (i < text.length && text[i] !== '\n') i += 1; endCommand(); continue; }
    if (/[\n;|&()`]/.test(char)) { endCommand(); continue; }
    if (/\s/.test(char)) { endWord(); continue; }
    word = (word ?? '') + char;
  }
  endCommand();
  return commands;
}

const PREFIXES = /^(?:if|then|elif|else|do|while|until|!|\{|time|exec|command|eval|env|sudo|nice|nohup|xargs|timeout|xvfb-run)$/;
const toolOf = word => {
  const base = word.replace(/^.*[\\/]/, '').replace(/\.(?:exe|cmd|ps1|m?js|cjs)$/i, '').replace(/^\$\{?(\w+)\}?$/, '$1').toLowerCase();
  if (/^(?:run_verified_)?pnpm(?:_bin)?$/.test(base)) return 'pnpm';
  return ({ 'npm-cli': 'npm', 'npx-cli': 'npx' })[base] ?? ([...PACKAGE_RUNNERS, 'ng', 'node', 'sh', 'bash'].includes(base) ? base : null);
};

/** Reduce una orden a la herramienta que ejecuta: salta asignaciones y envoltorios, y entra en `node <script>` y `sh -c`. */
function toolCalls(words) {
  let index = 0; let wrapped = false;
  while (index < words.length && (/^\w+\+?=/.test(words[index]) || PREFIXES.test(words[index]) || (wrapped && /^(?:-|\d)/.test(words[index])))) { wrapped ||= PREFIXES.test(words[index]); index += 1; }
  if (index >= words.length) return [];
  const tool = toolOf(words[index]); const args = words.slice(index + 1);
  if (tool === 'node') { const script = args.findIndex(arg => !arg.startsWith('-')); return script >= 0 && toolOf(args[script]) ? toolCalls(args.slice(script)) : []; }
  if (tool === 'sh' || tool === 'bash') { const code = args.findIndex(arg => /^-\w*c$/.test(arg)); return code >= 0 ? shellCommands(args[code + 1] ?? '').flatMap(toolCalls) : []; }
  if (/^(?:docker|podman)$/.test(words[index])) { const inner = args.findIndex(arg => toolOf(arg)); return inner >= 0 ? toolCalls(args.slice(inner)) : []; }
  return tool ? [{ tool, args }] : [];
}

/** Scripts `run:` de workflows y acciones, incluidos los anclados (`&x |`); un alias `*x` repite un texto ya leido. */
export function workflowScripts(text) {
  const lines = lf(text).split('\n'); const scripts = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(\s*(?:- )?)run:\s*(?:&\w+\s*)?(.*)$/.exec(lines[i]);
    if (!match || /^\*\w+$/.test(match[2])) continue;
    if (!/^[|>][+-]?$/.test(match[2])) { scripts.push(match[2].replace(/^(['"])(.*)\1$/, '$2')); continue; }
    const body = [];
    while (i + 1 < lines.length && (/^\s*$/.test(lines[i + 1]) || /^ */.exec(lines[i + 1])[0].length > match[1].length)) body.push(lines[i += 1]);
    scripts.push(body.join('\n'));
  }
  return scripts;
}

export function dockerStages(text) {
  const stages = [];
  for (const line of lf(text).replace(/^\s*#.*\n/gm, '').replace(/\\\n/g, ' ').split('\n').map(value => value.trim()).filter(Boolean)) {
    const [, op, rest] = /^(\w+)\s+(.*)$/.exec(line) ?? fail('TAR_DOCKERFILE_UNSUPPORTED');
    if (/^from$/i.test(op)) stages.push({ name: /\sAS\s+(\S+)$/i.exec(rest)?.[1] ?? '', steps: [] }); else if (stages.length) stages.at(-1).steps.push({ op: op.toUpperCase(), rest });
  }
  return stages;
}
const execForm = rest => { const body = rest.replace(/^(?:--\w+(?:=\S+)?\s+)*/, ''); return body.startsWith('[') ? [JSON.parse(body)] : shellCommands(body); };

/** Ordenes, variables y modulos que un runner JS/TS entrega a procesos hijos, leidos del AST. */
export function scriptUsage(path, text) {
  const calls = []; const variables = []; const modules = [];
  const literal = node => (ts.isStringLiteralLike(node) ? node.text : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map(span => `$X${span.literal.text}`).join('') : null);
  const words = nodes => nodes.filter(node => !ts.isObjectLiteralExpression(node)).flatMap(node => (ts.isArrayLiteralExpression(node) ? words(node.elements) : [literal(node) ?? (ts.isIdentifier(node) && toolOf(node.text) ? node.text : '$X')]));
  const argv = nodes => { const list = words(nodes); list.forEach((word, i) => { if (toolOf(word)) calls.push(...toolCalls(list.slice(i))); }); };
  const visit = node => {
    if (ts.isArrayLiteralExpression(node) && !ts.isArrayLiteralExpression(node.parent) && !ts.isCallExpression(node.parent)) argv([node]);
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : node.expression.getText();
      const first = node.arguments[0] && literal(node.arguments[0]);
      if (/^(?:require|import|resolve)$/.test(callee) && first) modules.push(first);
      if (/^(?:exec|execSync)$/.test(callee) && first) calls.push(...shellCommands(first).flatMap(toolCalls));
      if (node.arguments.some(ts.isArrayLiteralExpression)) argv(node.arguments);
    }
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) modules.push(node.moduleSpecifier.text);
    if (ts.isPropertyAssignment(node)) {
      const name = node.name.text ?? '';
      if (/^p?npm_config_/i.test(name)) variables.push([name, literal(node.initializer) ?? '$X']);
      if (/^(?:command|cmd)$/.test(name) && literal(node.initializer)) calls.push(...shellCommands(literal(node.initializer)).flatMap(toolCalls));
    }
    if (ts.isStringLiteralLike(node) && !ts.isPropertyAssignment(node.parent) && /^p?npm_config_\w+(?:=|$)/i.test(node.text)) variables.push(assignment(node.text));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true));
  return { calls, variables, modules };
}

// --- Evaluacion -----------------------------------------------------------------------------------------------------

function pnpmFindings(args, scripts, affected) {
  const index = args.findIndex(arg => !arg.startsWith('-'));
  if (args.slice(0, index < 0 ? undefined : index).some(arg => arg !== '--version')) return ['PNPM_GLOBAL_FLAG'];
  if (index < 0) return [];
  const [command, ...rest] = args.slice(index);
  if (/^(?:install|i|ci)$/.test(command)) {
    const flags = rest.filter(arg => arg.startsWith('-')).map(arg => arg.split('=')[0]);
    return command === 'install' && rest.includes('--frozen-lockfile') && flags.every(flag => INSTALL_FLAGS.includes(flag)) ? [] : ['INSTALL_NOT_FROZEN_OR_RELAXED'];
  }
  if (command === 'run' || Object.hasOwn(scripts, command)) return [];
  const target = command === 'exec' ? rest : [command, ...rest];
  const calls = toolCalls(target);
  if (command !== 'exec' && !calls.length) return affected ? [`TOOL_NOT_EVALUATED:pnpm ${command}`] : [];
  return calls.flatMap(call => callFindings(call, scripts, affected));
}

function callFindings({ tool, args }, scripts, affected) {
  if (tool === 'pnpm') return pnpmFindings(args, scripts, affected);
  if (!affected) return [];
  if (tool === 'ng') { const command = args.find(arg => !arg.startsWith('-')); return EVALUATED_NG_COMMANDS.includes(command) ? [] : [`TOOL_NOT_EVALUATED:ng ${command ?? ''}`.trim()]; }
  return [`TOOL_NOT_EVALUATED:${tool}`];
}

const variableFindings = pairs => pairs.filter(([name, value]) => {
  if (!/^p?npm_config_/i.test(name)) return false;
  const key = name.replace(/^p?npm_config_/i, '').toLowerCase().replace(/_(\w)/g, (_, letter) => letter.toUpperCase());
  return !PNPM_ENV.includes(key) && !(Object.hasOwn(INSTALL_SETTINGS, key) && INSTALL_SETTINGS[key] === value);
}).map(([name]) => `PNPM_ENV_NOT_EVALUATED:${name}`);
const assignment = word => { const at = word.indexOf('='); return at < 0 ? [word, ''] : [word.slice(0, at), word.slice(at + 1)]; };

/** `state`: `absent` (sin tar), `corrected` (solo versiones corregidas) o `affected`. `findings`: vacio si las condiciones evaluadas se mantienen. */
export function evaluateTarExposure(sources, evaluatedChain = EVALUATED_CHAIN) {
  const findings = []; const add = (where, codes) => { for (const code of codes) findings.push(`${where}: ${code}`); };
  const graph = parseLockGraph(sources.lockfile); const { scripts = {} } = sources.packageJson;
  const tars = [...graph.edges.keys()].filter(key => nameOf(key) === 'tar');
  const affectedTars = tars.filter(key => isAffectedTar(versionOf(key))); const affected = affectedTars.length > 0;

  // 1. Dependencias: `tar` (cualquier version) nunca en el arbol productivo; la cadena hacia un `tar` afectado es la evaluada.
  const lock = 'frontend/pnpm-lock.yaml';
  add(lock, [...reachable(graph.edges, graph.production)].filter(key => nameOf(key) === 'tar').map(key => `TAR_IN_PRODUCTION_DEPENDENCIES:${bare(key)}`));
  const chain = affected ? chainTo(graph, affectedTars) : [];
  add(lock, chain.filter(edge => !evaluatedChain.includes(edge)).map(edge => `CHAIN_NOT_EVALUATED:${edge}`));
  add(lock, [...graph.edges.keys()].filter(key => Object.hasOwn(VERSION_FLOORS, nameOf(key)) && isBelow(versionOf(key), VERSION_FLOORS[nameOf(key)])).map(key => `VERSION_BELOW_FLOOR:${bare(key)}`));
  for (const [key, node] of Object.entries(graph.packages)) {
    if (!/^\{integrity: sha512-[A-Za-z0-9+/]{86}==\}$/.test(node.resolution ?? '')) add(lock, [`PACKAGE_WITHOUT_REGISTRY_INTEGRITY:${key}`]);
    if (/\btar\b/.test(JSON.stringify(node.bundledDependencies ?? ''))) add(lock, [`TAR_BUNDLED:${key}`]);
  }

  // 2. Restricciones de instalacion y de scripts de dependencias.
  const workspace = parseMaps(sources.workspace); const config = 'frontend/pnpm-workspace.yaml';
  for (const [key, value] of Object.entries(INSTALL_SETTINGS)) if (workspace[key] !== value) add(config, [`INSTALL_SETTING_RELAXED:${key}`]);
  add(config, Object.keys(workspace).filter(key => !Object.hasOwn(INSTALL_SETTINGS, key) && !['allowBuilds', 'overrides'].includes(key)).map(key => `INSTALL_SETTING_NOT_EVALUATED:${key}`));
  if (typeof workspace.allowBuilds !== 'object') add(config, ['INSTALL_SETTING_RELAXED:allowBuilds']);
  else add(config, Object.entries(workspace.allowBuilds).filter(([, value]) => value !== 'false').map(([key]) => `BUILD_SCRIPT_ALLOWED:${key}`));
  add('frontend/package.json', Object.keys(scripts).filter(name => /^(?:pre|post)?(?:install|prepare)$|^prepublish$/.test(name)).map(name => `INSTALL_LIFECYCLE_SCRIPT:${name}`));
  if (Object.hasOwn(sources.packageJson, 'pnpm')) add('frontend/package.json', ['INSTALL_SETTING_NOT_EVALUATED:pnpm']);

  // 3. Imagen productiva: solo la salida estatica del navegador sale de la etapa de compilacion, que corre sin red.
  const image = 'frontend/Dockerfile'; const stages = dockerStages(sources.dockerfiles[image]);
  try { validateProductionDockerfile(sources.dockerfiles[image]); } catch (error) { add(image, [error.message]); }
  for (const stage of new Set([stages.find(({ name }) => name === 'production'), stages.at(-1)])) {
    for (const { op, rest } of stage?.steps ?? []) {
      if (/^(?:COPY|ADD)$/.test(op) && /--from=/.test(rest) && !new RegExp(`^--from=build ${BROWSER_OUTPUT} \\S+$`).test(rest)) add(image, ['IMAGE_COPIES_BEYOND_BROWSER_OUTPUT']);
      if (op === 'RUN' && execForm(rest).flatMap(toolCalls).length) add(image, ['IMAGE_RUNS_PACKAGE_TOOL']);
    }
  }
  const builds = stages.flatMap(stage => stage.steps).filter(({ op, rest }) => op === 'RUN' && execForm(rest).flatMap(toolCalls).some(({ tool, args }) => tool === 'pnpm' && args.join(' ').startsWith('run build')));
  if (builds.length !== 1 || !/^(?:--\S+\s+)*--network=none\s/.test(builds[0].rest)) add(image, ['BUILD_WITH_NETWORK']);

  // 4. Ordenes: instalacion congelada siempre; herramientas no evaluadas solo mientras haya un `tar` afectado.
  const commands = (where, list) => { add(where, list.flatMap(toolCalls).flatMap(call => callFindings(call, scripts, affected))); add(where, variableFindings(list.flat().map(assignment))); };
  for (const [name, body] of Object.entries(scripts)) commands(`frontend/package.json#${name}`, shellCommands(body));
  for (const [path, text] of Object.entries(sources.dockerfiles)) for (const { op, rest } of dockerStages(text).flatMap(stage => stage.steps)) {
    if (/^(?:RUN|CMD|ENTRYPOINT)$/.test(op)) commands(path, execForm(rest)); else if (/^(?:ENV|ARG)$/.test(op)) commands(path, shellCommands(rest));
  }
  for (const [path, text] of Object.entries(sources.workflows)) {
    commands(path, workflowScripts(text).flatMap(shellCommands));
    add(path, variableFindings([...text.matchAll(/^\s+['"]?(p?npm_config_\w+)['"]?\s*:\s*['"]?([^'"\s]*)/gim)].map(match => [match[1], match[2]])));
  }
  for (const [path, text] of Object.entries(sources.shell)) commands(path, shellCommands(text));
  for (const [path, text] of Object.entries(sources.scripts)) {
    const usage = scriptUsage(path, text);
    add(path, [...usage.calls.flatMap(call => callFindings(call, scripts, affected)), ...variableFindings(usage.variables)]);
    if (affected) add(path, usage.modules.filter(name => TOOL_MODULES.some(tool => name === tool || name.startsWith(`${tool}/`))).map(name => `TOOL_MODULE_IMPORTED:${name}`));
  }
  return { state: affected ? 'affected' : tars.length ? 'corrected' : 'absent', versions: tars.map(bare), chain, findings: [...new Set(findings)] };
}
