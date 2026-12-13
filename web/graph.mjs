// Each displayed edge has support in the compiled index. Render a bounded neighborhood.
const ns = 'http://www.w3.org/2000/svg';
function make(tag,attrs={},text='') {
  const e=document.createElementNS(ns,tag);
  for (const [k,v] of Object.entries(attrs)) e.setAttribute(k,v);
  if (text) e.textContent=text;
  return e;
}
function brief(s,limit) {
  const units=[...s];
  return units.length>limit ? units.slice(0,limit-1).join('')+'…' : s;
}
export function draw(svg,g,focus,openTopic,openFile) {
  svg.replaceChildren();
  const root=g.pages.get(focus)||g.pages.values().next().value;
  if (!root) return;
  const names=[...root.docs].slice(0,4);
  const docs=names.map(k=>g.documents.get(k));
  const others=[...g.pages.values()].filter(t=>t!==root && (root.neighbors.has(t.key)||names.some(d=>t.docs.has(d))));
  const weight=t=>(root.neighbors.has(t.key)?1000:0)+t.priority*10+t.docs.size*5+t.ids.size;
  others.sort((a,b)=>weight(b)-weight(a));
  const important=others.filter(t=>root.neighbors.has(t.key)).slice(0,5);
  const more=others.filter(t=>!important.includes(t)).slice(0,3);
  const middle={x:298,y:200};
  const xy=[[466,163],[402,303],[366,66],[486,270],[275,342]];
  const extra=[[196,70],[179,314],[219,239]];
  const nodes=docs.map((d,i) => ({x:85,y:(i+1)*400/(docs.length+1)-5,d}));
  const right=important.map((t,i)=>({t,x:xy[i][0],y:xy[i][1]}));
  const left=more.map((t,i)=>({t,x:extra[i][0],y:extra[i][1]}));
  const line=(a,b,cls='')=>svg.append(make('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,class:cls}));
  for (const item of nodes) {
    line(item,middle,'backbone');
    for (const p of left) if (p.t.docs.has(item.d.id)) line(item,p);
  }
  for (const p of right) {
    line(middle,p,'mainlink');
    for (const b of right) if (p.y<b.y && p.t.neighbors.has(b.t.key) && Math.hypot(p.x-b.x,p.y-b.y)<175) line(p,b,'minor');
  }
  for (const p of left) for (const b of right.slice(0,2))
    if (p.t.neighbors.has(b.t.key)) line(p,b,'minor');
  function interactive(x,y,desc,action,cls) {
    const wrap=make('g',{transform:'translate('+x+','+y+')',tabindex:0,role:'button','aria-label':desc,class:cls});
    wrap.append(make('title',{},desc));
    wrap.addEventListener('click',action);
    wrap.addEventListener('keydown',e=>{if (e.key==='Enter'||e.key===' ') {e.preventDefault(); action();}});
    svg.append(wrap);
    return wrap;
  }
  for (const {d,x,y} of nodes) {
    const wrap=interactive(x,y,d.name+' '+d.version,()=>openFile(d.index),'fileNode');
    wrap.append(make('rect',{x:-19,y:-17,width:38,height:34,rx:5}),
      make('path',{d:'M-7 -10 H3 L8 -5 V10 H-7 Z M3 -10 V-5 H8 M-3 0 H4 M-3 4 H3'}),
      make('text',{y:38},brief(d.name.replace(/\.(md|pdf|docx|txt)$/i,'').replace(/\s*·\s*/g,'·'),10)));
  }
  for (const {t,x,y} of [...right,...left]) {
    const wrap=interactive(x,y,t.title+' · '+t.ids.size+' 段',()=>openTopic(t.key),'concept');
    const major=t.priority>1;
    const r=major?13:8;
    wrap.append(make('circle',{r,class:major?'major':'smallNode'}),
      make('text',{y:r+21},brief(t.title,x>420?8:9)));
  }
  // A white backing keeps labels legible and retains selectable text when printed.
  for (const label of svg.querySelectorAll('text')) {
    const b=label.getBBox();
    const rect=make('rect',{x:b.x-2,y:b.y,width:b.width+4,height:b.height,class:'labelPad'});
    label.parentNode.insertBefore(rect,label);
  }
  const center=interactive(middle.x,middle.y,root.title+' · '+root.ids.size+' 个原段',()=>openTopic(root.key),'topicRoot');
  center.append(make('circle',{r:47,class:'orbit'}),make('circle',{r:40}),
    make('text',{y:-2},brief(root.title,5)),make('text',{y:17,class:'number'},root.ids.size+' 段'));
}
