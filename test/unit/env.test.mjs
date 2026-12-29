// Unit tests for env.cjs, the .env loader called at the top of main.cjs.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadDotEnv } from '../../electron-config/env.cjs';

const KEYS = ['DK_TEST_NEW', 'DK_TEST_SHELL', 'DK_TEST_VIA', 'DK_ENV_FILE'];
const clear = () => { for (const k of KEYS) delete process.env[k]; };
let dir;

before(() => { dir = mkdtempSync(join(tmpdir(), 'dk-env-test-')); clear(); });
after(() => { clear(); rmSync(dir, { recursive: true, force: true }); });

test('a missing file changes nothing', () => {
  const was = { ...process.env };
  assert.equal(loadDotEnv(join(dir, 'absent.env')), false);
  assert.deepEqual({ ...process.env }, was);
});

test('values are read from the file, and the shell wins', () => {
  const file = join(dir, '.env');
  writeFileSync(file, 'DK_TEST_NEW=from-file\nDK_TEST_SHELL=from-file\n');
  process.env.DK_TEST_SHELL = 'from-shell';
  assert.equal(loadDotEnv(file), true);
  assert.equal(process.env.DK_TEST_NEW, 'from-file');
  assert.equal(process.env.DK_TEST_SHELL, 'from-shell');
});

test('DK_ENV_FILE names the file', () => {
  const file = join(dir, 'elsewhere.env');
  writeFileSync(file, 'DK_TEST_VIA=env-file\n');
  process.env.DK_ENV_FILE = file;
  assert.equal(loadDotEnv(), true);
  assert.equal(process.env.DK_TEST_VIA, 'env-file');
});
