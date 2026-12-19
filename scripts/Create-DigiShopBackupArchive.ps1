[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][string]$PayloadPath,
 [Parameter(Mandatory=$true)][string]$ArchivePath
)
$ErrorActionPreference='Stop'
if(-not(Test-Path -LiteralPath $PayloadPath -PathType Container)){throw 'Backup payload directory is missing.'}
if(Test-Path -LiteralPath $ArchivePath){throw 'Refusing to overwrite an existing backup staging archive.'}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive=[IO.Compression.ZipFile]::Open($ArchivePath,[IO.Compression.ZipArchiveMode]::Create)
try{
 $root=[IO.Path]::GetFullPath($PayloadPath).TrimEnd([IO.Path]::DirectorySeparatorChar)+[IO.Path]::DirectorySeparatorChar
 foreach($file in Get-ChildItem -LiteralPath $PayloadPath -File -Recurse -Force){
  $full=[IO.Path]::GetFullPath($file.FullName)
  if(-not $full.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)){throw 'Backup payload contains an unsafe path.'}
  $entry=$full.Substring($root.Length).Replace('\','/')
  [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,$full,$entry,[IO.Compression.CompressionLevel]::Optimal)
 }
}finally{$archive.Dispose()}
if((Get-Item -LiteralPath $ArchivePath).Length -le 0){Remove-Item -LiteralPath $ArchivePath -Force;throw 'Backup archive is empty.'}
