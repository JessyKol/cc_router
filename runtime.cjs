'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const VERSION = fs.readFileSync(path.join(__dirname, 'CCR_VERSION'), 'utf8').trim();
function runtime(root = __dirname) {
  const base = path.join(root, 'runtime', 'ccr-' + VERSION);
  for (const directory of [path.join(base, 'node_modules/@musistudio/claude-code-router'), base]) {
    const manifest = path.join(directory, 'package.json');
    if (!fs.existsSync(manifest)) continue;
    const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    if (pkg.name === '@musistudio/claude-code-router' && pkg.version === VERSION) {
      return { directory, cli: path.join(directory, 'dist/main/cli.js'), require: createRequire(manifest) };
    }
  }
  throw new Error('未找到 CCR ' + VERSION + ' 运行环境，请重新执行 bash install.sh。');
}
function loadDatabase(root = __dirname) { return runtime(root).require('better-sqlite3'); }
function serviceEnv(root = __dirname) {
  return { ...process.env, CCR_INTERNAL_HOME_DIR: path.dirname(root), CCR_INTERNAL_USER_DATA_DIR: path.join(root, 'app-data') };
}
module.exports = { VERSION, runtime, loadDatabase, serviceEnv };
if (require.main === module) {
  try {
    const result = spawnSync(process.execPath, [runtime().cli, ...process.argv.slice(2)], { stdio: 'inherit', env: serviceEnv() });
    if (result.error) throw result.error;
    process.exitCode = result.status === null ? 1 : result.status;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
