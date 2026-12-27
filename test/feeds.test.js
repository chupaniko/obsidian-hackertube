import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readCatalog, recordView } from "../src/catalog.js";

test("explicit membership wins over word and progress preserves all feeds", () => {
  const data = JSON.parse(readFileSync("demo/catalog.json"));
  const doc = readCatalog(JSON.stringify(data));
  assert.equal(doc.select(999).videos.length,10);
  assert.equal(doc.select(2).videos.length,4);
  assert.equal(doc.select(3).videos.length,4);
  const video = doc.select(3).videos[0];
  recordView(doc.videos,video.url);
  const saved = JSON.parse(doc.serialize());
  assert.deepEqual(saved.feedList,data.feedList);
  assert.equal(saved.catalog.length,10);
  assert.equal(saved.catalog[2].viewCount,1);
  assert.deepEqual(saved.catalog[0],data.catalog[0]);
});

test("legacy catalogs infer membership and keep their array format", () => {
  const doc = readCatalog(JSON.stringify([
    {title:"One",url:"https://youtu.be/abcdefghijk",word:"one"},
    {title:"Two",url:"https://youtu.be/abcdefghij2"}
  ]));
  assert.equal(doc.select(2).videos[0].title,"One");
  assert.equal(doc.select(3).videos[0].title,"Two");
  assert.ok(Array.isArray(JSON.parse(doc.serialize())));
});
