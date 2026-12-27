import { parseVideoUrl, readCatalog } from "./catalog.js";

export function repository(value: string) {
  const name = value.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "").replace(/\.git$/, "");
  if (value.trim() && !/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(name))
    throw Error("Укажите GitHub-репозиторий в формате owner/repo.");
  return name;
}

function identity(url: string) {
  const source = parseVideoUrl(url);
  if (!source) throw Error("Некорректная ссылка в каталоге.");
  return source.provider + ":" + source.id;
}

export function mergeCatalog(text: string, remote: ReturnType<typeof readCatalog>) {
  const local = readCatalog(text);
  const data = JSON.parse(text);
  const rows = Array.isArray(data) ? data : data.catalog;
  const seen = new Set(local.videos.map(v => identity(v.url)));
  const names = new Map(remote.feeds.map(f => [f.id, f.name]));
  const ids = new Map(local.feeds.map(f => [f.name, f.id]));
  let added = 0;
  for (const video of remote.videos) {
    const key = identity(video.url);
    if (seen.has(key)) continue;
    const {url, title, channel, word, wordAt, durationSeconds, plots} = video;
    if ([channel, word].some(v => v !== undefined && typeof v !== "string") ||
        (plots !== undefined && (!Array.isArray(plots) || plots.some(t => typeof t !== "string"))) ||
        (durationSeconds !== undefined && (typeof durationSeconds !== "number" ||
          !Number.isFinite(durationSeconds) || durationSeconds <= 0)) ||
        (wordAt !== undefined && (typeof wordAt !== "number" || !Number.isFinite(wordAt) ||
          wordAt < 0 || (typeof durationSeconds === "number" && wordAt >= durationSeconds)))) {
      throw Error("Некорректные данные ролика " + key);
    }
    const feedCategory = video.feedCategory?.map(id => {
      const name = names.get(id);
      const localId = ids.get(name);
      if (localId === undefined) throw Error("Не найдена лента " + (name ?? id));
      return localId;
    });
    rows.push({ url, title, channel, word, wordAt, durationSeconds, plots, feedCategory,
      viewCount: 0, lastViewedAt: null, archived: false });
    seen.add(key);
    added++;
  }
  return { text: added ? JSON.stringify(data, null, 2) + "\n" : text, added };
}
