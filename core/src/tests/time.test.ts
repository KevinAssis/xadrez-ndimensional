import { describe, it, expect } from "vitest";
import {
  activeCount,
  applyMoveTime,
  displayMs,
  hasFlagged,
  newTimeState,
  settleTime,
  type TimeState,
} from "../index";

/** Simula "jogador `current` concluiu a jogada no instante `now`". */
function doMove(t: TimeState, current: number, now: number): void {
  settleTime(t, current, now);
  applyMoveTime(t, current, now);
}

describe("newTimeState", () => {
  it("none: zeros", () => {
    const t = newTimeState({ kind: "none" }, 3, 1000);
    expect(t.remainingMs).toEqual([0, 0, 0]);
    expect(t.movesMade).toEqual([0, 0, 0]);
    expect(t.flagged).toEqual([false, false, false]);
    expect(t.updatedAt).toBe(1000);
  });
  it("baseMs por jogador", () => {
    const t = newTimeState({ kind: "total", baseMs: 60000, delayMs: 0, incrementMs: 0 }, 2, 0);
    expect(t.remainingMs).toEqual([60000, 60000]);
  });
});

describe("hourglass (ampulheta)", () => {
  it("2p: tempo gasto por um vira do outro; soma constante", () => {
    const t = newTimeState({ kind: "hourglass", baseMs: 10000 }, 2, 0);
    // Turno de p0, 5s decorridos:
    expect(displayMs(t, 0, 0, 5000)).toBe(5000);
    expect(displayMs(t, 1, 0, 5000)).toBe(15000);
    settleTime(t, 0, 5000);
    expect(t.remainingMs).toEqual([5000, 15000]);
    // Turno de p1, 2s decorridos:
    expect(displayMs(t, 1, 1, 7000)).toBe(13000);
    expect(displayMs(t, 0, 1, 7000)).toBe(7000);
    doMove(t, 1, 7000);
    expect(t.remainingMs[0]).toBe(7000);
    expect(t.remainingMs[1]).toBe(13000);
    expect(t.remainingMs[0] + t.remainingMs[1]).toBe(20000);
  });

  it("3p: gasto dividido igualmente entre os dois outros", () => {
    const t = newTimeState({ kind: "hourglass", baseMs: 6000 }, 3, 0);
    expect(displayMs(t, 1, 0, 3000)).toBe(7500);
    expect(displayMs(t, 2, 0, 3000)).toBe(7500);
    settleTime(t, 0, 3000);
    expect(t.remainingMs).toEqual([3000, 7500, 7500]);
    expect(t.remainingMs.reduce((a, b) => a + b, 0)).toBe(18000);
  });

  it("soma dos ativos constante mesmo quando o settle cai depois do zero", () => {
    const t = newTimeState({ kind: "hourglass", baseMs: 3000 }, 3, 0);
    // p0 zera aos 3s, mas o tick/settle só cai aos 3,6s:
    expect(hasFlagged(t, 0, 3600)).toBe(true);
    settleTime(t, 0, 3600);
    expect(t.remainingMs[0]).toBe(0);
    // Gasto limitado a 3000 → +1500 para cada outro; soma dos ativos intacta.
    expect(t.remainingMs[1]).toBe(4500);
    expect(t.remainingMs[2]).toBe(4500);
    // display congela a transferência depois do zero:
    expect(displayMs(t, 1, 0, 4000)).toBe(4500);
  });

  it("flagged: fica em 0 e não recebe transferência", () => {
    const t = newTimeState({ kind: "hourglass", baseMs: 6000 }, 3, 0);
    settleTime(t, 0, 3000); // [3000, 7500, 7500]
    t.flagged[2] = true; // p2 "esgotou"
    expect(displayMs(t, 2, 1, 5000)).toBe(0);
    expect(activeCount(t)).toBe(2);
    // Turno de p1: só p0 recebe a transferência (k−1 = 1).
    expect(displayMs(t, 0, 1, 5000)).toBe(5000); // 3000 + 2000/1
    settleTime(t, 1, 5000);
    expect(t.remainingMs[0]).toBe(5000);
    expect(t.remainingMs[1]).toBe(5500);
    // o restante consolidado do flagged não muda (o display que zera):
    expect(t.remainingMs[2]).toBe(7500);
    expect(displayMs(t, 2, 0, 6000)).toBe(0);
  });

  it("mantém o relógio do bot reserva zerado sem consumir tempo dos outros jogadores", () => {
    const t = newTimeState({ kind: "hourglass", baseMs: 6000 }, 3, 0);
    settleTime(t, 0, 6000);
    t.reservePaused = [true, false, false];
    doMove(t, 0, 7000);
    expect(t.movesMade[0]).toBe(1);
    expect(t.remainingMs).toEqual([0, 9000, 9000]);
    expect(hasFlagged(t, 0, 7000)).toBe(false);
    expect(displayMs(t, 2, 1, 8000)).toBe(10000);
    doMove(t, 1, 8000);
    expect(t.remainingMs).toEqual([0, 8000, 10000]);
  });
});

describe("perMove (por jogada)", () => {
  const mk = () =>
    newTimeState({ kind: "perMove", baseMs: 10000, delayMs: 2000, incrementMs: 5000 }, 2, 0);

  it("janela de atraso não conta; depois conta do orçamento", () => {
    const t = mk();
    expect(displayMs(t, 0, 0, 1000)).toBe(10000); // ainda no atraso
    expect(displayMs(t, 0, 0, 5000)).toBe(10000 - 3000); // 2s de atraso + 3s
    expect(hasFlagged(t, 0, 11999)).toBe(false); // atraso + orçamento − 1
    expect(hasFlagged(t, 0, 12000)).toBe(true); // atraso + orçamento
  });

  it("incremento acumula: 1ª jogada base, 2ª base+inc, 3ª base+2inc", () => {
    const t = mk();
    // p0 joga em t=3000 (1s contada):
    doMove(t, 0, 3000);
    expect(t.movesMade[0]).toBe(1);
    // Orçamento da PRÓXIMA jogada de p0:
    expect(displayMs(t, 0, 1, 3000)).toBe(15000);
    // p1 joga (1ª dele = base 10000):
    doMove(t, 1, 5000);
    // p0 joga de novo (2ª dele = 15000):
    expect(displayMs(t, 0, 0, 5000)).toBe(15000);
    doMove(t, 0, 8000);
    // 3ª de p0 = base + 2×inc:
    expect(displayMs(t, 0, 1, 8000)).toBe(20000);
  });

  it("sem incremento: orçamento constante", () => {
    const t = newTimeState({ kind: "perMove", baseMs: 5000, delayMs: 0, incrementMs: 0 }, 2, 0);
    doMove(t, 0, 2000);
    doMove(t, 1, 4000);
    expect(displayMs(t, 0, 1, 4000)).toBe(5000);
  });
});

describe("total (tempo total da partida, 10+5)", () => {
  const mk = () =>
    newTimeState({ kind: "total", baseMs: 10000, delayMs: 2000, incrementMs: 3000 }, 2, 0);

  it("conta para baixo depois do atraso; +incremento ao concluir jogada", () => {
    const t = mk();
    expect(displayMs(t, 0, 0, 1000)).toBe(10000); // atraso
    expect(displayMs(t, 0, 0, 5000)).toBe(7000); // 3s contadas
    doMove(t, 0, 5000);
    expect(t.remainingMs[0]).toBe(10000); // 7000 + 3000
    expect(t.movesMade[0]).toBe(1);
  });

  it("relógio nunca fica negativo (clampa em 0) e flag no zero", () => {
    const t = mk();
    expect(hasFlagged(t, 0, 11999)).toBe(false);
    expect(hasFlagged(t, 0, 12000)).toBe(true); // 2000 + 10000
    settleTime(t, 0, 12000);
    expect(t.remainingMs[0]).toBe(0);
    t.flagged[0] = true;
    expect(displayMs(t, 0, 1, 13000)).toBe(0);
  });

  it("sem atraso nem incremento: relógio simples", () => {
    const t = newTimeState({ kind: "total", baseMs: 60000, delayMs: 0, incrementMs: 0 }, 2, 0);
    doMove(t, 0, 30000);
    expect(t.remainingMs[0]).toBe(30000);
    expect(t.remainingMs[1]).toBe(60000);
  });
});

describe("flagged / none", () => {
  it("flagged: display sempre 0", () => {
    const t = newTimeState({ kind: "hourglass", baseMs: 5000 }, 2, 0);
    t.flagged[1] = true;
    expect(displayMs(t, 1, 1, 100000)).toBe(0);
    expect(displayMs(t, 1, 0, 100000)).toBe(0);
  });
  it("none: hasFlagged sempre falso, display estático", () => {
    const t = newTimeState({ kind: "none" }, 2, 0);
    expect(hasFlagged(t, 0, 1e15)).toBe(false);
    expect(displayMs(t, 0, 0, 1e15)).toBe(0);
  });
});
