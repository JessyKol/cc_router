'use strict';
const fs=require('node:fs'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const {runtime,loadDatabase,serviceEnv}=require('./runtime.cjs');
const RULE_ID='cc-router-image-routing';
const CAPABILITIES_KEY='cc-router-vision-capabilities';
function imageCapabilities(input,previous,enabled) {
  const config=structuredClone(input),state=[];
  for(const item of previous || []) {
    const provider=config.Providers?.find(p=>p.name===item.provider);
    const metadata=provider?.modelMetadata?.[item.model];
    if(metadata?.capabilities?.imageInput!==true)continue;
    if(item.present)metadata.capabilities.imageInput=item.value;
    else delete metadata.capabilities.imageInput;
    if(!item.hadCapabilities&&!Object.keys(metadata.capabilities).length)delete metadata.capabilities;
    if(!item.hadModel&&!Object.keys(metadata).length)delete provider.modelMetadata[item.model];
    if(!item.hadMetadata&&!Object.keys(provider.modelMetadata).length)delete provider.modelMetadata;
  }
  if(enabled)for(const provider of config.Providers || []) {
    if(provider.enabled===false)continue;
    const hadMetadata=!!provider.modelMetadata;
    for(const model of new Set(provider.models || [])) {
      const metadata=provider.modelMetadata?.[model],caps=metadata?.capabilities;
      state.push({provider:provider.name,model,hadMetadata,hadModel:!!metadata,hadCapabilities:!!caps,present:!!caps&&Object.hasOwn(caps,'imageInput'),...(caps&&Object.hasOwn(caps,'imageInput')?{value:caps.imageInput}:{})});
      provider.modelMetadata??={};provider.modelMetadata[model]??={};provider.modelMetadata[model].capabilities??={};
      provider.modelMetadata[model].capabilities.imageInput=true;
    }
  }
  return {config,state};
}
function configured(config,selector) {
  return typeof selector==='string' && (config.Providers||[]).some(p=>p.enabled!==false && (p.models||[]).some(m=>p.name+'/'+m===selector));
}
function routingTarget(rule) {
  return rule?.rewrites?.find(r=>r.key==='request.body.model' && r.operation==='set')?.value;
}
function assertVisionRouting(config) {
  const rule=config.Router?.rules?.find(r=>r.id===RULE_ID && r.enabled);
  if(rule && !configured(config,routingTarget(rule)))throw new Error('图片分流的视觉模型已停用或不存在；请运行 ccr vision set 供应商/模型，或 ccr vision off。');
}
function configureVision(input,selector) {
  const config=structuredClone(input);
  if(selector!==null && !configured(config,selector))throw new Error('视觉模型尚未配置或供应商未启用。请先在 ccr ui 中添加 API Key 和视觉模型，再指定准确的 供应商/模型。');
  config.Router??={};
  const other=(config.Router.rules||[]).filter(r=>r.id!==RULE_ID);
  if(selector===null){config.Router.rules=other;return config;}
  // The static rewrite also lets CCR validate the target at compile time.
  // CCR executes source as an async function body, not as a CommonJS module.
  const source='if (!input.summary.hasImage) return null;\nreturn '+JSON.stringify({model:selector,fallback:{mode:'off',models:[],retryCount:0}})+';\n';
  config.Router.rules=[{
    id:RULE_ID,name:'图片请求 → 视觉模型',type:'script',enabled:true,
    script:{apiVersion:1,language:'javascript',timeoutMs:2000,source},
    rewrites:[{key:'request.body.model',operation:'set',value:selector}],
    fallback:{mode:'off',models:[],retryCount:0}
  },...other];
  return config;
}
function describe(config) {
  const rule=config.Router?.rules?.find(r=>r.id===RULE_ID && r.enabled);
  return rule?'图片分流：'+routingTarget(rule)+'；无图请求沿用现有模型。':'图片分流：关闭（未配置视觉模型）。';
}
function parseArgs(args) {
  if(!args.length || args[0]==='status') {
    if(args.length>1)throw new Error('status 不接受其他参数。');
    return {action:'status'};
  }
  if(args[0]==='--help'||args[0]==='-h')return {action:'help'};
  const preview=args.at(-1)==='--preview';
  const positional=preview?args.slice(0,-1):args;
  if(positional[0]==='off'&&positional.length===1)return {action:'write',selector:null,preview};
  if(positional[0]==='set'&&positional.length===2&&positional[1].includes('/'))return {action:'write',selector:positional[1],preview};
  throw new Error('用法：ccr vision [status | set 供应商/视觉模型 [--preview] | off [--preview]]');
}
async function main(args=process.argv.slice(2),root=__dirname) {
  const options=parseArgs(args);
  if(options.action==='help'){console.log('ccr vision status\nccr vision set 供应商/视觉模型 [--preview]\nccr vision off [--preview]\n先在 ccr ui 中配置支持图片和工具调用的模型及 API Key。');return;}
  const Database=loadDatabase(root),file=path.join(root,'config.sqlite');
  let db=new Database(file,{readonly:true,fileMustExist:true});
  let before;try{before=JSON.parse(db.prepare("SELECT value_json FROM app_config WHERE key='default'").get().value_json);}finally{db.close();}
  if(options.action==='status'){console.log(describe(before));return;}
  const planned=configureVision(before,options.selector);
  if(options.preview){console.log('预览：'+describe(planned));return;}
  const run=command=>{
    const result=spawnSync(process.execPath,[runtime(root).cli,command,'--no-open'].filter(a=>command!=='stop'||a!=='--no-open'),{encoding:'utf8',env:serviceEnv(root),timeout:45000});
    if(result.error||result.status!==0)throw new Error('CCR '+command+' 失败。请检查服务状态后重试。');
  };
  const running=fs.existsSync(path.join(root,'service.json'));
  if(running)run('stop');
  db=new Database(file,{fileMustExist:true});
  let applied;
  try {
    const folder=path.join(root,'backups');fs.mkdirSync(folder,{recursive:true,mode:0o700});
    const backup=path.join(folder,'vision-routing-'+Date.now()+'-'+process.pid+'.sqlite');
    await db.backup(backup);fs.chmodSync(backup,0o600);
    db.transaction(()=>{
      const current=JSON.parse(db.prepare("SELECT value_json FROM app_config WHERE key='default'").get().value_json);
      const stateRow=db.prepare('SELECT value_json FROM app_config WHERE key=?').get(CAPABILITIES_KEY);
      const state=stateRow?JSON.parse(stateRow.value_json):[];
      const capabilities=imageCapabilities(configureVision(current,options.selector),state,options.selector!==null);
      applied=capabilities.config;
      db.prepare("UPDATE app_config SET value_json=?,updated_at=? WHERE key='default'").run(JSON.stringify(applied),new Date().toISOString());
      if(capabilities.state.length)db.prepare('INSERT INTO app_config(key,value_json,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at').run(CAPABILITIES_KEY,JSON.stringify(capabilities.state),new Date().toISOString());
      else db.prepare('DELETE FROM app_config WHERE key=?').run(CAPABILITIES_KEY);
    })();
  }finally{db.close();}
  console.log(describe(applied));
  if(running)run('start');
}
module.exports={RULE_ID,configured,configureVision,assertVisionRouting,describe,parseArgs,imageCapabilities,main};
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
