import assert from "node:assert/strict";
import { test } from "node:test";
import { Board } from "../../core/src/board";
import { defaultRules } from "../../core/src/rules";
import { newTimeState } from "../../core/src/time";
import { championshipStandings } from "./championship";

test("soma pontos de todos os jogadores elegíveis, inclusive quem perdeu a partida", () => {
  const board = new Board({
    dimensions: 2, sizes: [8, 8], numPlayers: 4,
    promotions: [null, null, null, null], turnOrder: [0, 1, 2, 3],
  });
  const players = ["Ana", "Bruno", "Caio", "Dora"].map((userId, id) => ({ id, userId, guestName: null }));
  const time = newTimeState({ kind: "none" }, players.length);
  time.flagged[2] = true;
  const at = new Date().toISOString();
  const scoreMatch = {
    status: "finished" as const,
    players: players.map(p => p.id === 3 ? { ...p, reserveTakenOver: true } : p),
    board,
    rules: { ...defaultRules(), victory: "score" as const },
    time,
    scores: [9, 5.25, 4.75, 3],
    result: { type: "score" as const, winner: 0, at },
  };
  const mateMatch = {
    ...scoreMatch,
    players,
    time: newTimeState({ kind: "none" }, players.length),
    rules: defaultRules(),
    scores: [0, 0, 0, 0],
    result: { type: "checkmate" as const, winner: 1, mated: 0, at },
  };
  const games = [scoreMatch, mateMatch];
  const raw = championshipStandings(games, "gamePoints", id => id);
  const results = championshipStandings(games, "result", id => id);
  assert.deepEqual(raw.map(({ name, points, timeouts }) => [name, points, timeouts]), [
    ["Ana", 9, 0], ["Bruno", 6.25, 0], ["Caio", 0, 1], ["Dora", 0, 1],
  ]);
  assert.deepEqual(results.map(({ name, points }) => [name, points]), [
    ["Ana", 1], ["Bruno", 1], ["Caio", 0], ["Dora", 0],
  ]);
});
