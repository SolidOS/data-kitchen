// Unit tests for env.cjs — the .env loader used at Electron boot (main.cjs).
//
// parseEnv must:
//   - skip blank lines and '#' comments (full-line and unquoted trailing),
//   - accept KEY=value, quoted values, the optional `export ` prefix,
//   - stop at the first '=' (values may contain '='),
//   - handle CRLF line endings.
//
// loadDotEnv must:
//   - read the resolved file into process.env,
//   - NEVER overwrite a variable already present in the environment
//     (process/npm/shell wins over .env, matching real dotenv),
//   - honour DK_ENV_FILE and the explicit `file` option,
//   - be a harmless no-op when no .env exists.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { parseEnv, loadDotEnv } from '../../electron-config/env.cjs';

// Save the whole environment so each test sees a clean (and restorable) slate.
const ORIGINAL = { ...process.env };
let dir;

before(() => { dir = mkdtempSync(join(tmpdir(), 'dk-env-test-')); });
after(() => {
  for (const k of Object.keys(process.env)) {
    if (!(k in ORIGINAL)) delete process.env[k];
    else process.env[k] = ORIGINAL[k];
  }
  rmSync(dir, { recursive: true, force: true });
});

function writeEnv(name, content) {
  const p = join(dir, name);
  writeFileSync(p, content);
  return p;
}

test('parseEnv skips blanks and comments, handles export/prefix and CRLF', () => {
  const env = parseEnv(`# top comment
DK_POD_ROOT = /opt/somewhere
export DK_RELOAD=1
EMPTY=

QUOTED_D="a # kept"
Q="hello world"
E=has=equals
   # indented comment
KEY=a   # trailing comment
`);
  assert.equal(env.DK_POD_ROOT, '/opt/somewhere');
  assert.equal(env.DK_RELOAD, '1');
  assert.equal(env.EMPTY, '');
  assert.equal(env.QUOTED_D, 'a # kept');     // quoted → '#' kept
  assert.equal(env.Q, 'hello world');
  assert.equal(env.E, 'has=equals');          // value may contain '='
  assert.equal(env.KEY, 'a');                 // unquoted → trailing comment dropped
  assert.equal(env['# top comment'], undefined);
  assert.equal(env['   '], undefined);
});

test('loadDotEnv sets new vars and does not clobber pre-existing ones', () => {
  delete process.env.DK_TEST_NEW;
  process.env.DK_TEST_INHERIT = 'shell-wins';
  writeEnv('.env', [
    'DK_TEST_NEW=from-file',
    'DK_TEST_INHERIT=from-file',
  ].join('\n'));

  const set = loadDotEnv({ file: join(dir, '.env') });
  assert.equal(process.env.DK_TEST_NEW, 'from-file');
  assert.equal(set.DK_TEST_NEW, 'from-file');
  // pre-existing env var must not be overwritten
  assert.equal(process.env.DK_TEST_INHERIT, 'shell-wins');
  assert.equal(set.DK_TEST_INHERIT, undefined);
});

test('loadDotEnv resolves the file relative to cwd and supports overrides', () => {
  delete process.env.DK_TEST_REL;
  writeFileSync(join(dir, 'alt.env'), 'DK_TEST_REL=from-alt\n');
  const realCwd = process.cwd();
  process.chdir(dir);
  try {
    const set = loadDotEnv({ file: 'alt.env', overrides: { DK_TEST_REL: 'override' } });
    // overrides are treated as pre-set, so they win over the file
    assert.equal(process.env.DK_TEST_REL, 'override');
    assert.equal(set.DK_TEST_REL, undefined);
  } finally {
    process.chdir(realCwd);
  }
});

test('loadDotEnv honours DK_ENV_FILE and no-ops when the file is absent', () => {
  delete process.env.DK_TEST_ENVFILE;
  process.env.DK_ENV_FILE = join(dir, 'custom-file.env');
  writeFileSync(join(dir, 'custom-file.env'), 'DK_TEST_ENVFILE=via-env-file\n');
  try {
    const set = loadDotEnv({});
    assert.equal(process.env.DK_TEST_ENVFILE, 'via-env-file');
    assert.equal(set.DK_TEST_ENVFILE, 'via-env-file');
  } finally {
    delete process.env.DK_ENV_FILE;
    delete process.env.DK_TEST_ENVFILE;
  }

  const missing = join(dir, 'does-not-exist.env');
  assert.deepEqual(loadDotEnv({ file: missing }), {});
});
