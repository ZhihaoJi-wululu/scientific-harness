import {compileWiki,retrieve,wikiQuestion,wikiNotes,wikiContext,markdownWiki,citation,locator,adjacentPassages} from './wiki.mjs';
import {fromText,parseFile,addSource} from './intake.mjs';
import {draw} from './graph.mjs';

export function wikiWorkspace(ui) {
  const {$,el,btn,pair,showDialog,closeDialog,library,runs} = ui;
  let graph, chosen = new Set(), compiled = [], revision=0, pin='', center='', records=[], excluded=new Set();
  let timer, loading=false;
  const isDirty = () => !graph || chosen.size!==compiled.length || compiled.some(i => !chosen.has(i));
  const sorted = () => [...chosen].sort((a,b)=>a-b);
  function state() {
    return {selected:sorted(),compiled,revision,focus:pin,question:$('wikiQ').value};
  }
  function load(saved) {
    compiled=saved?.compiled ?? library().map((_,i)=>i);
    chosen=new Set(saved?.selected ?? compiled);
    graph=compiled.length ? compileWiki(library(),compiled) : null;
    revision=saved?.revision ?? 1;
    pin=graph?.pages.has(saved?.focus) ? saved.focus : '';
    center=pin;
    $('wikiQ').value=saved?.question ?? (library()[0].sample ? wikiQuestion : '');
    $('importStatus').textContent=library().every(d=>d.sample) ? '首次导入时自动取消勾选示例。' : '';
    paint();
  }
  function markPending(text) {
    $('importStatus').textContent=text;
    $('importStatus').classList.toggle('red',isDirty());
  }
  function previewSource(index) {
    const s=library()[index];
    const list=el('div','','docRows');
    let offset=0;
    const more=btn('继续加载',fill,'plain');
    function fill() {
      for (const text of s.lines.slice(offset,offset+60)) {
        const row=el('section');
        row.append(el('b','P'+(offset+1)+' · '+locator(s,offset),'note'),el('p',text));
        list.append(row);
        offset++;
      }
      more.hidden=offset>=s.lines.length;
    }
    fill();
    showDialog(s.name, pair(el('span',s.version+'　·　'+s.lines.length+' 段'),
      btn('按原段核验',()=>{closeDialog();ui.single(index);},'dark')),list,more);
  }
  function listSources() {
    const box=$('materials');
    box.replaceChildren();
    library().forEach((s,i) => {
      const cb=el('input');
      cb.type='checkbox';
      cb.checked=chosen.has(i);
      cb.setAttribute('aria-label','选取 '+s.name+' '+s.version);
      cb.onchange=() => {
        if (cb.checked) chosen.add(i); else chosen.delete(i);
        markPending(isDirty()?'材料选择已改变，请重新编译。':'');
        repaintScope();
      };
      const b=btn('',()=>previewSource(i),'docLink');
      b.append(el('strong',s.name),el('small',[(s.sample?'示例 · ':'')+(s.kind||'摘录'),s.version,s.lines.length+' 段'].join(' · ')));
      b.title=s.name;
      box.append(pair(cb,b,'docItem'));
    });
  }
  function repaintScope() {
    $('picked').textContent='已选 '+chosen.size+' / '+library().length+' 份';
    $('allDocs').textContent=chosen.size===library().length?'取消全选':'全选';
    $('compile').disabled=!chosen.size || loading;
    $('compile').textContent=isDirty()?'编译 Wiki　→':'重新编译 Wiki';
    $('graphContent').hidden=isDirty();
    $('notCompiled').hidden=!isDirty();
    $('exportWiki').disabled=isDirty();
    ui.clearAnswer();
    match();
  }
  $('allDocs').onclick=()=>{
    chosen=chosen.size===library().length?new Set():new Set(library().keys());
    markPending(isDirty()?'材料选择已改变，请重新编译。':'');
    listSources();
    repaintScope();
  };
  $('compile').onclick=()=>{
    try {
      const next=compileWiki(library(),sorted());
      graph=next;
      compiled=sorted();
      revision++;
      pin=center='';
      paint();
      markPending('已编译 W'+revision+'，可查看主题或直接提问。');
    } catch(e) {markPending(e.message);}
  };

  function append(name,parsed) {
    if (library().every(d=>d.sample)) {
      chosen.clear();
      $('wikiQ').value='';
    }
    const result=addSource(library(),name,parsed);
    if (!result.duplicate) {
      for (const i of chosen) if (library()[i].name===library()[result.index].name) chosen.delete(i);
    }
    chosen.add(result.index);
    return result;
  }
  async function intake(files) {
    if (loading || ui.busy() || !files.length) return;
    loading=true;
    for (const id of ['wikiPage','openProject','saveProject','work','history']) $(id).inert=true;
    const messages=[];
    let count=0, duplicate=0;
    try {
      for (const file of files) {
        const progress=t=>markPending('正在解析 '+file.name+' '+t);
        progress('');
        try {
          const parsed=await parseFile(file,progress);
          const item=append(file.name,parsed);
          if (item.duplicate) duplicate++; else count++;
          if (parsed.warning) messages.push(file.name+' · '+parsed.warning);
        } catch(e) { messages.push(file.name+' · '+e.message); }
      }
    } finally {
      loading=false;
      for (const id of ['wikiPage','openProject','saveProject','work','history']) $(id).inert=false;
      ui.sync();
      paint();
      markPending('新增 '+count+' 份'+(duplicate?'，复用 '+duplicate+' 份':'')+'。'+(isDirty()?'请编译 Wiki。':'')+messages.join(' '));
    }
  }
  $('upload').onclick=()=>$('fileSet').click();
  $('fileSet').onchange=()=>{
    const files=[...$('fileSet').files];
    $('fileSet').value='';
    intake(files);
  };
  $('upload').ondragover=e=>{e.preventDefault();$('upload').classList.add('drag');};
  $('upload').ondragleave=()=>$('upload').classList.remove('drag');
  $('upload').ondrop=e=>{
    e.preventDefault();
    $('upload').classList.remove('drag');
    intake([...e.dataTransfer.files]);
  };
  $('pasteNote').onclick=()=>{
    const name=el('input'), body=el('textarea'), error=el('p','','red');
    name.placeholder='来源名，例如 12 月选题组会';
    name.maxLength=90;
    body.rows=9;
    body.placeholder='粘贴会议纪要。支持 ## 标题 和 [[主题]]。';
    showDialog('贴入会议纪要',name,body,error,btn('加入来源库',()=>{
      try {
        append(name.value,fromText(body.value,'纪要'));
        closeDialog();
        ui.sync();
        paint();
        markPending(isDirty()?'已加入来源库，请编译 Wiki。':'该版本已收录。');
      } catch(e) {error.textContent=e.message;}
    },'primary'));
  };
  function topicPage(key) {
    const page=graph.pages.get(key);
    if (!page) return;
    const notes=wikiNotes(graph,runs());
    const related=el('div','','actions');
    for (const k of page.neighbors.keys()) related.append(btn(graph.pages.get(k).title,()=>topicPage(k)));
    const body=el('div','','docRows');
    const hits=[...page.ids];
    let next=0;
    const more=btn('更多原段',fill,'plain');
    function fill() {
      for (const id of hits.slice(next,next+40)) {
        const p=graph.records.get(id);
        const item=el('section');
        item.append(el('b',id+'　'+citation(p),'note'),el('p',p.text));
        for (const n of notes.filter(n=>n.source===id)) item.append(el('p','已核 · '+n.run+'　'+n.text,'gap'));
        body.append(item);
        next++;
      }
      more.hidden=next>=hits.length;
    }
    fill();
    const focus=btn('围绕此主题提问',()=>{
      center=pin=key;
      closeDialog();
      $('wikiQ').value='';
      drawMap();
      match();
      ui.clearAnswer();
      $('wikiQ').focus();
    },'dark');
    const controls=pair(btn('在图谱中居中',()=>{center=key;drawMap();closeDialog();}),focus);
    showDialog(page.title,el('p','关联 '+page.docs.size+' 份来源 · '+page.ids.size+' 个原段','note'),controls,related,body,more);
  }
  $('topics').onclick=()=>{
    const search=el('input'), list=el('div','','actions');
    search.placeholder='查找主题';
    const fill=()=>{
      list.replaceChildren();
      for (const [k,t] of graph.pages) if (t.title.toLowerCase().includes(search.value.toLowerCase()))
        list.append(btn(t.title+' · '+t.ids.size,()=>topicPage(k)));
    };
    search.oninput=fill;
    fill();
    showDialog('Wiki 主题索引',search,list);
  };
  function drawMap() {
    if (!graph) return;
    if (!graph.pages.has(center)) center=graph.pages.keys().next().value;
    const page=graph.pages.get(center);
    $('stats').textContent=graph.documents.size+' 份来源　·　'+graph.pages.size+' 个主题　·　'+graph.records.size+' 个原段';
    $('focusName').textContent=page.title;
    $('focusMeta').textContent='关联 '+page.docs.size+' 份材料 · '+page.ids.size+' 个原段';
    $('readTopic').onclick=()=>topicPage(center);
    draw($('graph'),graph,center,topicPage,previewSource);
  }
  function paint() {
    listSources();
    drawMap();
    repaintScope();
  }
  const visible = () => records.filter(p=>!excluded.has(p.id));
  const notes = () => $('useNotes').checked ? wikiNotes(graph,runs()) : [];
  function packet() {
    return wikiContext($('wikiQ').value,visible(),notes(),'W'+revision);
  }
  function hitList() {
    const list=el('div','','docRows');
    for (const p of records) {
      const row=el('section');
      const label=el('label','', 'docItem');
      const cb=el('input');
      cb.type='checkbox';
      cb.checked=!excluded.has(p.id);
      cb.onchange=()=>{
        if (cb.checked) excluded.delete(p.id); else excluded.add(p.id);
        ui.clearAnswer();
        refresh();
      };
      label.append(cb,el('span',p.id+'　'+citation(p)));
      row.append(label,el('p',p.text),el('p','检索依据　'+p.via,'note'));
      const nearby=adjacentPassages(graph,p.id);
      if (nearby.length) {
        const detail=el('details','','neighbors');
        detail.append(el('summary','查看前后文'));
        for (const line of nearby) {
          const context=el('p');
          const label=el('strong',line.id+'　'+line.origin.at);
          context.append(label,el('span',line.text));
          detail.append(context);
        }
        detail.append(el('small','展开只供对照。发送范围以勾选的原段为准。'));
        row.append(detail);
      }
      list.append(row);
    }
    showDialog('选择本轮送入模型的原段',list,btn('完成筛选',closeDialog,'dark'));
  }
  function refresh() {
    const picks=visible(), dirty=isDirty();
    $('hitCount').textContent=picks.length?'检索证据 · '+picks.length+' 段':'检索证据';
    $('hits').replaceChildren();
    $('wikiScope').textContent=dirty?'等待编译':('W'+revision+'　/　'+(pin ? graph.pages.get(pin).title : '全部主题'));
    $('unpin').hidden=!pin||dirty;
    $('viewHits').disabled=!records.length;
    $('viewPack').disabled=!picks.length || dirty;
    for (const p of picks.slice(0,3)) {
      const item=btn('',hitList,'hit');
      item.append(el('span',p.id+'　'+p.origin.name),el('small',p.text.replaceAll('[[','').replaceAll(']]','')));
      item.title=citation(p);
      $('hits').append(item);
    }
    const q=$('wikiQ').value.trim();
    $('remember').hidden=!graph || dirty || !wikiNotes(graph,runs()).some(n=>picks.some(p=>p.id===n.source));
    const hint = dirty ? '材料有变动，请先编译 Wiki。' :
      !q ? '填写问题后会在本地检索相关主题和原段。' :
      !records.length ? '未找到相关原段，请补充资料或换用材料中出现的词。' :
      !picks.length ? '请至少保留一个原段。' :
      !ui.ready() ? '生成回答需配置 LLM 接口。' :
      '发送前可筛选原段。每条判断均需核对出处。';
    $('wikiHint').textContent=hint;
    $('askWiki').disabled=dirty || !ui.ready() || ui.busy() || !picks.length || !q;
    $('askWiki').textContent=ui.busy()?'正在生成回答…':'生成有出处的回答　→';
    $('configureWiki').hidden=ui.ready();
    $('cancelWiki').hidden=!ui.busy();
    for (const sel of ['.intake','.map','.scopeRow','#wikiQ','#viewHits','#viewPack','#hits','#remember'])
      document.querySelector('#wikiPage '+sel).inert=ui.busy();
  }
  function match() {
    clearTimeout(timer);
    const q=$('wikiQ').value;
    records=isDirty()?[]:retrieve(graph,q,pin,10,notes());
    excluded.clear();
    refresh();
  }
  $('unpin').onclick=()=>{pin='';ui.clearAnswer();match();};
  $('wikiQ').oninput=()=>{
    ui.clearAnswer();
    records=[];
    refresh();
    clearTimeout(timer);
    timer=setTimeout(match,180);
  };
  $('wikiQ').onchange=()=>{if (!records.length) match();};
  $('useNotes').onchange=()=>{ui.clearAnswer();match();};
  $('viewPack').onclick=()=>{
    try {
      const pack=packet();
      const content=JSON.stringify(pack,null,2);
      const save=btn('导出本轮证据',()=>{
        const a=el('a');
        a.href=URL.createObjectURL(new Blob([content+'\n'],{type:'application/json'}));
        a.download='context-'+pack.version+'.json';
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),10000);
      },'dark');
      showDialog('Wiki 上下文包',save,el('p','包含选中的原文、来源和回写内容，请妥善保管。','note'),el('pre',content));
    }
    catch(e) { showDialog('本轮材料',el('p',e.message)); }
  };
  $('viewHits').onclick=hitList;
  $('askWiki').onclick=()=>ui.submit(packet(),-1);
  $('cancelWiki').onclick=ui.cancel;
  $('configureWiki').onclick=()=>$('settings').click();
  $('exportWiki').onclick=async()=>{
    try {
      const {zipSync,strToU8}=await import('/lib/fflate.mjs');
      const pages=markdownWiki(graph,wikiNotes(graph,runs()));
      const bytes=zipSync(Object.fromEntries(Object.entries(pages).map(([k,v])=>[k,strToU8(v)])));
      const a=el('a');
      a.href=URL.createObjectURL(new Blob([bytes],{type:'application/zip'}));
      a.download='research-wiki-W'+revision+'.zip';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),10000);
    } catch {showDialog('导出失败',el('p','请确认依赖已安装并重新载入页面。'));}
  };
  return {state,load,refresh,match,added(index) {
    if (chosen.size && [...chosen].every(i=>library()[i].sample)) chosen.clear();
    for (const i of chosen) if (library()[i].name===library()[index].name) chosen.delete(i);
    chosen.add(index);
    paint();
    markPending('已有新版本，请重新编译。');
  }};
}
