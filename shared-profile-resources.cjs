'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { loadDatabase } = require('./runtime.cjs');
const { assertVisionRouting } = require('./vision-routing.cjs');
function stat(file) { try { return fs.lstatSync(file); } catch (error) { if(error.code==='ENOENT')return null; throw error; } }
function skillFolders(source) {
  const result = new Map(), visited = new Set();
  function visit(directory, depth = 0) {
    if (depth > 10 || !fs.existsSync(directory)) return;
    const real = fs.realpathSync(directory);
    if (visited.has(real)) return;
    visited.add(real);
    if (fs.existsSync(path.join(directory, 'SKILL.md'))) {
      const name = path.basename(directory);
      if (/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name) && name !== 'synced') {
        const candidates = result.get(name) || [];
        candidates.push(directory); result.set(name, candidates);
      }
      return;
    }
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a,b)=>a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const child = path.join(directory, entry.name);
      try { if (fs.statSync(child).isDirectory()) visit(child, depth + 1); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  visit(source);
  return result;
}
function sameLink(file, target) {
  const entry = stat(file);
  return entry?.isSymbolicLink() && path.resolve(path.dirname(file), fs.readlinkSync(file)) === path.resolve(target);
}
function ensureLink(source, destination, report) {
  if (!fs.existsSync(source)) return;
  const entry = stat(destination);
  if (entry) {
    if (!sameLink(destination, source)) report.conflicts.push(destination);
    return;
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.symlinkSync(source, destination);
  report.linked.push(destination);
}
function prepareResources(profile, options = {}) {
  const root = options.root || __dirname;
  const home = options.home || os.homedir();
  const report = { linked: [], conflicts: [], ambiguous: [], skills: 0 };
  if (!['claude-code','codex'].includes(profile.agent) || !['ccr','custom'].includes(profile.scope)) return report;
  const id = (profile.id || profile.name || profile.agent).trim().replace(/[^a-zA-Z0-9_.-]+/g,'-').replace(/^-+|-+$/g,'');
  if (!id || id === '.' || id === '..') throw new Error('无效的 CCR 档案 ID。');
  const base = path.join(root, 'profiles', id, ...(profile.scope === 'custom' ? ['custom'] : []));
  const configDir = path.join(base, profile.agent === 'claude-code' ? 'claude' : 'codex');
  fs.mkdirSync(configDir, { recursive: true });
  if (profile.agent === 'codex') {
    for (const name of ['skills','AGENTS.md']) ensureLink(path.join(home,'.codex',name),path.join(configDir,name),report);
    return report;
  }
  for (const name of ['commands','agents','rules','CLAUDE.md']) ensureLink(path.join(home,'.claude',name),path.join(configDir,name),report);
  const source = path.join(home, '.claude/skills');
  const destination = path.join(configDir, 'skills');
  // A pre-existing directory symlink could write through into the native skills.
  if (stat(destination)?.isSymbolicLink()) {
    report.conflicts.push(destination); return report;
  }
  fs.mkdirSync(destination, { recursive: true });
  const manifestPath = path.join(configDir, '.ccr-shared-skills.json');
  const previous = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath,'utf8')) : {};
  const managed = {};
  for (const [name, candidates] of skillFolders(source)) {
    const direct = candidates.find(p => path.dirname(p) === source);
    let chosen = direct || candidates.find(p => p === previous[name]);
    if (!chosen && candidates.length === 1) chosen = candidates[0];
    if (!chosen) { report.ambiguous.push(name); if(previous[name])managed[name]=previous[name]; continue; }
    const link = path.join(destination, name);
    if (previous[name] && !sameLink(link, chosen) && sameLink(link, previous[name])) fs.unlinkSync(link);
    ensureLink(chosen, link, report);
    if (sameLink(link, chosen)) { managed[name] = chosen; report.skills++; }
  }
  for (const [name, oldTarget] of Object.entries(previous)) {
    if (Object.hasOwn(managed,name) || path.basename(name)!==name || name.startsWith('.')) continue;
    const link = path.join(destination,name);
    if (sameLink(link,oldTarget)) fs.unlinkSync(link);
  }
  const text = JSON.stringify(managed,null,2)+'\n';
  if (!fs.existsSync(manifestPath) || fs.readFileSync(manifestPath,'utf8') !== text) {
    const temporary = manifestPath + '.' + process.pid;
    fs.writeFileSync(temporary,text,{mode:0o600});fs.renameSync(temporary,manifestPath);
  }
  return report;
}
function prepareEnabled(options = {}) {
  const root = options.root || __dirname;
  const Database = loadDatabase(root);
  const db = new Database(path.join(root,'config.sqlite'),{readonly:true,fileMustExist:true});
  try {
    const config=JSON.parse(db.prepare("SELECT value_json FROM app_config WHERE key='default'").get().value_json);
    assertVisionRouting(config);
    const active = (config.profile?.enabled === false ? [] : config.profile?.profiles || []).filter(p=>p.enabled);
    const managed = active.filter(p=>['claude-code','codex'].includes(p.agent));
    if (managed.length > 1 || managed.some(p=>p.scope !== 'ccr')) throw new Error('请先执行 ccr select claude、ccr select codex 或 ccr off，启用单个隔离档案。');
    return managed.map(profile=>({profile:profile.id,...prepareResources(profile,options)}));
  } finally { db.close(); }
}
module.exports={skillFolders,prepareResources,prepareEnabled};
if(require.main===module) {
  try {
    for(const report of prepareEnabled()) {
      console.log('共享资源已就绪：'+report.profile+'（共享技能 '+report.skills+' 个，新增链接 '+report.linked.length+' 项）');
      if(report.conflicts.length || report.ambiguous.length)console.error('共享资源存在同名内容，已保留原文件：'+[...report.conflicts,...report.ambiguous].join('、'));
    }
  } catch(error) {console.error(error.message);process.exitCode=1;}
}
