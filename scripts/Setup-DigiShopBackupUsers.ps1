[CmdletBinding()]
param(
 [string]$MongoShellPath,
 [string]$CredentialDirectory=(Join-Path $env:LOCALAPPDATA 'DigiShop\config'),
 [string]$DatabaseName='inventory-store',
 [string]$ReplicaSet='digishop-rs',
 [int]$Port=27018
)
$ErrorActionPreference='Stop'
if(-not $MongoShellPath){
 $roots=@((Join-Path $env:ProgramFiles 'MongoDB\DigiShopTools\Shell'),(Join-Path $env:ProgramFiles 'MongoDB\Server'))
 $MongoShellPath=$roots|Where-Object {Test-Path -LiteralPath $_}|ForEach-Object {Get-ChildItem -LiteralPath $_ -Filter mongosh.exe -Recurse -File -ErrorAction SilentlyContinue}|Select-Object -First 1 -ExpandProperty FullName
}
if(-not $MongoShellPath -or -not(Test-Path -LiteralPath $MongoShellPath -PathType Leaf)){throw 'mongosh.exe was not found; pass -MongoShellPath to the official MongoDB Shell executable.'}
if(-not(Test-Path -LiteralPath $CredentialDirectory)){New-Item -ItemType Directory -Path $CredentialDirectory -Force|Out-Null}
$credentialPaths=@((Join-Path $CredentialDirectory 'backup-credential.xml'),(Join-Path $CredentialDirectory 'restore-credential.xml'))
if($credentialPaths|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf}){throw 'A protected backup credential file already exists. Nothing was changed; move it aside only after verifying the corresponding database account.'}
$adminUser=Read-Host 'Existing MongoDB administrator username (authentication only; not changed)'
$adminSecure=Read-Host 'Existing MongoDB administrator password (authentication only; not changed)' -AsSecureString
function ConvertTo-PlainText([securestring]$Value){$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value);try{return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)}}
function Test-SecureStringEqual([securestring]$First,[securestring]$Second){$a=ConvertTo-PlainText $First;$b=ConvertTo-PlainText $Second;try{return [string]::Equals($a,$b,[StringComparison]::Ordinal)}finally{$a=$null;$b=$null}}
$adminPlain=$null;$backupPlain=$null;$restorePlain=$null;$setupId=[guid]::NewGuid().ToString('N')
$stagedPaths=@((Join-Path $CredentialDirectory ('.backup-'+$setupId+'.tmp.xml')),(Join-Path $CredentialDirectory ('.restore-'+$setupId+'.tmp.xml')))
$publishedPaths=@();$createdByThisRun=$false
try{
 $adminPlain=ConvertTo-PlainText $adminSecure
 $env:DS_BACKUP_ADMIN_USER=$adminUser;$env:DS_BACKUP_ADMIN_PASS=$adminPlain
 $env:DS_BACKUP_USER='digishopBackup';$env:DS_RESTORE_USER='digishopRestore'
 $env:DS_BACKUP_PORT=[string]$Port;$env:DS_BACKUP_DB=$DatabaseName;$env:DS_BACKUP_RS=$ReplicaSet;$env:DS_BACKUP_SETUP_ID=$setupId
 $probeEval=@'
const uri='mongodb://127.0.0.1:'+process.env.DS_BACKUP_PORT+'/admin?directConnection=true';
const admin=connect(uri);
if(!admin.auth(process.env.DS_BACKUP_ADMIN_USER,process.env.DS_BACKUP_ADMIN_PASS))throw new Error('administrator authentication failed');
const hello=admin.runCommand({hello:1});
if(hello.setName!==process.env.DS_BACKUP_RS||hello.isWritablePrimary!==true)throw new Error('expected replica-set primary is unavailable');
const backup=admin.getUser(process.env.DS_BACKUP_USER),restore=admin.getUser(process.env.DS_RESTORE_USER);
print((backup&&restore)?'DIGISHOP_ACCOUNTS_BOTH':(backup||restore)?'DIGISHOP_ACCOUNTS_PARTIAL':'DIGISHOP_ACCOUNTS_NONE');
'@
 $probeOutput=& $MongoShellPath --nodb --quiet --eval $probeEval 2>$null
 if($LASTEXITCODE -ne 0){throw 'Could not authenticate the existing administrator or verify the expected writable replica-set primary. No database users were changed.'}
 $mode=($probeOutput|Where-Object {$_ -match '^DIGISHOP_ACCOUNTS_(NONE|BOTH|PARTIAL)$'}|Select-Object -Last 1)
 if($mode -eq 'DIGISHOP_ACCOUNTS_PARTIAL'){throw 'Only one dedicated backup account exists. Nothing was changed; have an administrator review the account state before retrying.'}

 if($mode -eq 'DIGISHOP_ACCOUNTS_NONE'){
  $backupSecure=Read-Host 'New digishopBackup password (will create this account)' -AsSecureString
  $backupConfirm=Read-Host 'Confirm new digishopBackup password' -AsSecureString
  if(-not(Test-SecureStringEqual $backupSecure $backupConfirm)){throw 'New backup passwords did not match. No database accounts were created.'}
  $restoreSecure=Read-Host 'New digishopRestore password (will create this account)' -AsSecureString
  $restoreConfirm=Read-Host 'Confirm new digishopRestore password' -AsSecureString
  if(-not(Test-SecureStringEqual $restoreSecure $restoreConfirm)){throw 'New restore passwords did not match. No database accounts were created.'}
  $backupPlain=ConvertTo-PlainText $backupSecure;$restorePlain=ConvertTo-PlainText $restoreSecure
  $env:DS_BACKUP_PASS=$backupPlain;$env:DS_RESTORE_PASS=$restorePlain
  $accountEval=@'
const uri='mongodb://127.0.0.1:'+process.env.DS_BACKUP_PORT+'/admin?directConnection=true';
const admin=connect(uri);
if(!admin.auth(process.env.DS_BACKUP_ADMIN_USER,process.env.DS_BACKUP_ADMIN_PASS))throw new Error('administrator authentication failed');
const hello=admin.runCommand({hello:1});if(hello.setName!==process.env.DS_BACKUP_RS||hello.isWritablePrimary!==true)throw new Error('expected writable primary changed');
if(admin.getUser(process.env.DS_BACKUP_USER)||admin.getUser(process.env.DS_RESTORE_USER))throw new Error('dedicated account state changed during setup');
const setupId=process.env.DS_BACKUP_SETUP_ID,created=[];
try{
 admin.createUser({user:process.env.DS_BACKUP_USER,pwd:process.env.DS_BACKUP_PASS,roles:[{role:'read',db:process.env.DS_BACKUP_DB}],customData:{digishopSetupId:setupId}});created.push(process.env.DS_BACKUP_USER);
 admin.createUser({user:process.env.DS_RESTORE_USER,pwd:process.env.DS_RESTORE_PASS,roles:[{role:'readWrite',db:process.env.DS_BACKUP_DB}],customData:{digishopSetupId:setupId}});created.push(process.env.DS_RESTORE_USER);
 function verifyRole(user,expected){const record=admin.getUser(user);if(!record)throw new Error('dedicated user missing');const roles=record.roles.map(item=>item.role+'@'+item.db).sort();if(JSON.stringify(roles)!==JSON.stringify([expected].sort()))throw new Error('dedicated role mismatch');}
 function verifyPassword(user,password){const check=connect(uri);if(!check.auth(user,password))throw new Error('new credential authentication failed');const status=check.runCommand({connectionStatus:1});if(!status.authInfo.authenticatedUsers.some(item=>item.user===user&&item.db==='admin'))throw new Error('new credential was not authenticated in admin');}
 verifyRole(process.env.DS_BACKUP_USER,'read@'+process.env.DS_BACKUP_DB);verifyRole(process.env.DS_RESTORE_USER,'readWrite@'+process.env.DS_BACKUP_DB);
 verifyPassword(process.env.DS_BACKUP_USER,process.env.DS_BACKUP_PASS);verifyPassword(process.env.DS_RESTORE_USER,process.env.DS_RESTORE_PASS);
 print('DIGISHOP_BACKUP_USERS_VERIFIED');
}catch(error){for(const user of created.reverse()){try{const record=admin.getUser(user);if(record&&record.customData&&record.customData.digishopSetupId===setupId)admin.dropUser(user);}catch{}}throw error;}
'@
  $createdByThisRun=$true
  $accountOutput=& $MongoShellPath --nodb --quiet --eval $accountEval 2>$null
  if($LASTEXITCODE -ne 0 -or ($accountOutput -join "`n") -notmatch 'DIGISHOP_BACKUP_USERS_VERIFIED'){throw 'New backup accounts could not be authenticated and permission-verified. Any accounts created by this attempt were rolled back.'}
 }elseif($mode -eq 'DIGISHOP_ACCOUNTS_BOTH'){
  $backupSecure=Read-Host 'Existing digishopBackup password (verify only; will not be changed)' -AsSecureString
  $restoreSecure=Read-Host 'Existing digishopRestore password (verify only; will not be changed)' -AsSecureString
  $backupPlain=ConvertTo-PlainText $backupSecure;$restorePlain=ConvertTo-PlainText $restoreSecure
  $env:DS_BACKUP_PASS=$backupPlain;$env:DS_RESTORE_PASS=$restorePlain
  $verifyEval=@'
const uri='mongodb://127.0.0.1:'+process.env.DS_BACKUP_PORT+'/admin?directConnection=true';
const admin=connect(uri);if(!admin.auth(process.env.DS_BACKUP_ADMIN_USER,process.env.DS_BACKUP_ADMIN_PASS))throw new Error('administrator authentication failed');
const hello=admin.runCommand({hello:1});if(hello.setName!==process.env.DS_BACKUP_RS||hello.isWritablePrimary!==true)throw new Error('expected writable primary unavailable');
function roles(user,expected){const record=admin.getUser(user);if(!record)throw new Error('dedicated user missing');const actual=record.roles.map(item=>item.role+'@'+item.db).sort();if(JSON.stringify(actual)!==JSON.stringify([expected].sort()))throw new Error('dedicated role mismatch');}
function auth(user,password){const check=connect(uri);if(!check.auth(user,password))throw new Error('existing credential authentication failed');const status=check.runCommand({connectionStatus:1});if(!status.authInfo.authenticatedUsers.some(item=>item.user===user&&item.db==='admin'))throw new Error('existing account was not authenticated in admin');}
roles(process.env.DS_BACKUP_USER,'read@'+process.env.DS_BACKUP_DB);roles(process.env.DS_RESTORE_USER,'readWrite@'+process.env.DS_BACKUP_DB);
auth(process.env.DS_BACKUP_USER,process.env.DS_BACKUP_PASS);auth(process.env.DS_RESTORE_USER,process.env.DS_RESTORE_PASS);
print('DIGISHOP_EXISTING_BACKUP_USERS_VERIFIED');
'@
  $accountOutput=& $MongoShellPath --nodb --quiet --eval $verifyEval 2>$null
  if($LASTEXITCODE -ne 0 -or ($accountOutput -join "`n") -notmatch 'DIGISHOP_EXISTING_BACKUP_USERS_VERIFIED'){throw 'Existing backup credentials or permissions did not verify. No accounts were changed.'}
 }else{throw 'Could not determine the dedicated account state. No database users were changed.'}

 $credentialDirectoryFull=[IO.Path]::GetFullPath($CredentialDirectory)
 if(-not(Test-Path -LiteralPath $credentialDirectoryFull -PathType Container)){New-Item -ItemType Directory -Path $credentialDirectoryFull -Force|Out-Null}
 $entries=@(@{path=$stagedPaths[0];username='digishopBackup';secret=$backupSecure},@{path=$stagedPaths[1];username='digishopRestore';secret=$restoreSecure})
 foreach($entry in $entries){
  [pscredential]::new($entry.username,$entry.secret)|Export-Clixml -LiteralPath $entry.path
  $identity=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  & icacls.exe $entry.path '/inheritance:r' '/grant:r' ("*{0}:F" -f $identity) | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Could not restrict a staged credential file to the current Windows user.'}
  $saved=Import-Clixml -LiteralPath $entry.path
  if($saved.UserName -ne $entry.username -or -not(Test-SecureStringEqual $saved.Password $entry.secret)){throw 'A staged protected credential did not verify.'}
 }
 if(($credentialPaths|Where-Object {Test-Path -LiteralPath $_ -PathType Leaf}).Count){throw 'A protected credential appeared during setup; refusing to overwrite it.'}
 Move-Item -LiteralPath $stagedPaths[0] -Destination $credentialPaths[0]
 $publishedPaths+= $credentialPaths[0]
 Move-Item -LiteralPath $stagedPaths[1] -Destination $credentialPaths[1]
 $publishedPaths+= $credentialPaths[1]
 Write-Output 'Backup and restore credentials authenticated and least-privilege roles verified. Protected files were saved for this Windows user.'
}catch{
 foreach($file in @($stagedPaths+$publishedPaths)){Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue}
 if($createdByThisRun){
  $rollbackEval=@'
const admin=connect('mongodb://127.0.0.1:'+process.env.DS_BACKUP_PORT+'/admin?directConnection=true');
if(!admin.auth(process.env.DS_BACKUP_ADMIN_USER,process.env.DS_BACKUP_ADMIN_PASS))throw new Error('administrator authentication failed during safe rollback');
for(const user of [process.env.DS_BACKUP_USER,process.env.DS_RESTORE_USER]){const record=admin.getUser(user);if(record&&record.customData&&record.customData.digishopSetupId===process.env.DS_BACKUP_SETUP_ID)admin.dropUser(user);}
print('DIGISHOP_CREATED_USERS_ROLLED_BACK');
'@
  $rollbackOutput=& $MongoShellPath --nodb --quiet --eval $rollbackEval 2>$null
  if($LASTEXITCODE -ne 0 -or ($rollbackOutput -join "`n") -notmatch 'DIGISHOP_CREATED_USERS_ROLLED_BACK'){throw 'Credential-file setup failed and automatic rollback could not be confirmed. Do not rerun until an administrator checks for digishopBackup and digishopRestore accounts.'}
 }
 throw
}finally{
 foreach($name in @('DS_BACKUP_ADMIN_USER','DS_BACKUP_ADMIN_PASS','DS_BACKUP_USER','DS_BACKUP_PASS','DS_RESTORE_USER','DS_RESTORE_PASS','DS_BACKUP_PORT','DS_BACKUP_DB','DS_BACKUP_RS','DS_BACKUP_SETUP_ID')){Remove-Item ('Env:'+$name) -ErrorAction SilentlyContinue}
 $adminPlain=$null;$backupPlain=$null;$restorePlain=$null;$adminSecure=$null;$backupSecure=$null;$restoreSecure=$null;$backupConfirm=$null;$restoreConfirm=$null
}
