[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$CredentialPath,
 [Parameter(Mandatory=$true)][string]$ExpectedUsername
)
$ErrorActionPreference='Stop'
if(-not(Test-Path -LiteralPath $CredentialPath -PathType Leaf)){throw 'Protected DigiShop backup credential is missing.'}
$credential=Import-Clixml -LiteralPath $CredentialPath
if($credential.UserName -ne $ExpectedUsername){throw 'Protected DigiShop database credential has an unexpected identity.'}
$pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential.Password)
try{
 $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
 if([string]::IsNullOrWhiteSpace($plain)){throw 'Protected DigiShop database credential is empty.'}
 [Console]::Out.Write((@{username=$credential.UserName;password=$plain}|ConvertTo-Json -Compress))
}finally{
 [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
 $plain=$null;$credential=$null
}
