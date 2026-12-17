[CmdletBinding()]
param([string]$CredentialPath=(Join-Path $env:LOCALAPPDATA 'DigiShop\MongoDBDev\config\application-credential.xml'))
$ErrorActionPreference='Stop'
$directory=Split-Path -Parent $CredentialPath
if(-not(Test-Path -LiteralPath $directory)){throw "Credential directory missing: $directory"}
if(Test-Path -LiteralPath $CredentialPath){throw 'Credential file already exists. Refusing to overwrite it.'}
$username=Read-Host 'Application database username (digishopApp)'
if($username -ne 'digishopApp'){throw 'Unexpected local application username.'}
$password=Read-Host 'Enter the saved digishopApp database password' -AsSecureString
$credential=[pscredential]::new($username,$password)
$credential|Export-Clixml -LiteralPath $CredentialPath
$identity=[Security.Principal.WindowsIdentity]::GetCurrent().Name
$acl=Get-Acl -LiteralPath $CredentialPath
$acl.SetAccessRuleProtection($true,$false)
foreach($entry in @($acl.Access)){$acl.RemoveAccessRuleAll($entry)}
$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($identity,'FullControl','Allow'))
Set-Acl -LiteralPath $CredentialPath -AclObject $acl
Write-Output 'Application credential saved with Windows DPAPI protection for this Windows user.'
