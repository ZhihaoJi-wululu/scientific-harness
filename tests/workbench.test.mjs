import test from 'node:test';
import assert from 'node:assert/strict';
import {artifacts, context, decide, inspect, messages, parseReply, samples} from '../web/harness.mjs';
import {restore, serialize} from '../web/project.mjs';

const {name,version,lines,question} = samples[0];
const make = () => context({name,version,question,passages:lines.map((text,i) => ({id:'P'+(i+1),text}))});
const item = {text:'平均 F2PF 为 49%',source:'P2',quote:lines[1],condition:'在同一组 169 项任务中'};
function session() {
  const pack = make();
  return {pack,id:'R01',index:0,model:'test',started:'t0',ended:'t1',
    claims:[inspect(pack,item)],gaps:[],log:[]};
}

test('A · 定位原句后仍需语义核验，接口指定的状态一律不采信', () => {
  const reply = JSON.stringify({claims:[{...item,status:'已采用'}],gaps:[]});
  assert.equal(parseReply(make(),reply).claims[0].status,'待验证');
});
test('B · 只改段号时找不到原文，无法人工强行回写', () => {
  const r = session();
  r.claims[0] = inspect(r.pack,{...item,source:'P3'});
  assert.match(r.claims[0].issue,/找不到引句/);
  assert.throws(() => decide(r,0,'已采用'));
});
test('C · 只改转述时能定位原文，错误含义留给人工判断', () => {
  assert.equal(inspect(make(),{...item,text:'完整解决了 49% 的任务'}).status,'待验证');
});
test('缺失、空白、近似引句以及错引段号均退回', () => {
  for (const change of [{quote:''},{quote:' '},{quote:'F2PF 从 28% 升至 49%。'},{condition:''},{source:'P7'}])
    assert.equal(inspect(make(),{...item,...change}).status,'退回');
});
test('拒绝空材料、重复段号和超长输入', () => {
  const pack = make();
  for (const passages of [[],[pack.passages[0],pack.passages[0]],[{id:'P1',text:'x'.repeat(6001)}]])
    assert.throws(() => context({...pack,passages}));
});
test('预览和请求只含已选段落，不接受外部配置覆盖', () => {
  const pack = context({...make(),passages:[make().passages[1]],url:'should-not-send',rules:[]});
  assert.deepEqual(JSON.parse(messages(pack)[1].content),pack);
  assert.equal(pack.rules.length,3);
  assert.ok(!JSON.stringify(messages(pack)).includes(lines[0]));
  assert.ok(!('url' in pack));
});
test('证据不足时保留待核问题，禁止解析任意文本', () => {
  assert.deepEqual(parseReply(make(),'{"claims":[],"gaps":["缺定义"]}').gaps,['缺定义']);
  for(const raw of ['没有依据','{}','{"claims":[],"gaps":[]}']) assert.throws(() => parseReply(make(),raw));
});
test('上轮判断必须与本轮原段一起提供', () => {
  const memory = [{...item,run:'R01'}];
  assert.equal(context({...make(),memory}).memory.length,1);
  assert.throws(() => context({...make(),memory,passages:[make().passages[0]]}));
});
test('四份材料分开导出，稿件排除待核、驳回及撤回内容', () => {
  const r = session();
  assert.equal(Object.keys(artifacts(r)).length,4);
  for(const status of ['待验证','已驳回','已采用','待验证']){
    decide(r,0,status);
    assert.equal(artifacts(r)['manuscript.md'].includes(item.text),status === '已采用');
    assert.equal(JSON.parse(artifacts(r)['evidence.json']).claims[0].status,status);
  }
  assert.equal(r.log.length,4);
});
test('恢复项目时保留材料版本、已核判断、选段与运行记录', () => {
  const r = session();
  decide(r,0,'已采用');
  const data = restore(serialize(samples,[r],0,new Set([1,3]),question));
  assert.deepEqual(data.runs,[r]);
  assert.deepEqual([...data.chosen],[1,3]);
});
test('恢复时再次定位原段，拒绝已改写的原始材料和损坏文件', () => {
  const data = JSON.parse(serialize(samples,[session()],0,[],question));
  data.library[0].lines[1] = '修改';
  assert.throws(() => restore(JSON.stringify(data)));
  assert.throws(() => restore('not-json'));
});
