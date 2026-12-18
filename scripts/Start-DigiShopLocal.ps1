[CmdletBinding()]
param(
 [string]$MongoDPath='C:\Program Files\MongoDB\Server\8.3\bin\mongod.exe',
 [string]$MongoConfig=(Join-Path $env:LOCALAPPDATA 'DigiShop\MongoDBDev\config\mongod.cfg'),
 [string]$CredentialPath=(Join-Path $env:LOCALAPPDATA 'DigiShop\MongoDBDev\config\application-credential.xml'),
 [string]$ProjectRoot=(Split-Path -Parent $PSScriptRoot), [int]$MongoPort=27018
)
$ErrorActionPreference='Stop'
$backend=Join-Path $ProjectRoot 'backend';$frontend=Join-Path $ProjectRoot 'frontend';$frontendDist=Join-Path $frontend 'dist'
$node=(Get-Command node.exe -ErrorAction Stop).Source
$shell='C:\Program Files\MongoDB\DigiShopTools\Shell\mongosh-2.14.4-win32-x64\bin\mongosh.exe'
foreach($file in @($MongoDPath,$MongoConfig,$CredentialPath,$shell,(Join-Path $backend 'dist\index.js'),(Join-Path $PSScriptRoot 'serve-frontend.mjs'),(Join-Path $frontendDist 'index.html'))){if(-not(Test-Path -LiteralPath $file)){throw "Required file missing: $file"}}
$credential=Import-Clixml -LiteralPath $CredentialPath
$bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential.Password);try{$password=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)}
$encoded=[Uri]::EscapeDataString($password)
$env:MONGO_DB_URI="mongodb://$($credential.UserName):$encoded@127.0.0.1:$MongoPort/inventory-store?replicaSet=digishop-rs&authSource=inventory-store";$env:MONGO_DB_NAME='inventory-store'
$probe="const m=require('mongoose');m.connect(process.env.MONGO_DB_URI).then(async()=>{const h=await m.connection.db.admin().command({hello:1});if(!h.isWritablePrimary||h.setName!=='digishop-rs')throw Error('not expected primary');console.log('PRIMARY_AUTH_OK');await m.disconnect()}).catch(e=>{console.error(e.message);process.exitCode=1})"
Push-Location $backend;try{$probeOutput=& $node -e $probe 2>$null;$probeExit=$LASTEXITCODE}finally{Pop-Location}
if($probeExit -ne 0 -or ($probeOutput -join "`n") -notmatch 'PRIMARY_AUTH_OK'){
 $listener=Get-NetTCPConnection -State Listen -LocalPort $MongoPort -ErrorAction SilentlyContinue
 if($listener){throw "MongoDB port $MongoPort is occupied but authenticated digishop-rs PRIMARY verification failed. Refusing to start another process."}
 $mongo=Start-Process -FilePath $MongoDPath -ArgumentList @('--config',('"'+$MongoConfig+'"')) -WindowStyle Hidden -PassThru
 $mongoPid=$mongo.Id;$until=(Get-Date).AddSeconds(60);$healthy=$false
 do{if($mongo.HasExited){throw 'Dedicated MongoDB process exited; inspect its configured log.'};Push-Location $backend;try{$probeOutput=& $node -e $probe 2>$null;$probeExit=$LASTEXITCODE}finally{Pop-Location};if($probeExit -eq 0 -and ($probeOutput -join "`n") -match 'PRIMARY_AUTH_OK'){$healthy=$true;break};Start-Sleep 2}while((Get-Date)-lt $until)
 if(-not $healthy){throw 'Timed out waiting for authenticated MongoDB primary.'}
}else{$mongoPid=$null;Write-Output 'Authenticated local MongoDB PRIMARY ready.'}
$runtime=Join-Path $env:LOCALAPPDATA 'DigiShopRuntime';New-Item -ItemType Directory -Force -Path $runtime|Out-Null
$statePath=Join-Path $runtime 'processes.json';if(Test-Path $statePath){throw "Runtime state already exists. Run Stop-DigiShopLocal.ps1 and inspect processes before restart."}
$env:PORT='3001';$env:HOST='127.0.0.1';$env:CORS_ORIGIN='http://127.0.0.1:5173'
$env:DIGISHOP_MODE='standalone'
$env:DIGISHOP_DATA_DIR=Join-Path $env:LOCALAPPDATA 'DigiShop\Data'
$env:VITE_DIGISHOP_MODE='standalone'
$env:VITE_API_BASE_URL='http://127.0.0.1:3001/api/v2'
$viteBuild=Join-Path $frontend 'node_modules\vite\bin\vite.js'
$priorPreference=$ErrorActionPreference
Push-Location $frontend
try{$ErrorActionPreference='Continue';$buildOutput=& $node $viteBuild build 2>&1;$buildExit=$LASTEXITCODE}
finally{$ErrorActionPreference=$priorPreference;Pop-Location}
if($buildExit -ne 0){$buildOutput;throw "Standalone frontend build failed with exit code $buildExit."}
$backendProc=Start-Process -FilePath $node -ArgumentList @((Join-Path $backend 'dist\index.js')) -WorkingDirectory $backend -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtime 'backend.log') -RedirectStandardError (Join-Path $runtime 'backend-error.log')
$env:DIGISHOP_FRONTEND_DIST=$frontendDist;$env:DIGISHOP_FRONTEND_PORT='5173'
$frontendProc=Start-Process -FilePath $node -ArgumentList @((Join-Path $PSScriptRoot 'serve-frontend.mjs')) -WorkingDirectory $ProjectRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtime 'frontend.log') -RedirectStandardError (Join-Path $runtime 'frontend-error.log')
Remove-Item Env:MONGO_DB_URI,Env:MONGO_DB_NAME,Env:PORT,Env:HOST,Env:CORS_ORIGIN,Env:DIGISHOP_MODE,Env:DIGISHOP_DATA_DIR,Env:VITE_DIGISHOP_MODE,Env:VITE_API_BASE_URL,Env:DIGISHOP_FRONTEND_DIST,Env:DIGISHOP_FRONTEND_PORT -ErrorAction SilentlyContinue;$password=$null;$encoded=$null
$until=(Get-Date).AddSeconds(40);$api=$false;$web=$false
do{try{$null=Invoke-WebRequest 'http://127.0.0.1:3001/api/v2/users/login' -Method Options -UseBasicParsing -TimeoutSec 2;$api=$true}catch{if($_.Exception.Response){$api=$true}};try{$resp=Invoke-WebRequest 'http://127.0.0.1:5173/' -UseBasicParsing -TimeoutSec 2;$web=($resp.StatusCode -eq 200 -and $resp.Content -match '<div id="root"')}catch{};if($api -and $web){break};if($backendProc.HasExited -or $frontendProc.HasExited){break};Start-Sleep 1}while((Get-Date)-lt $until)
if(-not($api -and $web)){throw 'Backend/frontend readiness failed. Inspect DigiShopRuntime logs; process handles remain recorded only in this console.'}
$listenerApi=Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction Stop|Where-Object LocalAddress -eq '127.0.0.1'|Select-Object -First 1
$listenerWeb=Get-NetTCPConnection -State Listen -LocalPort 5173 -ErrorAction Stop|Where-Object LocalAddress -eq '127.0.0.1'|Select-Object -First 1
if(-not $listenerApi -or -not $listenerWeb){throw 'A component is not bound exclusively to IPv4 loopback.'}
$getIdentity={param($id) Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction Stop|Select-Object ProcessId,ExecutablePath,CreationDate,CommandLine}
$state=[ordered]@{backend=& $getIdentity $listenerApi.OwningProcess;frontend=& $getIdentity $listenerWeb.OwningProcess;backendLauncherPid=$backendProc.Id;frontendLauncherPid=$frontendProc.Id;mongoPid=$mongoPid;mongoStartedByScript=[bool]$mongoPid;nodePath=$node;projectRoot=$ProjectRoot;startedAt=(Get-Date).ToString('o')}
$state|ConvertTo-Json -Depth 5|Set-Content -LiteralPath $statePath -Encoding UTF8
Write-Output 'DigiShop ready: MongoDB authenticated PRIMARY, Express http://127.0.0.1:3001, frontend http://127.0.0.1:5173.'
