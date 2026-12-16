#!/usr/bin/env bash
# A saída padrão contém só o módulo TS. Os totais vão para stderr.
set -euo pipefail
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
modo=${1:-}
if [[ "$modo" != "" && "$modo" != --completo ]]; then
  echo 'Use --completo para desativar a poda das casas da dama.' >&2
  exit 1
fi
gerar_tabela() {
  echo "$1 dimensões, lado $2, peça $3" >&2
  g++ -std=c++17 -O3 -DDIM="$1" -DSIDE="$2" -D"$3" finais-exatos.cpp -o "$tmp/finais"
  "$tmp/finais" "$modo"
}
echo '// Gerado por bots/gerar-finais.sh. Diferenças em base 36 entre entradas consecutivas.'
echo 'export const ENDGAMES = ['
gerar_tabela 3 8 QUEEN
for lado in 7 8; do
  gerar_tabela 4 "$lado" QUEEN
  gerar_tabela 4 "$lado" AMAZON
done
echo '] as const;'
