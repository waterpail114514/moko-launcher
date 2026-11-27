param([ValidateSet('x64','arm64')][string]$Architecture='x64')
$ErrorActionPreference='Stop'
$taskRoot=Split-Path $PSScriptRoot -Parent
$taskVswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$taskVs=& $taskVswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $taskVs) { throw 'Visual C++ build tools are required' }
$taskOutput=Join-Path $taskRoot '.local/room-engine-build'
New-Item -ItemType Directory -Path $taskOutput -Force | Out-Null
$taskSource=Join-Path $taskRoot 'tools/room-engine/main.cpp'
$taskExe=Join-Path $taskRoot ('assets/runtime/moko-room-engine-win-'+$Architecture+'.exe')
$taskBuild=Join-Path $taskOutput ('build-'+$Architecture+'.cmd')
$taskText="@echo off`r`ncall `"$taskVs\VC\Auxiliary\Build\vcvarsall.bat`" $Architecture >nul`r`nif errorlevel 1 exit /b 1`r`ncl /nologo /std:c++17 /O1 /MT /W4 /WX /EHsc /DUNICODE /D_UNICODE `"$taskSource`" /Fo`"$taskOutput\room-$Architecture.obj`" /Fe`"$taskExe`" /link /SUBSYSTEM:CONSOLE /INCREMENTAL:NO`r`n"
$taskText=$taskText.Replace('@echo off','@echo off'+"`r`nchcp 65001 >nul")
[IO.File]::WriteAllText($taskBuild,$taskText,(New-Object Text.UTF8Encoding($false)))
& cmd.exe /d /c $taskBuild
if ($LASTEXITCODE -ne 0) { throw 'Room engine adapter compilation failed' }
Get-Item -LiteralPath $taskExe | Select-Object Name,Length
