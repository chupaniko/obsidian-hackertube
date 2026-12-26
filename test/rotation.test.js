import assert from "node:assert/strict";
import test from "node:test";
import { archiveVideo, parseCatalog, recordView } from "../src/catalog.js";
import { createRotation } from "../src/rotation.js";

function video(n, fields = {}) {
  return {
    url: "https://www.youtube.com/shorts/" + n.toString(36).padStart(11, "0"),
    title: "Test " + n, word: "word " + n, viewCount: 0,
    lastViewedAt: null, archived: false, ...fields,
  };
}

const today = () => new Date(2026, 10, 29, 12);
const seenToday = { viewCount: 1, lastViewedAt: "2026-11-29T10:00:00Z" };
const seenLongAgo = { viewCount: 1, lastViewedAt: "2026-10-01T10:00:00Z" };

function pick(rotation, count) {
  return Array.from({ length: count }, () => {
    const result = rotation.peek();
    assert(result);
    rotation.consume(result);
    return result.url;
  });
}

test("mixes due, new and previously viewed clips, then starts a new round", () => {
  const rows = [
    video(1, { ...seenToday, srDue: "2026-11-27" }),
    video(2, { ...seenToday, srDue: "2026-11-29" }),
    video(3, { srDue: "2026-12-01" }),
    video(4, { ...seenToday, srDue: "2026-11-29" }),
    video(5, seenLongAgo),
    video(6, { ...seenToday, archived: true, srDue: "2026-11-01" }),
  ];
  const rotation = createRotation(rows, today, undefined, { seed: 0 });
  const [first, second, fresh, fourth, fifth] = pick(rotation, 5);
  assert.deepEqual([first, fresh, fifth], [rows[0].url, rows[2].url, rows[4].url]);
  assert.deepEqual(new Set([second, fourth]), new Set([rows[1].url, rows[3].url]));
  assert.equal(pick(rotation, 1)[0], rows[0].url);
});

test("deprioritizes a second clip for the same normalized word", () => {
  const rows = [
    video(1, { word: " Don’t   mind ", srDue: "2026-11-20" }),
    video(2, { word: "DON'T MIND", srDue: "2026-12-20" }),
    video(3, { word: "today", srDue: "2026-11-29" }),
  ];
  const [first, second, third] = pick(createRotation(rows, today), 3);
  assert.equal(second, rows[2].url);
  assert.deepEqual(new Set([first, third]), new Set([rows[0].url, rows[1].url]));
});

test("skips archived clips and preserves an unresolved or invalid date", () => {
  const rows = [video(1, seenToday), video(2, { ...seenToday, srDue: "2026-02-30" })];
  const rotation = createRotation(rows, today);
  assert([rows[0].url, rows[1].url].includes(pick(rotation, 1)[0]));
  rows[1].archived = true;
  assert.equal(pick(rotation, 1)[0], rows[0].url);
  rows[0].archived = true;
  assert.equal(rotation.peek(), undefined);
});

test("repicks the next preview after the JSON or local calendar day changes", () => {
  let now = today();
  const rows = [video(1, { ...seenToday, srDue: "2026-12-01" }), video(2)];
  const rotation = createRotation(rows, () => now);
  assert.equal(rotation.peek().url, rows[1].url);
  now = new Date(2026, 11, 1, 12);
  assert.equal(rotation.peek().url, rows[0].url);
  rotation.replace([video(1, seenToday), video(2, { srDue: "2026-11-01" })]);
  assert.equal(rotation.peek().url, rows[1].url);
});

test("recording a fifth watch preserves the due date and archives that URL", () => {
  const source = video(1, { srDue: "2026-11-29", viewCount: 4 });
  const rows = parseCatalog(JSON.stringify([source, video(2)]));
  assert.equal(recordView(rows, source.url, today()).viewCount, 5);
  assert.equal(rows[0].srDue, "2026-11-29");
  assert.equal(rows[0].archived, true);
  assert.equal(rows[1].viewCount, 0);
  assert.equal(createRotation(rows, today).peek().url, rows[1].url);
});

test("manual archive changes only the archive flag and skips the clip in rotation", () => {
  const source = video(1, { ...seenToday, srDue: "2026-11-29" });
  const other = video(2, seenLongAgo);
  const rows = parseCatalog(JSON.stringify([source, other]));
  const rotation = createRotation(rows, today);
  assert.equal(rotation.peek().url, source.url);

  archiveVideo(rows, source.url);

  assert.deepEqual(rows, [{ ...source, archived: true }, other]);
  assert.equal(rotation.peek().url, other.url);
});

test("visits 100000 available URLs once per round", () => {
  const total = 100000;
  const rows = Array.from({ length: total }, (_, i) => video(i, {
    word: "word " + (i % 900),
    srDue: i % 3 ? null : "2026-11-27",
    ...(i % 5 ? seenToday : {}),
  }));
  const rotation = createRotation(rows, today);
  const start = performance.now();
  const urls = pick(rotation, total);
  assert.equal(new Set(urls).size, total);
  assert.notEqual(rotation.peek().url, urls.at(-1));
  console.log(`100000 picks and the next round in ${Math.round(performance.now() - start)} ms`);
});

test("uses a stable draw within a session and favors higher ranks across openings", () => {
  const rows = Array.from({ length: 10 }, (_, i) =>
    video(i, { srDue: i < 4 ? "2026-11-28" : "2026-11-29" }));
  const counts = new Map();
  for (let seed = 0; seed < 1000; seed++) {
    const rotation = createRotation(rows, today, undefined, { seed });
    const first = rotation.peek();
    assert.equal(rotation.peek(), first);
    counts.set(first.url, (counts.get(first.url) ?? 0) + 1);
  }
  assert.equal(counts.size, 4);
  for (let i = 0; i < 3; i++) {
    assert(counts.get(rows[i].url) > counts.get(rows[i + 1].url));
  }
});

test("reserves the fifth card for middle-ranked URLs when they are available", () => {
  const rows = Array.from({ length: 20 }, (_, i) =>
    video(i, { ...seenLongAgo, srDue: "2026-11-26" }));
  const middle = new Set(rows.slice(6, 14).map(({ url }) => url));
  const fifthCards = new Set();
  for (let seed = 0; seed < 100; seed++) {
    const shown = pick(createRotation(rows, today, undefined, { seed }), 5);
    assert.equal(new Set(shown).size, 5);
    assert(middle.has(shown[4]));
    fifthCards.add(shown[4]);
  }
  assert.deepEqual(fifthCards, middle);
});

test("reduces the chance of a recent URL on reopening without excluding it", () => {
  const rows = [video(1), video(2)];
  const countFirst = (recentlyShown) => Array.from({ length: 1000 }, (_, seed) =>
    createRotation(rows, today, undefined, { seed, recentlyShown }).peek().url,
  ).filter((url) => url === rows[0].url).length;
  const countWithRecent = countFirst([rows[0].url]);
  assert(countWithRecent > 0);
  assert(countWithRecent < countFirst([]) / 2);
});
