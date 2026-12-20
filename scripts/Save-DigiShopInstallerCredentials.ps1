[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$CredentialDirectory,
 [Parameter(Mandatory=$true)][string]$ApplicationCredentialPath
)
$ErrorActionPreference='Stop'
$payload=$null;$entries=@();$staged=@();$published=@()
try{
 $json=[Console]::In.ReadToEnd();$payload=$json|ConvertFrom-Json
 foreach($name in @('admin','application','backup','restore')){
  if($payload.$name -isnot [string] -or $payload.$name.Length -lt 40){throw 'Generated database credentials are incomplete.'}
 }
 $entries=@(
  @{path=(Join-Path $CredentialDirectory 'mongo-admin-credential.xml');name='digishopAdmin';value=$payload.admin},
  @{path=$ApplicationCredentialPath;name='digishopApp';value=$payload.application},
  @{path=(Join-Path $CredentialDirectory 'backup-credential.xml');name='digishopBackup';value=$payload.backup},
  @{path=(Join-Path $CredentialDirectory 'restore-credential.xml');name='digishopRestore';value=$payload.restore}
 )
 New-Item -ItemType Directory -Path $CredentialDirectory -Force|Out-Null
 New-Item -ItemType Directory -Path (Split-Path -Parent $ApplicationCredentialPath) -Force|Out-Null
 foreach($entry in $entries){if(Test-Path -LiteralPath $entry.path){throw 'A DigiShop database credential file already exists. Nothing was overwritten.'}}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 foreach($entry in $entries){
  $temp=$entry.path+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
  $entry.temp=$temp
  $staged+=$temp
  $secure=ConvertTo-SecureString -String $entry.value -AsPlainText -Force
  [pscredential]::new($entry.name,$secure)|Export-Clixml -LiteralPath $temp
  & icacls.exe $temp '/inheritance:r' '/grant:r' (('*{0}:F' -f $sid)) '*S-1-5-18:F'|Out-Null
  if($LASTEXITCODE -ne 0){throw 'Could not restrict a generated credential to this Windows user and SYSTEM.'}
  $saved=Import-Clixml -LiteralPath $temp
  if($saved.UserName -ne $entry.name){throw 'A protected database credential failed identity verification.'}
  $entry.secure=$secure;$entry.saved=$saved
 }
 foreach($entry in $entries){
  if(Test-Path -LiteralPath $entry.path){throw 'A credential file appeared during setup. Nothing was overwritten.'}
  [IO.File]::Move($entry.temp,$entry.path)
  $published+=$entry.path
 }
 [Console]::Out.Write('DIGISHOP_CREDENTIALS_SAVED')
}catch{
 foreach($file in $published){Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue}
 throw
}finally{
 foreach($file in $staged){Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue}
 foreach($entry in $entries){$entry.value=$null;$entry.secure=$null;$entry.saved=$null}
 $payload=$null;$json=$null
}
