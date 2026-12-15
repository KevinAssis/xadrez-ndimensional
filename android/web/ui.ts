import { api, settings, type Account } from "./common";

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const input = (id: string) => el<HTMLInputElement>(id);
let config = settings();
let feedbackTimer: ReturnType<typeof setTimeout>;
function feedback(text: string) {
  const area = el("feedback");
  area.textContent = text;
  area.hidden = false;
  clearTimeout(feedbackTimer);
  feedbackTimer = setTimeout(() => (area.hidden = true), 4500);
}

function save(): boolean {
  const error = Android.save(JSON.stringify(config));
  if (error) {
    feedback(error);
    config = settings();
    return false;
  }
  feedback("Configuração salva.");
  return true;
}
function renderAccounts() {
  el("player").textContent = config.player ? "Conectado como " + config.player.name : "Entre para receber alertas das suas partidas.";
  el("playerForm").hidden = !!config.player;
  el("logout").hidden = !config.player;
}
function valueIn(control: HTMLInputElement, fallback: number): number {
  const value = control.valueAsNumber;
  return Number.isFinite(value) ? Math.max(Number(control.min), Math.min(Number(control.max), Math.round(value))) : fallback;
}
function renderServer() {
  input("server").value = config.server;
  el<HTMLAnchorElement>("openSite").href = config.server;
}
function approveHttp(server: string): boolean {
  if (!server.startsWith("http:") || server === config.approvedHttp) return true;
  const host = new URL(server).hostname;
  if (["127.0.0.1", "localhost", "10.0.2.2"].includes(host)) return true;
  return confirm("Este servidor usa HTTP. O login e a sessão trafegam sem criptografia. Conectar a " + server + "?");
}
renderServer();
input("bots").checked = config.bots.enabled;
input("continuous").checked = config.bots.continuous;
input("threads").value = String(config.bots.threads);
function renderBots() {
  el("botOptions").hidden = !input("bots").checked;
  input("threads").disabled = !input("continuous").checked;
}
input("bots").onchange = input("continuous").onchange = renderBots;
renderBots();
el("saveBots").onclick = () => {
  config.bots = { enabled: input("bots").checked, continuous: input("continuous").checked,
    threads: valueIn(input("threads"), 2) };
  input("threads").value = String(config.bots.threads);
  save();
};
input("newTurn").checked = config.alerts.turn;
input("remind").value = String(config.alerts.remind);
input("low").value = String(config.alerts.low);
input("daily").checked = config.alerts.daily;
input("dailyTime").value = config.alerts.dailyTime;
renderAccounts();

el("saveServer").onclick = () => {
  const server = Android.origin(input("server").value.trim());
  if (!server) return feedback("Informe a URL HTTP ou HTTPS do servidor.");
  if (config.server !== server) {
    if (config.player && !confirm("Ao mudar de servidor, entre novamente na sua conta. Continuar?")) return;
  }
  if (!approveHttp(server)) return;
  if (config.server !== server) config = { ...config, server, player: null };
  config.approvedHttp = server.startsWith("http:") ? server : null;
  save();
  renderServer();
  renderAccounts();
};
el("openSite").onclick = (event) => {
  event.preventDefault();
  if (!Android.openSite(config.server)) feedback("Endereço do servidor inválido.");
};

function login(form: HTMLFormElement) {
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!config.server) return feedback("Salve a URL do servidor primeiro.");
    const fields = new FormData(form);
    const name = String(fields.get("username") ?? "").trim();
    const server = config.server;
    if (server.startsWith("http:") && config.approvedHttp !== server) {
      if (!approveHttp(server)) return;
      config.approvedHttp = server;
      if (!save()) return;
    }
    const submit = form.querySelector("button")!;
    submit.disabled = true;
    try {
      const account = await api<Account & { token: string }>(server, "/auth/login", "", {
        name, password: fields.get("password"),
      });
      if (server !== config.server) return;
      config.player = { id: account.id, name: account.name, token: account.token };
      form.reset();
      save();
      renderAccounts();
    } catch (error) {
      feedback(error instanceof Error ? error.message : "Erro de login.");
    } finally {
      (form.elements.namedItem("password") as HTMLInputElement).value = "";
      submit.disabled = false;
    }
  };
}
login(el<HTMLFormElement>("playerForm"));
el("logout").onclick = () => { config.player = null; save(); renderAccounts(); };
el("saveAlerts").onclick = () => {
  config.alerts = { turn: input("newTurn").checked, remind: valueIn(input("remind"), 60),
    low: valueIn(input("low"), 5), daily: input("daily").checked, dailyTime: input("dailyTime").value || "19:00" };
  save();
};
function renderStatus() {
  el("status").textContent = Android.state();
  el("start").hidden = Android.running();
  el("stop").hidden = !Android.running();
}
el("start").onclick = () => {
  if (!config.player) return feedback("Entre na sua conta para acompanhar as partidas.");
  if (save()) Android.start();
};
el("stop").onclick = () => Android.stop();
el("notifications").onclick = () => Android.notifications();
el("battery").onclick = () => Android.battery();
renderStatus();
setInterval(renderStatus, 500);
