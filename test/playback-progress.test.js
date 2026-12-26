import assert from "node:assert/strict";
import test from "node:test";
import { watchObsidianYouTube } from "../src/obsidian-youtube-progress.js";
import { createPlaybackProgress } from "../src/playback-progress.js";
import { mountTikTokPlayer } from "../src/player.js";

test("counts unique playback once, excluding scrubbing, replay and stalled clocks", () => {
  let watched = 0;
  let now = 0;
  const progress = createPlaybackProgress(() => watched++);
  const sample = (position, elapsed = 1) => progress.sample(position, 10, now += elapsed * 1000);
  [0, 1, 2, 3, 0, 1, 2, 3, 8, 9, 10].forEach((time) => sample(time));
  sample(0, 8);
  sample(4, 8);
  assert.equal(watched, 0);

  progress.reset();
  [3, 4, 5].forEach((time) => sample(time));
  assert.equal(watched, 0);
  sample(6);
  assert.equal(watched, 1);
  [7, 8, 9, 10].forEach((time) => sample(time));
  assert.equal(watched, 1);
});

function mockWindow() {
  let now = 0;
  const handlers = new Map();
  return {
    addEventListener: (type, handler) => handlers.set(type, handler),
    removeEventListener: (type) => handlers.delete(type),
    setInterval: () => 1,
    setTimeout: () => 2,
    clearInterval() {},
    clearTimeout() {},
    performance: { now: () => now },
    emit: (message, elapsed = 1000) => {
      now += elapsed;
      handlers.get("message")?.(message);
    },
  };
}

test("the Obsidian wrapper listens to the intended nested YouTube player", () => {
  const window = mockWindow();
  const origin = "https://www.youtube-nocookie.com";
  const sent = [];
  const source = { postMessage: (data, origin) => sent.push([JSON.parse(data), origin]) };
  const frame = { contentWindow: { frames: [source] } };
  let watched = 0;
  const cleanup = watchObsidianYouTube(window, frame, "clip", () => watched++);
  assert.deepEqual(sent, [[{ event: "listening", id: "hackertube", channel: "widget" }, origin]]);
  const message = (info, fields = {}) => window.emit({
    source, origin, data: JSON.stringify({ event: "infoDelivery", id: "hackertube", channel: "widget", info }), ...fields,
  });
  const start = { playerState: 1, duration: 10, currentTime: 0 };
  message({ ...start, videoData: { video_id: "clip" } }, { source: frame.contentWindow });
  message({ ...start, videoData: { video_id: "clip" } }, { origin: "https://example.com" });
  message({ ...start, videoData: { video_id: "different" } });
  for (let time = 1; time <= 9; time++) message({ currentTime: time });
  assert.equal(watched, 0);

  message({ ...start, videoData: { video_id: "clip" } });
  for (let time = 1; time <= 7; time++) message({ currentTime: time });
  assert.equal(watched, 0);
  message({ currentTime: 8 });
  assert.equal(watched, 1);
  cleanup();
  message({ currentTime: 9 });
  assert.equal(watched, 1);
});

test("TikTok iframe counts playback from its own playing state and time events", () => {
  const window = mockWindow();
  const frame = { contentWindow: {}, remove() {} };
  const doc = { defaultView: window, createElement: () => frame };
  const container = { ownerDocument: doc, replaceChildren() {} };
  let watched = 0;
  const cleanup = mountTikTokPlayer(container, { id: "123", title: "Test" }, {
    onError: (message) => assert.fail(message),
    onWatched: () => watched++,
  });
  const emit = (type, value, source = frame.contentWindow) => window.emit({
    source, origin: "https://www.tiktok.com", data: { "x-tiktok-player": true, type, value },
  });
  const time = (currentTime) => emit("onCurrentTime", { currentTime, duration: 10 });

  emit("onStateChange", 1, {});
  for (let i = 0; i <= 8; i++) time(i);
  assert.equal(watched, 0);

  emit("onStateChange", 1);
  [0, 1, 2, 3, 4].forEach(time);
  emit("onStateChange", 2);
  [5, 6, 7, 8].forEach(time);
  assert.equal(watched, 0);
  emit("onStateChange", 1);
  [4, 5, 6, 7, 8, 9, 10].forEach(time);
  assert.equal(watched, 1);
  cleanup();
});
