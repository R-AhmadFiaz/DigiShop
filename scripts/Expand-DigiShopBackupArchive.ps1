[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$ArchivePath,
 [Parameter(Mandatory=$true)][string]$DestinationPath
)
$ErrorActionPreference='Stop'
if(-not(Test-Path -LiteralPath $ArchivePath -PathType Leaf)){throw 'Backup archive is missing.'}
if(Test-Path -LiteralPath $DestinationPath){if((Get-ChildItem -LiteralPath $DestinationPath -Force|Measure-Object).Count){throw 'Refusing to extract over a nonempty directory.'}}else{New-Item -ItemType Directory -Path $DestinationPath|Out-Null}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($ArchivePath)
try{
 $root=[IO.Path]::GetFullPath($DestinationPath).TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
 foreach($entry in $zip.Entries){
  if([IO.Path]::IsPathRooted($entry.FullName) -or $entry.FullName.Contains(':') -or (($entry.FullName -split '[\\/]') -contains '..')){throw 'Backup archive contains an unsafe path.'}
  $target=[IO.Path]::GetFullPath((Join-Path $DestinationPath $entry.FullName))
  if(-not $target.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){throw 'Backup archive entry escapes its extraction directory.'}
 }
 [IO.Compression.ZipFileExtensions]::ExtractToDirectory($zip,$DestinationPath)
}finally{$zip.Dispose()}
