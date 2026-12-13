import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// SEC-HEADERS-1. Verificadores de la politica de cabeceras de seguridad de la SPA y de la API.
//
// - La fuente canonica de la politica de la SPA es `frontend/nginx-security-headers.conf` (la usa Nginx, la lee el servidor
//   estatico del gate focal y la comprueba este modulo). Aqui NO hay una segunda politica: hay el ORACULO aprobado (una tabla
//   escrita a mano) contra el que se compara. Debilitar o ampliar la politica exige editar los dos en el mismo cambio, de
//   modo que cada cambio es una decision explicita y revisable (igual que los inventarios focales).
// - Todo error es un codigo `SEC_HEADERS_*` sin datos: no se vuelca el contenido de ningun archivo.

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SNIPPET_PATH = join(FRONTEND, 'nginx-security-headers.conf');
export const NGINX_CONF_PATH = join(FRONTEND, 'nginx.conf');
export const DOCKERFILE_PATH = join(FRONTEND, 'Dockerfile');
export const ANGULAR_JSON_PATH = join(FRONTEND, 'angular.json');

export const SNIPPET_IMAGE_PATH = '/etc/nginx/inktoy/security-headers.conf';
export const PDF_LOGO_PATH = join(FRONTEND, 'src', 'assets', 'images', 'brand', 'logo-inktoy-pdf.png');
export const BRAND_LOGO_PATH = join(FRONTEND, 'src', 'assets', 'images', 'brand', 'logo-inktoy.png');

/** Politica CSP aprobada de la SPA: directiva -> fuentes (orden irrelevante). Ninguna otra directiva esta permitida. */
export const SPA_CSP_POLICY = Object.freeze({
  'default-src': ["'none'"],
  'script-src': ["'self'"],
  'script-src-attr': ["'none'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'"],
  'font-src': ["'self'"],
  'connect-src': ["'self'", 'blob:'],
  'frame-src': ['blob:'],
  'worker-src': ["'none'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
});

/** Resto de cabeceras de la SPA (nombre en minusculas -> valor exacto). */
export const SPA_OTHER_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=()',
});

/** Politica de API: sin HTML, scripts, formularios ni base. */
export const API_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const API_OTHER_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'same-origin',
});

/** Cabeceras que esta fase NO emite a proposito. HSTS lo emite el perimetro que termina TLS (PREPROD-GATE-1). */
export const FORBIDDEN_RESPONSE_HEADERS = Object.freeze(['strict-transport-security', 'content-security-policy-report-only', 'x-powered-by']);

// `worker-src` es `'none'`: un worker es ejecucion de script, asi que cualquier fuente peligrosa (incluido `blob:`) se rechaza aqui.
const SCRIPT_LIKE = ['default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'worker-src', 'object-src'];
const DANGEROUS_SOURCES = ["'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'", "'unsafe-hashes'", "'strict-dynamic'", '*', 'http:', 'https:', 'data:', 'blob:', 'filesystem:', 'ws:', 'wss:'];

const fail = code => { throw new Error(code); };
const sameSet = (left, right) => left.length === right.length && [...left].sort().every((value, index) => value === [...right].sort()[index]);

// --- CSP -------------------------------------------------------------------------------------------------------------

/** Analiza una CSP. Rechaza directivas duplicadas (el navegador ignora la segunda: una "correccion" posterior no valdria). */
export function parseCsp(value) {
  if (typeof value !== 'string' || value.trim() === '') fail('SEC_HEADERS_CSP_EMPTY');
  const directives = new Map();
  for (const part of value.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const name = tokens[0].toLowerCase();
    if (!/^[a-z-]+$/.test(name)) fail('SEC_HEADERS_CSP_DIRECTIVE_NAME');
    if (directives.has(name)) fail('SEC_HEADERS_CSP_DUPLICATE_DIRECTIVE');
    directives.set(name, tokens.slice(1));
  }
  return directives;
}

/** La CSP de la SPA debe ser EXACTAMENTE la aprobada: ni una directiva mas, ni menos, ni una fuente distinta. */
export function assertSpaCsp(value) {
  const parsed = parseCsp(value);
  for (const name of SCRIPT_LIKE) {
    for (const source of parsed.get(name) ?? []) {
      // `blob:` solo se admite en connect-src y frame-src (verificado abajo); `'unsafe-inline'` solo en style-src; ningun worker.
      if (DANGEROUS_SOURCES.includes(source.toLowerCase())) fail('SEC_HEADERS_CSP_DANGEROUS_SCRIPT_SOURCE');
    }
  }
  for (const source of parsed.get('style-src') ?? []) if (/^'unsafe-(eval|hashes)'$|^\*$/.test(source)) fail('SEC_HEADERS_CSP_DANGEROUS_STYLE_SOURCE');
  if (!sameSet([...parsed.keys()], Object.keys(SPA_CSP_POLICY))) fail('SEC_HEADERS_CSP_DIRECTIVE_SET');
  for (const [name, sources] of Object.entries(SPA_CSP_POLICY)) {
    if (!sameSet(parsed.get(name), sources)) fail('SEC_HEADERS_CSP_DIRECTIVE_VALUE');
  }
  return parsed;
}

export function assertApiCsp(value) {
  const parsed = parseCsp(value);
  const expected = parseCsp(API_CSP);
  if (!sameSet([...parsed.keys()], [...expected.keys()])) fail('SEC_HEADERS_API_CSP_DIRECTIVE_SET');
  for (const [name, sources] of expected) if (!sameSet(parsed.get(name), sources)) fail('SEC_HEADERS_API_CSP_DIRECTIVE_VALUE');
}

// --- Snippet canonico ------------------------------------------------------------------------------------------------

/** Lee un snippet de solo `add_header <Nombre> "<valor>" always;` y devuelve la lista ordenada. Cualquier otra linea falla. */
export function parseSnippet(text) {
  const headers = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = /^add_header\s+([A-Za-z][A-Za-z0-9-]*)\s+"([^"]*)"\s+always;$/.exec(line);
    if (!match) fail('SEC_HEADERS_SNIPPET_LINE');
    headers.push({ name: match[1], value: match[2] });
  }
  return headers;
}

/** Valida el snippet y devuelve las cabeceras (nombre en minusculas -> valor). */
export function validateSnippet(text) {
  const headers = parseSnippet(text);
  const byName = new Map();
  for (const { name, value } of headers) {
    const key = name.toLowerCase();
    if (byName.has(key)) fail('SEC_HEADERS_SNIPPET_DUPLICATE_HEADER');
    byName.set(key, value);
  }
  const expected = ['content-security-policy', ...Object.keys(SPA_OTHER_HEADERS)];
  if (!sameSet([...byName.keys()], expected)) fail('SEC_HEADERS_SNIPPET_HEADER_SET');
  assertSpaCsp(byName.get('content-security-policy'));
  for (const [key, value] of Object.entries(SPA_OTHER_HEADERS)) if (byName.get(key) !== value) fail('SEC_HEADERS_SNIPPET_HEADER_VALUE');
  return byName;
}

/** Cabeceras de la SPA tal como las sirve el gate focal (leidas del snippet canonico, validadas). */
export function readSpaHeaders(path = SNIPPET_PATH) {
  return validateSnippet(readFileSync(path, 'utf8'));
}

// --- Analizador minimo de nginx.conf ---------------------------------------------------------------------------------

/** Analiza la sintaxis de Nginx que usa este repositorio: directivas con argumentos (con comillas) y bloques anidados. */
export function parseNginx(text) {
  let i = 0;
  const n = text.length;
  const skip = () => {
    while (i < n) {
      if (/\s/.test(text[i])) i++;
      else if (text[i] === '#') while (i < n && text[i] !== '\n') i++;
      else break;
    }
  };
  const word = () => {
    const c = text[i];
    if (c === '"' || c === "'") {
      i++;
      let s = '';
      while (i < n && text[i] !== c) s += text[i++];
      if (i >= n) fail('SEC_HEADERS_NGINX_UNTERMINATED_QUOTE');
      i++;
      return s;
    }
    let s = '';
    while (i < n && !/[\s;{}]/.test(text[i])) s += text[i++];
    return s;
  };
  const block = top => {
    const nodes = [];
    for (;;) {
      skip();
      if (i >= n) { if (!top) fail('SEC_HEADERS_NGINX_UNBALANCED'); return nodes; }
      if (text[i] === '}') { if (top) fail('SEC_HEADERS_NGINX_UNBALANCED'); i++; return nodes; }
      const args = [];
      for (;;) {
        skip();
        if (i >= n) fail('SEC_HEADERS_NGINX_UNEXPECTED_END');
        if (text[i] === ';') { i++; nodes.push({ name: args[0], args: args.slice(1) }); break; }
        if (text[i] === '{') { i++; nodes.push({ name: args[0], args: args.slice(1), children: block(false) }); break; }
        if (text[i] === '}') fail('SEC_HEADERS_NGINX_MISSING_SEMICOLON');
        args.push(word());
      }
    }
  };
  return block(true);
}

const all = (nodes, name) => nodes.filter(node => node.name === name);
const only = (nodes, name, code) => { const found = all(nodes, name); if (found.length !== 1) fail(code); return found[0]; };
const walk = (nodes, visit) => { for (const node of nodes) { visit(node); if (node.children) walk(node.children, visit); } };
const header = (name, value) => ({ name, value });
const addHeaders = nodes => all(nodes, 'add_header').map(node => {
  if (node.args.length !== 3 || node.args[2] !== 'always') fail('SEC_HEADERS_NGINX_ADD_HEADER_ALWAYS');
  return header(node.args[0].toLowerCase(), node.args[1]);
});
const includesSnippet = nodes => all(nodes, 'include').some(node => node.args.length === 1 && node.args[0] === SNIPPET_IMAGE_PATH);

/**
 * Comprueba la estructura de nginx.conf que garantiza las cabeceras: herencia de `add_header` explicita en cada ubicacion,
 * politica de API sin duplicados, ninguna dependencia de `add_header_inherit` ni de timeouts propios (el QA los acota con un
 * archivo http-level aparte, sin tocar la configuracion productiva).
 */
export function validateNginxConf(text) {
  const tree = parseNginx(text);
  const forbidden = ['add_header_inherit', 'proxy_read_timeout', 'proxy_connect_timeout', 'proxy_send_timeout', 'error_page', 'proxy_intercept_errors', 'more_set_headers', 'proxy_ignore_headers', 'proxy_pass_header'];
  walk(tree, node => {
    if (forbidden.includes(node.name)) fail('SEC_HEADERS_NGINX_FORBIDDEN_DIRECTIVE');
    if (node.name === 'add_header' && /^strict-transport-security$/i.test(node.args[0] ?? '')) fail('SEC_HEADERS_NGINX_HSTS_NOT_THIS_LAYER');
    if (node.name === 'sub_filter') fail('SEC_HEADERS_NGINX_NONCE_NOT_APPROVED');
  });

  // map: no-store solo si el backend no envio Cache-Control.
  const map = only(tree, 'map', 'SEC_HEADERS_NGINX_MAP');
  if (map.args.join(' ') !== '$upstream_http_cache_control $inktoy_api_cache_control') fail('SEC_HEADERS_NGINX_MAP');
  const rules = map.children.map(rule => [rule.name, ...rule.args].join('|'));
  if (!sameSet(rules, ['default|', '|no-store'])) fail('SEC_HEADERS_NGINX_MAP_RULES');

  const server = only(tree, 'server', 'SEC_HEADERS_NGINX_SERVER');
  const serverBlock = server.children;
  const tokens = only(serverBlock, 'server_tokens', 'SEC_HEADERS_NGINX_SERVER_TOKENS');
  if (tokens.args.join(' ') !== 'off') fail('SEC_HEADERS_NGINX_SERVER_TOKENS');
  if (all(serverBlock, 'add_header').length !== 0) fail('SEC_HEADERS_NGINX_SERVER_LEVEL_ADD_HEADER');
  if (!includesSnippet(serverBlock)) fail('SEC_HEADERS_NGINX_SERVER_SNIPPET');

  const locations = serverBlock.filter(node => node.name === 'location');
  const byPattern = new Map(locations.map(node => [node.args.join(' '), node]));
  if (!sameSet([...byPattern.keys()], ['/api/', '= /index.html', '/'])) fail('SEC_HEADERS_NGINX_LOCATION_SET');

  // `location /` NO declara cabeceras: hereda las del servidor (snippet). Declarar una sola anula la herencia completa.
  const root = byPattern.get('/').children;
  if (all(root, 'add_header').length !== 0 || all(root, 'include').length !== 0) fail('SEC_HEADERS_NGINX_ROOT_LOCATION_HEADERS');
  const tryFiles = only(root, 'try_files', 'SEC_HEADERS_NGINX_TRY_FILES');
  if (tryFiles.args.join(' ') !== '$uri $uri/ /index.html') fail('SEC_HEADERS_NGINX_TRY_FILES');

  // `= /index.html`: snippet completo + Cache-Control: no-cache (un add_header propio anula la herencia).
  const index = byPattern.get('= /index.html').children;
  if (!includesSnippet(index)) fail('SEC_HEADERS_NGINX_INDEX_SNIPPET');
  const indexHeaders = addHeaders(index);
  if (indexHeaders.length !== 1 || indexHeaders[0].name !== 'cache-control' || indexHeaders[0].value !== 'no-cache') fail('SEC_HEADERS_NGINX_INDEX_CACHE');

  // `/api/`: politica propia, sin el snippet de la SPA; una sola autoridad por cabecera.
  const api = byPattern.get('/api/').children;
  if (includesSnippet(api)) fail('SEC_HEADERS_NGINX_API_SPA_SNIPPET');
  const apiHeaders = addHeaders(api);
  const apiByName = new Map(apiHeaders.map(({ name, value }) => [name, value]));
  if (apiByName.size !== apiHeaders.length) fail('SEC_HEADERS_NGINX_API_DUPLICATE_ADD_HEADER');
  const expectedApi = ['content-security-policy', 'cache-control', ...Object.keys(API_OTHER_HEADERS)];
  if (!sameSet([...apiByName.keys()], expectedApi)) fail('SEC_HEADERS_NGINX_API_HEADER_SET');
  assertApiCsp(apiByName.get('content-security-policy'));
  for (const [name, value] of Object.entries(API_OTHER_HEADERS)) if (apiByName.get(name) !== value) fail('SEC_HEADERS_NGINX_API_HEADER_VALUE');
  if (apiByName.get('cache-control') !== '$inktoy_api_cache_control') fail('SEC_HEADERS_NGINX_API_CACHE_CONTROL');
  // Solo se oculta la copia identica del backend de lo que Nginx reafirma; nada mas (Set-Cookie, Cache-Control, X-Inktoy-* pasan).
  const hidden = all(api, 'proxy_hide_header').map(node => node.args.join(' ').toLowerCase());
  if (!sameSet(hidden, ['x-content-type-options', 'x-frame-options'])) fail('SEC_HEADERS_NGINX_API_HIDDEN_HEADERS');

  // Controles de SEC-SESSION-1D que esta fase no puede tocar.
  const setHeaders = all(api, 'proxy_set_header').map(node => node.args.join(' '));
  for (const required of ['Host $host', 'X-Real-IP $remote_addr', 'X-Forwarded-For $remote_addr', 'X-Forwarded-Proto $scheme']) {
    if (!setHeaders.includes(required)) fail('SEC_HEADERS_NGINX_SESSION_PROXY_HEADERS');
  }
  if (setHeaders.some(value => /^X-Forwarded-For\b/.test(value) && value !== 'X-Forwarded-For $remote_addr')) fail('SEC_HEADERS_NGINX_XFF_NOT_OVERWRITTEN');
  if (only(api, 'gzip', 'SEC_HEADERS_NGINX_GZIP').args.join(' ') !== 'off') fail('SEC_HEADERS_NGINX_GZIP');
  if (only(api, 'proxy_pass', 'SEC_HEADERS_NGINX_PROXY_PASS').args.join(' ') !== 'http://backend:8080/api/') fail('SEC_HEADERS_NGINX_PROXY_PASS');
  if (only(api, 'proxy_no_cache', 'SEC_HEADERS_NGINX_PROXY_NO_CACHE').args.join(' ') !== '1' || only(api, 'proxy_cache_bypass', 'SEC_HEADERS_NGINX_PROXY_NO_CACHE').args.join(' ') !== '1') fail('SEC_HEADERS_NGINX_PROXY_NO_CACHE');
  return { serverTokensOff: true };
}

// --- Dockerfile / angular.json / index.html --------------------------------------------------------------------------

const NGINX_IMAGE = /^nginx:(\d+\.\d+\.\d+)-alpine@(sha256:[0-9a-f]{64})$/;

/** Referencia de la imagen final del Dockerfile (la ultima etapa `FROM`). Debe ser version + digest, nunca una etiqueta movil. */
export function nginxImageReference(dockerfile) {
  const froms = dockerfile.split(/\r?\n/).map(line => /^FROM\s+(\S+)(?:\s+AS\s+\S+)?\s*$/i.exec(line)?.[1]).filter(Boolean);
  const reference = froms.at(-1);
  const match = reference && NGINX_IMAGE.exec(reference);
  if (!match) fail('SEC_HEADERS_DOCKERFILE_NGINX_IMAGE_NOT_PINNED');
  return { reference, version: match[1], digest: match[2] };
}

export function validateDockerfile(text) {
  const image = nginxImageReference(text);
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  const copies = lines.filter(line => /^COPY\b/i.test(line));
  if (!copies.includes('COPY nginx.conf /etc/nginx/conf.d/default.conf')) fail('SEC_HEADERS_DOCKERFILE_NGINX_CONF');
  if (!copies.includes(`COPY nginx-security-headers.conf ${SNIPPET_IMAGE_PATH}`)) fail('SEC_HEADERS_DOCKERFILE_SNIPPET');
  // El snippet fuera de conf.d: lo de conf.d se incluye a nivel http y alcanzaria a /api/.
  if (copies.some(line => /nginx-security-headers\.conf/.test(line) && /conf\.d/.test(line))) fail('SEC_HEADERS_DOCKERFILE_SNIPPET_IN_CONF_D');
  return image;
}

export function validateAngularBuild(angularJson) {
  const config = typeof angularJson === 'string' ? JSON.parse(angularJson) : angularJson;
  const optimization = config?.projects?.['erp-pos-frontend']?.architect?.build?.configurations?.production?.optimization;
  if (!optimization || optimization === true) fail('SEC_HEADERS_ANGULAR_OPTIMIZATION');
  if (optimization.styles?.inlineCritical !== false) fail('SEC_HEADERS_ANGULAR_INLINE_CRITICAL');
  // El resto de las optimizaciones equivale a `optimization: true`.
  if (optimization.scripts !== true || optimization.styles?.minify !== true || optimization.styles?.removeSpecialComments !== true || optimization.fonts !== true) fail('SEC_HEADERS_ANGULAR_OPTIMIZATION_REST');
}

/**
 * El `index.html` generado debe ser compatible con `script-src 'self'; script-src-attr 'none'`: ni CSS critico incrustado, ni
 * manejadores en atributos, ni scripts en linea, ni `javascript:`; solo scripts externos propios.
 */
export function validateBuiltIndexHtml(html) {
  if (/<style[\s>]/i.test(html)) fail('SEC_HEADERS_INDEX_INLINE_STYLE');
  if (/\son[a-z]+\s*=/i.test(html)) fail('SEC_HEADERS_INDEX_INLINE_HANDLER');
  if (/javascript:/i.test(html)) fail('SEC_HEADERS_INDEX_JAVASCRIPT_URL');
  for (const script of html.matchAll(/<script\b([^>]*)>/gi)) {
    if (!/\ssrc="[^":]*"/i.test(script[1]) || /\ssrc="(?:https?:)?\/\//i.test(script[1])) fail('SEC_HEADERS_INDEX_SCRIPT_NOT_SELF');
  }
  if (!/<link rel="stylesheet" href="styles-[A-Z0-9]+\.css">/.test(html)) fail('SEC_HEADERS_INDEX_GLOBAL_STYLESHEET');
  if (/<script\b[^>]*>\s*\S/i.test(html.replace(/<script\b[^>]*\bsrc=[^>]*><\/script>/gi, ''))) fail('SEC_HEADERS_INDEX_INLINE_SCRIPT');
}

// --- Respuestas HTTP -------------------------------------------------------------------------------------------------

const countOf = (headers, name) => headers.filter(entry => entry.name.toLowerCase() === name).length;
const valueOf = (headers, name) => headers.find(entry => entry.name.toLowerCase() === name)?.value;

/** `headers`: lista cruda `[{name, value}]` (conserva duplicados). Cada cabecera de seguridad aparece UNA vez con su valor exacto. */
export function assertSpaResponseHeaders(headers) {
  if (countOf(headers, 'content-security-policy') !== 1) fail('SEC_HEADERS_RESPONSE_CSP_COUNT');
  assertSpaCsp(valueOf(headers, 'content-security-policy'));
  for (const [name, value] of Object.entries(SPA_OTHER_HEADERS)) {
    if (countOf(headers, name) !== 1) fail('SEC_HEADERS_RESPONSE_HEADER_COUNT');
    if (valueOf(headers, name) !== value) fail('SEC_HEADERS_RESPONSE_HEADER_VALUE');
  }
  for (const name of [...FORBIDDEN_RESPONSE_HEADERS, 'x-xss-protection']) if (countOf(headers, name) !== 0) fail('SEC_HEADERS_RESPONSE_FORBIDDEN_HEADER');
}

/** Respuesta de `/api/**`: politica de API, una sola copia de cada cabecera; `Cache-Control` unico (el del backend o `no-store`). */
export function assertApiResponseHeaders(headers, { cacheControl } = {}) {
  if (countOf(headers, 'content-security-policy') !== 1) fail('SEC_HEADERS_RESPONSE_CSP_COUNT');
  assertApiCsp(valueOf(headers, 'content-security-policy'));
  for (const [name, value] of Object.entries(API_OTHER_HEADERS)) {
    if (countOf(headers, name) !== 1) fail('SEC_HEADERS_RESPONSE_HEADER_COUNT');
    if (valueOf(headers, name) !== value) fail('SEC_HEADERS_RESPONSE_HEADER_VALUE');
  }
  if (countOf(headers, 'permissions-policy') !== 0) fail('SEC_HEADERS_RESPONSE_API_PERMISSIONS_POLICY');
  // Spring Security emite `X-XSS-Protection: 0` (desactiva el filtro heredado de los navegadores; no es una proteccion). Es el
  // unico valor admitido: cualquier otro reactivaria un filtro con fallos conocidos. Nginx no lo emite ni lo oculta.
  if (countOf(headers, 'x-xss-protection') > 1 || (countOf(headers, 'x-xss-protection') === 1 && valueOf(headers, 'x-xss-protection') !== '0')) fail('SEC_HEADERS_RESPONSE_XSS_PROTECTION');
  if (countOf(headers, 'cache-control') !== 1) fail('SEC_HEADERS_RESPONSE_CACHE_CONTROL_COUNT');
  if (cacheControl !== undefined && valueOf(headers, 'cache-control') !== cacheControl) fail('SEC_HEADERS_RESPONSE_CACHE_CONTROL_VALUE');
  for (const name of FORBIDDEN_RESPONSE_HEADERS) if (countOf(headers, name) !== 0) fail('SEC_HEADERS_RESPONSE_FORBIDDEN_HEADER');
}

export function assertServerHeaderHidesVersion(headers) {
  const server = valueOf(headers, 'server');
  if (countOf(headers, 'server') !== 1 || server !== 'nginx') fail('SEC_HEADERS_RESPONSE_SERVER_VERSION');
}

// --- Logo del PDF y PDF de la nota interna ---------------------------------------------------------------------------
// pdfkit (dentro de pdfmake) decodifica los pixeles de un PNG con canal alfa o con transparencia en un Worker creado desde un
// Blob (fflate asincrono). `worker-src 'none'` lo prohibe y la nota quedaria generando sin fin. Un PNG RGB o en grises, sin alfa,
// sin tRNS y sin entrelazado se incrusta sin decodificar; un JPEG tambien. Estos verificadores fijan esa condicion.

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Lee la cabecera y la lista de bloques de un PNG (sin decodificar pixeles). */
export function readPngHeader(bytes) {
  const buffer = Buffer.from(bytes);
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) fail('SEC_HEADERS_PNG_SIGNATURE');
  const chunks = [];
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    chunks.push(type);
    offset += 12 + length;
    if (type === 'IEND') break;
  }
  if (chunks[0] !== 'IHDR' || chunks.at(-1) !== 'IEND' || offset !== buffer.length) fail('SEC_HEADERS_PNG_STRUCTURE');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), depth: buffer[24], colorType: buffer[25], interlace: buffer[28], chunks };
}

/** El PNG de un PDF no debe necesitar decodificar pixeles: RGB (2) o grises (0), 8 bits, sin tRNS y sin entrelazado. */
export function validateOpaquePng(bytes, { width, height } = {}) {
  const png = readPngHeader(bytes);
  if (png.colorType !== 2 && png.colorType !== 0) fail('SEC_HEADERS_PNG_HAS_ALPHA_OR_PALETTE');
  if (png.depth !== 8) fail('SEC_HEADERS_PNG_DEPTH');
  if (png.chunks.includes('tRNS')) fail('SEC_HEADERS_PNG_TRANSPARENCY');
  if (png.interlace !== 0) fail('SEC_HEADERS_PNG_INTERLACED');
  if (width !== undefined && (png.width !== width || png.height !== height)) fail('SEC_HEADERS_PNG_DIMENSIONS');
  return png;
}

/** El logo del PDF es la copia sin alfa del logo oficial: mismas dimensiones y sin canal alfa ni transparencia. */
export function validatePdfLogoAsset(pdfLogoBytes, brandLogoBytes) {
  const brand = readPngHeader(brandLogoBytes);
  return validateOpaquePng(pdfLogoBytes, { width: brand.width, height: brand.height });
}

export { inspectPdf, assertNotePdf, NOTE_PDF_PROFILES } from './pdf-inspect.cjs';

/** Carga las fuentes del repositorio para los verificadores de integracion. */
export function loadRepositorySources() {
  const read = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n'); // el arbol de trabajo puede estar en CRLF
  return {
    snippet: read(SNIPPET_PATH), nginxConf: read(NGINX_CONF_PATH), dockerfile: read(DOCKERFILE_PATH), angularJson: read(ANGULAR_JSON_PATH),
    pdfLogo: readFileSync(PDF_LOGO_PATH), brandLogo: readFileSync(BRAND_LOGO_PATH),
  };
}
