// Local evidence export. This command never reads model settings or sends a request.
import {readFile, stat, mkdir, writeFile} from 'node:fs/promises';
import {basename, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';
import {createHash} from 'node:crypto';
import {addSource, fromText} from '../web/intake.mjs';
import {compileWiki, retrieve, wikiContext, markdownWiki} from '../web/wiki.mjs';

export async function readSources(files) {
  if (!files.length) throw new Error('请传入 TXT 或 Markdown 文件。');
  const library = [], manifest = [];
  let total = 0;
  for (const path of files) {
    const name = basename(path);
    if (!/\.(md|markdown|txt)$/i.test(name)) throw new Error('命令行支持 TXT 和 Markdown，PDF 与 DOCX 请在网页中导入。');
    const info = await stat(path);
    if (!info.isFile() || info.size > 32*1024*1024) throw new Error('需要 32 MB 以内的本地文件。');
    const bytes = await readFile(path);
    const source = fromText(new TextDecoder('utf-8',{fatal:true}).decode(bytes), /\.txt$/i.test(name) ? 'TXT' : 'MD');
    const {index, duplicate} = addSource(library, name, source);
    if (duplicate) continue;
    total += source.lines.reduce((sum, line) => sum+line.length, 0);
    if (total>1600000) throw new Error('单次编译限 160 万字符。');
    manifest.push({id:'S'+(index+1), name:library[index].name, version:library[index].version,
      sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  return {library, manifest};
}

export async function exportEvidence(files, question, outDir) {
  if (!question?.trim() || question.length>1000) throw new Error('请用 -q 提供不超过 1000 字符的问题。');
  const {library,manifest} = await readSources(files);
  const graph = compileWiki(library,library.map((_,i)=>i));
  const found = retrieve(graph,question);
  const pack = found.length ? wikiContext(question,found,[],'W1') : null;
  if (outDir) {
    // An existing directory might contain a previous review. Never merge two runs.
    await mkdir(outDir);
    const docs = markdownWiki(graph);
    docs['sources.json'] = JSON.stringify(manifest,null,2)+'\n';
    docs['evidence.json'] = JSON.stringify({question, matched:!!pack, context:pack},null,2)+'\n';
    for (const [name,content] of Object.entries(docs))
      await writeFile(join(outDir,name),content,{flag:'wx'});
  }
  return {files:manifest.length, topics:graph.pages.size, records:graph.records.size, pack};
}

async function main() {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{
    question:{type:'string',short:'q'}, out:{type:'string',short:'o'}, help:{type:'boolean',short:'h'}
  }});
  if (values.help) return console.log('node scripts/evidence.mjs -q "问题" [-o 新目录] 文件1.md 文件2.txt');
  const result = await exportEvidence(positionals, values.question, values.out);
  console.log(result.files+' 份来源，'+result.records+' 个原段，'+result.topics+' 个主题');
  if (!result.pack) console.log('未命中，未构造上下文。');
  for (const p of result.pack?.passages || [])
    console.log(p.id+'  '+p.origin.name+'  '+p.origin.version+'  '+p.origin.at+'\n  '+p.text);
  if (values.out) console.log('已导出到 '+values.out);
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  main().catch(e=>{console.error(e.code==='EEXIST'?'输出目录已存在，请换用新目录。':e.message); process.exitCode=1;});
