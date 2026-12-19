import { NO_PLAYER, RANDOM_2D_PRESETS, standard2D, type PieceKind, type PromotionPlane, type Random2DPreset } from "../../core/src/index";
import type { TemplatePiece, TemplateRecord } from "./types";

export const TEMPLATE_CATALOG_VERSION = 3;
const COMPACT_4D_LAYOUT = "4d-quatro-bastioes";
export const COMPACT_4D_ID = `modelo-padrao-${COMPACT_4D_LAYOUT}`;

type LayoutPiece = readonly [kind: PieceKind, position: readonly number[]];
type WallRule = (position: number[]) => boolean;
/** Each source axis maps to a signed, one-based destination axis. */
type Orientation = number[];
type Layout = Omit<TemplateRecord, "creatorId" | "createdAt" | "playerColors">;

function identity(dimensions: number): Orientation {
  return Array.from({ length: dimensions }, (_, axis) => axis + 1);
}

function reflection(dimensions: number, ...axes: number[]): Orientation {
  return identity(dimensions).map((axis, i) => axes.includes(i) ? -axis : axis);
}

function orientations(dimensions: number, generators: Orientation[]): Orientation[] {
  const first = identity(dimensions);
  const group = new Map([[first.join(), first]]);
  for (const orientation of group.values()) {
    for (const generator of generators) {
      const next = generator.map(axis => Math.sign(axis) * orientation[Math.abs(axis) - 1]);
      group.set(next.join(), next);
    }
  }
  return [...group.values()];
}

function orient(position: readonly number[], orientation: Orientation, last: number): number[] {
  const transformed = Array<number>(position.length);
  orientation.forEach((axis, i) => {
    transformed[Math.abs(axis) - 1] = axis > 0 ? position[i] : last - position[i];
  });
  return transformed;
}

function nearBorder(position: number[], side: number, depth: number, axes = position.length): number {
  return position.slice(0, axes).filter(value => Math.min(value, side - 1 - value) < depth).length;
}

function cutCorners(side: number, depth: number, threshold = 2, axes?: number): WallRule {
  return position => nearBorder(position, side, depth, axes) >= threshold;
}

function layout(
  id: string,
  label: string,
  d: number,
  side: number,
  group: Orientation[],
  formation: LayoutPiece[],
  plane: number,
  walls?: WallRule,
  opposing = false,
): Layout {
  const numPlayers = group.length;
  const last = side - 1;
  const teams = opposing
    ? Array.from({ length: numPlayers }, (_, slot) => slot % 2)
    : undefined;
  if (teams) {
    const positive = group.filter(orientation => orientation[0] > 0);
    const negative = group.filter(orientation => orientation[0] < 0);
    group = positive.flatMap((orientation, index) => [orientation, negative[index]]);
  }

  const promotions: PromotionPlane[] = group.map(([axis]) => ({
    axis: Math.abs(axis) - 1, value: axis > 0 ? plane : last - plane,
  }));
  const pieces: TemplatePiece[] = group.flatMap((orientation, player) =>
    formation.map(([kind, position]) => ({ kind, player, position: orient(position, orientation, last) })));
  if (walls) {
    for (let index = 0; index < side ** d; index++) {
      const position = Array.from({ length: d }, (_, axis) => Math.floor(index / side ** axis) % side);
      if (walls(position)) pieces.push({ position, kind: "wall", player: NO_PLAYER });
    }
  }

  return { id: `modelo-padrao-${id}`, name: label, d, sizes: Array(d).fill(side), numPlayers, pieces, promotions, teams };
}

const pawnRow = (row: number, columns: number[]): LayoutPiece[] =>
  columns.map(column => ["pawn", [row, column]]);

function cross2D(side: number, depth: number, variant: boolean): Layout {
  const width = side - 2 * depth;
  const back: PieceKind[] = width === 4
    ? ["rook", "king", "bishop", "rook"]
    : width === 6
      ? ["rook", "knight", "king", "bishop", "knight", "rook"]
      : ["rook", "knight", "bishop", "king", "queen", "bishop", "knight", "rook"];
  const columns = back.map((_, index) => depth + index);
  const formation: LayoutPiece[] = back.map((kind, index) => [kind, [0, columns[index]]]);
  const pawnFiles = depth === 2 ? columns.slice(1, -1) : columns;
  const cornerWalls = cutCorners(side, depth);
  const group = orientations(2, [[2, -1]]);
  const wingWalls = new Set(depth === 2
    ? group.flatMap(orientation => [columns[0], columns.at(-1)!]
      .map(file => orient([1, file], orientation, side - 1).join()))
    : []);
  return layout(`2d-cruz-${side}`, `${variant ? "Variante" : "Padrão"} · 2D · 4 · Cruz ${side}×${side}`,
    2, side, group, [...formation, ...pawnRow(1, pawnFiles)],
    Math.floor(side / 2), position => cornerWalls(position) || wingWalls.has(position.join()));
}

function eightArms(side: 18 | 22): Layout {
  const back: PieceKind[] = side === 18
    ? ["rook", "knight", "king", "knight", "rook"]
    : ["rook", "knight", "bishop", "king", "queen", "knight", "rook"];
  const columns = back.map((_, index) => index + 3);
  const formation: LayoutPiece[] = back.map((kind, index) => [kind, [0, columns[index]]]);
  const group = orientations(2, [[2, -1], [1, -2]]);
  const dividers = new Set(group.map(orientation => orient([0, side / 2 - 1], orientation, side - 1).join()));
  const cornerWalls = cutCorners(side, 3);
  return layout(`2d-oito-setores-${side}`, `${side === 22 ? "Padrão" : "Variante"} · 2D · 8 · Oito setores ${side}×${side}`,
    2, side, group, [...formation, ...pawnRow(1, columns)],
    side / 2 + 1, position => cornerWalls(position) || dividers.has(position.join()));
}

/** Uma formação de nove casas, simétrica pela diagonal do plano de fundo. */
function planarArmy(offset: number): LayoutPiece[] {
  const rear: PieceKind[][] = [
    ["queen", "rook", "bishop"],
    ["rook", "king", "knight"],
    ["bishop", "knight", "unicorn"],
  ];
  return rear.flatMap((row, y) => row.flatMap((kind, z): LayoutPiece[] => [
    [kind, [0, offset + y, offset + z]], ["pawn", [1, offset + y, offset + z]],
  ]));
}

function addFourthAxis(formation: LayoutPiece[], center: number, lateral = 3): LayoutPiece[] {
  return [
    ...formation.map(([kind, position]): LayoutPiece => [kind, [...position, center]]),
    ...[-1, 1].flatMap((side): LayoutPiece[] => [
      ["balloon", [0, lateral, lateral, center + side]],
      ["pawn", [1, lateral, lateral, center + side]],
    ]),
  ];
}

function opposingFields(d: number, players: number, restricted: boolean): Layout {
  const side = d === 2 ? 14 : 8;
  const lateralSplits = Math.log2(players) - 1;
  const group = orientations(d, Array.from({ length: lateralSplits + 1 }, (_, axis) => reflection(d, axis)));
  const planar = planarArmy(1);
  const formation: LayoutPiece[] = d === 2 ? [
    ["king", [0, 3]], ["pawn", [1, 3]], ["bishop", [0, 2]], ["bishop", [0, 4]],
    ...pawnRow(1, [2, 4]),
  ] : d === 3 ? planar : addFourthAxis(planar, 2);
  const fields = players > 2 ? "Dois campos" : restricted ? "Duelo com corredores" : "Duelo aberto";
  const walls: WallRule | undefined = restricted && d > 2 ? position =>
    position[0] >= 2 && position[0] <= 5 &&
    position.slice(1).some(value => value === 0 || value === 7) : undefined;
  return layout(`${d}d-campos-${players}${restricted ? "-corredores" : ""}`,
    `${restricted && players === 2 ? "Variante" : "Padrão"} · ${d}D · ${players} · ${fields}`,
    d, side, group, formation, restricted ? Math.floor(side / 2) + 1 : side - 1, walls, players > 2);
}

function broadFront(d: number): Layout {
  const middle = [0, ...Array(d - 1).fill(3)];
  const rear: LayoutPiece[] = [["king", middle]];
  const front: LayoutPiece[] = [["pawn", [1, ...middle.slice(1)]]];
  for (const orientation of orientations(d - 1, middle.slice(1).map((_, axis) => reflection(d - 1, axis)))) {
    const corner = orient(Array(d - 1).fill(2), orientation, 6);
    const isSameSide = corner.every(value => value === corner[0]);
    rear.push([isSameSide ? (d === 3 ? "unicorn" : "balloon") : "bishop", [0, ...corner]]);
    front.push(["pawn", [1, ...corner]]);
  }
  for (let axis = 1; axis < d; axis++) {
    for (const offset of [-1, 1]) {
      const position = [...middle];
      position[axis] += offset;
      const kind = axis === 1 ? "rook" : axis === 2 ? "knight" : "unicorn";
      rear.push([kind, position]);
      front.push(["pawn", [1, ...position.slice(1)]]);
    }
  }
  const queen = [...middle.slice(1, -1), 5];
  rear.push(["queen", [0, ...queen]]);
  front.push(["pawn", [1, ...queen]]);
  return layout(`${d}d-frente-larga`, `Variante · ${d}D · 2 · Frentes largas`, d, 8,
    orientations(d, [reflection(d, 0)]), [...rear, ...front], 7);
}

const sectors3D: LayoutPiece[] = [
  ["king", [0, 2, 2]], ["knight", [0, 2, 3]], ["rook", [0, 3, 2]], ["unicorn", [0, 3, 3]],
  ["bishop", [1, 2, 2]], ["queen", [1, 3, 3]],
  ["pawn", [1, 2, 3]], ["pawn", [1, 3, 2]], ["pawn", [2, 2, 3]], ["pawn", [2, 3, 3]],
];
// Multiplicações por i e j, seguidas pela permutação cíclica de i, j e k.
// As 24 orientações levam o mesmo campo às 24 faces quadradas, orientando o avanço.
const quaternion: Orientation[] = [[2, -1, 4, -3], [3, -4, -1, 2], [1, 3, 4, 2]];

function compact4D(): Layout {
  const rear: PieceKind[][] = [
    ["bishop", "queen", "rook"],
    ["king", "unicorn", "knight"],
    ["rook", "knight", "balloon"],
  ];
  const formation = rear.flatMap((row, y) => row.map((kind, w): LayoutPiece => [kind, [0, 0, y + 1, w + 1]]));
  // Cada camada abre casas para desenvolver peças sem expor a formação inicial.
  const pawnLayers = [
    { x: 0, z: 1, rows: [".PP", ".PP", "P.."] },
    { x: 1, z: 0, rows: ["PPP", "PPP", "PPP"] },
    { x: 1, z: 1, rows: ["PP.", ".P.", "PP."] },
  ];
  for (const { x, z, rows } of pawnLayers) {
    rows.forEach((row, y) => [...row].forEach((cell, w) => {
      if (cell === "P") formation.push(["pawn", [x, z, y + 1, w + 1]]);
    }));
  }
  return layout(COMPACT_4D_LAYOUT, "Quatro bastiões 5×5×5×5", 4, 5,
    orientations(4, [quaternion[0]]), formation, 4, position => {
      const edge = (value: number) => value === 0 || value === 4;
      const [x, z, y, w] = position.map(edge);
      return ((x || z) && y && w) || (x && z && (y || w));
    });
}
// As quatro peças repetidas e os peões espelham os dois eixos da face.
const face4D: LayoutPiece[] = [
  ["king", [0, 0, 3, 3]], ["queen", [1, 2, 4, 4]], ["bishop", [0, 2, 4, 4]],
  ["unicorn", [0, 1, 3, 3]], ["balloon", [0, 1, 4, 4]],
  ["rook", [0, 1, 3, 4]], ["rook", [0, 1, 4, 3]],
  ["knight", [0, 2, 3, 4]], ["knight", [0, 2, 4, 3]],
  ["pawn", [1, 0, 3, 4]], ["pawn", [1, 0, 4, 3]], ["pawn", [2, 1, 3, 4]], ["pawn", [2, 1, 4, 3]],
];

function faces3D(d: number, players: number, label: string, generators: Orientation[], sector: boolean): Layout {
  const side = sector ? 8 : 9;
  const offset = players === 4 ? 1 : 3;
  const formation = sector ? sectors3D : planarArmy(offset);
  const army = d === 3 ? formation : sector ? addFourthAxis(formation, 3) : addFourthAxis(formation, 4, offset + 1);
  const walls = sector ? cutCorners(side, 2, 2, 3) : players === 4 ? undefined : (position: number[]) =>
    position.slice(0, 3).map(value => Math.min(value, side - 1 - value)).sort().join() === "1,2,3";
  return layout(`${d}d-faces-${players}`, `Padrão · ${d}D · ${players} · ${label}`,
    d, side, orientations(d, generators.map(generator => d === 4 ? [...generator, 4] : generator)),
    army, 5, walls);
}

function faces4D(players: number, label: string, generators: Orientation[], depth: number): Layout {
  const spread = players === 4 || players === 8;
  const side = spread ? 9 : 8;
  const formation: LayoutPiece[] = spread
    ? face4D.map(([kind, [x, z, y, w]]) => [kind, [x, z, y + 1, w + 1]])
    : face4D;
  return layout(`4d-faces-${players}${depth === 2 ? "-largas" : ""}`,
    `${depth === 3 ? "Padrão" : "Variante"} · 4D · ${players} · ${label}`, 4, side,
    orientations(4, generators), formation, spread ? 5 : 4,
    spread ? undefined : cutCorners(side, depth, 3));
}

export function makeTemplateCatalog(creatorId: string, createdAt: string): TemplateRecord[] {
  const classic = standard2D();
  const cycle = [2, 3, 1];
  const inverse = [-1, -2, -3];
  const evenFlips = [[-1, -2, 3], [-1, 2, -3]];
  const allFlips = [[-1, 2, 3], [1, -2, 3], [1, 2, -3]];
  const vertex: LayoutPiece[] = [
    ["king", [0, 2, 2]], ["queen", [0, 3, 3]], ["unicorn", [0, 1, 2]],
    ["bishop", [0, 1, 3]], ["rook", [0, 2, 3]], ["knight", [0, 3, 2]],
    ...[[1, 2], [1, 3], [2, 2], [2, 3], [3, 2], [3, 3]].map(
      ([y, z]): LayoutPiece => ["pawn", [1, y, z]]),
  ];
  const layouts: Layout[] = [
    {
      id: "modelo-padrao-2d-classico", name: "Padrão · 2D · 2 · Clássico 8×8", d: 2,
      sizes: [8, 8], numPlayers: 2, promotions: classic.promotions,
      pieces: [...classic.iterPieces()].map(([position, piece]) => ({ position: [...position], kind: piece.kind, player: piece.player })),
    },
    ...Object.entries(RANDOM_2D_PRESETS).map(([preset, { name, rows }]): Layout => ({
      id: `modelo-padrao-2d-${preset}`, name, preset: preset as Random2DPreset, d: 2,
      sizes: [rows, 8], numPlayers: 2, promotions: [{ axis: 0, value: rows - 1 }, { axis: 0, value: 0 }],
      pieces: [],
    })),
    cross2D(14, 3, false), cross2D(12, 2, true), cross2D(10, 2, true), cross2D(8, 2, true),
    opposingFields(2, 4, false), eightArms(22), eightArms(18),
    opposingFields(3, 2, false), opposingFields(3, 2, true), broadFront(3),
    faces3D(3, 3, "Três faces adjacentes", [cycle], false),
    faces3D(3, 4, "Cruz de quatro faces", [[2, -1, 3]], false),
    opposingFields(3, 4, false),
    faces3D(3, 6, "Seis faces", [cycle, inverse], false),
    layout("3d-oito-cantos", "Padrão · 3D · 8 · Oito cantos", 3, 8, orientations(3, allFlips),
      vertex, 5, cutCorners(8, 2, 3)),
    opposingFields(3, 8, false),
    faces3D(3, 12, "Doze setores", [cycle, ...evenFlips], true),
    faces3D(3, 24, "Vinte e quatro setores", [cycle, ...allFlips], true),
    opposingFields(4, 2, false), opposingFields(4, 2, true), broadFront(4),
    faces3D(4, 3, "Três faces adjacentes", [cycle], false),
    faces4D(4, "Quatro faces quadradas", [quaternion[0]], 3),
    opposingFields(4, 4, false),
    compact4D(),
    faces3D(4, 6, "Seis faces", [cycle, inverse], false),
    faces4D(8, "Oito faces quadradas", quaternion.slice(0, 2), 3),
    opposingFields(4, 8, false),
    faces3D(4, 12, "Doze setores", [cycle, ...evenFlips], true),
    opposingFields(4, 16, false),
    faces4D(24, "24 faces quadradas", quaternion, 3),
    faces4D(24, "24 faces com centro aberto", quaternion, 2),
  ];
  return layouts.map(item => ({ ...item, creatorId, createdAt, playerColors: null }));
}
