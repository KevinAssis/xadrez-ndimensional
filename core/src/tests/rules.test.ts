import { describe, it, expect } from "vitest";
import {
  Board,
  applyMoveOutcome,
  defaultRules,
  defaultScoring,
  eliminatePlayer,
  kinglessContinue,
  normalizeRules,
  pieceAttacks,
  isSquareAttacked,
  isInCheck,
  playersInCheck,
  allLegalMoves,
  scoreEventBase,
  syncInert,
  type EngineGame,
  type GameRules,
  type Piece,
  type PieceKind,
  type Position,
  type PromotionPlane,
} from "../index";

const P0: PromotionPlane = { axis: 0, value: 7 };
const P1: PromotionPlane = { axis: 0, value: 0 };
const P2: PromotionPlane = { axis: 0, value: 7 };

function makeBoard(
  opts: {
    d?: number;
    n?: number;
    numPlayers?: number;
    promotions?: (PromotionPlane | null)[];
    currentPlayer?: number;
  } = {}
): Board {
  const d = opts.d ?? 2;
  const n = opts.n ?? 8;
  const numPlayers = opts.numPlayers ?? 2;
  const promotions = opts.promotions ?? Array(numPlayers).fill(null);
  return new Board(
    {
      dimensions: d,
      sizes: Array(d).fill(n),
      numPlayers,
      promotions,
      turnOrder: Array.from({ length: numPlayers }, (_, i) => i),
    },
    opts.currentPlayer
  );
}

const pc = (kind: PieceKind, player: number): Piece => ({ kind, player });

// ---------- Geometria de ataque ----------

describe("pieceAttacks: geometria por kind", () => {
  it("rook: 1 eixo, qualquer distância; bloqueado por peça no meio", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], pc("rook", 0));
    expect(pieceAttacks(b, pc("rook", 0), [3, 3], [3, 5])).toBe(true);
    expect(pieceAttacks(b, pc("rook", 0), [3, 3], [5, 3])).toBe(true);
    expect(pieceAttacks(b, pc("rook", 0), [3, 3], [5, 5])).toBe(false);
    b.place([3, 4], pc("pawn", 1));
    expect(pieceAttacks(b, pc("rook", 0), [3, 3], [3, 5])).toBe(false);
    expect(pieceAttacks(b, pc("rook", 0), [3, 3], [3, 4])).toBe(true);
  });

  it("bishop: 2 eixos com |Δ| iguais", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], pc("bishop", 0));
    expect(pieceAttacks(b, pc("bishop", 0), [3, 3], [5, 5])).toBe(true);
    expect(pieceAttacks(b, pc("bishop", 0), [3, 3], [1, 4])).toBe(false);
    expect(pieceAttacks(b, pc("bishop", 0), [3, 3], [5, 3])).toBe(false);
  });

  it("unicorn (3D): 3 eixos com |Δ| iguais", () => {
    const b = makeBoard({ d: 3, n: 7 });
    b.place([3, 3, 3], pc("unicorn", 0));
    expect(pieceAttacks(b, pc("unicorn", 0), [3, 3, 3], [5, 5, 5])).toBe(true);
    expect(pieceAttacks(b, pc("unicorn", 0), [3, 3, 3], [5, 5, 4])).toBe(false);
    expect(pieceAttacks(b, pc("unicorn", 0), [3, 3, 3], [5, 3, 3])).toBe(false);
    // 2D: unicorn não ataca nada
    const b2 = makeBoard({ d: 2, n: 8 });
    b2.place([3, 3], pc("unicorn", 0));
    expect(pieceAttacks(b2, pc("unicorn", 0), [3, 3], [5, 5])).toBe(false);
  });

  it("balloon (4D): 4 eixos com |Δ| iguais; só ataca em 4D", () => {
    const b = makeBoard({ d: 4, n: 7 });
    b.place([3, 3, 3, 3], pc("balloon", 0));
    expect(pieceAttacks(b, pc("balloon", 0), [3, 3, 3, 3], [5, 5, 5, 5])).toBe(
      true
    );
    expect(
      pieceAttacks(b, pc("balloon", 0), [3, 3, 3, 3], [5, 5, 5, 4])
    ).toBe(false);
    const b3 = makeBoard({ d: 3, n: 7 });
    b3.place([3, 3, 3], pc("balloon", 0));
    expect(pieceAttacks(b3, pc("balloon", 0), [3, 3, 3], [5, 5, 5])).toBe(false);
  });

  it("queen: união de rook+bishop+unicorn+balloon", () => {
    const b = makeBoard({ d: 3, n: 7 });
    b.place([3, 3, 3], pc("queen", 0));
    expect(pieceAttacks(b, pc("queen", 0), [3, 3, 3], [3, 3, 5])).toBe(true);
    expect(pieceAttacks(b, pc("queen", 0), [3, 3, 3], [5, 5, 3])).toBe(true);
    expect(pieceAttacks(b, pc("queen", 0), [3, 3, 3], [5, 5, 5])).toBe(true);
    expect(pieceAttacks(b, pc("queen", 0), [3, 3, 3], [5, 4, 3])).toBe(false);
  });

  it("knight: 2 eixos {1,2}", () => {
    const b = makeBoard({ d: 3, n: 7 });
    b.place([3, 3, 3], pc("knight", 0));
    expect(pieceAttacks(b, pc("knight", 0), [3, 3, 3], [5, 4, 3])).toBe(true);
    expect(pieceAttacks(b, pc("knight", 0), [3, 3, 3], [4, 5, 3])).toBe(true);
    expect(pieceAttacks(b, pc("knight", 0), [3, 3, 3], [5, 5, 3])).toBe(false);
    expect(pieceAttacks(b, pc("knight", 0), [3, 3, 3], [3, 4, 4])).toBe(false);
  });

  it("amazon: queen+knight", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], pc("amazon", 0));
    expect(pieceAttacks(b, pc("amazon", 0), [3, 3], [3, 5])).toBe(true);
    expect(pieceAttacks(b, pc("amazon", 0), [3, 3], [5, 5])).toBe(true);
    expect(pieceAttacks(b, pc("amazon", 0), [3, 3], [4, 5])).toBe(true);
    expect(pieceAttacks(b, pc("amazon", 0), [3, 3], [4, 6])).toBe(false);
  });

  it("king: 1 casa em qualquer subconjeto de dimensões", () => {
    const b = makeBoard({ d: 3, n: 7 });
    b.place([3, 3, 3], pc("king", 0));
    expect(pieceAttacks(b, pc("king", 0), [3, 3, 3], [4, 4, 4])).toBe(true);
    expect(pieceAttacks(b, pc("king", 0), [3, 3, 3], [4, 3, 3])).toBe(true);
    expect(pieceAttacks(b, pc("king", 0), [3, 3, 3], [5, 3, 3])).toBe(false);
  });

  it("pawn (2D): diagonal em direção ao plano, nunca além", () => {
    const b = makeBoard({ d: 2, n: 8, promotions: [P0, P1] });
    const p = pc("pawn", 0); // avança em +x (plano x=7)
    b.place([2, 4], p);
    expect(pieceAttacks(b, p, [2, 4], [3, 5])).toBe(true);
    expect(pieceAttacks(b, p, [2, 4], [3, 3])).toBe(true);
    expect(pieceAttacks(b, p, [2, 4], [2, 5])).toBe(false); // reto não é ataque
    expect(pieceAttacks(b, p, [2, 4], [3, 4])).toBe(false);
    expect(pieceAttacks(b, p, [2, 4], [1, 5])).toBe(false); // afastado do plano
    // captura sobre o próprio plano vale (promove)
    expect(pieceAttacks(b, p, [2, 6], [3, 7])).toBe(true);
    expect(pieceAttacks(b, p, [2, 6], [1, 7])).toBe(false);
    // peão do p1 avança em direção ao 0 (-x)
    const p1 = pc("pawn", 1);
    b.place([5, 3], p1);
    expect(pieceAttacks(b, p1, [5, 3], [4, 4])).toBe(true);
    expect(pieceAttacks(b, p1, [5, 3], [4, 2])).toBe(true);
    expect(pieceAttacks(b, p1, [5, 3], [6, 2])).toBe(false);
  });

  it("pawn (3D): laterais de 1 ou 2 eixos", () => {
    const b = makeBoard({ d: 3, n: 8, numPlayers: 3, promotions: [P0, null, null] });
    const p = pc("pawn", 0);
    b.place([2, 3, 4], p);
    expect(pieceAttacks(b, p, [2, 3, 4], [3, 4, 4])).toBe(true);
    expect(pieceAttacks(b, p, [2, 3, 4], [3, 3, 5])).toBe(true);
    expect(pieceAttacks(b, p, [2, 3, 4], [3, 4, 5])).toBe(true); // 2 laterais
    expect(pieceAttacks(b, p, [2, 3, 4], [2, 4, 4])).toBe(false);
    expect(pieceAttacks(b, p, [2, 3, 4], [4, 4, 4])).toBe(false);
  });

  it("override: peça que se move abre/fecha linhas de ataque", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 3], pc("rook", 0)); // p0
    b.place([3, 4], pc("pawn", 0)); // peão próprio bloqueando
    b.place([3, 5], pc("king", 1)); // rei do p1
    // Sem mover: rook não ataca o rei (peão bloqueia)
    expect(pieceAttacks(b, pc("rook", 0), [3, 3], [3, 5])).toBe(false);
    // Simula o peão sair de 3_4 → rook abre linha de ataque
    expect(
      pieceAttacks(b, pc("rook", 0), [3, 3], [3, 5], {
        fromKey: "3_4",
        toKey: "0_0",
        player: 0,
      })
    ).toBe(true);
  });

  it("isSquareAttacked: jogador inerte não ataca", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([0, 0], pc("king", 0));
    b.place([0, 3], pc("rook", 1));
    expect(isSquareAttacked(b, [0, 0], 1)).toBe(true);
    b.setInertPlayers([1]);
    expect(isSquareAttacked(b, [0, 0], 1)).toBe(false);
  });
});

// ---------- Xeque ----------

describe("isInCheck / playersInCheck", () => {
  it("rei em linha de rook inimigo = xeque; fora = não", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([0, 0], pc("king", 0));
    b.place([0, 3], pc("rook", 1));
    expect(isInCheck(b, 0)).toBe(true);
    b.take([0, 3]);
    b.place([7, 7], pc("rook", 1));
    expect(isInCheck(b, 0)).toBe(false);
  });

  it("sem rei = nunca em xeque", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([0, 0], pc("rook", 0));
    b.place([0, 3], pc("rook", 1));
    expect(isInCheck(b, 0)).toBe(false);
    expect(playersInCheck(b)).toHaveLength(0);
  });

  it("3+ jogadores: rei atacado por 2 jogadores conta 2 (multi-check)", () => {
    const b = makeBoard({ d: 2, n: 8, numPlayers: 3 });
    b.place([0, 0], pc("king", 0));
    b.place([0, 3], pc("rook", 1));
    b.place([3, 0], pc("rook", 2));
    expect(playersInCheck(b)).toEqual([0]);
    // "2+ jogadores em xeque" se mede pelo nº de jogadores atacando:
    const attackers: number[] = [];
    for (let p = 1; p < 3; p++) {
      if (isSquareAttacked(b, [0, 0], p)) attackers.push(p);
    }
    expect(attackers).toEqual([1, 2]);
  });
});

// ---------- Filtro de segurança do rei próprio ----------

describe("legalMovesFor: rei próprio nunca termina em xeque", () => {
  it("rei não se move para casa atacada", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([4, 4], pc("king", 0));
    b.place([4, 1], pc("rook", 1)); // cobre a coluna x=4
    const ms = b.legalMoves([4, 4]);
    const has = (to: Position) =>
      ms.some((m) => m.to.join("_") === to.join("_"));
    expect(has([4, 5])).toBe(false); // ainda na coluna
    expect(has([5, 4])).toBe(true); // sai da coluna
    expect(has([3, 4])).toBe(true);
  });

  it("rei pode capturar a peça de xeque se ela não estiver defendida", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([4, 4], pc("king", 0));
    b.place([4, 3], pc("rook", 1)); // dá xeque de perto
    const ms = b.legalMoves([4, 4]);
    expect(ms.some((m) => m.to.join("_") === "4_3" && m.captures)).toBe(true);
  });

  it("peça pinada não pode abrir a linha do próprio rei", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([0, 0], pc("king", 0));
    b.place([1, 0], pc("rook", 0)); // pinado na fileira
    b.place([4, 0], pc("rook", 1));
    b.place([7, 0], pc("king", 1));
    const ms = b.legalMoves([1, 0]);
    const has = (to: Position) =>
      ms.some((m) => m.to.join("_") === to.join("_"));
    expect(has([2, 0])).toBe(true); // continua na fileira (bloqueia)
    expect(has([1, 1])).toBe(false); // sai da fileira → xeque próprio
    expect(has([3, 0])).toBe(true);
  });

  it("2p: capturar o rei adversário é ILEGAL (o mate termina antes)", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([7, 7], pc("king", 0));
    b.place([2, 0], pc("king", 1));
    b.place([2, 2], pc("rook", 0)); // cobre a coluna do rei p1
    const ms = b.legalMoves([2, 2]);
    expect(ms.some((m) => m.to.join("_") === "2_0")).toBe(false);
  });

  it("3+: capturar o rei adversário é LEGAL (se o rei próprio fica seguro)", () => {
    const b = makeBoard({ d: 2, n: 8, numPlayers: 3 });
    b.place([7, 7], pc("king", 0));
    b.place([3, 3], pc("king", 1));
    b.place([5, 3], pc("queen", 0)); // cobre a fileira z=3
    b.place([0, 7], pc("king", 2));
    const ms = b.legalMoves([5, 3]);
    expect(ms.some((m) => m.to.join("_") === "3_3" && m.captures)).toBe(true);
  });
});

// ---------- Xeque-mate / stalemate / pass ----------

describe("finalidade: mate, stalemate e sem lances", () => {
  /**
   * Posição clássica de stalemate: p0 tem só o rei em (0,0); p1 tem rook em
   * (1,2) [cobre x=1: casas (1,0),(1,1)], knight em (1,3) [ataca (0,1)] e
   * rei em (2,1). Rei não está em xeque e não tem escape.
   */
  function stalematePos(numPlayers: number): Board {
    const b = makeBoard({ d: 2, n: 8, numPlayers });
    b.place([0, 0], pc("king", 0));
    b.place([1, 2], pc("rook", 1));
    b.place([1, 3], pc("knight", 1));
    b.place([2, 1], pc("king", 1));
    return b;
  }

  it("2p stalemate: sem xeque e zero lances legais", () => {
    const b = stalematePos(2);
    expect(isInCheck(b, 0)).toBe(false);
    expect(allLegalMoves(b, 0)).toHaveLength(0);
  });

  it("3+ na mesma posição: pass (sem xeque, zero lances) — não é mate", () => {
    const b = stalematePos(3);
    expect(isInCheck(b, 0)).toBe(false);
    expect(allLegalMoves(b, 0)).toHaveLength(0);
  });

  it("2p checkmate: rook dá xeque na coluna + rei inimigo tampa as fugas", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([0, 0], pc("king", 0));
    b.place([0, 2], pc("rook", 1)); // xeque na coluna x=0
    b.place([2, 1], pc("king", 1)); // tampa (1,0) e (1,1)
    expect(isInCheck(b, 0)).toBe(true);
    expect(allLegalMoves(b, 0)).toHaveLength(0);
  });

  it("3+ xeque parado: em xeque e zero lances (defesa impossível)", () => {
    const b = makeBoard({ d: 2, n: 8, numPlayers: 3 });
    b.place([0, 0], pc("king", 0));
    b.place([0, 2], pc("rook", 1)); // xeque
    b.place([2, 1], pc("king", 1));
    b.place([7, 7], pc("king", 2));
    expect(isInCheck(b, 0)).toBe(true);
    expect(allLegalMoves(b, 0)).toHaveLength(0);
  });

  it("3+ rei em xeque pode continuar (outro jogador joga; o rei fica em xeque até o dono)", () => {
    const b = makeBoard({ d: 2, n: 8, numPlayers: 3 });
    b.place([0, 0], pc("king", 0)); // p0 em xeque
    b.place([0, 3], pc("rook", 1));
    b.place([7, 7], pc("king", 2)); // p2 pode mover o rei livremente
    b.setCurrentPlayer(2);
    expect(allLegalMoves(b, 2).length).toBeGreaterThan(0);
  });
});

// ---------- Inertes ----------

describe("peças inertes", () => {
  it("inerte não ataca nem se move", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([0, 0], pc("king", 0));
    b.place([0, 3], pc("rook", 1));
    b.setInertPlayers([1]);
    expect(isInCheck(b, 0)).toBe(false);
    expect(b.legalMoves([0, 3])).toHaveLength(0);
  });

  it("inerte ainda ocupa a casa: segue bloqueando linha de deslizante", () => {
    const b = makeBoard({ d: 2, n: 8, numPlayers: 3 });
    b.place([3, 5], pc("king", 0));
    b.place([3, 3], pc("rook", 1));
    b.place([3, 4], pc("rook", 2)); // inerte, mas continua ocupando a casa
    b.setInertPlayers([2]);
    expect(isInCheck(b, 0)).toBe(false);
  });

  it("inerte pode ser capturada", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([3, 0], pc("rook", 0));
    b.place([3, 3], pc("rook", 1)); // inerte
    b.setInertPlayers([1]);
    const ms = b.legalMoves([3, 0]);
    const cap = ms.find((m) => m.to.join("_") === "3_3");
    expect(cap).toBeDefined();
    expect(cap?.captures).toBe(true);
  });

  it("snapshot preserva inertPlayers", () => {
    const b = makeBoard({ d: 2, n: 8 });
    b.place([0, 0], pc("king", 0));
    b.setInertPlayers([1]);
    const b2 = Board.fromSnapshot(b.snapshot());
    expect([...b2.inertPlayers]).toEqual([1]);
  });
});

// ---------- Regras / pontuação ----------

describe("GameRules e pontuação", () => {
  it.each(["remove", "inert", "continue"] as const)(
    "registra as peças retiradas por xeque-mate com destino %s",
    (fate) => {
      const board = makeBoard({ numPlayers: 3 });
      const from = [6, 5];
      const to = [6, 6];
      board.place([5, 5], pc("king", 0));
      board.place(from, pc("queen", 0));
      board.place([7, 7], pc("king", 1));
      board.place([0, 0], pc("knight", 1));
      board.place([0, 7], pc("king", 2));
      const rules = defaultRules(2);
      rules.victory = "score";
      rules.kingless = fate === "continue" ? "continue" : "eliminate";
      rules.pieceFate = fate === "remove" ? "remove" : "inert";
      const game: EngineGame = {
        board, rules, scores: [0, 0, 0], eliminated: [], scoreLog: [],
        lastMover: null, history: [], result: null, drawProposal: null,
        time: { flagged: [false, false, false] },
      };
      const { captured } = board.move(from, to);
      board.setCurrentPlayer(1);
      applyMoveOutcome(game, 0, captured, new Set(), { from, to, piece: "queen", promoted: null });

      const removedPieces = [{ position: [7, 7], kind: "king", player: 1 }];
      if (fate === "remove") removedPieces.push({ position: [0, 0], kind: "knight", player: 1 });
      expect(game.history[0]).toMatchObject({ type: "move", captured: null, checkmate: 1 });
      expect(game.history[0]?.type === "move" && game.history[0].removedPieces).toEqual(removedPieces);
    },
  );

  it.each([
    ["eliminado", "rook", 0],
    ["sem tempo", "rook", 0],
    ["sem tempo", "king", 0],
    ["sem rei e ainda em jogo", "rook", 5],
  ] as const)("captura de %s (%s) rende %i pontos", (state, kind, points) => {
    const board = makeBoard({ numPlayers: 3 });
    const from = [3, 0];
    const to = [3, 4];
    board.place([0, 0], pc("king", 0));
    board.place([7, 7], pc("king", 1));
    board.place(from, pc("rook", 0));
    board.place(to, pc(kind, 2));
    if (kind !== "king") board.place([7, 1], pc("king", 2));
    const rules = defaultRules(2);
    rules.victory = "score";
    rules.pieceFate = "inert";
    const game: EngineGame = {
      board, rules, scores: [0, 0, 0], eliminated: [], scoreLog: [],
      lastMover: null, history: [], result: null, drawProposal: null,
      time: { flagged: [false, false, state === "sem tempo"] },
    };
    if (state === "eliminado") eliminatePlayer(game, 2, null);
    if (state === "sem rei e ainda em jogo") {
      rules.kingless = "continue";
      kinglessContinue(game, 2, null);
    }
    syncInert(game);
    const checkBefore = new Set(playersInCheck(board));
    const { captured } = board.move(from, to);
    board.setCurrentPlayer(1);
    applyMoveOutcome(game, 0, captured, checkBefore, { from, to, piece: "rook", promoted: null });

    expect(board.get(to)).toMatchObject(pc("rook", 0));
    expect(game.scores).toEqual([points, 0, 0]);
    expect(game.scoreLog.map((entry) => entry.delta)).toEqual(points ? [points] : []);
    expect(game.history[0]).toMatchObject({ type: "move", captured: kind, capturedPlayer: 2, points });
  });

  it("defaultRules: lastKing/remove/eliminate + pontuação por dimensão", () => {
    const r = defaultRules();
    expect(r.victory).toBe("lastKing");
    expect(r.pieceFate).toBe("remove");
    expect(r.staleCheck).toBe("eliminate");
    // 2D: rainha = torre + bispo + 1 = 9; amazona = rainha + cavalo + 1 = 13;
    // mate = 2× a peça mais valiosa (amazona) = 26.
    expect(r.scoring.capture.queen).toBe(9);
    expect(r.scoring.capture.amazon).toBe(13);
    expect(r.scoring.checkmate).toBe(26);
    expect(r.scoring.kinglessMultiplier).toBe(1);
    // 3D: rainha += unicórnio (15), amazona 19, mate 38.
    const r3 = defaultRules(3);
    expect(r3.scoring.capture.queen).toBe(15);
    expect(r3.scoring.capture.amazon).toBe(19);
    expect(r3.scoring.checkmate).toBe(38);
    // 4D: rainha += balão (23), amazona 27, mate 54.
    const r4 = defaultRules(4);
    expect(r4.scoring.capture.queen).toBe(23);
    expect(r4.scoring.capture.amazon).toBe(27);
    expect(r4.scoring.checkmate).toBe(54);
  });

  it("normalizeRules: ausente → defaults; parcial → mescla; lixo → defaults", () => {
    expect(normalizeRules(undefined)).toEqual(defaultRules());
    expect(normalizeRules("x")).toEqual(defaultRules());
    const r: GameRules = normalizeRules({
      victory: "score",
      scoring: { capture: { queen: 7 } },
    });
    expect(r.victory).toBe("score");
    expect(r.staleCheck).toBe("eliminate");
    expect(r.scoring.capture.queen).toBe(7);
    expect(r.scoring.capture.pawn).toBe(defaultRules().scoring.capture.pawn);
    expect(r.scoring.check).toBe(defaultRules().scoring.check);
    const bad = normalizeRules({ victory: "banana", staleCheck: -1 });
    expect(bad.victory).toBe("lastKing");
    expect(bad.staleCheck).toBe("eliminate");
  });

  it("kingless: default eliminate; continue só em score (normaliza para lastKing)", () => {
    expect(defaultRules().kingless).toBe("eliminate");
    expect(defaultRules().victory).not.toBe("score"); // padrão não é score
    // normalize: continue em lastKing → eliminate
    expect(normalizeRules({ victory: "lastKing", kingless: "continue" }).kingless).toBe("eliminate");
    // normalize: continue em score → preservado
    expect(normalizeRules({ victory: "score", kingless: "continue" }).kingless).toBe("continue");
    // normalize: lixo → eliminate
    expect(normalizeRules({ victory: "score", kingless: "banana" }).kingless).toBe("eliminate");
    // normalize: ausente → eliminate
    expect(normalizeRules({ victory: "score" }).kingless).toBe("eliminate");
  });

  it("scoreEventBase: base por evento", () => {
    const s = defaultScoring();
    expect(scoreEventBase(s, { type: "capture", kind: "rook" })).toBe(5);
    expect(scoreEventBase(s, { type: "check" })).toBe(1);
    expect(scoreEventBase(s, { type: "multiCheck" })).toBe(2);
    expect(scoreEventBase(s, { type: "checkmate" })).toBe(26);
  });
});
