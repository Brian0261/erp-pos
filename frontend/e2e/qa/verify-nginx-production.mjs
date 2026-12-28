#!/usr/bin/env node
// PREPROD-GATE-1 P1. Verificacion HTTP/TLS de la variante PRODUCTIVA de Nginx (`nginx.production.conf`) con el Nginx REAL de la imagen fijada
// del frontend. Efimero y sintetico, igual que `verify-nginx-headers.mjs`: certificados generados al vuelo con una CA sintetica (nada de
// certificados reales ni de `.env`), backend sintetico en el mismo espacio de red, un unico puerto en 127.0.0.1 y limpieza de lo creado.
//
// Cubre: TLS (1.3 y 1.2 si; 1.1/1.0 no; SNI ajeno o ausente rechazado por alerta TLS `unrecognized_name` SIN entregar certificado, comprobado con el
// cliente TLS sin validar certificado y a nivel de cable; Host ajeno 421; recarga con renovacion SINTETICA del certificado), HSTS exacto y UNICO en SPA, API y errores generados por Nginx
// (400, 413, 414, 502, 504), redireccion HTTP -> origen exacto sin redireccion abierta, contratos de proxy (X-Forwarded-For sobrescrito,
// X-Forwarded-Proto https), y que las cabeceras de SEC-HEADERS-1 no cambian. No negocia contra ninguna pila real.
//
// B4 (Nginx SIN root): el contenedor se ejecuta como en el compose productivo — `--user 101:101`, raiz de SOLO LECTURA, `--cap-drop ALL`,
// `no-new-privileges`, `--init`, un unico tmpfs escribible (/tmp) y puertos internos 8080/8443 — y se comprueba la identidad EFECTIVA de cada
// proceso, las capacidades, lo escribible, que ningun puerto interno aparezca en una respuesta y el reinicio/apagado sin preparacion privilegiada.
// La configuracion se inyecta con montajes de SOLO LECTURA (`docker cp` no admite una raiz de solo lectura). La propiedad real de la clave TLS
// (101:101, 0400) no se simula aqui: la acredita el ensayo del compose con apply-secret-permissions.sh.
//
// Uso: node e2e/qa/verify-nginx-production.mjs [--dist <dir>] [--out <dir>]      Salida: 0 PASS, 1 FAIL, 2 BLOCKED.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { API_CSP, SNIPPET_PATH, assertApiResponseHeaders, assertServerHeaderHidesVersion, assertSpaResponseHeaders, loadRepositorySources, validateBuiltIndexHtml, validateDockerfile } from './security-headers.mjs';
import { HSTS_SNIPPET_PATH, HSTS_VALUE, INTERNAL_HTTPS_PORT, INTERNAL_HTTP_PORT, NGINX_UID_GID, PRODUCTION_CONF_PATH, PRODUCTION_MAIN_CONF_PATH, WRITABLE_DIR, loadProductionSources, validateHstsSnippet, validateProductionComposeFrontend, validateProductionDockerfile, validateProductionMainConf, validateProductionNginxConf } from './nginx-production.mjs';
import { Blocked, STUB_CONF, TEST_TIMEOUTS_CONF, countOf, createRecorder, discoverAssets, docker, ensure, summarize, valueOf, waitFor } from './verify-nginx-headers.mjs';

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST = 'erp-test.localhost';
// Una linea por proceso del contenedor: Name|Uid(real,efectivo,guardado,fs)|Gid(...)|CapEff|CapBnd|NoNewPrivs (todo de /proc/<pid>/status).
const PROCESS_SCRIPT = `for d in /proc/[0-9]*; do awk '/^Name:/{n=$2} /^Uid:/{u=$2","$3","$4","$5} /^Gid:/{g=$2","$3","$4","$5} /^CapEff:/{ce=$2} /^CapBnd:/{cb=$2} /^NoNewPrivs:/{np=$2} END{print n"|"u"|"g"|"ce"|"cb"|"np}' "$d/status" 2>/dev/null; done`;
const blocked = code => { throw new Blocked(code); };

function openssl(args, cwd) {
  const result = spawnSync('openssl', args, { cwd, encoding: 'utf8', windowsHide: true, env: { ...process.env, MSYS_NO_PATHCONV: '1', MSYS2_ARG_CONV_EXCL: '*' } });
  if (result.error || result.status !== 0) blocked('NGINX_PRODUCTION_OPENSSL_UNAVAILABLE');
}

/** CA y certificado de servidor SINTETICOS (clave EC P-256, SAN = host de ensayo). Viven solo en el directorio temporal. */
function syntheticPki(dir) {
  openssl(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'ca.key'], dir);
  openssl(['req', '-x509', '-new', '-key', 'ca.key', '-sha256', '-days', '2', '-subj', '/CN=InkToy synthetic QA CA', '-addext', 'basicConstraints=critical,CA:TRUE', '-out', 'ca.crt'], dir);
  openssl(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'privkey.pem'], dir);
  openssl(['req', '-new', '-key', 'privkey.pem', '-subj', `/CN=${HOST}`, '-out', 'srv.csr'], dir);
  writeFileSync(join(dir, 'srv.ext'), `basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${HOST}\n`);
  openssl(['x509', '-req', '-in', 'srv.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-sha256', '-extfile', 'srv.ext', '-out', 'srv.crt'], dir);
  writeFileSync(join(dir, 'fullchain.pem'), readFileSync(join(dir, 'srv.crt')) + readFileSync(join(dir, 'ca.crt')).toString());
  return { ca: readFileSync(join(dir, 'ca.crt')) };
}

/** Segundo par (clave + cadena) SINTETICO del MISMO host y la MISMA CA, para ensayar la renovacion: otra clave, otro numero de serie, otra huella. */
function renewedPair(dir) {
  openssl(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'renew.key'], dir);
  openssl(['req', '-new', '-key', 'renew.key', '-subj', `/CN=${HOST}`, '-out', 'renew.csr'], dir);
  openssl(['x509', '-req', '-in', 'renew.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-sha256', '-extfile', 'srv.ext', '-out', 'renew.crt'], dir);
  return { key: readFileSync(join(dir, 'renew.key')), fullchain: Buffer.from(readFileSync(join(dir, 'renew.crt')) + readFileSync(join(dir, 'ca.crt')).toString()) };
}

// --- Evidencia de bajo nivel para SNI: ClientHello TLS 1.2 minimo y lectura de los registros TLS que devuelve el servidor ---
const u16 = value => Buffer.from([value >> 8, value & 0xff]);
/**
 * Intento de handshake que NO valida el certificado del servidor (rejectUnauthorized:false): asi un error de certificado del CLIENTE nunca se confunde con el
 * rechazo del SERVIDOR. Si el servidor entregara cualquier certificado, el resultado seria NEGOTIATED.
 */
export function tlsHandshake(port, options = {}) {
  return new Promise(done => {
    const socket = tls.connect({ host: '127.0.0.1', port, servername: HOST, rejectUnauthorized: false, checkServerIdentity: () => undefined, ...options });
    socket.setTimeout(8_000, () => { socket.destroy(); done({ kind: 'TIMEOUT' }); });
    socket.on('secureConnect', () => { const peer = socket.getPeerCertificate(); const protocol = socket.getProtocol(); socket.destroy(); done({ kind: 'NEGOTIATED', protocol, certificate: Boolean(peer?.fingerprint256) }); });
    socket.on('error', error => done({ kind: 'ERROR', code: String(error.code ?? ''), message: String(error.message) }));
  });
}
export const outcomeLabel = outcome => `${outcome.kind}${outcome.code ? `:${outcome.code}` : ''}`;
/** Alerta TLS fatal del SERVIDOR `unrecognized_name` (112): OpenSSL la muestra como "tlsv1 unrecognized name ... SSL alert number 112". */
export const refusedByServer = outcome => outcome.kind === 'ERROR' && /unrecognized[_ ]name|alert number 112/i.test(`${outcome.code} ${outcome.message}`);
/** Envia un ClientHello en bruto y devuelve los bytes que el servidor responde antes de cerrar (o 2,5 s). */
export function wireFlight(port, hello) {
  return new Promise(done => {
    const chunks = []; const socket = net.connect({ host: '127.0.0.1', port });
    const finish = () => { socket.destroy(); done(Buffer.concat(chunks)); };
    socket.on('connect', () => socket.write(hello)); socket.on('data', chunk => chunks.push(chunk)); socket.on('close', finish); socket.on('error', finish); socket.setTimeout(2_500, finish);
  });
}
/** ClientHello TLS 1.2 (ECDHE + AES-GCM/ChaCha20) con SNI opcional. Solo para observar la primera respuesta del servidor. */
export function clientHello(serverName) {
  const extension = (type, data) => Buffer.concat([u16(type), u16(data.length), data]);
  const name = serverName === undefined ? undefined : Buffer.from(serverName);
  const extensions = Buffer.concat([
    ...(name ? [extension(0x0000, Buffer.concat([u16(name.length + 3), Buffer.from([0]), u16(name.length), name]))] : []),
    extension(0x000a, Buffer.concat([u16(6), u16(0x0017), u16(0x0018), u16(0x001d)])),
    extension(0x000b, Buffer.from([1, 0])),
    extension(0x000d, Buffer.concat([u16(8), u16(0x0403), u16(0x0804), u16(0x0401), u16(0x0503)])),
    extension(0x0017, Buffer.alloc(0)), extension(0xff01, Buffer.from([0])),
  ]);
  const suites = Buffer.concat([0xc02b, 0xc02f, 0xc02c, 0xc030, 0xcca9, 0xcca8].map(u16));
  const body = Buffer.concat([u16(0x0303), randomBytes(32), Buffer.from([0]), u16(suites.length), suites, Buffer.from([1, 0]), u16(extensions.length), extensions]);
  const handshake = Buffer.concat([Buffer.from([0x01, 0x00, body.length >> 8, body.length & 0xff]), body]);
  return Buffer.concat([Buffer.from([0x16, 0x03, 0x01]), u16(handshake.length), handshake]);
}
export function parseRecords(buffer) {
  const records = [];
  for (let offset = 0; offset + 5 <= buffer.length;) { const length = buffer.readUInt16BE(offset + 3); records.push({ type: buffer[offset], body: buffer.subarray(offset + 5, Math.min(buffer.length, offset + 5 + length)) }); offset += 5 + length; }
  return records;
}
/** Tipos de mensaje de handshake (2 = ServerHello, 11 = Certificate...) presentes en los registros de handshake (tipo 22); en TLS 1.2 van en claro. */
export function handshakeTypes(records) {
  const joined = Buffer.concat(records.filter(record => record.type === 22).map(record => record.body)); const types = [];
  for (let offset = 0; offset + 4 <= joined.length;) { types.push(joined[offset]); offset += 4 + ((joined[offset + 1] << 16) | (joined[offset + 2] << 8) | joined[offset + 3]); }
  return types;
}

function tlsRequest({ port, ca, path = '/', method = 'GET', headers = {}, body, servername = HOST, host = HOST, minVersion, maxVersion, ciphers, timeoutMs = 10_000, declaredLength }) {
  return new Promise((resolveRequest, rejectRequest) => {
    const started = Date.now();
    const outgoing = { Host: host, Connection: 'close', ...headers };
    if (declaredLength !== undefined) outgoing['Content-Length'] = String(declaredLength);
    else if (body !== undefined) outgoing['Content-Length'] = String(Buffer.byteLength(body));
    const request = https.request({ host: '127.0.0.1', port, path, method, headers: outgoing, ca, servername, minVersion, maxVersion, ciphers, agent: false, timeout: timeoutMs }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      const finish = () => {
        const list = [];
        for (let i = 0; i < response.rawHeaders.length; i += 2) list.push({ name: response.rawHeaders[i], value: response.rawHeaders[i + 1] });
        const peer = response.socket.getPeerCertificate?.() ?? {};
        resolveRequest({ status: response.statusCode, headers: list, body: Buffer.concat(chunks), elapsedMs: Date.now() - started, protocol: response.socket.getProtocol?.(), certificate: { fingerprint: peer.fingerprint256, serial: peer.serialNumber } });
        request.destroy();
      };
      response.on('end', finish);
      response.on('close', () => { if (!response.complete) finish(); });
    });
    request.on('timeout', () => request.destroy(new Error('NGINX_PRODUCTION_REQUEST_TIMEOUT')));
    request.on('error', error => { if (error.code !== 'ECONNRESET' && error.code !== 'EPIPE') rejectRequest(error); });
    if (declaredLength !== undefined) request.write(Buffer.alloc(16, 0x61)); else if (body !== undefined) request.end(body); else request.end();
  });
}

function plainRequest(port, path, headers) {
  return import('node:http').then(({ default: http }) => new Promise((done, fail) => {
    const request = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers: { Connection: 'close', ...headers }, agent: false, timeout: 10_000 }, response => {
      response.resume();
      response.on('end', () => { const list = []; for (let i = 0; i < response.rawHeaders.length; i += 2) list.push({ name: response.rawHeaders[i], value: response.rawHeaders[i + 1] }); done({ status: response.statusCode, headers: list }); });
    });
    request.on('error', fail); request.end();
  }));
}

/** SPA/API existentes (SEC-HEADERS-1) sin HSTS + HSTS exacto y unico. */
const withoutHsts = headers => headers.filter(entry => entry.name.toLowerCase() !== 'strict-transport-security');
const hstsOnce = headers => ensure(countOf(headers, 'strict-transport-security') === 1 && valueOf(headers, 'strict-transport-security') === HSTS_VALUE, 'NGINX_PRODUCTION_HSTS');
const spaOk = headers => { hstsOnce(headers); assertSpaResponseHeaders(withoutHsts(headers)); assertServerHeaderHidesVersion(headers); };
const apiOk = (headers, opts) => { hstsOnce(headers); assertApiResponseHeaders(withoutHsts(headers), opts); assertServerHeaderHidesVersion(headers); };

async function main() {
  const argv = process.argv.slice(2);
  const options = { dist: join(FRONTEND, 'dist', 'erp-pos-frontend', 'browser'), out: undefined };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dist') options.dist = resolve(argv[++i]); else if (argv[i] === '--out') options.out = resolve(argv[++i]); else blocked('NGINX_PRODUCTION_ARGUMENT_UNKNOWN');
  }
  const recorder = createRecorder();
  const sources = loadProductionSources(); const repo = loadRepositorySources();
  validateProductionNginxConf(sources.production, sources.local); validateHstsSnippet(sources.hsts);
  validateProductionMainConf(sources.main); validateProductionComposeFrontend(sources.compose);
  const image = validateDockerfile(repo.dockerfile); validateProductionDockerfile(sources.dockerfile);
  if (!existsSync(join(options.dist, 'index.html'))) blocked('NGINX_PRODUCTION_DIST_MISSING');
  validateBuiltIndexHtml(readFileSync(join(options.dist, 'index.html'), 'utf8'));
  const assets = discoverAssets(options.dist);

  docker(['version', '--format', '{{.Server.Version}}']);
  if (docker(['image', 'inspect', image.reference], { allowFail: true }).status !== 0 && docker(['pull', '--quiet', image.reference], { allowFail: true, timeoutMs: 300_000 }).status !== 0) blocked('NGINX_PRODUCTION_IMAGE_UNAVAILABLE');

  const prefix = `inktoy-prod-${randomBytes(4).toString('hex')}`; const front = `${prefix}-front`; const stub = `${prefix}-stub`; const network = `${prefix}-net`; const owned = [];
  const staging = mkdtempSync(join(tmpdir(), 'inktoy-prod-'));
  let networkCreated = false;
  const cleanup = () => {
    for (const name of owned.reverse()) docker(['rm', '-f', name], { allowFail: true, timeoutMs: 60_000 });
    if (networkCreated) docker(['network', 'rm', network], { allowFail: true, timeoutMs: 60_000 });
    rmSync(staging, { recursive: true, force: true });
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { cleanup(); process.exit(130); });
  try {
    const { ca } = syntheticPki(staging);
    // El contenedor corre como UID 101: todo lo que monta debe ser legible por el (sin depender del umask del equipo que ejecuta el ensayo).
    const open = (path, mode) => chmodSync(path, mode);
    open(staging, 0o755);
    for (const dir of ['inktoy', 'tls']) { mkdirSync(join(staging, dir)); open(join(staging, dir), 0o755); }
    const stage = (rel, content) => { const file = join(staging, rel); writeFileSync(file, content); open(file, 0o644); return file; };
    stage('inktoy/security-headers.conf', readFileSync(SNIPPET_PATH)); stage('inktoy/hsts.conf', readFileSync(HSTS_SNIPPET_PATH)); stage('inktoy/server-name.conf', `server_name ${HOST};\n`);
    stage('tls/fullchain.pem', readFileSync(join(staging, 'fullchain.pem'))); stage('tls/privkey.pem', readFileSync(join(staging, 'privkey.pem')));
    const timeouts = stage('zz-test-timeouts.conf', TEST_TIMEOUTS_CONF);
    // El stub escucha en 8080 SIN direccion: ahora vive en su propio contenedor (el puerto 8080 del frontend es de Nginx) con el alias `backend`.
    const stubConf = stage('stub.conf', STUB_CONF.replace('listen 127.0.0.1:8080;', 'listen 8080;'));

    docker(['network', 'create', network]); networkCreated = true;
    // Primero el backend sintetico: Nginx resuelve `backend` al arrancar.
    docker(['create', '--name', stub, '--network', network, '--network-alias', 'backend', '--entrypoint', 'sh', image.reference, '-c', "(nc -ll -p 9099 -e /bin/sleep 3600 &) ; nginx -c /etc/nginx/stub.conf ; exec sleep 3600"]); owned.push(stub);
    docker(['cp', stubConf, `${stub}:/etc/nginx/stub.conf`]); docker(['start', stub]);
    const ro = (source, target) => ['--mount', `type=bind,source=${source},target=${target},readonly`];
    docker(['create', '--name', front, '--network', network, '--user', NGINX_UID_GID, '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--init', '--pids-limit', '128',
      '--tmpfs', `${WRITABLE_DIR}:size=48m,uid=101,gid=101,mode=0700`, '-p', `127.0.0.1::${INTERNAL_HTTPS_PORT}`, '-p', `127.0.0.1::${INTERNAL_HTTP_PORT}`,
      ...ro(PRODUCTION_MAIN_CONF_PATH, '/etc/nginx/nginx.conf'), ...ro(PRODUCTION_CONF_PATH, '/etc/nginx/conf.d/default.conf'), ...ro(timeouts, '/etc/nginx/conf.d/zz-test-timeouts.conf'),
      ...ro(join(staging, 'inktoy'), '/etc/nginx/inktoy'), ...ro(join(staging, 'tls'), '/run/inktoy/tls'), ...ro(options.dist, '/usr/share/nginx/html'), image.reference]); owned.push(front);
    docker(['start', front]);

    const publishedPort = internal => Number(/:(\d+)$/.exec(docker(['port', front, `${internal}/tcp`]).out.split(/\r?\n/)[0])?.[1]);
    let port443 = publishedPort(INTERNAL_HTTPS_PORT); let port80 = publishedPort(INTERNAL_HTTP_PORT);
    if (!port443 || !port80) blocked('NGINX_PRODUCTION_PORTS');
    // Ninguna respuesta puede mostrar el puerto INTERNO (8080/8443): se vigila cada cabecera de cada peticion del ensayo.
    const leaks = [];
    const watch = (label, headers) => { for (const header of headers) if (/(?:^|[^0-9])(?:8080|8443)(?![0-9])/.test(header.value)) leaks.push(`${label}:${header.name}`); };
    const get = async (path, extra = {}) => { const response = await tlsRequest({ port: port443, ca, path, ...extra }); watch(path, response.headers); return response; };
    await waitFor(async () => (await get('/index.html')).status === 200, 'NGINX_PRODUCTION_FRONT_NOT_READY');
    await waitFor(async () => (await get('/api/v1/ok')).status === 200, 'NGINX_PRODUCTION_STUB_NOT_READY');
    const { check } = recorder;

    await check('image: pinned nginx, `nginx -t` valid, effective includes (SPA snippet x2, HSTS x3, server-name x2), TLS directives', async () => {
      ensure(docker(['exec', front, 'nginx', '-v']).out.includes(`nginx/${image.version}`), 'NGINX_PRODUCTION_VERSION');
      docker(['exec', front, 'nginx', '-t']);
      const dump = docker(['exec', front, 'nginx', '-T']).out; const count = needle => dump.split(needle).length - 1;
      ensure(count('include /etc/nginx/inktoy/security-headers.conf;') === 2 && count('include /etc/nginx/inktoy/hsts.conf;') === 3, 'NGINX_PRODUCTION_EFFECTIVE_INCLUDES');
      ensure(count('include /etc/nginx/inktoy/server-name.conf;') === 2 && count('ssl_protocols TLSv1.2 TLSv1.3;') === 1 && count(API_CSP) === 1, 'NGINX_PRODUCTION_EFFECTIVE_DIRECTIVES');
      ensure(count('return 308 https://$server_name$request_uri;') === 1 && count('ssl_reject_handshake on;') === 1, 'NGINX_PRODUCTION_EFFECTIVE_REDIRECT');
      ensure(count('port_in_redirect off;') === 1 && count('pid        /tmp/nginx.pid;') === 1 && !/^\s*user\s/m.test(dump), 'NGINX_PRODUCTION_EFFECTIVE_NONROOT_DIRECTIVES');
      return { nginx: image.version };
    });

    // --- B4: sin root ---
    const processRows = () => docker(['exec', front, 'sh', '-c', PROCESS_SCRIPT]).out.split(/\r?\n/).filter(Boolean).map(line => line.split('|'));
    const nonRootRows = () => {
      const rows = processRows(); const nginx = rows.filter(row => row[0] === 'nginx');
      ensure(rows.length >= 4 && nginx.length >= 2, `NGINX_PRODUCTION_PROCESS_LIST:${rows.length}/${nginx.length}`);
      ensure(rows.every(row => row[1] === '101,101,101,101' && row[2] === '101,101,101,101'), 'NGINX_PRODUCTION_PROCESS_NOT_101');   // real, efectivo, guardado, fs: ninguno es 0
      ensure(rows.every(row => /^0+$/.test(row[3]) && /^0+$/.test(row[4]) && row[5] === '1'), 'NGINX_PRODUCTION_PROCESS_CAPABILITIES');  // CapEff = CapBnd = 0, no_new_privs
      return { processes: rows.length, nginxProcesses: nginx.length };
    };
    await check('non-root: init, entrypoint, Nginx master and workers all run as 101:101 (real/effective/saved/fs), CapEff = CapBnd = 0, no_new_privs', async () => nonRootRows());
    await check('non-root: container configuration (user 101:101, read-only root, cap_drop ALL and no cap_add, not privileged, no-new-privileges, init, 128 pids)', async () => {
      const inspected = JSON.parse(docker(['inspect', front, '--format', '{{json .}}']).out); const host = inspected.HostConfig;
      ensure(inspected.Config.User === NGINX_UID_GID && host.ReadonlyRootfs === true && host.Privileged === false && host.Init === true && host.PidsLimit === 128, 'NGINX_PRODUCTION_INSPECT');
      ensure(JSON.stringify(host.CapDrop) === '["ALL"]' && !(host.CapAdd ?? []).length && (host.SecurityOpt ?? []).includes('no-new-privileges:true'), 'NGINX_PRODUCTION_INSPECT_CAPS');
      return { user: inspected.Config.User, capDrop: host.CapDrop, capAdd: host.CapAdd ?? [] };
    });
    await check('non-root: the root file system is read-only and /tmp (owned by 101:101, mode 0700) is the only writable directory; PID and temp dirs live there', async () => {
      const writable = path => docker(['exec', front, 'sh', '-c', `if touch ${path}/.probe 2>/dev/null; then rm -f ${path}/.probe; echo W; else echo R; fi`]).out.trim() === 'W';
      ensure(writable(WRITABLE_DIR), 'NGINX_PRODUCTION_TMP_NOT_WRITABLE');
      for (const path of ['/', '/etc', '/etc/nginx', '/etc/nginx/conf.d', '/etc/nginx/inktoy', '/usr/share/nginx/html', '/usr/bin', '/var/cache/nginx', '/var/log/nginx', '/run', '/run/inktoy/tls']) ensure(!writable(path), `NGINX_PRODUCTION_WRITABLE:${path}`);
      ensure(docker(['exec', front, 'stat', '-c', '%u:%g %a', WRITABLE_DIR]).out.trim() === '101:101 700', 'NGINX_PRODUCTION_TMP_OWNERSHIP');
      ensure(docker(['exec', front, 'sh', '-c', `test -s ${WRITABLE_DIR}/nginx.pid && test -d ${WRITABLE_DIR}/client_temp && test -d ${WRITABLE_DIR}/proxy_temp && echo ok`]).out.trim() === 'ok', 'NGINX_PRODUCTION_RUNTIME_FILES');
    });
    await check('non-root: live sockets are exactly 8080, 8443 and the 127.0.0.1:8081 probe (nothing on 80/443)', async () => {
      // 127.0.0.11 es el resolvedor DNS INTERNO de Docker de las redes definidas por el usuario (no es de Nginx; el compose real lo tiene igual).
      const sockets = docker(['exec', front, 'netstat', '-ltn']).out.split(/\r?\n/).filter(line => /^tcp/.test(line)).map(line => line.trim().split(/\s+/)[3]).filter(address => !address.startsWith('127.0.0.11:')).sort();
      ensure(JSON.stringify(sockets) === JSON.stringify([`0.0.0.0:${INTERNAL_HTTP_PORT}`, `0.0.0.0:${INTERNAL_HTTPS_PORT}`, '127.0.0.1:8081'].sort()), `NGINX_PRODUCTION_SOCKETS:${sockets.join(',')}`);
      const published = docker(['port', front]).out; ensure(/8443\/tcp -> 127\.0\.0\.1:/.test(published) && /8080\/tcp -> 127\.0\.0\.1:/.test(published) && !/8081/.test(published), 'NGINX_PRODUCTION_PUBLISHED');
      return { sockets };
    });

    // --- TLS ---
    await check('tls: TLS 1.3 negotiated by default with the synthetic CA and the exact host', async () => { const r = await get('/index.html'); ensure(r.protocol === 'TLSv1.3', `NGINX_PRODUCTION_TLS13:${r.protocol}`); return { protocol: r.protocol }; });
    await check('tls: TLS 1.2 is accepted', async () => { const r = await get('/index.html', { maxVersion: 'TLSv1.2' }); ensure(r.protocol === 'TLSv1.2' && r.status === 200, 'NGINX_PRODUCTION_TLS12'); return { protocol: r.protocol }; });
    // Ayudantes de bajo nivel (a nivel de modulo, exportados): el puerto HTTPS publicado cambia tras reiniciar, por eso se resuelve en cada llamada.
    const handshake = options => tlsHandshake(port443, options); const label = outcomeLabel; const flight = hello => wireFlight(port443, hello);
    await check('tls: TLS 1.1 and 1.0 are rejected, and by a TLS-level refusal (server alert or client protocol refusal), never by a generic connection error', async () => {
      const outcome = await handshake({ minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'ALL:@SECLEVEL=0' });
      ensure(outcome.kind === 'ERROR' && /PROTOCOL_VERSION|UNSUPPORTED_PROTOCOL|NO_PROTOCOLS_AVAILABLE|WRONG_VERSION|NO_SUPPORTED_VERSIONS|TLSV1_ALERT/i.test(`${outcome.code} ${outcome.message}`), `NGINX_PRODUCTION_TLS11_NOT_REFUSED_BY_TLS:${label(outcome)}`);
      return { clientOutcome: label(outcome), note: 'a TLS-level refusal; the client library may refuse TLS<1.2 locally, so nginx -T also asserts ssl_protocols TLSv1.2 TLSv1.3 in the effective config' };
    });
    await check('tls: an unknown SNI is refused at the TLS layer (fatal unrecognized_name alert), receives NO certificate and no HTTP exchange is possible; the exact name still negotiates (control)', async () => {
      // Control positivo: el nombre exacto negocia y el certificado se valida con la CA sintetica (si el servidor estuviera caido el resto no probaria nada).
      const control = await get('/index.html'); ensure(control.status === 200 && Boolean(control.certificate.fingerprint), 'NGINX_PRODUCTION_SNI_CONTROL');
      // Nombres ajenos, incluidos los que imitan al propio (sufijo, prefijo, subdominio). Sin validar certificado: cualquier certificado entregado seria NEGOTIATED.
      const unknown = ['other.localhost', `${HOST}.evil.example`, `evil-${HOST}`, `x.${HOST}`];
      const outcomes = {};
      for (const name of unknown) { const outcome = await handshake({ servername: name }); outcomes[name] = label(outcome); ensure(refusedByServer(outcome), `NGINX_PRODUCTION_UNKNOWN_SNI:${name}:${label(outcome)}`); }
      // A nivel de cable (TLS 1.2: el Certificate viaja en claro): la unica respuesta es UNA alerta fatal 112; ningun registro de handshake (ServerHello/Certificate).
      const refused = parseRecords(await flight(clientHello('other.localhost')));
      ensure(refused.length === 1 && refused[0].type === 21 && refused[0].body.length === 2 && refused[0].body[0] === 2 && refused[0].body[1] === 112, `NGINX_PRODUCTION_UNKNOWN_SNI_WIRE:${refused.map(record => record.type).join(',')}`);
      ensure(!handshakeTypes(refused).length, 'NGINX_PRODUCTION_UNKNOWN_SNI_CERTIFICATE_SENT');
      // Control en el mismo canal: con el nombre exacto la primera respuesta SI es ServerHello + Certificate (el arnes distingue ambos casos).
      const accepted = parseRecords(await flight(clientHello(HOST))); const types = handshakeTypes(accepted);
      ensure(accepted[0]?.type === 22 && types[0] === 2 && types.includes(11), `NGINX_PRODUCTION_SNI_WIRE_CONTROL:${types.join(',')}`);
      // Y la conexion rechazada no admite ni siquiera una solicitud HTTP: no hay nada que leer tras la alerta.
      return { unknownNames: outcomes, wireUnknownSni: 'one fatal alert, level 2, description 112 (unrecognized_name); no ServerHello, no Certificate', wireExactName: `handshake messages ${types.join(',')} (2 = ServerHello, 11 = Certificate)`, controlProtocol: control.protocol };
    });
    await check('tls: a client with no SNI (IP literal) is refused at the TLS layer too (fatal unrecognized_name alert) and receives no certificate', async () => {
      const outcome = await handshake({ servername: '' });
      ensure(refusedByServer(outcome), `NGINX_PRODUCTION_NO_SNI:${label(outcome)}`);
      const refused = parseRecords(await flight(clientHello(undefined)));
      ensure(refused.length === 1 && refused[0].type === 21 && refused[0].body[0] === 2 && refused[0].body[1] === 112 && !handshakeTypes(refused).length, `NGINX_PRODUCTION_NO_SNI_WIRE:${refused.map(record => record.type).join(',')}`);
      return { clientOutcome: label(outcome), wire: 'one fatal alert 112; no ServerHello, no Certificate' };
    });
    await check('host: a valid SNI with a foreign Host header gets 421 and never the application', async () => {
      const r = await get('/index.html', { host: 'evil.example' });
      ensure(r.status === 421 && !r.body.includes(Buffer.from('<app-root')), `NGINX_PRODUCTION_FOREIGN_HOST:${r.status}`);
    });

    // --- SPA ---
    for (const [id, path] of [['spa:GET /', '/'], ['spa:GET /index.html', '/index.html'], ['spa:GET deep route', '/ventas/pos']]) {
      await check(id, async () => { const r = await get(path); ensure(r.status === 200 && r.body.includes(Buffer.from('<app-root')), 'NGINX_PRODUCTION_SPA'); spaOk(r.headers); ensure(valueOf(r.headers, 'cache-control') === 'no-cache' && countOf(r.headers, 'cache-control') === 1, 'NGINX_PRODUCTION_INDEX_CACHE'); return summarize(r); });
    }
    for (const asset of assets) await check(`spa:GET ${asset.path} (HSTS + SEC-HEADERS-1 policy)`, async () => { const r = await get(asset.path); ensure(r.status === 200 && asset.type.test(valueOf(r.headers, 'content-type') ?? ''), 'NGINX_PRODUCTION_ASSET'); spaOk(r.headers); return summarize(r); });
    await check('spa:HEAD carries the same policy and HSTS', async () => { const r = await get('/', { method: 'HEAD' }); ensure(r.status === 200 && r.body.length === 0, 'NGINX_PRODUCTION_HEAD'); spaOk(r.headers); });
    await check('spa:/nginx-health is NOT exposed on 443 (falls to the SPA, not the probe)', async () => { const r = await get('/nginx-health'); ensure(!r.body.toString('utf8').startsWith('ok\n') && r.body.includes(Buffer.from('<app-root')), 'NGINX_PRODUCTION_HEALTH_EXPOSED'); spaOk(r.headers); });
    for (const [id, path, status, extra] of [['spa-error:403 directory', '/assets/', 403], ['spa-error:301 directory', '/assets', 301], ['spa-error:400 malformed', '/%zz', 400], ['spa-error:414 oversized', `/${'a'.repeat(10_000)}`, 414], ['spa-error:405 POST', '/index.html', 405, { method: 'POST', body: 'x' }]]) {
      await check(id, async () => { const r = await get(path, extra); ensure(r.status === status, `NGINX_PRODUCTION_STATUS:${r.status}`); spaOk(r.headers); ensure(!/nginx\/\d/i.test(r.body.toString('utf8')), 'NGINX_PRODUCTION_ERROR_PAGE_VERSION'); return summarize(r); });
    }

    // --- API ---
    const api = (id, path, status, { cacheControl, extra, verify } = {}) => check(id, async () => { const r = await get(path, extra); ensure(r.status === status, `NGINX_PRODUCTION_STATUS:${r.status}`); apiOk(r.headers, { cacheControl }); ensure(!/nginx\/\d/i.test(r.body.toString('utf8')), 'NGINX_PRODUCTION_ERROR_PAGE_VERSION'); verify?.(r); return summarize(r); });
    await api('api:200 backend headers pass through, single copy of each policy header, HSTS once', '/api/v1/ok', 200, { cacheControl: 'no-store', verify: r => {
      ensure(valueOf(r.headers, 'set-cookie') === '__Host-fixture=synthetic; Path=/; Secure; HttpOnly; SameSite=Strict' && countOf(r.headers, 'set-cookie') === 1, 'NGINX_PRODUCTION_SET_COOKIE');
      ensure(valueOf(r.headers, 'x-inktoy-csrf') === 'synthetic-csrf-value' && valueOf(r.headers, 'x-trace-id') === 'fixture-trace', 'NGINX_PRODUCTION_BACKEND_HEADER_LOST'); } });
    await api('api:no-store only when the backend sent none', '/api/v1/plain', 200, { cacheControl: 'no-store' });
    await api('api:a backend Cache-Control is preserved', '/api/v1/cacheable', 200, { cacheControl: 'public, max-age=60' });
    await api('api:401 passes through', '/api/v1/unauthorized', 401, { cacheControl: 'no-store' });
    await api('api:403 passes through', '/api/v1/forbidden', 403, { cacheControl: 'no-store' });
    await api('api:404 passes through', '/api/v1/missing', 404, { cacheControl: 'no-store' });
    await api('api:500 passes through', '/api/v1/boom', 500, { cacheControl: 'no-store' });
    await api('api:/api redirect carries the API policy and HSTS', '/api', 301, { cacheControl: 'no-store' });
    await api('api:HEAD', '/api/v1/ok', 200, { cacheControl: 'no-store', extra: { method: 'HEAD' } });
    await check('api:413 generated by Nginx carries API policy + HSTS', async () => { const r = await get('/api/v1/echo', { method: 'POST', declaredLength: 2 * 1024 * 1024, headers: { 'Content-Type': 'application/octet-stream' } }); ensure(r.status === 413, `NGINX_PRODUCTION_STATUS:${r.status}`); apiOk(r.headers, { cacheControl: 'no-store' }); });
    await check('api:504 upstream timeout (QA 2 s) carries API policy + HSTS', async () => { const r = await get('/api/v1/hang', { timeoutMs: 15_000 }); ensure(r.status === 504, `NGINX_PRODUCTION_STATUS:${r.status}`); apiOk(r.headers, { cacheControl: 'no-store' }); });
    await check('proxy: X-Forwarded-For overwritten, X-Forwarded-Proto https, Host exact, session headers and cookie pass through, no compression', async () => {
      const r = await get('/api/v1/echo', { headers: { 'X-Forwarded-For': '6.6.6.6, 7.7.7.7', 'X-Real-IP': '8.8.8.8', 'X-Forwarded-Proto': 'http', Origin: `https://${HOST}`, 'Sec-Fetch-Site': 'same-origin', Cookie: '__Host-fixture=synthetic', 'X-XSRF-TOKEN': 'synthetic-xsrf', 'X-Inktoy-Session': 'synthetic-binding', 'Accept-Encoding': 'gzip, br' } });
      const seen = JSON.parse(r.body.toString('utf8'));
      ensure(r.status === 200 && !seen.xff.includes('6.6.6.6') && !seen.xff.includes('7.7.7.7') && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(seen.xff) && seen.realip === seen.xff && seen.realip !== '8.8.8.8', 'NGINX_PRODUCTION_XFF');
      ensure(seen.proto === 'https' && seen.host === HOST, `NGINX_PRODUCTION_PROTO_HOST:${seen.proto}/${seen.host}`);
      ensure(seen.origin === `https://${HOST}` && seen.cookie === '__Host-fixture=synthetic' && seen.xsrf === 'synthetic-xsrf' && seen.binding === 'synthetic-binding' && countOf(r.headers, 'content-encoding') === 0, 'NGINX_PRODUCTION_SESSION_HEADERS');
      apiOk(r.headers);
      return { observedClientAddress: seen.xff };
    });

    // --- Redirecciones propias de Nginx: nunca el puerto interno ---
    await check('redirects generated by Nginx keep the external origin: no internal port in Location, with or without a client-supplied port (port_in_redirect off)', async () => {
      for (const [path, host] of [['/assets', HOST], ['/assets', `${HOST}:18443`], ['/assets', `${HOST}:8443`], ['/api', HOST], ['/api', `${HOST}:18443`], ['/api', `${HOST}:8443`]]) {
        const r = await get(path, { host });
        ensure(r.status === 301 && valueOf(r.headers, 'location') === `https://${HOST}${path}/`, `NGINX_PRODUCTION_REDIRECT_LOCATION:${path}:${r.status}:${valueOf(r.headers, 'location')}`);
      }
    });

    // --- Puerto 80 (8080 interno) ---
    await check('http:8080 (published as 80) redirects 308 to the EXACT origin, keeps path and query, never reflects a foreign Host or an internal port (no open redirect), no HSTS over HTTP', async () => {
      for (const [path, hostHeader] of [['/ventas/pos?x=1', HOST], ['/a/b', 'evil.example'], ['/', `${HOST}:8443`], ['/', `${HOST}:8080`]]) {
        const r = await plainRequest(port80, path, { Host: hostHeader }); watch(`http:${path}`, r.headers);
        ensure(r.status === 308 && valueOf(r.headers, 'location') === `https://${HOST}${path}`, `NGINX_PRODUCTION_REDIRECT:${r.status}:${valueOf(r.headers, 'location')}`);
        ensure(countOf(r.headers, 'strict-transport-security') === 0 && valueOf(r.headers, 'server') === 'nginx', 'NGINX_PRODUCTION_HTTP_HEADERS');
      }
    });
    await check('probe: the container health probe answers on the internal loopback only', async () => {
      ensure(docker(['exec', front, 'wget', '-q', '-O', '-', 'http://127.0.0.1:8081/nginx-health']).out.trim() === 'ok', 'NGINX_PRODUCTION_PROBE');
      const published = docker(['port', front]).out; ensure(!/8081/.test(published), 'NGINX_PRODUCTION_PROBE_PUBLISHED');
    });

    await check('logs: Nginx started cleanly as UID 101 (no emerg/alert/crit, no permission errors, no ignored `user` directive); entrypoint info lines are reported', async () => {
      const logs = docker(['logs', front]).out;
      ensure(!/\[(?:emerg|alert|crit)\]|Permission denied|directive makes sense only/i.test(logs), 'NGINX_PRODUCTION_STARTUP_LOG');
      return { entrypoint: logs.split(/\r?\n/).filter(line => /docker-entrypoint/.test(line)).map(line => line.replace(/^.*docker-entrypoint(?:\.sh)?:? ?/, '').slice(0, 110)) };
    });
    // Renovacion SINTETICA del certificado de servidor sin reiniciar el contenedor. Acredita el MECANISMO de Nginx (relectura del certificado y la clave al
    // recargar, como UID 101, con `nginx -t` previo que rechaza un par incoherente). NO acredita la renovacion real: la emision por la CA real, la propiedad
    // 101:101 0400 de la clave renovada (apply-secret-permissions.sh) y el procedimiento en el VPS siguen pendientes de validacion real (obligaciones del lote).
    await check('reload: a RENEWED synthetic certificate is served only after `nginx -t` + `nginx -s reload` as 101 (old leaf before, new leaf after, same master, workers 101); a key/certificate mismatch is refused by `nginx -t`', async () => {
      const keyFile = join(staging, 'tls', 'privkey.pem'); const chainFile = join(staging, 'tls', 'fullchain.pem');
      const original = { key: readFileSync(keyFile), fullchain: readFileSync(chainFile) }; const renewed = renewedPair(staging);
      const sha = buffer => createHash('sha256').update(buffer).digest('hex');
      // Los archivos se reescriben EN SITIO (mismo inodo): el montaje de solo lectura del contenedor los ve; se espera a que el contenido sea el esperado.
      const publish = async (key, fullchain) => {
        writeFileSync(keyFile, key); writeFileSync(chainFile, fullchain);
        await waitFor(async () => { const sums = docker(['exec', front, 'sha256sum', '/run/inktoy/tls/privkey.pem', '/run/inktoy/tls/fullchain.pem']).out.split(/\r?\n/).map(line => line.split(/\s+/)[0]); return sums[0] === sha(key) && sums[1] === sha(fullchain); }, 'NGINX_PRODUCTION_RENEWAL_FILES_NOT_VISIBLE');
      };
      const masterBefore = docker(['exec', front, 'cat', `${WRITABLE_DIR}/nginx.pid`]).out.trim();
      const before = (await get('/index.html')).certificate; ensure(before.fingerprint && before.serial, 'NGINX_PRODUCTION_RENEWAL_NO_LEAF');
      // 1) Certificado nuevo con la clave ANTERIOR: `nginx -t` lo rechaza y el servicio sigue con el certificado de antes (no hay recarga automatica).
      await publish(original.key, renewed.fullchain);
      const mismatch = docker(['exec', front, 'nginx', '-t'], { allowFail: true });
      ensure(mismatch.status !== 0 && /\[emerg\]/.test(mismatch.out) && !/PRIVATE KEY/.test(mismatch.out), 'NGINX_PRODUCTION_RENEWAL_MISMATCH_ACCEPTED');
      ensure((await get('/index.html')).certificate.fingerprint === before.fingerprint, 'NGINX_PRODUCTION_RENEWAL_MISMATCH_SERVED');
      // 2) Par coherente: aun sin recargar se sigue sirviendo el certificado anterior; tras `nginx -t` y `nginx -s reload` se sirve el nuevo.
      await publish(renewed.key, renewed.fullchain);
      ensure((await get('/index.html')).certificate.fingerprint === before.fingerprint, 'NGINX_PRODUCTION_RENEWAL_APPLIED_WITHOUT_RELOAD');
      ensure(/test is successful/.test(docker(['exec', front, 'nginx', '-t']).out), 'NGINX_PRODUCTION_RELOAD_TEST');
      docker(['exec', front, 'nginx', '-s', 'reload']);
      await waitFor(async () => (await get('/index.html')).certificate.fingerprint !== before.fingerprint, 'NGINX_PRODUCTION_RENEWAL_NOT_SERVED');
      const after = (await get('/index.html')); ensure(after.status === 200 && after.certificate.serial !== before.serial, 'NGINX_PRODUCTION_RENEWAL_SAME_SERIAL');
      await waitFor(async () => processRows().filter(row => row[0] === 'nginx').length >= 2, 'NGINX_PRODUCTION_RELOAD_NOT_READY');
      const rows = nonRootRows(); ensure(docker(['exec', front, 'cat', `${WRITABLE_DIR}/nginx.pid`]).out.trim() === masterBefore, 'NGINX_PRODUCTION_RELOAD_MASTER');
      ensure(!/\[(?:emerg|alert|crit)\]|Permission denied/i.test(docker(['logs', front]).out), 'NGINX_PRODUCTION_RELOAD_LOG');
      return { ...rows, scope: 'synthetic certificate swap + reload only; real CA issuance, key ownership 101:101 0400 on the renewed key and the VPS procedure are NOT proven here', leafSerialBefore: before.serial, leafSerialAfter: after.certificate.serial };
    });
    await check('restart: `docker restart` brings Nginx back as 101:101 with no privileged preparation and the same contracts', async () => {
      docker(['restart', '--time', '10', front], { timeoutMs: 90_000 });
      port443 = publishedPort(INTERNAL_HTTPS_PORT); port80 = publishedPort(INTERNAL_HTTP_PORT);
      ensure(port443 && port80, 'NGINX_PRODUCTION_RESTART_PORTS');
      await waitFor(async () => (await get('/index.html')).status === 200, 'NGINX_PRODUCTION_RESTART_NOT_READY');
      const rows = nonRootRows(); const r = await get('/api/v1/ok'); apiOk(r.headers, { cacheControl: 'no-store' });
      ensure(r.status === 200 && (await plainRequest(port80, '/x', { Host: HOST })).status === 308, 'NGINX_PRODUCTION_RESTART_CONTRACT');
      ensure(!/\[(?:emerg|alert|crit)\]|Permission denied/i.test(docker(['logs', front]).out), 'NGINX_PRODUCTION_RESTART_LOG');
      return rows;
    });
    await check('no response of this whole run exposed the internal port (8080/8443) in any header', async () => { ensure(leaks.length === 0, `NGINX_PRODUCTION_INTERNAL_PORT_LEAK:${leaks.slice(0, 3).join(',')}`); });

    // 502: el backend sintetico deja de escuchar (se cierra SOLO su Nginx; el contenedor y su IP siguen vivos: la conexion es RECHAZADA, no un tiempo de espera).
    docker(['exec', stub, 'nginx', '-c', '/etc/nginx/stub.conf', '-s', 'quit']);
    await check('api-error:502 backend unreachable carries API policy + HSTS', async () => { const r = await get('/api/v1/ok'); ensure(r.status === 502, `NGINX_PRODUCTION_STATUS:${r.status}`); apiOk(r.headers, { cacheControl: 'no-store' }); });
    // Apagado controlado (senal SIGQUIT de la imagen): ultimo caso.
    await check('shutdown: `docker stop` ends Nginx gracefully (exit code 0, well inside the grace period)', async () => {
      const started = Date.now(); docker(['stop', '--time', '10', front], { timeoutMs: 60_000 });
      const state = JSON.parse(docker(['inspect', front, '--format', '{{json .State}}']).out);
      ensure(state.ExitCode === 0 && state.OOMKilled === false && Date.now() - started < 9_000, `NGINX_PRODUCTION_SHUTDOWN:${state.ExitCode}:${Date.now() - started}`);
      return { exitCode: state.ExitCode, millis: Date.now() - started };
    });
  } finally { cleanup(); }

  const failed = recorder.rows.filter(row => !row.ok);
  if (options.out) { mkdirSync(options.out, { recursive: true }); writeFileSync(join(options.out, 'nginx-production-evidence.json'), `${JSON.stringify({ image: image.reference, host: HOST, rows: recorder.rows }, null, 2)}\n`); }
  console.log(`NGINX_PRODUCTION_RESULT: ${failed.length === 0 ? 'PASS' : 'FAIL'} checks=${recorder.rows.length} failed=${failed.length}`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]))) {
  main().catch(error => { console.error(`NGINX_PRODUCTION_${error instanceof Blocked ? 'BLOCKED' : 'ERROR'}: ${String(error?.message ?? error).slice(0, 200)}`); process.exitCode = 2; });
}
