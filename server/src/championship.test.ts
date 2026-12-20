import assert from "node:assert/strict";
import { test } from "node:test";
import { Board } from "../../core/src/board";
import { defaultRules } from "../../core/src/rules";
import { newTimeState } from "../../core/src/time";
import { championshipStandings, eliminationRounds, matchPermutations, reserveMatchTime, scheduledChampionshipSlots } from "./championship";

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

test("gera cada atribuição distinta e equilibra as posições", () => {
  const players = ["a", "b", "c", "d"];
  const matches = matchPermutations(players, 3);
  assert.equal(matches.length, 24);
  assert.equal(new Set(matches.map(m => m.join(","))).size, 24);
  for (const player of players) {
    for (let seat = 0; seat < 3; seat++) {
      assert.equal(matches.filter(match => match[seat] === player).length, 6);
    }
  }
});

test("monta chaves completas com passagens diretas quando necessário", () => {
  assert.deepEqual(eliminationRounds(["a", "b", "c", "d", "e"], 2), [1, 2, 1]);
  assert.deepEqual(eliminationRounds(["a", "b", "c", "d", "e"], 3), [1, 1]);
  assert.throws(() => eliminationRounds(["a", "b", "c", "d"], 3), /partidas completas/);
});

test("compartilha o horário entre escalações diferentes e preserva as vagas dos convites", () => {
  const at = Date.parse("2026-12-22T19:00:00Z");
  const interval = 60_000;
  const slots = scheduledChampionshipSlots([{
    status: "pre",
    scheduledAt: new Date(at).toISOString(),
    players: [{ id: 0, userId: "a", guestName: null }],
    invitations: [{ id: "convite", userId: "b", slot: 1, invitedAt: "2026-12-22T18:00:00Z" }],
  }, {
    status: "active",
    scheduledAt: new Date(at).toISOString(),
    players: [{ id: 0, userId: "e", guestName: null }],
    invitations: [],
  }]);
  assert.equal(reserveMatchTime(slots, ["e", "f"], at, 0), null);
  assert.equal(reserveMatchTime(slots, ["c", "d"], at, interval), at);
  assert.equal(reserveMatchTime(slots, ["b", "c"], at, 0), null);
  assert.equal(reserveMatchTime(slots, ["a", "c"], at, interval), at + interval);
  assert.equal(reserveMatchTime(slots, ["b", "d"], at, interval), at + interval);
  assert.equal(reserveMatchTime(slots, ["c", "d"], at, interval), at + interval * 2);
});

test("bot chamado para vaga pendente deixa a conta convidada sem pontos e sem falta de tempo", () => {
  const at = "2026-12-20T22:00:00.000Z";
  const board = new Board({
    dimensions: 2, sizes: [8, 8], numPlayers: 2, promotions: [null, null], turnOrder: [0, 1],
  });
  const result = { type: "checkmate", winner: 0, mated: 1, at } as const;
  const round = {
    status: "finished" as const,
    players: [
      { id: 0, userId: "ausente", guestName: null, reserveTakenOver: true, reserveCalled: true },
      { id: 1, userId: "presente", guestName: null },
    ],
    result,
    board,
    time: newTimeState({ kind: "none" }, 2),
    rules: defaultRules(),
    scores: [0, 0],
  };
  const standings = championshipStandings([round], "result", id => id);
  assert.deepEqual(standings.find(p => p.id === "ausente"),
    { id: "ausente", name: "ausente", played: 1, timeouts: 0, points: 0 });
});
