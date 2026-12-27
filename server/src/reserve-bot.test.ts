import assert from "node:assert/strict";
import { test } from "node:test";
import { newTimeState } from "../../core/src/time";
import { canRunReserve, championshipWithoutPlayers, defaultNoShowMs, noShowDeadline, parseReserveBot } from "./reserve-bot";
import type { GamePlayer } from "./types";

test("só admite participantes ativos ou um PC compartilhado de confiança", () => {
  const players: GamePlayer[] = [
    { id: 0, userId: "expirado", guestName: null, reserveTakenOver: true },
    { id: 1, userId: "ativo", guestName: null },
    { id: 2, userId: "expirado", guestName: "Mesmo aparelho" },
    { id: 3, userId: "eliminado", guestName: null },
    { id: 4, userId: "flag", guestName: null },
  ];
  const time = newTimeState({ kind: "none" }, players.length);
  time.flagged[4] = true;
  const game = { players, time, eliminated: [3] };
  assert.equal(canRunReserve(game, { id: "ativo" }, false), true);
  assert.equal(canRunReserve(game, { id: "expirado" }, true), false);
  assert.equal(canRunReserve(game, { id: "flag" }, true), false);
  assert.equal(canRunReserve(game, { id: "eliminado" }, true), false);
  assert.equal(canRunReserve(game, { id: "externo" }, false), false);
  assert.equal(canRunReserve(game, { id: "externo" }, true), true);
});

test("valida nível, orçamento e ajustes de busca do reserva compartilhado", () => {
  assert.equal(parseReserveBot(null), null);
  const config = { level: "estrategista", thinkMs: 200, maxNodes: 120, style: "equilibrado" };
  assert.deepEqual(parseReserveBot(config), config);
  assert.throws(() => parseReserveBot({ ...config, level: "aleatorio" }), /estilo válido/);
  assert.throws(() => parseReserveBot({ ...config, thinkMs: 201 }), /tempo/);
});

test("cancela somente partidas de campeonato que ficariam só com reservas", () => {
  const game = {
    championshipId: "campeonato", status: "active" as const,
    time: newTimeState({ kind: "none" }, 3), eliminated: [2],
    players: [
      { id: 0, userId: "reserva", guestName: null, reserveTakenOver: true },
      { id: 1, userId: "jogador", guestName: null, reserveTakenOver: false },
      { id: 2, userId: "eliminado", guestName: null, reserveTakenOver: false },
    ],
  };
  assert.equal(championshipWithoutPlayers(game), false);
  assert.equal(championshipWithoutPlayers(game, 1), true);
  game.players[1].reserveTakenOver = true;
  assert.equal(championshipWithoutPlayers(game), true);
  assert.equal(championshipWithoutPlayers({ ...game, championshipId: undefined }), false);
  assert.equal(championshipWithoutPlayers({ ...game, status: "finished" }), false);
});

test("prazo automático usa três turnos ou uma tolerância adequada ao relógio", () => {
  const minute = 60_000;
  const day = 24 * 60 * minute;
  assert.equal(defaultNoShowMs({ kind: "perMove", baseMs: day, delayMs: 0, incrementMs: 0 }), 3 * day);
  assert.equal(defaultNoShowMs({ kind: "none" }), 3 * day);
  assert.equal(defaultNoShowMs({ kind: "total", baseMs: 60 * minute, delayMs: 0, incrementMs: 10_000 }),
    15 * minute + 10_000);
  assert.equal(defaultNoShowMs({ kind: "hourglass", baseMs: minute }), 2 * minute);
});

test("prazo usa o agendamento em pré-jogo e o início efetivo em jogo ativo", () => {
  const createdAt = "2026-12-20T00:00:00.000Z";
  const scheduledAt = "2026-12-21T00:00:00.000Z";
  const startedAt = "2026-12-22T00:00:00.000Z";
  const game = {
    championshipId: "campeonato", status: "pre" as const, scheduledAt, startedAt, createdAt,
    time: newTimeState({ kind: "none" }, 2),
    players: [{ id: 0, userId: "a", guestName: null }, { id: 1, userId: "b", guestName: null }],
    invitations: [],
  };
  assert.equal(noShowDeadline(game, undefined), Date.parse("2026-12-24T00:00:00.000Z"));
  assert.equal(noShowDeadline({ ...game, status: "active" }, 15), Date.parse(startedAt) + 15 * 60_000);
  assert.equal(noShowDeadline(game, null), null);
  assert.equal(noShowDeadline({ ...game, championshipId: undefined }, undefined), null);
});

test("aguarda os convites de todas as vagas e conta a partir de um convite enviado tarde", () => {
  const scheduledAt = "2026-12-21T00:00:00.000Z";
  const invitedAt = "2026-12-23T00:00:00.000Z";
  const game = {
    championshipId: "campeonato", status: "pre" as const, scheduledAt, startedAt: null, createdAt: scheduledAt,
    time: newTimeState({ kind: "none" }, 2),
    players: [{ id: 0, userId: "a", guestName: null }, { id: 1, userId: null, guestName: null }],
    invitations: [],
  };
  assert.equal(noShowDeadline(game, 72 * 60), null);
  assert.equal(noShowDeadline({
    ...game, invitations: [{ id: "convite", slot: 1, userId: "b", invitedAt }],
  }, 72 * 60), Date.parse("2026-12-26T00:00:00.000Z"));
});
