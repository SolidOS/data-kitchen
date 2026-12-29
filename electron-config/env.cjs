'use strict';
// Reads <repo>/.env (or the file named by DK_ENV_FILE) into process.env before
// config.cjs looks at DK_*. A variable already set in the shell wins.

const fs = require('fs');
const path = require('path');

const DEFAULT_FILE = path.join(__dirname, '..', '.env');

// Returns true when a file was read.
function loadDotEnv(file = process.env.DK_ENV_FILE || DEFAULT_FILE) {
  const filePath = path.resolve(file);
  if (!fs.existsSync(filePath)) return false;
  try {
    process.loadEnvFile(filePath);
    return true;
  } catch (e) {
    console.warn(`[env] ${filePath} not loaded: ${e.message}`);
    return false;
  }
}

module.exports = { loadDotEnv };
