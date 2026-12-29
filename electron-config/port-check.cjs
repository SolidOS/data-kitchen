'use strict';
// Who answers on a loopback port: nothing, this install's own server, or
// another program. Plain Node (no electron), so the test suite can run it.

const crypto = require('node:crypto');
const http = require('node:http');
const { healthProof, HEALTH_PATH } = require('./gate.cjs');

// One address. → 'none' | 'ours' | 'other'
function probe(host, port, role, token) {
  const nonce = crypto.randomBytes(16).toString('hex');
  const expect = `dk:ok ${role} ${healthProof(token, role, port, nonce)}`;
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: `${HEALTH_PATH}?c=${nonce}`, timeout: 1200, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (body.length < 512) body += d; });
      res.on('end', () => resolve(body.trim() === expect ? 'ours' : 'other'));
      res.on('error', () => resolve('other'));
    });
    // Refused or unreachable: nothing is there. Anything that took the
    // connection and then broke it or spoke no HTTP is another program.
    req.on('error', (e) => resolve(
      e.code === 'ECONNRESET' || String(e.code).startsWith('HPE_') ? 'other' : 'none'));
    req.on('timeout', () => { req.destroy(); resolve('none'); });
  });
}

// Both loopback addresses: the app reaches its servers by the name "localhost",
// which a browser may resolve to either. → 'none' | 'ours' | 'other'
async function whoAnswers(port, role, token) {
  const found = await Promise.all([
    probe('127.0.0.1', port, role, token),
    probe('::1', port, role, token),
  ]);
  if (found.includes('other')) return 'other';
  return found.includes('ours') ? 'ours' : 'none';
}

module.exports = { whoAnswers };
