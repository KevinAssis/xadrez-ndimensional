/**
 * Layout automático da tela do jogo: dois modos, detectados pelas
 * proporções do viewport (sem configuração do usuário).
 *
 * - "portrait"  — viewport mais alto que largo: o tabuleiro preenche a
 *   largura do viewport (centrá-lo; nada além das barras de eixo/margens
 *   rouba espaço horizontal).
 * - "landscape" — viewport mais largo/igual: o tabuleiro preenche a altura
 *   (centrá-lo; as barras de eixo e as margens seguem as mesmas regras).
 */

export type AutoLayout = "portrait" | "landscape";

/** Resolve o modo efetivo pelo formato do viewport. */
export function resolveMode(vpW: number, vpH: number): AutoLayout {
  return vpH > vpW ? "portrait" : "landscape";
}

/** Chave obsoleta da configuração antiga (modos fixos). Ignorada e removida. */
export const LEGACY_LAYOUT_KEY = "xadrez-layout";
