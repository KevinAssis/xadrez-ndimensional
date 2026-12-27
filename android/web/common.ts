export interface Account { id: string; name: string; token?: string }

export interface Config {
  server: string;
  approvedHttp: string | null;
  player: Account | null;
  bots: { enabled: boolean; continuous: boolean; threads: number };
  alerts: { invitation: boolean; turn: boolean; remind: number; low: number; daily: boolean; dailyTime: string };
}
declare global {
  interface Window {
    reply(id: number, status: number, text: string): void;
    settingsChanged?: () => void;
    monitorTick?: () => void;
  }
  const Android: {
    settings(): string;
    save(text: string): string;
    origin(url: string): string;
    openGame(): boolean;
    state(): string;
    monitorEnabled(): boolean;
    nightEnabled(): boolean;
    nightStart(): string;
    nightEnd(): string;
    canScheduleNight(): boolean;
    saveNight(enabled: boolean, start: string, end: string): boolean;
    allowNightSchedule(): void;
    allowed(): boolean;
    notifications(): void;
    battery(): void;
    start(): void;
    stop(): void;
    reminders(): string;
    saveReminders(json: string): void;
    status(text: string): void;
    canNotify(invitation: boolean): boolean;
    alert(key: string, title: string, text: string, server: string, game: string | null): void;
    cancelAlert(key: string): void;
  };
  const Network: { request(id: number, server: string, path: string, token: string, body: string): void };
}

const defaults: Config = {
  server: "", approvedHttp: null, player: null,
  bots: { enabled: false, continuous: false, threads: 2 },
  alerts: { invitation: true, turn: true, remind: 60, low: 5, daily: true, dailyTime: "19:00" },
};
export function settings(): Config {
  const stored = JSON.parse(Android.settings()) as Partial<Config> & { vaultError?: true };
  if (stored.vaultError) throw new Error("O armazenamento protegido está indisponível.");
  return {
    server: stored.server ?? defaults.server,
    approvedHttp: stored.approvedHttp ?? null,
    player: stored.player ?? null,
    bots: { ...defaults.bots, ...stored.bots },
    alerts: { ...defaults.alerts, ...stored.alerts },
  };
}

export class HttpError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

const pending = new Map<number, { ok: (value: any) => void; error: (error: Error) => void }>();
let nextRequest = 0;
window.reply = (id, status, text) => {
  const handlers = pending.get(id);
  pending.delete(id);
  if (!handlers) return;
  let result;
  try { result = JSON.parse(text); } catch { /* O servidor pode responder HTML. */ }
  if (status >= 200 && status < 300 && result != null) handlers.ok(result);
  else handlers.error(new HttpError(status, result?.error ?? `Resposta inválida do servidor (HTTP ${status}).`));
};
export function api<T>(server: string, path: string, token = "", body?: object): Promise<T> {
  const id = ++nextRequest;
  return new Promise((ok, error) => {
    pending.set(id, { ok, error });
    Network.request(id, server, "/api" + path, token, body === undefined ? "" : JSON.stringify(body));
  });
}
