'use strict';
const {spawnSync}=require('node:child_process');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
if(process.platform!=='win32')throw new Error('DigiShop Windows installers must be built on Windows.');
function run(executable,args){
 const result=spawnSync(executable,args,{cwd:root,env:process.env,stdio:'inherit',windowsHide:false});
 if(result.error)throw result.error;
 if(result.status!==0)throw new Error(path.basename(executable)+' failed with exit code '+result.status+'.');
}
const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
run(powershell,['-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'Prepare-DigiShopInstaller.ps1')]);
run(process.execPath,[path.join(__dirname,'run.cjs'),'desktop:build']);
run(process.execPath,[path.join(root,'node_modules','electron-builder','cli.js'),'--win','nsis','--x64']);
