interface AndroidControls {
  server(): string;
  availableApk?(): string;
  installApk?(): void;
  openOptions(): void;
  token(): string;
  savePlayer(id: string, name: string, token: string): boolean;
}

declare global {
  interface Window {
    XadrezAndroid?: AndroidControls;
  }
}

export const android = window.XadrezAndroid;
export const apiOrigin = android?.server() ?? "";
export const androidBackEvent = "xadrez-android-back";

export function apiFetch(path: string, options?: RequestInit): Promise<Response> {
  return android
    ? fetch(apiOrigin + path, { ...options, credentials: "omit", redirect: "error" })
    : fetch(path, options);
}
