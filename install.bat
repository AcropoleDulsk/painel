@echo off
setlocal
set "ROOT_DIR=%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo ERRO: Node.js nao foi encontrado. Instale o Node.js 20.9 ou superior e execute novamente.
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo ERRO: npm nao foi encontrado. Reinstale o Node.js incluindo o npm.
  exit /b 1
)

for /f %%v in ('node -p "Number(process.versions.node.split('.')[0])"') do set "NODE_MAJOR=%%v"
if %NODE_MAJOR% LSS 20 (
  echo ERRO: Node.js 20.9 ou superior e necessario.
  node --version
  exit /b 1
)

echo Instalando dependencias do Painel...
pushd "%ROOT_DIR%painel"
call npm ci
if errorlevel 1 goto :error
echo Preparando storage vazio ^(dados existentes sao preservados^)...
call npm run storage:init
if errorlevel 1 goto :error
echo Gerando a versao de producao do Painel...
call npm run build
if errorlevel 1 goto :error
popd

echo.
echo Instalacao concluida.
echo Para iniciar normalmente, execute INICIAR_PAINEL.bat.
echo Abra http://localhost:3000 e leia COMECE_AQUI.md.
exit /b 0

:error
set "EXIT_CODE=%ERRORLEVEL%"
echo.
echo ERRO: a instalacao nao foi concluida. Veja a mensagem acima e consulte docs\TROUBLESHOOTING.md.
popd 2>nul
exit /b %EXIT_CODE%
