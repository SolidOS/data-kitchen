'use strict';
// Minimal .env loader (no dependency, in the same spirit as the other bundled
// servers). Called at the very top of the Electron boot (main.cjs) so DK_* vars
// are in process.env BEFORE config.cjs resolves ports and the pod root against
// them.
//
// Semantics (deliberately the common dotenv subset, so ".env just works"):
//   KEY=value      KEY="value"       KEY='value'      export KEY=value
//   - '#' starts a comment; blank/comment lines are ignored.
//     An unquoted value drops a trailing "# …" comment; a quoted value keeps it.
//   - A variable already set in the real environment (shell / npm script) is
//     NEVER overwritten — process wins over .env, as with real dotenv.
//   - Default file: <repo>/.env. Override the path with DK_ENV_FILE.
//
// Exported via top-level `module.exports` assignments so the ESM test suite can
// import the named exports directly (cjs-module-lexer), like auto-ports.cjs.

const fs = require('fs');
const path = require('path');

module.exports.REPO_ROOT = path.join(__dirname, '..');

// Parse a .env document into a plain object (insertion-ordered; within the
// same file a later duplicate key wins).
module.exports.parseEnv = function parseEnv(text) {
  const out = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const noExport = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = noExport.indexOf('=');
    if (eq <= 0) continue;                       // no '=', or empty key
    const key = noExport.slice(0, eq).trim();
    if (!key) continue;
    let value = noExport.slice(eq + 1).trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      // Quoted: take everything between matching quotes (keeps any # inside).
      value = value.length >= 2 && value.endsWith(quote)
        ? value.slice(1, -1)
        : value.slice(1);
    } else {
      // Unquoted: drop a trailing inline comment, then trim.
      const hash = value.indexOf('#');
      if (hash !== -1) value = value.slice(0, hash);
      value = value.trim();
    }
    out[key] = value;
  }
  return out;
};

// Merge a .env file into process.env (without clobbering existing vars).
// `overrides` are pre-seeded as if already set (used by tests for precedence,
// and by callers that want an explicit base). Returns the vars it set.
module.exports.loadDotEnv = function loadDotEnv({ file, overrides = {} } = {}) {
  const filePath = path.resolve(
    file || process.env.DK_ENV_FILE || path.join(module.exports.REPO_ROOT, '.env'),
  );
  const set = {};
  for (const [k, v] of Object.entries(overrides)) process.env[k] = v;
  if (typeof filePath === 'string' && fs.existsSync(filePath)) {
    for (const [k, v] of Object.entries(module.exports.parseEnv(fs.readFileSync(filePath, 'utf8')))) {
      if (!(k in process.env)) { process.env[k] = v; set[k] = v; }
    }
  }
  return set;
};
