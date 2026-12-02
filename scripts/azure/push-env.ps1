<#
.SYNOPSIS
  Pushes local .env files to the Azure Container App as secrets + env vars.

.DESCRIPTION
  Reads KEY=VALUE pairs from the given files (default: .env.production only,
  so development keys in .env are never pushed; later files win), stores each value as a Container App secret and
  exposes it to the container as an env var via secretRef. Values are never
  printed. A new revision is created, which restarts the app.

  BETTER_AUTH_URL, NEXT_PUBLIC_BETTER_AUTH_URL and APP_BASE_URL are rewritten to
  https://<domain> when they point at localhost.

  Values are sent in a JSON body file through `az rest`, because az.cmd mangles
  characters such as % and & when passed as command-line arguments.

.EXAMPLE
  .\push-env.ps1                          # .env.production only
  .\push-env.ps1 -Files .env,.env.production   # layer dev values underneath
#>
[CmdletBinding()]
param(
  [string[]]$Files,
  [string]$ResourceGroup = $(if ($env:AZ_RESOURCE_GROUP) { $env:AZ_RESOURCE_GROUP } else { "rg-mabel" }),
  [string]$AppName = $(if ($env:AZ_CONTAINER_APP) { $env:AZ_CONTAINER_APP } else { "ca-mabel" }),
  [string]$Domain = $(if ($env:APP_DOMAIN) { $env:APP_DOMAIN } else { "mabel.darkermine.dev" })
)

$ErrorActionPreference = "Continue"
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..\..")

if (-not $Files -or $Files.Count -eq 0) {
  $Files = @(".env.production")
}

# Keys whose localhost values are replaced with the public URL.
$urlKeys = @("BETTER_AUTH_URL", "NEXT_PUBLIC_BETTER_AUTH_URL", "APP_BASE_URL")

# --- Parse env files ---------------------------------------------------------
$vars = [ordered]@{}
$loaded = 0
foreach ($file in $Files) {
  $path = if ([IO.Path]::IsPathRooted($file)) { $file } else { Join-Path $repoRoot $file }
  if (-not (Test-Path $path)) { continue }
  $loaded++
  Write-Host "Reading $file"
  foreach ($line in Get-Content -LiteralPath $path -Encoding UTF8) {
    $t = $line.Trim()
    if ($t -eq "" -or $t.StartsWith("#")) { continue }
    if ($t -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $key = $Matches[1]
      $val = $Matches[2].Trim()
      if ($val -match '^"(.*)"') { $val = $Matches[1] }
      elseif ($val -match "^'(.*)'") { $val = $Matches[1] }
      else { $val = ($val -replace '\s+#.*$', '').Trim() }
      if ($val -eq "") { continue }
      $vars[$key] = $val
    }
  }
}
if ($loaded -eq 0) { Write-Error "No env files found ($($Files -join ', '))."; exit 1 }

foreach ($k in $urlKeys) {
  if ($vars.Contains($k) -and $vars[$k] -match 'localhost|127\.0\.0\.1') {
    $vars[$k] = "https://$Domain"
    Write-Host "  $k -> https://$Domain (was localhost)"
  }
}
if ($vars.Count -eq 0) { Write-Error "No variables found."; exit 1 }

# --- Fetch the current app definition ---------------------------------------
$sub = az account show --query id -o tsv 2>$null
if ($LASTEXITCODE -ne 0 -or -not $sub) { Write-Error "Not logged in. Run: az login"; exit 1 }
$url = "https://management.azure.com/subscriptions/$sub/resourceGroups/$ResourceGroup/providers/Microsoft.App/containerApps/${AppName}?api-version=2024-03-01"

$json = az rest --method get --url $url 2>$null
if ($LASTEXITCODE -ne 0) { Write-Error "Could not read container app $AppName in $ResourceGroup."; exit 1 }
$app = $json | ConvertFrom-Json

# --- Build secrets + env -----------------------------------------------------
$secrets = @()
$env = @()
foreach ($key in $vars.Keys) {
  $name = ($key.ToLower() -replace '_', '-')
  $secrets += [ordered]@{ name = $name; value = $vars[$key] }
  $env += [ordered]@{ name = $key; secretRef = $name }
}
$app.properties.configuration.secrets = $secrets
$app.properties.template.containers[0] | Add-Member -NotePropertyName env -NotePropertyValue $env -Force
$app.PSObject.Properties.Remove("systemData")

$body = [ordered]@{
  location   = $app.location
  identity   = $app.identity
  properties = $app.properties
}
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("aca-" + [guid]::NewGuid().ToString("N") + ".json")
try {
  [IO.File]::WriteAllText($tmp, ($body | ConvertTo-Json -Depth 30), (New-Object Text.UTF8Encoding($false)))
  Write-Host "Pushing $($vars.Count) variable(s) to $AppName ..."
  az rest --method put --url $url --body "@$tmp" --output none 2>&1 | Out-Null
  if ($LASTEXITCODE -ne 0) { Write-Error "Update failed."; exit 1 }
}
finally {
  if (Test-Path $tmp) { Remove-Item $tmp -Force }   # file held secrets
}

Write-Host "Done. Variables set:" -ForegroundColor Green
$vars.Keys | ForEach-Object { Write-Host "  $_" }
Write-Host "A new revision is rolling out."
