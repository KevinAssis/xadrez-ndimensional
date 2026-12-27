import { settings } from "./common";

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
function renderAccount() {
  el("player").textContent = config.player ? "Conectado como " + config.player.name : "Entre no jogo para receber alertas das suas partidas.";
}
function valueIn(control: HTMLInputElement, fallback: number): number {
  const value = control.valueAsNumber;
  return Number.isFinite(value) ? Math.max(Number(control.min), Math.min(Number(control.max), Math.round(value))) : fallback;
}
function renderServer() {
  input("server").value = config.server || "http://node.waifly.com:27230";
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
input("newInvitation").checked = config.alerts.invitation;
input("newTurn").checked = config.alerts.turn;
input("remind").value = String(config.alerts.remind);
input("low").value = String(config.alerts.low);
input("daily").checked = config.alerts.daily;
input("dailyTime").value = config.alerts.dailyTime;
renderAccount();

function saveServer() {
  const server = Android.origin(input("server").value.trim());
  if (!server) {
    feedback("Informe a URL HTTP ou HTTPS do servidor.");
    return false;
  }
  if (config.server !== server) {
    if (config.player && !confirm("Ao mudar de servidor, entre novamente na sua conta. Continuar?")) return false;
  }
  if (!approveHttp(server)) return false;
  if (config.server !== server) config = { ...config, server, player: null };
  config.approvedHttp = server.startsWith("http:") ? server : null;
  if (!save()) return false;
  renderServer();
  renderAccount();
  return true;
}

el("saveServer").onclick = saveServer;
el("openGame").onclick = () => {
  if ((!config.server || input("server").value.trim() !== config.server) && !saveServer()) return;
  if (!Android.openGame()) feedback("Confirme e salve o endereço do servidor.");
};
el<HTMLButtonElement>("openGame").disabled = false;

el("saveAlerts").onclick = () => {
  config.alerts = { invitation: input("newInvitation").checked, turn: input("newTurn").checked, remind: valueIn(input("remind"), 60),
    low: valueIn(input("low"), 5), daily: input("daily").checked, dailyTime: input("dailyTime").value || "19:00" };
  save();
};
input("night").checked = Android.nightEnabled();
input("nightStart").value = Android.nightStart();
input("nightEnd").value = Android.nightEnd();
function renderNight() {
  el("nightHours").hidden = !input("night").checked;
  el("nightPermission").hidden = !Android.nightEnabled() || Android.canScheduleNight();
}
input("night").onchange = renderNight;
el("saveNight").onclick = () => {
  if (!Android.saveNight(input("night").checked, input("nightStart").value, input("nightEnd").value)) {
    return feedback("Informe dois horários válidos e diferentes.");
  }
  renderNight();
  feedback("Configuração salva.");
};
el("allowNight").onclick = () => Android.allowNightSchedule();

function renderStatus() {
  el("status").textContent = Android.state();
  const enabled = Android.monitorEnabled();
  el("start").hidden = enabled;
  el("stop").hidden = !enabled;
  renderNight();
}
el("start").onclick = () => Android.start();
el("stop").onclick = () => Android.stop();
el("notifications").onclick = () => Android.notifications();
el("battery").onclick = () => Android.battery();
renderStatus();
setInterval(renderStatus, 500);
