import type { Board } from "./board";
import { addPositions, equals, signCombinations, subsets } from "./math";
import { VARIANT_PIECES, type Movement, type VariantPieceKind } from "./piece-catalog";
import type { Piece, PieceKind, Position } from "./types";

type Occupancy = (pos: Position) => Piece | null;
type Destination = readonly [to: Position, use: "either" | "quiet" | "capture"];
type Ray = Extract<Movement, { type: "ray" }>;
type Heading = Ray["heading"];

export function isVariantKind(kind: PieceKind | null): kind is VariantPieceKind {
  return kind !== null && Object.hasOwn(VARIANT_PIECES, kind);
}

const directionCache = new Map<string, Position[]>();

export function jumpDirections(dimensions: number, steps: readonly number[]): readonly Position[] {
  const key = dimensions + ":" + steps.join(",");
  const cached = directionCache.get(key);
  if (cached) return cached;
  const directions: Position[] = [];
  const orders = steps[0] !== steps[1] && steps.length === 2
    ? [steps, [...steps].reverse()]
    : [steps];
  for (const axes of subsets(dimensions, steps.length, steps.length)) {
    for (const signs of signCombinations(steps.length)) {
      for (const order of orders) {
        const direction = Array<number>(dimensions).fill(0);
        axes.forEach((axis, i) => { direction[axis] = order[i] * signs[i]; });
        directions.push(direction);
      }
    }
  }
  directionCache.set(key, directions);
  return directions;
}

function rayDirections(dimensions: number, direction: Ray["direction"]): readonly Position[] {
  if (direction === "orthogonal") return jumpDirections(dimensions, [1]);
  if (direction === "diagonal") return jumpDirections(dimensions, [1, 1]);
  if (direction === "queen") {
    return Array.from({ length: dimensions }, (_, i) => jumpDirections(dimensions, Array<number>(i + 1).fill(1))).flat();
  }
  return jumpDirections(dimensions, direction);
}

function matchesHeading(board: Board, player: number, direction: Position, heading: Heading): boolean {
  if (!heading) return true;
  const plane = board.promotions[player];
  if (plane === null) return false;
  // A metade do tabuleiro que contém o plano define o sentido fixo do exército.
  const forward = plane.value * 2 >= board.sizes[plane.axis] - 1 ? 1 : -1;
  const along = direction[plane.axis] * forward;
  switch (heading) {
    case "forward": return along > 0;
    case "forward-long": return along === 2;
    case "forward-axis": return along !== 0;
    case "crab": return along === 2 || along === -1;
    case "barc": return along === 1 || along === -2;
  }
}

function isEdge(board: Board, pos: Position): boolean {
  return pos.some((value, axis) => value === 0 || value === board.sizes[axis] - 1);
}

function* straight(
  board: Board, occupied: Occupancy, from: Position, direction: Position, rule: Ray,
): IterableIterator<Destination> {
  const needsEdge = rule.edge && !isEdge(board, from);
  let screens = 0;
  let start = from;
  if (rule.adjacentScreen) {
    start = addPositions(from, direction);
    const screen = occupied(start);
    if (!screen || screen.player < 0) return;
    screens = 1;
  }
  for (let to = addPositions(start, direction); board.isInside(to); to = addPositions(to, direction)) {
    const piece = occupied(to);
    // Paredes e pato bloqueiam trajetos. Só peças com dono servem de apoio.
    if (piece && piece.player < 0) break;
    if (screens < rule.screens) {
      if (piece) screens++;
      else if (rule.cannon) yield [to, "quiet"];
      continue;
    }
    if (!needsEdge || isEdge(board, to)) yield [to, rule.cannon ? "capture" : "either"];
    if (piece || rule.first) break;
  }
}

function* bent(
  board: Board, occupied: Occupancy, from: Position, rule: Extract<Movement, { type: "bend" }>,
): IterableIterator<Destination> {
  const first = rule.pivot === "orthogonal" ? [1] : [1, 1];
  const second = rule.pivot === "orthogonal" ? [1, 1] : [1];
  const continuations = jumpDirections(board.d, second);
  for (const step of jumpDirections(board.d, first)) {
    const pivot = addPositions(from, step);
    if (!board.isInside(pivot)) continue;
    if (rule.pivotStop) yield [pivot, "either"];
    if (occupied(pivot)) continue;
    for (const direction of continuations) {
      // A etapa longa segue um dos sentidos já escolhidos no passo inicial.
      const outward = step.some((sign, axis) => sign !== 0 && direction[axis] === sign);
      if (!outward) continue;
      let to = addPositions(pivot, direction);
      for (let distance = 1; board.isInside(to); distance++, to = addPositions(to, direction)) {
        if (distance >= rule.length) yield [to, "either"];
        if (occupied(to)) break;
      }
    }
  }
}

const ROSE_STEPS = [[2, 1], [1, 2], [-1, 2], [-2, 1], [-2, -1], [-1, -2], [1, -2], [2, -1]] as const;

function* rose(board: Board, occupied: Occupancy, from: Position): IterableIterator<Destination> {
  for (const [a, b] of subsets(board.d, 2, 2)) {
    for (let start = 0; start < ROSE_STEPS.length; start++) {
      for (const turn of [1, -1]) {
        const to = [...from];
        // O oitavo passo fecharia o arco na origem; o jogo exige mudar de casa.
        for (let i = 0; i < ROSE_STEPS.length - 1; i++) {
          const [x, y] = ROSE_STEPS[(start + i * turn + ROSE_STEPS.length) % ROSE_STEPS.length];
          to[a] += x;
          to[b] += y;
          if (!board.isInside(to)) break;
          yield [[...to], "either"];
          if (occupied(to)) break;
        }
      }
    }
  }
}

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

function clearToMidpoint(from: Position, midpoint: Position, occupied: Occupancy): boolean {
  const delta = midpoint.map((value, axis) => value - from[axis]);
  const divisor = delta.reduce((value, step) => gcd(value, Math.abs(step)), 0);
  for (let step = 1; step < divisor * 2; step++) {
    if (step === divisor) continue;
    if (occupied(from.map((value, axis) => value + (delta[axis] / divisor) * step))) return false;
  }
  return true;
}

function* hurdlePositions(board: Board): IterableIterator<Position> {
  for (const [pos, piece] of board.iterPieces()) {
    if (piece.player >= 0) yield pos;
  }
}

function* equihopper(
  board: Board, occupied: Occupancy, from: Position,
  rule: Extract<Movement, { type: "equihopper" }>, target?: Position,
): IterableIterator<Destination> {
  const midpoints = target
    ? [from.map((value, axis) => value + (target[axis] - value) / 2)]
    : hurdlePositions(board);
  for (const midpoint of midpoints) {
    if (equals(midpoint, from)) continue;
    const hurdle = occupied(midpoint);
    if (!hurdle || hurdle.player < 0) continue;
    const delta = midpoint.map((value, axis) => value - from[axis]);
    if (rule.queenLines) {
      const changes = delta.filter((value) => value !== 0);
      if (!changes.every((value) => Math.abs(value) === Math.abs(changes[0]))) continue;
    }
    const to = addPositions(midpoint, delta);
    if (board.isInside(to) && (rule.nonstop || clearToMidpoint(from, midpoint, occupied))) yield [to, "either"];
  }
}

function isAlongRay(from: Position, target: Position, direction: Position): boolean {
  const axis = direction.findIndex((value) => value !== 0);
  const steps = (target[axis] - from[axis]) / direction[axis];
  return steps > 0 && Number.isInteger(steps) &&
    direction.every((value, i) => from[i] + steps * value === target[i]);
}

export function* variantDestinations(
  board: Board, kind: VariantPieceKind, player: number, from: Position,
  occupied: Occupancy, target?: Position,
): IterableIterator<Destination> {
  for (const rule of VARIANT_PIECES[kind].movement) {
    switch (rule.type) {
      case "leap":
        for (const direction of jumpDirections(board.d, rule.steps)) {
          if (!matchesHeading(board, player, direction, rule.heading)) continue;
          const to = addPositions(from, direction);
          if (board.isInside(to)) yield [to, rule.stop];
        }
        break;
      case "ray":
        for (const direction of rayDirections(board.d, rule.direction)) {
          if ((!target || isAlongRay(from, target, direction)) &&
            matchesHeading(board, player, direction, rule.heading)) {
            yield* straight(board, occupied, from, direction, rule);
          }
        }
        break;
      case "knight-path":
        for (const direction of jumpDirections(board.d, [1, 2])) {
          const to = addPositions(from, direction);
          if (!board.isInside(to)) continue;
          const pivot = from.map((value, axis) => {
            const delta = direction[axis];
            return value + (rule.pivot === "diagonal" || Math.abs(delta) === 2 ? Math.sign(delta) : 0);
          });
          const screen = occupied(pivot);
          if (rule.hurdle ? screen && screen.player >= 0 : !screen) yield [to, "either"];
        }
        break;
      case "bend":
        yield* bent(board, occupied, from, rule);
        break;
      case "rose":
        yield* rose(board, occupied, from);
        break;
      case "equihopper":
        yield* equihopper(board, occupied, from, rule, target);
        break;
    }
  }
}
