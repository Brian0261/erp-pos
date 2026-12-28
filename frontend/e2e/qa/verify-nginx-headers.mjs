#!/usr/bin/env node
// SEC-HEADERS-1. Verificacion HTTP de las cabeceras de seguridad con el Nginx REAL de la imagen del frontend.
//
// Modo por defecto (efimero): arranca la imagen oficial de Nginx fijada en `frontend/Dockerfile` (version + digest) con la
// configuracion REAL del repositorio (`nginx.conf`, snippet canonico de cabeceras) y el build de produccion, mas un backend
// SINTETICO (otro Nginx de la misma imagen que comparte la red del primero) con respuestas enlatadas. No usa `docker compose`,
// no lee `.env`, no toca ninguna base ni backend real: todo es sintetico, vive en contenedores con nombre unico, publica un
// unico puerto en 127.0.0.1 y solo borra lo que creo. Los timeouts de proxy se acotan con un archivo http-level SOLO de QA
// (la configuracion productiva no define ninguno: lo verifica `validateNginxConf`).
//
// `--base-url <url>` (modo restringido): GET/HEAD de solo lectura contra una pila local ya levantada. El destino solo puede ser
// un literal de loopback en su forma canonica (`http://127.x.y.z[:puerto]` o `http://[::1][:puerto]`, sin credenciales, ruta,
// consulta ni fragmento); no hay ninguna excepcion ni bandera que admita otro host (ni staging, ni produccion, ni una IP privada),
// no se resuelve ningun nombre, no se sigue ninguna redireccion y el cliente rechaza cualquier metodo distinto de GET y HEAD.
// El runner no negocia TLS: un destino https se rechaza (se revisa en PREPROD-GATE-1, contra el perimetro real).
//
// Evidencia (opcional) `--out <dir>`: JSON con la matriz de respuestas observada. Datos sinteticos: sin cookies reales, sin
// tokens, sin cuerpos.
//
// Uso:  node e2e/qa/verify-nginx-headers.mjs [--dist <dir>] [--out <dir>]
//       node e2e/qa/verify-nginx-headers.mjs --base-url http://127.0.0.1:8080
// Codigos de salida: 0 todo PASS; 1 una verificacion fallo; 2 precondicion incumplida (BLOCKED).

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  API_CSP,
  NGINX_CONF_PATH,
  SNIPPET_PATH,
  assertApiResponseHeaders,
  assertServerHeaderHidesVersion,
  assertSpaResponseHeaders,
  loadRepositorySources,
  validateAngularBuild,
  validateBuiltIndexHtml,
  validateDockerfile,
  validateNginxConf,
  validatePdfLogoAsset,
  validateSnippet,
} from './security-headers.mjs';

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DEFAULT_DIST = join(FRONTEND, 'dist', 'erp-pos-frontend', 'browser');

export class Blocked extends Error {}
const blocked = code => { throw new Blocked(code); };

// --- Argumentos ------------------------------------------------------------------------------------------------------

export function parseArgs(argv) {
  const options = { dist: DEFAULT_DIST, out: undefined, baseUrl: undefined };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = () => { if (i + 1 >= argv.length) blocked('NGINX_HEADERS_ARGUMENT_MISSING'); return argv[++i]; };
    if (flag === '--dist') options.dist = resolve(value());
    else if (flag === '--out') options.out = resolve(value());
    else if (flag === '--base-url') options.baseUrl = value();
    else blocked('NGINX_HEADERS_ARGUMENT_UNKNOWN');
  }
  return options;
}

// --- Destino del modo restringido ------------------------------------------------------------------------------------

const LOOPBACK_IPV4 = /^127(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

/**
 * Valida el destino de `--base-url` y devuelve `{ host, port, readOnly: true }`. Solo se admite el literal de loopback en forma
 * canonica: no se resuelve ningun nombre (ni `localhost`), no hay lista de excepciones y toda forma alternativa de una direccion
 * (decimal, octal, hexadecimal, abreviada, IPv4 mapeada, IPv6 larga, mayusculas) se rechaza en vez de normalizarse. El texto se valida
 * ANTES de construir ninguna URL, de modo que ningun analizador pueda reinterpretarlo.
 */
export function resolveBaseUrlTarget(input) {
  if (typeof input !== 'string' || input.length === 0 || input.length > 64) blocked('NGINX_HEADERS_BASE_URL_INVALID');
  if (/[^\x21-\x7e]|\\/.test(input)) blocked('NGINX_HEADERS_BASE_URL_AMBIGUOUS'); // espacios, controles, no ASCII y barra invertida
  if (input.includes('@')) blocked('NGINX_HEADERS_BASE_URL_CREDENTIALS');
  if (/[%?#]/.test(input)) blocked('NGINX_HEADERS_BASE_URL_AMBIGUOUS');
  const parts = /^(https?):\/\/(\[[^\]/]*\]|[^/:]*)(?::([^/]*))?\/?$/.exec(input);
  if (!parts) blocked('NGINX_HEADERS_BASE_URL_INVALID'); // esquema no admitido o ruta
  const [, scheme, authority, portText] = parts;
  if (!LOOPBACK_IPV4.test(authority) && authority !== '[::1]') blocked('NGINX_HEADERS_BASE_URL_NOT_AUTHORIZED');
  if (portText !== undefined && !/^[1-9]\d{0,4}$/.test(portText)) blocked('NGINX_HEADERS_BASE_URL_INVALID');
  const port = portText === undefined ? 80 : Number(portText);
  if (port > 65_535) blocked('NGINX_HEADERS_BASE_URL_INVALID');
  if (scheme === 'https') blocked('NGINX_HEADERS_BASE_URL_HTTPS_UNSUPPORTED'); // el runner no negocia TLS: PREPROD-GATE-1
  return { host: authority === '[::1]' ? '::1' : authority, port, readOnly: true };
}

// --- Cliente HTTP crudo (conserva cabeceras duplicadas) --------------------------------------------------------------

export function rawRequest({ host, port, method = 'GET', path = '/', headers = {}, declaredLength, body, timeoutMs = 10_000, readOnly = false }) {
  return new Promise((resolveRequest, rejectRequest) => {
    // Un destino restringido solo admite lecturas; http.request no sigue redirecciones, de modo que nunca sale del destino validado.
    if (readOnly && method !== 'GET' && method !== 'HEAD') { rejectRequest(new Error('NGINX_HEADERS_READ_ONLY_TARGET')); return; }
    const started = Date.now();
    const outgoing = { Connection: 'close', ...headers };
    if (declaredLength !== undefined) outgoing['Content-Length'] = String(declaredLength);
    else if (body !== undefined) outgoing['Content-Length'] = String(Buffer.byteLength(body));
    const request = http.request({ host, port, method, path, headers: outgoing, agent: false, timeout: timeoutMs }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      const finish = () => {
        const list = [];
        for (let i = 0; i < response.rawHeaders.length; i += 2) list.push({ name: response.rawHeaders[i], value: response.rawHeaders[i + 1] });
        resolveRequest({ status: response.statusCode, headers: list, body: Buffer.concat(chunks), elapsedMs: Date.now() - started });
        request.destroy();
      };
      response.on('end', finish);
      // Un 413 prematuro cierra la conexion sin leer el cuerpo declarado: la respuesta ya esta completa.
      response.on('close', () => { if (!response.complete) finish(); });
    });
    request.on('timeout', () => request.destroy(new Error('NGINX_HEADERS_REQUEST_TIMEOUT')));
    request.on('error', error => { if (error.code !== 'ECONNRESET' && error.code !== 'EPIPE') rejectRequest(error); });
    if (declaredLength !== undefined) request.write(Buffer.alloc(16, 0x61)); // el servidor decide por Content-Length, sin leer mas
    else if (body !== undefined) request.end(body);
    else request.end();
  });
}

export const valueOf = (headers, name) => headers.find(entry => entry.name.toLowerCase() === name)?.value;
export const countOf = (headers, name) => headers.filter(entry => entry.name.toLowerCase() === name).length;
export const ensure = (condition, code) => { if (!condition) throw new Error(code); };

// --- Matriz de comprobaciones ----------------------------------------------------------------------------------------

export function createRecorder() {
  const rows = [];
  return {
    rows,
    async check(id, fn) {
      try {
        const evidence = await fn();
        rows.push({ id, ok: true, ...(evidence ?? {}) });
        console.log(`PASS ${id}`);
      } catch (error) {
        const code = String(error?.message ?? error).slice(0, 160);
        rows.push({ id, ok: false, code });
        console.log(`FAIL ${id}: ${code}`);
      }
    },
  };
}

export const summarize = response => ({ status: response.status, headers: response.headers.filter(entry => !/^(date|etag|last-modified|content-length|connection|accept-ranges)$/i.test(entry.name)) });

/** Comprobaciones de la SPA: validas contra Nginx real o contra una pila ya levantada (solo GET/HEAD). */
async function spaMatrix(target, recorder, { assets, api = false }) {
  const get = (path, extra = {}) => rawRequest({ ...target, path, ...extra });
  const spa = (headers) => { assertSpaResponseHeaders(headers); assertServerHeaderHidesVersion(headers); };
  const html = (id, path) => recorder.check(id, async () => {
    const response = await get(path);
    ensure(response.status === 200, 'NGINX_HEADERS_STATUS');
    spa(response.headers);
    ensure(/^text\/html/.test(valueOf(response.headers, 'content-type') ?? ''), 'NGINX_HEADERS_CONTENT_TYPE');
    ensure(countOf(response.headers, 'cache-control') === 1 && valueOf(response.headers, 'cache-control') === 'no-cache', 'NGINX_HEADERS_INDEX_CACHE_CONTROL');
    ensure(response.body.includes('<app-root'), 'NGINX_HEADERS_INDEX_BODY');
    return summarize(response);
  });
  await html('spa:GET /', '/');
  await html('spa:GET /index.html', '/index.html');
  await html('spa:GET deep route /ventas/pos', '/ventas/pos');
  await html('spa:GET deep route with query /ventas/81/nota?x=1', '/ventas/81/nota?x=1');

  for (const asset of assets) {
    await recorder.check(`spa:GET ${asset.path}`, async () => {
      const response = await get(asset.path);
      ensure(response.status === 200, 'NGINX_HEADERS_STATUS');
      spa(response.headers);
      ensure(asset.type.test(valueOf(response.headers, 'content-type') ?? ''), 'NGINX_HEADERS_CONTENT_TYPE');
      // Los recursos versionados conservan la politica de cache del servidor estatico: la SPA no fuerza no-store en ellos.
      ensure(!/no-store/i.test(valueOf(response.headers, 'cache-control') ?? ''), 'NGINX_HEADERS_ASSET_FORCED_NO_STORE');
      return summarize(response);
    });
  }
  await recorder.check('spa:GET the opaque PDF logo is served as PNG without alpha (pdfkit needs no Worker under worker-src none)', async () => {
    const [pdfLogo, brandLogo] = [await get('/assets/images/brand/logo-inktoy-pdf.png'), await get('/assets/images/brand/logo-inktoy.png')];
    for (const response of [pdfLogo, brandLogo]) {
      ensure(response.status === 200 && /^image\/png/.test(valueOf(response.headers, 'content-type') ?? ''), 'NGINX_HEADERS_PDF_LOGO_SERVED');
      spa(response.headers);
    }
    validatePdfLogoAsset(pdfLogo.body, brandLogo.body);
    return summarize(pdfLogo);
  });
  for (const path of ['/', assets[0]?.path].filter(Boolean)) {
    await recorder.check(`spa:HEAD ${path} matches GET without a body`, async () => {
      const head = await get(path, { method: 'HEAD' });
      const full = await get(path);
      ensure(head.status === full.status && head.body.length === 0, 'NGINX_HEADERS_HEAD');
      spa(head.headers);
      const names = list => list.map(entry => entry.name.toLowerCase()).filter(name => !['date', 'connection'].includes(name)).sort().join(',');
      ensure(names(head.headers) === names(full.headers), 'NGINX_HEADERS_HEAD_HEADER_SET');
      return summarize(head);
    });
  }
  await recorder.check('spa:the response never contradicts itself: no CSP report-only, no HSTS, no X-Powered-By on any SPA response', async () => {
    for (const path of ['/', '/index.html', ...assets.map(asset => asset.path)]) {
      const { headers } = await get(path);
      ensure(countOf(headers, 'content-security-policy-report-only') === 0 && countOf(headers, 'strict-transport-security') === 0 && countOf(headers, 'x-powered-by') === 0, 'NGINX_HEADERS_UNEXPECTED_HEADER');
    }
  });
  await recorder.check('spa:the missing-chunk fallback still carries the SPA headers (finding: it answers 200 index.html)', async () => {
    const response = await get('/chunk-NOPE0000.js');
    spa(response.headers);
    return { ...summarize(response), observation: 'SPA fallback answers missing static files with index.html (pre-existing, out of scope)' };
  });
  if (api) {
    await recorder.check('api:GET /api/v1/health carries the API policy with a single copy of each header', async () => {
      const response = await get('/api/v1/health');
      assertApiResponseHeaders(response.headers);
      assertServerHeaderHidesVersion(response.headers);
      return summarize(response);
    });
  }
}

// --- Backend sintetico y modo efimero --------------------------------------------------------------------------------

export const STUB_CONF = `worker_processes 1;
error_log /dev/stderr warn;
pid /tmp/stub.pid;
events { worker_connections 64; }
http {
  access_log off;
  default_type application/json;
  server_tokens off;
  absolute_redirect off;
  server {
    listen 127.0.0.1:8080;
    location = /api/v1/ok {
      add_header Cache-Control "no-store" always;
      add_header X-Content-Type-Options "nosniff" always;
      add_header X-Frame-Options "DENY" always;
      add_header X-XSS-Protection "0" always;
      add_header X-Trace-Id "fixture-trace" always;
      add_header X-Inktoy-Csrf "synthetic-csrf-value" always;
      add_header Access-Control-Allow-Origin "http://erp-test.localhost:4200" always;
      add_header Vary "Origin" always;
      add_header Set-Cookie "__Host-fixture=synthetic; Path=/; Secure; HttpOnly; SameSite=Strict" always;
      return 200 '{"ok":true}';
    }
    location = /api/v1/plain { return 200 '{"plain":true}'; }
    location = /api/v1/cacheable { add_header Cache-Control "public, max-age=60" always; return 200 '{"cacheable":true}'; }
    location = /api/v1/echo {
      return 200 '{"origin":"$http_origin","site":"$http_sec_fetch_site","xff":"$http_x_forwarded_for","realip":"$http_x_real_ip","proto":"$http_x_forwarded_proto","host":"$http_host","cookie":"$http_cookie","xsrf":"$http_x_xsrf_token","binding":"$http_x_inktoy_session","ae":"$http_accept_encoding"}';
    }
    location = /api/v1/unauthorized { add_header Cache-Control "no-store" always; return 401 '{"code":"AUTH"}'; }
    location = /api/v1/forbidden { return 403 '{"code":"FORBIDDEN"}'; }
    location = /api/v1/missing { return 404 '{"code":"NOT_FOUND"}'; }
    location = /api/v1/boom { return 500 '{"code":"INTERNAL"}'; }
    location = /api/v1/redirect { return 302 /api/v1/ok; }
    location = /api/v1/hang { proxy_pass http://127.0.0.1:9099; }
  }
}
`;

// Solo QA: acota el 504 sintetico sin tocar la configuracion productiva (que no define timeouts).
export const TEST_TIMEOUTS_CONF = 'proxy_connect_timeout 2s;\nproxy_read_timeout 2s;\n';

export function docker(args, { allowFail = false, timeoutMs = 120_000 } = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  if (result.error) blocked('NGINX_HEADERS_DOCKER_UNAVAILABLE');
  if (result.status !== 0 && !allowFail) throw new Error(`NGINX_HEADERS_DOCKER_FAILED:${args[0]}`);
  return { status: result.status, out: `${result.stdout ?? ''}${result.stderr ?? ''}`.trim() };
}

export async function waitFor(check, code, attempts = 40) {
  for (let i = 0; i < attempts; i++) {
    try { if (await check()) return; } catch { /* aun no esta listo */ }
    await new Promise(done => setTimeout(done, 500));
  }
  throw new Error(code);
}

function walkFiles(root, base = root) {
  return readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const full = join(root, entry.name);
    return entry.isDirectory() ? walkFiles(full, base) : [full.slice(base.length + 1).split('\\').join('/')];
  });
}

export function discoverAssets(dist) {
  const files = walkFiles(dist);
  const first = (pattern) => files.find(file => pattern.test(file));
  const picks = [
    [first(/^main-[A-Z0-9]+\.js$/), /javascript/],
    [first(/^styles-[A-Z0-9]+\.css$/), /text\/css/],
    ['favicon.ico', /image\//],
    [first(/^assets\/.+\.(?:png|jpe?g|svg|webp)$/i), /image\//],
  ].filter(([file]) => file && files.includes(file));
  if (picks.length < 3) blocked('NGINX_HEADERS_DIST_INCOMPLETE');
  return picks.map(([file, type]) => ({ path: `/${file}`, type }));
}

async function runEphemeral(options, recorder) {
  // Precondiciones estaticas: fallan antes de tocar Docker.
  const sources = loadRepositorySources();
  validateSnippet(sources.snippet);
  validateNginxConf(sources.nginxConf);
  validateAngularBuild(sources.angularJson);
  const image = validateDockerfile(sources.dockerfile);
  if (!existsSync(join(options.dist, 'index.html'))) blocked('NGINX_HEADERS_DIST_MISSING');
  validateBuiltIndexHtml(readFileSync(join(options.dist, 'index.html'), 'utf8'));
  const assets = discoverAssets(options.dist);

  docker(['version', '--format', '{{.Server.Version}}']);
  if (docker(['image', 'inspect', image.reference], { allowFail: true }).status !== 0) {
    if (docker(['pull', '--quiet', image.reference], { allowFail: true, timeoutMs: 300_000 }).status !== 0) blocked('NGINX_HEADERS_IMAGE_UNAVAILABLE');
  }
  const repoDigests = docker(['image', 'inspect', '--format', '{{json .RepoDigests}}', image.reference]).out;
  ensure(repoDigests.includes(image.digest), 'NGINX_HEADERS_IMAGE_DIGEST');

  const prefix = `inktoy-hdr-${randomBytes(4).toString('hex')}`;
  const front = `${prefix}-front`;
  const stub = `${prefix}-stub`;
  const owned = [];
  const staging = mkdtempSync(join(tmpdir(), 'inktoy-hdr-'));
  const cleanup = () => {
    for (const name of owned.reverse()) docker(['rm', '-f', name], { allowFail: true, timeoutMs: 60_000 });
    rmSync(staging, { recursive: true, force: true });
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { cleanup(); process.exit(130); });

  try {
    // Mismo layout que el Dockerfile: conf.d/default.conf, /etc/nginx/inktoy/security-headers.conf y el build en html/.
    mkdirSync(join(staging, 'inktoy'));
    writeFileSync(join(staging, 'inktoy', 'security-headers.conf'), readFileSync(SNIPPET_PATH));
    writeFileSync(join(staging, 'zz-test-timeouts.conf'), TEST_TIMEOUTS_CONF);
    writeFileSync(join(staging, 'stub.conf'), STUB_CONF);

    docker(['create', '--name', front, '--add-host', 'backend:127.0.0.1', '-p', '127.0.0.1::80', image.reference]);
    owned.push(front);
    docker(['cp', NGINX_CONF_PATH, `${front}:/etc/nginx/conf.d/default.conf`]);
    docker(['cp', join(staging, 'inktoy'), `${front}:/etc/nginx/`]);
    docker(['cp', join(staging, 'zz-test-timeouts.conf'), `${front}:/etc/nginx/conf.d/zz-test-timeouts.conf`]);
    for (const entry of readdirSync(options.dist)) docker(['cp', join(options.dist, entry), `${front}:/usr/share/nginx/html/`]);
    docker(['start', front]);

    docker(['create', '--name', stub, '--network', `container:${front}`, '--entrypoint', 'sh', image.reference,
      '-c', "(nc -ll -p 9099 -e /bin/sleep 3600 &) ; exec nginx -c /etc/nginx/stub.conf -g 'daemon off;'"]);
    owned.push(stub);
    docker(['cp', join(staging, 'stub.conf'), `${stub}:/etc/nginx/stub.conf`]);
    docker(['start', stub]);

    const mapping = docker(['port', front, '80/tcp']).out.split(/\r?\n/)[0];
    const match = /^127\.0\.0\.1:(\d+)$/.exec(mapping);
    if (!match) blocked('NGINX_HEADERS_PORT_NOT_LOOPBACK');
    const target = { host: '127.0.0.1', port: Number(match[1]) };
    const get = (path, extra = {}) => rawRequest({ ...target, path, ...extra });
    await waitFor(async () => (await get('/index.html')).status === 200, 'NGINX_HEADERS_FRONT_NOT_READY');
    await waitFor(async () => (await get('/api/v1/ok')).status === 200, 'NGINX_HEADERS_STUB_NOT_READY');

    await recorder.check('image: the running nginx is the pinned version and the effective config is valid', async () => {
      const version = docker(['exec', front, 'nginx', '-v']).out;
      ensure(version.includes(`nginx/${image.version}`), 'NGINX_HEADERS_NGINX_VERSION');
      docker(['exec', front, 'nginx', '-t']);
      const dump = docker(['exec', front, 'nginx', '-T']).out;
      const count = needle => dump.split(needle).length - 1;
      ensure(count('include /etc/nginx/inktoy/security-headers.conf;') === 2, 'NGINX_HEADERS_EFFECTIVE_SNIPPET_INCLUDES');
      // `nginx -T` vuelca cada archivo una sola vez: el snippet aparece una vez y se incluye dos veces (servidor e index.html).
      ensure(count("script-src 'self'; script-src-attr 'none';") === 1 && count('# configuration file /etc/nginx/inktoy/security-headers.conf:') === 1, 'NGINX_HEADERS_EFFECTIVE_SPA_CSP');
      ensure(count(API_CSP) === 1, 'NGINX_HEADERS_EFFECTIVE_API_CSP');
      ensure(count('server_tokens off;') === 1 && !/^\s*(?:more_set_headers|add_header_inherit)\b/m.test(dump), 'NGINX_HEADERS_EFFECTIVE_DIRECTIVES');
      return { nginx: image.version, image: image.reference };
    });

    await spaMatrix(target, recorder, { assets });
    await spaErrors(target, recorder);
    await apiMatrix(target, recorder, { stub });
    return { image, assets };
  } finally {
    cleanup();
  }
}

/** Errores generados por Nginx FUERA de /api/: heredan la politica de la SPA y no revelan la version. */
async function spaErrors(target, recorder) {
  const get = (path, extra = {}) => rawRequest({ ...target, path, ...extra });
  const spaError = (id, path, status, extra, bodyCheck) => recorder.check(id, async () => {
    const response = await get(path, extra);
    ensure(response.status === status, `NGINX_HEADERS_STATUS:${response.status}`);
    assertSpaResponseHeaders(response.headers);
    assertServerHeaderHidesVersion(response.headers);
    ensure(!/nginx\/\d/i.test(response.body.toString('utf8')), 'NGINX_HEADERS_ERROR_PAGE_VERSION');
    bodyCheck?.(response);
    return summarize(response);
  });
  await spaError('spa-error:403 directory without index', '/assets/', 403);
  await spaError('spa-error:301 directory redirect', '/assets', 301, undefined, response => ensure(/\/assets\/$/.test(valueOf(response.headers, 'location') ?? ''), 'NGINX_HEADERS_LOCATION'));
  await spaError('spa-error:400 malformed percent-encoding', '/%zz', 400);
  await spaError('spa-error:414 oversized request line', `/${'a'.repeat(10_000)}`, 414);
  await spaError('spa-error:405 POST to a static route', '/index.html', 405, { method: 'POST', body: 'x' });
}

/** Rutas /api/**: politica de API, una sola autoridad por cabecera, errores de Nginx protegidos, contratos de sesion intactos. */
async function apiMatrix(target, recorder, { stub }) {
  const get = (path, extra = {}) => rawRequest({ ...target, path, ...extra });
  const api = (id, path, status, { cacheControl, extra, verify } = {}) => recorder.check(id, async () => {
    const response = await get(path, extra);
    ensure(response.status === status, `NGINX_HEADERS_STATUS:${response.status}`);
    assertApiResponseHeaders(response.headers, { cacheControl });
    assertServerHeaderHidesVersion(response.headers);
    ensure(!/nginx\/\d/i.test(response.body.toString('utf8')), 'NGINX_HEADERS_ERROR_PAGE_VERSION');
    verify?.(response);
    return summarize(response);
  });

  await api('api:200 backend no-store is kept exactly once and the rest of its headers pass through', '/api/v1/ok', 200, {
    cacheControl: 'no-store',
    verify: response => {
      ensure(valueOf(response.headers, 'set-cookie') === '__Host-fixture=synthetic; Path=/; Secure; HttpOnly; SameSite=Strict', 'NGINX_HEADERS_SET_COOKIE_ALTERED');
      ensure(countOf(response.headers, 'set-cookie') === 1, 'NGINX_HEADERS_SET_COOKIE_COUNT');
      ensure(valueOf(response.headers, 'x-trace-id') === 'fixture-trace' && valueOf(response.headers, 'x-inktoy-csrf') === 'synthetic-csrf-value', 'NGINX_HEADERS_BACKEND_HEADER_LOST');
      ensure(valueOf(response.headers, 'access-control-allow-origin') === 'http://erp-test.localhost:4200' && valueOf(response.headers, 'vary') === 'Origin', 'NGINX_HEADERS_CORS_HEADER_LOST');
      ensure(valueOf(response.headers, 'x-xss-protection') === '0' && countOf(response.headers, 'x-xss-protection') === 1, 'NGINX_HEADERS_XSS_PROTECTION');
      ensure(/^application\/json/.test(valueOf(response.headers, 'content-type') ?? ''), 'NGINX_HEADERS_CONTENT_TYPE');
    },
  });
  await api('api:200 Nginx adds no-store only when the backend sent no Cache-Control', '/api/v1/plain', 200, { cacheControl: 'no-store' });
  await api('api:200 a backend Cache-Control other than no-store is preserved, never replaced', '/api/v1/cacheable', 200, { cacheControl: 'public, max-age=60' });
  await api('api:401 passes through as JSON, not as an Angular HTML 200', '/api/v1/unauthorized', 401, { cacheControl: 'no-store', verify: response => ensure(response.body.toString('utf8') === '{"code":"AUTH"}', 'NGINX_HEADERS_BODY_ALTERED') });
  await api('api:403 passes through', '/api/v1/forbidden', 403, { cacheControl: 'no-store' });
  await api('api:404 passes through as JSON', '/api/v1/missing', 404, { cacheControl: 'no-store', verify: response => ensure(response.body.toString('utf8') === '{"code":"NOT_FOUND"}', 'NGINX_HEADERS_BODY_ALTERED') });
  await api('api:500 passes through as JSON', '/api/v1/boom', 500, { cacheControl: 'no-store', verify: response => ensure(response.body.toString('utf8') === '{"code":"INTERNAL"}', 'NGINX_HEADERS_BODY_ALTERED') });
  await api('api:302 relative Location preserved', '/api/v1/redirect', 302, { cacheControl: 'no-store', verify: response => ensure(valueOf(response.headers, 'location') === '/api/v1/ok', 'NGINX_HEADERS_LOCATION') });
  await api('api:query string is forwarded', '/api/v1/ok?x=1&y=2', 200, { cacheControl: 'no-store' });
  await api('api:HEAD carries the same policy', '/api/v1/ok', 200, { cacheControl: 'no-store', extra: { method: 'HEAD' } });
  await api('api:/api (no slash) redirect carries the API policy', '/api', 301, { cacheControl: 'no-store' });
  await api('api:/api?x=1 redirect carries the API policy', '/api?x=1', 301, { cacheControl: 'no-store' });
  await api('api:/api/ reaches the backend', '/api/', 404, { cacheControl: 'no-store' });

  await recorder.check('api:a case variant is not an API route: it falls to the SPA and never reaches the backend', async () => {
    const response = await get('/API/v1/ok');
    ensure(response.status === 200 && response.body.includes(Buffer.from('<app-root')), 'NGINX_HEADERS_CASE_VARIANT');
    assertSpaResponseHeaders(response.headers);
  });

  await recorder.check('api:SEC-SESSION-1D proxy contracts: X-Forwarded-For overwritten, session headers, cookie, Origin and Fetch Metadata pass through', async () => {
    const response = await get('/api/v1/echo', {
      headers: {
        'X-Forwarded-For': '6.6.6.6, 7.7.7.7',
        'X-Real-IP': '8.8.8.8',
        Origin: 'http://erp-test.localhost:4200',
        'Sec-Fetch-Site': 'same-origin',
        Cookie: '__Host-fixture=synthetic',
        'X-XSRF-TOKEN': 'synthetic-xsrf',
        'X-Inktoy-Session': 'synthetic-binding',
        'Accept-Encoding': 'gzip, br',
      },
    });
    ensure(response.status === 200, 'NGINX_HEADERS_STATUS');
    const seen = JSON.parse(response.body.toString('utf8'));
    ensure(!seen.xff.includes('6.6.6.6') && !seen.xff.includes('7.7.7.7') && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(seen.xff), 'NGINX_HEADERS_XFF_NOT_OVERWRITTEN');
    ensure(seen.realip === seen.xff && seen.realip !== '8.8.8.8', 'NGINX_HEADERS_REAL_IP_NOT_OVERWRITTEN');
    // `proxy_set_header Host $host` (previo a esta fase) entrega el host SIN puerto al backend.
    ensure(seen.proto === 'http' && seen.host === '127.0.0.1', 'NGINX_HEADERS_PROXY_HEADERS');
    ensure(seen.origin === 'http://erp-test.localhost:4200' && seen.site === 'same-origin', 'NGINX_HEADERS_ORIGIN_METADATA');
    ensure(seen.cookie === '__Host-fixture=synthetic' && seen.xsrf === 'synthetic-xsrf' && seen.binding === 'synthetic-binding', 'NGINX_HEADERS_SESSION_HEADERS');
    ensure(countOf(response.headers, 'content-encoding') === 0, 'NGINX_HEADERS_API_COMPRESSED');
    assertApiResponseHeaders(response.headers);
  });

  await recorder.check('api-error:413 body larger than client_max_body_size is generated by Nginx with the API policy and no-store (pre-existing 1 MB limit)', async () => {
    const response = await get('/api/v1/echo', { method: 'POST', declaredLength: 2 * 1024 * 1024, headers: { 'Content-Type': 'application/octet-stream' } });
    ensure(response.status === 413, `NGINX_HEADERS_STATUS:${response.status}`);
    assertApiResponseHeaders(response.headers, { cacheControl: 'no-store' });
    assertServerHeaderHidesVersion(response.headers);
    return summarize(response);
  });

  await recorder.check('api-error:504 upstream timeout (QA timeouts of 2 s) carries the API policy and no-store', async () => {
    const response = await get('/api/v1/hang', { timeoutMs: 15_000 });
    ensure(response.status === 504, `NGINX_HEADERS_STATUS:${response.status}`);
    ensure(response.elapsedMs >= 1_500 && response.elapsedMs < 10_000, 'NGINX_HEADERS_TIMEOUT_BOUND');
    assertApiResponseHeaders(response.headers, { cacheControl: 'no-store' });
    assertServerHeaderHidesVersion(response.headers);
    ensure(/^text\/html/.test(valueOf(response.headers, 'content-type') ?? ''), 'NGINX_HEADERS_CONTENT_TYPE');
    ensure(!/nginx\/\d/i.test(response.body.toString('utf8')), 'NGINX_HEADERS_ERROR_PAGE_VERSION');
    return summarize(response);
  });

  // 502: el backend sintetico desaparece. Es el ultimo caso: el contenedor del stub ya no se reutiliza.
  docker(['stop', '--time', '1', stub]);
  await recorder.check('api-error:502 backend unreachable carries the API policy and no-store', async () => {
    const response = await get('/api/v1/ok');
    ensure(response.status === 502, `NGINX_HEADERS_STATUS:${response.status}`);
    assertApiResponseHeaders(response.headers, { cacheControl: 'no-store' });
    assertServerHeaderHidesVersion(response.headers);
    ensure(!/nginx\/\d/i.test(response.body.toString('utf8')), 'NGINX_HEADERS_ERROR_PAGE_VERSION');
    return summarize(response);
  });
  await recorder.check('api-error:502 also on HEAD and on a deep API path', async () => {
    const head = await get('/api/v1/ok', { method: 'HEAD' });
    ensure(head.status === 502 && head.body.length === 0, 'NGINX_HEADERS_STATUS');
    assertApiResponseHeaders(head.headers, { cacheControl: 'no-store' });
    const deep = await get('/api/v1/sales/81/nested/path');
    ensure(deep.status === 502, 'NGINX_HEADERS_STATUS');
    assertApiResponseHeaders(deep.headers, { cacheControl: 'no-store' });
  });
}

// --- Modo restringido ------------------------------------------------------------------------------------------------

async function runBaseUrl(options, recorder) {
  const target = resolveBaseUrlTarget(options.baseUrl);
  const index = await rawRequest({ ...target, path: '/index.html' });
  ensure(index.status === 200, 'NGINX_HEADERS_BASE_URL_UNREACHABLE');
  const html = index.body.toString('utf8');
  validateBuiltIndexHtml(html);
  const assets = [];
  const script = /<script src="(main-[A-Z0-9]+\.js)"/.exec(html)?.[1];
  const styles = /href="(styles-[A-Z0-9]+\.css)"/.exec(html)?.[1];
  if (script) assets.push({ path: `/${script}`, type: /javascript/ });
  if (styles) assets.push({ path: `/${styles}`, type: /text\/css/ });
  assets.push({ path: '/favicon.ico', type: /image\// });
  await spaMatrix(target, recorder, { assets, api: true });
}

// --- Principal -------------------------------------------------------------------------------------------------------

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const recorder = createRecorder();
  let context = {};
  if (options.baseUrl) await runBaseUrl(options, recorder);
  else context = await runEphemeral(options, recorder);
  const failed = recorder.rows.filter(row => !row.ok);
  if (options.out) {
    mkdirSync(options.out, { recursive: true });
    writeFileSync(join(options.out, 'nginx-headers-evidence.json'), `${JSON.stringify({ mode: options.baseUrl ? 'base-url' : 'ephemeral', image: context.image?.reference, rows: recorder.rows }, null, 2)}\n`);
  }
  console.log(`NGINX_HEADERS_RESULT: ${failed.length === 0 ? 'PASS' : 'FAIL'} checks=${recorder.rows.length} failed=${failed.length}`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

// Solo se ejecuta como programa: las pruebas importan resolveBaseUrlTarget y parseArgs sin arrancar nada.
if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))) {
  main().catch(error => {
    console.error(`NGINX_HEADERS_${error instanceof Blocked ? 'BLOCKED' : 'ERROR'}: ${String(error?.message ?? error).slice(0, 200)}`);
    process.exitCode = 2;
  });
}
