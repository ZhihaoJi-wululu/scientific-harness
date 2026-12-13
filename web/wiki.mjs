// Compiled graph: sources -> paragraphs <-> topics. Nothing leaves the browser here.
import {context, InputError} from './harness.mjs';

const norm = text => text.normalize('NFKC').toLowerCase().trim();
const stop = new Set(('一项 其中 我们 一个 相关 以及 以下 可以 可能 还需 需要 这些 他们 你们 什么 哪些 哪个 如何 是否 怎么 什么是 多少 ' +
  '为什么 因为 所以 应该 本次 这次 上次 下次 附件 记录 内容 结果 项目 进行 根据 研究 工作 提出 主要 关于 问题 继续 方法 情况 原文 ' +
  '时候 用于 已经 采用 通过 这个 这项 大家 两个 一下 对于 这里 有什么 之间 不同 当前 其中 说明 知道 我想 请问 请你 分别 区别 ' +
  'the an is to for of in a it or as with are an be that how do does and this from these was on has what we you').split(/\s+/));
export const wikiQuestion = 'F2PF 的 49% 是完整解决率吗？';
const seg = new Intl.Segmenter('zh',{granularity:'word'});
function words(input) {
  const tokens = new Set();
  const text = norm(input);
  for (const m of text.matchAll(/[a-z][a-z0-9_+-]{1,35}|\d+(?:\.\d+)?%?/gi))
    if (!stop.has(m[0])) tokens.add(m[0]);
  for (const run of text.matchAll(/[\p{Script=Han}]+/gu))
    for (const {segment:s} of seg.segment(run[0])) if (s.length > 1 && !stop.has(s)) tokens.add(s);
  return tokens;
}
const add = (map,key,value) => { if (!map.has(key)) map.set(key,new Set()); map.get(key).add(value); };
export function locator(source,i) { return source.locations?.[i] || '第 ' + (i+1) + ' 段'; }
export function citation(p) {
  return p.origin ? [p.origin.name,p.origin.version,p.origin.at].join(' · ') : p.id;
}
export function sourceId(i) {return 'S'+(i+1);}
export function compileWiki(library, indexes) {
  const documents = new Map(), records = new Map(), pages = new Map(), postings = new Map(), terms = new Map();
  let budget = 0;
  if (!indexes.length) throw new InputError('请至少选取一个来源。');
  function term(label, priority, id) {
    const title = label.replace(/\s+/g,' ').trim().slice(0,48);
    const key = norm(title);
    if (!key || stop.has(key) || key.length < 2) return;
    if (!terms.has(key)) terms.set(key,{key,title,priority,ids:new Set(),docs:new Set()});
    const t = terms.get(key);
    if (t.priority < priority) Object.assign(t,{priority,title});
    t.ids.add(id);
    t.docs.add(records.get(id).doc);
  }
  for (const i of [...new Set(indexes)].sort((a,b) => a-b)) {
    const s = library[i];
    if (!s || !Number.isInteger(i)) throw new InputError('找不到要编译的材料版本。');
    const doc = sourceId(i);
    const d = {id:doc,index:i,name:s.name,version:s.version,kind:s.kind || '摘录',ids:[],topics:new Set()};
    documents.set(doc,d);
    let section = '';
    s.lines.forEach((text,j) => {
      budget += text.length;
      if (budget > 1600000 || records.size >= 12000) throw new InputError('单次编译限 160 万字符、12000 段，请分批选择材料。');
      const id = doc + 'P' + (j+1);
      const line = {id,text,normText:norm(text),doc,origin:{name:s.name,version:s.version,at:locator(s,j)},topics:new Set()};
      records.set(id,line);
      d.ids.push(id);
      const heading = text.match(/^#{1,6}\s+(.{1,48})\s*$/u);
      if (heading) section = heading[1].replace(/[*_#]/g,'').trim();
      if (section) term(section,5,id);
      for (const match of text.matchAll(/\[\[([^\]\n|#]{2,48})(?:[|#][^\]]*)?\]\]|“([^”\n]{2,18})”|《([^》]{2,32})》|\*\*([^*\n]{2,32})\*\*/gu))
        term(match[1]||match[2]||match[3]||match[4],match[1]?9:6,id);
      for (const m of text.matchAll(/\b[A-Z][A-Z\d-]{0,16}[A-Z\d]\b/g)) term(m[0],5,id);
      for (const key of words(text)) add(postings,key,id);
    });
  }

  // Combine explicit links/headings with frequent terms shared across documents.
  for (const [key,ids] of postings) {
    const t = terms.get(key);
    if (!t && (ids.size < 2 || /^\d/.test(key) || key.length < 2)) continue;
    for (const id of ids) term(t?.title || key,1,id);
  }
  const ranked = [...terms.values()].map(t => {
    t.score = t.priority * 10 + 14 * Math.min(5,t.docs.size) + Math.min(12,t.ids.size) + Math.min(6,t.title.length);
    return t;
  }).sort((a,b) => b.score - a.score);
  const explicit = ranked.filter(t => t.priority > 1).slice(0,200);
  const limit = Math.min(240,Math.max(12,documents.size*8,explicit.length));
  const chosen = [...explicit];
  for (const t of ranked) {
    if (chosen.length >= limit) break;
    if (documents.size>1 && t.docs.size<2 && t.ids.size<3) continue;
    if (t.priority > 1 || chosen.some(other => other.key.includes(t.key))) continue;
    chosen.push(t);
  }
  for (const t of chosen) {
    // Exact phrase matching also finds unmarked references to a Wiki page.
    if (t.priority > 1) for (const r of records.values())
      if (r.normText.includes(t.key)) t.ids.add(r.id);
    t.neighbors = new Map();
    pages.set(t.key,t);
    for (const id of t.ids) {
      const r = records.get(id);
      r.topics.add(t.key);
      documents.get(r.doc).topics.add(t.key);
      t.docs.add(r.doc);
    }
  }
  for (const d of documents.values()) {
    if (d.topics.size) continue;
    const key = 'source:' + d.id;
    pages.set(key,{key,title:d.name,priority:0,score:0,ids:new Set(d.ids),docs:new Set([d.id]),neighbors:new Map()});
    d.topics.add(key);
    for (const id of d.ids) records.get(id).topics.add(key);
  }
  for (const r of records.values()) {
    const tags = [...r.topics].slice(0,18);
    for (const a of tags) for (const b of tags) if (a !== b)
      add(pages.get(a).neighbors,b,r.id);
  }
  return {documents,records,pages,postings};
}

export function retrieve(graph, question, focus = '', limit = 10, notes = []) {
  const query = norm(question);
  if (!query) return [];
  const scores = new Map();
  const reasons = new Map();
  const direct = new Set();
  const boost = (id,w,reason) => {
    if (!graph.records.has(id)) return;
    scores.set(id,(scores.get(id)||0) + w);
    add(reasons,id,reason);
  };
  const hits = new Set();
  const terms = words(question);
  for (const [key,t] of graph.pages) if (query.includes(norm(t.title)) || key === focus) {
    hits.add(key);
    for (const id of t.ids) boost(id, key===focus ? 6:12,t.title);
  }
  for (const word of terms) {
    if (hits.has(word)) continue;
    const ids = graph.postings.get(word);
    if (ids) for (const id of ids)
      boost(id,2+Math.log(1+graph.records.size/ids.size),word);
  }
  for (const r of graph.records.values()) {
    const haystack = r.normText;
    if (/\d/.test(query) && [...terms].some(w=>/^\d/.test(w) && haystack.includes(w))) boost(r.id,17,'数值');
    if (query.length>1 && haystack.includes(query)) boost(r.id,18,'原句');
    if (query.includes(norm(r.origin.name))) boost(r.id,5,'来源名');
    if (!scores.has(r.id)) for (const w of terms) {
      if (w.length >= 2 && haystack.includes(w)) {boost(r.id,1,w);break;}
    }
  }
  for (const [id,s] of scores) {
    const text = graph.records.get(id).text;
    if (/\d|比例|多少|分母|数值|率/.test(query) && /\d+(?:\.\d+)?%/.test(text)) scores.set(id,s+5);
  }
  for (const note of notes) if (graph.records.has(note.source) &&
    [...terms].some(w => norm(note.text).includes(w))) boost(note.source,8,'已核判断');
  const sort = () => [...scores.keys()].sort((a,b) => scores.get(b)-scores.get(a));
  const seeds = sort().slice(0,5);
  if (!seeds.length) return [];
  for (const id of scores.keys()) direct.add(id);
  // Traverse matched paragraph -> topic -> other evidence and linked topics.
  for (const id of seeds) {
    const r = graph.records.get(id);
    for (const tag of [...r.topics].slice(0,5)) {
      const t = graph.pages.get(tag);
      if (t.priority < 2 || (t.ids.size > 60 && !hits.has(tag))) continue;
      for (const peer of t.ids) if (peer !== id)
        boost(peer,(hits.has(tag)?4:1.8) / Math.sqrt(t.ids.size), '关联 · '+t.title);
      if (hits.has(tag)) for (const other of [...t.neighbors.keys()].slice(0,5)) {
        const page = graph.pages.get(other);
        if (page.priority<2 || page.ids.size>40) continue;
        for (const peer of page.ids) if (!direct.has(peer)) boost(peer,0.3,t.title+' → '+page.title);
      }
    }
    // Preserve adjacent definitions and conditions, without jumping between files.
    const d = graph.documents.get(r.doc);
    const j = Number(id.split('P')[1])-1;
    for (const adj of [d.ids[j-1],d.ids[j+1]]) if (adj && !direct.has(adj))
      boost(adj,0.55,'原段相邻 · '+id);
  }
  const ranked = sort().filter(id => !/^#{1,6}\s+/.test(graph.records.get(id).text) || scores.size===1);
  if (!ranked.length) ranked.push(...seeds);
  const found = [], used = new Map();
  let room = 20000;
  for (const pass of [2,limit]) for (const id of ranked) {
    if (found.length>=limit) break;
    const r = graph.records.get(id);
    if ((used.get(r.doc)||0)>=pass || found.some(x => x.id===id) || room<r.text.length) continue;
    used.set(r.doc,1+(used.get(r.doc)||0));
    room -= r.text.length;
    found.push({...r,via:[...reasons.get(id)].slice(0,3).join(' / ').slice(0,160),direct:direct.has(id)});
  }
  return found;
}

// Context for the reader only. Do not extend the passages sent to the model.
export function adjacentPassages(graph,id) {
  const current=graph.records.get(id);
  if (!current) throw new InputError('此段不在当前编译版本中。');
  const keys=graph.documents.get(current.doc).ids;
  const index=keys.indexOf(id);
  return [keys[index-1],keys[index+1]].filter(Boolean).map(key=>graph.records.get(key));
}

export function wikiNotes(graph,runs) {
  const notes = [];
  for (const run of runs) for (const c of run.claims) {
    if (c.status!=='已采用' || c.issue) continue;
    const source = run.index === -1 ? c.source : sourceId(run.index)+c.source;
    const line = graph.records.get(source);
    if (line?.text.includes(c.quote)) notes.push({...c,source,run:run.id});
  }
  return notes;
}
export function wikiContext(question,passages,notes,version) {
  return context({name:'科研 Wiki',version,question,wiki:true,passages,
    memory:notes.filter(n => passages.some(p => p.id===n.source)).slice(0,10)});
}
function md(t) {
  return t.replace(/[\\\x60*_{}[\]()#+!|<>~]/g,'\\$&').replaceAll('\n',' ');
}
export function markdownWiki(graph,notes=[]) {
  const files = {};
  const paths = new Map([...graph.pages.keys()].map((key,i) => [key,'topic-'+(i+1)+'.md']));
  const topicLink = key => '[' + md(graph.pages.get(key).title) + '](' + paths.get(key) + ')';
  const sourceLink = d => '['+md(d.name)+' · '+md(d.version)+']('+d.id+'.md)';
  files['index.md'] = ['# 科研 Wiki','## 资料',...[...graph.documents.values()].map(d => '- '+sourceLink(d)),
    '## 主题',...[...paths.keys()].map(k => '- '+topicLink(k))].join('\n\n');
  for (const d of graph.documents.values()) {
    files[d.id+'.md'] = ['# '+md(d.name)+' · '+md(d.version),'[索引](index.md)',[...d.topics].map(topicLink).join(' · '),
      ...d.ids.map(id => '## '+id+'\n\n'+md(graph.records.get(id).origin.at)+'\n\n'+md(graph.records.get(id).text))].join('\n\n');
  }
  for (const t of graph.pages.values()) {
    const parts = ['# '+md(t.title),'[索引](index.md)','## 相关主题',[...t.neighbors.keys()].map(topicLink).join(' · ') || '暂无'];
    for (const id of t.ids) {
      const p = graph.records.get(id);
      parts.push('## '+id,sourceLink(graph.documents.get(p.doc))+' · '+md(p.origin.at),'> '+md(p.text));
      for (const n of notes.filter(n => n.source===id)) parts.push('已核判断（'+n.run+'）　'+md(n.text)+'　条件　'+md(n.condition));
    }
    files[paths.get(t.key)] = parts.join('\n\n');
  }
  return files;
}
