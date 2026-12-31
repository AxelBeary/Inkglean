@echo off
rem ============================================
rem Daily backup: DB + uploads (2026-08-11 user decision: keep 7 DB / 2 uploads, rotation built-in)
rem 815-b4 (2026-08-15): three backup tiers:
rem   daily   commission.db.bak-<ISO>          keep 7  (default; scheduled task 03:30)
rem   deploy  commission.db.bak-deploy-<ISO>   keep 2  (post-merge-deploy calls --tier deploy)
rem   weekly  commission.db.bak-weekly-<ISO>   keep 4  (Sunday after daily success: copy + rotate)
rem P0-1 (2026-08-13): after DB backup run SQLite integrity check (scripts/verify-backup.mjs);
rem abort (exit 1) unless VERIFY_OK, so a corrupted artifact never passes downstream.
rem Invoked by Windows scheduled task CommissionDailyBackup at 03:30 daily; log appended to data/backups/daily-backup.log
rem 2026-12-05: image has no npm/npx any more; call the precompiled dist/scripts/*.js directly (run from /app/server)
rem Host needs node (>=22.6) and server/ deps installed (better-sqlite3 for verification)
rem P2-E (2026-08-14): UTF-8 timestamps via scripts/backup-log.ps1 (no cmd %date%/%time% GBK garbage);
rem log rotation via scripts/rotate-log.ps1 (5MB x 3, best-effort)
rem 2026-09-29 (harness server-log finding): parameterless rotate-log.ps1 call sweeps its
rem MANAGED list (data/server.log, local non-Docker server log), same 5MB x 3 convention
rem Optional args: --tier <daily|deploy|weekly> (default daily)
rem NOTE: keep this file ASCII-only; non-ASCII bytes break cmd.exe batch parsing under GBK codepage
rem ============================================
setlocal EnableExtensions DisableDelayedExpansion
cd /d "%~dp0"
if not exist "%~dp0data\backups" mkdir "%~dp0data\backups"
set "BACKUP_LOG=%~dp0data\backups\daily-backup.log"
set "TMP_OUT=%TEMP%\commission-backup-out-%RANDOM%.txt"
rem Only fixed literals are passed to Docker. Never expand a caller's tier in a command.
set "BACKUP_OPTION=%~1"
set "BACKUP_ARG=%~2"
set "BACKUP_EXTRA=%~3"
setlocal EnableDelayedExpansion
if defined BACKUP_EXTRA goto :tier_invalid
if not defined BACKUP_OPTION if not defined BACKUP_ARG goto :tier_daily
if not "!BACKUP_OPTION!"=="--tier" goto :tier_invalid
if not defined BACKUP_ARG goto :tier_missing
if "!BACKUP_ARG!"=="daily" goto :tier_daily
if "!BACKUP_ARG!"=="deploy" goto :tier_deploy
if "!BACKUP_ARG!"=="weekly" goto :tier_weekly
:tier_invalid
endlocal
echo TIER_ARG_INVALID >> "%BACKUP_LOG%"
exit /b 1
:tier_missing
endlocal
echo TIER_ARG_MISSING >> "%BACKUP_LOG%"
exit /b 1
:tier_deploy
endlocal
set "BACKUP_TIER=deploy"
goto :tier_ready
:tier_weekly
endlocal
set "BACKUP_TIER=weekly"
goto :tier_ready
:tier_daily
endlocal
set "BACKUP_TIER=daily"
:tier_ready

rem ---- 0) log rotation (best-effort) + UTF-8 timestamped start marker ----
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\rotate-log.ps1" -Path "%BACKUP_LOG%"
if errorlevel 1 echo ROTATE_LOG_WARN: rotation failed, continuing >> "%BACKUP_LOG%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\rotate-log.ps1"
if errorlevel 1 echo ROTATE_MANAGED_WARN: managed-list rotation failed, continuing >> "%BACKUP_LOG%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "=== daily-backup start ==="
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "BACKUP_TIER=%BACKUP_TIER%"

rem ---- 1) DB backup (VACUUM INTO), capture BACKUP_OK path ----
docker compose exec -T -w /app/server web node dist/scripts/backup-db.js --tier "%BACKUP_TIER%" > "%TMP_OUT%" 2>&1
set "BACKUP_CODE=%ERRORLEVEL%"
type "%TMP_OUT%" >> "%BACKUP_LOG%"
if not "%BACKUP_CODE%"=="0" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "DB_BACKUP_FAILED"
  del "%TMP_OUT%" >nul 2>&1
  call :u01_watchdog
  exit /b 1
)

set "VERIFY_TARGET="
for /f "usebackq tokens=1,* delims= " %%A in ("%TMP_OUT%") do (
  if "%%A"=="BACKUP_OK" set "VERIFY_TARGET=%%B"
)
if not defined VERIFY_TARGET (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "BACKUP_ARTIFACT_NOT_FOUND"
  echo - FAILED to parse BACKUP_OK from backup-db.js output, backup artifact unverified >> "%BACKUP_LOG%"
  del "%TMP_OUT%" >nul 2>&1
  call :u01_watchdog
  exit /b 1
)

rem ---- 2) SQLite integrity verification (VERIFY_OK required, else abort) ----
where node >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "VERIFY_SKIPPED_NODE_MISSING: node not found on host, cannot verify backup, aborting"
  echo - Next: install Node.js 22.6+ or run from a machine with node on PATH, then re-run >> "%BACKUP_LOG%"
  del "%TMP_OUT%" >nul 2>&1
  call :u01_watchdog
  exit /b 1
)
node scripts\verify-backup.mjs "%VERIFY_TARGET%" >> "%BACKUP_LOG%" 2>&1
if errorlevel 1 (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "VERIFY_FAILED: backup artifact failed integrity check, aborting deploy chain"
  del "%TMP_OUT%" >nul 2>&1
  call :u01_watchdog
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "VERIFY_OK_RECORDED"

rem ---- 3) uploads backup ----
docker compose exec -T -w /app/server web node dist/scripts/backup-uploads.js >> "%BACKUP_LOG%" 2>&1
if errorlevel 1 (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "UPLOADS_BACKUP_FAILED"
  del "%TMP_OUT%" >nul 2>&1
  call :u01_watchdog
  exit /b 1
)

rem ---- 4) weekly promotion: Sunday only, copy the verified daily artifact, rotate weekly keep=4 ----
if not "%BACKUP_TIER%"=="daily" goto :after_weekly
powershell -NoProfile -Command "exit ([int](Get-Date).DayOfWeek)"
if errorlevel 1 goto :after_weekly
for %%F in ("%VERIFY_TARGET%") do set "BACKUP_FILENAME=%%~nxF"
set "WEEKLY_NAME=%BACKUP_FILENAME:commission.db.bak-=commission.db.bak-weekly-%"
copy /Y "%~dp0data\backups\%BACKUP_FILENAME%" "%~dp0data\backups\%WEEKLY_NAME%" >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "WEEKLY_COPY_FAILED %WEEKLY_NAME%"
  goto :after_weekly
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "WEEKLY_COPY_OK %WEEKLY_NAME%"
powershell -NoProfile -Command "$d=Split-Path -Parent $env:BACKUP_LOG; Get-ChildItem -LiteralPath $d -Filter 'commission.db.bak-weekly-????-??-??T??-??-??-???Z' -File | Sort-Object Name -Descending | Select-Object -Skip 4 | Remove-Item -Force"
if errorlevel 1 powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "WEEKLY_ROTATE_WARN weekly rotation failed"
:after_weekly

del "%TMP_OUT%" >nul 2>&1

rem ---- 5) U01 backup freshness watchdog (read-only report, appended last) ----
rem Runs after every branch above (success path here, abort paths via "call :u01_watchdog").
call :u01_watchdog
exit /b 0

rem ---- U01 watchdog subroutine: never changes the chain result, never writes outside the log ----
:u01_watchdog
where node >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "U01_WATCHDOG_SKIPPED_NODE_MISSING"
  goto :eof
)
node "%~dp0scripts\U01-backup-freshness.mjs" --repo "%~dp0." --no-task >> "%BACKUP_LOG%" 2>&1
set "U01_CODE=%ERRORLEVEL%"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\backup-log.ps1" -LogPath "%BACKUP_LOG%" -Message "U01_WATCHDOG_CODE=%U01_CODE%"
goto :eof
