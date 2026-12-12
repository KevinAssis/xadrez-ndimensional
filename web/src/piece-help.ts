import { VARIANT_PIECES, type Movement, type PieceKind, type VariantPieceKind } from "@core";
import { AXIS_LABELS } from "./piece-options.js";

export type Dimension = 2 | 3 | 4;
type Mark = "pass" | "pivot" | "screen" | "target" | "capture" | "wall" | "duck" | "rook";
export type Point = { at: number[]; mark: Mark };
export type Example = { title: string; note: string; points: Point[]; edge?: boolean; leap?: boolean };
type Article = { intro?: string; notes?: string[]; examples: Example[] };

export const markLabels: Record<Mark, string> = {
  pass: "Casa intermediária",
  pivot: "Casa da curva",
  screen: "Apoio",
  target: "Destino",
  capture: "Captura",
  wall: "Parede",
  duck: "Pato",
  rook: "Torre",
};

export const axesLessons: Record<Dimension, string[]> = {
  2: [
    "Leia cada casa como (X, Z). X é a coluna e Z é a linha neste guia. A origem vale (0, 0) para facilitar a contagem.",
    "Mudar só X ou só Z é um movimento ortogonal. Mudar os dois pela mesma distância em um único passo é um passo diagonal.",
  ],
  3: [
    "Imagine uma pilha de tabuleiros 2D. Cada tabuleiro da pilha tem um valor de Y. A mesma coluna X e linha Z aparecem em todos eles.",
    "Em (X, Z, Y), compare um número por vez. (0, 0, 0) → (0, 0, 1) sobe um tabuleiro na pilha e fica na mesma casa desse novo tabuleiro. Já (0, 0, 0) → (1, 1, 1) muda coluna, linha e tabuleiro em um único passo.",
  ],
  4: [
    "Imagine várias pilhas de tabuleiros 2D lado a lado. Y escolhe o tabuleiro dentro da pilha. W escolhe a pilha. Assim, (0, 0, 1, 2) é a mesma coluna e linha da origem, no tabuleiro Y = 1 da pilha W = 2.",
    "Compare os quatro números para ler um lance. De (0, 0, 0, 0) a (1, 1, 1, 1), cada eixo varia em uma casa. É um passo só, que muda coluna, linha, tabuleiro e pilha ao mesmo tempo.",
  ],
};

function builder(d: Dimension) {
  const point = (mark: Mark, ...at: number[]): Point =>
    ({ mark, at: Array.from({ length: d }, (_, axis) => at[axis] ?? 0) });
  const line = (step: number[], marks: Mark[]) =>
    marks.map((mark, i) => point(mark, ...step.map((n) => n * (i + 1))));
  return { point, line };
}

const axisCount = ["", "um eixo", "dois eixos", "três eixos", "quatro eixos"];
const axisWord = ["", "uma", "duas", "três", "quatro"];

export function exactSlide(d: Dimension, count: number): Example {
  const { line } = builder(d);
  // Mostra a passagem de fatia mesmo nos exemplos de um ou dois eixos.
  const step = Array.from({ length: d }, (_, i) => Number(i >= d - count));
  const axes = AXIS_LABELS.slice(d - count, d).join(", ").replace(/, ([^,]*)$/, " e $1");
  return {
    title: count === 1 ? "Linha de um eixo" : "Diagonal de " + axisCount[count],
    note: `A cada passo, avance uma casa em ${axes}. ${count < d ? "Mantenha os demais valores. " : ""}Neste exemplo, o destino fica a dois passos, com a casa intermediária livre.`,
    points: line(step, ["pass", "target"]),
  };
}

function jumpVector(d: Dimension, steps: readonly number[], directional = false): number[] {
  if (steps.length === 1) return directional
    ? [0, steps[0]]
    : Array.from({ length: d }, (_, i) => i === d - 1 ? steps[0] : 0);
  if (directional) return d === 2 ? [steps[0], steps[1]] : [0, steps[1], ...Array<number>(d - 3).fill(0), steps[0]];
  const vector = Array<number>(d).fill(0);
  vector[d - 2] = steps[0];
  vector[d - 1] = steps[1];
  return vector;
}

const forwardNote = "A frente das peças direcionais é fixa. O eixo vem do plano de promoção. Se o plano fica na metade dos valores altos (incluindo o meio), avançar é aumentar esse valor. Caso contrário, é diminuir. Aqui a frente é +Z.";

function leapExamples(d: Dimension, rule: Extract<Movement, { type: "leap" }>): Example[] {
  const { point } = builder(d);
  const headings = rule.heading === "crab" ? [[1, 2], [2, -1]]
    : rule.heading === "barc" ? [[2, 1], [1, -2]]
    : rule.heading === "forward-axis" ? [[1, 1], [1, -1]]
    : [rule.steps];
  return headings.map((steps) => {
    const leap = Math.max(...steps.map(Math.abs)) > 1;
    const move = rule.stop === "capture" ? "Captura" : leap ? "Salto" : "Passo";
    const backward = steps.some(step => step < 0) ? " para trás" : "";
    return {
      title: move + backward + " " + steps.map(Math.abs).join(" × "),
      note: rule.stop === "capture"
        ? "Esta opção só vale com uma peça adversária no destino."
        : !leap
          ? "Pode ocupar a casa vazia ou capturar uma peça adversária nela."
          : "Conte o deslocamento em cada eixo. A peça salta direto para a casa marcada, mesmo que haja peças entre a origem e o destino.",
      points: [point(rule.stop === "capture" ? "capture" : "target", ...jumpVector(d, steps, !!rule.heading))],
      leap,
    };
  });
}

function rayExamples(d: Dimension, rule: Extract<Movement, { type: "ray" }>): Example[] {
  const { line } = builder(d);
  const direction = rule.direction;
  const repeat = typeof direction !== "string";
  const step = jumpVector(d, repeat ? direction : direction === "orthogonal" ? [1] : [1, 1], !!rule.heading);
  if (rule.cannon) return [
    { title: "Andar em linha livre", note: "As casas vazias antes do apoio permitem deslocamento.", points: line(step, ["pass", "target", "screen"]) },
    { title: "Capturar depois do apoio", note: "Salte sobre exatamente uma peça de qualquer jogador. A primeira peça depois do apoio precisa ser adversária para ser capturada. Casas vazias depois do apoio servem apenas para atravessar.", points: line(step, ["screen", "pass", "capture"]) },
  ];
  if (rule.screens > 0) {
    const before: Mark[] = rule.adjacentScreen ? [] : ["pass"];
    const between: Mark[] = rule.screens === 2 ? ["pass", "screen"] : [];
    const after: Mark[] = rule.first ? [] : ["pass"];
    return [{
      title: rule.screens === 2 ? "Dois apoios" : "Um apoio",
      note: [
        rule.adjacentScreen ? repeat ? "O primeiro pouso do salto deve ter uma peça." : "A casa vizinha deve ter uma peça." : "Procure o apoio ao longo da linha.",
        rule.screens === 2 ? "Conte duas peças com dono." : "O apoio pode pertencer a qualquer jogador.",
        rule.first ? "Pouse imediatamente depois do último apoio." : "Depois do apoio, siga pela mesma linha até uma casa vazia ou capture na primeira ocupada por um adversário.",
      ].join(" "),
      points: line(step, [...before, "screen", ...between, ...after, "target"]),
      leap: repeat,
    }];
  }
  if (rule.edge) return [{
    title: "Do interior até a borda",
    points: line([1, 0], ["pass", "target"]),
    edge: true,
    note: "Neste exemplo, siga a linha até a borda marcada. A partir de uma borda, também é possível parar em uma casa interna. Em 3D e 4D basta que um dos eixos esteja em seu valor mínimo ou máximo.",
  }];
  if (repeat) return [{
    title: "Repetir o salto " + direction.join(" × "),
    note: "Repita o mesmo deslocamento, mantendo os eixos, os sentidos e a distância em cada eixo. Pode parar em um pouso vazio ou capturar no primeiro pouso ocupado por um adversário. Uma peça ali encerra o percurso.",
    points: line(step, ["pass", "target"]),
    leap: true,
  }];
  if (rule.heading) return [{
    title: "Deslizar para a frente", note: "Neste exemplo, aumente Z a cada passo. Mantenha todos os outros eixos fixos e pare antes de um bloqueio ou sobre a primeira peça adversária.",
    points: line(step, ["pass", "target"]),
  }];
  const counts = direction === "queen" ? Array.from({ length: d }, (_, i) => i + 1) : [direction === "orthogonal" ? 1 : 2];
  return counts.map((count) => exactSlide(d, count));
}

function variantExamples(d: Dimension, rule: Movement): Example[] {
  const { point, line } = builder(d);
  switch (rule.type) {
    case "leap": return leapExamples(d, rule);
    case "ray": return rayExamples(d, rule);
    case "knight-path": {
      const orthogonal = rule.pivot === "orthogonal";
      const to = jumpVector(d, [1, 2]);
      return [{
        title: (orthogonal ? "Primeiro passo ortogonal" : "Primeiro passo diagonal") + (rule.hurdle ? " com apoio" : ""),
        note: (orthogonal ? "Dê o primeiro passo no eixo que varia em duas casas. Complete com um passo diagonal." : "Dê o primeiro passo nos dois eixos do salto. Complete no eixo que varia em duas casas.")
          + (rule.hurdle ? " A casa da curva precisa conter uma peça de qualquer jogador, que permanece ali." : " A casa da curva precisa estar vazia."),
        points: [point(rule.hurdle ? "screen" : "pivot", ...to.map(n => orthogonal && n === 1 ? 0 : Math.sign(n))), point("target", ...to)],
      }];
    }
    case "bend": {
      const orthogonal = rule.pivot === "orthogonal";
      const pivot = jumpVector(d, orthogonal ? [1] : [1, 1]);
      const step = jumpVector(d, orthogonal ? [1, 1] : [1]);
      const length = Math.max(2, rule.length);
      return [{
        title: orthogonal ? "Passo ortogonal, depois diagonal" : "Passo diagonal, depois linha reta",
        note: (orthogonal ? "Na etapa diagonal, continue no mesmo sentido do primeiro passo e acrescente um eixo lateral." : "Na etapa reta, escolha um dos eixos do primeiro passo e continue no mesmo sentido.")
          + (rule.pivotStop ? " Você também pode terminar na casa da curva." : " Depois da curva, percorra pelo menos três casas.")
          + " Para continuar além da curva, todas as casas até o destino precisam estar livres.",
        points: [point("pivot", ...pivot), ...line(step, [...Array<Mark>(length - 1).fill("pass"), "target"])
          .map(({ mark, at }) => point(mark, ...at.map((n, i) => n + pivot[i])))],
      }];
    }
    case "rose": return [{
      title: "Três saltos de um arco",
      note: "Cada pouso usa um salto de cavalo. O sentido gira no mesmo plano a cada salto. Você pode parar em qualquer pouso livre. O percurso termina na primeira ocupação, na borda se o próximo salto sair do tabuleiro, ou depois de sete saltos. Em 3D e 4D, escolha dois eixos e mantenha os demais fixos durante todo o arco.",
      points: [[2, 1], [3, 3], [2, 5]].map((at, i) => point(i === 2 ? "target" : "pass", ...jumpVector(d, at))),
      leap: true,
    }];
    case "equihopper": {
      const examples: Example[] = [{
        title: "Apoio no ponto médio",
        note: (rule.queenLines ? "Escolha um apoio em linha de Rainha." : "Escolha uma peça de qualquer jogador como apoio, em qualquer direção.")
          + " Da origem ao apoio e do apoio ao destino, repita o mesmo deslocamento em cada eixo. "
          + (rule.nonstop ? "As outras ocupações no trajeto podem ser saltadas." : "As demais casas exatamente sobre essa linha devem estar vazias."),
        points: line(jumpVector(d, rule.queenLines ? [1, 1] : [1, 2]), ["screen", "target"]),
        leap: true,
      }];
      if (rule.nonstop) examples.push({
        title: "Saltar sobre um obstáculo extra",
        note: "A Parede está no trajeto, mas o apoio é a peça a duas casas da origem. O Equissaltador francês passa pela Parede e pousa duas casas depois do apoio.",
        points: [
          point("wall", 1, 0),
          point("screen", 2, 0),
          point("target", 4, 0),
        ],
        leap: true,
      });
      return examples;
    }
  }
}

function baseArticle(kind: PieceKind, d: Dimension): Article {
  const { point, line } = builder(d);
  const slides = (start: number, end: number) =>
    Array.from({ length: end - start + 1 }, (_, i) => exactSlide(d, start + i));
  const allSlides = "Escolha quantos eixos vão mudar. A cada passo, cada eixo escolhido varia uma casa, sempre no mesmo sentido. Os outros eixos ficam fixos.";
  const knight = leapExamples(d, { type: "leap", steps: [1, 2], stop: "either" });
  switch (kind) {
    case "rook": return {
      intro: "Desliza em um único eixo por vez, em qualquer sentido.",
      notes: ["Em 3D e 4D, pode trocar de fatia mantendo a linha e a coluna. Qualquer eixo pode ser escolhido para cada lance."],
      examples: slides(1, 1),
    };
    case "bishop":
    case "unicorn":
    case "balloon": {
      const count = kind === "bishop" ? 2 : kind === "unicorn" ? 3 : 4;
      return {
        intro: `Desliza mudando exatamente ${axisCount[count]} ao mesmo tempo. Em cada passo, varia uma casa em cada eixo escolhido.`,
        notes: [count < d ? `Escolha ${axisCount[count]} dentre os ${d} disponíveis. Os eixos restantes ficam com o mesmo valor durante todo o lance.`
          : `O lance varia ${axisWord[count]} coordenadas e mantém a mesma distância em todas elas. Cada eixo pode aumentar ou diminuir independentemente.`],
        examples: slides(count, count),
      };
    }
    case "queen": return { intro: allSlides, examples: slides(1, d) };
    case "amazon": return { intro: "A cada lance, escolhe entre um movimento de Rainha e um salto de Cavalo.", notes: [allSlides], examples: [...slides(1, d), ...knight] };
    case "knight": return {
      intro: "Salta duas casas em um eixo e uma casa em outro. Pode saltar sobre peças, Pato e Parede.",
      notes: ["Escolha dois eixos, decida qual varia duas casas e escolha o sentido de cada um. Os eixos restantes ficam fixos."],
      examples: knight,
    };
    case "king": return {
      intro: "Dá um passo em um ou mais eixos. Cada coordenada pode aumentar em uma casa, diminuir em uma casa ou ficar fixa.",
      notes: [
        "Fora do modo Pato, proteja seu rei do xeque. Com dois jogadores, o xeque-mate encerra a partida. Com mais jogadores, as regras da partida também podem permitir capturar o rei.",
        "No roque, o Rei percorre duas casas em direção à Torre, e a Torre ocupa a casa que o Rei cruzou. Ambos devem estar sem movimentos anteriores, alinhados num único eixo lateral, distantes pelo menos três casas e com o caminho livre. Fora do modo Pato, a origem, a casa atravessada e o destino do Rei precisam estar seguros.",
      ],
      examples: [
        ...slides(1, d).map(({ title, points }) => ({
          title: title.replace("Linha", "Passo"),
          note: "Mude uma casa em cada eixo escolhido e termine na casa imediatamente vizinha nessa direção.",
          points: [{ ...points[0], mark: "target" as const }],
        })),
        { title: "Roque", note: "O Rei termina em (2, 0…) e a Torre vai para (1, 0…), a casa que ele cruzou.", points: line([1, 0], ["pass", "target", "rook"]) },
      ],
    };
    case "pawn": {
      const sideways = Array.from({ length: d }, () => 1);
      return {
        intro: "Avança pelo eixo de promoção, sempre em direção ao seu plano. Para capturar, combina esse avanço com um passo lateral.",
        notes: [
          "No primeiro lance do peão, é permitido avançar duas casas se ambas estiverem livres e o avanço terminar no plano de promoção ou antes dele. Ao chegar ao plano, o peão vira uma das peças de promoção permitidas.",
          "En passant só vale imediatamente após o duplo passo de um peão adversário no mesmo eixo de avanço. Os peões devem terminar lado a lado em um único eixo lateral. Seu peão vai para a casa que o adversário pulou e o remove.",
        ],
        examples: [
          { title: "Avançar", note: "Aqui o plano de promoção está adiante em +Z. A primeira casa e o destino estão vazios, permitindo o avanço duplo do primeiro lance.", points: line([0, 1], ["pass", "target"]) },
          { title: "Capturar na diagonal", note: "Avance uma casa rumo à promoção e varie uma casa em qualquer conjunto de eixos laterais. Este exemplo usa todos os laterais disponíveis. Para cada lateral, você escolhe o sentido.", points: [point("capture", ...sideways)] },
        ],
      };
    }
    case "joker": return {
      intro: "Copia o padrão de movimento usado no último lance de outro jogador. Até ter um padrão para copiar, fica imóvel.",
      notes: [
        "Se copiar o Peão, anda uma casa, captura na diagonal em direção ao seu plano de promoção e fica sem duplo passo, promoção ou en passant. Como Rei, pode dar os passos do Rei e fica sem roque.",
        "Se outro Coringa fizer um lance, o padrão copiado é o que ele usou. Quando outro jogador promove um Peão, o padrão desse lance ainda é o do Peão.",
      ],
      examples: [exactSlide(d, 1), ...knight].map(({ title, note, ...example }, i) => ({
        ...example, title: i === 0 ? "Depois de uma Torre" : "Depois de um Cavalo",
        note: (i === 0 ? "O adversário jogou com uma Torre. " : "O adversário jogou com um Cavalo. ") + note,
      })),
    };
    case "wall": return {
      intro: "Ocupa uma casa como obstáculo permanente. Fica imóvel, sem dono, e bloqueia deslocamentos contínuos.",
      notes: ["Uma Parede nunca pode ser ocupada, capturada ou usada como apoio. Saltos diretos podem passar por cima dela."],
      examples: [{ title: "Torre diante de uma Parede", note: "A Torre pode parar nas casas livres antes da Parede. A Parede interrompe a linha.", points: line([1, 0], ["target", "wall"]) }],
    };
    case "duck": return {
      intro: "No modo Pato, de 2 a 24 jogadores compartilham um Pato neutro.",
      notes: [
        "Primeiro mova sua peça. Depois coloque o Pato em outra casa vazia, inclusive a que sua peça acabou de liberar. O Pato bloqueia trajetos, fica fora das capturas e nunca serve de apoio.",
        "Não há xeque nem xeque-mate. Capturar um Rei elimina seu dono. Se a partida continuar, ainda é preciso mover o Pato. A captura do último Rei adversário encerra a partida sem recolocar o Pato.",
        "Com três ou mais jogadores, o criador decide se as peças de quem foi eliminado saem ou ficam inertes e capturáveis.",
        "Quem começa o turno sem lances legais vence por afogamento, mesmo que vários adversários ainda tenham Rei.",
      ],
      examples: [{ title: "Torre diante do Pato", note: "O Pato bloqueia o caminho da Torre enquanto está nessa casa. Um salto direto pode passar por cima dele.", points: line([1, 0], ["target", "duck"]) }],
    };
    default:
      return { examples: [] };
  }
}

export function pieceArticle(kind: PieceKind, d: Dimension): Article {
  if (!Object.hasOwn(VARIANT_PIECES, kind) || kind === "joker") return baseArticle(kind, d);
  const { description, movement } = VARIANT_PIECES[kind as VariantPieceKind];
  const notes: string[] = [];
  if (movement.length > 1) notes.push("Cada exemplo mostra uma opção independente. Escolha uma delas a cada lance.");
  if (movement.some(rule => "heading" in rule && rule.heading)) notes.push(forwardNote);
  if (movement.some(rule => rule.type === "leap" && rule.steps.length === 2)) {
    notes.push("Para mover em dois eixos, os demais ficam fixos. Quando a regra pede frente ou trás, use o eixo da promoção e escolha um eixo lateral. Nos demais casos, escolha livremente os eixos e os sentidos.");
  }
  return { intro: description, notes, examples: movement.flatMap(rule => variantExamples(d, rule)) };
}
