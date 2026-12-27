import defaults from "./feeds.json";

export interface VideoSource {
  provider: "youtube" | "tiktok";
  id: string;
  url: string;
}

export interface Video {
  url: string;
  title: string;
  archived: boolean;
  viewCount: number;
  lastViewedAt: string | null;
  word?: string;
  feedCategory?: number[];
  srDue?: string;
  channel?: string;
  plots?: string[];
  [field: string]: unknown;
}

export const CATALOG_PATH = "resources/hackertube/catalog.json";

const ARCHIVE_AFTER = 5;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const TIKTOK_HOSTS = new Set(["tiktok.com", "www.tiktok.com"]);

export function parseVideoUrl(address: string): VideoSource | null {
  let url;
  try {
    url = new URL(address);
  } catch {
    return null;
  }

  if (!["http:", "https:"].includes(url.protocol)) return null;
  if (TIKTOK_HOSTS.has(url.hostname)) {
    if (url.username || url.password || url.port) return null;
    const match = url.pathname.match(/^\/@([\w.]+)\/video\/([1-9]\d{0,19})\/?$/);
    if (!match) return null;
    const [, handle, id] = match;
    return { provider: "tiktok", id, url: `https://www.tiktok.com/@${handle}/video/${id}` };
  }

  let id;
  if (url.hostname === "youtu.be") {
    id = url.pathname.slice(1);
  } else if (YOUTUBE_HOSTS.has(url.hostname)) {
    if (url.pathname === "/watch") id = url.searchParams.get("v");
    else id = url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)\/?$/)?.[1];
  }
  if (!/^[\w-]{11}$/.test(id)) return null;
  return { provider: "youtube", id, url: `https://www.youtube.com/shorts/${id}` };
}

export function parseCatalog(text: string): Video[] {
  return readCatalog(text).videos;
}

export function readCatalog(text: string) {
  const data = JSON.parse(text);
  const legacy = Array.isArray(data);
  const rows = legacy ? data : data?.catalog;
  const feeds: typeof defaults = legacy ? defaults : data?.feedList;
  if (!Array.isArray(feeds) || !feeds.length ||
      feeds.some(f => !Number.isSafeInteger(f?.id) || typeof f.name !== "string" || !f.name.trim()) ||
      new Set(feeds.map(f => f.id)).size !== feeds.length) {
    throw new Error("Проверьте имена и уникальные идентификаторы в feedList.");
  }
  if (!Array.isArray(rows)) throw new Error("Каталог должен быть массивом.");

  const videos = new Map<string, Video>();
  for (const row of rows) {
    const source = parseVideoUrl(row?.url);
    if (!source || typeof row.title !== "string") {
      throw new Error("Ролику в каталоге нужны ссылка YouTube или TikTok и название.");
    }

    if (row.feedCategory !== undefined && (!Array.isArray(row.feedCategory) ||
        !row.feedCategory.every(Number.isSafeInteger))) throw new Error("Проверьте feedCategory.");
    const { url } = source;
    const viewCount = row.viewCount ?? 0;
    const lastViewedAt = row.lastViewedAt ?? null;
    const archived = row.archived ?? (viewCount >= ARCHIVE_AFTER);
    if (!Number.isSafeInteger(viewCount) || viewCount < 0 ||
        (lastViewedAt !== null && (typeof lastViewedAt !== "string" || !Number.isFinite(Date.parse(lastViewedAt)))) ||
        typeof archived !== "boolean") {
      throw new Error(`Некорректная история просмотров для ${url}.`);
    }
    const key = `${source.provider}:${source.id}`;
    if (!videos.has(key)) videos.set(key, { ...row, url, viewCount, lastViewedAt, archived });
  }
  const all = [...videos.values()];
  return {
    feeds, videos: all,
    select(id: number) {
      const feed = feeds.find(f => f.id === id) ?? feeds.find(f => f.name === "main") ?? feeds[0];
      const selected = feed.name === "main" ? all : all.filter(video => {
        if (video.feedCategory) return video.feedCategory.includes(feed.id);
        return feed.name === (typeof video.word === "string" && video.word.trim() ? "vocab" : "entertainment");
      });
      return { id: feed.id, videos: selected };
    },
    serialize: () => JSON.stringify(legacy ? all : { ...data, catalog: all }, null, 2) + "\n",
  };
}

function findVideo(videos: Video[], url: string) {
  const video = videos.find((row) => row.url === url);
  if (!video) throw new Error("Ролик больше не найден в каталоге.");
  return video;
}

export function archiveVideo(videos: Video[], url: string) {
  const video = findVideo(videos, url);
  video.archived = true;
  return video;
}

export function recordView(videos: Video[], url: string, now = new Date()) {
  const video = findVideo(videos, url);
  if (video.archived) return video;

  video.viewCount += 1;
  video.lastViewedAt = now.toISOString();
  if (video.viewCount >= ARCHIVE_AFTER) video.archived = true;
  return video;
}
