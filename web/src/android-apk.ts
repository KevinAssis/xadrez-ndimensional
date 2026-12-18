import { android as bridge } from "./android";

const interval = 12 * 60 * 60_000;
const legacyVersion = [0, 5, 0];

export function watchApkUpdate(show: (version: string) => void): () => void {
  if (!bridge) return () => {};

  const controls = bridge;
  const endpoint = controls.server() + "/api/android/apk";
  let pending = false;
  let checkedAt = 0;
  let active = true;

  async function check() {
    if (controls.availableApk) {
      show(controls.availableApk());
      return;
    }
    if (pending || Date.now() - checkedAt < interval) return;
    pending = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(endpoint, {
        cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
      });
      if (!response.ok) return;
      const apk = await response.json() as { version: string } | null;
      const version = apk?.version && newerThanLegacy(apk.version) ? apk.version : "";
      checkedAt = Date.now();
      if (active) show(version);
    } catch {
      // Uma nova consulta será feita ao voltar para o jogo ou no próximo ciclo.
    } finally {
      window.clearTimeout(timeout);
      pending = false;
    }
  }

  void check();
  const timer = window.setInterval(check, interval);
  window.addEventListener("android-apk-update", check);
  document.addEventListener("visibilitychange", check);
  return () => {
    active = false;
    window.clearInterval(timer);
    window.removeEventListener("android-apk-update", check);
    document.removeEventListener("visibilitychange", check);
  };
}

function newerThanLegacy(version: string): boolean {
  if (!/^\d{1,6}(\.\d{1,6}){2}$/.test(version)) return false;
  const candidate = version.split(".").map(Number);
  for (let i = 0; i < candidate.length; i++) {
    if (candidate[i] !== legacyVersion[i]) return candidate[i] > legacyVersion[i];
  }
  return false;
}

export function installApk(): void {
  bridge?.installApk?.();
}

export const legacyApkLink = bridge && !bridge.installApk ? bridge.server() + "/api/android/apk/baixar" : "";
