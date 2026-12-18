import { Router } from "express";

const repository = "KevinAssis/xadrez-ndimensional";
const assetName = /^xadrez-android-v(\d{1,6}\.\d{1,6}\.\d{1,6})\.apk$/;
const cacheMs = 60 * 60_000;
type Apk = { version: string; url: string };
type Release = {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; state: string }[];
};

function compare(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

async function findLatest(): Promise<Apk | null> {
  let latest: Apk | null = null;
  for (let page = 1; ; page++) {
    const response = await fetch(`https://api.github.com/repos/${repository}/releases?per_page=100&page=${page}`, {
      headers: { Accept: "application/vnd.github+json", "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`GitHub respondeu ${response.status}`);
    const releases = await response.json() as Release[];
    for (const release of releases) {
      if (release.draft || release.prerelease) continue;
      for (const asset of release.assets) {
        const version = assetName.exec(asset.name)?.[1];
        if (!version || asset.state !== "uploaded" || (latest && compare(version, latest.version) <= 0)) continue;
        latest = {
          version,
          url: `https://github.com/${repository}/releases/download/${encodeURIComponent(release.tag_name)}/${asset.name}`,
        };
      }
    }
    if (!response.headers.get("Link")?.includes('rel="next"')) return latest;
  }
}

export function androidApkRouter() {
  const router = Router();
  let saved: { until: number; apk: Apk | null } | undefined;
  let pending: Promise<Apk | null> | undefined;

  async function latest(force: boolean) {
    if (!force && saved && Date.now() < saved.until) return saved.apk;
    pending ??= findLatest().then(apk => {
      saved = { until: Date.now() + cacheMs, apk };
      return apk;
    }).finally(() => { pending = undefined; });
    return pending;
  }

  router.get(["/android/apk", "/android/apk/baixar"], async (req, res) => {
    res.set("Cache-Control", "no-store");
    const download = req.path.endsWith("/baixar");
    try {
      const apk = await latest(download || req.query.atualizar === "1");
      if (download) {
        if (apk) res.redirect(302, apk.url);
        else res.sendStatus(404);
      } else {
        res.json(apk);
      }
    } catch {
      res.status(503).json({ error: "A consulta de versões do Android está indisponível." });
    }
  });

  return router;
}
