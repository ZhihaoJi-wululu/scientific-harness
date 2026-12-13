// Offline, paired retrieval check. The relevance file is only used after ranking.
import {readFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {samples} from '../web/harness.mjs';
import {compileWiki, retrieve} from '../web/wiki.mjs';
import {readSources} from './evidence.mjs';

export function withoutTopics(graph) {
  // Keep the original segmenter, scoring, adjacent context and source limits.
  const records = new Map();
  for (const [id,r] of graph.records) records.set(id,{...r,topics:new Set()});
  return {...graph,pages:new Map(),records};
}

export function score(ids, required) {
  if (!required.length) return {empty:ids.length===0};
  const covered=required.filter(group=>group.some(id=>ids.includes(id))).length;
  return {hit1:required.some(group=>group.includes(ids[0])),covered,all:covered===required.length};
}

export function tally(rows, method) {
  const ordinary=rows.filter(x=>x.required.length);
  const absent=rows.filter(x=>!x.required.length);
  const sum=(list,fn)=>list.reduce((v,x)=>v+Number(fn(x)),0);
  return {
    hit1:[sum(ordinary,x=>x[method].hit1),ordinary.length],
    coverage:[sum(ordinary,x=>x[method].covered),sum(ordinary,x=>x.required.length)],
    complete:[sum(ordinary,x=>x[method].all),ordinary.length],
    noResult:[sum(absent,x=>x[method].empty),absent.length]
  };
}

const root=new URL('../',import.meta.url);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export async function evaluate() {
  const sources=['01-minutes.md','02-method.md','03-log.txt'].map(n=>fileURLToPath(new URL('examples/'+n,root)));
  const review=(await readSources(sources)).library;
  const data={course:samples,review};
  const tasks=JSON.parse(await readFile(new URL('evaluation/questions.json',root),'utf8'));
  const graphs={}, datasets={};
  for (const [name,docs] of Object.entries(data)) {
    const wiki=compileWiki(docs,docs.map((_,i)=>i));
    graphs[name]={baseline:withoutTopics(wiki),wiki};
    datasets[name]={sources:docs.length,records:wiki.records.size,topics:wiki.pages.size,
      sha256:hash(docs.map(d=>[d.name,d.version,d.lines]))};
  }
  const seen=new Set();
  const rows=tasks.map(({id,corpus,question,required})=>{
    const pair=graphs[corpus];
    const refs=required.flat();
    if (!pair || seen.has(id) || !question.trim() || required.some(g=>!g.length) ||
        new Set(refs).size!==refs.length || refs.some(r=>!pair.wiki.records.has(r))) throw new Error('Invalid labels for '+id);
    seen.add(id);
    const row={id,corpus,question,required};
    for (const key of ['baseline','wiki']) {
      const ids=retrieve(pair[key],question,'',3,[]).map(p=>p.id);
      row[key]={ids,...score(ids,required)};
    }
    return row;
  });
  return {cutoff:3, tasksSha256:hash(tasks), datasets,
    baseline:tally(rows,'baseline'), wiki:tally(rows,'wiki'), rows};
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const result=await evaluate();
  if (process.argv.includes('--json')) console.log(JSON.stringify(result,null,2));
  else {
    console.log('题号  关闭主题关联          Wiki 检索               所需证据（斜线表示等价来源）');
    for (const row of result.rows) console.log(row.id+'   '+[row.baseline,row.wiki].map(x=>
      (x.ids.join(' ')||'—').padEnd(22)).join('')+(row.required.map(g=>g.join('/')).join(' ')||'无答案'));
    for (const [k,title] of Object.entries({hit1:'首位命中',coverage:'前三段覆盖',complete:'完整取证',noResult:'无答案时空检索'})) {
      const rate=([a,b])=>a+'/'+b+' ('+(a*100/b).toFixed(1)+'%)';
      console.log(title+'    '+rate(result.baseline[k])+'    '+rate(result.wiki[k]));
    }
  }
}
