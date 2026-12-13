import {context, inspect, InputError} from './harness.mjs';

const format = 'scientific-harness/1';

export function serialize(library, runs, current, selection, question, wiki) {
  return JSON.stringify({format:wiki ? "scientific-harness/2" : format, wiki, library, runs, current, selection:[...selection], question},null,2);
}

// Projects are data only. Recompute evidence positions even for previously accepted claims.
export function restore(text) {
  function check(ok) {
    if (!ok) throw new InputError('项目内容不完整，或原文与记录不一致。当前工作未改变。');
  }
  let data;
  try { data = JSON.parse(text); } catch { throw new InputError('无法识别文件，请打开本工作台保存的 JSON 项目。'); }
  const str = (s, max) => typeof s === 'string' && s.length <= max;
  check((data?.format === format || data?.format === 'scientific-harness/2') && Array.isArray(data.library) && Array.isArray(data.runs));
  const sources = new Set();
  const library = data.library.map(s => {
    check(str(s?.name,90) && s.name.trim() && str(s.version,40) && s.version.trim() && str(s.question,1000));
    check(Array.isArray(s.lines) && s.lines.length && s.lines.length <= 9000 && s.lines.every(l => str(l,6000) && l.trim()));
    const key = JSON.stringify([s.name,s.version]);
    check(!sources.has(key));
    sources.add(key);
    const stored = {name:s.name, version:s.version, question:s.question, lines:s.lines};
    if (s.locations) {
      check(Array.isArray(s.locations) && s.locations.length===s.lines.length && s.locations.every(l=>str(l,80)&&l.trim()));
      stored.locations = s.locations;
    }
    if (str(s.kind,12)) stored.kind=s.kind;
    if (s.sample===true) stored.sample=true;
    return stored;
  });
  const index = i => Number.isInteger(i) && i >= 0 && i < library.length;
  check(index(data.current) && Array.isArray(data.selection) && data.selection.every(i =>
    Number.isInteger(i) && i >= 0 && i < library[data.current].lines.length) && str(data.question,1000));
  const runs = data.runs.map((r,i) => {
    check((index(r?.index) || (r?.index===-1 && r.pack?.wiki===true)) && r.id === 'R' + String(data.runs.length - i).padStart(2,'0') &&
      str(r.model,500) && str(r.started,64) && str(r.ended,64) && Array.isArray(r.log));
    const pack = context(r.pack);
    const source = library[r.index];
    if (pack.wiki) {
      check(r.index===-1 && pack.passages.every(p => {
        const [doc,para] = p.id.slice(1).split('P').map(Number);
        const s = library[doc-1];
        return s && s.name===p.origin.name && s.version===p.origin.version && s.lines[para-1]===p.text &&
          p.origin.at===(s.locations?.[para-1] || '第 '+para+' 段');
      }));
    } else check(pack.name === source.name && pack.version === source.version &&
      pack.passages.every(p => p.text === source.lines[Number(p.id.slice(1))-1]));
    check(Array.isArray(r.gaps) && r.gaps.every(s => str(s,800)) && Array.isArray(r.claims));
    const claims = r.claims.map((c,k) => {
      const item = inspect(pack, c);
      check(item.issue === c?.issue && (item.issue ? c.status === '退回' :
        ['待验证','已采用','已驳回'].includes(c.status)));
      if (c.derivedFrom !== undefined) {
        check(Number.isInteger(c.derivedFrom) && c.derivedFrom > 0 && c.derivedFrom <= k);
        item.derivedFrom = c.derivedFrom;
      }
      return {...item, status:c.status};
    });
    return {id:r.id, index:r.index, model:r.model, started:r.started, ended:r.ended, pack, claims, gaps:r.gaps, log:r.log};
  });
  let wiki;
  if (data.format==='scientific-harness/2') {
    const w=data.wiki;
    check(w && [w.selected,w.compiled].every(ids => Array.isArray(ids) && ids.every(index) && new Set(ids).size===ids.length));
    check(str(w.question,1000) && str(w.focus,200) && Number.isInteger(w.revision) && w.revision>=0);
    wiki={selected:w.selected,compiled:w.compiled,question:w.question,focus:w.focus,revision:w.revision};
  }
  return {library, runs, ...(wiki ? {wiki} : {}), current:data.current, chosen:new Set(data.selection), question:data.question};
}
