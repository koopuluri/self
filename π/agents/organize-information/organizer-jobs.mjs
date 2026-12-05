import path from 'node:path';import fs from 'node:fs';import {execFileSync} from 'node:child_process';
import {streamRows,hash} from './organizer-source.mjs';import {atomicWrite} from '../../host/io.mjs';
const clean=({rev,...x})=>x;
export async function run({root,work,invoke,prompts,mode}){
 if(mode==='refresh')return (await import('./refresh.mjs')).refresh({root,work,invoke,prompts});
 if(mode!=='check') {if(mode==='backfill') return (await import('./organizer-backfill.mjs')).backfill({root,work,invoke,prompts});throw Error('Choose check or backfill');}
 const target=streamRows(root).filter(x=>[1295,1296,1297].includes(x.id)).map(clean);if(target.length!==3)throw Error('Pilot missing source beats');
 const mk=(id,position,at,text)=>({id,position,at,kind:'text',author:'user',text});
 const one=['The opening says “everyone needs an editor.” That’s too sweeping.','Maybe start with the moment I crossed out my own first line.','Yes, keep that image, lose the universal claim.'];
 const two=['Back to the crossed-out line: “The pen stopped” is too static.','Try “I dragged the pen through the line.”','That works. Keep “dragged” in the opening.'];
 const lines=[...one,'I need to return those library books.','The library is closed on Sunday.',...two];const sequence=lines.map((t,i)=>mk(700+i,100+i,`2026-11-20T16:0${i}:00Z`,t));
 const later=sequence.filter((_,i)=>![3,4].includes(i)).map((r,i)=>i<3?r:{...r,position:211+i,at:`2026-11-22T09:0${i}:00Z`});
 const checks=await Promise.all([target,sequence,later].map((originals,i)=>invoke('episodes',{originals},'rule-check-'+i)));
 const sets=checks.map(e=>e.map(x=>x.members));const left=[700,701,702],right=[705,706,707];const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);const s=sets[1];const results={sets,independent:!sets[0].length,interrupt:s.some(x=>eq(x,[...left,...right]))&&s.every(x=>!x.some(y=>left.includes(y)||right.includes(y))||eq(x,[...left,...right])),break:sets[2].some(x=>eq(x,left))&&sets[2].some(x=>eq(x,right))&&!sets[2].some(x=>x.some(y=>left.includes(y))&&x.some(y=>right.includes(y)))};
 // Real SQLite FTS query on all source records, not an episode-title search.
 const ids=JSON.parse(execFileSync('/usr/bin/python3',['-c',`import sqlite3,sys,json\nc=sqlite3.connect(':memory:');c.execute('create virtual table beat_search using fts5(text)');c.executemany('insert into beat_search(rowid,text) values(?,?)',[(x['id'],x['text']) for x in json.load(sys.stdin)]);print(json.dumps([r[0] for r in c.execute('select rowid from beat_search where beat_search match ?',('Reveille',))]))`],{input:JSON.stringify(target)}));results.search=ids;results.passed=results.independent&&results.interrupt&&results.break&&ids.includes(1297);
 fs.mkdirSync(path.join(work,'rule-check'),{recursive:true});await atomicWrite(path.join(work,'rule-check','latest.json'),JSON.stringify({promptHash:hash(prompts),checks,...results}));console.log(JSON.stringify(results));if(!results.passed)throw Error('Rule check failed');
}
