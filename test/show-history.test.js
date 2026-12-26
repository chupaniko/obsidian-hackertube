import assert from "node:assert/strict";
import test from "node:test";
import { createShowHistory } from "../src/show-history.js";

test("keeps the most recent 12 unique shows across openings for the same vault", () => {
  const storage = new Map();
  const window = { localStorage: {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  } };
  const history = createShowHistory(window, "Study");
  const urls = Array.from({ length: 14 }, (_, i) => "clip-" + i);
  for (const url of urls) history.record(url);
  history.record(urls[5]);
  assert.deepEqual(createShowHistory(window, "Study").recentUrls,
    [urls[5], ...urls.slice(2).reverse().filter((url) => url !== urls[5])]);
  assert.deepEqual(createShowHistory(window, "Other").recentUrls, []);
});

test("handles malformed or inaccessible local storage", () => {
  const inaccessible = { get localStorage() { throw new Error("unavailable"); } };
  for (const window of [inaccessible, { localStorage: { getItem: () => "{broken" } }]) {
    const history = createShowHistory(window, "Study");
    assert.deepEqual(history.recentUrls, []);
    history.record("one");
    assert.deepEqual(history.recentUrls, ["one"]);
  }
});
