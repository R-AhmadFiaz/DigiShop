[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$CredentialPath)
$ErrorActionPreference='Stop'
if(-not(Test-Path -LiteralPath $CredentialPath -PathType Leaf)){throw 'Protected DigiShop recovery passphrase is missing.'}
$credential=Import-Clixml -LiteralPath $CredentialPath
if($credential.UserName -ne 'DigiShopBackupRecovery'){throw 'Protected recovery credential has an unexpected identity.'}
$pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential.Password)
try{
 $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
 if($plain.Length -lt 12){throw 'Protected recovery passphrase is invalid.'}
 [Console]::Out.Write((@{passphrase=$plain}|ConvertTo-Json -Compress))
}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer);$plain=$null;$credential=$null}
