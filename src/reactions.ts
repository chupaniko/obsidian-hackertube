import type { Video } from "./catalog.js";
type Counts = Record<string, number>;
export interface Reactions {
  likes: Counts;
  likedPlots: Counts;
  dislikedPlots: Counts;
  dislikes: Record<string, string[]>;
  customPlots: Record<string, string[]>;
  likeContributions: Record<string, Counts>;
  blockedChannels: string[];
  subscribedChannels: Record<string, string>;
}
import { parseVideoUrl } from "./catalog.js";
import stopwords from "./plot-stopwords.json" with { type: "json" };

export const REACTIONS_PATH = "resources/hackertube/reactions.json";
export const LIKE_LIMIT = 10;
const exclude = new Set(stopwords);

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

function uniquePlots(values: string[]) {
  return [...new Set(values.filter(v => typeof v === "string").map(normalize).filter(Boolean))];
}

export function plotsFor(video: Video) {
  const explicit = Array.isArray(video.plots) ? uniquePlots(video.plots) : [];
  if (explicit.length) return explicit;
  const tokens = normalize((video.title || "").split("|")[0]).match(/[a-z0-9]+/g) || [];
  return [...new Set(tokens.filter(t => t.length >= 3 && !/^\d+$/.test(t) && !exclude.has(t)))].slice(0, 6);
}

function videoKey(video) {
  const { provider, id } = parseVideoUrl(video.url);
  return provider + ":" + id;
}

export function channelKey(video) {
  const source = parseVideoUrl(video.url);
  if (!source) return "";
  const author = source.provider === "tiktok" ? new URL(source.url).pathname.split("/")[1] : video.channel;
  const handle = typeof author === "string" && normalize(author).replace(/^@/, "");
  return handle ? source.provider + ":" + handle : "";
}

function isMap(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function mapOf(value, valid) {
  if (!isMap(value) || !Object.values(value).every(valid)) throw new Error("Проверьте значения в reactions.json.");
  return Object.assign(Object.create(null), value);
}

export function parseReactions(text = "{}"): Reactions {
  const obj = JSON.parse(text);
  if (!isMap(obj)) throw new Error("reactions.json должен содержать объект.");
  const has = (key) => Object.hasOwn(obj, key);
  const count = v => Number.isSafeInteger(v) && v >= 0;
  const strings = v => Array.isArray(v) && v.every(s => typeof s === "string");
  const result = { ...obj };
  for (const key of ["likes", "likedPlots", "dislikedPlots", "dislikes", "customPlots"]) {
    result[key] = mapOf(has(key) ? obj[key] : {}, ["dislikes", "customPlots"].includes(key) ? strings : count);
  }
  result.likeContributions = mapOf(has("likeContributions") ? obj.likeContributions : {}, isMap);
  for (const [video, plots] of Object.entries(result.likeContributions)) {
    result.likeContributions[video] = mapOf(plots, count);
  }
  if (has("blockedChannels") && !strings(obj.blockedChannels)) throw new Error("Проверьте blockedChannels в reactions.json.");
  result.blockedChannels = [...new Set((obj.blockedChannels ?? []).map(normalize).filter(Boolean))];
  result.subscribedChannels = Object.create(null);
  for (const [channel, url] of Object.entries(mapOf(has("subscribedChannels") ? obj.subscribedChannels : {},
    value => typeof value === "string" && !!parseVideoUrl(value)))) {
    result.subscribedChannels[normalize(channel)] = parseVideoUrl(String(url)).url;
  }
  return result;
}

export function reactionInfo(state: Reactions, video: Video) {
  const key = videoKey(video);
  const channel = channelKey(video);
  return { likes: Math.min(state.likes[key] ?? 0, LIKE_LIMIT), plots: state.customPlots[key] ?? plotsFor(video),
    dislikePlots: state.dislikes[key] ?? null, canBlock: !!channel,
    subscribed: Object.hasOwn(state.subscribedChannels, channel) && !state.blockedChannels.includes(channel) };
}

function increment(table, key, change) {
  const next = Math.max(0, (table[key] ?? 0) + change);
  if (!Number.isSafeInteger(next)) throw new Error("Счётчик достиг предела.");
  if (next) table[key] = next;
  else delete table[key];
}

export function applyReaction(state: Reactions, video: Video, kind: string, suppliedPlots?: string[]) {
  if (kind === "block" || kind === "subscribe" || kind === "unsubscribe") {
    const channel = channelKey(video);
    if (!channel) throw new Error("У ролика не указан канал.");
    const blocked = state.blockedChannels.includes(channel);
    if (kind === "block" && !blocked) state.blockedChannels.push(channel);
    if (kind === "subscribe" && !blocked) {
      state.subscribedChannels[channel] ??= parseVideoUrl(video.url).url;
    } else {
      delete state.subscribedChannels[channel];
    }
    return;
  }
  const key = videoKey(video);
  const currentPlots = state.customPlots[key] ?? plotsFor(video);
  let contributions: Counts;
  if (kind === "like") {
    const likes = state.likes[key] ?? 0;
    contributions = state.likeContributions[key];
    if (!contributions) {
      contributions = Object.create(null);
      // Older files stored the count and the effective themes, without individual contributions.
      if (likes) {
        for (const plot of uniquePlots(currentPlots)) contributions[plot] = likes;
      }
    }
    if (likes >= LIKE_LIMIT) {
      for (const [plot, count] of Object.entries(contributions)) increment(state.likedPlots, plot, -count);
      delete state.likes[key];
      delete state.likeContributions[key];
      return;
    }
  }

  const plots = uniquePlots(suppliedPlots ?? currentPlots);
  if (!plots.length) throw new Error("Укажите хотя бы одну тему.");
  if (kind === "like") {
    if (suppliedPlots) state.customPlots[key] = plots;
    increment(state.likes, key, 1);
    for (const plot of plots) {
      increment(state.likedPlots, plot, 1);
      increment(contributions, plot, 1);
    }
    state.likeContributions[key] = contributions;
  } else if (kind === "dislike") {
    for (const plot of state.dislikes[key] || []) increment(state.dislikedPlots, plot, -1);
    for (const plot of plots) increment(state.dislikedPlots, plot, 1);
    state.dislikes[key] = plots;
  } else throw new Error("Неизвестная реакция.");
}

export function rankingPreferences(state: Reactions) {
  const blocked = new Set(state.blockedChannels);
  const hasWeights = Object.keys(state.likedPlots).length || Object.keys(state.dislikedPlots).length;
  return {
    isBlocked: video => blocked.size > 0 && blocked.has(channelKey(video)),
    score(video) {
      if (!hasWeights) return 0;
      const plots = state.customPlots[videoKey(video)] ?? plotsFor(video);
      return plots.reduce((sum, p) => sum + (state.likedPlots[p] || 0) - (state.dislikedPlots[p] || 0), 0);
    },
  };
}
