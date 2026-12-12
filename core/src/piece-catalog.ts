export const PIECE_FAMILIES = {
  leap: "Saltos",
  ride: "Percursos",
  hurdle: "Com obstáculos",
  path: "Trajetos em etapas",
  directional: "Direcionais",
  compound: "Compostas",
  special: "Especiais",
} as const;

export type PieceFamily = keyof typeof PIECE_FAMILIES;
type Stop = "either" | "quiet" | "capture";
type Axes = "orthogonal" | "diagonal" | "queen";
type Heading = "forward" | "forward-long" | "forward-axis" | "crab" | "barc";

export type Movement =
  | { type: "leap"; steps: readonly number[]; stop: Stop; heading?: Heading }
  | {
      type: "ray"; direction: Axes | readonly number[];
      screens: number; adjacentScreen: boolean; first: boolean; cannon: boolean; edge: boolean; heading?: Heading;
    }
  | { type: "knight-path"; pivot: "orthogonal" | "diagonal"; hurdle: boolean }
  | { type: "bend"; pivot: "orthogonal" | "diagonal"; pivotStop: boolean; length: number }
  | { type: "rose" }
  | { type: "equihopper"; nonstop: boolean; queenLines?: boolean };

interface CatalogPiece {
  label: string;
  description: string;
  symbol: string;
  points: number;
  family: PieceFamily;
  movement: readonly Movement[];
}

const leap = (steps: readonly number[], stop: Stop = "either", heading?: Heading): Movement =>
  ({ type: "leap", steps, stop, heading });

const ray = (
  direction: Axes | readonly number[],
  options: Partial<{ screens: number; adjacentScreen: boolean; first: boolean; cannon: boolean; edge: boolean; heading: Heading }> = {},
): Movement => ({ type: "ray", direction, screens: 0, adjacentScreen: false, first: false, cannon: false, edge: false, ...options });

const knightPath = (pivot: "orthogonal" | "diagonal", hurdle = false): Movement =>
  ({ type: "knight-path", pivot, hurdle });

const bend = (pivot: "orthogonal" | "diagonal", pivotStop = true, length = 1): Movement =>
  ({ type: "bend", pivot, pivotStop, length });

const piece = (
  family: PieceFamily, label: string, symbol: string, points: number,
  description: string, ...movement: Movement[]
): CatalogPiece => ({ family, label, symbol, points, description, movement });

const wazir = leap([1]);
const ferz = leap([1, 1]);
const knight = leap([1, 2]);
const camel = leap([1, 3]);
const zebra = leap([2, 3]);
const alfil = leap([2, 2]);
const dabbaba = leap([2]);
const rook = ray("orthogonal");
const bishop = ray("diagonal");
const queen = ray("queen");
const nightrider = ray([1, 2]);
const mao = knightPath("orthogonal");
const moa = knightPath("diagonal");
const maoHopper = knightPath("orthogonal", true);
const moaHopper = knightPath("diagonal", true);
const griffon = bend("diagonal");
const manticore = bend("orthogonal");

// Os identificadores fazem parte do formato de jogos e templates salvos.
export const VARIANT_PIECES = {
  camel: piece("leap", "Camelo", "Ca", 3, "Salta 3 casas em um eixo e 1 em outro.", camel),
  zebra: piece("leap", "Zebra", "Ze", 3, "Salta 3 casas em um eixo e 2 em outro.", zebra),
  alfil: piece("leap", "Alfil", "Al", 2, "Salta 2 casas na diagonal, em dois eixos.", alfil),
  dabbaba: piece("leap", "Dabbaba", "Da", 2, "Salta 2 casas em um único eixo.", dabbaba),
  archbishop: piece("compound", "Arcebispo", "Ar", 7, "Move como bispo ou cavalo.", bishop, knight),
  chancellor: piece("compound", "Chanceler", "Ch", 9, "Move como torre ou cavalo.", rook, knight),
  joker: piece("special", "Coringa", "Co", 4, "Copia a última peça movida por um adversário. Como peão, anda uma casa, sem promoção ou en passant. Como rei, não faz roque."),

  ferz: piece("leap", "Ferz", "Fe", 2, "Anda 1 casa na diagonal, em dois eixos.", ferz),
  wazir: piece("leap", "Wazir", "Wa", 2, "Anda 1 casa em um único eixo.", wazir),
  antelope: piece("leap", "Antílope", "An", 3, "Salta 3 casas em um eixo e 4 em outro.", leap([3, 4])),
  flamingo: piece("leap", "Flamingo", "Fl", 2, "Salta 1 casa em um eixo e 6 em outro.", leap([1, 6])),
  giraffe: piece("leap", "Girafa", "Gi", 3, "Salta 1 casa em um eixo e 4 em outro.", leap([1, 4])),
  "root-fifty": piece("leap", "Raiz de 50", "R50", 3, "Salta 5 e 5 casas, ou 1 e 7 casas, em dois eixos.", leap([5, 5]), leap([1, 7])),
  alibaba: piece("compound", "Ali Babá", "Ab", 3, "Combina os saltos do Alfil e da Dabbaba.", alfil, dabbaba),
  canvasser: piece("compound", "Torre-camelo", "Tm", 8, "Combina os movimentos da Torre e os saltos do Camelo.", rook, camel),
  bison: piece("compound", "Bisão", "Bs", 5, "Combina os saltos do Camelo e da Zebra.", camel, zebra),
  carpenter: piece("compound", "Carpinteiro", "Cp", 4, "Combina os saltos do Cavalo e da Dabbaba.", knight, dabbaba),
  gnu: piece("compound", "Gnu", "Gn", 5, "Combina os saltos do Cavalo e do Camelo.", knight, camel),
  "newton-kangaroo": piece("compound", "Canguru de Newton", "Cn", 4, "Combina os saltos do Cavalo e do Alfil.", knight, alfil),
  commoner: piece("compound", "Plebeu", "Pl", 3, "Combina Ferz e Wazir. Pode ser capturado como uma peça comum.", ferz, wazir),
  okapi: piece("compound", "Ocapi", "Oc", 5, "Combina os saltos do Cavalo e da Zebra.", knight, zebra),
  phoenix: piece("compound", "Fênix", "Fx", 3, "Combina o passo do Wazir e o salto do Alfil.", wazir, alfil),
  wizard: piece("compound", "Mago", "Mg", 4, "Combina o salto do Camelo com o passo diagonal do Ferz.", camel, ferz),
  buffalo: piece("compound", "Búfalo", "Bf", 7, "Combina os saltos do Cavalo, do Camelo e da Zebra.", knight, camel, zebra),
  centaur: piece("compound", "Centauro", "Ct", 5, "Combina os movimentos do Plebeu e do Cavalo.", ferz, wazir, knight),
  champion: piece("compound", "Campeão", "Cm", 4, "Combina os movimentos do Wazir, da Dabbaba e do Alfil.", wazir, dabbaba, alfil),
  fad: piece("compound", "FAD", "Fad", 4, "Combina os movimentos do Ferz, do Alfil e da Dabbaba.", ferz, alfil, dabbaba),
  squirrel: piece("compound", "Esquilo", "Es", 5, "Combina os saltos do Alfil, da Dabbaba e do Cavalo.", alfil, dabbaba, knight),

  nightrider: piece("ride", "Nightrider", "Ni", 5, "Repete saltos de cavalo na mesma direção. Uma casa de pouso ocupada encerra o percurso.", nightrider),
  camelrider: piece("ride", "Camelrider", "Cr", 4, "Repete saltos de camelo na mesma direção até encontrar um pouso ocupado.", ray([1, 3])),
  zebrarider: piece("ride", "Zebrarider", "Zr", 4, "Repete saltos de zebra na mesma direção até encontrar um pouso ocupado.", ray([2, 3])),
  raven: piece("compound", "Corvo", "Cv", 9, "Combina os movimentos da Torre e do Nightrider.", rook, nightrider),
  "bishop-nightrider": piece("compound", "Bispo cavaleiro", "Bc", 8, "Combina Bispo e Nightrider. Conhecido como Unicorn em alguns catálogos.", bishop, nightrider),
  "queen-of-night": piece("compound", "Rainha da Noite", "Rn", 12, "Combina os movimentos da Rainha e do Nightrider.", queen, nightrider),
  rose: piece("ride", "Rosa", "Rs", 6, "Encadeia saltos de cavalo em arco, num único plano. Para ao capturar ou encontrar um bloqueio.", { type: "rose" }),
  edgehog: piece("ride", "Ouriço (Edgehog)", "Ou", 5, "Move como rainha se a origem ou o destino ficar na borda do tabuleiro.", ray("queen", { edge: true })),

  grasshopper: piece("hurdle", "Gafanhoto", "Ga", 4, "Nas linhas da rainha, pousa logo depois da primeira peça usada como apoio.", ray("queen", { screens: 1, first: true })),
  bishopper: piece("hurdle", "Gafanhoto diagonal", "Gd", 3, "Pousa logo depois da primeira peça em uma diagonal de bispo.", ray("diagonal", { screens: 1, first: true })),
  contragrasshopper: piece("hurdle", "Contra-gafanhoto", "Cg", 4, "Salta uma peça adjacente em linha de rainha e pode seguir até a próxima ocupação.", ray("queen", { screens: 1, adjacentScreen: true })),
  "knight-hopper": piece("hurdle", "Cavalo saltador", "CvS", 4, "Repete dois saltos de cavalo na mesma direção. O primeiro pouso precisa conter a peça de apoio.", ray([1, 2], { screens: 1, adjacentScreen: true, first: true })),
  rookhopper: piece("hurdle", "Gafanhoto ortogonal", "Go", 3, "Pousa logo depois da primeira peça em uma linha de torre.", ray("orthogonal", { screens: 1, first: true })),
  kangaroo: piece("hurdle", "Canguru de Dawson", "Cd", 4, "Nas linhas da rainha, pousa logo depois da segunda peça usada como apoio.", ray("queen", { screens: 2, first: true })),
  "hopper-lion": piece("hurdle", "Leão saltador", "Ls", 6, "Nas linhas da rainha, usa uma peça como apoio e pode seguir além dela até a próxima ocupação.", ray("queen", { screens: 1 })),
  rion: piece("hurdle", "Rion", "Ri", 4, "Move como Leão saltador nas linhas ortogonais.", ray("orthogonal", { screens: 1 })),
  "bishop-lion": piece("hurdle", "Leão diagonal", "Ld", 4, "Move como Leão saltador nas diagonais do bispo.", ray("diagonal", { screens: 1 })),
  pao: piece("hurdle", "Canhão (Pao)", "Pa", 5, "Desliza como torre nas casas vazias. Para capturar, precisa saltar sobre exatamente uma peça.", ray("orthogonal", { screens: 1, cannon: true })),
  vao: piece("hurdle", "Canhão diagonal (Vao)", "Va", 4, "Desliza como bispo nas casas vazias. Para capturar, precisa saltar sobre exatamente uma peça.", ray("diagonal", { screens: 1, cannon: true })),
  leo: piece("hurdle", "Canhão da rainha (Leo)", "Le", 7, "Desliza como rainha nas casas vazias. Para capturar, precisa saltar sobre exatamente uma peça.", ray("queen", { screens: 1, cannon: true })),
  equigrasshopper: piece("hurdle", "Gafanhoto equidistante", "Ge", 4, "Nas linhas da rainha, pousa à mesma distância depois de uma peça de apoio.", { type: "equihopper", nonstop: false, queenLines: true }),
  equihopper: piece("hurdle", "Equissaltador", "Eq", 5, "Pousa à mesma distância depois de uma peça de apoio. Outras peças na linha bloqueiam o salto.", { type: "equihopper", nonstop: false }),
  "nonstop-equihopper": piece("hurdle", "Equissaltador francês", "Ef", 6, "Pousa à mesma distância depois de uma peça de apoio, mesmo com outras casas ocupadas no percurso.", { type: "equihopper", nonstop: true }),

  mao: piece("path", "Mao", "Ma", 3, "Chega às casas do cavalo. O primeiro passo ortogonal precisa estar livre.", mao),
  moa: piece("path", "Moa", "Mo", 3, "Chega às casas do cavalo. O primeiro passo diagonal precisa estar livre.", moa),
  moo: piece("path", "Moo", "Mu", 4, "Pode usar o trajeto do Mao ou o do Moa para chegar ao destino.", mao, moa),
  "mao-hopper": piece("hurdle", "Mao saltador", "Ms", 3, "Chega às casas do cavalo quando a primeira casa ortogonal contém uma peça de apoio.", maoHopper),
  "moa-hopper": piece("hurdle", "Moa saltador", "Md", 3, "Chega às casas do cavalo quando a primeira casa diagonal contém uma peça de apoio.", moaHopper),
  "moo-hopper": piece("hurdle", "Moo saltador", "Mt", 4, "Pode usar um apoio na primeira casa do trajeto do Mao ou do Moa.", maoHopper, moaHopper),
  rhino: piece("compound", "Rinoceronte", "Rh", 4, "Combina os trajetos do Mao e os passos ortogonais do Wazir.", mao, wazir),
  griffon: piece("path", "Grifo (Aanca)", "Gr", 7, "Dá um passo diagonal e pode continuar ortogonalmente para fora.", griffon),
  manticore: piece("path", "Mantícora", "Mn", 7, "Dá um passo ortogonal e pode continuar diagonalmente para fora.", manticore),
  hippogriff: piece("path", "Hipogrifo", "Hi", 5, "Dá um passo diagonal e precisa deslizar ao menos 3 casas ortogonalmente para fora.", bend("diagonal", false, 3)),
  "murray-lion": piece("compound", "Leão de Murray", "Lm", 4, "Salta duas casas em linha de torre ou bispo. Também captura a uma casa nessas linhas.", dabbaba, alfil, leap([1], "capture"), leap([1, 1], "capture")),
  "crowned-rook": piece("compound", "Torre coroada", "Tc", 6, "Combina a Torre e um passo diagonal curto.", rook, ferz),
  "crowned-bishop": piece("compound", "Bispo coroado", "Bt", 5, "Combina o Bispo e um passo ortogonal curto.", bishop, wazir),

  lance: piece("directional", "Lança", "La", 3, "Desliza em linha reta para a frente pelo eixo de promoção.", ray("orthogonal", { heading: "forward" })),
  "shogi-knight": piece("directional", "Cavalo do Shogi", "Cs", 2, "Salta 2 casas para a frente e 1 lateralmente.", leap([1, 2], "either", "forward-long")),
  crab: piece("directional", "Caranguejo", "Cj", 3, "Salta 2 casas para a frente e 1 lateral, ou 1 para trás e 2 laterais.", leap([1, 2], "either", "crab")),
  barc: piece("directional", "Barc", "Ba", 3, "Salta 1 casa para a frente e 2 laterais, ou 2 para trás e 1 lateral.", leap([1, 2], "either", "barc")),
  "gold-general": piece("directional", "General de Ouro", "Or", 3, "Move 1 casa ortogonalmente, ou 1 casa na diagonal para a frente.", wazir, leap([1, 1], "either", "forward")),
  "silver-general": piece("directional", "General de Prata", "Pr", 3, "Dá um passo para a frente, ou um passo diagonal para a frente ou para trás.", leap([1], "either", "forward"), leap([1, 1], "either", "forward-axis")),
} as const;

export type VariantPieceKind = keyof typeof VARIANT_PIECES;
export const VARIANT_ALIASES: Partial<Record<VariantPieceKind, string>> = {
  archbishop: "archbishop cardinal cardeal princess princesa",
  chancellor: "marshal marshall marechal empress imperatriz",
  commoner: "man mann",
  gnu: "wildebeest",
  alibaba: "ali baba ali babá",
  alfil: "elefante elephant",
  dabbaba: "dabbabah máquina de guerra",
  phoenix: "waffle phoenix",
  "bishop-nightrider": "unicorn unicórnio alternate",
  griffon: "griffon gryphon aanca",
  "newton-kangaroo": "kangaroo newton",
  kangaroo: "kangaroo dawson",
  grasshopper: "grasshopper",
  rose: "rose",
  "shogi-knight": "honorable horse",
};

export const VARIANT_KINDS = Object.keys(VARIANT_PIECES) as VariantPieceKind[];
export const VARIANT_CAPTURE_POINTS = Object.fromEntries(
  VARIANT_KINDS.map((kind) => [kind, VARIANT_PIECES[kind].points]),
) as Record<VariantPieceKind, number>;
