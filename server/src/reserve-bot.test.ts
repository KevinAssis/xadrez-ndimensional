import assert from "node:assert/strict";
import { test } from "node:test";
import { newTimeState } from "../../core/src/time";
import { canRunReserve, parseReserveBot } from "./reserve-bot";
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
