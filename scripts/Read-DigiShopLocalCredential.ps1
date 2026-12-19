[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$CredentialPath)
$ErrorActionPreference='Stop'
if(-not(Test-Path -LiteralPath $CredentialPath -PathType Leaf)){throw 'Protected DigiShop database credential is missing.'}
$credential=Import-Clixml -LiteralPath $CredentialPath
if($credential.UserName -ne 'digishopApp'){throw 'Protected DigiShop database credential has an unexpected identity.'}
$pointer=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential.Password)
try{
    $plain=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    if([string]::IsNullOrWhiteSpace($plain)){throw 'Protected DigiShop database credential is empty.'}
    $payload=@{username=$credential.UserName;password=$plain}|ConvertTo-Json -Compress
    [Console]::Out.Write($payload)
}finally{
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    $plain=$null
    $payload=$null
    $credential=$null
}
