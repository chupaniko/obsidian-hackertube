const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const sandbox = {module:{exports:{}},URL,URLSearchParams,require:()=>({Plugin:class{},Modal:class{},ItemView:class{}})};
vm.runInNewContext(fs.readFileSync('dist/main.js','utf8'),sandbox);
const Entry = sandbox.module.exports.default || sandbox.module.exports;
function mock() {
  const plugin = new Entry();
  const files = new Map();
  let state = {other:42};
  plugin.loadData = async()=>state;
  plugin.saveData = async next=>{assert.equal(next.other,42);state=next;};
  plugin.app = {vault:{
    getAbstractFileByPath:p=>files.has(p), adapter:{exists:async p=>files.has(p)},
    createFolder:async p=>files.set(p,null),
    create:async(p,s)=>{assert.ok(!files.has(p)); files.set(p,s);},
    getMarkdownFiles:()=>[...files.keys()].filter(k=>k.endsWith('.md')).map(path=>({path}))
  }};
  return {files,plugin};
}
test('seed catalog once and keep existing content in a custom folder', async()=>{
  const {files,plugin}=mock();
  const path='resources/hackertube/catalog.json';
  await plugin.prepareCatalog();
  assert.deepEqual(JSON.parse(files.get(path)),require('../demo/catalog.json'));
  files.delete(path);
  await plugin.prepareCatalog();
  assert.ok(!files.has(path));
  plugin.paths.folder='my clips';
  files.set('my clips/catalog.json','custom');
  await plugin.prepareCatalog();
  assert.equal(files.get('my clips/catalog.json'),'custom');
});
test('an existing reactions file suppresses seeding when the catalog is missing',async()=>{
  const {files,plugin}=mock();
  files.set('resources/hackertube/reactions.json','preserve');
  await plugin.prepareCatalog();
  assert.deepEqual([...files],[['resources/hackertube/reactions.json','preserve']]);
});
