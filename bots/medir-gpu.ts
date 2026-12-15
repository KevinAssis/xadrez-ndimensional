import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Board, isInCheck } from "../core/src/index";

// Finais legais de rei e dama contra rei, sem obstáculos, no cubo de lado 8.
// A resposta esperada vem do gerador completo de lances, fora da medição.
function positions(count: number) {
  let seed = 11901;
  const sample = () => Array.from({ length: 4 }, () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 29);
  const rows: string[] = [];
  while (rows.length < count) {
    const board = new Board({ dimensions: 4, sizes: [8, 8, 8, 8], numPlayers: 2,
      promotions: [null, null], turnOrder: [0, 1] });
    const own = sample(), queen = sample(), enemy = sample();
    if (new Set([own, queen, enemy].map(p => p.join())).size < 3) continue;
    board.place(own, { player: 0, kind: "king" });
    board.place(queen, { player: 0, kind: "queen" });
    board.place(enemy, { player: 1, kind: "king" });
    if (isInCheck(board, 1)) continue;
    for (const from of [queen, own]) {
      for (const move of board.legalMoves(from)) {
        const child = board.forkPosition();
        child.applyGeneratedMove(move);
        child.setCurrentPlayer(1);
        const king = from === own ? move.to : own;
        const q = from === queen ? move.to : queen;
        rows.push([...king, ...q, ...enemy, child.legalMoves(enemy).length].join(" "));
        if (rows.length === count) return rows.join("\n");
      }
    }
  }
  throw Error("Quantidade inválida");
}

const cwd = fileURLToPath(new URL("./gpu/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "xadrez-gpu-"));
try {
  const bin = join(dir, "medir");
  execFileSync("g++", ["-std=c++17", "-O3", "-march=native", "medir.cpp", "-lOpenCL", "-o", bin],
    { cwd, stdio: "inherit" });
  execFileSync(bin, [], { cwd, input: positions(16384), stdio: ["pipe", "inherit", "inherit"] });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
