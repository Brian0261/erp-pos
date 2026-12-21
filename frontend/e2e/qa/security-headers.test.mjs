import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';

import {
  assertApiResponseHeaders,
  assertNotePdf,
  assertServerHeaderHidesVersion,
  assertSpaCsp,
  assertSpaResponseHeaders,
  inspectPdf,
  loadRepositorySources,
  nginxImageReference,
  parseCsp,
  parseNginx,
  parseSnippet,
  readPngHeader,
  validateAngularBuild,
  validateBuiltIndexHtml,
  validateDockerfile,
  validateOpaquePng,
  validatePdfLogoAsset,
  validateNginxConf,
  validateSnippet,
  SPA_CSP_POLICY,
  SPA_OTHER_HEADERS,
  API_CSP,
} from './security-headers.mjs';
import { Blocked, parseArgs, rawRequest, resolveBaseUrlTarget } from './verify-nginx-headers.mjs';

const sources = loadRepositorySources();
// PREPROD-GATE-1 P1: el Dockerfile ahora tambien tiene una etapa `production` (repite la misma base y los mismos COPY). Las pruebas de mutacion
// de SEC-HEADERS-1 ejercen la etapa FINAL (local); la etapa `production` la cubre `nginx-production.test.mjs`.
const localStageDockerfile = sources.dockerfile.replace(/# PREPROD-GATE-1 P1: variante productiva[\s\S]*?(?=# Etapa final)/, '');

/** Cambia exactamente una aparicion de `from`; si la fuente cambia de forma, la prueba falla en vez de pasar en vacio. */
function mutate(text, from, to) {
  const index = text.indexOf(from);
  assert.ok(index >= 0 && text.indexOf(from, index + 1) < 0, `mutation anchor must occur exactly once: ${from}`);
  return text.slice(0, index) + to + text.slice(index + from.length);
}
const raw = (list) => list.map(([name, value]) => ({ name, value }));
const spaResponse = () => raw([
  ['Content-Security-Policy', [...Object.entries(SPA_CSP_POLICY)].map(([name, values]) => `${name} ${values.join(' ')}`).join('; ')],
  ...Object.entries(SPA_OTHER_HEADERS).map(([name, value]) => [name, value]),
  ['Server', 'nginx'],
]);

describe('SEC-HEADERS-1 canonical snippet', () => {
  it('accepts the repository snippet and exposes exactly the approved headers', () => {
    const headers = validateSnippet(sources.snippet);
    assert.deepEqual([...headers.keys()].sort(), ['content-security-policy', 'permissions-policy', 'referrer-policy', 'x-content-type-options', 'x-frame-options']);
  });

  it('is the approved least-privilege policy and nothing else', () => {
    const csp = assertSpaCsp(validateSnippet(sources.snippet).get('content-security-policy'));
    assert.deepEqual(Object.fromEntries(csp), SPA_CSP_POLICY);
  });

  // Each mutant weakens one material guarantee; every one must be rejected, with the code of the guarantee it breaks.
  const weakenings = [
    ["; script-src 'self';", "; script-src 'self' 'unsafe-inline';", /DANGEROUS_SCRIPT_SOURCE/],
    ["; script-src 'self';", "; script-src 'self' 'unsafe-eval';", /DANGEROUS_SCRIPT_SOURCE/],
    ["; script-src 'self';", "; script-src 'self' data:;", /DANGEROUS_SCRIPT_SOURCE/],
    ["; script-src 'self';", "; script-src 'self' https:;", /DANGEROUS_SCRIPT_SOURCE/],
    ["; script-src 'self';", "; script-src *;", /DANGEROUS_SCRIPT_SOURCE/],
    ["; script-src-attr 'none'", '', /DIRECTIVE_SET/],
    ["; script-src-attr 'none'", "; script-src-attr 'unsafe-inline'", /DANGEROUS_SCRIPT_SOURCE/],
    ["default-src 'none'", "default-src 'self'", /DIRECTIVE_VALUE/],
    ["default-src 'none'", "default-src 'none' https:", /DANGEROUS_SCRIPT_SOURCE/],
    ["; object-src 'none'", "; object-src 'self'", /DIRECTIVE_VALUE/],
    ["; worker-src 'none'", '', /DIRECTIVE_SET/],
    ["; worker-src 'none'", "; worker-src 'self'", /DIRECTIVE_VALUE/],
    // `blob:` was a temporary exception (precommit correction removed it): a worker is script execution, so any dangerous source is rejected.
    ["; worker-src 'none'", "; worker-src blob:", /DANGEROUS_SCRIPT_SOURCE/],
    ["; worker-src 'none'", "; worker-src 'none' blob:", /DANGEROUS_SCRIPT_SOURCE/],
    ["; worker-src 'none'", "; worker-src blob: https:", /DANGEROUS_SCRIPT_SOURCE/],
    ["; worker-src 'none'", "; worker-src data:", /DANGEROUS_SCRIPT_SOURCE/],
    ["; worker-src 'none'", "; worker-src *", /DANGEROUS_SCRIPT_SOURCE/],
    ["; script-src 'self';", "; script-src 'self' blob:;", /DANGEROUS_SCRIPT_SOURCE/],
    ["connect-src 'self' blob:", "connect-src 'self' blob: https:", /DIRECTIVE_VALUE/],
    ["connect-src 'self' blob:", "connect-src *", /DIRECTIVE_VALUE/],
    ["frame-src blob:", "frame-src blob: https:", /DIRECTIVE_VALUE/],
    ["frame-src blob:", "frame-src *", /DIRECTIVE_VALUE/],
    ["img-src 'self'", "img-src 'self' data:", /DIRECTIVE_VALUE/],
    ["; font-src 'self'", '', /DIRECTIVE_SET/],
    ["; base-uri 'self'", '', /DIRECTIVE_SET/],
    ["; form-action 'self'", '', /DIRECTIVE_SET/],
    ["form-action 'self'", "form-action *", /DIRECTIVE_VALUE/],
    ["frame-ancestors 'none'", "frame-ancestors 'self'", /DIRECTIVE_VALUE/],
    ["; frame-ancestors 'none'", '', /DIRECTIVE_SET/],
    ["style-src 'self' 'unsafe-inline'", "style-src 'self'", /DIRECTIVE_VALUE/],
    ["style-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' 'unsafe-eval'", /DANGEROUS_STYLE_SOURCE/],
    ["frame-ancestors 'none'", "frame-ancestors 'none'; frame-ancestors *", /DUPLICATE_DIRECTIVE/],
    ["frame-ancestors 'none'", "frame-ancestors 'none'; report-uri /csp", /DIRECTIVE_SET/],
    ["frame-ancestors 'none'", "frame-ancestors 'none'; upgrade-insecure-requests", /DIRECTIVE_SET/],
  ];
  for (const [from, to, code] of weakenings) {
    it(`rejects: ${from.trim()} -> ${to.trim() || '(removed)'}`, () => {
      assert.throws(() => validateSnippet(mutate(sources.snippet, from, to)), code);
    });
  }

  it('rejects structural drift in the other headers', () => {
    assert.throws(() => validateSnippet(mutate(sources.snippet, 'add_header X-Frame-Options "DENY" always;', '')), /HEADER_SET/);
    assert.throws(() => validateSnippet(mutate(sources.snippet, '"DENY"', '"SAMEORIGIN"')), /HEADER_VALUE/);
    assert.throws(() => validateSnippet(mutate(sources.snippet, '"nosniff"', '"sniff"')), /HEADER_VALUE/);
    assert.throws(() => validateSnippet(mutate(sources.snippet, '"same-origin"', '"unsafe-url"')), /HEADER_VALUE/);
    assert.throws(() => validateSnippet(mutate(sources.snippet, 'camera=(), ', '')), /HEADER_VALUE/);
    assert.throws(() => validateSnippet(sources.snippet + 'add_header Strict-Transport-Security "max-age=31536000" always;\n'), /HEADER_SET/);
    assert.throws(() => validateSnippet(sources.snippet + 'add_header Content-Security-Policy-Report-Only "default-src \'none\'" always;\n'), /HEADER_SET/);
    assert.throws(() => validateSnippet(sources.snippet + sources.snippet.split('\n').find(line => line.startsWith('add_header X-Frame')) + '\n'), /DUPLICATE_HEADER/);
    // Without `always` a 4xx/5xx would carry no protection.
    assert.throws(() => parseSnippet(mutate(sources.snippet, 'add_header X-Frame-Options "DENY" always;', 'add_header X-Frame-Options "DENY";')), /SNIPPET_LINE/);
    assert.throws(() => parseSnippet(sources.snippet + 'proxy_pass http://example.invalid;\n'), /SNIPPET_LINE/);
  });
});

describe('SEC-HEADERS-1 nginx.conf structure', () => {
  it('accepts the repository configuration', () => {
    assert.doesNotThrow(() => validateNginxConf(sources.nginxConf));
  });

  it('parses quoted values that contain semicolons and comments', () => {
    const tree = parseNginx('# c\nserver { add_header X "a; b" always; # tail\n location / { try_files $uri /i.html; } }');
    assert.deepEqual(tree[0].children[0].args, ['X', 'a; b', 'always']);
    assert.equal(tree[0].children[1].children[0].name, 'try_files');
    assert.throws(() => parseNginx('server { add_header X "oops; }'), /UNTERMINATED_QUOTE/);
    assert.throws(() => parseNginx('server { listen 80 }'), /MISSING_SEMICOLON/);
    assert.throws(() => parseNginx('server { listen 80;'), /UNBALANCED/);
  });

  const apiCsp = `add_header Content-Security-Policy "${API_CSP}" always;`;
  const breaks = [
    ['server_tokens off;', 'server_tokens on;', /SERVER_TOKENS/],
    ['  server_tokens off;\n', '', /SERVER_TOKENS/],
    ['include /etc/nginx/inktoy/security-headers.conf;\n\n  location /api/', 'location /api/', /SERVER_SNIPPET/],
    ['  include /etc/nginx/inktoy/security-headers.conf;\n\n  location /api/', '  add_header X-Extra "1" always;\n  include /etc/nginx/inktoy/security-headers.conf;\n\n  location /api/', /SERVER_LEVEL_ADD_HEADER/],
    ['    add_header Cache-Control "no-cache" always;\n    include /etc/nginx/inktoy/security-headers.conf;', '    add_header Cache-Control "no-cache" always;', /INDEX_SNIPPET/],
    ['add_header Cache-Control "no-cache" always;', 'add_header Cache-Control "public, max-age=31536000" always;', /INDEX_CACHE/],
    ['try_files $uri $uri/ /index.html;', 'try_files $uri $uri/ /index.html;\n    add_header X-Extra "1" always;', /ROOT_LOCATION_HEADERS/],
    ['try_files $uri $uri/ /index.html;', 'try_files $uri $uri/ /index.html;\n    include /etc/nginx/inktoy/security-headers.conf;', /ROOT_LOCATION_HEADERS/],
    [apiCsp, `add_header Content-Security-Policy "default-src 'none'" always;`, /API_CSP_DIRECTIVE_SET/],
    [apiCsp, `add_header Content-Security-Policy "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;`, /API_CSP_DIRECTIVE_VALUE/],
    [apiCsp, '', /API_HEADER_SET/],
    ['    proxy_hide_header X-Content-Type-Options;\n', '', /API_HIDDEN_HEADERS/],
    ['    proxy_hide_header X-Frame-Options;\n', '', /API_HIDDEN_HEADERS/],
    ['    proxy_hide_header X-Frame-Options;\n', '    proxy_hide_header X-Frame-Options;\n    proxy_hide_header Cache-Control;\n', /API_HIDDEN_HEADERS/],
    ['    proxy_hide_header X-Frame-Options;\n', '    proxy_hide_header X-Frame-Options;\n    proxy_hide_header Set-Cookie;\n', /API_HIDDEN_HEADERS/],
    ['add_header X-Content-Type-Options "nosniff" always;\n    proxy_hide_header X-Frame-Options;', 'proxy_hide_header X-Frame-Options;', /API_HEADER_SET/],
    ['add_header Cache-Control $inktoy_api_cache_control always;', 'add_header Cache-Control "no-store" always;', /API_CACHE_CONTROL/],
    ['add_header Cache-Control $inktoy_api_cache_control always;', 'add_header Cache-Control $inktoy_api_cache_control;', /ADD_HEADER_ALWAYS/],
    ['add_header Referrer-Policy "same-origin" always;', 'add_header Referrer-Policy "no-referrer" always;', /API_HEADER_VALUE/],
    ['    gzip off;', '    gzip on;', /GZIP/],
    ['proxy_set_header X-Forwarded-For $remote_addr;', 'proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;', /SESSION_PROXY_HEADERS/],
    ['proxy_pass http://backend:8080/api/;', 'proxy_pass http://backend:8080;', /PROXY_PASS/],
    ['    proxy_no_cache 1;', '    proxy_no_cache 0;', /PROXY_NO_CACHE/],
    ['  location /api/ {', '  add_header_inherit off;\n  location /api/ {', /FORBIDDEN_DIRECTIVE/],
    ['  location /api/ {', '  proxy_read_timeout 600s;\n  location /api/ {', /FORBIDDEN_DIRECTIVE/],
    ['  location /api/ {', '  error_page 404 /index.html;\n  location /api/ {', /FORBIDDEN_DIRECTIVE/],
    ['  location /api/ {', '  sub_filter_once off;\n  sub_filter "<head>" "<head><meta>";\n  location /api/ {', /NONCE_NOT_APPROVED/],
    ['  location = /index.html {', '  location /extra/ {\n    return 200;\n  }\n  location = /index.html {', /LOCATION_SET/],
    ['  location /api/ {\n    proxy_pass', '  location /api/ {\n    include /etc/nginx/inktoy/security-headers.conf;\n    proxy_pass', /API_SPA_SNIPPET/],
    ['add_header Referrer-Policy "same-origin" always;', 'add_header Strict-Transport-Security "max-age=31536000" always;\n    add_header Referrer-Policy "same-origin" always;', /HSTS_NOT_THIS_LAYER/],
    ['default "";\n  ""      "no-store";', 'default "no-store";\n  ""      "no-store";', /MAP_RULES/],
  ];
  for (const [from, to, code] of breaks) {
    it(`rejects: ${from.trim().split('\n')[0].slice(0, 60)} -> ${to.trim().split('\n')[0].slice(0, 50) || '(removed)'}`, () => {
      assert.throws(() => validateNginxConf(mutate(sources.nginxConf, from, to)), code);
    });
  }
});

describe('SEC-HEADERS-1 image, build and generated shell', () => {
  it('accepts the repository Dockerfile and exposes the pinned official image', () => {
    const image = validateDockerfile(sources.dockerfile);
    assert.match(image.reference, /^nginx:\d+\.\d+\.\d+-alpine@sha256:[0-9a-f]{64}$/);
    assert.equal(nginxImageReference(sources.dockerfile).digest, image.digest);
  });

  it('rejects a floating, unpinned or malformed final image', () => {
    const { reference } = nginxImageReference(sources.dockerfile);
    for (const replacement of ['nginx:alpine', 'nginx:latest', 'nginx:1.31.11-alpine', `nginx:alpine@${reference.split('@')[1]}`, `nginx:1.31.11-alpine@sha256:${'0'.repeat(63)}`, 'evil/nginx:1.31.11-alpine@sha256:' + '0'.repeat(64)]) {
      assert.throws(() => validateDockerfile(mutate(localStageDockerfile, reference, replacement)), /NGINX_IMAGE_NOT_PINNED/, replacement);
    }
  });

  it('keeps the snippet outside conf.d and requires it in the image', () => {
    assert.throws(() => validateDockerfile(mutate(localStageDockerfile, '/etc/nginx/inktoy/security-headers.conf', '/etc/nginx/conf.d/security-headers.conf')), /SNIPPET/);
    assert.throws(() => validateDockerfile(mutate(localStageDockerfile, 'COPY nginx-security-headers.conf /etc/nginx/inktoy/security-headers.conf', '')), /SNIPPET/);
    assert.throws(() => validateDockerfile(mutate(localStageDockerfile, 'COPY nginx.conf /etc/nginx/conf.d/default.conf', '')), /NGINX_CONF/);
  });

  it('requires critical CSS inlining to stay disabled with the rest of the optimization intact', () => {
    assert.doesNotThrow(() => validateAngularBuild(sources.angularJson));
    assert.throws(() => validateAngularBuild(mutate(sources.angularJson, '"inlineCritical": false', '"inlineCritical": true')), /INLINE_CRITICAL/);
    assert.throws(() => validateAngularBuild(mutate(sources.angularJson, '"inlineCritical": false,\n', '')), /INLINE_CRITICAL/);
    assert.throws(() => validateAngularBuild(mutate(sources.angularJson, '"scripts": true,\n                "styles"', '"scripts": false,\n                "styles"')), /OPTIMIZATION_REST/);
    const config = JSON.parse(sources.angularJson);
    config.projects['erp-pos-frontend'].architect.build.configurations.production.optimization = true;
    assert.throws(() => validateAngularBuild(config), /OPTIMIZATION/);
  });

  it('accepts a shell with only external same-origin scripts and rejects what script-src would block', () => {
    const good = '<!doctype html><html><head><link rel="stylesheet" href="styles-ABC123.css"></head><body><app-root></app-root><link rel="modulepreload" href="chunk-A.js"><script src="main-ABC.js" type="module"></script></body></html>';
    assert.doesNotThrow(() => validateBuiltIndexHtml(good));
    const bad = [
      good.replace('<head>', '<head><style>body{margin:0}</style>'),
      good.replace('href="styles-ABC123.css"', 'href="styles-ABC123.css" media="print" onload="this.media=\'all\'"'),
      good.replace('<script src="main-ABC.js" type="module"></script>', '<script src="main-ABC.js" type="module"></script><script>window.x=1</script>'),
      good.replace('src="main-ABC.js"', 'src="https://cdn.example.invalid/main.js"'),
      good.replace('src="main-ABC.js"', 'src="//cdn.example.invalid/main.js"'),
      good.replace('<app-root>', '<a href="javascript:void(0)"></a><app-root>'),
      good.replace('<body>', '<body onload="init()">'),
    ];
    for (const html of bad) assert.throws(() => validateBuiltIndexHtml(html), /SEC_HEADERS_INDEX/);
  });
});

describe('SEC-HEADERS-1 response assertions', () => {
  it('accepts a complete SPA response and rejects missing, duplicated or weakened headers', () => {
    assert.doesNotThrow(() => assertSpaResponseHeaders(spaResponse()));
    const base = spaResponse();
    assert.throws(() => assertSpaResponseHeaders(base.filter(entry => entry.name !== 'x-frame-options')), /HEADER_COUNT/);
    assert.throws(() => assertSpaResponseHeaders([...base, { name: 'x-content-type-options', value: 'nosniff' }]), /HEADER_COUNT/);
    assert.throws(() => assertSpaResponseHeaders([...base, { name: 'Content-Security-Policy', value: "frame-ancestors 'none'" }]), /CSP_COUNT/);
    assert.throws(() => assertSpaResponseHeaders(base.map(entry => entry.name === 'referrer-policy' ? { ...entry, value: 'unsafe-url' } : entry)), /HEADER_VALUE/);
    assert.throws(() => assertSpaResponseHeaders([...base, { name: 'Strict-Transport-Security', value: 'max-age=1' }]), /FORBIDDEN_HEADER/);
    assert.throws(() => assertSpaResponseHeaders([...base, { name: 'Content-Security-Policy-Report-Only', value: "default-src 'none'" }]), /FORBIDDEN_HEADER/);
  });

  it('accepts one API policy with one Cache-Control and rejects duplicates and the SPA policy', () => {
    const api = raw([['Content-Security-Policy', API_CSP], ['X-Content-Type-Options', 'nosniff'], ['X-Frame-Options', 'DENY'], ['Referrer-Policy', 'same-origin'], ['Cache-Control', 'no-store']]);
    assert.doesNotThrow(() => assertApiResponseHeaders(api, { cacheControl: 'no-store' }));
    assert.throws(() => assertApiResponseHeaders([...api, { name: 'X-Frame-Options', value: 'DENY' }]), /HEADER_COUNT/);
    assert.throws(() => assertApiResponseHeaders([...api, { name: 'Cache-Control', value: 'no-cache' }]), /CACHE_CONTROL_COUNT/);
    assert.throws(() => assertApiResponseHeaders(api, { cacheControl: 'public, max-age=60' }), /CACHE_CONTROL_VALUE/);
    assert.throws(() => assertApiResponseHeaders([...api, { name: 'Permissions-Policy', value: 'camera=()' }]), /API_PERMISSIONS_POLICY/);
    assert.throws(() => assertApiResponseHeaders(api.map(entry => entry.name === 'Content-Security-Policy' ? { ...entry, value: "default-src 'self'" } : entry)), /API_CSP/);
  });

  it('admits only the disabling value of the legacy X-XSS-Protection on API responses (Spring) and never on the SPA', () => {
    const api = raw([['Content-Security-Policy', API_CSP], ['X-Content-Type-Options', 'nosniff'], ['X-Frame-Options', 'DENY'], ['Referrer-Policy', 'same-origin'], ['Cache-Control', 'no-store']]);
    assert.doesNotThrow(() => assertApiResponseHeaders([...api, { name: 'X-XSS-Protection', value: '0' }]));
    assert.throws(() => assertApiResponseHeaders([...api, { name: 'X-XSS-Protection', value: '1; mode=block' }]), /XSS_PROTECTION/);
    assert.throws(() => assertApiResponseHeaders([...api, { name: 'X-XSS-Protection', value: '0' }, { name: 'X-XSS-Protection', value: '0' }]), /XSS_PROTECTION/);
    assert.throws(() => assertSpaResponseHeaders([...spaResponse(), { name: 'X-XSS-Protection', value: '0' }]), /FORBIDDEN_HEADER/);
  });

  it('requires the Server header to hide the nginx version', () => {
    assert.doesNotThrow(() => assertServerHeaderHidesVersion(raw([['Server', 'nginx']])));
    assert.throws(() => assertServerHeaderHidesVersion(raw([['Server', 'nginx/1.31.11']])), /SERVER_VERSION/);
    assert.throws(() => assertServerHeaderHidesVersion(raw([])), /SERVER_VERSION/);
  });

  it('parses CSP into directives and refuses an empty or malformed value', () => {
    assert.equal(parseCsp("a-b 'self' x:; c").get('c').length, 0);
    assert.throws(() => parseCsp(''), /CSP_EMPTY/);
    assert.throws(() => parseCsp('Bad_Name x'), /DIRECTIVE_NAME/);
  });
});

// --- Logo del PDF y PDF de la nota interna (worker-src 'none') -----------------------------------------------------------

/** PNG sintetico de 8 bits (sin pixeles utiles: el validador solo lee cabecera y bloques). */
function syntheticPng({ width = 4, height = 3, colorType = 2, depth = 8, interlace = 0, extra = [] } = {}) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = depth; header[9] = colorType; header[12] = interlace;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
    ...extra.map(([type, data]) => chunk(type, data ?? Buffer.alloc(0))), chunk('IDAT', deflateSync(Buffer.alloc(1))), chunk('IEND', Buffer.alloc(0))]);
}

/** Lee un PNG de 8 bits sin entrelazar (RGB o RGBA) y devuelve sus pixeles RGBA; solo para comprobar la copia sin alfa del logo. */
function decodePng(bytes) {
  const header = readPngHeader(bytes);
  assert.equal(header.depth, 8); assert.equal(header.interlace, 0);
  const channels = { 2: 3, 6: 4 }[header.colorType];
  assert.ok(channels, 'only RGB and RGBA are decoded');
  const data = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset); const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (type === 'IDAT') data.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = header.width * channels;
  const rows = Buffer.alloc(stride * header.height);
  for (let y = 0; y < header.height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const value = raw[y * (stride + 1) + 1 + i];
      const left = i >= channels ? rows[y * stride + i - channels] : 0;
      const up = y > 0 ? rows[(y - 1) * stride + i] : 0;
      const upLeft = y > 0 && i >= channels ? rows[(y - 1) * stride + i - channels] : 0;
      const paeth = () => { const p = left + up - upLeft, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft); return pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft; };
      rows[y * stride + i] = (value + [0, left, up, (left + up) >> 1, paeth()][filter]) & 0xff;
    }
  }
  return { width: header.width, height: header.height, channels, pixels: rows };
}

/** PDF minimo con la forma de los de pdfmake: pagina, fuente con ToUnicode, imagen incrustada y un texto de glifos hexadecimales. */
function syntheticPdf({ width = 226.77, height = 400, image = { filter: 'DCTDecode', colorSpace: 'DeviceRGB', smask: false }, images, text = 'NOTA 001', glyphs } = {}) {
  const alphabet = [...new Set(text)];
  const code = ch => (alphabet.indexOf(ch) + 1).toString(16).padStart(4, '0');
  const stream = (dict, data) => `${dict.replace('>>', `/Length ${Buffer.byteLength(data, 'latin1')} >>`)}\nstream\n${data}\nendstream`;
  const list = images ?? (image ? [image] : []);
  const used = glyphs ?? [...text].map(code).join('');
  const content = deflateSync(Buffer.from(`/F1 10 Tf [<${used}>] TJ`, 'latin1')).toString('latin1');
  const cmap = `beginbfchar\n${alphabet.map(ch => `<${code(ch)}> <${ch.charCodeAt(0).toString(16).padStart(4, '0')}>`).join('\n')}\nendbfchar`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources 4 0 R /Contents 5 0 R >>`,
    `<< /Font << /F1 6 0 R >> /XObject << ${list.map((_, index) => `/I${index + 1} ${8 + index * 2} 0 R`).join(' ')} >> >>`,
    stream('<< /Filter /FlateDecode >>', content),
    '<< /Type /Font /Subtype /Type0 /BaseFont /Synthetic /ToUnicode 7 0 R >>',
    stream('<< >>', cmap),
    ...list.flatMap((item, index) => [
      stream(`<< /Type /XObject /Subtype /Image /Width 4 /Height 3 /ColorSpace /${item.colorSpace} /BitsPerComponent 8 /Filter /${item.filter}${item.smask ? ` /SMask ${9 + index * 2} 0 R` : ''} >>`, 'pixels'),
      item.smask ? stream('<< /Type /XObject /Subtype /Image /Width 4 /Height 3 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode >>', 'alpha') : '<< /Unused true >>',
    ]),
  ];
  const body = objects.map((object, index) => `${index + 1} 0 obj\n${object}\nendobj\n`).join('');
  return Buffer.from(`%PDF-1.3\n${body}trailer\n<< /Root 1 0 R >>\n%%EOF\n`, 'latin1');
}

describe('SEC-HEADERS-1 PDF logo and PDFs without Workers (worker-src none)', () => {
  it('accepts the repository PDF logo: opaque RGB, same size as the brand logo', () => {
    const png = validatePdfLogoAsset(sources.pdfLogo, sources.brandLogo);
    assert.deepEqual([png.colorType, png.depth, png.interlace, png.chunks.includes('tRNS')], [2, 8, 0, false]);
    assert.equal(readPngHeader(sources.brandLogo).colorType, 6, 'the brand logo is the RGBA original that must never be sent to pdfkit as is');
  });

  it('keeps the PDF logo equal to the brand logo flattened over white, pixel by pixel', () => {
    const brand = decodePng(sources.brandLogo), flat = decodePng(sources.pdfLogo);
    assert.deepEqual([flat.width, flat.height, flat.channels], [brand.width, brand.height, 3]);
    let different = 0;
    for (let pixel = 0; pixel < brand.width * brand.height; pixel++) {
      const alpha = brand.pixels[pixel * 4 + 3];
      for (let channel = 0; channel < 3; channel++) {
        const expected = Math.round((brand.pixels[pixel * 4 + channel] * alpha + 255 * (255 - alpha)) / 255);
        if (flat.pixels[pixel * 3 + channel] !== expected) different++;
      }
    }
    assert.equal(different, 0);
  });

  // Each mutant changes one property that makes pdfkit decode pixels in a Worker (or breaks the asset); every one must be rejected.
  const pngMutants = [
    ['an alpha channel (RGBA)', { colorType: 6 }, /PNG_HAS_ALPHA_OR_PALETTE/],
    ['gray with alpha', { colorType: 4 }, /PNG_HAS_ALPHA_OR_PALETTE/],
    ['a palette (indexed)', { colorType: 3 }, /PNG_HAS_ALPHA_OR_PALETTE/],
    ['a tRNS transparency chunk', { extra: [['tRNS', Buffer.from([0, 0, 0, 0, 0, 0])]] }, /PNG_TRANSPARENCY/],
    ['interlacing', { interlace: 1 }, /PNG_INTERLACED/],
    ['16 bits per channel', { depth: 16 }, /PNG_DEPTH/],
    ['other dimensions than the brand logo', { width: 5 }, /PNG_DIMENSIONS/],
  ];
  for (const [name, options, code] of pngMutants) {
    it(`rejects a PDF logo with ${name}`, () => {
      assert.throws(() => validatePdfLogoAsset(syntheticPng(options), syntheticPng({ colorType: 6 })), code);
    });
  }
  it('accepts opaque grayscale and RGB PNGs and rejects anything that is not a whole PNG', () => {
    for (const colorType of [0, 2]) assert.doesNotThrow(() => validateOpaquePng(syntheticPng({ colorType })));
    assert.throws(() => validateOpaquePng(Buffer.from('not a png at all, definitely not a png')), /PNG_SIGNATURE/);
    assert.throws(() => validateOpaquePng(syntheticPng().subarray(0, 40)), /PNG_STRUCTURE/);
    assert.throws(() => validateOpaquePng(Buffer.concat([syntheticPng(), Buffer.from('trailing')])), /PNG_STRUCTURE/);
  });

  it('reads the pages, the image and the text of a PDF (decoded through each font ToUnicode)', () => {
    const inspection = inspectPdf(syntheticPdf({ text: 'TOTAL S/ 150.00' }));
    assert.deepEqual(inspection.pages.map(page => [page.width, page.height]), [[226.77, 400]]);
    assert.deepEqual(inspection.images, [{ width: 4, height: 3, filter: 'DCTDecode', colorSpace: 'DeviceRGB', hasSMask: false, hasMask: false }]);
    assert.equal(inspection.text, 'TOTAL S/ 150.00');
  });

  it('accepts a whole note PDF per profile and rejects each way it can break', () => {
    const a4 = { image: { filter: 'FlateDecode', colorSpace: 'DeviceRGB', smask: false }, width: 595.28, height: 841.89 };
    const good = [['a4', syntheticPdf(a4)], ['ticket80', syntheticPdf({ width: 226.77 })], ['ticket58', syntheticPdf({ width: 164.41 })]];
    for (const [profile, pdf] of good) assert.doesNotThrow(() => assertNotePdf(inspectPdf(pdf), { profile, expectedText: ['NOTA', '001'] }), profile);
    const ask = (pdf, profile = 'ticket80', expectedText = ['NOTA']) => assertNotePdf(inspectPdf(pdf), { profile, expectedText });
    assert.throws(() => ask(syntheticPdf({ width: 200 })), /PAGE_SIZE/);
    assert.throws(() => ask(syntheticPdf({ ...a4, width: 595.28, height: 800 }), 'a4'), /PAGE_SIZE/);
    assert.throws(() => ask(syntheticPdf({ images: [] })), /IMAGE_COUNT/);
    assert.throws(() => ask(syntheticPdf({ images: [{ filter: 'DCTDecode', colorSpace: 'DeviceRGB' }, { filter: 'DCTDecode', colorSpace: 'DeviceRGB' }] })), /IMAGE_COUNT/);
    // The baseline shape: an RGB image plus its alpha soft mask (what a PNG with alpha becomes, and what needed the Worker).
    assert.throws(() => ask(syntheticPdf({ ...a4, image: { ...a4.image, smask: true } }), 'a4'), /IMAGE_TRANSPARENCY/);
    assert.throws(() => ask(syntheticPdf({ width: 226.77, image: { filter: 'DCTDecode', colorSpace: 'DeviceRGB', smask: true } })), /IMAGE_TRANSPARENCY/);
    assert.throws(() => ask(syntheticPdf({ ...a4, image: { filter: 'DCTDecode', colorSpace: 'DeviceRGB' } }), 'a4'), /IMAGE_FORMAT/);
    assert.throws(() => ask(syntheticPdf({ ...a4, image: { filter: 'FlateDecode', colorSpace: 'DeviceGray' } }), 'a4'), /IMAGE_FORMAT/);
    assert.throws(() => ask(syntheticPdf({ width: 226.77, image: { filter: 'FlateDecode', colorSpace: 'DeviceRGB' } })), /IMAGE_FORMAT/);
    assert.throws(() => ask(syntheticPdf({ text: 'NOTA 001' }), 'ticket80', ['TOTAL']), /TEXT_MISSING/);
    assert.throws(() => ask(syntheticPdf({ text: 'NOTA 001', glyphs: '0001ffff' })), /TEXT_UNDECODABLE/);
    assert.throws(() => assertNotePdf(inspectPdf(syntheticPdf()), { profile: 'ticket90', expectedText: [] }), /PROFILE/);
  });

  it('refuses what is not a whole PDF', () => {
    assert.throws(() => inspectPdf(Buffer.from('<html>not a pdf</html>')), /PDF_SHAPE/);
    assert.throws(() => inspectPdf(syntheticPdf().subarray(0, 200)), /PDF_SHAPE/);
    assert.throws(() => inspectPdf(Buffer.from('%PDF-1.3\n%%EOF\n')), /PDF_NO_PAGES/);
  });
});

// --- Destino restringido del runner de Nginx real (sin --allow-host) -----------------------------------------------------
// Solo datos sinteticos: las direcciones rechazadas nunca se contactan (la validacion es previa a cualquier conexion) y los unicos
// servidores son sockets efimeros en 127.0.0.1 creados por la propia prueba.

const RUNNER = fileURLToPath(new URL('./verify-nginx-headers.mjs', import.meta.url));
const blockedWith = code => error => error instanceof Blocked && error.message === `NGINX_HEADERS_BASE_URL_${code}`;

describe('SEC-HEADERS-1 restricted runner destination (loopback literals only, read only, no exceptions)', () => {
  it('accepts only the canonical loopback literals and marks the target read only', () => {
    const accepted = [
      ['http://127.0.0.1', '127.0.0.1', 80], ['http://127.0.0.1/', '127.0.0.1', 80], ['http://127.0.0.1:8080', '127.0.0.1', 8080],
      ['http://127.0.0.1:8080/', '127.0.0.1', 8080], ['http://127.255.255.254:1', '127.255.255.254', 1], ['http://127.0.0.1:65535', '127.0.0.1', 65535],
      ['http://[::1]', '::1', 80], ['http://[::1]:3000', '::1', 3000], ['http://[::1]:3000/', '::1', 3000],
    ];
    for (const [input, host, port] of accepted) assert.deepEqual(resolveBaseUrlTarget(input), { host, port, readOnly: true }, input);
  });

  const rejected = {
    // external, private, link-local/metadata and every alternative spelling of a loopback address: none is normalized, all are refused
    NOT_AUTHORIZED: ['http://example.com', 'http://staging.example.com:8080', 'http://localhost', 'http://localhost:8080', 'http://LOCALHOST:8080', 'http://0.0.0.0:80',
      'http://10.0.0.5', 'http://172.16.0.1', 'http://192.168.1.10:8080', 'http://169.254.169.254', 'http://8.8.8.8', 'http://2130706433', 'http://0x7f.0.0.1', 'http://0177.0.0.1',
      'http://127.1', 'http://127.0.1', 'http://127.0.0.256', 'http://127.0.0.01', 'http://0127.0.0.1', 'http://127.0.0.1.nip.io', 'http://127.0.0.1.evil.test',
      'http://[::ffff:127.0.0.1]', 'http://[0:0:0:0:0:0:0:1]', 'http://[::2]', 'http://[::]', 'http://[2001:db8::1]', 'http://[fe80::1]', 'http://[::1', 'http://',
      'https://example.com', 'https://10.0.0.1:8443'],
    CREDENTIALS: ['http://user:pass@127.0.0.1', 'http://user@127.0.0.1:8080', 'http://@127.0.0.1', 'http://127.0.0.1@evil.com', 'http://evil.com@127.0.0.1', 'http://127.0.0.1:80@evil.com'],
    AMBIGUOUS: ['http://127.0.0.1 ', ' http://127.0.0.1', 'http://127.0.0.1\n', 'http://127.0.0.1\t', 'http://127.0.0.1\\@evil.com', 'http://127.0.0.1\\', 'http://127.0.0.1?x=1',
      'http://127.0.0.1/?x=1', 'http://127.0.0.1#frag', 'http://127.0.0.1%2e', 'http://127.0.0.1%00', 'http://[::1%25eth0]', 'http://１２７.0.0.1', 'http://127.0.0.1\u0000', 'http://127.0.0.1​'],
    INVALID: ['', '127.0.0.1:8080', '//127.0.0.1', 'ftp://127.0.0.1', 'file:///etc/passwd', 'javascript:alert(1)', 'HTTP://127.0.0.1', 'Http://127.0.0.1', 'http:127.0.0.1',
      'http://127.0.0.1/path', 'http://127.0.0.1//', 'http://127.0.0.1:0', 'http://127.0.0.1:65536', 'http://127.0.0.1:99999', 'http://127.0.0.1:080', 'http://127.0.0.1:80x',
      'http://127.0.0.1:', 'http://127.0.0.1:8080.evil.com', 'http://127.0.0.1:-1', 'http://127.0.0.1:123456', `http://127.0.0.1:${'1'.repeat(80)}`],
    HTTPS_UNSUPPORTED: ['https://127.0.0.1', 'https://127.0.0.1:8443', 'https://[::1]', 'https://[::1]:8443/'],
  };
  for (const [code, inputs] of Object.entries(rejected)) {
    it(`rejects ${code}`, () => {
      for (const input of inputs) assert.throws(() => resolveBaseUrlTarget(input), blockedWith(code), JSON.stringify(input));
    });
  }
  it('rejects what is not text', () => {
    for (const input of [undefined, null, 8080, {}, [], ['http://127.0.0.1'], true]) assert.throws(() => resolveBaseUrlTarget(input), blockedWith('INVALID'));
  });

  it('has no bypass flag: --allow-host and every variant are unknown arguments and no allow list exists', () => {
    const base = ['--base-url', 'http://127.0.0.1:8080'];
    for (const extra of [['--allow-host', 'example.com'], ['--allow-host=example.com'], ['--allow-hosts', 'example.com'], ['--allow-any'], ['--allow'], ['--no-restrict'], ['--allow-external']]) {
      assert.throws(() => parseArgs([...base, ...extra]), error => error instanceof Blocked && error.message === 'NGINX_HEADERS_ARGUMENT_UNKNOWN', extra.join(' '));
    }
    assert.deepEqual(Object.keys(parseArgs(base)).sort(), ['baseUrl', 'dist', 'out']);
    assert.throws(() => parseArgs(['--base-url']), error => error instanceof Blocked && error.message === 'NGINX_HEADERS_ARGUMENT_MISSING');
    assert.ok(!readFileSync(RUNNER, 'utf8').includes('allow-host'.concat('s')), 'the runner keeps no allow list');
  });

  it('the program refuses an unauthorized destination before any connection (exit 2, BLOCKED)', () => {
    for (const args of [['--base-url', 'http://example.com'], ['--base-url', 'http://10.0.0.5:8080'], ['--base-url', 'http://127.0.0.1@evil.com'],
      ['--base-url', 'https://127.0.0.1:8443'], ['--base-url', 'http://127.0.0.1:8080', '--allow-host', '127.0.0.1']]) {
      const run = spawnSync(process.execPath, [RUNNER, ...args], { encoding: 'utf8', timeout: 30_000 });
      assert.equal(run.status, 2, args.join(' '));
      assert.match(run.stderr, /^NGINX_HEADERS_BLOCKED: NGINX_HEADERS_(BASE_URL_(NOT_AUTHORIZED|CREDENTIALS|HTTPS_UNSUPPORTED)|ARGUMENT_UNKNOWN)/, args.join(' '));
      assert.doesNotMatch(run.stdout, /PASS|FAIL/, 'no check ran');
    }
  });

  /** Servidor sintetico de loopback que registra cada peticion que recibe. */
  const listen = handler => new Promise(done => {
    const seen = [];
    const server = http.createServer((request, response) => { seen.push(`${request.method} ${request.url}`); handler(request, response); });
    server.listen(0, '127.0.0.1', () => done({ server, seen, port: server.address().port }));
  });
  const close = ({ server }) => new Promise(done => { server.closeAllConnections?.(); server.close(done); });

  it('the client only sends GET and HEAD to a restricted target and refuses anything else without connecting', async () => {
    const stack = await listen((request, response) => response.end('ok'));
    try {
      const target = resolveBaseUrlTarget(`http://127.0.0.1:${stack.port}`);
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'TRACE', 'CONNECT', 'get']) {
        await assert.rejects(rawRequest({ ...target, method, path: '/x' }), /NGINX_HEADERS_READ_ONLY_TARGET/, method);
      }
      assert.deepEqual(stack.seen, [], 'nothing reached the server');
      assert.equal((await rawRequest({ ...target, path: '/a' })).status, 200);
      assert.equal((await rawRequest({ ...target, method: 'HEAD', path: '/b' })).status, 200);
      assert.deepEqual(stack.seen, ['GET /a', 'HEAD /b']);
    } finally { await close(stack); }
  });

  it('never follows a redirect: a 302 to another host, another port or a metadata address stays a 302 and nothing else is contacted', async () => {
    const elsewhere = await listen((request, response) => response.end('escaped'));
    const origin = await listen((request, response) => {
      const to = { '/loopback': `http://127.0.0.1:${elsewhere.port}/escaped`, '/external': 'http://external.invalid/escaped', '/metadata': 'http://169.254.169.254/latest/meta-data/', '/relative': '/landing' }[request.url];
      response.writeHead(302, { Location: to ?? '/' }).end();
    });
    try {
      const target = resolveBaseUrlTarget(`http://127.0.0.1:${origin.port}`);
      for (const path of ['/loopback', '/external', '/metadata', '/relative']) {
        const response = await rawRequest({ ...target, path });
        assert.equal(response.status, 302, path);
      }
      assert.deepEqual(origin.seen, ['GET /loopback', 'GET /external', 'GET /metadata', 'GET /relative'], 'one request per path, no follow-up');
      assert.deepEqual(elsewhere.seen, [], 'the redirect target never received a request');
    } finally { await close(origin); await close(elsewhere); }
  });

  it('a restricted run against a server that is not the SPA fails every check without leaving the destination', async () => {
    const stack = await listen((request, response) => response.writeHead(302, { Location: 'http://external.invalid/' }).end());
    try {
      const run = await new Promise(done => {
        const child = spawn(process.execPath, [RUNNER, '--base-url', `http://127.0.0.1:${stack.port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
        let out = ''; child.stdout.on('data', chunk => { out += chunk; }); child.stderr.on('data', chunk => { out += chunk; });
        child.on('close', status => done({ status, out }));
      });
      assert.equal(run.status, 2);
      assert.match(run.out, /NGINX_HEADERS_ERROR: NGINX_HEADERS_BASE_URL_UNREACHABLE/);
      assert.deepEqual(stack.seen, ['GET /index.html'], 'one read, no redirect followed');
    } finally { await close(stack); }
  });
});
