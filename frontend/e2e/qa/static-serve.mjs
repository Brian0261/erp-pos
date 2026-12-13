import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

import { readSpaHeaders } from './security-headers.mjs';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1']);
const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
});

const isApiPath = pathname => pathname === '/api' || pathname.startsWith('/api/');
const insideRoot = (root, path) => path === root || path.startsWith(root + sep);

/**
 * Serves one already built frontend directory for the focal Playwright gate.
 *
 * It is deliberately not a development server or a proxy: loopback only, GET/HEAD only, nothing outside `root`,
 * and every `/api` request that reaches it (that is, one the spec did not intercept in the browser) is rejected
 * and recorded instead of being forwarded anywhere. Unknown extension-less paths fall back to `index.html`
 * like the production SPA routing; unknown files are a 404.
 *
 * SEC-HEADERS-1: every response (200, fallback, 400, 403, 404, 405, 500) carries the SPA security headers read from the
 * canonical nginx snippet (`frontend/nginx-security-headers.conf`) and validated against the approved policy, so the browser
 * specs of this gate run under the REAL enforced Content-Security-Policy instead of a development server without one. If the
 * snippet drifts from the approved policy this server refuses to start.
 *
 * `port` defaults to 0 so the operating system assigns a free port: this server can never be confused with
 * another process' server, and nothing is ever reused.
 */
export async function startStaticServer({ root, host = '127.0.0.1', port = 0 }) {
  if (!LOOPBACK_HOSTS.has(host)) throw new Error('QA_STATIC_SERVER_LOOPBACK_ONLY');
  const base = await realpath(resolve(root)).catch(() => null);
  if (!base || !(await stat(join(base, 'index.html')).then(info => info.isFile()).catch(() => false))) {
    throw new Error('QA_STATIC_SERVER_BUILD_MISSING');
  }
  const rejected = [];
  const securityHeaders = Object.fromEntries(readSpaHeaders());

  const server = createServer(async (request, response) => {
    const reject = (status, headers = {}) => { response.writeHead(status, { 'Cache-Control': 'no-store', ...securityHeaders, ...headers }).end(); };
    try {
      if (!['GET', 'HEAD'].includes(request.method ?? '')) return reject(405, { Allow: 'GET, HEAD' });
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://127.0.0.1').pathname);
      } catch {
        return reject(400);
      }
      if (pathname.includes('\0') || pathname.includes('\\')) return reject(400);
      if (isApiPath(pathname)) {
        rejected.push(`${request.method} ${pathname}`);
        return reject(403);
      }
      const candidate = resolve(base, '.' + pathname);
      if (!insideRoot(base, candidate)) return reject(403);
      let file = await realpath(candidate).catch(() => null);
      if (file !== null && !insideRoot(base, file)) return reject(403);
      const isFile = file !== null && await stat(file).then(info => info.isFile()).catch(() => false);
      if (!isFile) {
        if (extname(pathname)) return reject(404);
        file = join(base, 'index.html');
      }
      response.writeHead(200, {
        'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
        ...securityHeaders,
      });
      if (request.method === 'HEAD') return void response.end();
      createReadStream(file).on('error', () => response.destroy()).pipe(response);
    } catch {
      if (!response.headersSent) reject(500); else response.destroy();
    }
  });

  await new Promise((resolveListening, rejectListening) => {
    server.once('error', rejectListening);
    server.listen(port, host, resolveListening);
  });
  const address = server.address();
  const origin = `http://${host === '::1' ? '[::1]' : host}:${address.port}`;
  return {
    origin,
    rejected,
    close: () => new Promise(resolveClosed => {
      server.close(() => resolveClosed());
      server.closeAllConnections();
    }),
  };
}
