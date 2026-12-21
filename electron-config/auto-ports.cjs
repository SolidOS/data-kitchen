// Automatic port selection for the data-kitchen desktop shell.
//
// dk's ports come from env → JSON-LD config → defaults, resolved once at boot in
// config.cjs. The small risk that bites: a default port (8000) is already held by
// a FOREIGN process (e.g. another server, a root-owned daemon), and servers.cjs
// treats "the port answers" as "a dk server is already there" and REUSES it —
// so the router never runs and the shell 404s.
//
// DK_AUTO_PORTS=1 makes config.cjs resolve each dk-authored port against what is
// actually listening BEFORE anything else computes origins:
//   - nothing answers  -> 'free'   (dk will spawn its own server here)
//   - a dk health probe -> 'dk'     (an existing dk server is there; REUSE, as before)
//   - something else    -> 'foreign'(skip; pick the first higher port that is free)
//
// The probe is SYNCHRONOUS by design: config.cjs resolves ports synchronously at
// require time, and every consumer (origins, APP_URL, the seed WebID, loadURL)
// derives from that one resolution — so the chosen ports must be fixed before any
// of them run. To stay synchronous without async I/O we shell out to our own
// runtime (process.execPath + ELECTRON_RUN_AS_NODE = plain node), exactly the
// same trick servers.cjs uses to spawn servers. It blocks startup for a few
// hundred ms ONLY in the collision case, and never when DK_AUTO_PORTS is unset.
//
// Only the router and the CORS proxy are dk-authored, so only those carry a health
// marker and can be auto-shifted. The pivot CSS port is passed through unchanged:
// it is never addressed directly by the app, its reuse semantics are untouched,
// and it wasn't part of the reported collision.

'use strict';

const { spawnSync } = require('node:child_process');

// Un-gated health path every dk-authored bundled server answers with a fixed
// marker, so a foreign occupant can never forge it by accident.
const HEALTH_PATH = '/__/dk/health';
const DK_MARK = 'dk:ok';

// Up to this many ports above the configured one we will look for a free slot
// before giving up and letting servers.cjs surface the mismatch as before.
const SHIFT_RANGE = 50;

// Classify a single loopback port, synchronously. Returns 'free' | 'dk' | 'foreign'.
function classify(port, { execPath = process.execPath, env = process.env, timeoutMs = 800 } = {}) {
  const script = `
    const http = require('node:http');
    const req = http.request(
      { host: '127.0.0.1', port: ${port}, path: ${JSON.stringify(HEALTH_PATH)}, method: 'GET', timeout: ${timeoutMs} },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const ok = Buffer.concat(chunks).toString('utf8').indexOf(${JSON.stringify(DK_MARK)}) !== -1;
          process.stdout.write(ok ? 'dk' : 'foreign');
          process.exit(0);
        });
      }
    );
    req.on('error', () => { process.stdout.write('free'); process.exit(0); });
    req.on('timeout', () => { req.destroy(); process.stdout.write('foreign'); process.exit(0); });
    req.end();
  `;
  let out = '';
  try {
    const r = spawnSync(execPath, ['-e', script], {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: timeoutMs + 2000,
      windowsHide: true,
    });
    out = (r.stdout || '').trim();
  } catch (_) { /* execPath unusable — treat as free so we don't block startup */ }
  return out === 'dk' ? 'dk' : out === 'foreign' ? 'foreign' : 'free';
}

// Allocate a single dk port, guaranteeing it is not doubled up with another
// service of THIS boot (`used`) and not held by a foreign occupant. Returns the
// chosen port plus whether it differs from what was desired.
//
// The `used` set is what prevents the reported collision (router AND proxy on the
// same port): when a foreign squatter on :8000 shifts the router to :8001, the
// proxy's default of :8001 is already reserved here, so the proxy moves on to the
// first free distinct port instead.
function allocate(desired, used, opts) {
  for (let p = desired; p <= desired + SHIFT_RANGE; p++) {
    if (used.has(p)) continue;            // already taken by another dk service this boot
    if (classify(p, opts) === 'foreign') continue;   // held by a foreign occupant
    used.add(p);                          // reserve it for this boot
    return { port: p, shifted: p !== desired };
  }
  // Nothing free and distinct in range — keep the desired port (servers.cjs will
  // surface the mismatch) so we never silently pick something far away.
  used.add(desired);
  return { port: desired, shifted: false };
}

// Resolve the final ports for this boot. No-op unless `auto` (DK_AUTO_PORTS=1),
// so default behaviour and tests are untouched.
function resolvePorts({ publicPort, cssPort, proxyPort, auto = process.env.DK_AUTO_PORTS === '1' } = {}) {
  if (!auto) {
    return { publicPort, cssPort, proxyPort, shifted: { publicPort: false, cssPort: false, proxyPort: false } };
  }
  // The pivot CSS port is fixed (never auto-shifted) — reserve it up-front so a
  // shifted router/proxy can't land on it.
  const used = new Set([cssPort]);
  const pub = allocate(publicPort, used);
  const prx = allocate(proxyPort, used);
  return {
    publicPort: pub.port,
    cssPort,
    proxyPort: prx.port,
    shifted: { publicPort: pub.shifted, cssPort: false, proxyPort: prx.shifted },
  };
}

module.exports = { resolvePorts, classify, HEALTH_PATH, DK_MARK };
