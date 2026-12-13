import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {configuration, createHarness} from '../server.mjs';

const packet = {name:'来源',version:'v1',question:'核对术语',
  passages:[{id:'P2',text:'暂定的术语仍需对照原始文献。'}]};
const cfg = {LLM_MODEL:'test', LLM_API_KEY:randomUUID()};
async function bind(t,s) {
  s.listen(0,'127.0.0.1');
  await once(s,'listening');
  t.after(() => {s.close();s.closeAllConnections();});
  return 'http://127.0.0.1:'+s.address().port;
}
function post(url, body=packet, origin=url) {
  return fetch(url+'/api/run',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify(body)});
}

test('无配置时可以管理本地材料，运行请求被拒绝', async t => {
  const url = await bind(t,createHarness({}));
  assert.equal((await fetch(url)).status,200);
  assert.equal((await (await fetch(url+'/api/status')).json()).ready,false);
  assert.equal((await post(url)).status,503);
});
test('拒绝外站调用，不直接提供配置文件和源文件', async t => {
  const url = await bind(t,createHarness({}));
  for (const file of ['/.env','/server.mjs','/.git/config'])
    assert.equal((await fetch(url+file)).status,404);
  assert.equal((await post(url,packet,'https://example.invalid')).status,403);
});
test('远程服务需 HTTPS，拒绝带明文用户信息的地址', () => {
  for(const endpoint of ['http://example.invalid','https://test@example.invalid','file:///test'])
    assert.equal(configuration({...cfg,LLM_ENDPOINT:endpoint}),null);
});
test('真实 HTTP 链路只发送限定的上下文包并在服务端复核模型输出', async t => {
  let request;
  const endpoint = await bind(t,createServer(async(req,res) => {
    let body = '';
    for await(const c of req) body+=c;
    request = {auth:req.headers.authorization,body:JSON.parse(body)};
    const reply = {claims:[{source:'P2',quote:'暂定的术语',text:'尚未确定',condition:'本次组会'},
      {source:'P9',quote:'未知',text:'其他结论',condition:'其他'}],gaps:[]};
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(reply)}}]}));
  }));
  const url = await bind(t,createHarness({...cfg,LLM_ENDPOINT:endpoint}));
  const status = await (await fetch(url+'/api/status')).json();
  assert.deepEqual(status,{ready:true,model:'test'});
  const result = await (await post(url,{...packet,model:'unexpected',endpoint:'ignored'})).json();
  assert.equal(request.auth,'Bearer '+cfg.LLM_API_KEY);
  assert.equal(request.body.model,'test');
  assert.deepEqual(JSON.parse(request.body.messages[1].content),result.pack);
  assert.deepEqual(result.claims.map(c=>c.status),['待验证','退回']);
  assert.ok(!JSON.stringify(result).includes(cfg.LLM_API_KEY));
});
test('不回显上游错误正文或密钥，无效材料在发出请求前被拦下', async t => {
  let calls=0;
  const endpoint = await bind(t,createServer((req,res) => {
    calls++;
    res.writeHead(401);
    res.end(req.headers.authorization);
  }));
  const url = await bind(t,createHarness({...cfg,LLM_ENDPOINT:endpoint}));
  assert.equal((await post(url,{})).status,422);
  assert.equal(calls,0);
  const result = await post(url);
  assert.equal(result.status,502);
  assert.ok(!(await result.text()).includes(cfg.LLM_API_KEY));
});
test('接口重定向不会将原始资料送往其他地址', async t => {
  let calls=0;
  const endpoint = await bind(t,createServer((req,res) => {
    calls++;
    res.writeHead(307,{location:'/other'});
    res.end();
  }));
  const url = await bind(t,createHarness({...cfg,LLM_ENDPOINT:endpoint}));
  assert.equal((await post(url)).status,502);
  assert.equal(calls,1);
});
