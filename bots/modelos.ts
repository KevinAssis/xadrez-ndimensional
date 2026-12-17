// A bancada lê as mesmas formações que o servidor instala em cada revisão.
import { Board } from "../core/src/index";
import { makeTemplateCatalog, TEMPLATE_CATALOG_VERSION } from "../server/src/template-catalog";

export const revision = TEMPLATE_CATALOG_VERSION;
export const models = makeTemplateCatalog("simulacao", "1970-01-01T00:00:00.000Z").map(model => {
  const { id, d, sizes, numPlayers, promotions, teams, pieces } = model;
  if (!d || !sizes || !numPlayers || !promotions) throw Error("Modelo incompleto " + id);
  return {
    id, sizes, numPlayers, teams, walls: pieces.filter(p => p.kind === "wall").map(p => p.position),
    board() {
      const turnOrder = Array.from({ length: numPlayers }, (_, slot) => slot);
      const board = new Board({ dimensions: d, sizes, numPlayers, promotions, teams, turnOrder });
      for (const { position, kind, player } of pieces) board.place(position, { kind, player });
      return board;
    },
  };
});

// Formações e times diferentes às vezes ocupam exatamente a mesma arena.
export function distinctArenas() {
  const seen = new Set<string>();
  return models.filter(({ sizes, walls }) => {
    const key = JSON.stringify([sizes, walls.map(pos => pos.join()).sort()]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
