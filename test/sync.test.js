import test from "node:test";
import assert from "node:assert/strict";
import { appendBatch, repository, syncBatches } from "../src/sync.js";

const clip = { url: "https://youtu.be/12345678901", title: "Test", channel: "Test",
  word: "test", durationSeconds: 30, wordAt: 2, feed: "entertainment" };
const blob = id => ({path: "batches/" + id + ".json", type: "blob", sha: id.repeat(40), size: 400});

test("sources are optional and limited to GitHub owner/repo", () => {
  assert.equal(repository(" "), "");
  assert.equal(repository("https://github.com/user/repo.git"), "user/repo");
  for (const bad of ["https://example.org/a/b", "foo/..", "user/repo?x", "user/repo/path"])
    assert.throws(() => repository(bad));
});

test("append only, preserve archive and map to local feed IDs", () => {
  const prior = {...clip, url:"https://www.youtube.com/shorts/12345678901", archived:true,
    lastViewedAt:"2026-01-02", viewCount:9, srDue:"2026-02-01"};
  const doc = {catalog:[prior], custom:1, feedList:[{name:"main",id:9},{name:"vocab",id:4},{name:"entertainment",id:7}]};
  const next = {...clip, url:"https://www.tiktok.com/@one/video/1234", archived:true, viewCount:10};
  const out = appendBatch(JSON.stringify(doc),[clip,next,{...next,url:"https://www.tiktok.com/@two/video/1234"}]);
  assert.equal(out.added,1);
  const updated = JSON.parse(out.text);
  assert.deepEqual(updated.catalog[0],prior);
  assert.equal(updated.custom,1);
  assert.deepEqual(updated.catalog[1].feedCategory,[9,7]);
  assert.equal(updated.catalog[1].viewCount,0);
  assert.equal(updated.catalog[1].archived,false);
  assert.equal(appendBatch(out.text,[next]).text,out.text);
  assert.deepEqual(JSON.parse(appendBatch("[]",[{...clip,feed:"vocab"}]).text)[0].feedCategory,[1,2]);
});

test("invalid batches cannot partially apply or block later files and retry next time", async () => {
  const seen = new Set(), reads = [];
  let failed = true, saved = 0;
  const get = async (url,raw) => {
    assert.ok(url.startsWith("https://api.github.com/repos/a/b/git/"));
    if (!raw) return {tree:[blob("a"),blob("b"),{...blob("c"),path:"other/file.json"}]};
    reads.push(url.at(-1));
    return failed && url.endsWith("a") ? [clip,{url:"invalid"}] : [clip];
  };
  const run = () => syncBatches("a/b",get,seen,async batch => appendBatch("[]", batch).added,() => saved++);
  await assert.rejects(run,/batches\/a.json/);
  assert.equal(saved,1);
  failed = false;
  assert.equal(await run(),1);
  assert.equal(await run(),0);
  assert.deepEqual(reads,["a","b","a"]);
});

test("failed writes leave the batch pending", async () => {
  const seen = new Set();
  await assert.rejects(syncBatches("a/b",async (_,raw) => raw?[clip]:{tree:[blob("a")]},seen,
    async () => {throw Error("disk");},()=>assert.fail()),/disk/);
  assert.equal(seen.size,0);
});
