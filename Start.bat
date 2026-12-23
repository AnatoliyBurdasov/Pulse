@echo off
setlocal EnableExtensions DisableDelayedExpansion
title English with Antony
pushd "%~dp0" || goto folder_error
if not exist "server.py" goto missing_files

py -3 -c "import sqlite3, sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if not errorlevel 1 goto use_py
python -c "import sqlite3, sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if not errorlevel 1 goto use_python
python3 -c "import sqlite3, sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if not errorlevel 1 goto use_python3
echo Install Python 3.10 or later from https://www.python.org/downloads/
echo Enable "Add Python to PATH" if offered. Then run Start.bat again.
goto failed

:use_py
py -3 server.py --open
if errorlevel 1 goto start_error
goto done

:use_python
python server.py --open
if errorlevel 1 goto start_error
goto done

:use_python3
python3 server.py --open
if errorlevel 1 goto start_error

:done
popd
exit /b 0

:missing_files
echo Extract the entire ZIP archive before opening Start.bat.
echo Keep Start.bat and server.py in the same folder.
goto failed

:start_error
echo Check the message above. English with Antony may already be running.

:failed
popd
pause
exit /b 1

:folder_error
echo Cannot open the Pulse folder. Extract the ZIP to a local folder.
pause
exit /b 1
