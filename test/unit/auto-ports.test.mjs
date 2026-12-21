// Unit tests for auto-ports.cjs — the DK_AUTO_PORTS port resolver.
//
// resolvePorts must:
//   - be a no-op when auto is off (default; preserves existing behaviour & tests),
//   - leave a port alone when it is FREE (dk will spawn there),
//   - leave a port alone when it is a dk server (reuse, health marker present),
//   - SHIFT a port away from a FOREIGN occupant (plain non-dk responder) to the
//     first free port above it,
//   - keep the original when no free port is found in range.
//
// The resolver probes synchronously by shelling out to process.execPath (node
// here), so these tests run a tiny real foreign http server + a tiny real dk
// server to drive the classification end-to-end.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { resolvePorts } from '../../electron-config/auto-ports.cjs';

// A free loopback port.
function freeLoopbackPort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// Run a tiny marker/foreign server in its OWN process. This matters: the resolver
// probes ports SYNCHRONOUSLY via spawnSync, which blocks the calling (parent)
// event loop — so any occupied-port process the probe dials must be a separate OS
// process (exactly as in production), not a listener in this same process (which
// would deadlock the probe and report a spurious timeout/'foreign').
function startOccupant({ body = 'plain 404 server', status = 404 } = {}) {
  const script = `
    const http = require('node:http');
    const s = http.createServer((_q, r) => {
      if (_q.url === '/__/dk/health') { r.writeHead(200); return r.end(${JSON.stringify(body)}); }
      r.writeHead(${status}); r.end('${body}');
    });
    s.listen(0, '127.0.0.1', () => process.stdout.write(String(s.address().port) + '\\n'));
  `;
  const child = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.stdout.once('data', (d) => resolve({ child, port: Number(String(d).trim()) }));
  });
}

// An occupant that answers /__/dk/health with the dk marker → "an existing dk server".
function startDk() {
  return startOccupant({ body: 'dk:ok router', status: 200 });
}

let foreign, dk;
before(async () => {
  foreign = await startOccupant();
  dk = await startDk();
});
after(() => {
  [foreign && foreign.child, dk && dk.child].forEach((c) => c && c.kill());
});

test('auto off is a strict no-op (passthrough)', () => {
  const p = resolvePorts({ publicPort: 8000, cssPort: 8010, proxyPort: 8001, auto: false });
  assert.deepEqual(p, {
    publicPort: 8000, cssPort: 8010, proxyPort: 8001,
    shifted: { publicPort: false, cssPort: false, proxyPort: false },
  });
});

test('a free port is kept (dk will spawn there)', async () => {
  const free = await freeLoopbackPort();
  const p = resolvePorts({ publicPort: free, cssPort: 8010, proxyPort: 8001, auto: true });
  assert.equal(p.publicPort, free);
  assert.equal(p.shifted.publicPort, false);
});

test('an existing dk server is kept (reuse, marker present)', () => {
  assert.equal(dk.port, dk.child.pid && dk.port, 'dk occupant should be up');
  const p = resolvePorts({ publicPort: dk.port, cssPort: 8010, proxyPort: 8001, auto: true });
  assert.equal(p.publicPort, dk.port);
  assert.equal(p.shifted.publicPort, false);
});

test('a FOREIGN occupant is shifted to a free port above it, distinct from proxy', () => {
  const p = resolvePorts({ publicPort: foreign.port, cssPort: 8010, proxyPort: 8001, auto: true });
  assert.ok(p.publicPort !== foreign.port, `expected shift, got ${p.publicPort}`);
  assert.ok(p.publicPort > foreign.port, 'shift must go to a higher port');
  assert.equal(p.shifted.publicPort, true);
  assert.equal(p.cssPort, 8010);   // css is never auto-shifted (not dk-authored)
  assert.notEqual(p.publicPort, p.proxyPort);   // services never share a port
});

test('cssPort is always passed through unchanged', async () => {
  const free = await freeLoopbackPort();
  const p = resolvePorts({ publicPort: foreign.port, cssPort: free, proxyPort: 8001, auto: true });
  assert.equal(p.cssPort, free);
});

test('collision: a public-port shift moves the PROXY instead of doubling up', async () => {
  // Reproduces the reported log: foreign on the public port + proxy default =
  // port right above it. The router shifts onto that next port, so the proxy
  // must be pushed to a further distinct free port — never the same number.
  const f = await startOccupant({ body: 'plain', status: 404 });   // foreign squatter
  try {
    // Public identity: `f.port` is foreign → shifts. Proxy default: f.port + 1
    // (free) is exactly where the router lands → proxy must move again.
    const p = resolvePorts({ publicPort: f.port, cssPort: 8010, proxyPort: f.port + 1, auto: true });
    assert.equal(p.publicPort, f.port + 1);          // router takes the next free port
    assert.ok(p.proxyPort !== f.port + 1, `proxy must not share ${f.port + 1}, got ${p.proxyPort}`);
    assert.ok(p.proxyPort > f.port + 1, 'proxy must move to a further free port');
    assert.notEqual(p.publicPort, p.proxyPort);
    assert.equal(p.shifted.publicPort, true);
    assert.equal(p.shifted.proxyPort, true);
  } finally { f.child.kill(); }
});

test('a shifted router/proxy never lands on the reserved css port', async () => {
  // Reserve css on the exact next free port after the foreign public squatter and
  // make the proxy default equal to it too — neither service may take it.
  const f = await startOccupant({ body: 'plain', status: 404 });
  try {
    const css = f.port + 1;
    const p = resolvePorts({ publicPort: f.port, cssPort: css, proxyPort: css, auto: true });
    assert.notEqual(p.publicPort, css);
    assert.notEqual(p.proxyPort, css);
    assert.notEqual(p.publicPort, p.proxyPort);
  } finally { f.child.kill(); }
});
