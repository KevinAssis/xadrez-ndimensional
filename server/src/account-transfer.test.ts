import assert from "node:assert/strict";
import { test } from "node:test";
import { standard2D } from "../../core/src/presets";
import { defaultRules } from "../../core/src/rules";
import { newTimeState } from "../../core/src/time";
import { transferChampionship, transferGame } from "./account-transfer";
import type { Championship, GameRecord } from "./types";

const source = { id: "origem", name: "Origem" };
const target = { id: "destino", name: "Destino" };
const at = "2026-12-20T22:00:00.000Z";

test("mescla os vínculos sem perder a segunda vaga nem confirmar um convite pela conta de destino", () => {
  const game: GameRecord = {
    id: "partida",
    name: "Partida",
    status: "pre",
    creatorId: source.id,
    board: standard2D(),
    time: newTimeState({ kind: "none" }, 2),
    players: [{ id: 0, userId: target.id, guestName: null }, { id: 1, userId: null, guestName: null }],
    playerColors: [null, null],
    playerOutlineColors: [null, null],
    rules: defaultRules(),
    scores: [0, 0],
    eliminated: [],
    scoreLog: [],
    lastMover: null,
    result: null,
    drawProposal: null,
    history: [],
    chat: [{ id: "msg", userId: source.id, name: source.name, text: "Olá", at }],
    chatBans: [source.id, target.id],
    invitations: [{ id: "convite", userId: source.id, slot: 1, invitedAt: at }],
    createdAt: at,
    lastUpdatedAt: at,
    startedAt: null,
    finishedAt: null,
  };
  const merged = transferGame(game, source, target, true, true, at);
  assert.equal(merged.creatorId, target.id);
  assert.deepEqual(merged.invitations, [{ ...game.invitations[0], userId: target.id, guestName: source.name }]);
  assert.deepEqual(merged.players, game.players);
  assert.deepEqual(merged.chat, [{ ...game.chat[0], userId: target.id }]);
  assert.deepEqual(merged.chatBans, [target.id]);

  game.invitations = [];
  game.players[1].userId = source.id;
  const withBothSeats = transferGame(game, source, target, true, true, at);
  assert.deepEqual(withBothSeats.players[1], { id: 1, userId: target.id, guestName: source.name, mergedAccount: true });
});

test("transfere a propriedade e as vagas da fila sem alterar dependências da chave", () => {
  const setup = {
    board: standard2D().snapshot(),
    control: { kind: "none" } as const,
    rules: defaultRules(),
    playerColors: [null, null],
    playerOutlineColors: [null, null],
  };
  const championship: Championship = {
    id: "campeonato", creatorId: source.id, name: "Campeonato", scoring: "result",
    fixtureBatches: [{
      setup, earliest: at,
      pending: [{ id: "final", name: "Final", sources: [source.id, { winnerOf: "semifinal" }] }],
    }],
  };
  const merged = transferChampionship(championship, source.id, target.id);
  assert.equal(merged.creatorId, target.id);
  assert.deepEqual(merged.fixtureBatches?.[0].pending[0].sources, [target.id, { winnerOf: "semifinal" }]);
  assert.equal(merged.fixtureBatches?.[0].setup, setup);
});
