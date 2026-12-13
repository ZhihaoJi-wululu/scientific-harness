import {samples, context, inspect, decide, artifacts} from './harness.mjs';

const $ = id => document.getElementById(id);
function el(tag, text = '', cls = '') {
  const e = document.createElement(tag);
  e.textContent = text;
  e.className = cls;
  return e;
}
function btn(label, action, cls = '') {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = action;
  return b;
}
function showDialog(title, ...nodes) {
  $('dialogtitle').textContent = title;
  $('dialogbody').replaceChildren(...nodes);
  $('dialog').showModal();
}
const closeDialog = () => $('dialog').close();
document.querySelector('.close').onclick = closeDialog;

import {wikiWorkspace} from './workspace.mjs';
import {citation} from './wiki.mjs';
import {serialize, restore} from './project.mjs';

let library = structuredClone(samples);
let current = 0, chosen, included, ready = false, pending = null, active = null;
let runs = [], wiki, answer=null;
const source = () => library[current];
const pad = n => String(n).padStart(2, '0');
const pair = (a, b, cls = 'row') => {
  const row = el('div','',cls);
  row.append(a,b);
  return row;
};
function ticked(checked, text, onChange, label = '') {
  const line = el('label', '', 'passage');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = checked;
  cb.onchange = () => onChange(cb.checked);
  line.append(cb);
  if (label) line.append(el('b', label, 'mono'));
  line.append(el('span', text));
  return line;
}

function draft() {
  const s = source();
  return context({name: s.name, version: s.version, question: $('question').value,
    passages: [...chosen].sort((a,b) => a-b).map(i => ({id:'P' + (i+1), text:s.lines[i]})),
    memory: [...included].map(([c,id]) => ({...c, run: id}))});
}
function step(n) {
  document.querySelectorAll('.steps li').forEach((li, i) => {
    li.className = i < n ? 'on' : '';
  });
}
function refresh() {
  const count = chosen.size;
  $('total').textContent = '已选 ' + count + ' / ' + source().lines.length + ' 段　·　' +
    [...chosen].reduce((n,i) => n + source().lines[i].length,0) + ' 字';
  $('scope').textContent = count ? '仅用 ' + source().version + ' 中勾选的 ' + count + ' 段原文' : '尚未选取原段';
  $('toggle').textContent = count === source().lines.length ? '清空选择' : '全选';
  let warning = '';
  try { draft(); } catch (e) { warning = e.message; }
  $('run').disabled = !!pending || !ready || !!warning;
  $('stop').hidden = !pending;
  $('run').textContent = pending ? '模型正在读取本轮材料…' : '运行 Harness　→';
  $('hint').textContent = warning || (ready ? '点击运行后，问题、勾选的原文和回写记录将发送至你配置的模型。' :
    '尚未配置 LLM。请在本机设置接口、模型名和密钥。');
  $('connect').hidden = ready;
  for (const id of ['sample','edit','question','passages','notes','toggle','history','openProject','saveProject','wiki','work'])
    $(id).inert = !!pending;
  wiki?.refresh();
  step(pending ? 4 : active ? (active.claims.some(c => c.status === '已采用') ? 6 : 5) : count ? 3 : 1);
}
function changed() {
  active = null;
  $('results').hidden = true;
  $('error').hidden = true;
  refresh();
}
function paintSources() {
  const s = source();
  $('sample').replaceChildren(...library.map((v,i) => new Option(v.name + (i > 1 ? ' / ' + v.version : ''),i)));
  $('sample').value = current;
  $('version').textContent = s.version;
  $('ref').textContent = s.sample ? '示例资料。实验数字据 S. Lewis 的同模型对照实验整理，纪要为教学示例。' : '来源与版本独立保存，请核对原始排版。';
  $('passages').replaceChildren(...s.lines.map((text,i) => ticked(chosen.has(i), text,
    yes => { if (yes) chosen.add(i); else chosen.delete(i); changed(); }, 'P'+(i+1))));
  notes();
}
function switchSource(i) {
  current = i;
  chosen = new Set(source().lines.slice(0,10).keys());
  included = new Map();
  $('question').value = source().question;
  paintSources();
  changed();
}
function notes() {
  const box = $('notes');
  box.replaceChildren();
  for (const r of runs.filter(r => r.index === current)) {
    for (const c of r.claims.filter(c => c.status === '已采用')) {
      box.append(ticked(included.has(c), c.text, yes => {
        if (yes) included.set(c,r.id); else included.delete(c);
        changed();
      }, r.id + ' · ' + c.source));
    }
  }
  $('notebox').hidden = !box.childElementCount;
}
$('sample').onchange = () => switchSource(Number($('sample').value));
$('question').oninput = changed;
$('toggle').onclick = () => {
  chosen = chosen.size === source().lines.length ? new Set() : new Set(source().lines.keys());
  paintSources();
  changed();
};
$('preview').onclick = () => {
  try { showDialog('上下文包 · Context Pack', el('pre', JSON.stringify(draft(), null, 2))); }
  catch (e) { showDialog('请检查本轮材料', el('p', e.message)); }
};
function input(label, value, rows, maxLength) {
  const box = el('label', label, 'field');
  const node = el(rows ? 'textarea' : 'input');
  if (rows) node.rows = rows;
  Object.assign(node, {value, maxLength});
  box.append(node);
  return [box, node];
}
$('edit').onclick = () => {
  const s = source();
  const [a,name] = input('来源名称',s.name,0,90);
  const [b,version] = input('新版本', 'v' + (library.filter(v => v.name === s.name).length + 1),0,40);
  const [c,body] = input('每个非空行对应一个原段',s.lines.join('\n'),7,820000);
  const error = el('p','','red');
  showDialog('新建材料版本', el('p','在此修订摘录。批量导入 PDF、Word 和 Markdown 请前往 Wiki 图谱。','note'),
    pair(a,b,'fields'), c, error, btn('保存为新版本', () => {
      const lines = body.value.split(/\r?\n/).map(t => t.trim()).filter(Boolean);
      const item = {name:name.value.trim(),version:version.value.trim(),lines,question:$('question').value};
      if (!item.name || !item.version || !lines.length || lines.length > 9000 || lines.some(l => l.length > 6000)) {
        error.textContent = '请填写名称和版本，保留 1–9000 段，每段不超过 6000 字。'; return;
      }
      if (library.some(l => l.name === item.name && l.version === item.version)) {
        error.textContent = '此版本已存在，请更换版本号。'; return;
      }
      library.push(item);
      wiki.added(library.length-1);
      switchSource(library.length - 1);
      closeDialog();
    },'primary'));
};
function revise(run, i) {
  const c = run.claims[i];
  const [a, src] = input('段号', c.source,0,14);
  const [b, quote] = input('逐字引句', c.quote,2,800);
  const [d, text] = input('转述', c.text,2,800);
  const [f, cond] = input('适用条件', c.condition,2,400);
  showDialog('对照实验 · 另存一条修改', el('p','试着只改段号，或保留引句只改转述。复查只执行本地规则，原有记录不变。','note'),
    a,b,d,f,btn('添加对照并复查', () => {
      const copy = inspect(run.pack, {source: src.value, quote: quote.value, text:text.value, condition:cond.value});
      run.claims.push({...copy, derivedFrom:i+1});
      run.log.push({time:new Date().toISOString(), event:'人工对照 · '+copy.status,
        item:run.claims.length, original:i+1, reason:copy.issue});
      closeDialog();
      render();
    }, 'primary'));
}
function exportFiles(run) {
  const links = Object.entries(artifacts(run)).map(([file, data],i) => {
    const name = ['研究稿件','证据表','上下文包','运行记录'][i];
    return btn(name + '　' + file + '　↓', () => {
      const url = URL.createObjectURL(new Blob([data], {type:'text/plain;charset=utf-8'}));
      const a = el('a');
      a.href = url;
      a.download = run.id + '-' + file;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },'download');
  });
  showDialog(run.id + ' · 导出四份材料',el('p','稿件只收录已采用的判断。证据表和上下文包可能包含原文，分享前请检查。','note'),...links);
}
function resultCard(panel, run) {
  panel.replaceChildren();
  panel.append(pair(el('h2', run.id + '　核验与回写'), btn('导出材料 ↓', () => exportFiles(run)), 'row panelhead'));
  const body = el('div','','inner');
  for (const note of run.pack.memory) {
    const previous = runs.find(r => r.id === note.run);
    if (!previous?.claims.some(c => c.status === '已采用' && (c.source === note.source || ('S'+(previous.index+1)+c.source) === note.source) &&
      c.quote === note.quote && c.text === note.text && c.condition === note.condition)) {
      body.append(el('p', note.run+' 的回写已撤回或有变化，请重新核对本轮结果。','gap'));
    }
  }
  body.append(el('p',[run.pack.name,run.pack.version,run.model, new Date(run.ended).toLocaleString('zh-CN')].join('　·　'),'note'),
    el('h3',run.pack.question));
  if (run.pack.wiki) {
    const summary=el('div','','answerText');
    summary.append(el('b','依据原段生成的回答 · 请复核含义'));
    for (const [j,c] of run.claims.entries()) {
      if (c.issue || c.status==='已驳回' || c.derivedFrom) continue;
      const p=el('p',c.text+' ');
      p.append(btn('['+c.source+']',()=>{
        const card=body.querySelectorAll('article')[j];
        card.querySelector('details').open=true;
        card.scrollIntoView({block:'center'});
      },'plain red'));
      summary.append(p);
    }
    if (summary.childElementCount>1) body.append(summary);
    else body.append(el('p','没有可定位的模型判断，请检查原段或待核问题。','gap'));
  }
  if (!run.claims.length) body.append(el('p','本轮没有可核验的判断。'));
  run.claims.forEach((c,i) => {
    const block = el('article');
    const label = c.derivedFrom ? '人工对照　源自 ' + pad(c.derivedFrom) : '模型候选';
    block.append(pair(el('b', pad(i+1) + '　' + label), el('strong',c.status, c.issue || c.status === '已驳回' ? 'red' : '')),
      el('h3', c.text || '（缺少转述）'),el('blockquote',(c.source || '无段号') + '　“' + c.quote + '”'),
      el('p','适用条件　' + c.condition,'note'));
    const original = run.pack.passages.find(p => p.id === c.source);
    if (original) {
      if (original.origin) block.append(el('p',citation(original),'note'));
      const details = el('details');
      details.append(el('summary','对照 ' + c.source + ' 完整原段'));
      const excerpt = el('p');
      const pos = c.quote ? original.text.indexOf(c.quote) : -1;
      if (pos >= 0) excerpt.append(original.text.slice(0,pos),el('mark',c.quote),original.text.slice(pos+c.quote.length));
      else excerpt.textContent = original.text;
      details.append(excerpt);
      block.append(details);
    }
    if (c.issue) block.append(el('p',c.issue,'red'));
    else block.append(el('p',c.status === '待验证' ? '已定位原文。请对照原段，核实限定词、统计单位与结论。' :
      c.status === '已采用' ? '已写回这个材料版本。' : '这条转述未被采用。','note'));
    const controls = el('div','','actions');
    const act = status => {
      decide(run,i,status);
      if (status !== '已采用') included.delete(c);
      notes();
      wiki.match();
      render();
    };
    if (!c.issue) {
      if (c.status === '待验证') controls.append(btn('确认并回写', () => act('已采用'),'dark'),
        btn('驳回转述', () => act('已驳回')));
      else controls.append(btn('撤回为待验证', () => act('待验证')));
    }
    controls.append(btn('修改后复查',() => revise(run,i),'plain'));
    block.append(controls);
    body.append(block);
  });
  if (run.gaps.length) {
    body.append(el('h3','待核问题'));
    for (const g of run.gaps) body.append(el('p',g,'gap'));
  }
  body.append(pair(btn('查看原段与约束',() => showDialog('本轮上下文包',el('pre',JSON.stringify(run.pack,null,2))),'plain'),
    btn('查看运行记录', () => showDialog('运行记录',el('pre',JSON.stringify(run.log,null,2))),'plain')));
  panel.append(body);
}

function render() {
  $('count').textContent = runs.length;
  $('answers').hidden=!answer;
  if (answer) resultCard($('answers'),answer);
  $('results').hidden = !active;
  if (active) resultCard($('results'), active);
  if (!$('archive').hidden) {
    const archive = $('archive');
    archive.replaceChildren();
    if (!runs.length) archive.append(el('p','这里会按时间倒序保留本次会话完成的运行。','panel inner'));
    for (const r of runs) {
      const row = el('section','','panel results');
      resultCard(row,r);
      archive.append(row);
    }
  }
  refresh();
}
function page(view) {
  $('workspace').hidden = view !== 'work';
  $('archive').hidden = view !== 'history';
  $('wikiPage').hidden = view !== 'wiki';
  $('title').textContent = {wiki:'科研 Wiki 工作台', work:'科研证据工作台', history:'运行记录'}[view];
  $('kicker').textContent = {wiki:'01',work:'02',history:'03'}[view];
  for (const key of ['wiki','work','history']) $(key).removeAttribute('aria-current');
  $(view).setAttribute('aria-current','page');
  render();
}
for (const id of ['work','history','wiki']) $(id).onclick = () => page(id);
$('stop').onclick = () => pending?.abort();
$('run').onclick = () => submit(draft(),current);
async function submit(pack,index) {
  if (pending || !ready) return;
  const isWiki=index===-1;
  const error=$(isWiki ? 'wikiError' : 'error');
  error.hidden=true;
  if (isWiki) answer=null; else changed();
  pending = new AbortController();
  render();
  try {
    const response = await fetch('/api/run', {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pack), signal:pending.signal
    });
    const r = await response.json();
    if (!response.ok) throw new Error(r.error || '模型请求失败。');
    r.id = 'R' + pad(runs.length+1);
    r.index = index;
    r.log = [
      {time:r.started, event:'组装上下文包', selected:r.pack.passages.map(p => p.id), memory:r.pack.memory.length},
      {time:r.started, event:'请求模型', model:r.model},
      {time:r.ended, event:'核验完成', checks:r.claims.map(c => c.issue || c.status), gaps:r.gaps.length}
    ];
    runs.unshift(r);
    if (isWiki) answer=r; else active = r;
  } catch(e) {
    error.textContent = e.name === 'AbortError' ? '本轮已停止。' : e.message;
    error.hidden = false;
  } finally {
    pending = null;
    render();
    if (isWiki ? answer : active) $(isWiki?'answers':'results').scrollIntoView({behavior:'smooth',block:'start'});
  }
};

$('settings').onclick = $('connect').onclick = () => showDialog('配置自备 LLM 接口',
  el('p','1　复制项目目录下的 .env.example 为 .env，填写以下三个字段。'),
  el('pre','LLM_ENDPOINT=完整的 Chat Completions 地址\nLLM_MODEL=模型名\nLLM_API_KEY=自己的访问令牌'),
  el('p','2　保存后重启 node server.mjs。若已有记录，请先导出，再刷新页面。'),
  el('p','使用支持 JSON 文本输出的模型。密钥留在本机服务端，仅用于向配置的接口鉴权。请勿将 .env 提交到仓库。','note'));
$('guide').onclick = () => showDialog('工作台使用指南',
  el('h3','编译自己的 Wiki'),
  el('p','拖入多份文字版 PDF、DOCX、Markdown 或 TXT，也可贴入纪要。勾选需要的版本，点击“编译 Wiki”。源文件在本机解析。'),
  el('p','点击节点读主题页和逐段出处。“主题索引”列出全部主题。输入问题时，图谱会检索相关原段。筛选材料，检查上下文包，再通过自己的模型生成回答。'),
  el('p','点击回答中的编号查看原段。确认回写后，再次提问可以带入经核实的判断。需要限制到单份材料时，请打开“原段核验”。'),
  el('h3','01　同一组数字，两种分母'),
  el('p','先只勾选 P2，预览上下文包并运行。再加入实验条件、任务数和指标定义，对比两轮结果。'),
  el('h3','02　定位正确，转述就可信吗？'),
  el('p','在返回的候选上点“修改后复查”。先把 P2 改为 P3，再保留 P2 和原句，将转述改成“完整解决了 49% 的任务”。比较两条状态。'),
  el('h3','03　带着依据进入下一轮'),
  el('p','查对原段后，驳回错误转述，确认可靠稿句并回写。勾选回写记录和对应原段，换个问题再运行。最后从运行记录导出四份材料。'),
  el('h3','04　跨次继续工作'),
  el('p','保存项目会下载本地 JSON，包含所有原段、版本、提问与复核历史。再打开时，已采用的判断可重新勾选。请妥善保管文件，只恢复自己信任的项目。'),
  el('p','模型回复会变化。也可以改用组会摘录，检查“暂定”有没有被改成“已定”。','note'));
$('saveProject').onclick = () => {
  const text = serialize(library,runs,current,chosen,$('question').value,wiki.state());
  const url = URL.createObjectURL(new Blob([text], {type:'application/json'}));
  const a = el('a');
  a.href = url;
  a.download = 'harness-' + new Date().toISOString().replace(/[:.]/g,'-') + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
$('openProject').onclick = () => $('projectFile').click();
$('projectFile').onchange = async () => {
  const file = $('projectFile').files[0];
  if (!file) return;
  $('projectFile').value = '';
  try {
    const state = restore(await file.text());
    showDialog('打开本地项目', el('p', file.name + '　·　' + state.library.length + ' 个材料版本，' + state.runs.length + ' 轮运行。'),
      el('p','将替换本页现有工作。请先保存需要保留的内容，仅打开可信来源的项目。','note'),
      pair(btn('取消',closeDialog),btn('确认打开', () => {
        ({library,runs,current,chosen} = state);
        included = new Map();
        $('question').value = state.question;
        paintSources();
        changed();
        wiki.load(state.wiki);
        page('wiki');
        closeDialog();
      },'dark')));
  } catch(e) { showDialog('无法打开项目', el('p', e.message)); }
};
wiki=wikiWorkspace({$,el,btn,pair,showDialog,closeDialog,
  library:()=>library,runs:()=>runs,ready:()=>ready,busy:()=>!!pending,
  clearAnswer:()=>{answer=null;$('answers').hidden=true;$('wikiError').hidden=true;},
  single:index=>{switchSource(index);page('work');},sync:paintSources,submit,cancel:()=>pending?.abort()});
switchSource(0);
wiki.load();
try {
  const status = await (await fetch('/api/status')).json();
  ready = status.ready;
  $('model').textContent = ready ? status.model : '配置 LLM';
  $('settings').classList.toggle('ready', ready);
} catch {
  $('model').textContent = '服务离线';
  $('error').textContent = '无法连接本机服务，请确认服务已启动。';
  $('error').hidden = false;
}
refresh();
