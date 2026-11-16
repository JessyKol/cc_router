'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
function installShell({root=__dirname,rc}={}) {
  rc=rc || process.env.CCR_SHELL_RC || path.join(os.homedir(), (process.env.SHELL || '').endsWith('bash') ? '.bashrc' : '.zshrc');
  const start='# >>> CCR local commands >>>',end='# <<< CCR local commands <<<';
  const quote=value=>"'"+value.replace(/'/g,"'\"'\"'")+"'";
  const block=start+'\nexport PATH='+quote(path.join(root,'bin'))+':"$PATH"\n'+end;
  const old=fs.existsSync(rc)?fs.readFileSync(rc,'utf8'):'';
  if(old.includes(start)!==old.includes(end))throw new Error('CCR PATH 配置块不完整，未修改 shell 配置。');
  const next=old.includes(start)?old.replace(new RegExp(start+'[\\s\\S]*?'+end),()=>block):old+(old&&!old.endsWith('\n')?'\n':'')+'\n'+block+'\n';
  if(old!==next) {
    const backups=path.join(root,'backups');fs.mkdirSync(backups,{recursive:true,mode:0o700});
    fs.writeFileSync(path.join(backups,'shell-before-ccr-'+Date.now()+'-'+process.pid),old,{mode:0o600,flag:'wx'});
    fs.mkdirSync(path.dirname(rc),{recursive:true});fs.writeFileSync(rc,next,{mode:0o600});
  }
  return rc;
}
module.exports={installShell};
if(require.main===module)try{console.log('简短命令 PATH 已配置：'+installShell());}catch(e){console.error(e.message);process.exitCode=1;}
