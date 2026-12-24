import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fitRatings, type MatchScore } from "./elo-fit";
import type { BotLevel } from "../core/src/bots";

interface Match extends MatchScore {
  reason: string;
  search?: Record<string, { turns: number; nodes: number }>;
  anticipation?: { turns: number; hits: number };
}

interface Report {
  anchorElo: number;
  profiles: Record<string, { level: BotLevel; maxMs: number; anticipate?: boolean }>;
  matches: Match[];
}

const dir = new URL("../docs/dados/elo-tempo-longo/", import.meta.url);
const sources = {
  nativos: { device: "PC", reports: ["nativos", "nativos-meio"] },
  stockfish: { device: "PC", reports: ["stockfish-app"] },
  entrada: { device: "Android de entrada", reports: ["entrada"] },
  intermediario: { device: "Android intermediário", reports: ["intermediario"] },
} as const;

function summarize(source: keyof typeof sources) {
  const { reports, device } = sources[source];
  const datasets = reports.flatMap(name => {
    const path = new URL(name + ".json", dir);
    return existsSync(path) ? [JSON.parse(readFileSync(path, "utf8")) as Report] : [];
  });
  if (!datasets.length) return [];
  const { anchorElo } = datasets[0];
  if (datasets.some(dataset => dataset.anchorElo !== anchorElo)) throw new Error("Âncoras diferentes em " + source);
  const profiles = Object.assign({}, ...datasets.map(dataset => dataset.profiles)) as Report["profiles"];
  const matches = datasets.flatMap(dataset => dataset.matches);
  return Object.entries(profiles).flatMap(([id, profile]) => {
    const against = profile.anticipate
      ? Object.keys(profiles).find(name => profiles[name].level === profile.level && profiles[name].maxMs === profile.maxMs &&
        !profiles[name].anticipate)
      : "sf-elo";
    if (!against) return [];
    const all = matches.filter(match => (match.white === id && match.black === against) || (match.black === id && match.white === against));
    if (!all.length) return [];
    const completed = all.filter(match => match.reason !== "limite");
    const points = completed.map(match => match.white === id ? match.score : 1 - match.score);
    const bothColors = completed.some(match => match.white === id) && completed.some(match => match.black === id);
    const rating = bothColors ? fitRatings(completed, against, profile.anticipate ? 0 : anchorElo)[id] : null;
    const search = all.flatMap(match => match.search?.[id] ? [match.search[id]] : []);
    const turns = search.reduce((total, entry) => total + entry.turns, 0);
    const averageNodes = turns && profile.level !== "stockfish"
      ? Math.round(search.reduce((total, entry) => total + entry.nodes, 0) / turns) : null;
    const anticipation = all.reduce((total, match) => ({
      turns: total.turns + (match.anticipation?.turns ?? 0),
      hits: total.hits + (match.anticipation?.hits ?? 0),
    }), { turns: 0, hits: 0 });
    return [{
      id: source + "/" + id,
      device,
      level: profile.level,
      seconds: profile.maxMs / 1000,
      anchor: profile.anticipate ? null : anchorElo,
      rating,
      wins: points.filter(score => score === 1).length,
      draws: points.filter(score => score === 0.5).length,
      losses: points.filter(score => score === 0).length,
      total: all.length,
      averageNodes,
      ...(profile.anticipate ? { anticipation } : {}),
    }];
  });
}

interface StockfishSearch {
  seconds: number;
  depth: number;
  nodes: number;
}

const searchFile = new URL("stockfish-busca.json", dir);
const searches = existsSync(searchFile)
  ? (JSON.parse(readFileSync(searchFile, "utf8")) as { results: StockfishSearch[] }).results : [];
const stockfishSearch = [...new Set(searches.map(search => search.seconds))].map(seconds => {
  const matching = searches.filter(result => result.seconds === seconds);
  return {
    seconds,
    positions: matching.length,
    depth: matching.reduce((total, result) => total + result.depth, 0) / matching.length,
    nodes: Math.round(matching.reduce((total, result) => total + result.nodes, 0) / matching.length),
  };
});

const rows = (Object.keys(sources) as (keyof typeof sources)[]).flatMap(summarize);
rows.sort((a, b) => a.device.localeCompare(b.device) || a.seconds - b.seconds);
writeFileSync(new URL("resumo.json", dir), JSON.stringify({ rows, stockfishSearch }, null, 2) + "\n");
