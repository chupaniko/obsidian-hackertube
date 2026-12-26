import type { Video } from "./catalog.js";
type Preferences = ReturnType<typeof import("./reactions.js").rankingPreferences>;
const SLOT_ORDER = ["due", "due", "fresh", "due", "rotation"];
const LOOKAHEAD = 8;
const WEIGHTED_CANDIDATES = 4;
const RECENT_SLOTS = SLOT_ORDER.length;

function randomAt(seed, step) {
  // Mulberry32 gives each step a stable draw, even when the preview is read again.
  let value = (seed + Math.imul(step + 1, 0x6d2b79f5)) | 0;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return ((value ^ (value >>> 14)) >>> 0) / 0x100000000;
}

function wordKey(video: Video) {
  return (typeof video.word === "string"
    ? video.word.normalize("NFKC").toLowerCase().replace(/[‘’]/g, "'").trim().replace(/\s+/g, " ")
    : "") || video.url;
}

function dueDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  return value;
}

function localDay(now) {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function indexRound(videos, today, preferences, seed) {
  const schedule = new Map();
  const viewedWords = new Set();
  for (const video of videos.values()) {
    if (preferences?.isBlocked(video)) continue;
    const word = wordKey(video);
    const due = dueDate(video.srDue);
    if (!video.archived && due && (!schedule.has(word) || due < schedule.get(word))) schedule.set(word, due);
    if (video.viewCount) viewedWords.add(word);
  }

  const candidates = [];
  for (const video of videos.values()) {
    if (video.archived || preferences?.isBlocked(video)) continue;
    const word = wordKey(video);
    candidates.push({
      video, word, due: schedule.get(word), score: preferences?.score(video) ?? 0,
      lastViewed: Date.parse(video.lastViewedAt) || 0,
      wordViewed: viewedWords.has(word),
    });
  }

  const tie = (a, b) => a.video.viewCount - b.video.viewCount || a.video.url.localeCompare(b.video.url);
  const byLastView = (a, b) => b.score - a.score || a.lastViewed - b.lastViewed || tie(a, b);
  const due = candidates.filter((row) => row.due && row.due <= today)
    .sort((a, b) => a.due.localeCompare(b.due) || byLastView(a, b));
  const fresh = candidates.filter((row) => !row.video.viewCount)
    .sort((a, b) => Number(a.wordViewed) - Number(b.wordViewed) || byLastView(a, b));
  // Ordinary rotation prioritizes previously viewed clips.
  const rotation = candidates.sort((a, b) =>
    Number(!a.lastViewed) - Number(!b.lastViewed) || byLastView(a, b));
  const middle = rotation.length >= 5
    ? rotation.slice(Math.floor(rotation.length * 0.3), Math.ceil(rotation.length * 0.7))
    : [];
  for (let i = middle.length - 1; i > 0; i--) {
    const j = Math.floor(randomAt(seed ^ 0x9e3779b9, i) * (i + 1));
    [middle[i], middle[j]] = [middle[j], middle[i]];
  }
  return {
    due: { rows: due, cursor: 0, priority: (row) => row.due },
    fresh: { rows: fresh, cursor: 0, priority: (row) => row.wordViewed },
    rotation: { rows: rotation, cursor: 0, priority: (row) => Boolean(row.lastViewed) },
    middle: { rows: middle, cursor: 0 },
  };
}

export function createRotation(initialVideos: Video[], getNow = () => new Date(), preferences: Preferences | undefined, {
  seed = Math.floor(Math.random() * 0x100000000), recentlyShown = [],
} = {}) {
  const played = new Set();
  const recent = new Set(recentlyShown);
  let videos = new Map(initialVideos.map((video) => [video.url, video]));
  let buckets;
  let day;
  let last;
  let slot = 0;
  let step = 0;

  function choose(bucket, avoid, draw, requireDifferentWord = false) {
    const { rows, priority } = bucket;
    while (bucket.cursor < rows.length) {
      const { video } = rows[bucket.cursor];
      if (!video.archived && !played.has(video.url)) break;
      bucket.cursor++;
    }

    const available = [];
    for (let i = bucket.cursor; i < rows.length && available.length < LOOKAHEAD; i++) {
      const row = rows[i];
      if (!row.video.archived && !played.has(row.video.url) && row.video.url !== avoid) {
        available.push(row);
      }
    }

    const differentWords = available.filter((row) => row.word !== last?.word);
    const candidates = differentWords.length || requireDifferentWord ? differentWords : available;
    if (!candidates.length) return undefined;
    const topPriority = priority?.(candidates[0]);
    const pool = candidates.filter((row) => priority?.(row) === topPriority).slice(0, WEIGHTED_CANDIDATES);
    if (pool.length === 1) return pool[0].video;
    const weights = pool.map((row, i) => (WEIGHTED_CANDIDATES - i) *
      (step < RECENT_SLOTS && recent.has(row.video.url) ? 0.25 : 1));
    let ticket = draw * weights.reduce((sum, weight) => sum + weight, 0);
    for (const [i, row] of pool.entries()) {
      ticket -= weights[i];
      if (ticket < 0) return row.video;
    }
    return pool.at(-1).video;
  }

  function nextCandidate(avoid, draw) {
    const preferred = SLOT_ORDER[slot];
    if (preferred === "rotation") {
      const middle = choose(buckets.middle, avoid, draw, true);
      if (middle) return middle;
    }
    const order = new Set([preferred, "due", "fresh", "rotation"]);
    for (const name of order) {
      const video = choose(buckets[name], avoid, draw);
      if (video) return video;
    }
    return undefined;
  }

  return {
    peek() {
      const today = localDay(getNow());
      if (!buckets || today !== day) {
        day = today;
        buckets = indexRound(videos, day, preferences, seed);
      }
      const draw = randomAt(seed, step);
      let video = nextCandidate(last?.url, draw) ?? nextCandidate(undefined, draw);
      if (!video && played.size) {
        played.clear();
        slot = 0;
        buckets = indexRound(videos, day, preferences, seed);
        video = nextCandidate(last?.url, draw) ?? nextCandidate(undefined, draw);
      }
      return video;
    },

    consume(video) {
      played.add(video.url);
      last = { url: video.url, word: wordKey(video) };
      slot = (slot + 1) % SLOT_ORDER.length;
      step++;
    },

    setPreferences(updated: Preferences) {
      preferences = updated;
      buckets = undefined;
    },

    isBlocked(video) {
      return preferences?.isBlocked(videos.get(video.url) ?? video) ?? false;
    },

    isAvailable(video: Video) {
      const current = videos.get(video.url);
      return !!current && !current.archived && !preferences?.isBlocked(current);
    },

    replace(latest: Video[]) {
      videos = new Map(latest.map((video) => {
        const existing = videos.get(video.url);
        if (!existing) return [video.url, video];
        for (const field of Object.keys(existing)) {
          if (!Object.hasOwn(video, field)) delete existing[field];
        }
        return [video.url, Object.assign(existing, video)];
      }));
      buckets = undefined;
    },
  };
}
