#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { normalizeChoice, selectOnly } = require('./select-agent.cjs');
const { runtime, loadDatabase, serviceEnv } = require('./runtime.cjs');
const root = __dirname;
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const managedEnv = [
  'CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY', 'ANTHROPIC_BASE_URL',
  'ANTHROPIC_API_BASE_URL', 'CLAUDE_AGENT_API_BASE_URL',
  'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'NO_PROXY', 'no_proxy',
  'CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT', 'TZ',
  'ANTHROPIC_MODEL', 'CCR_CLAUDE_CODE_MODEL', 'CODEXL_CLAUDE_CODE_MODEL',
  'ANTHROPIC_DEFAULT_FABLE_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_SMALL_FAST_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL'
];
function restoreClaude(current, original) {
  const result = structuredClone(current);
  const env = { ...(current.env || {}) };
  for (const key of managedEnv) {
    if (own(original.env || {}, key)) env[key] = original.env[key];
    else delete env[key];
  }
  // Recover pre-existing credentials/settings removed during the takeover.
  for (const [key, value] of Object.entries(original.env || {})) {
    if (!own(env, key)) env[key] = value;
  }
  if (Object.keys(env).length) result.env = env;
  else if (own(original, 'env')) result.env = {};
  else delete result.env;
  if (own(original, 'apiKeyHelper')) result.apiKeyHelper = original.apiKeyHelper;
  else if (typeof result.apiKeyHelper === 'string' && /ccr|claude-code-router/.test(result.apiKeyHelper)) delete result.apiKeyHelper;
  return result;
}
function rootValue(text, key) {
  const header = text.split(/^\s*\[/m)[0];
  return header.match(new RegExp('^\\s*' + key + '\\s*=.*$', 'm'))?.[0].trim();
}
function restoreCodex(current, original) {
  const regions = ['profile', 'Codex provider', 'ToolHub MCP', 'Context Archive MCP'];
  let result = current;
  const managedHeader = current.match(/^# BEGIN CCR managed profile\r?\n([\s\S]*?)^# END CCR managed profile[^\n]*(?:\n|$)/m)?.[1];
  for (const region of regions) {
    const start = '# BEGIN CCR managed ' + region;
    const end = '# END CCR managed ' + region;
    if (result.includes(start) !== result.includes(end)) throw new Error('CCR managed block is incomplete: ' + region);
    result = result.replace(new RegExp('^' + start + '\\r?\\n[\\s\\S]*?^' + end + '[^\\n]*(?:\\n|$)', 'gm'), '');
  }
  const additions = [];
  for (const key of ['model', 'model_provider', 'model_catalog_json', 'show_all_sessions']) {
    if (rootValue(result, key)) continue;
    let line = rootValue(original, key);
    if (key === 'model' && managedHeader) {
      const active = rootValue(managedHeader, 'model');
      const configured = managedHeader.match(/^# CCR configured model\s*=\s*(.+)$/m)?.[1];
      if (active && configured && active.replace(/^model\s*=\s*/, '') !== configured) line = active;
    }
    if (line) additions.push(line);
  }
  return (additions.length ? additions.join('\n') + '\n' : '') + result;
}
function planRestoration() {
  return [
    { file: path.join(os.homedir(), '.claude/settings.json'), transform: (a,b) => JSON.stringify(restoreClaude(JSON.parse(a), JSON.parse(b)), null, 2) + '\n' },
    { file: path.join(os.homedir(), '.codex/config.toml'), transform: restoreCodex }
  ].map(item => {
    const originalFile = item.file + '.ccr-original';
    if (!fs.existsSync(originalFile)) throw new Error('Original backup is missing: ' + originalFile);
    const before = fs.readFileSync(item.file, 'utf8');
    return { file: item.file, before, after: item.transform(before, fs.readFileSync(originalFile, 'utf8')) };
  });
}
function atomicWrite(file, text) {
  const temporary = file + '.ccr-restore-' + process.pid;
  try {
    fs.writeFileSync(temporary, text, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
}
async function main() {
  const apply = process.argv.includes('--apply');
  const agentOption = process.argv.indexOf('--agent');
  const target = normalizeChoice(agentOption < 0 ? 'off' : process.argv[agentOption + 1]);
  if (apply && fs.existsSync(path.join(root, 'service.json'))) {
    const stopped = spawnSync(process.execPath, [runtime(root).cli, 'stop'], { encoding: 'utf8', timeout: 20000, env: serviceEnv(root) });
    if (stopped.error || stopped.status !== 0) throw new Error('CCR could not be stopped. Close CCR, then retry.');
  }
  const plan = planRestoration();
  for (const item of plan) console.log((item.before === item.after ? '无需修改: ' : '恢复 CCR 接管项: ') + item.file);
  console.log('恢复后代理目标：' + target + '；使用 CCR 隔离配置，每次只启用一个客户端。');
  if (!apply) { console.log('当前为预览；添加 --apply 才会执行。'); return; }
  const backupDir = path.join(root, 'backups', 'restore-native-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  for (const item of plan) fs.writeFileSync(path.join(backupDir, item.file.includes('/.claude/') ? 'claude-settings.json' : 'codex-config.toml'), item.before, { mode: 0o600 });
  const Database = loadDatabase(root);
  const db = new Database(path.join(root, 'config.sqlite'), { fileMustExist: true });
  try {
    await db.backup(path.join(backupDir, 'ccr-config.sqlite'));
    db.transaction(() => {
      const row = db.prepare("SELECT value_json FROM app_config WHERE key = 'default'").get();
      const config = selectOnly(JSON.parse(row.value_json), target);
      db.prepare("UPDATE app_config SET value_json = ?, updated_at = ? WHERE key = 'default'").run(JSON.stringify(config), new Date().toISOString());
    })();
  } finally { db.close(); }
  for (const item of plan) {
    if (fs.readFileSync(item.file, 'utf8') !== item.before) throw new Error('Configuration changed during recovery. Retry: ' + item.file);
    if (item.before !== item.after) atomicWrite(item.file, item.after);
  }
  console.log('已恢复原生配置；CCR 代理目标：' + target + '。备份: ' + backupDir);
  console.log('请退出并重新打开 Claude Code 和 Codex，使其重新加载配置。');
}
module.exports = { restoreClaude, restoreCodex, planRestoration };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
