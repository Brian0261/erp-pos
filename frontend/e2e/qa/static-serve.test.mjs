import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { assertSpaResponseHeaders } from './security-headers.mjs';
import { startStaticServer } from './static-serve.mjs';

// `fetch` normalises dot segments before sending; a raw request keeps the exact path under test.
function raw(origin, path, method = 'GET') {
  const { hostname, port } = new URL(origin);
  return new Promise((resolveRequest, rejectRequest) => {
    const call = request({ hostname, port, path, method }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolveRequest({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8'),
        // Cruda (conserva duplicados): [{ name, value }].
        list: response.rawHeaders.reduce((all, item, index, source) => (index % 2 ? all : [...all, { name: item, value: source[index + 1] }]), []) }));
    });
    call.on('error', rejectRequest).end();
  });
}

describe('focal static server', () => {
  let workspace, root, server;

  before(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'inktoy-static-serve-'));
    root = join(workspace, 'browser');
    await mkdir(join(root, 'assets'), { recursive: true });
    await mkdir(join(workspace, 'outside'));
    await writeFile(join(root, 'index.html'), '<!doctype html><title>shell</title>');
    await writeFile(join(root, 'main.js'), 'export {};');
    await writeFile(join(root, 'assets', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    await writeFile(join(workspace, 'secret.txt'), 'outside-the-build');
    await writeFile(join(workspace, 'outside', 'secret.txt'), 'outside-the-build');
    await symlink(join(workspace, 'outside'), join(root, 'escape'), 'junction');
    server = await startStaticServer({ root });
  });

  after(async () => {
    await server?.close();
    await rm(workspace, { recursive: true, force: true });
  });

  it('listens on a loopback address with an operating-system assigned port', () => {
    const { hostname, port } = new URL(server.origin);
    assert.equal(hostname, '127.0.0.1');
    assert.ok(Number(port) > 0);
  });

  it('serves the build with content types and no caching', async () => {
    const shell = await raw(server.origin, '/');
    assert.equal(shell.status, 200);
    assert.match(shell.headers['content-type'], /^text\/html/);
    assert.equal(shell.headers['cache-control'], 'no-store');
    assert.match(shell.body, /shell/);
    assert.match((await raw(server.origin, '/main.js')).headers['content-type'], /javascript/);
    assert.equal((await raw(server.origin, '/assets/logo.svg')).headers['content-type'], 'image/svg+xml');
  });

  it('SEC-HEADERS-1 sends the canonical SPA security headers exactly once on every kind of response', async () => {
    const responses = [
      await raw(server.origin, '/'),
      await raw(server.origin, '/ventas/pos'),
      await raw(server.origin, '/main.js'),
      await raw(server.origin, '/assets/logo.svg'),
      await raw(server.origin, '/main.js', 'HEAD'),
      await raw(server.origin, '/missing.js'),
      await raw(server.origin, '/main.js', 'POST'),
      await raw(server.origin, '/api/v1/auth/me'),
      await raw(server.origin, '/%2e%2e/secret.txt'),
      await raw(server.origin, '/%'),
    ];
    assert.deepEqual(responses.map(response => response.status), [200, 200, 200, 200, 200, 404, 405, 403, responses[8].status, 400]);
    for (const response of responses) assertSpaResponseHeaders(response.list);
    assert.match(responses[0].headers['content-security-policy'], /script-src 'self'; script-src-attr 'none'/);
    assert.equal(responses[0].headers['x-frame-options'], 'DENY');
  });

  it('answers HEAD without a body', async () => {
    const head = await raw(server.origin, '/main.js', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body, '');
  });

  it('falls back to the shell for application routes but not for missing files', async () => {
    const route = await raw(server.origin, '/ventas/pos');
    assert.equal(route.status, 200);
    assert.match(route.body, /shell/);
    assert.equal((await raw(server.origin, '/missing.js')).status, 404);
  });

  it('accepts only GET and HEAD', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      const response = await raw(server.origin, '/main.js', method);
      assert.equal(response.status, 405, method);
      assert.equal(response.headers.allow, 'GET, HEAD');
    }
  });

  it('rejects and records every API request instead of proxying or falling back', async () => {
    const before = server.rejected.length;
    for (const path of ['/api', '/api/v1/auth/me', '/api/v2/sales?page=0', '/%61pi/v1/sales', '/api/v1/../v1/sales']) {
      const response = await raw(server.origin, path);
      assert.equal(response.status, 403, path);
      assert.doesNotMatch(response.body, /shell/);
    }
    assert.equal(server.rejected.length - before, 5);
    assert.ok(server.rejected.includes('GET /api/v1/auth/me'));
    assert.equal((await raw(server.origin, '/api/v1/sales', 'POST')).status, 405);
  });

  it('never serves anything outside the authorised directory', async () => {
    for (const path of ['/%2e%2e/secret.txt', '/..%2fsecret.txt', '/%2e%2e%2fsecret.txt', '/assets/..%2f..%2fsecret.txt', '/..\\secret.txt', '/%00', '/escape/secret.txt']) {
      const response = await raw(server.origin, path);
      assert.ok([400, 403, 404].includes(response.status), `${path} -> ${response.status}`);
      assert.doesNotMatch(response.body, /outside-the-build/, path);
    }
  });

  it('refuses non-loopback interfaces and a missing build', async () => {
    await assert.rejects(startStaticServer({ root, host: '0.0.0.0' }), /QA_STATIC_SERVER_LOOPBACK_ONLY/);
    await assert.rejects(startStaticServer({ root, host: 'localhost' }), /QA_STATIC_SERVER_LOOPBACK_ONLY/);
    await assert.rejects(startStaticServer({ root: join(workspace, 'outside') }), /QA_STATIC_SERVER_BUILD_MISSING/);
    await assert.rejects(startStaticServer({ root: join(workspace, 'does-not-exist') }), /QA_STATIC_SERVER_BUILD_MISSING/);
  });

  it('releases its port when closed', async () => {
    const second = await startStaticServer({ root });
    const { origin } = second;
    await second.close();
    await assert.rejects(raw(origin, '/'));
  });
});
