[CmdletBinding()]
param(
 [Parameter(Mandatory=$true)][int]$ProcessId,
 [Parameter(Mandatory=$true)][ValidateRange(1,65535)][int]$Port,
 [Parameter(Mandatory=$true)][string]$ExpectedExecutable,
 [Parameter(Mandatory=$true)][string]$ExpectedConfig
)
$ErrorActionPreference='Stop'
$process=Get-CimInstance -ClassName Win32_Process -Filter ('ProcessId = '+$ProcessId)
if(-not $process){exit 2}
$executable=[IO.Path]::GetFullPath($ExpectedExecutable)
$config=[IO.Path]::GetFullPath($ExpectedConfig)
if(-not [String]::Equals([IO.Path]::GetFullPath([string]$process.ExecutablePath),$executable,[StringComparison]::OrdinalIgnoreCase)){exit 3}
$commandLine=[string]$process.CommandLine
if($commandLine.IndexOf($config,[StringComparison]::OrdinalIgnoreCase) -lt 0){exit 4}
$listener=Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction Stop | Where-Object {$_.OwningProcess -eq $ProcessId}
if(-not $listener){exit 5}
[Console]::Out.Write('DIGISHOP_OWNED_MONGO:'+$ProcessId)
