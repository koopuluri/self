import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {scout,halfHour} from '../agents/consume/api.mjs';
import {shelf} from '../agents/consume/shelf.mjs';
async function fixture(t){const p=await fs.mkdtemp(path.join(os.tmpdir(),'pi-discovery-'));t.after(()=>fs.rm(p,{recursive:true,force:true}));return p;}
test('inspect HN text, not external URLs; enforce the interval and proof for kept finds',async t=>{
 const pi=await fixture(t);let reads=0,calls=0;const body='What surprised me was the rain in the final sequence';
 const run=now=>scout({pi,now,readApi:async q=>{reads++;return q.tags.startsWith('comment')?[{objectID:'22',comment_text:body}]:[{objectID:'12',title:'An eye for rain',url:'file:///bad'}]},ask:async(id,format,data)=>{calls++;return data.pool?{ids:['12']}:{finds:[{id:'12',passage:'22',quote:body,why:'Film texture.'}]}}});await run(1000);await run(1001);assert.equal(calls,2);assert.equal(reads,3);const r=await shelf(pi);assert.equal(r.finds[0].entry,'https://news.ycombinator.com/item?id=22');assert.equal(r.finds[0].linkedArticle,null);await run(1000+halfHour);assert.equal(calls,2);assert.equal(reads,5);assert.equal((await shelf(pi)).finds.length,1);
});
