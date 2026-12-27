import test from "node:test";
import assert from "node:assert/strict";
import { mergeCatalog, repository } from "../src/sync.js";
import { readCatalog } from "../src/catalog.js";

const clip = { url: "https://youtu.be/12345678901", title: "Test", channel: "Test",
  word: "test", durationSeconds: 30, wordAt: 2, feedCategory: [1,3] };
const source = rows => readCatalog(JSON.stringify(rows));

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
  const next = {...clip, url:"https://www.tiktok.com/@one/video/12345678901", archived:true, viewCount:10,
    srDue:"2026-02-01",lastViewedAt:"2026-01-02",reactions:{},plots:["comedy"]};
  const remote = source([clip,next,{...next,url:"https://www.tiktok.com/@two/video/12345678901"}]);
  const out = mergeCatalog(JSON.stringify(doc),remote);
  assert.equal(out.added,1);
  const updated = JSON.parse(out.text);
  assert.deepEqual(updated.catalog[0],prior);
  assert.equal(updated.custom,1);
  assert.deepEqual(updated.catalog[1],{...clip,url:next.url,plots:["comedy"],feedCategory:[9,7],
    viewCount:0,lastViewedAt:null,archived:false});
  assert.equal(mergeCatalog(out.text,remote).text,out.text);
});

test("complete catalog supports more than 500 rows and restores missing IDs", () => {
  const remote = readCatalog(JSON.stringify({feedList:source([]).feeds,
    catalog:Array.from({length:501},(_,i)=>({...clip,url:"https://youtu.be/"+String(i).padStart(11,"0")}))}));
  const first = mergeCatalog("[]",remote);
  assert.equal(first.added,501);
  const rows = JSON.parse(first.text);
  rows.pop();
  assert.equal(mergeCatalog(JSON.stringify(rows),remote).added,1);
  assert.equal(mergeCatalog(first.text,source([])).text,first.text);
});

test("malformed remote metadata and unknown feeds fail before writing", () => {
  for (const bad of [{wordAt:-1},{feedCategory:[99]},{plots:[{}]}])
    assert.throws(()=>mergeCatalog("[]",source([{...clip,...bad}])));
});
