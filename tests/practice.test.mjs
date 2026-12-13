import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {readSources, exportEvidence} from '../scripts/evidence.mjs';
import {evaluate, score, tally, withoutTopics} from '../scripts/evaluate.mjs';
import {samples} from '../web/harness.mjs';
import {compileWiki, retrieve, adjacentPassages, wikiContext} from '../web/wiki.mjs';

const demo=['01-minutes.md','02-method.md','03-log.txt'].map(n=>fileURLToPath(new URL('../examples/'+n,import.meta.url)));
async function sandbox(t) {
  const dir=await mkdtemp(join(tmpdir(),'wiki-evidence-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
test('来源清单去重，保留哈希和实际行号，省去本机目录',async()=>{
  const {library,manifest}=await readSources([...demo,demo[0]]);
  assert.equal(manifest.length,3);
  assert.match(manifest[0].sha256,/^[a-f0-9]{64}$/);
  assert.equal(manifest[0].name,'01-minutes.md');
  assert.equal(library[0].locations[1],'第 3 行');
});
test('离线导出可以按段号定位，保护上次的材料',async t=>{
  const dir=join(await sandbox(t),'review');
  const {pack}=await exportEvidence(demo,'样本划分的随机种子是多少？',dir);
  const result=JSON.parse(await readFile(join(dir,'evidence.json'),'utf8'));
  assert.deepEqual(result.context,pack);
  assert.equal(pack.passages[0].id,'S2P3');
  assert.match(await readFile(join(dir,'S2.md'),'utf8'),/随机种子固定为 17/);
  await assert.rejects(exportEvidence(demo,'缺失值',dir),{code:'EEXIST'});
});
test('检索为空时不生成模型输入',async t=>{
  const dir=join(await sandbox(t),'unrelated');
  assert.equal((await exportEvidence(demo,'zzxxzx12345',dir)).pack,null);
  assert.equal(JSON.parse(await readFile(join(dir,'evidence.json'),'utf8')).matched,false);
});
test('拒绝空问题、非法文本和非文本格式',async t=>{
  const file=join(await sandbox(t),'bad.md');
  await writeFile(file,Buffer.from([255,255]));
  await assert.rejects(readSources([file]),TypeError);
  await assert.rejects(readSources(['paper.pdf']),/网页/);
  await assert.rejects(exportEvidence(demo,'   '),/问题/);
});
test('前后文在来源边界停止，不跨越同名文档版本',()=>{
  const g=compileWiki([samples[0],{...samples[0],version:'v2'}],[0,1]);
  assert.deepEqual(adjacentPassages(g,'S2P1').map(x=>x.id),['S2P2']);
  assert.deepEqual(adjacentPassages(g,'S1P4').map(x=>x.id),['S1P3']);
  assert.throws(()=>adjacentPassages(g,'S4P9'));
});
test('只读前后文不改变已选证据',()=>{
  const graph=compileWiki(samples,[0,1,2]);
  const picks=retrieve(graph,'上下文包','',1);
  assert.equal(picks[0].id,'S2P3');
  assert.match(adjacentPassages(graph,picks[0].id)[1].text,/暂定/);
  assert.deepEqual(wikiContext('核实术语',picks,[],'W1').passages.map(p=>p.id),['S2P3']);
});
test('关闭主题保留原文和词项索引，原图仍可检索',()=>{
  const g=compileWiki(samples,[0,1,2]);
  const control=withoutTopics(g);
  assert.equal(control.pages.size,0);
  assert.equal(control.postings,g.postings);
  assert.equal(control.records.get('S1P2').topics.size,0);
  assert.ok(g.records.get('S1P2').topics.has('f2pf'));
  assert.deepEqual([...control.records.keys()],[...g.records.keys()]);
});
test('等价证据不重复计数，无答案题单列，所有段号来自对应材料',async()=>{
  const expected=[['S1P1','S2P1'],['S1P2']];
  const partial=score(['S1P1','S2P1'],expected);
  assert.deepEqual(partial,{hit1:true,covered:1,all:false});
  const empty=score([],[]);
  assert.deepEqual(tally([{required:expected,x:partial},{required:[],x:empty}],'x'),
    {hit1:[1,1],coverage:[1,2],complete:[0,1],noResult:[1,1]});
  const result=await evaluate();
  assert.equal(result.rows.length,18);
  for (const row of result.rows) for (const name of ['baseline','wiki']) {
    const ids=row[name].ids;
    assert.equal(ids.length,new Set(ids).size);
    assert.ok(ids.length<=result.cutoff);
  }
});
