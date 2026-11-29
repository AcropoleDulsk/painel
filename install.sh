#!/usr/bin/env sh
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

command -v node >/dev/null 2>&1 || {
  echo "ERRO: Node.js não foi encontrado. Instale o Node.js 20.9 ou superior e execute novamente."
  exit 1
}
command -v npm >/dev/null 2>&1 || {
  echo "ERRO: npm não foi encontrado. Reinstale o Node.js incluindo o npm."
  exit 1
}

NODE_MAJOR=$(node -p "Number(process.versions.node.split('.')[0])")
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "ERRO: Node.js 20.9 ou superior é necessário. Versão encontrada: $(node --version)"
  exit 1
fi

echo "Instalando dependências do Painel..."
(cd "$ROOT_DIR/painel" && npm ci)
echo "Preparando storage vazio (dados existentes são preservados)..."
(cd "$ROOT_DIR/painel" && npm run storage:init)
echo "Gerando a versão de produção do Painel..."
(cd "$ROOT_DIR/painel" && npm run build)

echo ""
echo "Instalação concluída."
echo "Para iniciar normalmente: cd painel && npm start"
echo "Abra http://localhost:3000 e leia COMECE_AQUI.md."
