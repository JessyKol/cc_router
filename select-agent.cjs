#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { prepareResources } = require('./shared-profile-resources.cjs');
const { runtime, loadDatabase, serviceEnv } = require('./runtime.cjs');
const { assertVisionRouting } = require('./vision-routing.cjs');
const root = __dirname;
const choices = { claude: { agent: 'claude-code', label: 'Claude Code', legacy: 'claudeCode' }, codex: { agent: 'codex', label: 'Codex', legacy: 'codex' }, off: { label: '清空 CCR 所选档案' } };
function normalizeChoice(value) {
  const aliases = { '1': 'claude', 'claude-code': 'claude', '2': 'codex', '0': 'off', none: 'off' };
  const choice = aliases[value] || value;
  if (!Object.hasOwn(choices, choice)) throw new Error('请选择 claude、codex 或 off；每次只能代理一个客户端。');
  return choice;
}
function selectOnly(input, value) {
  const target = normalizeChoice(value);
  const config = structuredClone(input);
  const profiles = config.profile?.profiles;
  if (!Array.isArray(profiles)) throw new Error('CCR 配置中没有 Agent 档案。');
  let selected;
  if (target !== 'off') {
    assertVisionRouting(config);
    const matching = profiles.filter(p => p.agent === choices[target].agent);
    selected = matching.find(p => p.enabled) || matching[0];
    if (!selected) throw new Error('未找到 ' + choices[target].label + ' 档案，请先在 CCR 管理界面创建。');
    const providers = (config.Providers || []).filter(p => p.enabled !== false && p.name && p.models?.length);
    const available = providers.flatMap(p => p.models.map(m => p.name + '/' + m));
    if (!selected.model?.trim()) {
      const provider = providers.find(p => p.name === config.preferredProvider) || providers[0];
      selected.model = provider ? provider.name + '/' + provider.models[0] : '';
    }
    if (!available.includes(selected.model)) throw new Error('所选档案没有可用模型，请先在 CCR 中设置有效的供应商和模型。');
  }
  for (const profile of profiles) {
    if (profile.agent === 'claude-code' || profile.agent === 'codex') {
      profile.scope = 'ccr';
      profile.enabled = profile === selected;
    }
  }
  config.profile.enabled = target !== 'off';
  for (const name of ['claude', 'codex']) {
    const legacy = config.profile[choices[name].legacy];
    if (legacy) {
      legacy.enabled = name === target;
      if (name === target) legacy.model = selected.model;
    }
  }
  return config;
}
function status(config) {
  const enabled = (config.profile?.enabled === false ? [] : config.profile?.profiles || [])
    .filter(p => p.enabled && ['claude-code', 'codex'].includes(p.agent));
  if (!enabled.length) return 'CCR 当前档案：未选择';
  return 'CCR 当前档案：' + enabled.map(p => p.name + '（' + p.scope + '，' + p.model + '）').join('、');
}
function runCcr(args, inherited = false) {
  const result = spawnSync(process.execPath, [runtime(root).cli, ...args], {
    stdio: inherited ? 'inherit' : 'pipe', encoding: 'utf8', env: serviceEnv(root), timeout: inherited ? undefined : 45000
  });
  if (result.error || result.status !== 0) {
    const detail = (result.stderr || '').replace(/ccr_web_token=[^\s)]+/g, 'ccr_web_token=[REDACTED]').trim();
    throw new Error('CCR ' + args[0] + ' 未完成。' + (detail ? '\n' + detail : result.error ? '\n' + result.error.message : ''));
  }
}
async function askChoice(config) {
  console.log(status(config));
  console.log('\n1) 只代理 Claude Code\n2) 只代理 Codex\n0) 停止网关并清空 CCR 所选档案');
  const readline = require('node:readline/promises').createInterface({ input: process.stdin, output: process.stdout });
  try { return normalizeChoice((await readline.question('请选择 [1/2/0]：')).trim()); }
  finally { readline.close(); }
}
async function main() {
  const allArgs = process.argv.slice(2);
  const separator = allArgs.indexOf('--');
  const args = separator < 0 ? allArgs : allArgs.slice(0, separator);
  const agentArgs = separator < 0 ? [] : allArgs.slice(separator + 1);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：ccr-select [claude|codex|off|status] [--preview] [--launch] [-- CLI参数...]\n不带参数：交互选择。--launch：选择后启动所选 CLI。');
    return;
  }
  for (const arg of args.filter(a => a.startsWith('-'))) {
    if (!['--preview', '--launch'].includes(arg)) throw new Error('未知选项：' + arg);
  }
  const positional = args.filter(a => !a.startsWith('-'));
  if (positional.length > 1) throw new Error('每次只能选择一个代理目标。');
  if (agentArgs.length && (!args.includes('--launch') || ['off', 'status'].includes(positional[0]))) throw new Error('CLI 参数仅用于启动客户端，请使用 ccr claude 参数 或 ccr codex 参数。');
  const Database = loadDatabase(root);
  let db = new Database(path.join(root, 'config.sqlite'), { readonly: true, fileMustExist: true });
  let current;
  try { current = JSON.parse(db.prepare("SELECT value_json FROM app_config WHERE key='default'").get().value_json); }
  finally { db.close(); }
  let target = positional[0];
  if (target === 'status' || (!target && !process.stdin.isTTY)) {
    console.log(status(current));
    if (!target) console.log('交互选择请在终端执行；也可指定 claude、codex 或 off。');
    return;
  }
  target = target ? normalizeChoice(target) : await askChoice(current);
  if (target === 'off' && args.includes('--launch')) throw new Error('off 不能与 --launch 同用。');
  const next = selectOnly(current, target);
  if (args.includes('--preview')) { console.log('预览：' + status(next)); return; }
  const wasRunning = fs.existsSync(path.join(root, 'service.json'));
  if (wasRunning) runCcr(['stop']);
  db = new Database(path.join(root, 'config.sqlite'), { fileMustExist: true });
  let applied;
  try {
    const backupDir = path.join(root, 'backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const backup = path.join(backupDir, 'select-agent-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + process.pid + '.sqlite');
    await db.backup(backup);
    fs.chmodSync(backup, 0o600);
    db.transaction(() => {
      const fresh = JSON.parse(db.prepare("SELECT value_json FROM app_config WHERE key='default'").get().value_json);
      applied = selectOnly(fresh, target);
      db.prepare("UPDATE app_config SET value_json=?, updated_at=? WHERE key='default'").run(JSON.stringify(applied), new Date().toISOString());
    })();
  } finally { db.close(); }
  console.log(status(applied));
  if (target === 'off') return;
  const profile = applied.profile.profiles.find(p => p.enabled && p.agent === choices[target].agent);
  const resources = prepareResources(profile);
  if (resources.conflicts.length || resources.ambiguous.length) console.error('共享资源有同名内容，已保留原文件：' + [...resources.conflicts, ...resources.ambiguous].join('、'));
  if (wasRunning || args.includes('--launch')) runCcr(['start', '--no-open']);
  if (args.includes('--launch')) runCcr([profile.id, 'cli', '--', ...agentArgs], true);
  else console.log('启动所选 CLI：ccr ' + target);
}
module.exports = { normalizeChoice, selectOnly, status };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
