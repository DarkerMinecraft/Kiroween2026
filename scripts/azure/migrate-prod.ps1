<#
.SYNOPSIS
  Applies Prisma migrations to the production PostgreSQL server from this machine.

.DESCRIPTION
  Reads DATABASE_URL from .env.production, opens a temporary firewall rule for
  this machine's public IP, runs `prisma migrate deploy`, then removes the rule.
  CI does the same automatically on every deploy (see .github/workflows/deploy.yml).
#>
$ErrorActionPreference = "Continue"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$rg = "rg-mabel"; $server = "mabel-pg-prod"; $rule = "tmp-migrate"

$line = Get-Content (Join-Path $root ".env.production") | Where-Object { $_ -like "DATABASE_URL=*" } | Select-Object -First 1
if (-not $line) { Write-Error "DATABASE_URL not found in .env.production"; exit 1 }

$ip = (Invoke-RestMethod https://api.ipify.org).Trim()
az postgres flexible-server firewall-rule create -g $rg -s $server -n $rule --start-ip-address $ip --end-ip-address $ip -o none 2>$null
Start-Sleep -Seconds 20

$code = 1
try {
  $env:DATABASE_URL = $line -replace '^DATABASE_URL=', ''
  Push-Location $root
  npx prisma migrate deploy --config prisma7.config.ts
  $code = $LASTEXITCODE
}
finally {
  Pop-Location
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  az postgres flexible-server firewall-rule delete -g $rg -s $server -n $rule --yes -o none 2>$null
}
exit $code
