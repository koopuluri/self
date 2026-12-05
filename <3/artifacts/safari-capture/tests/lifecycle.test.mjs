import test from 'node:test'; import assert from 'node:assert/strict'; import vm from 'node:vm'; import fs from 'node:fs'; import {webcrypto} from 'node:crypto';
const src=n=>fs.readFileSync(new URL('../web/'+n,import.meta.url),'utf8');
const settle=()=> new Promise(resolve=>setImmediate(resolve));
test('visits split on blur, navigation and sleep; late probes cannot revive a background visit; sensitive dialogs discard', async()=>{
  let now=1700000000000, focus=true, locked=false, secret=false, parts=['one'], tick, pending, mutation;
  const events={},messages=[], d={hidden:false,hasFocus:()=>focus,addEventListener(n,cb){events[n]=cb},documentElement:{}}, location={href:'https://example.org/a'};
  const ctx={ document:d, location, crypto:webcrypto, TextEncoder, structuredClone, Date:{now:()=>now}, console, addEventListener(n,cb){events[n]=cb}, setInterval(fn){tick=fn},setTimeout(){return 1},MutationObserver:class{constructor(cb){mutation=cb} observe(){}},Trail:{clean:u=>u.includes('login')?null:u,sensitive:()=>secret,parts:()=>parts,click:()=>({at:now})},browser:{runtime:{sendMessage:async m=>{if(m.action==='probe') return pending || {ok:!locked};messages.push(m); return {ok:true}}}}}; ctx.top=ctx.window=ctx; vm.runInNewContext(src('capture.js'),ctx);await settle();
  const last=()=>messages.at(-1), first=last().record.id; assert.equal(last().record.foregroundMs,0);
  now+=2000; parts=['one','two']; mutation();tick(); await settle();assert.deepEqual([...last().record.blocks],parts); assert.equal(last().record.foregroundMs,2000);
  events.click({isTrusted:true}); await settle();assert.equal(last().record.clicks.length,1);
  focus=false; events.blur(); await settle();now+=30000;tick();await settle();assert.equal(last().record.foregroundMs,2000);
  focus=true;tick();await settle();const second=last().record.id;assert.notEqual(second,first);
  secret=true;mutation();await settle();assert.equal(last().action,'discard');assert.equal(last().record.id,second);tick();await settle();assert.equal(last().action,'discard');
  secret=false;location.href='https://example.org/b';tick();await settle();const third=last().record.id; now+=20000;tick();await settle();assert.notEqual(last().record.id,third); assert.equal(last().record.foregroundMs,0);
  locked=true;tick();await settle();const n=messages.length;now+=20000;tick();await settle();assert.equal(messages.length,n);
  let done;pending=new Promise(r=>done=r);tick();focus=false;events.blur();done({ok:true});await settle();assert.equal(messages.length,n);
});
test('background rejects private and subframe senders before native handoff',async()=>{
 let handler,count=0;vm.runInNewContext(src('background.js'),{browser:{runtime:{id:'fixture',onMessage:{addListener(fn){handler=fn}},sendNativeMessage(){count++;return {ok:true}}}}});
 const sender={id:'fixture',tab:{incognito:false,active:true},frameId:0}; for (const overrides of [{tab:{incognito:true,active:true}},{tab:{}},{frameId:2},{id:'site'}]) assert.equal((await handler({action:'save'},{...sender,...overrides})).ok,false);
 assert.equal(count,0);assert.equal((await handler({action:'probe'},sender)).ok,true);assert.equal(count,1);
});
