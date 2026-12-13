import test from 'node:test';
import assert from 'node:assert/strict';
import {context,inspect,decide,samples,artifacts,messages} from '../web/harness.mjs';
import {compileWiki,retrieve,wikiQuestion,wikiNotes,wikiContext,markdownWiki} from '../web/wiki.mjs';
import {addSource,fromText,pdfRows} from '../web/intake.mjs';
import {serialize,restore} from '../web/project.mjs';

const graph=()=>compileWiki(samples,[0,1,2]);
function fixture() {
  const g=graph();
  const pack=wikiContext(wikiQuestion,retrieve(g,wikiQuestion),[],'W1');
  const claim=inspect(pack,{text:'平均值为 49%',condition:'按任务取平均',source:'S1P2',quote:'F2PF 由 28% 升至 49%。'});
  const run={pack,id:'R01',index:-1,model:'test',started:'t0',ended:'t1',claims:[claim],gaps:[],log:[]};
  return {g,pack,run};
}

test('相同版本跳过，修订新增版本；非空行保留原始行号',()=>{
  const lib=[];
  const file=fromText('## 开会\n\n纪要一','MD');
  assert.equal(addSource(lib,'note.md',file).index,0);
  assert.equal(addSource(lib,'note.md',file).duplicate,true);
  addSource(lib,'note.md',fromText('## 开会\n\n纪要二','MD'));
  assert.equal(lib[1].version,'v2');
  assert.equal(lib[0].locations[1],'第 3 行');
  assert.throws(()=>fromText(' \n'));
});
test('PDF 按坐标和行尾还原文本，保留句界',()=>{
  const item=(str,x,y,hasEOL)=>({str,transform:[1,0,0,1,x,y],height:10,width:15,hasEOL});
  assert.deepEqual(pdfRows([item('分母',2,40,false),item('不变。',17,40,true),item('记录',2,28,true)]),['分母不变。','记录']);
});
test('主题在不同来源上交汇，边有原段支持',()=>{
  const g=graph();
  const page=g.pages.get('f2pf');
  assert.equal(page.docs.size,3);
  for (const [k,ids] of page.neighbors) for (const id of ids) {
    assert.ok(page.ids.has(id));
    assert.ok(g.pages.get(k).ids.has(id));
  }
});
test('图谱可以跨文件召回没有查询关键词的原文',()=>{
  const lib=[];
  addSource(lib,'a',fromText('[[星河指数]] 用于检验红枫试验。'));
  addSource(lib,'b',fromText('## 星河指数\n仅统计通过复核的记录。'));
  const result=retrieve(compileWiki(lib,[0,1]),'红枫试验');
  const neighbor=result.find(p=>p.id==='S2P2');
  assert.ok(neighbor && !neighbor.direct);
  assert.match(neighbor.via,/星河指数/);
});
test('限制来源时不能检索其他材料，无关问题不给模型凑原文',()=>{
  const g=compileWiki(samples,[1]);
  assert.ok(retrieve(g,'F2PF').every(p=>p.doc==='S2'));
  assert.deepEqual(retrieve(g,'uranuszzq'),[]);
  assert.throws(()=>compileWiki(samples,[]));
});
test('上下文只含所选原段和必要的出处，剔除内部索引',()=>{
  const {pack}=fixture();
  const slim=wikiContext(wikiQuestion,pack.passages.filter(p=>p.id==='S1P2'),[],'W1');
  assert.equal(slim.passages.length,1);
  assert.equal(slim.passages[0].origin.name,samples[0].name);
  assert.deepEqual(JSON.parse(messages(slim)[1].content),slim);
  assert.deepEqual(Object.keys(slim.passages[0]).sort(),['id','origin','text','via']);
  assert.throws(()=>context({...slim,passages:[{...slim.passages[0],id:'P2'}]}));
});
test('不同材料中的相同段号不能互换',()=>{
  const {pack,run}=fixture();
  assert.equal(run.claims[0].status,'待验证');
  assert.equal(inspect(pack,{...run.claims[0],source:'S2P2'}).status,'退回');
});
test('回写以原段为条件，撤回立即影响下一轮',()=>{
  const {g,run,pack}=fixture();
  decide(run,0,'已采用');
  const notes=wikiNotes(g,[run]);
  assert.equal(notes.length,1);
  assert.equal(wikiContext('继续',pack.passages.filter(p=>p.id!=='S1P2'),notes,'W2').memory.length,0);
  assert.equal(wikiContext('继续',pack.passages,notes,'W2').memory.length,1);
  assert.match(artifacts(run)['manuscript.md'],/实验指标/);
  decide(run,0,'待验证');
  assert.equal(wikiNotes(g,[run]).length,0);
});
test('跨版本保存与恢复，再校验页码和引句',()=>{
  const {run}=fixture();
  const wiki={selected:[1,2],compiled:[0,1,2],question:wikiQuestion,revision:1,focus:'f2pf'};
  const raw=serialize(samples,[run],0,[1],wikiQuestion,wiki);
  assert.deepEqual(restore(raw).wiki,wiki);
  const altered=JSON.parse(raw);
  altered.runs[0].pack.passages[0].origin.at='第 111 页';
  assert.throws(()=>restore(JSON.stringify(altered)));
});
test('Markdown 索引和主题页链接有效，源文件名不能变成导出路径',()=>{
  const lib=[];
  addSource(lib,'foo/bar/abc.md',fromText('## 星河指数\n[[星河口径]] 根据复核结果给出。'));
  const files=markdownWiki(compileWiki(lib,[0]));
  assert.ok(Object.keys(files).every(name=>/^(?:index|topic-\d+|S\d+)\.md$/.test(name)));
  for (const text of Object.values(files)) for (const [,file] of text.matchAll(/\]\(([^)]+\.md)\)/g))
    assert.ok(file in files);
});
