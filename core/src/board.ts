import {
  BoardConfig,
  BoardSnapshot,
  EnPassantState,
  Move,
  MoveResult,
  NO_PLAYER,
  PIECE_KINDS,
  VARIANT_KINDS,
  Piece,
  PieceKind,
  PawnMeta,
  PromotionPlane,
  Position,
} from "./types";
import { inBounds, posFromKey, posKey } from "./math";
import { legalMovesFor } from "./moves";

const MAX_PLAYERS = 24;
type Cell = { pos: Position; piece: Piece };

/**
 * Peças em que um peão pode ser promovido (rei/peão/parede nunca são
 * opção: promover a rei é proibido, a peão/parede viola invariante).
 */
export const PROMOTION_KINDS: readonly PieceKind[] = [
  "bishop",
  "rook",
  "knight",
  "unicorn",
  "balloon",
  "queen",
  "amazon",
  ...VARIANT_KINDS,
];

/** Opções de promoção usadas quando o jogador não tem uma lista personalizada. */
export const DEFAULT_PROMOTION_OPTIONS: readonly PieceKind[] =
  ["bishop", "rook", "knight", "unicorn", "balloon", "queen"];

/** Valida uma lista de opções: array não vazio, subconjeto de PROMOTION_KINDS, sem repetição. */
export function normalizeTeams(teams: unknown, numPlayers: number): readonly number[] | undefined {
  if (!Array.isArray(teams) || teams.length !== numPlayers ||
      teams.some(t => !Number.isInteger(t) || t < 0 || t >= numPlayers)) {
    throw new Error("Escolha um time válido para cada vaga.");
  }
  const count = new Set(teams).size;
  if (count < 2) throw new Error("São necessários pelo menos dois times.");
  return count === numPlayers ? undefined : Object.freeze([...teams]);
}

/** Valida uma lista de opções: array não vazio, subconjunto de PROMOTION_KINDS, sem repetição. */
export function validatePromotionOptionsEntry(
  opts: readonly PieceKind[] | null | undefined,
  player: number
): void {
  if (!Array.isArray(opts) || opts.length === 0) {
    throw new Error(
      `opções de promoção do jogador ${player} devem ser um array não vazio de peças`
    );
  }
  const seen = new Set<PieceKind>();
  for (const k of opts) {
    if (!(PROMOTION_KINDS as readonly string[]).includes(k)) {
      throw new Error(
        `peça "${String(k)}" não é uma opção de promoção válida (válidas: ${PROMOTION_KINDS.join(", ")})`
      );
    }
    if (seen.has(k)) {
      throw new Error(`opção de promoção repetida: ${k}`);
    }
    seen.add(k);
  }
}

/** Valida e congela o plano de promoção (eixo/value dentro do tabuleiro). */
function validatePromotion(p: PromotionPlane, sizes: readonly number[]): void {
  if (
    !Number.isInteger(p.axis) ||
    p.axis < 0 ||
    p.axis >= sizes.length
  ) {
    throw new Error(`eixo de promoção deve estar em [0, ${sizes.length - 1}]`);
  }
  if (
    !Number.isInteger(p.value) ||
    p.value < 0 ||
    p.value >= sizes[p.axis]
  ) {
    throw new Error(
      `valor de promoção deve estar em [0, ${sizes[p.axis] - 1}] para o eixo ${p.axis}`
    );
  }
}

/** Valida a ordem de turnos: permutação de 0..numPlayers-1. */
function validateTurnOrder(
  turnOrder: readonly number[],
  numPlayers: number
): void {
  if (turnOrder.length !== numPlayers) {
    throw new Error(
      `turnOrder deve ter ${numPlayers} elementos`
    );
  }
  const seen = new Set<number>();
  for (const i of turnOrder) {
    if (
      !Number.isInteger(i) ||
      i < 0 ||
      i >= numPlayers ||
      seen.has(i)
    ) {
      throw new Error("turnOrder deve ser uma permutação de 0..numPlayers-1");
    }
    seen.add(i);
  }
}

/**
 * Tabuleiro N-dimensional multi-jogador.
 *
 * - `d` dimensões (2, 3 ou 4); `sizes[i]` é o tamanho da dimensão i.
 * - `numPlayers` (2..24) jogadores; cada peça pertence a um `player` (índice).
 * - `promotions[player]` = plano de promoção do peão daquele jogador
 *   (`pos[axis] === value`). `null` = ainda não definido (fase pre).
 * - `promotionOptions[player]` = peças em que o peão pode se promover
 *   (padrão: bispo, torre, cavalo, unicórnio, balão e rainha).
 * - `turnOrder`: permutação; após cada jogada, o turno avança nessa ordem.
 */
export class Board {
  readonly d: number;
  readonly sizes: readonly number[];
  readonly numPlayers: number;
  readonly moveHistory: Move[] = [];

  readonly duckChess: boolean;
  #duckKey: string | null = null;
  #jokerPatterns: (PieceKind | null)[];
  // A busca percorre as mesmas casas muitas vezes em cada ramo.
  // Guardar a posição evita reinterpretar a chave a cada teste de ataque.
  #cells = new Map<string, Cell>();
  #armies?: Cell[][];
  // Uma formação 4D pode conter milhares de paredes. Os ramos compartilham
  // a geometria até que o editor faça a primeira alteração em cada cópia.
  #walls?: Map<string, Cell>;
  #sharedWalls = false;

  #pawnMeta = new Map<string, PawnMeta>();
  #currentPlayer: number;
  #promotions: (PromotionPlane | null)[];
  #promotionOptions: PieceKind[][];
  #turnOrder: number[];
  #teams: readonly number[] | undefined;
  #inertPlayers = new Set<number>();
  /** Estado de captura en passant disponível (a jogada anterior foi duplo passo de peão). */
  #enPassant: EnPassantState | null = null;
  /** Jogadores cujo rei já se moveu (roque perdido p/ eles). */
  #kingMoved = new Set<number>();
  /** IDs de torres que já se moveram (roque perdido para essas torres). */
  #movedRooks = new Set<number>();
  /** Próximo ID estável de peça (para rastrear torres que já se moveram). */
  #nextPieceId = 1;

  constructor(config: BoardConfig, currentPlayer?: number) {
    this.duckChess = config.duckChess === true;
    if (
      !Number.isInteger(config.dimensions) ||
      config.dimensions < 2 ||
      config.dimensions > 4
    ) {
      throw new Error("dimensions deve ser inteiro entre 2 e 4");
    }
    const d = config.dimensions;
    const sizes = Object.freeze([...config.sizes]);
    if (sizes.length !== d) {
      throw new Error(
        `sizes.length (${sizes.length}) deve ser igual a dimensions (${d})`
      );
    }
    for (const s of sizes) {
      if (!Number.isInteger(s) || s < 2) {
        throw new Error("sizes deve ser inteiros >= 2");
      }
    }
    if (
      !Number.isInteger(config.numPlayers) ||
      config.numPlayers < 2 ||
      config.numPlayers > MAX_PLAYERS
    ) {
      throw new Error("numPlayers deve ser inteiro entre 2 e 24");
    }
    const numPlayers = config.numPlayers;
    const promotions = [...config.promotions];
    if (promotions.length !== numPlayers) {
      throw new Error(
        `promotions deve ter ${numPlayers} elementos (1 por jogador)`
      );
    }
    for (const p of promotions) {
      if (p !== null) validatePromotion(p, sizes);
    }
    // Estrito no construtor (input do programador); snapshots antigos usam
    // `normalizePromotionOptions` (leniente) via `fromSnapshot`.
    let promotionOptions: PieceKind[][];
    if (config.promotionOptions === undefined) {
      promotionOptions = Array.from({ length: numPlayers }, () => [
        ...DEFAULT_PROMOTION_OPTIONS,
      ]);
    } else {
      if (config.promotionOptions.length !== numPlayers) {
        throw new Error(
          `promotionOptions deve ter ${numPlayers} elementos (1 por jogador)`
        );
      }
      promotionOptions = config.promotionOptions.map((o, i) => {
        validatePromotionOptionsEntry(o, i);
        return [...o];
      });
    }
    validateTurnOrder(config.turnOrder, numPlayers);

    const initial = currentPlayer ?? config.turnOrder[0];
    if (!config.turnOrder.includes(initial)) {
      throw new Error("currentPlayer não está na turnOrder");
    }

    this.d = d;
    this.sizes = sizes;
    this.numPlayers = numPlayers;
    if (config.teams !== undefined) this.setTeams(config.teams);
    this.#promotions = promotions;
    this.#promotionOptions = promotionOptions;
    this.#turnOrder = [...config.turnOrder];
    this.#currentPlayer = initial;
    this.#jokerPatterns = Array(config.numPlayers).fill(null);
  }

  /** Sem agrupamento explícito, cada jogador é seu próprio time. */
  get teams(): readonly number[] | undefined {
    return this.#teams;
  }

  allied(a: number, b: number): boolean {
    return a === b || (this.#teams !== undefined && this.#teams[a] === this.#teams[b]);
  }

  setTeams(teams: readonly number[]): void {
    this.#teams = normalizeTeams(teams, this.numPlayers);
  }

  get promotions(): (PromotionPlane | null)[] {
    return this.#promotions;
  }

  /** Opções de promoção por jogador (quais peças o peão pode se tornar). */
  get promotionOptions(): PieceKind[][] {
    return this.#promotionOptions;
  }

  /**
   * Jogadores com peças inertes (flagados por tempo / eliminados com
   * `pieceFate=inert`): as peças deles bloqueiam linhas, podem ser
   * capturadas, mas não se movem nem atacam. O servidor mantém o conjunto;
   * o tabuleiro só aplica.
   */
  get inertPlayers(): ReadonlySet<number> {
    return this.#inertPlayers;
  }

  setInertPlayers(players: readonly number[]): void {
    for (const p of players) {
      if (!Number.isInteger(p) || p < 0 || p >= this.numPlayers) {
        throw new Error(`inertPlayers: player ${p} fora de [0, ${this.numPlayers - 1}]`);
      }
    }
    this.#inertPlayers = new Set(players);
  }

  /** Estado de captura en passant disponível (null = nenhum). */
  get enPassant(): EnPassantState | null {
    return this.#enPassant;
  }

  /** Retorna o rei do jogador que já se moveu (roque perdido)? */
  kingMovedBy(player: number): boolean {
    return this.#kingMoved.has(player);
  }

  /** Torres do jogador que AINDA não se moveram (para roque). */
  unmovedRooks(player: number): { id: number; pos: Position }[] {
    const out: { id: number; pos: Position }[] = [];
    for (const { pos, piece } of this.#cells.values()) {
      if (piece.kind !== "rook" || piece.player !== player) continue;
      const id = piece.id;
      if (id === undefined || this.#movedRooks.has(id)) continue;
      out.push({ id, pos });
    }
    return out;
  }

  // Nos jogos com muitos participantes, testar um xeque consultava o
  // exército inteiro para cada atacante. Agrupe uma vez por posição.
  #army(player: number): Cell[] {
    if (!this.#armies) {
      this.#armies = Array.from({ length: this.numPlayers }, () => []);
      for (const cell of this.#cells.values()) this.#armies[cell.piece.player].push(cell);
    }
    return this.#armies[player] ?? [];
  }

  /** Sem filtro inclui paredes. "players" percorre só peças com dono, inclusive inertes. */
  *iterPieces(player?: number | "players"): IterableIterator<[Position, Piece]> {
    if (typeof player === "number" && player >= 0 && this.numPlayers > 2) {
      for (const { pos, piece } of this.#army(player)) yield [pos, piece];
      return;
    }
    const allPlayers = player === undefined || player === "players";
    for (const { pos, piece } of this.#cells.values()) {
      if (allPlayers || piece.player === player) yield [pos, piece];
    }
    if (this.#walls && (player === undefined || player === NO_PLAYER)) {
      for (const { pos, piece } of this.#walls.values()) yield [pos, piece];
    }
  }

  /** Posição do rei do jogador (a primeira encontrada) ou `null` (sem rei). */
  kingPos(player: number): Position | null {
    const cells = this.numPlayers > 2 ? this.#army(player) : this.#cells.values();
    for (const { pos, piece } of cells) {
      if (piece.kind === "king" && piece.player === player) {
        return pos;
      }
    }
    return null;
  }

  hasKing(player: number): boolean {
    return this.kingPos(player) !== null;
  }

  get turnOrder(): number[] {
    return this.#turnOrder;
  }

  get currentPlayer(): number {
    return this.#currentPlayer;
  }

  /** Jogador seguinte na ordem de turnos (para exibição na UI). */
  nextPlayerInOrder(): number {
    const i = this.#turnOrder.indexOf(this.#currentPlayer);
    return this.#turnOrder[(i + 1) % this.numPlayers];
  }

  /**
   * Atualiza os planos de promoção (só fase pre). `null` = não definido.
   */
  setPromotions(promos: readonly (PromotionPlane | null)[]): void {
    const out = [...promos];
    if (out.length !== this.numPlayers) {
      throw new Error(`promotions deve ter ${this.numPlayers} elementos`);
    }
    for (const p of out) {
      if (p !== null) validatePromotion(p, this.sizes);
    }
    // Invariante (mesma regra de place): nenhum peão no próprio plano.
    for (const { pos, piece } of this.#cells.values()) {
      if (piece.kind !== "pawn") continue;
      const plane = out[piece.player];
      if (plane !== null && pos[plane.axis] === plane.value) {
        throw new Error(
          `peão em (${pos.join(", ")}) ficaria sobre o próprio plano de promoção`
        );
      }
    }
    this.#promotions = out;
  }

  /**
   * Altera as opções de promoção (só fase pre). Um array por jogador;
   * cada lista é um subconjeto não vazio de {@link PROMOTION_KINDS}.
   */
  setPromotionOptions(opts: readonly (readonly PieceKind[])[]): void {
    if (opts.length !== this.numPlayers) {
      throw new Error(`promotionOptions deve ter ${this.numPlayers} elementos`);
    }
    const out: PieceKind[][] = [];
    for (let i = 0; i < this.numPlayers; i++) {
      validatePromotionOptionsEntry(opts[i], i);
      out.push([...(opts[i] as readonly PieceKind[])]);
    }
    this.#promotionOptions = out;
  }

  /**
   * Normaliza opções de promoção vindas de config/snapshot (leniente:
   * ausente/inválido → padrão por jogador; entradas inválidas → padrão).
   * Usado no construtor e em `fromSnapshot` (salvas antigas sem o campo).
   */
  static normalizePromotionOptions(
    raw: unknown,
    numPlayers: number
  ): PieceKind[][] {
    const out: PieceKind[][] = Array.from({ length: numPlayers }, () => [
      ...DEFAULT_PROMOTION_OPTIONS,
    ]);
    if (!Array.isArray(raw)) return out;
    for (let i = 0; i < numPlayers && i < raw.length; i++) {
      const entry = raw[i];
      if (!Array.isArray(entry) || entry.length === 0) continue;
      const seen: PieceKind[] = [];
      for (const k of entry) {
        if (
          typeof k === "string" &&
          (PROMOTION_KINDS as readonly string[]).includes(k) &&
          !seen.includes(k as PieceKind)
        ) {
          seen.push(k as PieceKind);
        }
      }
      if (seen.length > 0) out[i] = seen;
    }
    return out;
  }

  /**
   * Altera a ordem de turnos (só fase pre). Os jogadores (índices), as
   * peças e os planos permanecem com cada jogador — apenas muda quem joga
   * em seguida.
   */
  setTurnOrder(order: readonly number[]): void {
    validateTurnOrder(order, this.numPlayers);
    const out = [...order];
    if (!out.includes(this.#currentPlayer)) {
      throw new Error("currentPlayer fora da nova turnOrder");
    }
    this.#turnOrder = out;
  }

  /** Define o próximo jogador a jogar (usado no início: primeiro da turnOrder). */
  setCurrentPlayer(player: number): void {
    if (!this.#turnOrder.includes(player)) {
      throw new Error("currentPlayer não está na turnOrder");
    }
    this.#currentPlayer = player;
  }

  key(pos: Position): string {
    return posKey(pos);
  }

  isInside(pos: Position): boolean {
    return inBounds(pos, this.sizes);
  }

  get hasWalls(): boolean {
    return !!this.#walls?.size;
  }

  #editableWalls(): Map<string, Cell> {
    if (!this.#walls || this.#sharedWalls) {
      this.#walls = new Map(this.#walls);
      this.#sharedWalls = false;
    }
    return this.#walls;
  }

  isEmpty(pos: Position): boolean {
    if (!this.isInside(pos)) return false;
    return this.get(pos) === null;
  }

  get(pos: Position): Piece | null {
    if (!this.isInside(pos)) return null;
    const key = posKey(pos);
    if (key === this.#duckKey) return { kind: "duck", player: NO_PLAYER };
    return this.#cells.get(key)?.piece ?? this.#walls?.get(key)?.piece ?? null;
  }

  place(pos: Position, piece: Piece): void {
    if (!this.isInside(pos)) {
      throw new Error(`posicao ${posKey(pos)} fora do tabuleiro`);
    }
    if (!this.isEmpty(pos)) {
      throw new Error(`posicao ${posKey(pos)} ja ocupada`);
    }
    if (piece.kind === "duck") throw new Error("O pato só entra ao concluir uma jogada do modo Pato.");
    if (piece.kind === "wall") {
      // Parede não pertence a nenhum jogador.
      if (piece.player !== NO_PLAYER) {
        throw new Error(
          `parede nao tem jogador (use player = ${NO_PLAYER})`
        );
      }
    } else if (
      !Number.isInteger(piece.player) ||
      piece.player < 0 ||
      piece.player >= this.numPlayers
    ) {
      throw new Error(`player ${piece.player} fora de [0, ${this.numPlayers - 1}]`);
    }
    // Peão sobre o próprio plano de promoção não é permitido (regra do jogo).
    const plane = this.promotions[piece.player];
    if (piece.kind === "pawn" && plane !== null && pos[plane.axis] === plane.value) {
      throw new Error(
        `peao de player ${piece.player} nao pode ficar em ${posKey(pos)}: satisfaz o plano de promocao (eixo ${plane.axis} = ${plane.value})`
      );
    }
    const id = piece.id ?? this.#nextPieceId++;
    const key = posKey(pos);
    const cell = { pos: Object.freeze([...pos]), piece: { kind: piece.kind, player: piece.player, id } };
    if (piece.kind === "wall") {
      Object.freeze(cell.piece);
      this.#editableWalls().set(key, cell);
    } else {
      this.#cells.set(key, cell);
      this.#armies = undefined;
    }
    if (piece.kind === "pawn") {
      this.#pawnMeta.set(key, { firstMoveUsed: false });
    }
  }

  take(pos: Position): Piece | null {
    const k = posKey(pos);
    const wall = this.#walls?.get(k);
    if (wall) {
      this.#editableWalls().delete(k);
      return { ...wall.piece };
    }
    const piece = this.#cells.get(k)?.piece ?? null;
    if (piece) {
      this.#cells.delete(k);
      this.#armies = undefined;
      this.#pawnMeta.delete(k);
    }
    return piece;
  }

  pawnMeta(pos: Position): PawnMeta | undefined {
    return this.#pawnMeta.get(posKey(pos));
  }

  /**
   * Jogadas legais a partir de `from` para o jogador do turno atual.
   * Retorna vazio se a casa estiver vazia, fora do tabuleiro ou for do jogador
   * que não está jogando.
   */
  legalMoves(from: Position, tacticalOnly = false): Move[] {
    return legalMovesFor(this, from, tacticalOnly ? "tactical" : "all");
  }

  hasLegalMoveFrom(from: Position): boolean {
    return legalMovesFor(this, from, "first").length > 0;
  }

  /** Padrão copiado do último lance de outro jogador. */
  jokerPattern(player: number): PieceKind | null {
    return this.#jokerPatterns[player] ?? null;
  }

  movementKind(piece: Piece): PieceKind | null {
    return piece.kind === "joker" ? this.jokerPattern(piece.player) : piece.kind;
  }

  /** A captura do último rei adversário termina o turno sem mover o pato. */
  requiresDuckPlacement(from: Position, to: Position): boolean {
    if (!this.duckChess) return false;
    const captured = this.get(to);
    if (captured?.kind !== "king") return true;
    const mover = this.get(from)?.player;
    return this.#turnOrder.some((player) => (mover === undefined || !this.allied(player, mover)) && player !== captured.player &&
      !this.#inertPlayers.has(player) && this.hasKing(player));
  }

  /**
   * Valida o destino do pato usando a ocupação após o deslocamento da peça.
   * A posição anterior do pato continua ocupada durante essa validação.
   */
  canPlaceDuck(move: Move, pos: Position): boolean {
    if (!this.duckChess || !this.isInside(pos)) return false;
    const key = posKey(pos);
    if (key === posKey(move.to) || (move.castling && key === posKey(move.castling.rookTo))) return false;
    return key === posKey(move.from) ||
      (move.castling !== undefined && key === posKey(move.castling.rookFrom)) ||
      (move.enPassant !== undefined && key === posKey(move.enPassant.capturedAt)) ||
      this.isEmpty(pos);
  }

  /**
   * Aplica uma jogada e avança o turno. Lança erro se a jogada não for legal.
   * - Capturas: remove a peça do destino (ou, en passant, a peça capturada
   *   da casa de origem, que é a casa que o peão passou por cima).
   * - Roque: o rei se move e a torre se move junto (from→to, rookFrom→rookTo).
   * - Promoção: se o peão chegar ao próprio plano de promoção, é promovido a
   *   `promotionKind` (deve estar nas `promotionOptions` do jogador; sem
   *   escolha, usa rainha se permitida, senão a 1ª opção).
   *
   * Retorna o resultado da jogada (capturado + roque/en passant) para o
   * servidor registrar o histórico.
   */
  move(
    from: Position,
    to: Position,
    promotionKind?: PieceKind,
    duckTo?: Position
  ): MoveResult {
    if (!from || !to) throw new Error("from and to are required");
    if (promotionKind === "king") throw new Error("promocao para rei nao e permitida");

    const legal = this.legalMoves(from);
    const chosen = legal.find((m) => m.to.join("_") === to.join("_"));
    if (!chosen) {
      throw new Error(
        `jogada ilegal: ${from.join("_")} -> ${to.join("_")}`
      );
    }
    return this.applyGeneratedMove(chosen, promotionKind, duckTo);
  }

  /** Aplica um lance já validado por legalMoves na posição atual ou numa cópia dela. */
  applyGeneratedMove(chosen: Move, promotionKind?: PieceKind, duckTo?: Position): MoveResult {
    const { from, to } = chosen;
    if (promotionKind === "king") throw new Error("promocao para rei nao e permitida");
    const piece = this.get(from) ?? null;
    if (!piece) throw new Error("casa de partida vazia");

    const needsDuck = this.requiresDuckPlacement(from, to);
    if (duckTo !== undefined && (!needsDuck || !this.canPlaceDuck(chosen, duckTo))) {
      throw new Error("Destino inválido para o pato.");
    }
    if (needsDuck && duckTo === undefined) {
      throw new Error("Escolha uma casa vazia para o pato.");
    }
    const duck = duckTo === undefined ? undefined : {
      from: this.#duckKey === null ? null : posFromKey(this.#duckKey),
      to: [...duckTo],
    };
    const pattern = this.movementKind(piece);

    // Lê o meta ANTES de remover (take apaga o pawnMeta).
    const meta = this.pawnMeta(from);

    // Decide o resultado ANTES de mutar (take/place): se a promoção é
    // inválida (peça fora das opções), o tabuleiro fica intacto.
    let newKind: PieceKind = piece.kind;
    let newMeta: PawnMeta | null = null;
    if (piece.kind === "pawn" && meta) {
      const plane = this.promotions[piece.player];
      // Plane set always holds (validated at start); guard only for safety.
      if (plane !== null && to[plane.axis] === plane.value) {
        const allowed = this.#promotionOptions[piece.player] ?? [];
        if (promotionKind !== undefined) {
          if (!allowed.includes(promotionKind)) {
            throw new Error(
              `promocao para "${promotionKind}" nao esta entre as opcoes de promocao do jogador ${piece.player} (${allowed.join(", ")})`
            );
          }
          newKind = promotionKind;
        } else {
          // Sem escolha explícita (ex.: cliente antigo): rainha se permitida,
          // senão a primeira opção.
          newKind = allowed.includes("queen") ? "queen" : allowed[0]!;
        }
      } else {
        newMeta = { firstMoveUsed: true };
      }
    }

    this.take(from);

    // Captura: en passant remove a peça da casa capturada (NÃO da casa de
    // destino, que é o espaço vazado pelo duplo passo).
    let captured: { kind: PieceKind; player: number } | null = null;
    if (chosen.enPassant) {
      const cap = this.take(chosen.enPassant.capturedAt);
      captured = cap ? { kind: cap.kind, player: cap.player } : null;
    } else {
      const cap = this.take(to);
      captured = cap ? { kind: cap.kind, player: cap.player } : null;
    }

    // Roque: a torre também se move (junto com o rei) e fica com o ID dela.
    let castling: { rookFrom: Position; rookTo: Position } | undefined;
    let rookIdToMark: number | undefined;
    if (chosen.castling) {
      const rookFrom = chosen.castling.rookFrom;
      const rookTo = chosen.castling.rookTo;
      const rookPiece = this.get(rookFrom);
      if (!rookPiece || rookPiece.kind !== "rook" || rookPiece.player !== piece.player) {
        throw new Error("jogada de roque invalida: torre ausente");
      }
      castling = { rookFrom, rookTo };
      rookIdToMark = rookPiece.id;
      this.take(rookFrom);
      this.place(rookTo, {
        kind: "rook",
        player: piece.player,
        id: rookPiece.id,
      });
    }

    this.place(to, { kind: newKind, player: piece.player, id: piece.id });
    if (newMeta) this.#pawnMeta.set(posKey(to), newMeta);

    // Rastreamento de movimentos (roque): rei/torre movidos perdem a
    // capacidade de fazer roque para sempre.
    if (piece.kind === "king") {
      this.#kingMoved.add(piece.player);
    }
    if (piece.kind === "rook" && piece.id !== undefined) {
      this.#movedRooks.add(piece.id);
    }
    if (rookIdToMark !== undefined) {
      this.#movedRooks.add(rookIdToMark);
    }

    // En passant: ativo SÓ se a jogada foi um duplo passo (peão, primeiro
    // movimento, avançando 2 ao longo do eixo de promoção); caso contrário
    // o estado se esgota (só vale na jogada imediatamente seguinte).
    const plane = this.promotions[piece.player];
    if (
      piece.kind === "pawn" &&
      meta !== undefined &&
      !meta.firstMoveUsed &&
      plane !== null &&
      !castling &&
      to[plane.axis] - from[plane.axis] ===
        2 * (plane.value > from[plane.axis] ? 1 : -1)
    ) {
      this.#enPassant = {
        pawnPos: [...to],
        player: piece.player,
        axis: plane.axis,
        toward: (plane.value > from[plane.axis] ? 1 : -1) as 1 | -1,
      };
    } else {
      this.#enPassant = null;
    }

    if (duck) this.#duckKey = posKey(duck.to);
    this.#jokerPatterns = this.#jokerPatterns.map((previous, player) =>
      player === piece.player ? previous : pattern
    );

    // Avança o turno na turnOrder.
    const i = this.#turnOrder.indexOf(this.#currentPlayer);
    this.#currentPlayer = this.#turnOrder[(i + 1) % this.numPlayers];

    this.moveHistory.push({
      from,
      to,
      captures: !!captured,
      promotionKind:
        piece.kind === "pawn" && newKind !== "pawn" ? newKind : undefined,
      castling,
      enPassant: chosen.enPassant,
      ...(duck ? { duck } : {}),
    });

    return { captured, castling, enPassant: chosen.enPassant, duck };
  }

  /** Checa que nenhum peão está no próprio plano de promoção. */
  hasPawnOnOwnPlane(): boolean {
    for (const { pos, piece } of this.#cells.values()) {
      if (piece.kind !== "pawn") continue;
      const plane = this.promotions[piece.player];
      if (plane !== null && pos[plane.axis] === plane.value) return true;
    }
    return false;
  }

  allPromotionsDefined(): boolean {
    return this.promotions.every((p) => p !== null);
  }

  /** Copia a posição para explorar um ramo sem revalidar as peças já colocadas. */
  forkPosition(): Board {
    const board = new Board({
      dimensions: this.d,
      duckChess: this.duckChess,
      sizes: this.sizes,
      numPlayers: this.numPlayers,
      teams: this.#teams,
      promotions: this.#promotions.map((plane) => plane && { ...plane }),
      promotionOptions: this.#promotionOptions,
      turnOrder: this.#turnOrder,
    }, this.#currentPlayer);
    if (this.hasWalls) {
      board.#walls = this.#walls;
      this.#sharedWalls = board.#sharedWalls = true;
    }
    for (const [key, { pos, piece }] of this.#cells) board.#cells.set(key, { pos, piece: { ...piece } });
    for (const [key, meta] of this.#pawnMeta) board.#pawnMeta.set(key, { ...meta });
    board.#duckKey = this.#duckKey;
    board.#jokerPatterns = [...this.#jokerPatterns];
    board.#inertPlayers = new Set(this.#inertPlayers);
    board.#kingMoved = new Set(this.#kingMoved);
    board.#movedRooks = new Set(this.#movedRooks);
    board.#nextPieceId = this.#nextPieceId;
    board.#enPassant = this.#enPassant && { ...this.#enPassant, pawnPos: [...this.#enPassant.pawnPos] };
    return board;
  }

  wallKeys(): string[] {
    return this.#walls ? [...this.#walls.keys()].sort() : [];
  }

  /** Use a chave apenas dentro da mesma partida. */
  searchKey(): string {
    const state = this.dynamicSearchKey();
    return this.hasWalls ? state + "/" + this.wallKeys().join(",") : state;
  }

  /** A busca associa as paredes ao contexto comum de todos os ramos. */
  dynamicSearchKey(): string {
    const cells: string[] = [];
    for (const [key, { piece }] of this.#cells) {
      const special = piece.kind === "pawn" ? this.#pawnMeta.get(key)?.firstMoveUsed === false :
        piece.kind === "rook" && !this.#kingMoved.has(piece.player) &&
        piece.id !== undefined && !this.#movedRooks.has(piece.id);
      cells.push(`${key}:${piece.player}:${piece.kind}:${+special}`);
    }
    cells.sort();
    const pass = this.#enPassant;
    return JSON.stringify([this.#currentPlayer, cells, this.#duckKey, this.#jokerPatterns,
      [...this.#inertPlayers].sort(), [...this.#kingMoved].sort(),
      pass && [pass.pawnPos, pass.player, pass.axis, pass.toward]]);
  }

  snapshot(): BoardSnapshot {
    const cells: BoardSnapshot["cells"] = {};
    for (const [k, { piece }] of this.#cells) {
      cells[k] = { kind: piece.kind, player: piece.player, id: piece.id };
    }
    if (this.#walls) {
      for (const [key, { piece }] of this.#walls) cells[key] = { ...piece };
    }
    if (this.#duckKey !== null) cells[this.#duckKey] = { kind: "duck", player: NO_PLAYER };
    return {
      ...(this.duckChess ? { duckChess: true } : {}),
      jokerPatterns: [...this.#jokerPatterns],
      d: this.d,
      sizes: [...this.sizes],
      cells,
      pawnMeta: Object.fromEntries(this.#pawnMeta),
      nextPieceId: this.#nextPieceId,
      enPassant: this.#enPassant
        ? {
            pawnPos: [...this.#enPassant.pawnPos],
            player: this.#enPassant.player,
            axis: this.#enPassant.axis,
            toward: this.#enPassant.toward,
          }
        : null,
      kingMoved: [...this.#kingMoved],
      movedRooks: [...this.#movedRooks],
      currentPlayer: this.#currentPlayer,
      numPlayers: this.numPlayers,
      teams: this.#teams,
      promotions: [...this.#promotions],
      promotionOptions: this.#promotionOptions.map((o) => [...o]),
      turnOrder: [...this.#turnOrder],
      inertPlayers: [...this.#inertPlayers],
    };
  }

  static fromSnapshot(snapshot: BoardSnapshot): Board {
    const board = new Board(
      {
        dimensions: snapshot.d,
        duckChess: snapshot.duckChess,
        sizes: snapshot.sizes,
        numPlayers: snapshot.numPlayers,
        teams: snapshot.teams,
        promotions: snapshot.promotions,
        promotionOptions: Board.normalizePromotionOptions(
          snapshot.promotionOptions,
          snapshot.numPlayers
        ),
        turnOrder: snapshot.turnOrder,
      },
      snapshot.currentPlayer
    );
    for (const [k, piece] of Object.entries(snapshot.cells)) {
      if (piece.kind === "duck") {
        if (!board.duckChess || board.#duckKey !== null || piece.player !== NO_PLAYER || !board.isInside(posFromKey(k))) {
          throw new Error("Pato inválido no tabuleiro salvo.");
        }
        board.#duckKey = posKey(posFromKey(k));
        continue;
      }
      board.place(posFromKey(k), {
        kind: piece.kind,
        player: piece.player,
        id: piece.id,
      });
    }
    for (const [k, meta] of Object.entries(snapshot.pawnMeta)) {
      board.#pawnMeta.set(k, meta);
    }
    board.#enPassant = snapshot.enPassant
      ? {
          pawnPos: [...snapshot.enPassant.pawnPos],
          player: snapshot.enPassant.player,
          axis: snapshot.enPassant.axis,
          toward: snapshot.enPassant.toward,
        }
      : null;
    board.#kingMoved = new Set(snapshot.kingMoved ?? []);
    board.#movedRooks = new Set(snapshot.movedRooks ?? []);
    board.#nextPieceId =
      snapshot.nextPieceId ??
      Math.max(0, ...Object.values(snapshot.cells).map((c) => c.id ?? 0)) + 1;
    board.#jokerPatterns = board.#jokerPatterns.map((_, player) => {
      const pattern = snapshot.jokerPatterns?.[player];
      return pattern && PIECE_KINDS.includes(pattern) &&
        pattern !== "duck" && pattern !== "wall" && pattern !== "joker" ? pattern : null;
    });
    board.setInertPlayers(snapshot.inertPlayers ?? []);
    return board;
  }
}
