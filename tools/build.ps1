#Requires -Version 5.1
[CmdletBinding()]
param(
	[Parameter(ValueFromRemainingArguments = $true)]
	[string[]]$CommandArgs
)

$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$code = 0

Push-Location $root
try
{
	if (-not (Get-Command cargo -ErrorAction SilentlyContinue))
	{
		Write-Host 'cargo not found - install the rust toolchain first' -ForegroundColor Red
		$code = 1
	}
	else
	{
		& cargo run --manifest-path tools\builder\Cargo.toml --release -- @CommandArgs
		$code = $LASTEXITCODE

		# 0xC000013A (STATUS_CONTROL_C_EXIT): the builder was interrupted with ctrl+c
		if ($code -eq -1073741510)
		{
			$code = 0
		}
	}
}
finally
{
	Pop-Location
}

exit $code
