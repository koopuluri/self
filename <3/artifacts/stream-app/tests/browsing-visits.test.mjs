import {test} from 'node:test'; import assert from 'node:assert/strict'; import os from 'node:os'; import path from 'node:path'; import fs from 'node:fs/promises';
import {visitReader} from '../service/browsing-visits.mjs'; import {visitAnchors} from '../lib/visit-rows.ts';
test('offline observations become one ordered row per visit, never a document edit or HTML payload',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'safari-rows-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const dir=path.join(root,'<3/data/browsing');const read=visitReader(root);assert.deepEqual(await read(),[]);await fs.mkdir(dir,{recursive:true});
 const start=1700000000000, url='https://fixture.invalid/a';const put=async(n,urlValue=url)=>{const h={id:`aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12,'0')}`,start:start+n,url:urlValue};const file=path.join(dir,`${h.start}-${h.id}.jsonl`);await fs.writeFile(file,JSON.stringify({version:1,...h})+'\n{"html":"private passage"}\n');return {file,h}};
 const b=await put(12),a=await put(10);await put(13,'https://secret.invalid/?code=no');await fs.writeFile(path.join(dir,'.pending'),'garbage');assert.deepEqual(await read(),[a.h,b.h]);await put(10);assert.deepEqual(await read(),[a.h,b.h]);
 const rows=await read(),beats=[{id:1,text:'start',createdAt:new Date(start+9).toISOString()},{id:2,text:'thought',createdAt:new Date(start+11).toISOString()},{id:3,text:'',createdAt:null}];assert.deepEqual([...visitAnchors(rows,beats)],[[1,[a.h]],[2,[b.h]]]);
 await fs.rm(a.file);assert.deepEqual(await read(),[b.h]);assert.deepEqual(await fs.readdir(path.join(root,'<3')),['data']);
});
