import type { Championship, FixtureSource, GameRecord, Invitation, UserRecord } from "./types";

type Account = Pick<UserRecord, "id" | "name">;

function replaceSources(sources: readonly FixtureSource[], source: string, target: string): FixtureSource[] {
  return sources.map(entry => entry === source ? target : entry);
}

export function transferChampionship(championship: Championship, source: string, target: string): Championship {
  const owns = championship.creatorId === source;
  const batches = championship.fixtureBatches;
  const hasQueuedSlot = batches?.some(batch => batch.pending.some(item => item.sources.includes(source)));
  if (!owns && !hasQueuedSlot) return championship;
  return {
    ...championship,
    creatorId: owns ? target : championship.creatorId,
    fixtureBatches: hasQueuedSlot ? batches!.map(batch => ({
      ...batch,
      pending: batch.pending.map(item => ({ ...item, sources: replaceSources(item.sources, source, target) })),
    })) : batches,
  };
}

function mergeInvitations(
  invitations: Invitation[], source: Account, target: Account, hasOwnSlot: boolean,
): Invitation[] {
  let primaryReserved = hasOwnSlot;
  const targetHasInvitation = invitations.some(inv => inv.userId === target.id && !inv.guestName);
  return invitations.map(inv => {
    if (inv.userId !== source.id && inv.userId !== target.id) return inv;
    const received = inv.userId === source.id;
    const guestName = inv.guestName ??
      (primaryReserved || (received && targetHasInvitation) ? (received ? source.name : target.name) : undefined);
    if (!guestName) primaryReserved = true;
    return { ...inv, userId: target.id, guestName };
  });
}

export function transferGame(
  game: GameRecord, source: Account, target: Account, deleteSource: boolean, administrative: boolean, at: string,
): GameRecord {
  const sourcePlays = game.players.some(p => p.userId === source.id);
  const targetPlays = game.players.some(p => p.userId === target.id);
  const targetHasOwnSlot = game.players.some(p => p.userId === target.id && p.guestName === null);
  const sourceInvited = game.invitations.some(inv => inv.userId === source.id);
  const fixtureChanged = game.fixture?.sources.includes(source.id);
  const chatChanged = deleteSource && game.chat.some(message => message.userId === source.id);
  const bansChanged = deleteSource && game.chatBans.includes(source.id);
  if (!sourcePlays && !fixtureChanged && game.creatorId !== source.id &&
      !(deleteSource && sourceInvited) && !chatChanged && !bansChanged) return game;

  const players = game.players.map(p => p.userId === source.id ? {
    ...p,
    userId: target.id,
    guestName: p.guestName ?? (targetHasOwnSlot ? source.name : null),
    mergedAccount: p.mergedAccount || (administrative && targetHasOwnSlot && p.guestName === null),
  } : p);
  const invitations = administrative
    ? mergeInvitations(game.invitations, source, target,
      players.some(p => p.userId === target.id && p.guestName === null))
    : game.invitations.filter(inv =>
      !(deleteSource && inv.userId === source.id) && !(sourcePlays && inv.userId === target.id));

  let drawProposal = game.drawProposal;
  if (sourcePlays && targetPlays) drawProposal = null;
  else if (drawProposal?.byUserId === source.id) drawProposal = { ...drawProposal, byUserId: target.id };

  return {
    ...game,
    creatorId: game.creatorId === source.id ? target.id : game.creatorId,
    players,
    fixture: game.fixture && fixtureChanged
      ? { ...game.fixture, sources: replaceSources(game.fixture.sources, source.id, target.id) }
      : game.fixture,
    invitations,
    drawProposal,
    chat: chatChanged ? game.chat.map(message =>
      message.userId === source.id ? { ...message, userId: target.id } : message) : game.chat,
    chatBans: bansChanged ? [...new Set(game.chatBans.map(id => id === source.id ? target.id : id))] : game.chatBans,
    lastUpdatedAt: at,
  };
}
