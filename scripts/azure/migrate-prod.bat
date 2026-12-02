@echo off
rem Applies Prisma migrations to the production database (see migrate-prod.ps1).
rem Reads DATABASE_URL from the Container App secret, so run `az login` first.
rem Temporarily opens the PostgreSQL firewall for this machine's IP.
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0migrate-prod.ps1"
exit /b %ERRORLEVEL%
