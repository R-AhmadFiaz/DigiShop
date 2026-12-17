[CmdletBinding()]
param([string]$RuntimeDirectory=(Join-Path $env:LOCALAPPDATA 'DigiShopRuntime'))
$ErrorActionPreference='Stop'
$statePath=Join-Path $RuntimeDirectory 'processes.json'
if(-not(Test-Path -LiteralPath $statePath)){Write-Output 'No active DigiShop runtime state.';return}
$state=Get-Content -LiteralPath $statePath -Raw|ConvertFrom-Json
foreach($component in @($state.backend,$state.frontend)){
 if(-not $component.ProcessId){continue}
 $current=Get-CimInstance Win32_Process -Filter "ProcessId=$($component.ProcessId)" -ErrorAction SilentlyContinue
 if(-not $current){continue}
 if($current.ExecutablePath -ne $state.nodePath){throw "PID $($component.ProcessId) executable changed; refusing termination."}
 $expectedArg=if($component.ProcessId -eq $state.backend.ProcessId){Join-Path $state.projectRoot 'backend\dist\index.js'}else{Join-Path $state.projectRoot 'scripts\serve-frontend.mjs'}
 if($current.CommandLine -notlike ('*'+$expectedArg+'*')){throw "PID $($component.ProcessId) command line no longer identifies this DigiShop component; refusing termination."}
 Stop-Process -Id ([int]$component.ProcessId) -Force -ErrorAction Stop
 Write-Output "Stopped verified DigiShop listener PID $($component.ProcessId)."
}
foreach($id in @([int]$state.backendLauncherPid,[int]$state.frontendLauncherPid)){
 if(-not $id){continue};$p=Get-Process -Id $id -ErrorAction SilentlyContinue;if($p -and $p.Path -eq $state.nodePath){Stop-Process -Id $id -Force -ErrorAction SilentlyContinue}
}
if($state.mongoStartedByScript -and $state.mongoPid){
 $m=Get-CimInstance Win32_Process -Filter "ProcessId=$($state.mongoPid)" -ErrorAction SilentlyContinue
 if($m -and $m.CommandLine -like '*DigiShop\MongoDBDev\config\mongod.cfg*'){Stop-Process -Id ([int]$state.mongoPid) -Force;Write-Output 'Stopped MongoDB started by this DigiShop run.'}
}else{Write-Output 'MongoDB pre-existed this run and remains running.'}
Remove-Item -LiteralPath $statePath -Force
$remaining=Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue|Where-Object LocalPort -in @(3001,5173)
if($remaining){throw 'DigiShop app ports remain bound after shutdown.'}
Write-Output 'DigiShop shutdown complete; app ports 3001 and 5173 are released.'
