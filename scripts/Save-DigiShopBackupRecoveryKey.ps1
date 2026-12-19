[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$CredentialPath)
$ErrorActionPreference='Stop'
if(Test-Path -LiteralPath $CredentialPath){throw 'A protected recovery credential already exists. Nothing was changed.'}
$json=[Console]::In.ReadToEnd()
$inputValue=$json|ConvertFrom-Json
if(-not $inputValue.passphrase -or $inputValue.passphrase.Length -lt 12){throw 'Recovery passphrase must contain at least 12 characters.'}
$secure=ConvertTo-SecureString -String $inputValue.passphrase -AsPlainText -Force
$credential=[pscredential]::new('DigiShopBackupRecovery',$secure)
$directory=Split-Path -Parent $CredentialPath
New-Item -ItemType Directory -Force -Path $directory|Out-Null
$temp=$CredentialPath+'.'+[guid]::NewGuid().ToString('N')+'.tmp'
try{
 $credential|Export-Clixml -LiteralPath $temp
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 & icacls.exe $temp '/inheritance:r' '/grant:r' ("*{0}:F" -f $sid) | Out-Null
 if($LASTEXITCODE -ne 0){throw 'Could not restrict the recovery credential file to the current Windows user.'}
 $saved=Import-Clixml -LiteralPath $temp
 if($saved.UserName -ne 'DigiShopBackupRecovery'){throw 'Protected recovery credential verification failed.'}
 [IO.File]::Move($temp,$CredentialPath)
 [Console]::Out.Write('RECOVERY_KEY_SAVED')
}finally{
 Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
 $inputValue=$null;$secure=$null;$credential=$null;$json=$null
}
