import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {existsSync, realpathSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {parseEnv} from 'node:util';
import {context, messages, parseReply, InputError} from './web/harness.mjs';

const routes = new Map([
  ...['wiki','intake','workspace','graph'].map(name => ['/'+name+'.mjs',[name+'.mjs','text/javascript']]),
  ['/wiki.css',['wiki.css','text/css']],
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/project.mjs', ['project.mjs', 'text/javascript']],
  ['/harness.mjs', ['harness.mjs', 'text/javascript']]
]);

export function configuration(env) {
  const url = env.LLM_ENDPOINT?.trim(), model = env.LLM_MODEL?.trim(), key = env.LLM_API_KEY?.trim();
  if (!url || !key || !model) return null;
  try {
    const u = new URL(url);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.username || u.password || u.hash || !['https:', ...(local ? ['http:'] : [])].includes(u.protocol)) return null;
    return {url, key, model};
  } catch { return null; }
}

async function bounded(stream, limit) {
  let bytes = 0;
  const chunks = [];
  for await (const part of stream) {
    bytes += part.length;
    if (bytes > limit) throw new InputError('内容超过限制，请缩短材料或模型回复。');
    chunks.push(part);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function complete(cfg, pack, signal) {
  const response = await fetch(cfg.url, {
    method: 'POST', redirect: 'error', signal,
    headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key},
    body: JSON.stringify({model: cfg.model, messages: messages(pack), stream: false})
  });
  if (!response.ok) {
    await response.body?.cancel();
    return {error: 'LLM 接口返回 HTTP ' + response.status + '，请核对地址、模型、权限和额度。'};
  }
  const raw = await bounded(response.body, 512 * 1024);
  const content = JSON.parse(raw)?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') return {error: '接口未返回 Chat Completions 消息。'};
  return parseReply(pack, content);
}

export function createHarness(env = process.env) {
  const cfg = configuration(env);
  let busy = false;
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port;
    const send = (status, data, type = 'application/json') => {
      if (res.destroyed) return;
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'
      });
      res.end(type === 'application/json' ? JSON.stringify(data) : data);
    };
    const fail = (status, error) => send(status, {error});
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host))
      return fail(403, '请从本机工作台访问。');
    try {
      if (req.method === 'GET' && req.url==='/favicon.ico') {
        res.writeHead(204);
        return res.end();
      }
      if (req.method === 'GET' && req.url.startsWith('/lib/')) {
        const modules = new Map([
          ['/lib/pdf.mjs','pdfjs-dist/build/pdf.min.mjs'],
          ['/lib/pdf.worker.mjs','pdfjs-dist/build/pdf.worker.min.mjs'],
          ['/lib/fflate.mjs','fflate/esm/browser.js']
        ]);
        const cmap = /^\/lib\/cmaps\/([a-zA-Z0-9_-]+\.bcmap)$/.exec(req.url);
        const file = cmap ? 'pdfjs-dist/cmaps/'+cmap[1] : modules.get(req.url);
        if (!file) return fail(404,'找不到资源。');
        try {
          const data = await readFile(new URL('./node_modules/'+file,import.meta.url));
          return send(200,data,cmap?'application/octet-stream':'text/javascript');
        } catch { return fail(404,'依赖未安装，请先运行 npm ci --omit=optional。'); }
      }
      if (req.method === 'GET' && routes.has(req.url)) {
        const [file, type] = routes.get(req.url);
        return send(200, await readFile(new URL('./web/' + file, import.meta.url)), type);
      }
      if (req.url === '/api/status' && req.method === 'GET')
        return send(200, {ready: !!cfg, model: cfg?.model ?? ''});
      if (req.url !== '/api/run' || req.method !== 'POST') return fail(404, '找不到资源。');
      if (!req.headers.origin || req.headers['content-type']?.split(';')[0] !== 'application/json')
        return fail(403, '请通过本机工作台发送 JSON。');
      if (!cfg) return fail(503, '请在本机 .env 配置 LLM 接口、模型名和密钥，重启服务后再试。');
      let input;
      try { input = JSON.parse(await bounded(req, 256 * 1024)); }
      catch { return fail(400, '请求无效或数据过长。'); }
      const pack = context(input);
      if (busy) return fail(409, '已有任务运行中，请稍后重试。');
      const cancel = new AbortController();
      res.on('close', () => cancel.abort());
      busy = true;
      const started = new Date().toISOString();
      try {
        const result = await complete(cfg, pack, AbortSignal.any([cancel.signal, AbortSignal.timeout(90000)]));
        if (result.error) return fail(502, result.error);
        return send(200, {pack, ...result, model: cfg.model, started, ended: new Date().toISOString()});
      } finally { busy = false; }
    } catch (e) {
      if (e instanceof InputError) return fail(422, e.message);
      if (e.name === 'TimeoutError') return fail(504, '90 秒内没有收到回复，已停止本轮。');
      return fail(502, '未能取得模型回复，请检查网络、接口地址及响应格式。');
    }
  });
  return server;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = new URL('./.env', import.meta.url);
  const env = {...(existsSync(path) ? parseEnv(await readFile(path, 'utf8')) : {}), ...process.env};
  const port = Number(env.PORT || 4173);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('PORT 须为 1 至 65535 的端口号。');
  createHarness(env).listen(port, '127.0.0.1', () => {
    console.log('科研 Harness  http://127.0.0.1:' + port);
    if (!configuration(env)) console.log('尚未配置 LLM，运行前请填写 .env 并重启。');
  });
}
