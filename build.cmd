@echo off
setlocal DisableDelayedExpansion
set "APP=%~dp0.project-config\tools\buildweave"
if exist "%APP%\BuildWeave.exe" (
    set ENTRY="%APP%\BuildWeave.exe"
) else (
    set ENTRY=python -I -B "%APP%\run.pyz"
)
if "%~1"=="" (
    %ENTRY% --desktop
    exit /b
)
if /i "%~1"=="--build" (
    if "%~2"=="" exit /b 2
    if not "%~3"=="" if /i not "%~3"=="--prepare" exit /b 2
    if not "%~4"=="" exit /b 2
    if /i "%~3"=="--prepare" (
        %ENTRY% --native web-app --prepare "%~2"
        if errorlevel 1 exit /b
    )
    %ENTRY% --build web-app --target "%~2"
    exit /b
)
if /i "%~1"=="--list" goto settings
if /i "%~1"=="--prepare" goto settings
if /i "%~1"=="--certificate" goto settings
if /i "%~1"=="--help" goto settings
echo Use --build TARGET or open the BuildWeave desktop.
exit /b 2
:settings
%ENTRY% --native web-app %*
exit /b
