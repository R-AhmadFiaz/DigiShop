import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync,readdirSync,writeFileSync} from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {MongoClient} from 'mongodb';
import {mongodBinary} from './mongod-binary.mjs';

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function freePort(){const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
function start(binary,args){const child=spawn(binary,args,{windowsHide:true,stdio:'ignore'});return child;}
function findMongosh(){const root=path.join(process.env.ProgramFiles||'C:/Program Files','MongoDB','DigiShopTools','Shell');try{const pending=[root];while(pending.length){const current=pending.pop();for(const entry of readdirSync(current,{withFileTypes:true})){const full=path.join(current,entry.name);if(entry.isDirectory())pending.push(full);else if(entry.isFile()&&entry.name.toLowerCase()==='mongosh.exe')return full;}}}catch{}return undefined;}
const mongoshBinary=findMongosh();
function runActualSetupScript({scriptPath,mongoshPath,credentialDirectory,port,harnessPath,mode}){
 const answers=mode==='new'?['op008SyntheticAdmin','synthetic-admin-password','synthetic/Bk:@?%#&[]+!password','synthetic/Bk:@?%#&[]+!password','synthetic/Rs:@?%#&[]+!password','synthetic/Rs:@?%#&[]+!password']:mode==='existing'?['op008SyntheticAdmin','synthetic-admin-password','synthetic/Bk:@?%#&[]+!password','synthetic/Rs:@?%#&[]+!password']:mode==='mismatch'?['op008SyntheticAdmin','synthetic-admin-password','synthetic/Bk:@?%#&[]+!password','different-confirmation']:mode==='partial'?['op008SyntheticAdmin','synthetic-admin-password']:[];
 const harness=`$ErrorActionPreference='Stop';$script:answers=ConvertFrom-Json $env:DS_TEST_ANSWERS;$script:answerIndex=0;function Read-Host{param([string]$Prompt,[switch]$AsSecureString);if($script:answerIndex -ge $script:answers.Count){throw 'Unexpected prompt in scripted test.'};$answer=[string]$script:answers[$script:answerIndex++];if($AsSecureString){return ConvertTo-SecureString $answer -AsPlainText -Force};return $answer};try{. $env:DS_TEST_SETUP -MongoShellPath $env:DS_TEST_MONGOSH -CredentialDirectory $env:DS_TEST_CREDENTIALS -DatabaseName 'inventory-store' -ReplicaSet 'digishop-rs' -Port ([int]$env:DS_TEST_PORT);[Console]::Out.WriteLine('HARNESS_SETUP_SUCCESS')}catch{[Console]::Out.WriteLine('HARNESS_SETUP_REFUSED');exit 23}`;
 writeFileSync(harnessPath,harness,'utf8');
 const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 return spawnSync(powershell,['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',harnessPath],{windowsHide:true,encoding:'utf8',env:{...process.env,DS_TEST_SETUP:scriptPath,DS_TEST_MONGOSH:mongoshPath,DS_TEST_CREDENTIALS:credentialDirectory,DS_TEST_PORT:String(port),DS_TEST_ANSWERS:JSON.stringify(answers)}});
}

test('PowerShell setup, encrypted backup and restore work with least privilege on disposable replica data', {timeout:240000,skip:!mongodBinary||!mongoshBinary||process.platform!=='win32'}, async t=>{
 const testParent=await fs.mkdtemp(path.join(os.tmpdir(),'DigiShop Op008 Tests ')),root=await fs.mkdtemp(path.join(testParent,'synthetic-'));
 const port=await freePort(),dbPath=path.join(root,'mongo-data'),logPath=path.join(root,'mongod.log'),keyPath=path.join(root,'replica.key');
 await fs.mkdir(dbPath);await fs.writeFile(keyPath,randomBytes(512).toString('base64'),{flag:'wx'});
 const sid=spawnSync('whoami.exe',['/user','/fo','csv','/nh'],{encoding:'utf8',windowsHide:true}).stdout.match(/S-1-[0-9-]+/)?.[0];assert.ok(sid,'Current user SID required for isolated keyfile ACL.');
 const acl=spawnSync('icacls.exe',[keyPath,'/inheritance:r','/grant:r',`*${sid}:F`],{encoding:'utf8',windowsHide:true});assert.equal(acl.status,0,'Could not restrict isolated replica-set keyfile.');
 const mongo=start(mongodBinary,['--dbpath',dbPath,'--bind_ip','127.0.0.1','--port',String(port),'--replSet','digishop-rs','--auth','--keyFile',keyPath,'--logpath',logPath]);
 let rootClient,backupClient; t.after(async()=>{await rootClient?.close().catch(()=>{});await backupClient?.close().catch(()=>{});if(mongo.exitCode===null){mongo.kill();await Promise.race([new Promise(resolve=>mongo.once('exit',resolve)),sleep(5000)]);}await fs.rm(testParent,{recursive:true,force:true});});
 const direct=`mongodb://127.0.0.1:${port}/admin?directConnection=true`;
 for(let i=0;i<100;i++){try{rootClient=new MongoClient(direct,{serverSelectionTimeoutMS:250});await rootClient.connect();break;}catch{await rootClient?.close().catch(()=>{});rootClient=undefined;await sleep(100);}}
 assert.ok(rootClient,'Disposable mongod did not become reachable; active services were not targeted.');
 await rootClient.db('admin').command({replSetInitiate:{_id:'digishop-rs',members:[{_id:0,host:`127.0.0.1:${port}`}]}}).catch(()=>{});
 for(let i=0;i<100;i++){try{const hello=await rootClient.db('admin').command({hello:1});if(hello.isWritablePrimary)break;}catch{}await sleep(100);}
 await rootClient.db('admin').command({createUser:'op008SyntheticAdmin',pwd:'synthetic-admin-password',roles:[{role:'root',db:'admin'}]});await rootClient.close();rootClient=undefined;
 rootClient=new MongoClient(`mongodb://op008SyntheticAdmin:synthetic-admin-password@127.0.0.1:${port}/admin?directConnection=true&authSource=admin`,{serverSelectionTimeoutMS:3000});await rootClient.connect();
 const restoreDb=`digishop_restore_${randomBytes(6).toString('hex')}`;
 const localAppData=path.join(root,'localappdata'),credentialDirectory=path.join(localAppData,'DigiShop','config'),setupScript=path.resolve('../scripts/Setup-DigiShopBackupUsers.ps1'),harnessPath=path.join(root,'setup-harness.ps1');
 process.env.LOCALAPPDATA=localAppData;
 await rootClient.db('admin').command({createUser:'digishopBackup',pwd:'synthetic-temporary-partial-user',roles:[{role:'read',db:'inventory-store'}]});
 const partial=runActualSetupScript({scriptPath:setupScript,mongoshPath:mongoshBinary,credentialDirectory,port,harnessPath,mode:'partial'});assert.equal(partial.status,23,'Partial accounts must cause a safe refusal.');assert.ok(await rootClient.db('admin').command({usersInfo:'digishopBackup'}));assert.deepEqual((await rootClient.db('admin').command({usersInfo:'digishopRestore'})).users,[],'Partial-account refusal must not create the missing account.');await rootClient.db('admin').command({dropUser:'digishopBackup'});
 const mismatch=runActualSetupScript({scriptPath:setupScript,mongoshPath:mongoshBinary,credentialDirectory,port,harnessPath,mode:'mismatch'});assert.equal(mismatch.status,23,'Mismatched new-password confirmation must be rejected.');assert.deepEqual((await rootClient.db('admin').command({usersInfo:'digishopBackup'})).users,[],'Password confirmation failure must create no account.');
 const setupResult=runActualSetupScript({scriptPath:setupScript,mongoshPath:mongoshBinary,credentialDirectory,port,harnessPath,mode:'new'});assert.equal(setupResult.status,0,`Actual setup script should create and verify both accounts. ${setupResult.stdout||''}`);assert.match(setupResult.stdout,/HARNESS_SETUP_SUCCESS/);
 const backupUser=await rootClient.db('admin').command({usersInfo:'digishopBackup'}),restoreUser=await rootClient.db('admin').command({usersInfo:'digishopRestore'});
 assert.deepEqual(backupUser.users[0].roles,[{role:'read',db:'inventory-store'}]);assert.deepEqual(restoreUser.users[0].roles,[{role:'readWrite',db:'inventory-store'}]);
 const credentialFiles=['backup-credential.xml','restore-credential.xml'].map(name=>path.join(credentialDirectory,name));assert.ok(credentialFiles.every(file=>existsSync(file)),'Actual setup script must save both DPAPI credentials.');
 const firstHashes=credentialFiles.map(file=>spawnSync('certutil.exe',['-hashfile',file,'SHA256'],{encoding:'utf8',windowsHide:true}).stdout);
 const refusedRerun=runActualSetupScript({scriptPath:setupScript,mongoshPath:mongoshBinary,credentialDirectory,port,harnessPath,mode:'none'});assert.equal(refusedRerun.status,23,'Rerun with saved files must fail closed before prompting or overwriting.');assert.deepEqual(credentialFiles.map(file=>spawnSync('certutil.exe',['-hashfile',file,'SHA256'],{encoding:'utf8',windowsHide:true}).stdout),firstHashes,'Rerun must not overwrite saved DPAPI files.');
 const recoveryCredentialDirectory=path.join(root,'recovered-credentials');const recovery=runActualSetupScript({scriptPath:setupScript,mongoshPath:mongoshBinary,credentialDirectory:recoveryCredentialDirectory,port,harnessPath,mode:'existing'});assert.equal(recovery.status,0,`Existing account recovery should verify, not reset, accounts. ${recovery.stdout||''}`);assert.match(recovery.stdout,/HARNESS_SETUP_SUCCESS/);
 assert.deepEqual((await rootClient.db('admin').command({usersInfo:'digishopBackup'})).users[0].roles,[{role:'read',db:'inventory-store'}]);assert.deepEqual((await rootClient.db('admin').command({usersInfo:'digishopRestore'})).users[0].roles,[{role:'readWrite',db:'inventory-store'}]);
 await rootClient.db('admin').command({grantRolesToUser:'digishopRestore',roles:[{role:'readWrite',db:restoreDb}]});
 const source=rootClient.db('inventory-store');
 const expected={products:{_id:'synthetic-product',name:'Acceptance wire',quantity:96.5,averageCost:50},sales:{_id:'synthetic-sale',total:280,costOfGoodsSold:175},customers:{_id:'synthetic-customer',balance:120},suppliers:{_id:'synthetic-supplier',balance:75},financialrecords:{_id:'synthetic-ledger',cash:8600,inventoryValue:4825}};
 for(const [collection,doc] of Object.entries(expected))await source.collection(collection).insertOne(doc);
 backupClient=new MongoClient(`mongodb://digishopBackup:${encodeURIComponent('synthetic/Bk:@?%#&[]+!password')}@127.0.0.1:${port}/inventory-store?replicaSet=digishop-rs&authSource=admin`);await backupClient.connect();assert.equal((await backupClient.db('inventory-store').collection('products').findOne({_id:'synthetic-product'})).name,'Acceptance wire');await assert.rejects(backupClient.db('inventory-store').collection('products').insertOne({_id:'backup-user-write-must-fail'}));await backupClient.close();backupClient=undefined;

 const images=path.join(root,'data','images'),imageBytes=Buffer.from('synthetic-image-payload-not-a-real-customer-image');
 await fs.mkdir(images,{recursive:true});await fs.writeFile(path.join(images,'synthetic-image.webp'),imageBytes);
 Object.assign(process.env,{LOCALAPPDATA:localAppData,DIGISHOP_DATA_DIR:path.join(root,'data'),DIGISHOP_MONGO_PORT:String(port),DIGISHOP_BACKUP_SETTINGS_FILE:path.join(localAppData,'DigiShop','config','backup-settings.json')});
 const {saveRecoveryPassphrase,saveBackupSettings,createBackup,restoreBackupToDisposableDatabase,beginBusinessMutation,endBusinessMutation,isBackupRunning}=await import('../dist/utils/backupService.js');
 const passphrase='synthetic-portable-recovery-passphrase';
 await saveRecoveryPassphrase(passphrase);
 const destination=path.join(root,'encrypted-backups');await saveBackupSettings({destination,dailyEnabled:false,dailyTime:'02:00',retentionCount:2});
 assert.equal(beginBusinessMutation(),true);const backupPromise=createBackup();await sleep(50);assert.equal(isBackupRunning(),true);assert.equal(beginBusinessMutation(),false,'business writes must pause while the backup snapshot is active');endBusinessMutation();const created=await backupPromise;assert.equal(created.verified,true);
 const backupFile=path.join(destination,created.name),restoredImages=path.join(root,'restored-images');
 const restored=await restoreBackupToDisposableDatabase(backupFile,passphrase,port,restoreDb,restoredImages);assert.equal(restored.database,restoreDb);assert.equal(restored.configuration.databaseName,'inventory-store');assert.equal(restored.configuration.backupSchedule.retentionCount,2);
 const target=rootClient.db(restoreDb);
 for(const [collection,document] of Object.entries(expected)){const actual=await target.collection(collection).findOne({_id:document._id});assert.deepEqual(actual,document,`Restored ${collection} record mismatch`);}
 assert.deepEqual(await fs.readFile(path.join(restoredImages,'synthetic-image.webp')),imageBytes,'Restored image mismatch');
 const archiveScript=path.resolve('../scripts/Expand-DigiShopBackupArchive.ps1'),maliciousZip=path.join(root,'traversal.zip'),extractTarget=path.join(root,'traversal-output');
 const zipCode=`Add-Type -AssemblyName System.IO.Compression;Add-Type -AssemblyName System.IO.Compression.FileSystem;$z=[IO.Compression.ZipFile]::Open($env:DS_TEST_ZIP,[IO.Compression.ZipArchiveMode]::Create);try{$e=$z.CreateEntry('../escape.txt');$s=$e.Open();try{$b=[Text.Encoding]::UTF8.GetBytes('synthetic');$s.Write($b,0,$b.Length)}finally{$s.Dispose()}}finally{$z.Dispose()}`;
 const zipProc=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(zipCode,'utf16le').toString('base64')],{windowsHide:true,encoding:'utf8',env:{...process.env,DS_TEST_ZIP:maliciousZip}});assert.equal(zipProc.status,0,'Could not construct isolated traversal test archive.');
 const extractProc=spawnSync(path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',archiveScript,'-ArchivePath',maliciousZip,'-DestinationPath',extractTarget],{windowsHide:true,encoding:'utf8'});assert.notEqual(extractProc.status,0,'Archive traversal must be rejected.');assert.equal(await fs.access(path.join(root,'escape.txt')).then(()=>true,()=>false),false,'Traversal entry escaped its extraction directory.');
 process.env.DIGISHOP_MODE='standalone';process.env.ACCESS_TOKEN_SECRET='synthetic-backup-access-secret';process.env.REFRESH_TOKEN_SECRET='synthetic-backup-refresh-secret';process.env.ACCESS_TOKEN_EXPIRY='15m';process.env.REFRESH_TOKEN_EXPIRY='7d';
 const mongoose=(await import('mongoose')).default;await mongoose.connect(`mongodb://op008SyntheticAdmin:synthetic-admin-password@127.0.0.1:${port}/inventory-store?replicaSet=digishop-rs&authSource=admin`);
 const {Shop}=await import('../dist/models/shop.model.js'),{User}=await import('../dist/models/user.model.js');
 const shop=await Shop.create({name:'Synthetic Backup Shop',address:'Local test only',contactNo:'synthetic-backup-contact',invoiceCounter:0,ownerId:new (await import('mongoose')).Types.ObjectId()});
 const owner=await User.create({username:'op008-backup-owner',email:'op008-backup-owner@example.invalid',password:'synthetic-password',role:'OWNER',shopId:shop._id});
 const cashier=await User.create({username:'op008-backup-cashier',email:'op008-backup-cashier@example.invalid',password:'synthetic-password',role:'CASHIER',shopId:shop._id});
 const jwt=(await import('jsonwebtoken')).default,ownerToken=jwt.sign({_id:owner._id},process.env.ACCESS_TOKEN_SECRET),cashierToken=jwt.sign({_id:cashier._id},process.env.ACCESS_TOKEN_SECRET);
 const {app}=await import('../dist/app.js');const api=await new Promise(resolve=>{const server=app.listen(0,'127.0.0.1',()=>resolve({server,port:server.address().port}));});
 try{const ownerResponse=await fetch(`http://127.0.0.1:${api.port}/api/v2/backups`,{headers:{Authorization:`Bearer ${ownerToken}`}});assert.equal(ownerResponse.status,200,'Shop owner should access local backup controls');const ownerBody=await ownerResponse.json();assert.equal(ownerBody.data.settings.retentionCount,2);const cashierResponse=await fetch(`http://127.0.0.1:${api.port}/api/v2/backups`,{headers:{Authorization:`Bearer ${cashierToken}`}});assert.equal(cashierResponse.status,403,'Cashier must not access owner backup controls');const anonymous=await fetch(`http://127.0.0.1:${api.port}/api/v2/backups`);assert.notEqual(anonymous.status,200,'Unauthenticated access must be rejected');}finally{await new Promise(resolve=>api.server.close(resolve));await mongoose.disconnect();}
 const {decryptBackupFile}=await import('../dist/utils/backupCrypto.js');const decrypted=path.join(root,'wrong-passphrase.zip');await assert.rejects(decryptBackupFile(backupFile,decrypted,'incorrect-synthetic-passphrase'));
 await rootClient.db(restoreDb).dropDatabase();
});
