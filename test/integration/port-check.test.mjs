// Integration test for electron-config/port-check.cjs — how the app tells its own
// server from another program on the port. Real sockets on ephemeral ports: the
// real router, and stand-ins for the other programs it must not mistake for it.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { freePort, startServer, waitForServer, stopServer } from '../helpers/spawn-server.mjs';
import { whoAnswers } from '../../electron-config/port-check.cjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOKEN = 'port-check-token';
let router, routerPort;

// A stand-in program in this process; returns the listening server.
function listen(server, host = '127.0.0.1', port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}
const close = (s) => new Promise((r) => s.close(r));

before(async () => {
  routerPort = await freePort();
  router = startServer(join(root, 'router/index.cjs'), {
    DK_PUBLIC_PORT: String(routerPort),
    DK_CSS_INTERNAL_PORT: String(await freePort()),
    DK_GATE_TOKEN: TOKEN,
    DK_ENGINE_DIR: root,
  });
  await waitForServer(`http://127.0.0.1:${routerPort}/__/dk/health`);
});
after(() => stopServer(router));

test('nothing on the port → none', async () => {
  assert.equal(await whoAnswers(await freePort(), 'router', TOKEN), 'none');
});

test('this install\'s router → ours', async () => {
  assert.equal(await whoAnswers(routerPort, 'router', TOKEN), 'ours');
});

test('a dk server holding a different token → other', async () => {
  assert.equal(await whoAnswers(routerPort, 'router', 'some-other-install'), 'other');
});

test('a dk server of another kind on the port → other', async () => {
  // The proxy landing on the router's port must not pass for the router.
  assert.equal(await whoAnswers(routerPort, 'proxy', TOKEN), 'other');
});

test('a program that answers 404 to everything → other', async () => {
  const s = await listen(http.createServer((_q, r) => { r.writeHead(404); r.end('not found'); }));
  try { assert.equal(await whoAnswers(s.address().port, 'router', TOKEN), 'other'); }
  finally { await close(s); }
});

test('a program that copies the fixed text → other', async () => {
  const s = await listen(http.createServer((_q, r) => { r.writeHead(200); r.end('dk:ok router'); }));
  try { assert.equal(await whoAnswers(s.address().port, 'router', TOKEN), 'other'); }
  finally { await close(s); }
});

test('a program that passes the question on to the real router → other', async () => {
  // The proof names the port it was made for, so one borrowed from a dk server
  // on another port does not fit.
  const s = await listen(http.createServer(async (q, r) => {
    const up = await fetch(`http://127.0.0.1:${routerPort}${q.url}`);
    r.writeHead(up.status); r.end(await up.text());
  }));
  try { assert.equal(await whoAnswers(s.address().port, 'router', TOKEN), 'other'); }
  finally { await close(s); }
});

test('a program that speaks no HTTP → other', async () => {
  const s = await listen(net.createServer((sock) => { sock.on('error', () => {}); sock.resume(); sock.end('hello\r\n\r\n'); }));
  try { assert.equal(await whoAnswers(s.address().port, 'router', TOKEN), 'other'); }
  finally { await close(s); }
});

test('a program on the IPv6 loopback only → other', async (t) => {
  // "localhost" can resolve to ::1, where no dk server listens, so anything
  // there is another program even while 127.0.0.1 is free.
  const port = await freePort();
  let s;
  try { s = await listen(http.createServer((_q, r) => { r.writeHead(404); r.end(); }), '::1', port); }
  catch { return t.skip('no IPv6 loopback on this machine'); }
  try { assert.equal(await whoAnswers(port, 'router', TOKEN), 'other'); }
  finally { await close(s); }
});
