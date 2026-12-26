import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));

function command(name, args, value, expected = 0) {
  const run = spawnSync("python3", ["-B", join(scripts, name), ...args], {
    input: JSON.stringify(value), encoding: "utf-8",
  });
  assert.equal(run.status, expected, run.stderr);
  if (expected === 0) return JSON.parse(run.stdout);
}

function post(id, handle, fields = {}) {
  return { url: `https://www.tiktok.com/@${handle}/video/${id}`, word: "wave", ...fields };
}

const review = {
  evidence: "audio", meaningConfirmed: true, playbackConfirmed: true,
  wordAt: 3, durationSeconds: 22, channel: "Screen name", title: "Surfing | Test",
};

test("TikTok queue ranks suggestions, filters blocked handles and exports only reviewed posts", t => {
  const dir = mkdtempSync(join(tmpdir(), "hackertube-queue-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const queue = (args, input, status) =>
    command("tiktok_suggestions.py", ["--db", join(dir, "queue"), ...args], input, status);
  const prefs = join(dir, "reactions.json");
  const catalog = join(dir, "catalog.json");
  writeFileSync(catalog, "[]");
  writeFileSync(prefs, JSON.stringify({
    likedPlots: { surfing: 2 }, dislikedPlots: { rain: 3 }, blockedChannels: ["tiktok:storm"],
  }));
  const rain = post("19", "skies", { ...review, plots: ["RAIN", "rain"] });
  const surf = post("20", "waves", review);
  const hidden = post("21", "Storm", review);
  const pending = post("22", "beach", { ...review, playbackConfirmed: false });
  assert.deepEqual(queue(["ingest"], [rain, surf, hidden, pending]), { verified: 3, pending: 1 });
  queue(["ingest"], [post("20", "renamed")]);
  queue(["ingest"], [post("23", "new"), post("24", "bad", { ...review, wordAt: 22 })], 1);
  const rows = queue(["list", "--reactions", prefs]);
  assert.deepEqual(rows.map(row => row.url), [surf.url, pending.url, rain.url]);
  assert.equal(rows[1].wordAt, 3);
  assert.equal(rows[1].playbackConfirmed, false);
  const request = queue(["export", "--catalog", catalog]);
  assert.deepEqual(request.videos.map(row => [row.url, row.plots]), [[surf.url, ["surfing"]], [rain.url, ["rain"]]]);
  assert.deepEqual(request.targets, [{ word: "wave" }]);
  const subscribedPrefs = join(dir, "subscribed.json");
  writeFileSync(subscribedPrefs, JSON.stringify({
    likedPlots: { surfing: 10 },
    blockedChannels: ["tiktok:storm"],
    subscribedChannels: { "tiktok:skies": rain.url, "tiktok:storm": hidden.url },
  }));
  assert.equal(queue(["list", "--reactions", subscribedPrefs])[0].url, rain.url);
  assert.deepEqual(queue(["export", "--catalog", catalog, "--reactions", subscribedPrefs])
    .videos.map(row => row.url), [rain.url, surf.url]);

  const existing = {
    url: "https://www.youtube.com/shorts/abcdefghijk", title: "Old", word: "wave",
    archived: false, viewCount: 3, lastViewedAt: "2026-11-29T00:00:00Z", srDue: "2026-12-01",
  };
  writeFileSync(catalog, JSON.stringify([existing]));
  command("update_catalog.py", ["--catalog", catalog, "--apply"],
    { targets: request.targets, videos: [pending] }, 1);
  const merge = (flags, input) => command("update_catalog.py", ["--catalog", catalog, ...flags], input);
  assert.equal(merge([], request).written, false);
  assert.deepEqual(JSON.parse(readFileSync(catalog)), [existing]);
  assert.equal(merge(["--apply"], request).added.length, 2);
  const merged = JSON.parse(readFileSync(catalog));
  assert.deepEqual(merged[0], existing);
  assert.deepEqual(merged[1].plots, ["surfing"]);
  assert.equal(merged[1].srDue, existing.srDue);
  assert.equal(Object.hasOwn(merged[1], "evidence"), false);
  request.videos[0].url = post("20", "renamed").url;
  assert.equal(merge(["--apply"], request).written, false);
  assert.deepEqual(queue(["export", "--catalog", catalog]), { targets: [], videos: [] });
  queue(["ingest"], [post("22", "beach", { playbackConfirmed: true })]);
  assert.deepEqual(queue(["export", "--catalog", catalog]).videos.map(row => row.url), [pending.url]);
});
