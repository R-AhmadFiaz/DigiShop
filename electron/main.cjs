'use strict';

const {app,BrowserWindow,dialog,session,safeStorage}=require('electron');
const {fork,spawn,spawnSync}=require('node:child_process');
const {randomBytes,randomUUID}=require('node:crypto');
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const net=require('node:net');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {buildLocalMongoUri,isDedicatedMongoConfig}=require('./runtime.cjs');

app.setName('DigiShop');
app.setAppUserModelId('com.digishop.desktop');
const localAppData=process.env.LOCALAPPDATA||path.resolve(app.getPath('appData'),'..','Local');
const productData=process.env.DIGISHOP_APP_DATA_ROOT?path.resolve(process.env.DIGISHOP_APP_DATA_ROOT):path.join(localAppData,'DigiShop');
const electronCache=path.join(productData,'ElectronCache');
if(app.isPackaged||process.env.DIGISHOP_APP_DATA_ROOT)app.setPath('userData',path.join(productData,'ElectronUserData'));
app.setPath('cache',electronCache);
app.commandLine.appendSwitch('disk-cache-dir',path.join(electronCache,'disk'));
const ownsSingleInstance=app.requestSingleInstanceLock();
if(!ownsSingleInstance)app.quit();

const isPackaged=app.isPackaged;
const repoRoot=path.resolve(__dirname,'..');
const resourcesRoot=process.resourcesPath;
const unpackedRoot=path.join(resourcesRoot,'app.asar.unpacked');
const scriptsRoot=isPackaged?path.join(unpackedRoot,'scripts'):path.join(repoRoot,'scripts');
const backendRoot=isPackaged?path.join(unpackedRoot,'backend'):path.join(repoRoot,'backend');
const frontendRoot=isPackaged?path.join(unpackedRoot,'frontend'):path.join(repoRoot,'frontend');
const backendEntry=path.join(backendRoot,'dist','index.js');
const frontendDist=path.join(frontendRoot,'dist');
const appData=path.join(productData,'Data');
const mongoRoot=path.join(productData,isPackaged?'MongoDB':'MongoDBDev');
const mongoConfig=process.env.DIGISHOP_MONGO_CONFIG||path.join(mongoRoot,'config','mongod.cfg');
const credentialFile=process.env.DIGISHOP_CREDENTIAL_PATH||path.join(mongoRoot,'config','application-credential.xml');
const adminCredentialFile=path.join(productData,'config','mongo-admin-credential.xml');
const runtimeDirectory=isPackaged?path.join(productData,'Runtime'):path.join(localAppData,'DigiShopRuntime');
const runtimeStateFile=path.join(runtimeDirectory,'electron-process.json');
const secretFile=path.join(productData,'config','desktop-secrets.bin');
const mongoPort=Number(process.env.DIGISHOP_MONGO_PORT||27018);
const instanceId=randomUUID();

let mainWindow;
let backendChild;
let backendPort;
let mongoProcess;
let mongoStartedByThisLaunch=false;
let mongoOwnedByDigiShop=false;
let adoptedMongoPid;
let runtimeState;
let quitRequested=false;
let quitComplete=false;
let shutdownTask;
let logStream;

function logStartup(message){
  try{
    fs.mkdirSync(runtimeDirectory,{recursive:true});
    fs.appendFileSync(path.join(runtimeDirectory,'electron-startup.log'),new Date().toISOString()+' '+message+'\n');
  }catch{}
}

function logRendererDiagnostic(message){
  try{fs.appendFileSync(path.join(runtimeDirectory,'electron-window.log'),new Date().toISOString()+' '+message+'\n');}catch{}
}

function safeRendererError(value){
  return String(value||'').replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/gi,'[database-uri-redacted]')
    .replace(/(authorization|bearer|password|token|secret)(\s*[:=]\s*)[^\s,;"']+/gi,'$1$2[redacted]')
    .replace(/[?&](?:token|password|secret|key)=[^&\s]+/gi,'?[redacted]').slice(0,1200);
}

function runtimePaths(){
  return {
    log:path.join(runtimeDirectory,'electron-backend.log'),
    errorLog:path.join(runtimeDirectory,'electron-backend-error.log'),
  };
}

function writeRuntimeState(){
  const state={
    version:1,
    appPid:process.pid,
    instanceId,
    startedAt:new Date().toISOString(),
    backend:backendChild?{pid:backendChild.pid||null,port:backendPort,instanceId}:null,
    mongo:mongoProcess?{pid:mongoProcess.pid||null,config:mongoConfig,ownedByDigiShop:mongoOwnedByDigiShop,startedByThisLaunch:mongoStartedByThisLaunch}:adoptedMongoPid?{pid:adoptedMongoPid,config:mongoConfig,ownedByDigiShop:mongoOwnedByDigiShop,startedByThisLaunch:false}:null,
  };
  runtimeState=state;
  const tmp=runtimeStateFile+'.'+instanceId+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(state),{encoding:'utf8',mode:0o600});
  fs.renameSync(tmp,runtimeStateFile);
}

function clearRuntimeState(){
  try{
    const current=JSON.parse(fs.readFileSync(runtimeStateFile,'utf8'));
    if(current.instanceId===instanceId)fs.unlinkSync(runtimeStateFile);
  }catch{}
}

function powerShellExe(){
  const candidate=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  return fs.existsSync(candidate)?candidate:'powershell.exe';
}

function readProtectedDbCredential(){
  logStartup('Reading the current Windows user protected local database credential.');
  const script=path.join(scriptsRoot,'Read-DigiShopLocalCredential.ps1');
  if(!fs.existsSync(script)||!fs.existsSync(credentialFile)){
    throw new Error('The protected local database credential is missing. Save the digishopApp credential with scripts\\Save-DigiShopLocalCredential.ps1, then restart DigiShop.');
  }
  const result=spawnSync(powerShellExe(),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,'-CredentialPath',credentialFile],{
    windowsHide:true,encoding:'utf8',timeout:10000,maxBuffer:64*1024,
  });
  if(result.error||result.status!==0)throw new Error('Windows could not decrypt the current user’s protected DigiShop database credential. Sign in as the Windows account that saved it.');
  let credential;
  try{credential=JSON.parse(result.stdout);}catch{throw new Error('Windows returned an invalid protected database credential.');}
  if(credential.username!=='digishopApp'||typeof credential.password!=='string'||!credential.password)throw new Error('The protected database credential is incomplete or has the wrong application identity.');
  logStartup('Protected local database credential identity verified.');
  return credential;
}

function resolveMongoBinary(){
  if(isPackaged){
    const bundled=path.join(resourcesRoot,'mongodb','server','bin','mongod.exe');
    if(fs.existsSync(bundled))return bundled;
    throw new Error('The bundled MongoDB runtime is missing from DigiShop. Repair or reinstall the application.');
  }
  const configured=process.env.DIGISHOP_MONGOD_PATH;
  if(configured&&fs.existsSync(configured))return path.resolve(configured);
  if(process.platform==='win32'){
    const where=spawnSync('where.exe',['mongod.exe'],{windowsHide:true,encoding:'utf8',timeout:3000});
    const located=(where.stdout||'').split(/\r?\n/).map(value=>value.trim()).find(value=>value&&fs.existsSync(value));
    if(located)return path.resolve(located);
    const programFiles=process.env.ProgramFiles;
    if(programFiles){
      const versions=path.join(programFiles,'MongoDB','Server');
      try{
        const dirs=fs.readdirSync(versions,{withFileTypes:true}).filter(entry=>entry.isDirectory()).map(entry=>entry.name).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true}));
        for(const version of dirs){
          const candidate=path.join(versions,version,'bin','mongod.exe');
          if(fs.existsSync(candidate))return candidate;
        }
      }catch{}
    }
  }
  throw new Error('MongoDB Community Server binary was not found. Install MongoDB or set DIGISHOP_MONGOD_PATH to mongod.exe.');
}

function expectedPackagedMongoConfig(text){
  if(!isDedicatedMongoConfig(text,mongoPort))return false;
  const value=key=>{
    const match=text.match(new RegExp('^\\s*'+key+'\\s*:\\s*(.*?)\\s*$','m'));
    if(!match)return null;
    const raw=match[1].trim(),quoted=raw.length>=2&&(raw[0]==='"'||raw[0]==="'"),unquoted=quoted?raw.slice(1,-1):raw;
    return unquoted.replace(/\\\\/g,'\\').replaceAll('/','\\').toLowerCase();
  };
  const same=(actual,expected)=>actual===path.resolve(expected).replaceAll('/','\\').toLowerCase();
  return same(value('dbPath'),path.join(mongoRoot,'data'))&&
    same(value('path'),path.join(mongoRoot,'log','mongod.log'))&&
    same(value('keyFile'),path.join(path.dirname(mongoConfig),'replica.key'));
}

function packagedCredentialPaths(){
  const directory=path.join(productData,'config');
  return {
    directory,
    admin:path.join(directory,'mongo-admin-credential.xml'),
    application:credentialFile,
    backup:path.join(directory,'backup-credential.xml'),
    restore:path.join(directory,'restore-credential.xml'),
  };
}

function secureMongoDirectory(directory){
  fs.mkdirSync(directory,{recursive:true});
  if(process.platform!=='win32')return;
  const identity=spawnSync('whoami.exe',['/user','/fo','csv','/nh'],{windowsHide:true,encoding:'utf8',timeout:3000});
  const sid=(identity.stdout||'').match(/S-1-[0-9-]+/);
  if(identity.status!==0||!sid)throw new Error('DigiShop could not identify the current Windows user to protect local database files.');
  const acl=spawnSync('icacls.exe',[directory,'/inheritance:r','/grant:r',`*${sid[0]}:(OI)(CI)F`,'*S-1-5-18:(OI)(CI)F'],{windowsHide:true,encoding:'utf8',timeout:5000});
  if(acl.status!==0)throw new Error('DigiShop could not restrict the local database files to this Windows account and SYSTEM.');
}

function savePackagedCredentials(credentials){
  const helper=path.join(scriptsRoot,'Save-DigiShopInstallerCredentials.ps1');
  const files=packagedCredentialPaths();
  if(!fs.existsSync(helper))throw new Error('DigiShop credential protection helper is missing from the installation.');
  const result=spawnSync(powerShellExe(),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-CredentialDirectory',files.directory,'-ApplicationCredentialPath',files.application],{
    windowsHide:true,encoding:'utf8',input:JSON.stringify(credentials),timeout:20000,maxBuffer:64*1024,
  });
  if(result.error||result.status!==0||!String(result.stdout||'').includes('DIGISHOP_CREDENTIALS_SAVED'))throw new Error('Windows could not protect DigiShop local database credentials. No database setup was started.');
}

async function preparePackagedMongo(){
  if(!isPackaged)return;
  const files=packagedCredentialPaths();
  const credentialFlags=Object.values(files).filter(value=>typeof value==='string'&&value.toLowerCase().endsWith('.xml')).map(file=>fs.existsSync(file));
  const existingCredentials=credentialFlags.filter(Boolean).length;
  const configExists=fs.existsSync(mongoConfig);
  const keyFile=path.join(path.dirname(mongoConfig),'replica.key');
  const keyExists=fs.existsSync(keyFile);
  const mongoData=path.join(mongoRoot,'data');
  const dataHasFiles=fs.existsSync(mongoData)&&fs.readdirSync(mongoData).length>0;
  if(configExists||keyExists||existingCredentials){
    if(existingCredentials!==4||configExists||keyExists||dataHasFiles) {
      if(!(existingCredentials===4&&configExists&&keyExists))throw new Error('DigiShop found an incomplete local database setup and will not recreate credentials or reuse uncertain files. Preserve the data and contact support.');
    }
    if(configExists&&keyExists&&existingCredentials===4){
      let text;
      try{text=fs.readFileSync(mongoConfig,'utf8');}catch{throw new Error('DigiShop cannot read its local database configuration. Check the file permissions.');}
      if(!expectedPackagedMongoConfig(text))throw new Error('DigiShop refused a database configuration that does not match its protected local storage paths and loopback security settings.');
      return;
    }
  }
  if(!configExists&&!keyExists&&existingCredentials===0){
    if(dataHasFiles)throw new Error('DigiShop found database files without its setup record and will not initialize or overwrite them.');
    if(await loopbackPortOpen(mongoPort))throw new Error('Port '+mongoPort+' is already in use. DigiShop will not connect to or alter an unrelated MongoDB instance. Close the conflicting application or contact support.');
    secureMongoDirectory(mongoRoot);
    fs.mkdirSync(path.dirname(mongoConfig),{recursive:true});
    fs.mkdirSync(mongoData,{recursive:true});
    const passwords={admin:randomBytes(48).toString('base64url'),application:randomBytes(48).toString('base64url'),backup:randomBytes(48).toString('base64url'),restore:randomBytes(48).toString('base64url')};
    savePackagedCredentials(passwords);
    passwords.admin='';passwords.application='';passwords.backup='';passwords.restore='';
  }
  if(!fs.existsSync(mongoRoot))secureMongoDirectory(mongoRoot);
  fs.mkdirSync(path.dirname(mongoConfig),{recursive:true});
  fs.mkdirSync(mongoData,{recursive:true});
  const key=path.join(path.dirname(mongoConfig),'replica.key');
  if(!fs.existsSync(key))fs.writeFileSync(key,randomBytes(756).toString('base64'),{flag:'wx',mode:0o600});
  if(!fs.existsSync(mongoConfig)){
    const yamlPath=value=>JSON.stringify(path.resolve(value).replaceAll('\\','/'));
    const text=['storage:','  dbPath: '+yamlPath(mongoData),'systemLog:','  destination: file','  path: '+yamlPath(path.join(mongoRoot,'log','mongod.log')),'  logAppend: true','net:','  bindIp: 127.0.0.1','  port: '+mongoPort,'security:','  authorization: enabled','  keyFile: '+yamlPath(key),'replication:','  replSetName: digishop-rs',''].join('\n');
    fs.mkdirSync(path.join(mongoRoot,'log'),{recursive:true});
    fs.writeFileSync(mongoConfig,text,{flag:'wx',mode:0o600});
  }
}

function loopbackPortOpen(port,timeout=500){
  return new Promise(resolve=>{
    const socket=net.connect({host:'127.0.0.1',port});
    const finish=value=>{socket.destroy();resolve(value);};
    socket.setTimeout(timeout,()=>finish(false));
    socket.once('connect',()=>finish(true));
    socket.once('error',()=>finish(false));
  });
}

function verifyPreviouslyOwnedMongo(port){
  if(!isPackaged)return null;
  let previous;
  try{previous=JSON.parse(fs.readFileSync(runtimeStateFile,'utf8'));}catch{return null;}
  const mongo=previous?.mongo;
  if(!Number.isInteger(mongo?.pid)||!mongo?.config||path.resolve(mongo.config).toLowerCase()!==path.resolve(mongoConfig).toLowerCase()||!(mongo.ownedByDigiShop===true||mongo.startedByThisLaunch===true))return null;
  const helper=path.join(scriptsRoot,'Test-DigiShopOwnedMongoProcess.ps1');
  if(!fs.existsSync(helper))return null;
  const result=spawnSync(powerShellExe(),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-ProcessId',String(mongo.pid),'-Port',String(port),'-ExpectedExecutable',resolveMongoBinary(),'-ExpectedConfig',mongoConfig],{windowsHide:true,encoding:'utf8',timeout:8000,maxBuffer:16*1024});
  if(result.error||result.status!==0||String(result.stdout||'').trim()!=='DIGISHOP_OWNED_MONGO:'+mongo.pid)return null;
  return mongo.pid;
}

async function ensureMongoAvailable(){
  for(let i=0;i<4;i++){
    if(await loopbackPortOpen(mongoPort)){
      if(!isPackaged)return {alreadyRunning:true};
      const pid=verifyPreviouslyOwnedMongo(mongoPort);
      if(pid){adoptedMongoPid=pid;mongoOwnedByDigiShop=true;mongoStartedByThisLaunch=false;return {alreadyRunning:true,pid};}
      throw new Error('Port '+mongoPort+' is occupied by a process DigiShop cannot verify as its own local database. It was not contacted or stopped. Free the port or contact support.');
    }
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  if(!fs.existsSync(mongoConfig))throw new Error('Dedicated local MongoDB is not running and its config file is missing. Expected '+mongoConfig+'.');
  let configText;
  try{configText=fs.readFileSync(mongoConfig,'utf8');}catch{throw new Error('DigiShop cannot read the dedicated MongoDB config file. Check its Windows file permissions.');}
  if(!isDedicatedMongoConfig(configText,mongoPort))throw new Error('Refusing to start MongoDB: its config must require authentication, bind only to 127.0.0.1, use port '+mongoPort+' and replica set digishop-rs.');
  const binary=resolveMongoBinary();
  mongoProcess=spawn(binary,['--config',mongoConfig],{windowsHide:true,detached:true,stdio:'ignore'});
  mongoStartedByThisLaunch=true;
  mongoOwnedByDigiShop=true;
  writeRuntimeState();
  mongoProcess.once('error',()=>{});
  const exited=new Promise(resolve=>mongoProcess.once('exit',(code,signal)=>resolve({code,signal})));
  const until=Date.now()+45000;
  while(Date.now()<until){
    const outcome=await Promise.race([exited,new Promise(resolve=>setTimeout(()=>resolve(null),250))]);
    if(outcome)throw new Error('The dedicated MongoDB process stopped during startup. Check its configured MongoDB log; no other MongoDB process was stopped.');
    if(await loopbackPortOpen(mongoPort)){
      mongoProcess.unref();
      return {alreadyRunning:false,pid:mongoProcess.pid};
    }
  }
  try{mongoProcess.kill();}catch{}
  throw new Error('Timed out waiting for the dedicated MongoDB listener on 127.0.0.1:'+mongoPort+'. Check the configured MongoDB log.');
}

function readPackagedCredential(file,username){
  const helper=path.join(scriptsRoot,'Read-DigiShopProtectedCredential.ps1');
  if(!fs.existsSync(helper))throw new Error('DigiShop protected credential reader is missing from the installation.');
  const result=spawnSync(powerShellExe(),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,'-CredentialPath',file,'-ExpectedUsername',username],{windowsHide:true,encoding:'utf8',timeout:10000,maxBuffer:64*1024});
  if(result.error||result.status!==0)throw new Error('Windows could not decrypt a protected DigiShop database credential for this user.');
  try{const value=JSON.parse(result.stdout);if(value.username!==username||typeof value.password!=='string'||!value.password)throw 0;return value.password;}catch{throw new Error('A protected DigiShop database credential is invalid.');}
}

function mongoCredentialUri(username,password,authSource){
  const uri=new URL(`mongodb://${encodeURIComponent(username)}:${encodeURIComponent(password)}@127.0.0.1:${mongoPort}/${encodeURIComponent(authSource)}`);
  uri.searchParams.set('authSource',authSource);uri.searchParams.set('directConnection','true');return uri.toString();
}

async function bootstrapPackagedMongoUsers(){
  if(!isPackaged)return;
  const files=packagedCredentialPaths();
  const credentials={
    admin:readPackagedCredential(files.admin,'digishopAdmin'),
    application:readPackagedCredential(files.application,'digishopApp'),
    backup:readPackagedCredential(files.backup,'digishopBackup'),
    restore:readPackagedCredential(files.restore,'digishopRestore'),
  };
  const {MongoClient}=require(path.join(backendRoot,'node_modules','mongodb'));
  let anonymous,admin;
  try{
    const direct=`mongodb://127.0.0.1:${mongoPort}/admin?directConnection=true`;
    anonymous=new MongoClient(direct,{serverSelectionTimeoutMS:3000});
    try{
      await anonymous.connect();
      const anonymousAdmin=anonymous.db('admin');
      try{
        const state=await anonymousAdmin.command({replSetGetStatus:1});
        if(state.set!=='digishop-rs')throw new Error('Unexpected local replica-set identity.');
      }catch(error){
        if(error?.code!==94&&error?.codeName!=='NotYetInitialized')throw error;
        try{await anonymousAdmin.command({replSetInitiate:{_id:'digishop-rs',members:[{_id:0,host:'127.0.0.1:'+mongoPort}]}});}
        catch(initError){if(initError?.code!==23&&initError?.codeName!=='AlreadyInitialized')throw initError;}
      }
      const primaryDeadline=Date.now()+60000;let anonymousPrimary=false;
      while(Date.now()<primaryDeadline){
        try{const hello=await anonymousAdmin.command({hello:1});if(hello.setName==='digishop-rs'&&hello.isWritablePrimary===true){anonymousPrimary=true;break;}}
        catch{}
        await new Promise(resolve=>setTimeout(resolve,400));
      }
      if(!anonymousPrimary)throw new Error('The local MongoDB replica set did not elect a writable primary before account bootstrap.');
      await anonymousAdmin.command({createUser:'digishopAdmin',pwd:credentials.admin,roles:[{role:'root',db:'admin'}]});
    }catch(error){if(error?.code!==13&&error?.codeName!=='Unauthorized'&&error?.code!==51003)throw new Error('DigiShop could not safely bootstrap its administrator account. Existing data was left untouched.');}
    finally{if(anonymous)await anonymous.close().catch(()=>undefined);anonymous=undefined;}
    admin=new MongoClient(mongoCredentialUri('digishopAdmin',credentials.admin,'admin'),{serverSelectionTimeoutMS:5000});
    try{await admin.connect();}catch{throw new Error('DigiShop could not authenticate its protected local database administrator. Existing accounts were not reset.');}
    const adminDb=admin.db('admin');
    let status;
    try{status=await adminDb.command({replSetGetStatus:1});}catch(error){
      if(error?.code!==94&&error?.codeName!=='NotYetInitialized')throw new Error('The local database replica-set state could not be verified. Existing data was left untouched.');
      try{await adminDb.command({replSetInitiate:{_id:'digishop-rs',members:[{_id:0,host:'127.0.0.1:'+mongoPort}]}});}catch(initError){if(initError?.code!==23&&initError?.codeName!=='AlreadyInitialized')throw new Error('DigiShop could not initialize the local replica set. Existing data was left untouched.');}
    }
    const deadline=Date.now()+60000;let primary=false;
    while(Date.now()<deadline){
      try{const hello=await adminDb.command({hello:1});if(hello.setName==='digishop-rs'&&hello.isWritablePrimary===true){primary=true;break;}}catch{}
      await new Promise(resolve=>setTimeout(resolve,400));
    }
    if(!primary)throw new Error('The local database did not elect a writable PRIMARY. Existing data was left untouched.');
    const ensureUser=async(database,username,password,expectedRoles)=>{
      const found=await adminDb.command({usersInfo:{user:username,db:database}});
      if(!found.users?.length)await admin.db(database).command({createUser:username,pwd:password,roles:expectedRoles});
      const verify=await adminDb.command({usersInfo:{user:username,db:database}}),user=verify.users?.[0];
      if(!user)throw new Error('A required local database account was not created.');
      const actual=user.roles.map(role=>role.role+'@'+role.db).sort();
      const expected=expectedRoles.map(role=>role.role+'@'+role.db).sort();
      if(JSON.stringify(actual)!==JSON.stringify(expected))throw new Error('A local database account has unexpected privileges. No privileges were changed.');
      const client=new MongoClient(mongoCredentialUri(username,password,database),{serverSelectionTimeoutMS:4000});
      try{await client.connect();const reply=await client.db(database).command({connectionStatus:1});if(!reply.authInfo.authenticatedUsers.some(item=>item.user===username&&item.db===database))throw new Error('Credential authentication did not verify.');}
      catch{throw new Error('A protected DigiShop database account could not authenticate. Existing credentials were not changed.');}
      finally{await client.close().catch(()=>undefined);}
    };
    await ensureUser('inventory-store','digishopApp',credentials.application,[{role:'readWrite',db:'inventory-store'}]);
    await ensureUser('admin','digishopBackup',credentials.backup,[{role:'read',db:'inventory-store'}]);
    await ensureUser('admin','digishopRestore',credentials.restore,[{role:'readWrite',db:'inventory-store'}]);
  }finally{
    credentials.admin='';credentials.application='';credentials.backup='';credentials.restore='';
    if(anonymous)await anonymous.close().catch(()=>undefined);
    if(admin)await admin.close().catch(()=>undefined);
  }
}

async function waitForHealth(port,timeoutMs=45000){
  const endpoint=`http://127.0.0.1:${port}/health/ready`;
  const end=Date.now()+timeoutMs;
  while(Date.now()<end){
    if(backendChild?.exitCode!==null&&backendChild?.exitCode!==undefined)throw new Error('The DigiShop backend stopped during startup. See '+runtimePaths().errorLog+'.');
    try{
      const response=await fetch(endpoint,{headers:{'x-digishop-instance':instanceId},signal:AbortSignal.timeout(1200)});
      if(response.ok){
        const health=await response.json();
        if(health.status==='ready'&&health.replicaSet==='digishop-rs'&&health.database==='inventory-store'&&health.instanceId===instanceId)return;
      }
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  throw new Error('DigiShop could not authenticate to a writable PRIMARY in local replica set digishop-rs. Confirm the 127.0.0.1:'+mongoPort+' database and app credential. See '+runtimePaths().errorLog+'.');
}

function handleBackendOutput(stream,filename){
  stream.on('data',chunk=>{
    if(filename===runtimePaths().errorLog&&process.env.DIGISHOP_ELECTRON_VERBOSE==='1')process.stderr.write(chunk);
    try{fs.appendFileSync(filename,chunk); }catch{}
  });
}

async function stopBackend(){
  const child=backendChild;
  if(!child||child.exitCode!==null||child.killed)return;
  await new Promise(resolve=>{
    let finished=false;
    const done=()=>{if(finished)return;finished=true;clearTimeout(timer);resolve();};
    child.once('exit',done);
    const timer=setTimeout(()=>{
      try{child.kill();}catch{}
      done();
    },7000);
    timer.unref();
    try{child.send({type:'shutdown'});}catch{try{child.kill();}catch{}done();}
  });
}

async function stopOwnedMongo(){
  if(!isPackaged||!mongoOwnedByDigiShop||(!mongoProcess&&!adoptedMongoPid)||(mongoProcess&&mongoProcess.exitCode!==null))return;
  let client,password='';
  try{
    const files=packagedCredentialPaths();
    password=readPackagedCredential(files.admin,'digishopAdmin');
    const {MongoClient}=require(path.join(backendRoot,'node_modules','mongodb'));
    client=new MongoClient(mongoCredentialUri('digishopAdmin',password,'admin'),{serverSelectionTimeoutMS:2500});
    await client.connect();
    try{await client.db('admin').command({shutdown:1,force:false});}catch{}
  }catch(error){logStartup('Authenticated MongoDB shutdown command was unavailable; stopping only the MongoDB process owned by this DigiShop instance.');}
  finally{password='';if(client)await client.close().catch(()=>undefined);}
  const child=mongoProcess;
  if(!child){
    const end=Date.now()+15000;
    while(Date.now()<end){if(!await loopbackPortOpen(mongoPort)){adoptedMongoPid=undefined;mongoOwnedByDigiShop=false;return;}await new Promise(resolve=>setTimeout(resolve,200));}
    throw new Error('The previously DigiShop-owned MongoDB process did not stop after authenticated shutdown.');
  }
  const waitForExit=()=>new Promise(resolve=>{
    if(child.exitCode!==null)return resolve(true);
    let done=false;const finish=()=>{if(done)return;done=true;clearTimeout(timer);resolve(true);};
    child.once('exit',finish);
    const timer=setTimeout(()=>{if(done)return;done=true;child.removeListener('exit',finish);resolve(false);},10000);timer.unref();
  });
  let stopped=await waitForExit();
  if(!stopped){try{child.kill();}catch{}stopped=await new Promise(resolve=>{
    if(child.exitCode!==null)return resolve(true);
    let done=false;const finish=()=>{if(done)return;done=true;clearTimeout(timer);resolve(true);};child.once('exit',finish);
    const timer=setTimeout(()=>{if(done)return;done=true;child.removeListener('exit',finish);resolve(false);},5000);timer.unref();
  });}
  if(!stopped)throw new Error('The owned local MongoDB process did not stop after authenticated shutdown.');
  mongoStartedByThisLaunch=false;mongoOwnedByDigiShop=false;adoptedMongoPid=undefined;mongoProcess=undefined;
}

async function stopStaleOwnedBackend(){
  let state;
  try{state=JSON.parse(await fsp.readFile(runtimeStateFile,'utf8'));}catch{return;}
  if(!state?.backend?.port||!state?.backend?.instanceId)return;
  const url=`http://127.0.0.1:${Number(state.backend.port)}/health/ready`;
  try{
    const response=await fetch(url,{headers:{'x-digishop-instance':state.backend.instanceId},signal:AbortSignal.timeout(800)});
    const health=await response.json();
    if(health.status!=='ready'||health.instanceId!==state.backend.instanceId)return;
    await fetch(`http://127.0.0.1:${Number(state.backend.port)}/health/shutdown`,{
      method:'POST',headers:{'x-digishop-instance':state.backend.instanceId},signal:AbortSignal.timeout(800),
    }).catch(()=>undefined);
    const end=Date.now()+4000;
    while(Date.now()<end){if(!await loopbackPortOpen(Number(state.backend.port)))break;await new Promise(resolve=>setTimeout(resolve,100));}
  }catch{}
}

async function readOrCreateSigningSecrets(){
  logStartup('Preparing Windows protected local authentication keys.');
  await fsp.mkdir(path.dirname(secretFile),{recursive:true});
  let keys;
  if(!(await safeStorage.isAsyncEncryptionAvailable()))throw new Error('Windows protected storage is unavailable; DigiShop cannot safely save its local authentication keys.');
  const rotatedFile=path.join(path.dirname(secretFile),'desktop-secrets-v2.bin');
  const activeFile=fs.existsSync(rotatedFile)?rotatedFile:secretFile;
  let rotateExisting=false;
  try{
    const encrypted=await fsp.readFile(activeFile);
    const decrypted=await safeStorage.decryptStringAsync(encrypted);
    keys=JSON.parse(decrypted.result);
    if(typeof keys?.access!=='string'||!keys.access||typeof keys?.refresh!=='string'||!keys.refresh)throw new Error('Invalid protected key payload.');
  }catch(error){
    if(error.code==='ENOENT'&&activeFile===secretFile)keys=undefined;
    else if(activeFile===secretFile&&!fs.existsSync(rotatedFile)){
      logStartup('Existing protected signing key is unreadable; preserving it and preparing a separate DPAPI-protected key generation.');
      rotateExisting=true;
      keys=undefined;
    }else throw new Error('DigiShop’s Windows-protected local signing key could not be decrypted. No existing key file was replaced.');
  }
  if(keys)return keys;
  keys={access:randomBytes(48).toString('hex'),refresh:randomBytes(48).toString('hex')};
  const encrypted=await safeStorage.encryptStringAsync(JSON.stringify(keys));
  const destination=rotateExisting?rotatedFile:secretFile;
  const temp=destination+'.'+instanceId+'.tmp';
  await fsp.writeFile(temp,encrypted,{mode:0o600,flag:'wx'});
  await fsp.rename(temp,destination);
  logStartup('Windows protected local authentication keys are available.');
  return keys;
}

async function startBackend(){
  logStartup('Preparing local production frontend and backend.');
  if(!fs.existsSync(backendEntry))throw new Error('Compiled DigiShop backend is missing. Run npm run desktop:build.');
  if(!fs.existsSync(path.join(frontendDist,'index.html')))throw new Error('Built DigiShop frontend is missing. Run npm run desktop:build.');
  if(isPackaged){logStartup('Checking protected first-run MongoDB setup.');await preparePackagedMongo();}
  const credential=readProtectedDbCredential();
  let mongoUri;
  try{mongoUri=buildLocalMongoUri(credential.username,credential.password,mongoPort);}finally{credential.password=null;}
  const signing=await readOrCreateSigningSecrets();
  logStartup('Local backend configuration prepared without external service credentials.');
  await fsp.mkdir(runtimeDirectory,{recursive:true});
  const paths=runtimePaths();
  logStream=fs.createWriteStream(paths.log,{flags:'a'});
  const errorStream=fs.createWriteStream(paths.errorLog,{flags:'a'});
  await stopStaleOwnedBackend();
  logStartup('Checking the dedicated loopback MongoDB instance.');
  await ensureMongoAvailable();
  if(isPackaged){logStartup('Verifying local replica-set users and least-privilege roles.');await bootstrapPackagedMongoUsers();logStartup('Local database authentication and replica-set PRIMARY verified.');}
  logStartup('Dedicated MongoDB listener is available; starting the owned backend process.');
  const env={...process.env,
    NODE_ENV:'production',
    DOTENV_CONFIG_PATH:path.join(runtimeDirectory,'dotenv-disabled'),
    DIGISHOP_MODE:'standalone',
    DIGISHOP_INSTANCE_ID:instanceId,
    DIGISHOP_APP_DATA_ROOT:productData,
    DIGISHOP_DATA_DIR:appData,
    DIGISHOP_FRONTEND_DIST:frontendDist,
    MONGO_DB_URI:mongoUri,
    MONGO_DB_NAME:'inventory-store',
    MONGO_REPLICA_SET:'digishop-rs',
    HOST:'127.0.0.1',
    PORT:'0',
    ACCESS_TOKEN_SECRET:signing.access,
    REFRESH_TOKEN_SECRET:signing.refresh,
    ACCESS_TOKEN_EXPIRY:'15m',
    REFRESH_TOKEN_EXPIRY:'7d',
    DIGISHOP_RESOURCES_DIR:isPackaged?resourcesRoot:'',
    DIGISHOP_MONGODUMP_PATH:isPackaged?path.join(resourcesRoot,'mongodb','tools','bin','mongodump.exe'):(process.env.DIGISHOP_MONGODUMP_PATH||''),
    DIGISHOP_MONGORESTORE_PATH:isPackaged?path.join(resourcesRoot,'mongodb','tools','bin','mongorestore.exe'):(process.env.DIGISHOP_MONGORESTORE_PATH||''),
    BUSINESS_ACCOUNTING_ENABLED:'true',
    BUSINESS_ACCOUNTING_PRODUCTION_ALLOWED:'true',
  };
  for(const key of ['OPENAI_API_KEY','CLOUDINARY_CLOUD_NAME','CLOUDINARY_API_KEY','CLOUDINARY_API_SECRET','ADMIN_USERNAME','ADMIN_EMAIL','ADMIN_PASSWORD'])delete env[key];
  backendChild=fork(backendEntry,[],{
    cwd:backendRoot,
    execPath:process.execPath,
    env:{...env,ELECTRON_RUN_AS_NODE:'1'},
    stdio:['ignore','pipe','pipe','ipc'],
    windowsHide:true,
  });
  backendChild.once('spawn',()=>logStartup('Backend child process spawned (pid '+backendChild.pid+').'));
  mongoUri=null;
  env.MONGO_DB_URI='';env.ACCESS_TOKEN_SECRET='';env.REFRESH_TOKEN_SECRET='';
  signing.access='';signing.refresh='';
  handleBackendOutput(backendChild.stdout,paths.log);
  handleBackendOutput(backendChild.stderr,paths.errorLog);
  const started=await new Promise((resolve,reject)=>{
    let settled=false;
    const timer=setTimeout(()=>finish(new Error('Timed out waiting for the DigiShop backend to bind its loopback port. See '+paths.errorLog+'.')),60000);
    const onMessage=message=>{
      if(message?.type==='ready'&&message.host==='127.0.0.1'&&Number.isInteger(message.port))finish(null,message.port);
      else if(message?.type==='startup-error')finish(new Error(message.message||'DigiShop backend startup failed.'));
    };
    const onError=()=>finish(new Error('DigiShop backend process could not start.'));
    const onExit=()=>finish(new Error('DigiShop backend exited before readiness. See '+paths.errorLog+'.'));
    function finish(error,value){if(settled)return;settled=true;clearTimeout(timer);backendChild?.removeListener('message',onMessage);backendChild?.removeListener('error',onError);backendChild?.removeListener('exit',onExit);error?reject(error):resolve(value);}
    backendChild.on('message',onMessage);
    backendChild.once('error',onError);
    backendChild.once('exit',onExit);
  });
  backendPort=started;
  logStartup('Backend process bound to loopback; checking authenticated replica set readiness.');
  backendChild.on('message',message=>{if(message?.type==='shutdown')quitGracefully();});
  writeRuntimeState();
  await waitForHealth(backendPort);
  logStartup('Authenticated replica set PRIMARY readiness verified.');
  writeRuntimeState();
}

function makeWindow(origin){
  mainWindow=new BrowserWindow({
    width:1440,height:950,minWidth:900,minHeight:650,show:true,backgroundColor:'#f5f7fa',title:'DigiShop',
    webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,webSecurity:true,devTools:!isPackaged},
  });
  const allow=target=>{
    try{return new URL(target).origin===origin;}catch{return false;}
  };
  mainWindow.webContents.on('will-navigate',(event,url)=>{if(!allow(url))event.preventDefault();});
  mainWindow.webContents.on('will-redirect',(event,url)=>{if(!allow(url))event.preventDefault();});
  mainWindow.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  mainWindow.webContents.on('did-fail-load',(_event,code,description,_url,isMainFrame)=>{
    logRendererDiagnostic(`did-fail-load mainFrame=${isMainFrame} code=${code} description=${safeRendererError(description)}`);
    if(isMainFrame&&code!==-3)dialog.showErrorBox('DigiShop could not load',`${description}\n\nRestart DigiShop. The local backend remains managed by this application.`);
  });
  mainWindow.webContents.on('console-message',details=>{
    if(details?.level==='error'||details?.level===3)logRendererDiagnostic(`renderer-console level=${details.level} source=${safeRendererError(details.sourceId)} line=${details.lineNumber} message=${safeRendererError(details.message)}`);
  });
  mainWindow.webContents.on('render-process-gone',(_event,details)=>{
    logRendererDiagnostic(`renderer-process-gone reason=${safeRendererError(details?.reason)} exitCode=${details?.exitCode}`);
  });
  mainWindow.webContents.on('did-finish-load',async()=>{
    try{
      const state=await mainWindow.webContents.executeJavaScript(`({title:document.title,path:location.pathname,rootChildren:document.getElementById('root')?.childElementCount??-1,rootTextLength:document.getElementById('root')?.innerText?.length??-1,scriptCount:[...document.scripts].length})`);
      logRendererDiagnostic(`renderer-loaded title=${safeRendererError(state.title)} path=${safeRendererError(state.path)} rootChildren=${state.rootChildren} rootTextLength=${state.rootTextLength} scripts=${state.scriptCount}`);
    }catch(error){logRendererDiagnostic(`renderer-inspection-failed ${safeRendererError(error?.message)}`);}
    const diagnosticWindow=mainWindow;
    setTimeout(async()=>{
      if(!diagnosticWindow||diagnosticWindow.isDestroyed())return;
      try{
        const state=await diagnosticWindow.webContents.executeJavaScript(`({path:location.pathname,rootChildren:document.getElementById('root')?.childElementCount??-1,rootTextLength:document.getElementById('root')?.innerText?.length??-1,headings:document.querySelectorAll('#root h1').length,forms:document.querySelectorAll('#root form').length,bodyWidth:document.body.scrollWidth,bodyHeight:document.body.scrollHeight,bodyBackground:getComputedStyle(document.body).backgroundColor})`);
        logRendererDiagnostic(`renderer-settled path=${safeRendererError(state.path)} rootChildren=${state.rootChildren} rootTextLength=${state.rootTextLength} body=${state.bodyWidth}x${state.bodyHeight}`);
        logRendererDiagnostic(`renderer-view headings=${state.headings} forms=${state.forms} bodyBackground=${safeRendererError(state.bodyBackground)}`);
      }catch(error){logRendererDiagnostic(`renderer-settled-inspection-failed ${safeRendererError(error?.message)}`);}
    },1800).unref?.();
  });
  session.defaultSession.webRequest.onErrorOccurred({urls:[origin+'/*']},details=>{
    logRendererDiagnostic(`resource-load-failed type=${details.resourceType} method=${details.method} path=${safeRendererError(new URL(details.url).pathname)} error=${safeRendererError(details.error)}`);
  });
  session.defaultSession.webRequest.onCompleted({urls:[origin+'/*']},details=>{
    if(details.resourceType==='xhr'||details.resourceType==='fetch'||details.statusCode>=400){
      logRendererDiagnostic(`resource-completed type=${details.resourceType} method=${details.method} status=${details.statusCode} path=${safeRendererError(new URL(details.url).pathname)}`);
    }
  });
  mainWindow.webContents.once('did-finish-load',()=>logRendererDiagnostic('renderer-finish-load windowVisible='+mainWindow.isVisible()+' origin='+origin));
  mainWindow.on('closed',()=>{mainWindow=null;});
  session.defaultSession.setPermissionRequestHandler((_webContents,_permission,callback)=>callback(false));
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(details,callback)=>{
    let target;
    try{target=new URL(details.url);}catch{return callback({cancel:true});}
    callback({cancel:target.origin!==origin});
  });
  void mainWindow.loadURL(origin).catch(()=>{
    dialog.showErrorBox('DigiShop could not load','The local application page did not load. The desktop backend will be shut down safely.');
    quitGracefully();
  });
}

async function launch(){
  if(!ownsSingleInstance)return;
  logStartup('DigiShop Electron startup began.');
  await app.whenReady();
  await startBackend();
  const origin=`http://127.0.0.1:${backendPort}`;
  makeWindow(origin);
  logStartup('Native DigiShop window created.');
  app.on('second-instance',()=>{
    if(!mainWindow)return;
    if(mainWindow.isMinimized())mainWindow.restore();
    mainWindow.show();mainWindow.focus();
  });
  app.on('window-all-closed',()=>app.quit());
}

function quitGracefully(){
  if(quitComplete)return;
  if(shutdownTask)return;
  quitRequested=true;
  shutdownTask=(async()=>{
    await stopBackend();
    await stopOwnedMongo();
    clearRuntimeState();
    if(logStream){await new Promise(resolve=>logStream.end(resolve));logStream=null;}
    quitComplete=true;
    app.quit();
  })().catch(async error=>{
    dialog.showErrorBox('DigiShop shutdown issue','DigiShop could not confirm a clean shutdown of its owned application processes. Review '+runtimePaths().errorLog+'.');
    try{if(backendChild&&!backendChild.killed)backendChild.kill();}catch{}
    await stopOwnedMongo().catch(()=>undefined);
    clearRuntimeState();quitComplete=true;app.quit();
  });
}

if(ownsSingleInstance){
  app.on('before-quit',event=>{if(!quitComplete){event.preventDefault();quitGracefully();}});
  app.on('second-instance',()=>{if(mainWindow){if(mainWindow.isMinimized())mainWindow.restore();mainWindow.show();mainWindow.focus();}});
  app.whenReady().then(()=>launch()).catch(error=>{
    const message=error instanceof Error?error.message:'Unknown startup failure.';
    logStartup('Startup failed: '+message);
    dialog.showErrorBox('DigiShop could not start',`${message}\n\nExisting MongoDB services and other processes were not stopped. Runtime logs: ${runtimeDirectory}`);
    quitGracefully();
  });
}

process.on('uncaughtException',()=>{
  logStartup('An unexpected Electron main-process exception occurred.');
  try{dialog.showErrorBox('DigiShop error','DigiShop encountered an unexpected error. Its backend will be shut down safely.');}catch{}
  quitGracefully();
});
