import { describe, expect, it } from "vitest";
import { displayMs, hasFlagged, isClockPaused, isDailyClockPause, newTimeState, settleTime } from "./time";
import type { TimeControl } from "./types";

const minute = 60_000;
const date = (day: string, time: string): number => Date.parse("2026-12-" + day + "T" + time + "-03:00");
const dailyPause = { startMinute: 23 * 60, endMinute: 8 * 60 };

describe("pausa diária do relógio", () => {
  it("congela o relógio à noite e volta a contar no fim exato da pausa", () => {
    const control: TimeControl = { kind: "total", baseMs: 60 * minute, delayMs: 0, incrementMs: 0, dailyPause };
    const time = newTimeState(control, 2, date("22", "22:30"));

    expect(isClockPaused(control, date("22", "22:59:59.999"))).toBe(false);
    expect(isClockPaused(control, date("22", "23:00"))).toBe(true);
    expect(isClockPaused(control, date("23", "08:00"))).toBe(false);
    expect(displayMs(time, 0, 0, date("23", "07:59"))).toBe(30 * minute);
    expect(hasFlagged(time, 0, date("23", "08:29:59.999"))).toBe(false);
    expect(hasFlagged(time, 0, date("23", "08:30"))).toBe(true);
  });

  it("desconta só o tempo ativo de vários dias, inclusive do atraso", () => {
    const control: TimeControl = { kind: "perMove", baseMs: 24 * 60 * minute, delayMs: 10 * minute, incrementMs: minute, dailyPause };
    const time = newTimeState(control, 2, date("22", "23:15"));

    expect(displayMs(time, 0, 0, date("23", "08:09"))).toBe(control.baseMs);
    settleTime(time, 0, date("24", "08:15"));
    expect(time.remainingMs[0]).toBe((9 * 60 - 5) * minute);
  });

  it("congela a transferência da ampulheta em uma pausa no mesmo dia", () => {
    const control: TimeControl = { kind: "hourglass", baseMs: 60 * minute, dailyPause: { startMinute: 720, endMinute: 780 } };
    const time = newTimeState(control, 3, date("22", "11:40"));

    expect(displayMs(time, 1, 0, date("22", "12:10"))).toBe(70 * minute);
    settleTime(time, 0, date("22", "12:50"));
    expect(time.remainingMs).toEqual([40, 70, 70].map((minutes) => minutes * minute));
    expect(displayMs(time, 1, 2, date("22", "13:10"))).toBe(75 * minute);
  });

  it("valida os limites em minutos e exige horários distintos", () => {
    expect(isDailyClockPause({ startMinute: 1439, endMinute: 0 })).toBe(true);
    expect(isDailyClockPause({ startMinute: 0, endMinute: 0 })).toBe(false);
    expect(isDailyClockPause({ startMinute: -1, endMinute: 60 })).toBe(false);
    expect(isDailyClockPause({ startMinute: 0, endMinute: 1440 })).toBe(false);
    expect(isDailyClockPause({ startMinute: 60.5, endMinute: 0 })).toBe(false);
  });
});
