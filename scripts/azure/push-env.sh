#!/usr/bin/env bash
# Pushes .env / .env.production to the Azure Container App as secrets + env vars.
# Usage: ./push-env.sh [envfile ...]
# Overrides: AZ_RESOURCE_GROUP, AZ_CONTAINER_APP, APP_DOMAIN
# BETTER_AUTH_URL, NEXT_PUBLIC_BETTER_AUTH_URL and APP_BASE_URL are rewritten to
# https://<domain> when they point at localhost. Values are never printed.
set -euo pipefail

RG="${AZ_RESOURCE_GROUP:-rg-mabel}"
APP="${AZ_CONTAINER_APP:-ca-mabel}"
DOMAIN="${APP_DOMAIN:-mabel.darkermine.dev}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

FILES=("$@")
[ ${#FILES[@]} -eq 0 ] && FILES=(.env .env.production)

declare -A VARS=()
ORDER=()
loaded=0
for f in "${FILES[@]}"; do
  case "$f" in /*) path="$f" ;; *) path="$ROOT/$f" ;; esac
  [ -f "$path" ] || continue
  loaded=$((loaded + 1))
  echo "Reading $f"
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    [[ -z "$line" || "$line" == \#* ]] && continue
    line="${line#export }"
    [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=[[:space:]]*(.*)$ ]] || continue
    key="${BASH_REMATCH[1]}"
    val="${BASH_REMATCH[2]}"
    if [[ "$val" =~ ^\"(.*)\" ]]; then val="${BASH_REMATCH[1]}"
    elif [[ "$val" =~ ^\'(.*)\' ]]; then val="${BASH_REMATCH[1]}"
    else
      val="$(printf '%s' "$val" | sed -E 's/[[:space:]]+#.*$//; s/[[:space:]]+$//')"
    fi
    [ -z "$val" ] && continue
    [ -z "${VARS[$key]+x}" ] && ORDER+=("$key")
    VARS[$key]="$val"
  done < "$path"
done

[ "$loaded" -gt 0 ] || { echo "No env files found (${FILES[*]})." >&2; exit 1; }
[ ${#ORDER[@]} -gt 0 ] || { echo "No variables found." >&2; exit 1; }

for k in BETTER_AUTH_URL NEXT_PUBLIC_BETTER_AUTH_URL APP_BASE_URL; do
  if [ -n "${VARS[$k]+x}" ] && [[ "${VARS[$k]}" =~ localhost|127\.0\.0\.1 ]]; then
    VARS[$k]="https://$DOMAIN"
    echo "  $k -> https://$DOMAIN (was localhost)"
  fi
done

secrets=()
envs=()
for key in "${ORDER[@]}"; do
  name="$(printf '%s' "$key" | tr 'A-Z_' 'a-z-')"
  secrets+=("$name=${VARS[$key]}")
  envs+=("$key=secretref:$name")
done

echo "Pushing ${#ORDER[@]} variable(s) to $APP ..."
az containerapp secret set -g "$RG" -n "$APP" --secrets "${secrets[@]}" --output none
az containerapp update -g "$RG" -n "$APP" --set-env-vars "${envs[@]}" --output none

echo "Done. Variables set:"
printf '  %s\n' "${ORDER[@]}"
echo "A new revision is rolling out."
