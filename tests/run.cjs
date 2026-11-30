'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {runtime,loadDatabase,VERSION}=require('../runtime.cjs');
const {selectOnly}=require('../select-agent.cjs');
const {prepareResources}=require('../shared-profile-resources.cjs');
const {restoreClaude,restoreCodex}=require('../restore-native-configs.cjs');
const {installShell}=require('../shell-config.cjs');
const {RULE_ID,assertVisionRouting,imageCapabilities}=require('../vision-routing.cjs');
const repo=path.resolve(__dirname,'..');
const actualRoot=process.env.CCR_TEST_RUNTIME || path.join(os.homedir(),'.claude-code-router');
const Database=loadDatabase(actualRoot);
const native=['.claude/settings.json','.codex/config.toml','.zshrc'].map(p=>path.join(os.homedir(),p)).filter(p=>fs.existsSync(p));
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const originalHashes=native.map(hash);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'cc-router-tests-'));
const write=(file,text)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);};
let count=0;
function passed(message){count++;console.log('通过：'+message);}
function readConfig(root){const db=new Database(path.join(root,'config.sqlite'),{readonly:true});try{return JSON.parse(db.prepare("SELECT value_json FROM app_config WHERE key='default'").get().value_json);}finally{db.close();}}
function editConfig(root,edit){const db=new Database(path.join(root,'config.sqlite'));try{const c=JSON.parse(db.prepare("SELECT value_json FROM app_config WHERE key='default'").get().value_json);edit(c);db.prepare("UPDATE app_config SET value_json=? WHERE key='default'").run(JSON.stringify(c));}finally{db.close();}}
try {
  const root=path.join(temp,'installed/.claude-code-router'),fakeBin=path.join(temp,'bin');
  const npmLog=path.join(temp,'npm.log'),cliLog=path.join(temp,'cli.log'),rc=path.join(temp,'shellrc');
  const env={...process.env,CCR_INSTALL_DIR:root,CCR_SHELL_RC:rc,CCR_TEST_NPM_LOG:npmLog,CCR_TEST_CLI_LOG:cliLog,CCR_TEST_SQLITE_MODULE:runtime(actualRoot).require.resolve('better-sqlite3'),PATH:fakeBin+':'+process.env.PATH};
  const fakeCli=`const fs=require('node:fs'),path=require('node:path');
const root=path.join(process.env.CCR_INTERNAL_HOME_DIR,'.claude-code-router');
const args=process.argv.slice(2);fs.appendFileSync(process.env.CCR_TEST_CLI_LOG,JSON.stringify(args)+'\\n');
if(args[0]==='start')fs.writeFileSync(path.join(root,'service.json'),JSON.stringify({pid:process.pid,startedAt:new Date().toISOString()}));
if(args[0]==='stop'&&fs.existsSync(path.join(root,'service.json')))fs.unlinkSync(path.join(root,'service.json'));
`;
  write(path.join(fakeBin,'npm'),`#!/usr/bin/env node
const fs=require('node:fs'),path=require('node:path');
const args=process.argv.slice(2);fs.appendFileSync(process.env.CCR_TEST_NPM_LOG,JSON.stringify(args)+'\\n');
const prefix=args[args.indexOf('--prefix')+1];
const pkg=path.join(prefix,'node_modules/@musistudio/claude-code-router');
const binding=path.join(pkg,'node_modules/better-sqlite3');
fs.mkdirSync(path.join(pkg,'dist/main'),{recursive:true});fs.mkdirSync(binding,{recursive:true});
fs.writeFileSync(path.join(pkg,'package.json'),JSON.stringify({name:'@musistudio/claude-code-router',version:${JSON.stringify(VERSION)}}));
fs.writeFileSync(path.join(pkg,'dist/main/cli.js'),${JSON.stringify(fakeCli)});
fs.writeFileSync(path.join(binding,'package.json'),JSON.stringify({name:'better-sqlite3',main:'index.js'}));
fs.writeFileSync(path.join(binding,'index.js'),args[0]==='install'?'throw new Error("missing native binding");':'module.exports=require('+JSON.stringify(process.env.CCR_TEST_SQLITE_MODULE)+');');
`);fs.chmodSync(path.join(fakeBin,'npm'),0o755);
  function run(command,args=[],expected=0,customEnv=env){const r=spawnSync(command,args,{cwd:repo,env:customEnv,encoding:'utf8',timeout:30000});assert.equal(r.status,expected,(r.stdout||'')+'\n'+(r.stderr||'')+'\n'+(r.error?.message||''));return r;}
  run('bash',['install.sh']);
  const npmCalls=fs.readFileSync(npmLog,'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(npmCalls[0][0],'install');assert.equal(npmCalls[1][0],'rebuild');
  assert.ok(npmCalls[0].includes('@musistudio/claude-code-router@'+VERSION));
  assert.ok(!npmCalls[0].includes('-g'));
  let config=readConfig(root);
  assert.equal(config.profile.enabled,false);assert.ok(config.profile.profiles.every(p=>p.scope==='ccr'&&!p.enabled));
  passed('新安装固定版本、SQLite 缺失后重建验证、默认无客户端且隔离');
  const ccr=path.join(root,'bin/ccr');
  run(ccr,['claude','--preview'],1);
  editConfig(root,c=>{c.Providers[0].enabled=true;c.Providers[0].api_key='test-private-key';c.customPreserved={value:42};});
  run(ccr,['claude']);config=readConfig(root);
  assert.equal(config.profile.profiles.filter(p=>p.enabled).length,1);assert.equal(config.profile.profiles.find(p=>p.enabled).agent,'claude-code');
  assert.ok(fs.existsSync(path.join(root,'service.json')));
  passed('ccr claude 自动启动网关，CLI 退出后后台网关仍保留');
  run(ccr,['stop']);
  assert.ok(!fs.existsSync(path.join(root,'service.json')));
  assert.deepEqual(readConfig(root),config);
  passed('ccr stop 只停止网关，完整保留所选档案和配置');
  // Native options must survive both the shim and upstream CCR argument parser.
  for(const nativeArgs of [['--resume'],['--resume','session with spaces'],['--continue'],['-r','session-id'],['-c'],['--help'],['--','--resume','session-id'],['--append-system-prompt','keep spaces; $HOME remains literal']]) {
    run(ccr,['claude',...nativeArgs]);
    const forwarded=JSON.parse(fs.readFileSync(cliLog,'utf8').trim().split('\n').at(-1));
    const expectedArgs=nativeArgs[0]==='--'?nativeArgs.slice(1):nativeArgs;
    assert.deepEqual(forwarded,['default-claude-code','cli','--',...expectedArgs]);
  }
  run(ccr,['code','--continue']);
  assert.deepEqual(JSON.parse(fs.readFileSync(cliLog,'utf8').trim().split('\n').at(-1)),['default-claude-code','cli','--','--continue']);
  const noLaunchLog=fs.readFileSync(cliLog,'utf8');
  run(ccr,['claude','--preview','--resume']);
  assert.equal(fs.readFileSync(cliLog,'utf8'),noLaunchLog);
  run(ccr,['select','status','--','--resume'],1);
  assert.equal(fs.readFileSync(cliLog,'utf8'),noLaunchLog);
  passed('Claude resume/continue/短参数/会话ID/带空格参数/显式分隔符准确透传；预览不启动');
  run(ccr,['codex','resume','--last']);
  assert.deepEqual(JSON.parse(fs.readFileSync(cliLog,'utf8').trim().split('\n').at(-1)),['default-codex','cli','--','resume','--last']);
  passed('Codex resume 子命令和参数透传，仍保持客户端单选');
  run(ccr,['codex']);config=readConfig(root);
  assert.equal(config.profile.profiles.filter(p=>p.enabled).length,1);assert.equal(config.profile.profiles.find(p=>p.enabled).agent,'codex');
  assert.ok(config.profile.profiles.every(p=>p.scope==='ccr'));
  run(ccr,['off']);config=readConfig(root);
  assert.equal(config.profile.enabled,false);assert.ok(config.profile.profiles.every(p=>!p.enabled));assert.ok(!fs.existsSync(path.join(root,'service.json')));
  passed('ccr codex 单选切换，ccr off 停网关并清空 CCR 档案');
  const cliBefore=fs.readFileSync(cliLog,'utf8');
  run(ccr,['codex','--preview']);run(ccr,['select','both'],1);
  assert.equal(fs.readFileSync(cliLog,'utf8'),cliBefore);assert.deepEqual(readConfig(root),config);
  passed('预览和无效参数不会更改选择或启动客户端');
  run(ccr,['claude']);const npmBefore=fs.readFileSync(npmLog,'utf8');
  run('bash',['install.sh']);config=readConfig(root);
  assert.equal(config.Providers[0].api_key,'test-private-key');assert.equal(config.customPreserved.value,42);
  assert.equal(config.profile.profiles.find(p=>p.enabled).agent,'claude-code');
  assert.equal(fs.readFileSync(npmLog,'utf8'),npmBefore);assert.ok(!fs.existsSync(path.join(root,'service.json')));
  assert.equal((fs.readFileSync(rc,'utf8').match(/# >>> CCR local commands >>>/g)||[]).length,1);
  assert.ok(fs.readdirSync(path.join(root,'backups')).some(n=>n.endsWith('.sqlite')));
  passed('重装先停服务，保留 API Key、选择和无关配置，健康运行环境无需重复下载');
  // Image routing uses CCR's structured hasImage summary, never keyword matching.
  editConfig(root,c=>{
    c.Providers.push({name:'vision-test',enabled:true,api_key:'vision-test-key',models:['gemini-vision','gpt-vision']});
    c.Router.rules=[{id:'user-rule',name:'preserve',enabled:false}];
    c.Router.fallback={mode:'model-chain',models:['zhipu/glm-5.3'],retryCount:1};
  });
  const beforeVision=readConfig(root),beforeInvalidLog=fs.readFileSync(cliLog,'utf8');
  run(ccr,['vision','set','missing/model'],1);
  run(ccr,['vision','set','vision-test/gemini-vision','--preview']);
  run(ccr,['vision','set','vision-test/gemini-vision','--bad'],1);
  assert.deepEqual(readConfig(root),beforeVision);assert.equal(fs.readFileSync(cliLog,'utf8'),beforeInvalidLog);
  run(ccr,['start']);
  run(ccr,['vision','set','vision-test/gemini-vision']);
  let withVision=readConfig(root),rule=withVision.Router.rules[0];
  assert.equal(rule.id,RULE_ID);assert.equal(withVision.Router.rules[1].id,'user-rule');
  assert.deepEqual(withVision.profile,beforeVision.profile);assert.equal(withVision.Providers[0].api_key,beforeVision.Providers[0].api_key);
  assert.ok(withVision.Providers.filter(p=>p.enabled!==false).every(p=>p.models.every(m=>p.modelMetadata[m].capabilities.imageInput===true)));
  assert.deepEqual(withVision.Router.fallback,beforeVision.Router.fallback);assert.equal(rule.fallback.mode,'off');
  assert.ok(fs.existsSync(path.join(root,'service.json')));
  let evaluate=new Function('input','api',rule.script.source);
  assert.equal(evaluate({summary:{hasImage:false},body:{messages:[{role:'user',content:'image 图片'}]}}),null);
  const imageBodies=[
    {messages:[{role:'user',content:[{type:'image',source:{type:'base64',media_type:'image/png',data:'fixture'}}]}]},
    {messages:[{role:'user',content:[{type:'image_url',image_url:{url:'data:image/png;base64,fixture'}}]}]},
    {input:[{role:'user',content:[{type:'input_image',image_url:'https://example.invalid/image.png'}]}]},
    {messages:[{role:'user',content:[{type:'image'}]},{role:'assistant',content:'earlier screenshot'},{role:'user',content:'continue'}]}
  ];
  for(const body of imageBodies){const result=evaluate({summary:{hasImage:true},body});assert.equal(result.model,'vision-test/gemini-vision');assert.equal(result.fallback.mode,'off');assert.equal(body.model,undefined);}
  passed('图片规则覆盖两类 API 和历史图片，纯文本不匹配，不回退纯文本模型，保留其他规则与凭据');
  run(ccr,['vision','set','vision-test/gpt-vision']);
  withVision=readConfig(root);assert.equal(withVision.Router.rules.filter(r=>r.id===RULE_ID).length,1);
  assert.equal(withVision.Router.rules[0].rewrites[0].value,'vision-test/gpt-vision');
  const invalidVision=structuredClone(withVision);invalidVision.Providers.find(p=>p.name==='vision-test').enabled=false;
  assert.throws(()=>assertVisionRouting(invalidVision));
  run('bash',['install.sh']);
  assert.deepEqual(readConfig(root).Router,withVision.Router);
  assert.equal(readConfig(root).Providers.find(p=>p.name==='vision-test').api_key,'vision-test-key');
  assert.ok(fs.readdirSync(path.join(root,'backups')).some(n=>n.startsWith('vision-routing-')));
  run(ccr,['vision','off']);config=readConfig(root);
  assert.deepEqual(config.Router.rules,[{id:'user-rule',name:'preserve',enabled:false}]);
  assert.deepEqual(config.profile,withVision.profile);assert.deepEqual(config.Providers,beforeVision.Providers);
  assert.ok(!fs.existsSync(path.join(root,'service.json')));
  passed('视觉模型可替换、停用校验、服务启停、SQLite 备份、重装保留、仅关闭自有图片规则');
  const metadataFixture={Providers:[{name:'p',models:['a','b'],modelMetadata:{a:{capabilities:{imageInput:false,webSearch:true},contextWindow:123}}}]};
  const overlay=imageCapabilities(metadataFixture,[],true);
  assert.equal(overlay.config.Providers[0].modelMetadata.a.capabilities.imageInput,true);
  assert.deepEqual(imageCapabilities(overlay.config,overlay.state,false).config,metadataFixture);
  overlay.config.Providers[0].modelMetadata.a.contextWindow=456;
  assert.equal(imageCapabilities(overlay.config,overlay.state,false).config.Providers[0].modelMetadata.a.contextWindow,456);
  const reapplied=imageCapabilities(overlay.config,overlay.state,true);
  assert.equal(imageCapabilities(reapplied.config,reapplied.state,false).config.Providers[0].modelMetadata.a.capabilities.imageInput,false);
  passed('客户端图片能力随分流启用，关闭后恢复原值，保留用户对其他元数据的更新');

  // Exercise legacy imports without a pre-existing SQLite database.
  const legacyRoot=path.join(temp,'legacy/.claude-code-router');
  fs.mkdirSync(path.join(legacyRoot,'runtime'),{recursive:true});fs.symlinkSync(path.join(root,'runtime','ccr-'+VERSION),path.join(legacyRoot,'runtime','ccr-'+VERSION));
  write(path.join(legacyRoot,'config.json'),JSON.stringify({Providers:[{name:'legacy',api_key:'legacy-private-key',models:['m']}],Router:{default:'legacy,m'}}));
  run('bash',['install.sh'],0,{...env,CCR_INSTALL_DIR:legacyRoot});
  const imported=readConfig(legacyRoot);assert.equal(imported.Providers[0].api_key,'legacy-private-key');assert.equal(imported.profile.enabled,false);assert.ok(imported.Router.builtInRules);
  assert.ok(fs.existsSync(path.join(legacyRoot,'config.json')));
  passed('旧 JSON 凭据导入保留原文件，转换为 CCR 3 隔离默认配置');
  const shell=process.platform==='darwin'?'/bin/zsh':'/bin/bash';
  const shellArgs=process.platform==='darwin'?['-f','-c','source "$1/install-shell.sh"; command -v ccr; ccr --help','test',root]:['--noprofile','--norc','-c','source "$1/install-shell.sh"; command -v ccr; ccr --help','test',root];
  const activation=run(shell,shellArgs);assert.ok(activation.stdout.includes(ccr));assert.ok(activation.stdout.includes('ccr stop'));assert.ok(activation.stdout.includes('ccr codex'));
  passed('source 后命中新入口，stop 与 Claude/Codex 简短命令均保留');
  // Resource discovery: sync IDs change; trash and conflicts must stay untouched.
  const home=path.join(temp,'home'),resourceRoot=path.join(temp,'resource-router');
  const profile={id:'test-claude',agent:'claude-code',scope:'ccr'};
  const skill=path.join(home,'.claude/skills/synced/one/mysdlc/SKILL.md');
  write(skill,'---\nname: mysdlc\ndescription: fixture\n---\n');write(path.join(home,'.claude/skills/.trash/old/trashed/SKILL.md'),'trash');
  let report=prepareResources(profile,{root:resourceRoot,home});assert.equal(report.skills,1);
  const shared=path.join(resourceRoot,'profiles/test-claude/claude/skills');assert.ok(fs.existsSync(path.join(shared,'mysdlc/SKILL.md')));assert.ok(!fs.existsSync(path.join(shared,'trashed')));
  fs.renameSync(path.join(home,'.claude/skills/synced/one'),path.join(home,'.claude/skills/synced/two'));
  prepareResources(profile,{root:resourceRoot,home});assert.ok(fs.readlinkSync(path.join(shared,'mysdlc')).includes('/two/'));
  write(path.join(shared,'local/SKILL.md'),'local');write(path.join(home,'.claude/skills/local/SKILL.md'),'native');
  report=prepareResources(profile,{root:resourceRoot,home});assert.ok(report.conflicts.some(p=>p.endsWith('/local')));assert.equal(fs.readFileSync(path.join(shared,'local/SKILL.md'),'utf8'),'local');
  assert.equal(prepareResources(profile,{root:resourceRoot,home}).linked.length,0);
  passed('共享 skills 排除回收站、跟随同步 ID 变化、保留同名文件且幂等');
  const originalClaude={theme:'auto',env:{ANTHROPIC_AUTH_TOKEN:'native'}};
  const recovered=restoreClaude({theme:'dark',env:{ANTHROPIC_BASE_URL:'http://127.0.0.1:3456',ANTHROPIC_AUTH_TOKEN:'ccr',KEEP:'yes'}},originalClaude);
  assert.equal(recovered.theme,'dark');assert.equal(recovered.env.KEEP,'yes');assert.equal(recovered.env.ANTHROPIC_AUTH_TOKEN,'native');assert.ok(!recovered.env.ANTHROPIC_BASE_URL);
  const oldToml='model = "native"\nnotify = ["old"]\n';
  const ccrToml='# BEGIN CCR managed profile\nmodel_provider = "claude-code-router"\nmodel = "gateway"\n# CCR configured model = "gateway"\n# END CCR managed profile\nnotify = ["new"]\n# BEGIN CCR managed Codex provider\n[model_providers.claude-code-router]\nbase_url = "http://127.0.0.1:3456/v1"\n# END CCR managed Codex provider\n';
  const fixedToml=restoreCodex(ccrToml,oldToml);assert.ok(fixedToml.includes('model = "native"'));assert.ok(fixedToml.includes('notify = ["new"]'));assert.ok(!fixedToml.includes('claude-code-router'));
  passed('原生配置恢复保留用户后续更新，并恢复原连接配置');
  assert.throws(()=>selectOnly(config,'both'));
  const duplicate=structuredClone(config);duplicate.profile.profiles.push({...duplicate.profile.profiles[0],id:'another-claude',enabled:true});
  assert.equal(selectOnly(duplicate,'claude').profile.profiles.filter(p=>p.enabled).length,1);
  const conflictRc=path.join(temp,'incomplete.rc');write(conflictRc,'# >>> CCR local commands >>>\n');assert.throws(()=>installShell({root,rc:conflictRc}));assert.equal(fs.readFileSync(conflictRc,'utf8'),'# >>> CCR local commands >>>\n');
  assert.deepEqual(native.map(hash),originalHashes);
  passed('重复档案保持互斥、损坏 PATH 配置不覆盖、原生配置与 shell 文件未被测试修改');
  console.log(count+' 组验证通过；未访问模型 API。');
} finally {fs.rmSync(temp,{recursive:true,force:true});}
