import {InputError} from './harness.mjs';

function collect() {
  const lines = [], locations = [];
  let total = 0;
  return {
    push(raw, at) {
      const text = raw.replaceAll('\u0000','').trim();
      if (!text) return;
      total += text.length;
      if (total>800000) throw new InputError('正文超过 80 万字符，请按章节导入。');
      const parts = text.match(/[\s\S]{1,1200}/gu) || [];
      parts.forEach((part,i) => {
        if (lines.length>=9000) throw new InputError('原段过多，请拆分后再导入。');
        if (!part.trim()) return;
        lines.push(part.trim());
        locations.push(at+(parts.length>1 ? ' · 片段 '+(i+1) : ''));
      });
    },
    done(kind) {
      if (!lines.length) throw new InputError('未读到正文。扫描件请先做 OCR，加密文件请先另存可读版本。');
      return {lines,locations,kind};
    }
  };
}

export function fromText(text,kind='TXT') {
  const out = collect();
  text.split(/\r\n?|\n/).forEach((s,i) => out.push(s,'第 '+(i+1)+' 行'));
  return out.done(kind);
}

async function fromDocx(bytes) {
  const {unzipSync} = await import('/lib/fflate.mjs');
  const target = 'word/document.xml';
  const files = unzipSync(bytes,{filter:entry => entry.name===target && entry.originalSize<=15000000});
  if (!files[target]) throw new InputError('Word 文档缺少正文或正文过大。');
  const xml = new DOMParser().parseFromString(new TextDecoder().decode(files[target]),'application/xml');
  if (xml.querySelector('parsererror')) throw new InputError('无法读取 Word 正文。');
  const out = collect();
  const paragraphs = xml.getElementsByTagNameNS('*','p');
  let i=0;
  for (const p of paragraphs) {
    const text = [...p.getElementsByTagNameNS('*','t')].map(t => t.textContent).join('');
    out.push(text,'第 '+(++i)+' 段');
  }
  return out.done('DOCX');
}

// Group nearby PDF text rows, but never merge across pages.
export function pdfRows(items) {
  const rows = [];
  let row = '', y, right;
  const flush = () => { if (row.trim()) rows.push(row.trim()); row='';right=undefined; };
  for (const item of items) {
    if (typeof item.str!=='string') continue;
    const [,,,,x,baseline] = item.transform;
    if (row && Math.abs(baseline-y) > Math.max(3,item.height*.55)) flush();
    if (row && x-right>Math.max(1,item.height*.14) && !/\s$/.test(row)) row+=' ';
    row+=item.str;
    y=baseline;
    right=x+item.width;
    if (item.hasEOL) flush();
  }
  flush();
  const paragraphs=[];
  let block='';
  for (const row of rows) {
    if (block && (block.length+row.length>520 || /[。！？.!?]$/.test(block))) {
      paragraphs.push(block);
      block='';
    }
    block += (/[a-z0-9,)]$/i.test(block) && /^[a-z0-9(]/i.test(row) ? ' ' : '')+row;
  }
  if (block) paragraphs.push(block);
  return paragraphs;
}
async function fromPdf(bytes,progress) {
  const pdf=await import('/lib/pdf.mjs');
  pdf.GlobalWorkerOptions.workerSrc='/lib/pdf.worker.mjs';
  const task=pdf.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true,useWasm:false,
    cMapUrl:new URL('/lib/cmaps/',location.origin).href,cMapPacked:true});
  const out=collect(), empty=[];
  try {
    const doc=await task.promise;
    if (doc.numPages>400) throw new InputError('PDF 超过 400 页，请按章节拆分。');
    for (let i=1;i<=doc.numPages;i++) {
      progress('第 '+i+' / '+doc.numPages+' 页');
      const page=await doc.getPage(i);
      const rows=pdfRows((await page.getTextContent()).items);
      if (!rows.length) empty.push(i);
      rows.forEach((row,j) => out.push(row,'第 '+i+' 页 · 第 '+(j+1)+' 段'));
      page.cleanup();
    }
    const parsed=out.done('PDF');
    if (empty.length) parsed.warning='有 '+empty.length+' 页未提取到文字，请检查扫描页。';
    return parsed;
  } finally { await task.destroy(); }
}

export async function parseFile(file,progress=()=>{}) {
  if (file.size>32*1024*1024) throw new InputError('单文件上限 32 MB。');
  const ext=file.name.split('.').pop().toLowerCase();
  const bytes=new Uint8Array(await file.arrayBuffer());
  try {
    if (ext==='docx') return await fromDocx(bytes);
    if (ext==='pdf') return await fromPdf(bytes,progress);
    if (['md','markdown','txt'].includes(ext)) {
      return fromText(new TextDecoder('utf-8',{fatal:true}).decode(bytes),ext==='txt'?'TXT':'MD');
    }
    throw new InputError('支持 .md、.markdown、.txt、.docx 和 .pdf。');
  } catch(e) {
    if (e instanceof InputError) throw e;
    if (e.name==='PasswordException') throw new InputError('请先用有权访问的密码打开 PDF，再另存可读版本。');
    throw new InputError('未能读取材料，请检查文件格式、UTF-8 编码以及是否已运行 npm ci。');
  }
}

export function addSource(library,name,parsed) {
  name=name.trim().slice(0,90);
  if (!name) throw new InputError('请填写来源名称。');
  const matching = library.filter(d => d.name===name);
  const existing=matching.find(d => d.lines.length===parsed.lines.length && d.lines.every((s,i) =>
    s===parsed.lines[i] && d.locations?.[i]===parsed.locations?.[i]));
  if (existing) return {index:library.indexOf(existing),duplicate:true};
  let num=matching.length+1;
  while (matching.some(d => d.version==='v'+num)) num++;
  library.push({name,version:'v'+num,question:'',kind:parsed.kind,lines:parsed.lines,locations:parsed.locations});
  return {index:library.length-1,duplicate:false};
}
