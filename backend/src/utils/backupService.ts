import {spawn,spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,existsSync,readdirSync} from 'node:fs';
import {access,copyFile,lstat,mkdir,readFile,readdir,rename,rm,stat,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {decryptBackupFile,encryptBackupFile} from './backupCrypto.js';

const databaseName='inventory-store';
const replicaSet='digishop-rs';
const localAppData=process.env.LOCALAPPDATA||path.join(os.homedir(),'AppData','Local');
const appRoot=process.env.DIGISHOP_APP_DATA_ROOT?path.resolve(process.env.DIGISHOP_APP_DATA_ROOT):path.join(localAppData,'DigiShop');
const configRoot=path.join(appRoot,'config');
const workRoot=path.join(appRoot,'BackupWork');
const settingsFile=path.join(configRoot,'backup-settings.json');
const recoveryCredentialFile=path.join(configRoot,'backup-recovery-credential.xml');
const backupCredentialFile=path.join(configRoot,'backup-credential.xml');
const restoreCredentialFile=path.join(configRoot,'restore-credential.xml');
const psRoot=path.resolve(process.cwd(),'..','scripts');
const windows=process.platform==='win32';
let runningBackup=false;
let backupOperationDone:Promise<void>|undefined;
let resolveBackupOperation:(()=>void)|undefined;
let activeMutations=0;
let mutationDrainWaiters:Array<()=>void>=[];
let lastBackup:{at:string,path?:string,error?:string}|null=null;
let dailyTimer:NodeJS.Timeout|undefined;
let schedulerRunning=false;
let schedulerTask:Promise<void>|undefined;
export const isBackupRunning=()=>runningBackup;
export function beginBusinessMutation(){if(runningBackup)return false;activeMutations++;return true;}
export function endBusinessMutation(){activeMutations=Math.max(0,activeMutations-1);if(activeMutations===0){for(const resolve of mutationDrainWaiters)resolve();mutationDrainWaiters=[];}}
function waitForBusinessMutations(){return activeMutations===0?Promise.resolve():new Promise<void>(resolve=>mutationDrainWaiters.push(resolve));}
function beginBackupOperation(){if(runningBackup)throw new Error('A DigiShop backup or restore is already running.');runningBackup=true;backupOperationDone=new Promise(resolve=>{resolveBackupOperation=resolve;});}
function endBackupOperation(){runningBackup=false;const resolve=resolveBackupOperation;resolveBackupOperation=undefined;backupOperationDone=undefined;resolve?.();}
export async function waitForBackupIdle(){while(runningBackup||schedulerRunning){const active=backupOperationDone||schedulerTask;if(active)await active;else await new Promise(resolve=>setTimeout(resolve,10));}}

type BackupSettings={destination:string;dailyEnabled:boolean;dailyTime:string;retentionCount:number;lastDailyDate?:string;lastDailyAttemptDate?:string;lastBackupAt?:string;lastBackupStatus?:'success'|'failed'};
const defaultSettings=():BackupSettings=>({destination:path.join(appRoot,'Backups'),dailyEnabled:false,dailyTime:'02:00',retentionCount:30});
const localDate=(date=new Date())=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;

async function exists(file:string){try{await access(file);return true;}catch{return false;}}
function shellPath(){const candidate=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');return existsSync(candidate)?candidate:'powershell.exe';}
function runPowerShell(script:string,args:string[],input?:string):Promise<{stdout:string;code:number|null;stderr:string}>{
 return new Promise((resolve,reject)=>{
  const child=spawn(shellPath(),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,...args],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');child.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.length>64*1024)child.kill();});child.stderr.on('data',chunk=>{if(stderr.length<8192)stderr+=chunk;});
  child.once('error',reject);child.once('close',code=>resolve({stdout,code,stderr}));
  if(input!==undefined)child.stdin.end(input);else child.stdin.end();
 });
}
function quoteYaml(value:string){return JSON.stringify(value);}
function sanitizeToolMessage(_text:string){return 'MongoDB backup or restore utility failed. Review the local DigiShop backup status and tool installation.';}
function classifyToolError(text:string){
 if(/authentication failed|authentication error|bad auth/i.test(text))return 'MongoDB authentication failed.';
 if(/connection refused|server selection|no reachable servers|timeout/i.test(text))return 'The local MongoDB replica set is unavailable.';
 if(/error parsing command line|unknown option|invalid argument/i.test(text))return 'MongoDB utility options were rejected.';
 return 'MongoDB utility reported an error.';
}
function runTool(executable:string,args:string[]):Promise<void>{
 return new Promise((resolve,reject)=>{
  const child=spawn(executable,args,{windowsHide:true,stdio:['ignore','ignore','pipe']});let stderr='';
  child.stderr.setEncoding('utf8');child.stderr.on('data',chunk=>{if(stderr.length<8192)stderr+=chunk;});
  child.once('error',()=>reject(new Error('MongoDB backup utility could not start.')));
  child.once('close',code=>{
   if(code===0){resolve();return;}
   const safeReason=classifyToolError(stderr);
   reject(new Error(process.env.NODE_ENV==='production'?sanitizeToolMessage(''): `MongoDB backup utility exited with code ${code}. ${safeReason}`));
  });
 });
}
function discoverTool(name:'mongodump'|'mongorestore'){
 const override=process.env[name==='mongodump'?'DIGISHOP_MONGODUMP_PATH':'DIGISHOP_MONGORESTORE_PATH'];
 if(override&&existsSync(override))return path.resolve(override);
 const exe=process.platform==='win32'?name+'.exe':name;
 const onPath=spawnSync(process.platform==='win32'?'where.exe':'which',[exe],{encoding:'utf8',windowsHide:true,timeout:3000});
 const first=(onPath.stdout||'').split(/\r?\n/).map(item=>item.trim()).find(item=>item&&existsSync(item));
 if(first)return path.resolve(first);
 const base=path.join(process.env.ProgramFiles||'C:\\Program Files','MongoDB','DigiShopTools','DatabaseTools');
 try{for(const dir of readdirSync(base,{withFileTypes:true}).filter(item=>item.isDirectory())){const candidate=path.join(base,dir.name,'bin',exe);if(existsSync(candidate))return candidate;}}catch{}
 return null;
}
function toolCredentialPath(kind:'backup'|'restore'){return kind==='backup'?backupCredentialFile:restoreCredentialFile;}
async function readCredential(kind:'backup'|'restore'){
 const credentialFile=toolCredentialPath(kind);
 const helper=path.join(psRoot,'Read-DigiShopBackupCredential.ps1');
 if(!await exists(credentialFile)||!await exists(helper))throw new Error(`Dedicated ${kind} database credentials are not configured. Run scripts/Setup-DigiShopBackupUsers.ps1 once.`);
 const result=await runPowerShell(helper,['-CredentialPath',credentialFile,'-ExpectedUsername',kind==='backup'?'digishopBackup':'digishopRestore']);
 if(result.code!==0)throw new Error(`Windows could not decrypt the saved ${kind} credential for this user.`);
 try{const value=JSON.parse(result.stdout);if(value.username!==(kind==='backup'?'digishopBackup':'digishopRestore')||typeof value.password!=='string'||!value.password)throw 0;return value as {username:string;password:string};}catch{throw new Error(`The protected ${kind} credential is invalid.`);}
}
async function readRecoveryKey(){
 if(!await exists(recoveryCredentialFile))throw new Error('Set a portable recovery passphrase in Backup settings before creating or restoring backups.');
 const helper=path.join(psRoot,'Read-DigiShopBackupRecoveryKey.ps1');
 if(!await exists(helper))throw new Error('The local recovery-key helper is missing.');
 const result=await runPowerShell(helper,['-CredentialPath',recoveryCredentialFile]);
 if(result.code!==0)throw new Error('Windows could not decrypt the saved backup recovery passphrase for this user.');
 try{const value=JSON.parse(result.stdout);if(typeof value.passphrase!=='string'||value.passphrase.length<12)throw 0;return value.passphrase;}catch{throw new Error('The saved backup recovery passphrase is invalid.');}
}
async function secureWorkDirectory(directory:string){
 await mkdir(directory,{recursive:true});
 if(!windows)return;
 const sid=spawnSync('whoami.exe',['/user','/fo','csv','/nh'],{encoding:'utf8',windowsHide:true,timeout:3000});
 const match=(sid.stdout||'').match(/S-1-[0-9-]+/);
 if(sid.status!==0||!match)throw new Error('Could not restrict the temporary backup directory to the current Windows user.');
 const acl=spawnSync('icacls.exe',[directory,'/inheritance:r','/grant:r',`*${match[0]}:(OI)(CI)F`],{encoding:'utf8',windowsHide:true,timeout:5000});
 if(acl.status!==0)throw new Error('Could not protect temporary backup files with Windows access controls.');
}
async function readSettings():Promise<BackupSettings>{
 try{const value=JSON.parse(await readFile(settingsFile,'utf8'));return {...defaultSettings(),...value};}catch(error:any){if(error.code==='ENOENT')return defaultSettings();throw new Error('Local backup settings could not be read.');}
}
async function writeSettings(settings:BackupSettings){
 await mkdir(configRoot,{recursive:true});const tmp=settingsFile+'.'+randomUUID()+'.tmp';
 await writeFile(tmp,JSON.stringify(settings,null,2),{flag:'wx',mode:0o600});await rename(tmp,settingsFile);
}
function validateSettings(value:any):BackupSettings{
 const destination=typeof value?.destination==='string'?path.resolve(value.destination.trim()):'';
 if(!destination||destination===path.parse(destination).root)throw new Error('Choose a backup folder path outside the drive root.');
 const repositoryRoot=path.resolve(process.cwd(),'..');
 const inside=(base:string,target:string)=>{const relative=path.relative(base,target);return relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative));};
 if(inside(repositoryRoot,destination)||inside(path.join(localAppData,'DigiShop','MongoDBDev'),destination))throw new Error('Choose a backup destination outside the application and MongoDB data folders.');
 const dailyTime=typeof value?.dailyTime==='string'?value.dailyTime:'02:00';
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(dailyTime))throw new Error('Daily backup time must use 24-hour HH:MM format.');
 const retention=Number(value?.retentionCount??30);
 if(!Number.isInteger(retention)||retention<1||retention>365)throw new Error('Backup retention must be between 1 and 365 copies.');
 return {destination,dailyEnabled:value?.dailyEnabled===true,dailyTime,retentionCount:retention};
}
async function sha256(file:string){
 const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');
}
async function getImageFiles(directory:string){
 if(!await exists(directory))return [] as string[];
 const files:string[]=[];
 async function walk(current:string){for(const item of await readdir(current,{withFileTypes:true})){const full=path.join(current,item.name);if(item.isSymbolicLink())throw new Error('Image storage contains a link that cannot be backed up safely.');if(item.isDirectory())await walk(full);else if(item.isFile())files.push(full);}}
 await walk(directory);return files;
}
function imageDirectory(){
 return path.resolve(process.env.DIGISHOP_DATA_DIR||path.join(localAppData,'DigiShop','Data'),'images');
}
async function writeManifest(payload:string,images:string[],settings:BackupSettings){
 const dumpPath=path.join(payload,'database.archive');
 const entries=[] as {relativePath:string;size:number;sha256:string}[];
 for(const file of images){const relative=path.relative(imageDirectory(),file);if(relative.startsWith('..')||path.isAbsolute(relative))throw new Error('Image path was outside the configured image directory.');const destination=path.join(payload,'images',relative);await mkdir(path.dirname(destination),{recursive:true});await copyFile(file,destination);const info=await stat(destination);entries.push({relativePath:relative.replaceAll('\\','/'),size:info.size,sha256:await sha256(destination)});}
 const optionalNumber=(value:string|undefined)=>value!==undefined&&/^\d+(\.\d{1,4})?$/.test(value)?Number(value):null;
 const configuration={databaseName,replicaSet,imageStore:'images',backupFormatVersion:1,standaloneMode:process.env.DIGISHOP_MODE==='standalone',retailMarkupPercent:optionalNumber(process.env.DIGISHOP_RETAIL_MARKUP_PERCENT),wholesaleMarkupPercent:optionalNumber(process.env.DIGISHOP_WHOLESALE_MARKUP_PERCENT),backupSchedule:{dailyEnabled:settings.dailyEnabled,dailyTime:settings.dailyTime,retentionCount:settings.retentionCount}};
 await writeFile(path.join(payload,'configuration.json'),JSON.stringify(configuration,null,2),{flag:'wx'});
 const manifest={format:'DigiShop encrypted backup',formatVersion:1,createdAt:new Date().toISOString(),databaseName,replicaSet,applicationVersion:'1.0.0',configurationFile:'configuration.json',dumpFile:'database.archive',dumpSha256:await sha256(dumpPath),images:entries};
 await writeFile(path.join(payload,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
}
async function writeToolConfig(directory:string,credential:{username:string;password:string},port=Number(process.env.DIGISHOP_MONGO_PORT||27018),database=databaseName){
 const uri=new URL(`mongodb://${encodeURIComponent(credential.username)}:${encodeURIComponent(credential.password)}@127.0.0.1:${port}/${database}`);
 uri.searchParams.set('replicaSet',replicaSet);uri.searchParams.set('authSource','admin');
 const file=path.join(directory,'mongo-tools.yml');await writeFile(file,`uri: ${quoteYaml(uri.toString())}\n`,{flag:'wx',mode:0o600});return file;
}
async function listBackupsIn(destination:string){
 if(!await exists(destination))return [] as {name:string;size:number;modifiedAt:string}[];
 const items=[] as {name:string;size:number;modifiedAt:string}[];
 for(const entry of await readdir(destination,{withFileTypes:true})){if(!entry.isFile()||!entry.name.endsWith('.dgbak'))continue;const full=path.join(destination,entry.name),info=await stat(full);items.push({name:entry.name,size:info.size,modifiedAt:info.mtime.toISOString()});}
 return items.sort((a,b)=>b.modifiedAt.localeCompare(a.modifiedAt));
}
async function pruneBackups(destination:string,retentionCount:number,newest:string){
 const files=await listBackupsIn(destination);let verifiedRemaining=true;
 for(const item of files.slice(retentionCount)){
  if(!verifiedRemaining||item.name===newest)continue;
  await rm(path.join(destination,item.name),{force:true});
 }
}
async function expandArchive(zipFile:string,destination:string){
 const helper=path.join(psRoot,'Expand-DigiShopBackupArchive.ps1');
 if(!await exists(helper))throw new Error('The local backup archive helper is missing.');
 const result=await runPowerShell(helper,['-ArchivePath',zipFile,'-DestinationPath',destination]);
 if(result.code!==0)throw new Error('Backup archive could not be expanded or failed integrity checks.');
}
async function compressArchive(source:string,destination:string){
 const helper=path.join(psRoot,'Create-DigiShopBackupArchive.ps1');
 if(!await exists(helper))throw new Error('The local backup archive helper is missing.');
 const result=await runPowerShell(helper,['-PayloadPath',source,'-ArchivePath',destination]);
 if(result.code!==0)throw new Error('Backup archive could not be compressed.');
}
async function verifyImageManifest(payload:string,manifest:any){
 if(manifest?.formatVersion!==1||manifest.databaseName!==databaseName||!Array.isArray(manifest.images))throw new Error('Backup manifest is incompatible or incomplete.');
 const configuration=JSON.parse(await readFile(path.join(payload,'configuration.json'),'utf8'));
 if(configuration.databaseName!==databaseName||configuration.replicaSet!==replicaSet||configuration.backupFormatVersion!==1)throw new Error('Backup configuration is incompatible.');
 const dump=path.join(payload,'database.archive');if(await sha256(dump)!==manifest.dumpSha256)throw new Error('Database archive integrity check failed.');
 for(const entry of manifest.images){if(typeof entry.relativePath!=='string'||!/^[-A-Za-z0-9._/]+$/.test(entry.relativePath)||path.isAbsolute(entry.relativePath)||entry.relativePath.split(/[\\/]/).includes('..'))throw new Error('Backup contains an unsafe image path.');const file=path.join(payload,'images',entry.relativePath);const info=await stat(file);if(info.size!==entry.size||await sha256(file)!==entry.sha256)throw new Error('An uploaded image failed its integrity check.');}
}
async function verifyEncryptedArchive(file:string,passphrase:string,work:string){
 const zip=path.join(work,'verify.zip'),payload=path.join(work,'verify');
 await mkdir(work,{recursive:true});
 await decryptBackupFile(file,zip,passphrase);await expandArchive(zip,payload);
 const manifest=JSON.parse(await readFile(path.join(payload,'manifest.json'),'utf8'));
 await verifyImageManifest(payload,manifest);
 return manifest;
}

export async function getBackupStatus(){
 const settings=await readSettings();const dumpTool=discoverTool('mongodump'),restoreTool=discoverTool('mongorestore');
 const savedBackup=settings.lastBackupAt?{at:settings.lastBackupAt,status:settings.lastBackupStatus||'success'}:null;
 return {settings:{destination:settings.destination,dailyEnabled:settings.dailyEnabled,dailyTime:settings.dailyTime,retentionCount:settings.retentionCount},credentialsReady:await exists(backupCredentialFile)&&await exists(restoreCredentialFile),recoveryKeyReady:await exists(recoveryCredentialFile),toolsReady:!!dumpTool&&!!restoreTool,lastBackup:lastBackup||savedBackup,lastDailyDate:settings.lastDailyDate||null,backups:await listBackupsIn(settings.destination)};
}

export async function getBackupFile(name:string){
 if(!/^[A-Za-z0-9][A-Za-z0-9._-]*\.dgbak$/.test(name))throw new Error('Backup file name is invalid.');
 const settings=await readSettings();const destination=path.resolve(settings.destination),file=path.resolve(destination,name);
 if(path.dirname(file)!==destination)throw new Error('Backup file was not found.');
 const info=await lstat(file);if(!info.isFile()||info.isSymbolicLink())throw new Error('Backup file was not found.');
 return file;
}

export async function saveBackupSettings(value:any){
 const settings=validateSettings(value);await mkdir(settings.destination,{recursive:true});
 const old=await readSettings();if(old.lastDailyDate)settings.lastDailyDate=old.lastDailyDate;if(old.lastDailyAttemptDate)settings.lastDailyAttemptDate=old.lastDailyAttemptDate;if(old.lastBackupAt)settings.lastBackupAt=old.lastBackupAt;if(old.lastBackupStatus)settings.lastBackupStatus=old.lastBackupStatus;await writeSettings(settings);return getBackupStatus();
}

export async function saveRecoveryPassphrase(passphrase:string){
 if(typeof passphrase!=='string'||passphrase.length<12||passphrase.length>1024)throw new Error('Recovery passphrase must contain between 12 and 1024 characters.');
 if(await exists(recoveryCredentialFile))throw new Error('A protected recovery passphrase already exists. Nothing was changed.');
 const helper=path.join(psRoot,'Save-DigiShopBackupRecoveryKey.ps1');if(!await exists(helper))throw new Error('The local recovery-key helper is missing.');
 const result=await runPowerShell(helper,['-CredentialPath',recoveryCredentialFile],JSON.stringify({passphrase}));
 if(result.code!==0||result.stdout!=='RECOVERY_KEY_SAVED')throw new Error('Windows could not protect the backup recovery passphrase.');
 return {saved:true};
}

async function createBackupUnlocked(options:{kind?:'manual'|'daily'|'pre-restore';updateDaily?:boolean}={}){
 const id=`digishop-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID().slice(0,8)}`;
 const work=path.join(workRoot,id);let key:string|undefined;let finalFile:string|undefined;
 try{
  const settings=await readSettings();const passphrase=await readRecoveryKey();key=passphrase;
  const dumpTool=discoverTool('mongodump');if(!dumpTool)throw new Error('mongodump is missing. Install official MongoDB Database Tools and restart DigiShop.');
  const credential=await readCredential('backup');
  await secureWorkDirectory(work);const payload=path.join(work,'payload');await mkdir(payload,{recursive:true});
  const config=await writeToolConfig(work,credential);credential.password='';
  await runTool(dumpTool,[`--config=${config}`,`--db=${databaseName}`,`--archive=${path.join(payload,'database.archive')}`,'--gzip','--quiet']);
  const images=await getImageFiles(imageDirectory());await writeManifest(payload,images,settings);
  const zip=path.join(work,'payload.zip');await compressArchive(payload,zip);
  // The destination may have been removed after settings were saved. Recreate
  // it here so encryption can create its exclusive .partial file safely.
  await mkdir(settings.destination,{recursive:true});
  finalFile=path.join(settings.destination,id+'.dgbak');const partial=finalFile+'.partial';
  await encryptBackupFile(zip,partial,passphrase);
  await verifyEncryptedArchive(partial,passphrase,path.join(work,'verification'));
  await rename(partial,finalFile);
  const result={at:new Date().toISOString()};lastBackup=result;settings.lastBackupAt=result.at;settings.lastBackupStatus='success';await writeSettings(settings);
  if(options.updateDaily){settings.lastDailyDate=localDate();await writeSettings(settings);}
  let retentionWarning=false;try{await pruneBackups(settings.destination,settings.retentionCount,path.basename(finalFile));}catch{retentionWarning=true;}
  return {name:path.basename(finalFile),size:(await stat(finalFile)).size,sha256:await sha256(finalFile),createdAt:result.at,verified:true,retentionWarning};
 }catch(error:any){const at=new Date().toISOString();lastBackup={at,error:'Backup failed. Check MongoDB tools, protected credentials, passphrase and destination permissions.'};try{const settings=await readSettings();settings.lastBackupAt=at;settings.lastBackupStatus='failed';await writeSettings(settings);}catch{}if(finalFile)await rm(finalFile+'.partial',{force:true}).catch(()=>undefined);throw error;}
 finally{key=undefined;await rm(work,{recursive:true,force:true}).catch(()=>undefined);}
}

export async function createBackup(options:{kind?:'manual'|'daily'|'pre-restore';updateDaily?:boolean}={}){
 beginBackupOperation();
 try{await waitForBusinessMutations();return await createBackupUnlocked(options);}finally{endBackupOperation();}
}

async function restorePayload(filePath:string,passphrase:string,work:string){
 const manifest=await verifyEncryptedArchive(filePath,passphrase,work);
 if(manifest.replicaSet!==replicaSet)throw new Error('This backup was created for a different database architecture.');
 const zip=path.join(work,'restore.zip'),payload=path.join(work,'payload');
 await decryptBackupFile(filePath,zip,passphrase);await expandArchive(zip,payload);
 await verifyImageManifest(payload,manifest);
 return {manifest,payload,dumpPath:path.join(payload,'database.archive')};
}

export async function restoreBackupToDisposableDatabase(filePath:string,passphrase:string,targetPort:number,targetDatabase:string,imageTarget:string){
 if(!Number.isInteger(targetPort)||targetPort<1024||targetPort>65535||!/^digishop_restore_[a-f0-9]{8,32}$/.test(targetDatabase))throw new Error('Disposable restore target is invalid.');
 beginBackupOperation();
 const id=`verify-restore-${randomUUID()}`,work=path.join(workRoot,id);let credential:{username:string;password:string}|undefined;
 try{
  await waitForBusinessMutations();
  if(!await exists(filePath)||!filePath.toLowerCase().endsWith('.dgbak'))throw new Error('Select a DigiShop encrypted backup archive.');
  await secureWorkDirectory(work);const {manifest,payload,dumpPath}=await restorePayload(filePath,passphrase,work);
  credential=await readCredential('restore');
  const uri=`mongodb://${encodeURIComponent(credential.username)}:${encodeURIComponent(credential.password)}@127.0.0.1:${targetPort}/${targetDatabase}?replicaSet=${replicaSet}&authSource=admin`;
  const client=new MongoClient(uri,{serverSelectionTimeoutMS:3000});
  try{await client.connect();const hello=await client.db('admin').command({hello:1});if(hello.setName!==replicaSet||hello.isWritablePrimary!==true)throw new Error('Disposable restore server is not the expected loopback replica-set primary.');const collections=await client.db(targetDatabase).listCollections().toArray();if(collections.length)throw new Error('Disposable restore database must be empty.');}
  finally{await client.close().catch(()=>undefined);}
  const config=await writeToolConfig(work,credential,targetPort,targetDatabase);credential.password='';
  const restoreTool=discoverTool('mongorestore');if(!restoreTool)throw new Error('mongorestore is missing.');
  await runTool(restoreTool,[`--config=${config}`,`--nsInclude=${databaseName}.*`,`--nsFrom=${databaseName}.*`,`--nsTo=${targetDatabase}.*`,`--archive=${dumpPath}`,'--gzip','--stopOnError']);
  await mkdir(imageTarget,{recursive:false});
  for(const entry of manifest.images){const destination=path.resolve(imageTarget,entry.relativePath);if(!destination.startsWith(path.resolve(imageTarget)+path.sep))throw new Error('Backup contains an unsafe image path.');await mkdir(path.dirname(destination),{recursive:true});await copyFile(path.join(payload,'images',entry.relativePath),destination);}
  return {database:targetDatabase,createdAt:manifest.createdAt,imagesRestored:manifest.images.length,configuration:JSON.parse(await readFile(path.join(payload,'configuration.json'),'utf8'))};
 }finally{if(credential)credential.password='';passphrase='';await rm(work,{recursive:true,force:true}).catch(()=>undefined);endBackupOperation();}
}

export async function restoreBackup(filePath:string,passphrase:string,confirmation:string){
 if(confirmation!=='RESTORE DigiShop DATA')throw new Error('Type RESTORE DigiShop DATA to confirm replacing the active database.');
 beginBackupOperation();const id=`restore-${randomUUID()}`,work=path.join(workRoot,id);let key=passphrase;
 try{
  await waitForBusinessMutations();
  await secureWorkDirectory(work);
  if(!await exists(filePath)||!filePath.toLowerCase().endsWith('.dgbak'))throw new Error('Select a DigiShop encrypted backup archive.');
  const {manifest,payload,dumpPath}=await restorePayload(filePath,key,work);
  const configuration=JSON.parse(await readFile(path.join(payload,'configuration.json'),'utf8'));
  const settings=await readSettings();
  const preRestore=await createBackupUnlocked({kind:'pre-restore'});
  const restoreTool=discoverTool('mongorestore');if(!restoreTool)throw new Error('mongorestore is missing. Install official MongoDB Database Tools and restart DigiShop.');
  const credential=await readCredential('restore');const config=await writeToolConfig(work,credential);credential.password='';
  const imageStage=path.join(work,'images-stage');await mkdir(imageStage,{recursive:true});
  for(const entry of manifest.images){const destination=path.resolve(imageStage,entry.relativePath);if(!destination.startsWith(path.resolve(imageStage)+path.sep))throw new Error('Backup contains an unsafe image path.');await mkdir(path.dirname(destination),{recursive:true});await copyFile(path.join(payload,'images',entry.relativePath),destination);}
  await runTool(restoreTool,[`--config=${config}`,'--drop',`--nsInclude=${databaseName}.*`,`--archive=${dumpPath}`,'--gzip','--stopOnError']);
  const liveImages=imageDirectory(),oldImages=liveImages+'.pre-restore-'+id;
  await mkdir(path.dirname(liveImages),{recursive:true});
  if(await exists(liveImages))await rename(liveImages,oldImages);
  await rename(imageStage,liveImages);
  await rm(oldImages,{recursive:true,force:true}).catch(()=>undefined);
  const schedule=configuration.backupSchedule;
  if(schedule&&typeof schedule.dailyEnabled==='boolean'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.dailyTime)&&Number.isInteger(schedule.retentionCount)&&schedule.retentionCount>=1&&schedule.retentionCount<=365){settings.dailyEnabled=schedule.dailyEnabled;settings.dailyTime=schedule.dailyTime;settings.retentionCount=schedule.retentionCount;await writeSettings(settings);}
  return {restored:true,createdAt:manifest.createdAt,preRestoreBackup:preRestore.name,scheduleRestored:true,recordCountCheckRequired:true};
 }catch(error){throw error;}
 finally{key='';passphrase='';await rm(work,{recursive:true,force:true}).catch(()=>undefined);endBackupOperation();}
}

export function startBackupScheduler(){
 if(dailyTimer)return;
 const check=()=>{
  if(schedulerRunning||runningBackup)return;
  schedulerRunning=true;
  schedulerTask=(async()=>{try{const settings=await readSettings();if(!settings.dailyEnabled)return;const now=new Date(),date=localDate(now),clock=`${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;if(clock<settings.dailyTime||settings.lastDailyDate===date||settings.lastDailyAttemptDate===date)return;settings.lastDailyAttemptDate=date;await writeSettings(settings);await createBackup({kind:'daily',updateDaily:true});}catch(error){lastBackup={at:new Date().toISOString(),error:'Automatic daily backup failed. Review backup settings and local disk/destination availability.'};}finally{schedulerRunning=false;}})();
  void schedulerTask.finally(()=>{schedulerTask=undefined;});
 };
 dailyTimer=setInterval(check,60_000);
 dailyTimer.unref();
 check();
}
export function stopBackupScheduler(){if(dailyTimer){clearInterval(dailyTimer);dailyTimer=undefined;}}
