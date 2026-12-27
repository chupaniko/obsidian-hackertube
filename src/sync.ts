import { parseVideoUrl, readCatalog } from "./catalog.js";

export function repository(value: string) {
  const name = value.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "").replace(/\.git$/, "");
  if (value.trim() && !/^[a-zA-Z0-9-]+\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(name))
    throw Error("Укажите GitHub-репозиторий в формате owner/repo.");
  return name;
}

class InvalidBatch extends Error {}

function identity(url: string) {
  const source = parseVideoUrl(url);
  if (!source) throw new InvalidBatch("Некорректная ссылка в подборке.");
  return source.provider + ":" + source.id;
}

export function appendBatch(text: string, batch: unknown) {
  if (!Array.isArray(batch) || !batch.length || batch.length > 500) throw new InvalidBatch("Некорректный размер подборки.");
  const doc = readCatalog(text);
  const data = JSON.parse(text);
  const rows = Array.isArray(data) ? data : data.catalog;
  const seen = new Set(doc.videos.map(v => identity(v.url)));
  let added = 0;
  for (const item of batch) {
    const key = identity(item?.url);
    if (seen.has(key)) continue;
    const {title, channel, word, wordAt, durationSeconds, feed} = item;
    if (typeof title !== "string" || !title.trim() || typeof channel !== "string" || !channel.trim() ||
        !["vocab", "entertainment"].includes(feed) ||
        (feed === "vocab" && !word) ||
        (word !== undefined && (typeof word !== "string" || !word.trim())) ||
        !Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 180 ||
        (wordAt !== undefined && (!Number.isFinite(wordAt) || wordAt < 0 || wordAt >= durationSeconds)))
      throw new InvalidBatch("Некорректные поля ролика " + key);
    const feedCategory = ["main", feed].map(name => {
      const match = doc.feeds.find(f => f.name === name);
      if (!match) throw Error("Нет ленты " + name);
      return match.id;
    });
    rows.push({ url: parseVideoUrl(item.url).url, title, channel, word, wordAt, durationSeconds,
      feedCategory, viewCount: 0, lastViewedAt: null, archived: false });
    seen.add(key);
    added++;
  }
  return { text: added ? JSON.stringify(data, null, 2) + "\n" : text, added };
}

export async function syncBatches(repo: string, get: (url: string, raw: boolean) => Promise<any>,
  seen: Set<string>, apply: (batch: unknown) => Promise<number>, checkpoint: () => void) {
  const base = "https://api.github.com/repos/" + repository(repo) + "/git/";
  const tree = await get(base + "trees/HEAD?recursive=1", false);
  if (tree.truncated || !Array.isArray(tree.tree)) throw Error("Неполный список подборок.");
  let count = 0;
  const invalid: string[] = [];
  for (const file of tree.tree) {
    if (file.type !== "blob" || !/^batches\/[\w.-]+\.json$/.test(file.path) || seen.has(file.sha)) continue;
    try {
      if (!/^[a-f0-9]{40}$/.test(file.sha) || file.size > 2000000) throw new InvalidBatch(file.path);
      const batch = await get(base + "blobs/" + file.sha, true);
      count += await apply(batch);
    } catch (error) {
      if (!(error instanceof SyntaxError) && !(error instanceof InvalidBatch)) throw error;
      invalid.push(file.path);
      continue;
    }
    seen.add(file.sha);
    checkpoint();
  }
  if (invalid.length) throw Error("Добавлено: " + count + ". Ошибка в " + invalid.join(", "));
  return count;
}
