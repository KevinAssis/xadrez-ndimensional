import { Move, Piece, Position } from "./types";
import type { Board } from "./board";
import { addPositions, posKey, signCombinations, subsets } from "./math";
import { kingUnderAttack, type AttackOverride } from "./rules";
import { isVariantKind, jumpDirections, variantDestinations } from "./variant-moves";

function slide(
  board: Board,
  from: Position,
  dir: Position
): Move[] {
  const moves: Move[] = [];
  let cur: Position = from;
  while (true) {
    const next: Position = addPositions(cur, dir);
    if (!board.isInside(next)) break;
    const occ = board.get(next);
    if (occ) {
      // Parede: bloqueia o caminho e não pode ser capturada.
      if (occ.player < 0) break;
      if (occ.player !== board.currentPlayer) {
        moves.push({ from, to: next, captures: true });
      }
      break;
    }
    moves.push({ from, to: next, captures: false });
    cur = next;
  }
  return moves;
}

// A geometria depende só do número de dimensões. A borda é verificada
// durante o percurso, inclusive em tabuleiros com eixos de tamanhos diferentes.
const directionsByDimension = [2, 3, 4].map((dimension) => {
  const directions = subsets(dimension, 1).map((axes) => signCombinations(axes.length).map((signs) => {
    const vector = Array<number>(dimension).fill(0);
    axes.forEach((axis, i) => { vector[axis] = signs[i]; });
    return vector;
  }));
  return {
    king: directions.flat(),
    sliders: [1, 2, 3, 4].map((axes) => subsets(dimension, axes, axes).flatMap((subset) => {
      const signs = signCombinations(axes);
      // Preserva a ordem das torres, primeiro o sentido positivo.
      if (axes === 1) signs.reverse();
      return signs.map((values) => {
        const vector = Array<number>(dimension).fill(0);
        subset.forEach((axis, i) => { vector[axis] = values[i]; });
        return vector;
      });
    })),
  };
});

function slideMoves(board: Board, from: Position, axes: number): Move[] {
  const directions = directionsByDimension[board.d - 2].sliders[axes - 1];
  return directions.flatMap((dir) => slide(board, from, dir));
}

export function kingNeighbors(board: Board, from: Position): Position[] {
  return directionsByDimension[board.d - 2].king.map(dir => addPositions(from, dir)).filter(to => board.isInside(to));
}

function kingMoves(board: Board, from: Position): Move[] {
  const res = castleMoves(board, from);
  for (const dir of directionsByDimension[board.d - 2].king) {
    const to = addPositions(from, dir);
    if (!board.isInside(to)) continue;
    const occ = board.get(to);
    if (occ && (occ.player < 0 || occ.player === board.currentPlayer)) continue;
    res.push({ from, to, captures: !!occ });
  }
  return res;
}

/**
 * Roque generalizado: o rei e a torre estão na mesma "fila de fundo" —
 * mesma posição ao longo do eixo de promoção — e são colineares ao longo
 * de exatamente um eixo lateral. Distância >= 3; casas estritamente entre
 * vazio; rei e torre nunca se moveram (por jogador + torre-id).
 * O rei avança 2 passos em direção à torre (landing = K1+2); a torre vai
 * para a casa que o rei cruzou (K1).
 */
function castleMoves(board: Board, from: Position): Move[] {
  const d = board.d;
  const piece = board.get(from);
  if (!piece || piece.kind !== "king") return [];
  const player = piece.player;
  if (board.kingMovedBy(player)) return [];

  const plane = board.promotions[player];
  if (plane === null) return [];
  const axis = plane.axis;

  const laterals = Array.from({ length: d }, (_, i) => i).filter(
    (i) => i !== axis
  );
  const res: Move[] = [];

  for (const { id, pos: rook } of board.unmovedRooks(player)) {
    if (rook[axis] !== from[axis]) continue;
    const diffAxes = laterals.filter((i) => rook[i] !== from[i]);
    if (diffAxes.length !== 1) continue;
    const la = diffAxes[0];
    const dist = Math.abs(rook[la] - from[la]);
    if (dist < 3) continue;
    const dir = rook[la] > from[la] ? 1 : -1;

    // Casas estritamente entre rei e torre vazias (nem parede).
    let clear = true;
    for (let step = 1; step < dist; step++) {
      const sq = from.map((v, i) => (i === la ? v + dir * step : v));
      if (board.get(sq) !== null) { clear = false; break; }
    }
    if (!clear) continue;

    const k1 = from.map((v, i) => (i === la ? v + dir : v));
    const k2 = from.map((v, i) => (i === la ? v + 2 * dir : v));
    res.push({
      from,
      to: k2,
      captures: false,
      castling: { rookFrom: rook, rookTo: k1 },
    });
  }
  return res;
}

function knightMoves(board: Board, from: Position): Move[] {
  const moves: Move[] = [];
  for (const direction of jumpDirections(board.d, [1, 2])) {
    const to = addPositions(from, direction);
    if (!board.isInside(to)) continue;
    const target = board.get(to);
    if (target && (target.player < 0 || target.player === board.currentPlayer)) continue;
    moves.push({ from, to, captures: target !== null });
  }
  return moves;
}

/**
 * Casa não passa além do plano de promoção: ainda está "antes" (lado de
 * aproximação) ou exatamente sobre o plano.
 */
function onOrBefore(
  p: Position,
  a: number,
  v: number,
  toward: 1 | -1
): boolean {
  return toward === 1 ? p[a] <= v : p[a] >= v;
}

function pawnMoves(board: Board, from: Position, piece: Piece): Move[] {
  const d = board.d;
  const res: Move[] = [];

  const plane = board.promotions[piece.player];
  if (plane === null) return res;

  const a = plane.axis;
  const v = plane.value;

  // Peão sobre o próprio plano já deveria ter promovido; não gera movimentos.
  if (from[a] === v) return res;

  // Sentido sempre em direção ao plano: o peão jamais se afasta da promoção.
  const toward: 1 | -1 = v > from[a] ? 1 : -1;
  const dir = (i: number, s: number): number[] => {
    const r: number[] = new Array(d).fill(0);
    r[i] = s;
    return r;
  };

  const one: Position = addPositions(from, dir(a, toward));
  if (board.isInside(one) && board.isEmpty(one) && onOrBefore(one, a, v, toward)) {
    res.push({ from, to: one, captures: false });
    const meta = board.pawnMeta(from) ?? { firstMoveUsed: true };
    if (!meta.firstMoveUsed) {
      const two: Position = addPositions(one, dir(a, toward));
      if (
        board.isInside(two) &&
        board.isEmpty(two) &&
        onOrBefore(two, a, v, toward)
      ) {
        res.push({ from, to: two, captures: false });
      }
    }
  }

  // Capturas laterais: avanço + qualquer subconjeto não vazio das dimensões
  // laterais, em qualquer sinal (a captura pode aterrissar sobre o plano
  // de promoção e o peão promove, como no xadrez).
  const laterals = Array.from({ length: d }, (_, i) => i).filter(
    (i) => i !== a
  );
  for (const lateralSubset of subsets(laterals.length, 1)) {
    const idx = lateralSubset.map((k) => laterals[k]);
    for (const s of signCombinations(idx.length)) {
      const mdir: number[] = new Array(d).fill(0);
      mdir[a] = toward;
      idx.forEach((i, k) => { mdir[i] = s[k]; });
      const to: Position = addPositions(from, mdir);
      const occ = board.get(to);
      if (occ === null) continue;
      if (occ.player < 0) continue; // parede: bloqueia, não captura
      if (occ.player === piece.player) continue;
      if (
        board.isInside(to) &&
        onOrBefore(to, a, v, toward)
      ) {
        res.push({ from, to, captures: true });
      }
    }
  }
  // En passant: peão adversário avançou 2 casas (duplo passo) nesta jogada.
  // O peão atirador está na mesma posição ao longo do eixo de promoção
  // dele (pós-duplo passo) e é lateralmente adjacente ao peão capturado.
  // Destino: a casa que o peão passou por cima (mesma lateral dele).
  const ep = piece.kind === "pawn" ? board.enPassant : null;
  if (
    ep !== null &&
    !board.allied(ep.player, piece.player) &&
    ep.axis === a &&
    from[a] === ep.pawnPos[a]
  ) {
    const laterals2 = Array.from({ length: d }, (_, i) => i).filter(
      (i) => i !== a
    );
    const diffLat = laterals2.filter((i) => from[i] !== ep.pawnPos[i]);
    if (diffLat.length === 1) {
      const la = diffLat[0];
      if (Math.abs(from[la] - ep.pawnPos[la]) === 1) {
        const dest: Position = ep.pawnPos.map((v, i) =>
          i === a ? v - ep.toward : v
        );
        if (
          board.isInside(dest) &&
          board.isEmpty(dest) &&
          onOrBefore(dest, a, v, toward)
        ) {
          res.push({
            from,
            to: dest,
            captures: true,
            enPassant: { capturedAt: [...ep.pawnPos] },
          });
        }
      }
    }
  }
  return res;
}

function queenMoves(board: Board, from: Position): Move[] {
  return [
    ...slideMoves(board, from, 1),
    ...slideMoves(board, from, 2),
    ...slideMoves(board, from, 3),
    ...slideMoves(board, from, 4),
  ];
}

function generateFor(
  board: Board,
  piece: Piece,
  from: Position
): Move[] {
  const kind = board.movementKind(piece);
  if (isVariantKind(kind)) {
    const moves = new Map<string, Move>();
    const occupied = (pos: Position) => board.get(pos);
    for (const [to, use] of variantDestinations(board, kind, piece.player, from, occupied)) {
      const target = occupied(to);
      if (target ? target.player < 0 || target.player === piece.player || use === "quiet" : use === "capture") continue;
      moves.set(posKey(to), { from, to, captures: target !== null });
    }
    return [...moves.values()];
  }
  switch (kind) {
    case "king":
      return kingMoves(board, from);
    case "rook":
      return slideMoves(board, from, 1);
    case "bishop":
      return slideMoves(board, from, 2);
    case "knight":
      return knightMoves(board, from);
    case "pawn":
      return pawnMoves(board, from, piece);
    case "unicorn":
      return slideMoves(board, from, 3);
    case "balloon":
      return slideMoves(board, from, 4);
    case "queen":
      return queenMoves(board, from);
    case "amazon":
      return [
        ...queenMoves(board, from),
        ...knightMoves(board, from),
      ];
    default:
      return [];
  }
}

export function attackAfterMove(board: Board, piece: Piece, move: Move): AttackOverride {
  return {
    fromKey: posKey(move.from),
    toKey: posKey(move.to),
    player: piece.player,
    removeAt: move.enPassant ? posKey(move.enPassant.capturedAt) : undefined,
    rookFrom: move.castling ? posKey(move.castling.rookFrom) : undefined,
    rookTo: move.castling ? posKey(move.castling.rookTo) : undefined,
    jokerPattern: board.movementKind(piece),
  };
}

export function legalMovesFor(board: Board, from: Position, mode: "all" | "tactical" | "first" = "all"): Move[] {
  const piece = board.get(from);
  if (!piece) return [];
  if (piece.player !== board.currentPlayer) return [];
  // Peças inertes (flagado/eliminado) não se movem.
  if (board.inertPlayers.has(piece.player)) return [];
  const moves = generateFor(board, piece, from);
  const ownKing = piece.kind === "king" ? null : board.kingPos(piece.player);
  const promotion = mode === "tactical" && piece.kind === "pawn" ? board.promotions[piece.player] : null;
  const isLegal = (m: Move): boolean => {
    if (mode === "tactical" && !m.captures && !(promotion && m.to[promotion.axis] === promotion.value)) return false;
    if (!board.isInside(m.to)) return false;
    const occ = board.get(m.to);
    if (occ && board.allied(occ.player, piece.player)) return false;
    // 2 jogadores: o rei não pode ser capturado (o jogo termina em
    // xeque-mate antes); em 3+, capturar o rei é o xeque-mate.
    if (board.duckChess) return true;
    if (occ?.kind === "king" && board.numPlayers === 2) return false;
    if (m.castling) {
      // Roque: o rei não pode estar em xeque na casa inicial.
      if (kingUnderAttack(board, piece.player, from)) return false;
      // E a casa que ele cruza (K1 = primeiro passo na direção da torre)
      // não pode estar atacada.
      const rf = m.castling.rookFrom;
      let la = -1;
      for (let i = 0; i < board.d; i++) {
        if (rf[i] !== from[i]) { la = i; break; }
      }
      const dir = rf[la] > from[la] ? 1 : -1;
      const k1 = from.map((v, i) => (i === la ? v + dir : v));
      if (
        kingUnderAttack(board, piece.player, k1, {
          fromKey: posKey(from),
          toKey: posKey(k1),
          player: piece.player,
        })
      ) {
        return false;
      }
    }
    // Regra: nenhum lance termina com o rei PRÓPRIO do jogador em xeque
    // (atacado por qualquer outro jogador — em 2p é o oponente; em 3+,
    // qualquer um). Capturar o rei de OUTRO jogador continua legal (3+).
    const kp: Position | null = piece.kind === "king" ? m.to : ownKing;
    if (
      kp !== null &&
      kingUnderAttack(board, piece.player, kp, attackAfterMove(board, piece, m))
    ) {
      return false;
    }
    return true;
  };
  if (mode === "first") {
    const first = moves.find(isLegal);
    return first ? [first] : [];
  }
  return moves.filter(isLegal);
}
