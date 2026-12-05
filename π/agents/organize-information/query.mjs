import {readFileSync} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';import {execFileSync} from 'node:child_process';
import { streamRows } from './organizer-source.mjs';
const home=path.dirname(fileURLToPath(import.meta.url));
function vectorOf(query) {
  const line=execFileSync('/usr/bin/swift',[path.join(home,'organizer-embed.swift')],{input:JSON.stringify({key:'q',text:query})+'\n',encoding:'utf8',timeout:30000}).trim();
  const bytes=Buffer.from(line.split('\t')[1]||'','base64');return bytes.length===2048?Float32Array.from({length:512},(_,i)=>bytes.readFloatLE(i*4)):null;
}
// Read-only local operation. Never serve stale generated text after an edit or redaction.
export function queryStream(query,{root=path.resolve(home,'../../..'),database=path.join(home,'index/index.sqlite'),limit=10,semantic=true}={}) {
 if(typeof query!=='string'||!query.trim()||query.length>2000||!Number.isInteger(limit)||limit<1||limit>50)throw Error('Supply a short search query and a limit from 1 to 50');
 const live=streamRows(root),current=new Map(live.map(b=>[b.id,b]));const db=new DatabaseSync(database,{readOnly:true});try {
 const terms=query.toLowerCase().match(/[\p{L}\p{N}_]+/gu)??[];if(!terms.length)return [];
 const indexed=db.prepare('select id,position,source_hash from beats order by position').all();
 const fresh=new Set(indexed.filter(x=>current.get(x.id)?.rev===x.source_hash).map(x=>x.id));
 // Each call sees at most 40 targets + 6 adjacent beats. Suppress derived
 // results near changed context (or anywhere the original order shifted).
 const oldAt=new Map(indexed.map(x=>[x.position,x])),nowAt=new Map(live.map(x=>[x.position,x]));
 const last=indexed.at(-1)?.position??-1,prefix=[0];for(let i=0;i<=last;i++){const a=oldAt.get(i),b=nowAt.get(i);prefix.push(prefix[i]+Number(a?.id!==b?.id||a?.source_hash!==b?.rev));}
 const safe=(lo,hi)=>prefix[Math.min(last+1,hi+47)]===prefix[Math.max(0,lo-46)];
 const safeBeats=new Set(indexed.filter(x=>safe(x.position,x.position)).map(x=>x.id));
 const safeEp=new Set(db.prepare('select m.episode_id id,min(b.position) lo,max(b.position) hi from membership m join beats b on m.beat_id=b.id group by m.episode_id').all().filter(e=>safe(e.lo,e.hi)).map(e=>e.id));
 const k=limit*6;const scores=new Map();const add=(k,s)=>scores.set(k,(scores.get(k)||0)+s);
 for(const b of live)if(!safeBeats.has(b.id)){const t=b.text.toLowerCase(),n=terms.filter(q=>t.includes(q)).length;if(n)add('b:'+b.id,n/terms.length/10);}
 if(indexed.length){const fts=[...new Set(terms)].map(t=>'"'+t+'"').join(' OR ');
 for(const [s,p,ok] of [['beat_search','b:',safeBeats],['episode_search','e:',safeEp]]){let i=0;for(const {rowid} of db.prepare(`select rowid from ${s} where ${s} match ? order by rank`).iterate(fts)){if(!ok.has(rowid))continue;add(p+rowid,1/(10+i++));if(i===k)break;}}
 }
 if(semantic&&indexed.length){const q=vectorOf(query);if(q){const ranked=[];for(const {key,vector:v} of db.prepare('select key,vector from vectors').iterate()){if(key.startsWith('e:')?!safeEp.has(Number(key.slice(2))):!fresh.has(Number(key.slice(2))))continue;const f=new DataView(v.buffer,v.byteOffset,v.byteLength);let dot=0,n=0;for(let i=0;i<q.length;i++){const x=f.getFloat32(i*4,true);dot+=x*q[i];n+=x*x;}if(n&&dot>0)ranked.push([key,dot/Math.sqrt(n)]);}ranked.sort((a,b)=>b[1]-a[1]).slice(0,k).forEach(([key],i)=>add(key,.7/(10+i)));}}
 return [...scores].sort((a,b)=>b[1]-a[1]).slice(0,limit).map(([k])=>{const [type,raw]=k.split(':'),id=Number(raw);if(type==='b'){const {author,text}=current.get(id);return {type:'beat',id,author,text};}return {type:'episode',id,...db.prepare('select title,summary from episodes where id=?').get(id),beatIds:db.prepare('select b.id from beats b join membership m on b.id=m.beat_id where episode_id=? order by b.position').all(id).map(r=>r.id)};});
 }finally{db.close();}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 if(process.argv[2]==='--agent-query'){
  const root=process.cwd(),database=path.join(root,'π/agents/organize-information/index/index.sqlite');
  const hits=queryStream(readFileSync(0,'utf8'),{root,database,limit:6});console.log(JSON.stringify(hits.map(x=>x.type==='beat'?{type:x.type,id:x.id,author:x.author,text:x.text.slice(0,1200),truncated:x.text.length>1200}:x)));
 }else console.log(JSON.stringify(queryStream(process.argv.slice(2).join(' ')),null,2));
}
