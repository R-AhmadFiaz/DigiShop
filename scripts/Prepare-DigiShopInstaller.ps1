[CmdletBinding()]
param(
 [string]$MongoServerArchive,
 [string]$DatabaseToolsRoot,
 [string]$VCRedistPath,
 [string]$OutputDirectory
)
$ErrorActionPreference='Stop'
$serverVersion='8.0.40'
$repoRoot=Split-Path -Parent $PSScriptRoot
if(-not $OutputDirectory){$OutputDirectory=Join-Path $repoRoot 'build-resources\mongodb'}
$expectedArchiveName='mongodb-windows-x86_64-'+$serverVersion+'.zip'
if(-not $MongoServerArchive){$MongoServerArchive=$env:DIGISHOP_MONGODB_SERVER_ARCHIVE}
if(-not $MongoServerArchive){$MongoServerArchive=Join-Path $env:LOCALAPPDATA 'DigiShopInstallerBuild\mongodb-windows-x86_64-8.0.40.zip'}
if((Split-Path -Leaf $MongoServerArchive) -ne $expectedArchiveName){throw 'Use the official MongoDB Community Server Windows x64 archive for the pinned stable server version.'}
if(-not(Test-Path -LiteralPath $MongoServerArchive -PathType Leaf)){throw 'The MongoDB server archive was not found.'}
if(-not $VCRedistPath){$VCRedistPath=$env:DIGISHOP_VC_REDIST_X64}
if(-not $VCRedistPath){$VCRedistPath=Join-Path $env:LOCALAPPDATA 'DigiShopInstallerBuild\vc_redist.x64.exe'}
if(-not(Test-Path -LiteralPath $VCRedistPath -PathType Leaf)){throw 'The official Microsoft Visual C++ x64 Redistributable is required. Set DIGISHOP_VC_REDIST_X64 to its signed installer.'}
$vcSignature=Get-AuthenticodeSignature -LiteralPath $VCRedistPath
if($vcSignature.Status -ne 'Valid' -or $vcSignature.SignerCertificate.Subject -notmatch 'Microsoft Corporation'){throw 'The Visual C++ redistributable must have a valid Microsoft Authenticode signature.'}
if(-not $DatabaseToolsRoot){
 $base=Join-Path $env:ProgramFiles 'MongoDB\DigiShopTools\DatabaseTools'
 if(Test-Path -LiteralPath $base){$candidate=Get-ChildItem -LiteralPath $base -Recurse -File -Filter mongodump.exe -ErrorAction SilentlyContinue|Select-Object -First 1;if($candidate){$DatabaseToolsRoot=Split-Path -Parent (Split-Path -Parent $candidate.FullName)}}
}
if(-not $DatabaseToolsRoot -or -not(Test-Path -LiteralPath (Join-Path $DatabaseToolsRoot 'bin\mongodump.exe')) -or -not(Test-Path -LiteralPath (Join-Path $DatabaseToolsRoot 'bin\mongorestore.exe'))){throw 'Provide an extracted official x64 MongoDB Database Tools folder containing mongodump and mongorestore.'}
$toolsLicense=Join-Path $DatabaseToolsRoot 'LICENSE.md';$toolsNotices=Join-Path $DatabaseToolsRoot 'THIRD-PARTY-NOTICES'
if(-not(Test-Path -LiteralPath $toolsLicense) -or -not(Test-Path -LiteralPath $toolsNotices)){throw 'The MongoDB Database Tools license and third-party notices are required in the installer.'}
$serverOut=Join-Path $OutputDirectory 'server';$toolsOut=Join-Path $OutputDirectory 'tools'
$serverBin=Join-Path $serverOut 'bin';$toolsBin=Join-Path $toolsOut 'bin'
$redistOut=Join-Path $OutputDirectory 'redist'
New-Item -ItemType Directory -Path $serverBin,$toolsBin,$redistOut -Force|Out-Null
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead([IO.Path]::GetFullPath($MongoServerArchive))
try{
 $mongodEntries=@($zip.Entries|Where-Object {$_.FullName -match '(^|/)bin/mongod\.exe$'})
 if($mongodEntries.Count -ne 1){throw 'The official MongoDB archive did not contain exactly one Windows mongod.exe.'}
 $prefix=$mongodEntries[0].FullName.Substring(0,$mongodEntries[0].FullName.Length-'bin/mongod.exe'.Length)
 foreach($leaf in @('LICENSE-Community.txt','THIRD-PARTY-NOTICES')){
  $entry=$zip.GetEntry($prefix+$leaf)
  if(-not $entry){throw "The MongoDB server archive is missing $leaf."}
  $target=Join-Path $serverOut $leaf
  $source=$entry.Open();$destination=[IO.File]::Open($target,[IO.FileMode]::Create,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try{$source.CopyTo($destination)}finally{$destination.Dispose();$source.Dispose()}
 }
 $source=$mongodEntries[0].Open();$destination=[IO.File]::Open((Join-Path $serverBin 'mongod.exe'),[IO.FileMode]::Create,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$source.CopyTo($destination)}finally{$destination.Dispose();$source.Dispose()}
}finally{$zip.Dispose()}
Get-ChildItem -LiteralPath (Join-Path $DatabaseToolsRoot 'bin') -File|ForEach-Object {Copy-Item -LiteralPath $_.FullName -Destination $toolsBin -Force}
Copy-Item -LiteralPath $toolsLicense -Destination $toolsOut -Force
Copy-Item -LiteralPath $toolsNotices -Destination $toolsOut -Force
Copy-Item -LiteralPath $VCRedistPath -Destination (Join-Path $redistOut 'vc_redist.x64.exe') -Force
$serverExe=Join-Path $serverBin 'mongod.exe';$dumpExe=Join-Path $toolsBin 'mongodump.exe';$restoreExe=Join-Path $toolsBin 'mongorestore.exe'
$serverVersionOutput=(& $serverExe --version 2>&1|Out-String)
if($LASTEXITCODE -ne 0 -or $serverVersionOutput -notmatch ('db version v'+[regex]::Escape($serverVersion))){throw 'The bundled MongoDB server binary does not match the pinned version.'}
$dumpVersion=(& $dumpExe --version 2>&1|Out-String).Trim();if($LASTEXITCODE -ne 0){throw 'The bundled mongodump utility could not execute.'}
$restoreVersion=(& $restoreExe --version 2>&1|Out-String).Trim();if($LASTEXITCODE -ne 0){throw 'The bundled mongorestore utility could not execute.'}
$manifest=[ordered]@{
 serverVersion=$serverVersion
 serverLicense='SSPL-1.0'
 serverArchive=(Get-FileHash -LiteralPath $MongoServerArchive -Algorithm SHA256).Hash.ToLowerInvariant()
 serverBinary=(Get-FileHash -LiteralPath $serverExe -Algorithm SHA256).Hash.ToLowerInvariant()
 databaseToolsLicense='Apache-2.0'
 mongodumpVersion=$dumpVersion
 mongorestoreVersion=$restoreVersion
 mongodumpSha256=(Get-FileHash -LiteralPath $dumpExe -Algorithm SHA256).Hash.ToLowerInvariant()
 mongorestoreSha256=(Get-FileHash -LiteralPath $restoreExe -Algorithm SHA256).Hash.ToLowerInvariant()
 vcRedistVersion=(Get-Item -LiteralPath $VCRedistPath).VersionInfo.ProductVersion
 vcRedistSigner=$vcSignature.SignerCertificate.Subject
 vcRedistSha256=(Get-FileHash -LiteralPath $VCRedistPath -Algorithm SHA256).Hash.ToLowerInvariant()
}
$manifest|ConvertTo-Json -Depth 4|Set-Content -LiteralPath (Join-Path $OutputDirectory 'redistribution-manifest.json') -Encoding UTF8
Write-Output ('MongoDB installer runtime staged and verified. Server '+$serverVersion+'; '+$dumpVersion+'; '+$restoreVersion+'.')
