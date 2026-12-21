// Integration test for proxy/index.cjs — the CORS reader proxy. Boots the real
// proxy (gated) plus a tiny in-test origin server, and asserts that the proxy
// passes content through VERBATIM with permissive CORS (it no longer rewrites
// HTML — feed articles load live in a native view, not an in-iframe proxy view).
//
// The in-test upstream is on loopback, which the SSRF guard now blocks by
// default; the proxy is started with DK_PROXY_ALLOW_HOSTS=127.0.0.1 so the
// passthrough case can be exercised, while the SSRF tests below confirm that
// OTHER internal/metadata targets and non-http schemes are still refused.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { freePort, startServer, waitForServer, stopServer } from '../helpers/spawn-server.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOKEN = 'proxy-test-token';
let proc, origin, proxyBase, originBase;

const PAGE = '<html><head><title>t</title></head><body>hi<script>alert(1)</script></body></html>';
const FEED = '<?xml version="1.0"?><rss version="2.0"><channel><title>t</title></channel></rss>';

before(async () => {
  // Upstream origin: /frameok serves freely; /frameno refuses framing;
  // /feed.xml is the non-HTML case the proxy exists for.
  origin = http.createServer((req, res) => {
    if (req.url === '/feed.xml') {
      res.setHeader('content-type', 'application/rss+xml');
      return res.end(FEED);
    }
    if (req.url === '/frameno') res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('content-type', 'text/html');
    res.end(PAGE);
  });
  const originPort = await freePort();
  await new Promise((r) => origin.listen(originPort, '127.0.0.1', r));
  originBase = `http://127.0.0.1:${originPort}`;

  const proxyPort = await freePort();
  proxyBase = `http://127.0.0.1:${proxyPort}`;
  proc = startServer(join(root, 'proxy/index.cjs'), {
    DK_PROXY_PORT: String(proxyPort),
    DK_GATE_TOKEN: TOKEN,
    DK_PROXY_ALLOW_HOSTS: '127.0.0.1',   // permit the loopback test upstream
  });
  await waitForServer(`${proxyBase}/`, { headers: { 'x-dk-token': TOKEN } });
});

after(async () => {
  await stopServer(proc);
  await new Promise((r) => origin.close(r));
});

const get = (path) => fetch(`${proxyBase}${path}`, { headers: { 'x-dk-token': TOKEN } });

test('HTML is passed through verbatim with permissive CORS (no rewriting)', async () => {
  const r = await get(`/proxy?uri=${encodeURIComponent(originBase + '/frameok')}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  const html = await r.text();
  assert.equal(html, PAGE, 'returned unchanged — scripts kept, no <base> injected');
});

test('proxied HTML cannot become a live document on the proxy origin', async () => {
  const r = await get(`/proxy?uri=${encodeURIComponent(originBase + '/frameok')}`);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('content-security-policy'), 'sandbox');
  assert.equal(r.headers.get('content-disposition'), 'attachment');
});

test('a non-HTML response is not marked as an attachment', async () => {
  const r = await get(`/proxy?uri=${encodeURIComponent(originBase + '/feed.xml')}`);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('content-disposition'), null);
  assert.equal(await r.text(), FEED);
});

test('SSRF: a non-allowlisted internal target is refused (403)', async () => {
  // 169.254.169.254 = cloud-metadata; blocked even though 127.0.0.1 is allowed.
  const r = await get(`/proxy?uri=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`);
  assert.equal(r.status, 403);
});

test('SSRF: a private-range target is refused (403)', async () => {
  const r = await get(`/proxy?uri=${encodeURIComponent('http://10.0.0.1/')}`);
  assert.equal(r.status, 403);
});

test('SSRF: a non-http(s) scheme is refused (403)', async () => {
  const r = await get(`/proxy?uri=${encodeURIComponent('file:///etc/passwd')}`);
  assert.equal(r.status, 403);
});

test('OPTIONS preflight is answered with CORS once past the gate', async () => {
  const r = await fetch(`${proxyBase}/proxy`, { method: 'OPTIONS', headers: { 'x-dk-token': TOKEN } });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-methods'), 'GET,OPTIONS');
});

test('missing uri parameter is a 400', async () => {
  const r = await get('/proxy');
  assert.equal(r.status, 400);
});

test('the proxy is gated: no token → 401', async () => {
  const r = await fetch(`${proxyBase}/proxy?uri=${encodeURIComponent(originBase + '/frameok')}`);
  assert.equal(r.status, 401);
});

// Regression lock for the auto-ports fix: servers.cjs must propagate the RESOLVED
// DK_PROXY_PORT *and* DK_PUBLIC_PORT to the proxy child. When the router is
// auto-shifted off :8000 (a foreign squatter), the app loads from the shifted
// origin, so the proxy's gate must allow THAT origin. If servers.cjs only passed
// DK_PROXY_PORT (or neither), the proxy would fall back to appPort=8000 and
// refuse the app — the exact "works on the default ports, breaks when shifted"
// hole this PR closes.
describe('the proxy gate trusts the resolved public port (propagated by servers.cjs)', () => {
  const appPort = 18101;   // non-default router port the app actually loads from
  let pr2, base2;
  before(async () => {
    const p = await freePort();
    base2 = `http://127.0.0.1:${p}`;
    pr2 = startServer(join(root, 'proxy/index.cjs'), {
      DK_PROXY_PORT: String(p),
      DK_PUBLIC_PORT: String(appPort),   // what servers.cjs now passes via spawn env
      DK_GATE_TOKEN: TOKEN,
      DK_PROXY_ALLOW_HOSTS: '127.0.0.1',
    });
    await waitForServer(`${base2}/`, { headers: { 'x-dk-token': TOKEN } });
  });
  after(async () => { await stopServer(pr2); });

  test('a request from the RESOLVED app origin passes the gate with NO token', async () => {
    const r = await fetch(`${base2}/proxy?uri=${encodeURIComponent(originBase + '/feed.xml')}`, {
      headers: { Origin: `http://localhost:${appPort}` },
    });
    assert.equal(r.status, 200);
  });

  test('a request from the DEFAULT :8000 origin is refused (proves the resolved port was used)', async () => {
    const r = await fetch(`${base2}/proxy?uri=${encodeURIComponent(originBase + '/feed.xml')}`, {
      headers: { Origin: 'http://localhost:8000' },
    });
    assert.equal(r.status, 401);
  });
});
