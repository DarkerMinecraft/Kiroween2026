<#
.SYNOPSIS
  Applies Prisma migrations to the production PostgreSQL server from this machine.

.DESCRIPTION
  Reads DATABASE_URL from the Container App secret `database-url` (the value the server uses),
  falling back to .env.production if that fails. Opens a temporary firewall rule for
  this machine's public IP, runs `prisma migrate deploy`, then removes the rule.
  CI does the same automatically on every deploy (see .github/workflows/deploy.yml).
#>
$ErrorActionPreference = "Continue"
$root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$rg = "rg-mabel"; $server = "mabel-pg-prod"; $rule = "tmp-migrate"

$app = "ca-mabel"
$dbUrl = (az containerapp secret show -g $rg -n $app --secret-name database-url --query value -o tsv 2>$null)
if ($LASTEXITCODE -eq 0 -and $dbUrl) { $dbUrl = $dbUrl.Trim(); Write-Host "Using DATABASE_URL from Container App secret." }
else {
  Write-Host "Could not read the Container App secret (run 'az login'?); trying .env.production."
  $line = Get-Content (Join-Path $root ".env.production") -ErrorAction SilentlyContinue | Where-Object { $_ -like "DATABASE_URL=*" } | Select-Object -First 1
  if (-not $line) { Write-Error "DATABASE_URL not found in the Container App secret or .env.production"; exit 1 }
  $dbUrl = $line -replace '^DATABASE_URL=', ''
}

$ip = (Invoke-RestMethod https://api.ipify.org).Trim()
az postgres flexible-server firewall-rule create -g $rg -s $server -n $rule --start-ip-address $ip --end-ip-address $ip -o none 2>$null
Start-Sleep -Seconds 20

$code = 1
try {
  $env:DATABASE_URL = $dbUrl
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
