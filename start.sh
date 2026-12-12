#!/bin/sh
# Inicia o xadrez em modo de produção: 1 processo = API + front estático (web/dist).
# Uso: ./start.sh
# Variáveis opcionais:
#   PORT          porta do servidor (padrão 4643)
#   XADREZ_DATA_DIR  dir dos JSONs de persistência (padrão ./server/data)
set -eu
cd "$(dirname "$0")"

# Segurança: instala as dependências de produção se ainda não houver.
if [ ! -d node_modules ]; then
  echo "node_modules ausente — rodando npm install --omit=dev…"
  npm install --omit=dev
fi

export XADREZ_SERVE_WEB=1
export PORT="${PORT:-4643}"

exec node server/dist/server.mjs
