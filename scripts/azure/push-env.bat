@echo off
rem Pushes .env.production (default) to the Azure Container App (see push-env.ps1).
rem Usage: push-env.bat [envfile ...]
rem Overrides: set AZ_RESOURCE_GROUP, AZ_CONTAINER_APP, APP_DOMAIN beforehand.
setlocal
if "%~1"=="" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0push-env.ps1"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0push-env.ps1" -Files %*
)
exit /b %ERRORLEVEL%
