import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseNginx, validateNginxConf } from './security-headers.mjs';

// PREPROD-GATE-1 P1. Verificadores ESTATICOS de la variante productiva de Nginx (TLS + HSTS). No arrancan nada y no leen certificados.
// - Comparan, no duplican: el bloque `/api/` productivo debe ser el de `nginx.conf` (SEC-HEADERS-1) salvo la inclusion de HSTS.
// - Todo error es un codigo `PREPROD_NGINX_*` sin contenido de archivos.

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const PRODUCTION_CONF_PATH = join(FRONTEND, 'nginx.production.conf');
export const PRODUCTION_MAIN_CONF_PATH = join(FRONTEND, 'nginx.production.main.conf');
export const PRODUCTION_COMPOSE_PATH = join(FRONTEND, '..', 'deploy', 'production', 'docker-compose.yml');
export const APPLY_SECRET_PERMISSIONS_PATH = join(FRONTEND, '..', 'deploy', 'production', 'scripts', 'apply-secret-permissions.sh');
export const VALIDATE_CONFIG_PATH = join(FRONTEND, '..', 'deploy', 'production', 'scripts', 'validate-config.sh');
export const HSTS_SNIPPET_PATH = join(FRONTEND, 'nginx-hsts.conf');
export const HSTS_IMAGE_PATH = '/etc/nginx/inktoy/hsts.conf';
export const SERVER_NAME_IMAGE_PATH = '/etc/nginx/inktoy/server-name.conf';
export const HSTS_VALUE = 'max-age=31536000';
export const SPA_SNIPPET_IMAGE_PATH = '/etc/nginx/inktoy/security-headers.conf';
// B4: Nginx SIN root. UID/GID 101 es el usuario `nginx` de la imagen base; los puertos del contenedor son altos (el 80/443 externo lo publica el compose).
export const NGINX_UID_GID = '101:101';
export const INTERNAL_HTTP_PORT = '8080';
export const INTERNAL_HTTPS_PORT = '8443';
export const WRITABLE_DIR = '/tmp';

const fail = code => { throw new Error(code); };
const all = (nodes, name) => nodes.filter(node => node.name === name);
const args = node => node.args.join(' ');
const includes = (nodes, path) => all(nodes, 'include').filter(node => node.args.length === 1 && node.args[0] === path).length;
const clean = nodes => JSON.stringify(nodes.filter(node => !(node.name === 'include' && node.args[0] === HSTS_IMAGE_PATH)));
const read = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');

export function loadProductionSources() {
  return {
    production: read(PRODUCTION_CONF_PATH), hsts: read(HSTS_SNIPPET_PATH), local: read(join(FRONTEND, 'nginx.conf')), dockerfile: read(join(FRONTEND, 'Dockerfile')),
    main: read(PRODUCTION_MAIN_CONF_PATH), compose: read(PRODUCTION_COMPOSE_PATH),
    applyPermissions: read(APPLY_SECRET_PERMISSIONS_PATH), validateConfig: read(VALIDATE_CONFIG_PATH),
  };
}

/**
 * B4 (cierre focal): contrato EXACTO de la clave TLS privada de Nginx. Quien la aplica (apply-secret-permissions.sh) y quien la valida
 * (validate-config.sh) deben coincidir: UID 101, GID 101, modo 0400; el certificado publico (fullchain.pem) es root:root 0644 y es otro archivo.
 * Es un verificador ESTATICO del texto de ambos scripts; el comportamiento real (chown/stat) lo prueba tls-key-contract.test.mjs en Linux como root.
 */
export function validateTlsKeyContract(applyPermissions, validateConfig) {
  const apply = applyPermissions.replace(/\r\n/g, '\n'); const validate = validateConfig.replace(/\r\n/g, '\n');
  const nginxUid = Number(/^secrets=""; pg=\d+; app=\d+; nginx=(\d+)$/m.exec(apply)?.[1]);
  if (nginxUid !== 101) fail('PREPROD_TLS_KEY_APPLY_DEFAULT_UID');
  const keyLines = apply.split('\n').filter(line => /^set_perm nginx-tls\/privkey\.pem /.test(line));
  if (keyLines.length !== 1 || keyLines[0] !== 'set_perm nginx-tls/privkey.pem "$nginx:$nginx" 0400') fail('PREPROD_TLS_KEY_APPLY_CONTRACT');
  const certLines = apply.split('\n').filter(line => /^set_perm nginx-tls\/fullchain\.pem /.test(line));
  if (certLines.length !== 1 || certLines[0] !== 'set_perm nginx-tls/fullchain.pem root:root 0644') fail('PREPROD_TLS_CERT_APPLY_CONTRACT');
  // Validador: tres comprobaciones EXACTAS (igualdad), cada una con su codigo. Ninguna expresion regular de modos sobre la clave.
  const section = validate.split('\n').filter(line => /nginx_key|nginx-tls\/privkey\.pem|NGINX_KEY_/.test(line) && !/^\s*#/.test(line));
  if (section.some(line => /=~|\[0-7\]|\[46\]/.test(line))) fail('PREPROD_TLS_KEY_VALIDATE_PERMISSIVE_PATTERN');
  const exact = (code, field, expected) => {
    const lines = section.filter(line => line.includes(`"${code}"`));
    const pattern = new RegExp(`^\\s*\\[ "\\$\\(stat -c '%${field}' "\\$nginx_key"\\)" = ${expected} \\] \\|\\| fail "${code}"$`);
    if (lines.length !== 1 || !pattern.test(lines[0])) fail(`PREPROD_TLS_KEY_VALIDATE_${code}`);
  };
  exact('NGINX_KEY_OWNER', 'u', '101'); exact('NGINX_KEY_GROUP', 'g', '101'); exact('NGINX_KEY_MODE', 'a', '400');
  if (!section.some(line => /^\s*nginx_key="\$secrets\/nginx-tls\/privkey\.pem"$/.test(line))) fail('PREPROD_TLS_KEY_VALIDATE_PATH');
  if (!section.some(line => /^\s*\[ -s "\$nginx_key" \] \|\| fail "NGINX_KEY_EMPTY"$/.test(line))) fail('PREPROD_TLS_KEY_VALIDATE_EMPTY');
  // La ausencia de la clave la sigue rechazando need_file (FILE_MISSING) y la clave no puede ser una excepcion de la comprobacion de existencia.
  if (!/for t in [^\n]*nginx-tls\/privkey\.pem; do need_file /.test(validate)) fail('PREPROD_TLS_KEY_VALIDATE_MISSING');
}

/** HSTS: una sola cabecera, un anio, sin includeSubDomains ni preload, con `always` (3xx/4xx/5xx tambien). */
export function validateHstsSnippet(text) {
  const tree = parseNginx(text);
  if (tree.length !== 1 || tree[0].name !== 'add_header') fail('PREPROD_NGINX_HSTS_SNIPPET_SHAPE');
  const [name, value, always] = tree[0].args;
  if (name.toLowerCase() !== 'strict-transport-security' || value !== HSTS_VALUE || always !== 'always' || tree[0].args.length !== 3) fail('PREPROD_NGINX_HSTS_VALUE');
}

const WEAK_CIPHER = /(?:CBC|RC4|3DES|DES-|MD5|NULL|EXPORT|aNULL|eNULL|PSK|SRP|DSS)/i;

/** Estructura de `nginx.production.conf` (con el `nginx.conf` local como referencia de la politica de SEC-HEADERS-1). */
export function validateProductionNginxConf(production, local) {
  const tree = parseNginx(production);
  const localTree = parseNginx(local);
  const forbidden = ['add_header_inherit', 'proxy_read_timeout', 'proxy_connect_timeout', 'proxy_send_timeout', 'error_page', 'proxy_intercept_errors', 'more_set_headers', 'proxy_ignore_headers', 'proxy_pass_header', 'sub_filter', 'ssl_verify_client', 'resolver'];
  const walk = (nodes) => { for (const node of nodes) { if (forbidden.includes(node.name)) fail('PREPROD_NGINX_FORBIDDEN_DIRECTIVE'); if (node.children) walk(node.children); } };
  walk(tree);

  // El `map` es el mismo que el local.
  const map = all(tree, 'map'); const localMap = all(localTree, 'map');
  if (map.length !== 1 || JSON.stringify(map[0]) !== JSON.stringify(localMap[0])) fail('PREPROD_NGINX_MAP_DIVERGES');

  const servers = all(tree, 'server');
  if (servers.length !== 4) fail('PREPROD_NGINX_SERVER_COUNT');
  const listens = server => all(server.children, 'listen').map(args);
  const byListen = needle => servers.filter(server => listens(server).some(l => l.split(' ')[0] === needle));
  // B4: ningun socket en un puerto privilegiado (< 1024): el proceso no tiene root ni NET_BIND_SERVICE.
  for (const server of servers) for (const l of listens(server)) { const port = Number(l.split(' ')[0].split(':').at(-1)); if (!Number.isInteger(port) || port < 1024) fail('PREPROD_NGINX_PRIVILEGED_PORT'); }

  // 8080 (publicado como 80): solo redireccion al origen exacto; nunca `$host` (redireccion abierta) ni contenido.
  const http = byListen(INTERNAL_HTTP_PORT); if (http.length !== 1) fail('PREPROD_NGINX_HTTP_SERVER');
  const redirect = all(http[0].children, 'return');
  if (redirect.length !== 1 || args(redirect[0]) !== '308 https://$server_name$request_uri') fail('PREPROD_NGINX_HTTP_REDIRECT');
  if (all(http[0].children, 'location').length !== 0 || !includes(http[0].children, SERVER_NAME_IMAGE_PATH)) fail('PREPROD_NGINX_HTTP_SERVER');

  // 8443 (publicado como 443) sin SNI valido: handshake rechazado y 421.
  const tlsServers = servers.filter(server => listens(server).some(l => l.startsWith(`${INTERNAL_HTTPS_PORT} ssl`)));
  if (tlsServers.length !== 2) fail('PREPROD_NGINX_TLS_SERVER_COUNT');
  const fallback = tlsServers.find(server => listens(server).some(l => /default_server/.test(l)));
  const main = tlsServers.find(server => server !== fallback);
  if (!fallback || !main) fail('PREPROD_NGINX_TLS_DEFAULT_SERVER');
  if (args(all(fallback.children, 'ssl_reject_handshake')[0] ?? { args: [] }) !== 'on') fail('PREPROD_NGINX_REJECT_HANDSHAKE');
  if (args(all(fallback.children, 'return')[0] ?? { args: [] }) !== '421') fail('PREPROD_NGINX_DEFAULT_421');

  const m = main.children;
  const one = (name, value, code) => { const found = all(m, name); if (found.length !== 1 || args(found[0]) !== value) fail(code); };
  if (listens(main).some(l => /default_server/.test(l))) fail('PREPROD_NGINX_MAIN_IS_DEFAULT');
  one('http2', 'on', 'PREPROD_NGINX_HTTP2');
  // Las redirecciones propias de Nginx (`/api` -> `/api/`, `/assets` -> `/assets/`) usarian el puerto del socket local (8443): el cliente no lo alcanza.
  one('port_in_redirect', 'off', 'PREPROD_NGINX_PORT_IN_REDIRECT');
  one('server_tokens', 'off', 'PREPROD_NGINX_SERVER_TOKENS');
  one('ssl_protocols', 'TLSv1.2 TLSv1.3', 'PREPROD_NGINX_SSL_PROTOCOLS');
  one('ssl_prefer_server_ciphers', 'off', 'PREPROD_NGINX_PREFER_CIPHERS');
  one('ssl_session_tickets', 'off', 'PREPROD_NGINX_SESSION_TICKETS');
  one('ssl_certificate', '/run/inktoy/tls/fullchain.pem', 'PREPROD_NGINX_CERT_PATH');
  one('ssl_certificate_key', '/run/inktoy/tls/privkey.pem', 'PREPROD_NGINX_KEY_PATH');
  const ciphers = all(m, 'ssl_ciphers'); if (ciphers.length !== 1 || WEAK_CIPHER.test(args(ciphers[0])) || !/ECDHE/.test(args(ciphers[0]))) fail('PREPROD_NGINX_CIPHERS');
  if (!includes(m, SERVER_NAME_IMAGE_PATH) || all(m, 'server_name').length !== 0) fail('PREPROD_NGINX_SERVER_NAME');
  if (all(m, 'add_header').length !== 0) fail('PREPROD_NGINX_SERVER_LEVEL_ADD_HEADER');
  if (includes(m, SPA_SNIPPET_IMAGE_PATH) !== 1 || includes(m, HSTS_IMAGE_PATH) !== 1) fail('PREPROD_NGINX_SERVER_INCLUDES');

  // Ubicaciones: mismas que las locales; HSTS en CADA contexto que declara su propio `add_header`.
  const locs = new Map(all(m, 'location').map(node => [args(node), node.children]));
  const localLocs = new Map(all(all(localTree, 'server')[0].children, 'location').map(node => [args(node), node.children]));
  if ([...locs.keys()].sort().join('|') !== ['/', '/api/', '= /index.html'].join('|')) fail('PREPROD_NGINX_LOCATION_SET');
  if (includes(locs.get('/api/'), HSTS_IMAGE_PATH) !== 1 || includes(locs.get('= /index.html'), HSTS_IMAGE_PATH) !== 1) fail('PREPROD_NGINX_HSTS_NOT_IN_LOCATION');
  if (includes(locs.get('/api/'), SPA_SNIPPET_IMAGE_PATH) !== 0) fail('PREPROD_NGINX_API_SPA_SNIPPET');
  if (includes(locs.get('/'), HSTS_IMAGE_PATH) !== 0 || all(locs.get('/'), 'add_header').length !== 0) fail('PREPROD_NGINX_ROOT_LOCATION_HEADERS');
  for (const key of ['/api/', '= /index.html', '/']) if (clean(locs.get(key)) !== clean(localLocs.get(key))) fail(`PREPROD_NGINX_LOCATION_DIVERGES:${key}`);
  // El bloque /api/ ademas cumple las garantias locales (una sola autoridad por cabecera, XFF sobrescrito, ...).
  const asLocal = `map $upstream_http_cache_control $inktoy_api_cache_control { default ""; "" "no-store"; } server { server_tokens off; include ${SPA_SNIPPET_IMAGE_PATH}; location /api/ { ${renderChildren(locs.get('/api/').filter(n => !(n.name === 'include' && n.args[0] === HSTS_IMAGE_PATH)))} } location = /index.html { add_header Cache-Control "no-cache" always; include ${SPA_SNIPPET_IMAGE_PATH}; } location / { try_files $uri $uri/ /index.html; } }`;
  validateNginxConf(asLocal);

  // Sonda de salud: solo bucle local dentro del contenedor, sin rutas de la aplicacion.
  const health = byListen('127.0.0.1:8081'); if (health.length !== 1) fail('PREPROD_NGINX_HEALTH_SERVER');
  const healthLocs = all(health[0].children, 'location'); if (healthLocs.length !== 1 || args(healthLocs[0]) !== '= /nginx-health') fail('PREPROD_NGINX_HEALTH_LOCATION');
}

/**
 * `nginx.production.main.conf` (B4): configuracion principal sin privilegios. Sin `user`; PID, bloqueo y temporales SOLO bajo /tmp (unico
 * directorio escribible del contenedor); registros a stdout/stderr; incluye exactamente `conf.d/*.conf`; ningun `server` aqui.
 */
export function validateProductionMainConf(text) {
  const tree = parseNginx(text);
  if (all(tree, 'user').length !== 0) fail('PREPROD_NGINX_MAIN_USER_DIRECTIVE');
  const top = (name, code) => { const found = all(tree, name); if (found.length !== 1) fail(code); return found[0]; };
  if (args(top('pid', 'PREPROD_NGINX_MAIN_PID')) !== `${WRITABLE_DIR}/nginx.pid`) fail('PREPROD_NGINX_MAIN_PID');
  if (args(top('lock_file', 'PREPROD_NGINX_MAIN_LOCK')) !== `${WRITABLE_DIR}/nginx.lock`) fail('PREPROD_NGINX_MAIN_LOCK');
  if (!/^\/dev\/stderr(?: |$)/.test(args(top('error_log', 'PREPROD_NGINX_MAIN_ERROR_LOG')))) fail('PREPROD_NGINX_MAIN_ERROR_LOG');
  if (all(tree, 'daemon').length !== 0 || all(tree, 'server').length !== 0) fail('PREPROD_NGINX_MAIN_UNEXPECTED_DIRECTIVE');
  const httpNode = top('http', 'PREPROD_NGINX_MAIN_HTTP'); const h = httpNode.children;
  if (!/^\/dev\/stdout /.test(args(all(h, 'access_log')[0] ?? { args: [] })) || all(h, 'access_log').length !== 1) fail('PREPROD_NGINX_MAIN_ACCESS_LOG');
  // Los cinco temporales de compilacion viven en /var/cache/nginx (propiedad de root): hay que redirigirlos todos o el arranque sin root falla.
  for (const name of ['client_body_temp_path', 'proxy_temp_path', 'fastcgi_temp_path', 'uwsgi_temp_path', 'scgi_temp_path']) {
    const found = all(h, name);
    if (found.length !== 1 || !found[0].args[0]?.startsWith(`${WRITABLE_DIR}/`) || found[0].args[0].includes('..')) fail('PREPROD_NGINX_MAIN_TEMP_PATH');
  }
  if (!includes(h, '/etc/nginx/conf.d/*.conf') || all(h, 'include').length !== 2) fail('PREPROD_NGINX_MAIN_INCLUDES');
  const writable = [...text.matchAll(/^\s*(?:pid|lock_file|\w+_temp_path|error_log|access_log)\s+(\S+)/gm)].map(match => match[1]);
  if (writable.some(path => path.startsWith('/') && !path.startsWith(`${WRITABLE_DIR}/`) && !path.startsWith('/dev/std'))) fail('PREPROD_NGINX_MAIN_WRITABLE_OUTSIDE_TMP');
}

/** Servicio `frontend` del compose productivo: sin root, sin capacidades, puertos externos intactos y un unico directorio escribible. */
export function validateProductionComposeFrontend(compose) {
  const text = compose.replace(/\r\n/g, '\n');
  const start = text.search(/^ {2}frontend:\s*$/m);
  if (start < 0) fail('PREPROD_NGINX_COMPOSE_SERVICE');
  const rest = text.slice(start + 1);
  const end = rest.search(/^\S/m); // el siguiente bloque de primer nivel (networks:)
  const block = (end < 0 ? rest : rest.slice(0, end)).split('\n').filter(line => !/^\s*#/.test(line)).join('\n');
  if (!new RegExp(`^ {4}user: "${NGINX_UID_GID}"$`, 'm').test(block)) fail('PREPROD_NGINX_COMPOSE_USER');
  if (/^ {4}(?:cap_add|privileged|network_mode|pid|ipc|devices|sysctls):/m.test(block) || /NET_BIND_SERVICE|CAP_/.test(block)) fail('PREPROD_NGINX_COMPOSE_PRIVILEGES');
  if (!/^ {4}<<: \*hardening$/m.test(block)) fail('PREPROD_NGINX_COMPOSE_HARDENING');
  const tmpfs = [...block.matchAll(/^ {4}tmpfs:\n((?: {6}- .*\n?)+)/gm)].flatMap(match => match[1].split('\n').filter(Boolean).map(line => line.replace(/^ {6}- /, '')));
  if (tmpfs.length !== 1 || !new RegExp(`^${WRITABLE_DIR}:size=\\d+m,uid=101,gid=101,mode=0700$`).test(tmpfs[0])) fail('PREPROD_NGINX_COMPOSE_TMPFS');
  const ports = [...block.matchAll(/^ {6}- "(.+)"$/gm)].map(match => match[1]).filter(value => /INKTOY_PRIVATE_BIND_IP/.test(value));
  const expected = [`\${INKTOY_PRIVATE_BIND_IP:?direccion de wg0 del servidor}:\${INKTOY_HTTP_PORT:-80}:${INTERNAL_HTTP_PORT}`, `\${INKTOY_PRIVATE_BIND_IP}:\${INKTOY_HTTPS_PORT:-443}:${INTERNAL_HTTPS_PORT}`];
  if (JSON.stringify(ports) !== JSON.stringify(expected)) fail('PREPROD_NGINX_COMPOSE_PORTS');
  if (!/127\.0\.0\.1:8081\/nginx-health/.test(block) || /^ {4}read_only:\s*false/m.test(block)) fail('PREPROD_NGINX_COMPOSE_HEALTH_OR_RO');
}

function renderChildren(nodes) {
  return nodes.map(node => {
    const quoted = value => (/[\s;{}$"]/.test(value) || value === '' ? `"${value}"` : value);
    const head = [node.name, ...node.args.map(quoted)].join(' ');
    return node.children ? `${head} { ${renderChildren(node.children)} }` : `${head};`;
  }).join(' ');
}

/** Dockerfile del frontend: la etapa `production` usa la MISMA imagen base fijada que la etapa final (local) y copia lo esperado. */
export function validateProductionDockerfile(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim());
  const froms = lines.map(line => /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?\s*$/i.exec(line)).filter(Boolean).map(match => ({ ref: match[1], name: match[2] }));
  const production = froms.find(from => from.name === 'production');
  const last = froms.at(-1);
  if (!production || !/^nginx:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}$/.test(production.ref)) fail('PREPROD_NGINX_DOCKERFILE_PRODUCTION_STAGE');
  if (last.name === 'production' || last.ref !== production.ref) fail('PREPROD_NGINX_DOCKERFILE_BASE_DRIFT');
  const start = lines.findIndex(line => /^FROM\s+\S+\s+AS\s+production\s*$/i.test(line));
  const end = lines.findIndex((line, index) => index > start && /^FROM\s/i.test(line));
  const stage = lines.slice(start + 1, end).filter(line => line && !line.startsWith('#'));
  // Unica instruccion RUN permitida: la correccion de BusyBox/ssl_client de la imagen base (remediacion de vulnerabilidades). Versiones EXACTAS
  // (sin `busybox` a secas ni otros paquetes) e iguales entre si, y siempre la PRIMERA instruccion de la etapa. Cualquier otro RUN (curl, wget,
  // npm...) o una version distinta entre paquetes la rechaza.
  const apk = /^RUN apk add --no-cache --upgrade "busybox=(\d+\.\d+\.\d+-r\d+)" "busybox-binsh=(\d+\.\d+\.\d+-r\d+)" "ssl_client=(\d+\.\d+\.\d+-r\d+)"$/.exec(stage[0] ?? '');
  if (!apk || new Set(apk.slice(1)).size !== 1) fail('PREPROD_NGINX_DOCKERFILE_PRODUCTION_STEPS');
  // B4: configuracion principal propia, puertos altos y `USER 101:101` como ULTIMA instruccion (nada despues puede volver a root).
  const expected = [
    'COPY nginx.production.main.conf /etc/nginx/nginx.conf',
    'COPY nginx.production.conf /etc/nginx/conf.d/default.conf',
    `COPY nginx-security-headers.conf ${SPA_SNIPPET_IMAGE_PATH}`,
    `COPY nginx-hsts.conf ${HSTS_IMAGE_PATH}`,
    'COPY --from=build /app/dist/erp-pos-frontend/browser/ /usr/share/nginx/html/',
    `EXPOSE ${INTERNAL_HTTP_PORT} ${INTERNAL_HTTPS_PORT}`,
    `USER ${NGINX_UID_GID}`,
  ];
  if (JSON.stringify(stage.slice(1)) !== JSON.stringify(expected)) fail('PREPROD_NGINX_DOCKERFILE_PRODUCTION_STEPS');
  // Nunca se copia material de TLS ni el nombre de host a la imagen.
  if (/(?:\.pem|\.crt|\.key|server-name)/i.test(stage.join('\n'))) fail('PREPROD_NGINX_DOCKERFILE_SECRET_IN_IMAGE');
  return { reference: production.ref, busyboxVersion: apk[1], user: NGINX_UID_GID };
}
