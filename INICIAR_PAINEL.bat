@echo off
setlocal
set "ROOT_DIR=%~dp0"

if not exist "%ROOT_DIR%painel\.next\BUILD_ID" (
  echo ERRO: o Painel ainda nao foi instalado. Execute install.bat primeiro.
  pause
  exit /b 1
)

pushd "%ROOT_DIR%painel"
call npm start
set "EXIT_CODE=%ERRORLEVEL%"
popd

if not "%EXIT_CODE%"=="0" pause
exit /b %EXIT_CODE%
