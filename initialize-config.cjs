'use strict';
const fs=require('node:fs'),path=require('node:path');
const {loadDatabase}=require('./runtime.cjs');
function isolate(config) {
  const profiles=config.profile?.profiles || [];
  const active=config.profile?.enabled===false?[]:profiles.filter(p=>p.enabled&&['claude-code','codex'].includes(p.agent));
  const selected=active.length===1?active[0]:null;
  for(const p of profiles)if(['claude-code','codex'].includes(p.agent)){p.scope='ccr';p.enabled=p===selected;}
  config.profile.enabled=!!selected;
  if(config.profile.claudeCode)config.profile.claudeCode.enabled=selected?.agent==='claude-code';
  if(config.profile.codex)config.profile.codex.enabled=selected?.agent==='codex';
  return config;
}
async function initialize(root=__dirname) {
  if(fs.existsSync(path.join(root,'service.json')))throw new Error('CCR 服务尚未停止，请先执行 ccr stop。');
  const file=path.join(root,'config.sqlite'),existed=fs.existsSync(file);
  const Database=loadDatabase(root),db=new Database(file);
  try {
    if(existed){
      const backupDir=path.join(root,'backups');fs.mkdirSync(backupDir,{recursive:true,mode:0o700});
      const backup=path.join(backupDir,'before-install-'+Date.now()+'-'+process.pid+'.sqlite');await db.backup(backup);fs.chmodSync(backup,0o600);
    }
    db.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY,value_json TEXT NOT NULL,updated_at TEXT NOT NULL)');
    let imported=false;
    db.transaction(()=>{
      const row=db.prepare("SELECT value_json FROM app_config WHERE key='default'").get();
      const template=JSON.parse(fs.readFileSync(path.join(root,'config.example.json'),'utf8'));
      let config;
      if(row)config=JSON.parse(row.value_json);
      else {
        const legacy=path.join(root,'config.json');
        const old=fs.existsSync(legacy)?JSON.parse(fs.readFileSync(legacy,'utf8')):{};
        config={...template,...old,Router:old.Router?.default?template.Router:(old.Router || template.Router),profile:old.profile || template.profile};
        imported=fs.existsSync(legacy);
      }
      if(!config.profile?.profiles)config.profile=template.profile;
      config=isolate(config);
      const json=JSON.stringify(config);
      if(!row || json!==row.value_json)db.prepare('INSERT INTO app_config(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run('default',json,new Date().toISOString());
    })();
    fs.chmodSync(file,0o600);
    console.log(existed?'已有供应商和 API Key 已保留；CCR 档案已检查为单选隔离配置。':imported?'已导入本机旧 JSON 配置，默认不启用任何客户端。':'已创建 CCR 3 配置，默认不启用任何客户端。');
  }finally{db.close();}
}
module.exports={isolate,initialize};
if(require.main===module)initialize().catch(e=>{console.error(e.message);process.exitCode=1;});
