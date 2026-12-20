import type { ChampionshipScoring, GameRecord } from "./types";

interface Standing {
  id: string;
  name: string;
  played: number;
  timeouts: number;
  points: number;
}

type StandingMatch = Pick<GameRecord, "status" | "players" | "result" | "time" | "rules" | "scores" | "board">;

export function championshipStandings(
  matches: readonly StandingMatch[],
  scoring: ChampionshipScoring,
  playerName: (id: string) => string,
): Standing[] {
  const standings = new Map<string, Standing>();
  for (const match of matches) {
    const points = new Map<string, { hundredths: number; timedOut: boolean; absent: boolean }>();
    const result = match.status === "finished" ? match.result : null;
    for (const slot of match.players) {
      if (!slot.userId) continue;
      const guestName = slot.mergedAccount ? null : slot.guestName;
      const id = guestName
        ? JSON.stringify([slot.userId, slot.botLevel ? "bot" : "guest", guestName])
        : slot.userId;
      if (!standings.has(id)) {
        standings.set(id, { id, name: guestName ?? playerName(slot.userId), played: 0, timeouts: 0, points: 0 });
      }
      if (!result) continue;
      const entry = points.get(id) ?? { hundredths: 0, timedOut: false, absent: false };
      entry.timedOut ||= match.time.flagged[slot.id] || (slot.reserveTakenOver === true && !slot.reserveCalled);
      entry.absent ||= slot.reserveCalled === true;
      if (match.rules.victory === "score" && scoring === "gamePoints") {
        entry.hundredths += Math.round((match.scores[slot.id] ?? 0) * 100);
      } else if (result.type === "draw" || (result.type === "score" && result.winner === null)) {
        entry.hundredths += 50;
      } else if (result.winner !== null && match.board.allied(result.winner, slot.id)) {
        entry.hundredths += 100;
      }
      points.set(id, entry);
    }
    for (const [id, entry] of points) {
      const standing = standings.get(id)!;
      standing.played++;
      if (entry.timedOut) standing.timeouts++;
      else if (!entry.absent) standing.points += entry.hundredths;
    }
  }
  return [...standings.values()]
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, "pt-BR"))
    .map(standing => ({ ...standing, points: standing.points / 100 }));
}

export const MAX_PERMUTATION_MATCHES = 512;

export function matchPermutations(players: string[], seats: number): string[][] {
  let count = 1;
  for (let i = 0; i < seats; i++) {
    count *= players.length - i;
    if (count > MAX_PERMUTATION_MATCHES) {
      throw new Error(`A seleção gera mais de ${MAX_PERMUTATION_MATCHES} partidas. Reduza os jogadores ou use eliminação.`);
    }
  }
  const result: string[][] = [];
  function visit(prefix: string[], remaining: string[]): void {
    if (prefix.length === seats) {
      result.push(prefix);
      return;
    }
    for (const player of remaining) {
      visit([...prefix, player], remaining.filter(id => id !== player));
    }
  }
  visit([], players);
  return result;
}

export function eliminationRounds(players: string[], seats: number): number[] {
  if ((players.length - 1) % (seats - 1) !== 0) {
    throw new Error(`Com ${seats} vagas, use um total de jogadores no formato 1 + múltiplo de ${seats - 1} para a chave ter partidas completas.`);
  }
  let power = seats;
  while (power * seats <= players.length) power *= seats;
  const preliminary = (players.length - power) / (seats - 1);
  const rounds = preliminary ? [preliminary] : [];
  for (let remaining = power; remaining >= seats; remaining /= seats) rounds.push(remaining / seats);
  return rounds;
}

type ScheduledMatch = Pick<GameRecord, "status" | "scheduledAt" | "players" | "invitations" | "fixture">;

export function scheduledPlayers(match: ScheduledMatch): Set<string> {
  const players = new Set(match.invitations.map(invitation => invitation.userId));
  for (const { userId, reserveCalled } of match.players) if (userId && !reserveCalled) players.add(userId);
  for (const [slot, source] of (match.fixture?.sources ?? []).entries()) {
    if (typeof source === "string" && !match.players[slot]?.reserveCalled) players.add(source);
  }
  return players;
}

export function scheduledChampionshipSlots(matches: Iterable<ScheduledMatch>): Map<number, Set<string>> {
  const slots = new Map<number, Set<string>>();
  for (const match of matches) {
    if (match.status === "finished" || !match.scheduledAt) continue;
    const at = Date.parse(match.scheduledAt);
    const occupied = slots.get(at) ?? new Set();
    for (const player of scheduledPlayers(match)) occupied.add(player);
    slots.set(at, occupied);
  }
  return slots;
}

export function reserveMatchTime(
  slots: Map<number, Set<string>>, players: Iterable<string>, first: number, interval: number,
): number | null {
  const lineup = [...new Set(players)];
  let at = first;
  while (lineup.some(id => slots.get(at)?.has(id))) {
    if (interval <= 0) return null;
    at += interval;
  }
  const occupied = slots.get(at) ?? new Set();
  for (const id of lineup) occupied.add(id);
  slots.set(at, occupied);
  return at;
}
