import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
import {streamRows,hash} from './organizer-source.mjs';import {atomicWrite} from '../../host/io.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));const read=p=>JSON.parse(fs.readFileSync(p));
export async function backfill({root,work,invoke,prompts}){
 const promptHash=hash(prompts);const test=read(path.join(work,'rule-check/latest.json'));if(!test.passed||test.promptHash!==promptHash)throw Error('Pass the saved-prompt checks first');
 const version='local-v2',base=path.join(work,'backfill-'+hash([version,promptHash]).slice(0,12));fs.mkdirSync(base,{recursive:true});
 const source=streamRows(root),byId=new Map(source.map(b=>[b.id,b]));const file=path.join(base,'snapshot.json');
 if(!fs.existsSync(file))await atomicWrite(file,JSON.stringify(source.map(({id,rev,position})=>({id,rev,position}))));
 const snapshot=read(file);const rows=snapshot.map(({id,rev,position})=>{const b=byId.get(id);return b?.rev===rev?{...b,position}:null}).filter(Boolean);if(!rows.length)throw Error('Empty snapshot');
 const batches=[];let part=[],size=0;for(const b of rows){if(part.length&&(part.length>=40||size+b.text.length>25000)){batches.push(part);part=[];size=0;}part.push(b);size+=b.text.length;}if(part.length)batches.push(part);
 const liveFilter=bs=>{const now=new Map(streamRows(root).map(x=>[x.id,x.rev]));return bs.filter(b=>now.get(b.id)===b.rev)};
 const trim=b=>({id:b.id,author:b.author,at:b.at,kind:b.kind,position:b.position,text:b.text});
 let job=0,done=0,aborted=false;const results=[];const status=()=>console.log(JSON.stringify({done,total:batches.length,beats:rows.length,at:new Date().toISOString()}));status();
 async function pass(stage,i,input,check){const f=path.join(base,stage+'-'+hash(input)+'.json');if(fs.existsSync(f)){const data=read(f);check(data);return data;}
 for(let n=0;;n++){try{let data=await invoke(stage,input,`full-${stage}-${i}`);
 // A one-beat group is an ungrouped beat, not a chapter. Normalizing order and
 // duplicates uses source positions; never make up membership or supporting IDs.
 if(stage==='episodes'&&Array.isArray(data)){
  const pos=new Map(input.originals.map(b=>[b.id,b.position]));const raw=data;data=[];let rejected=0;
  for(const e of raw){if(!e||!Array.isArray(e.members)||!Array.isArray(e.support)||typeof e.title!=='string'||!e.title.trim()||typeof e.summary!=='string'||!e.summary.trim()){rejected++;continue;}
   const members=[...new Set(e.members)];if(members.length<2)continue;
   if(!members.every(x=>pos.has(x))||!e.support.length||!e.support.every(x=>members.includes(x))){rejected++;continue;}
   data.push({...e,members:members.sort((a,b)=>pos.get(a)-pos.get(b))});
  }if(rejected){if(n===0)throw Error('Unsupported episode citation');console.warn('omitted unsupported episode candidates',i,rejected);}}
 check(data);await atomicWrite(f,JSON.stringify(data));return data;}catch(e){if(/usage limit|authoriz|unavailable for this connection|plan permissions/i.test(e.message))throw e;
 if(n===2){if(stage==='beats'&&input.originals.length>1){const k=Math.ceil(input.originals.length/2),out=[];for(const [j,originals] of [input.originals.slice(0,k),input.originals.slice(k)].entries()){const sub={...input,originals,targetIds:originals.map(b=>b.id)};const got=await pass(stage,`${i}.${j}`,sub,v=>{if(!Array.isArray(v)||v.length!==originals.length||!v.every(x=>sub.targetIds.includes(x.id)&&typeof x.summary==='string'&&Array.isArray(x.tags)))throw Error('Incomplete beat subset')});out.push(...got);}check(out);await atomicWrite(f,JSON.stringify(out));return out;}throw e;}console.warn('retry',stage,i,n+1,e.message.slice(0,100));await new Promise(r=>setTimeout(r,1000*(1+n)));}}}
 async function worker(){while(!aborted&&job<batches.length){const i=job++,current=liveFilter(batches[i]);const prev=i?liveFilter(batches[i-1].slice(-6)):[];const material=current.filter(b=>b.text);const nearby=prev.filter(b=>b.text);const originals=[...nearby,...material];const ids=new Set(material.map(b=>b.id));const positions=new Map(originals.map(b=>[b.id,b.position]));
 const summaries=material.length?await pass('beats',i,{neighbors:nearby.slice(-2).map(trim),originals:material.map(trim),targetIds:[...ids]},v=>{if(!Array.isArray(v)||v.length!==ids.size||new Set(v.map(x=>x.id)).size!==ids.size||!v.every(x=>ids.has(x.id)&&typeof x.summary==='string'&&x.summary.trim()&&Array.isArray(x.tags)&&x.tags.every(t=>typeof t==='string')))throw Error('Invalid beat records');}):[];
 // Keep the same source visibility checks on both passes.
 if(liveFilter(originals).length!==originals.length)throw Error('Source changed between passes; resume the job');
 const episodes=material.length?await pass('episodes',i,{originals:originals.map(trim),summaries},v=>{if(!Array.isArray(v)||!v.every(x=>typeof x.title==='string'&&x.title.trim()&&typeof x.summary==='string'&&x.summary.trim()&&Array.isArray(x.members)&&x.members.length>=2&&x.members.every((id,k)=>positions.has(id)&&(!k||positions.get(x.members[k-1])<positions.get(id)))&&Array.isArray(x.support)&&x.support.length&&x.support.every(id=>x.members.includes(id))))throw Error('Invalid episode records');}):[];
 results[i]={target:current.map(x=>x.id),summaries,episodes};done++;status();}}
 await Promise.all(Array.from({length:4},()=>worker().catch(e=>{aborted=true;throw e})));
 const live=liveFilter(rows),allowed=new Set(live.map(b=>b.id));const map=new Map();const groups=[];
 for(const {target,summaries,episodes} of results){const fresh=new Set(target);for(const x of summaries)map.set(x.id,x);for(const e of episodes){if(e.members.some(x=>!allowed.has(x))||!e.members.some(x=>fresh.has(x)))continue;const before=e.members.filter(x=>!fresh.has(x)),after=e.members.filter(x=>fresh.has(x));const candidates=groups.filter(g=>before.some(id=>g.members.includes(id)));if(candidates.length===1){const g=candidates[0];g.members=[...new Set([...g.members,...after])];g.support=[...e.support.filter(x=>g.members.includes(x))];g.summary=e.summary;g.title=e.title;}else if((candidates.length?after:e.members).length>=2){const members=candidates.length?after:e.members;if(e.support.some(x=>!members.includes(x)))continue;groups.push({...e,members});}}}
 const beats=live.map(b=>({...b,summary:map.get(b.id)?.summary??'',tags:map.get(b.id)?.tags??[]}));
 const input={beats,episodes:groups,promptHash,snapshotHash:hash(snapshot),model:'gpt-6-luna'};const pack=path.join(base,'build.json');await atomicWrite(pack,JSON.stringify(input));
 try{execFileSync('/usr/bin/python3',[path.join(here,'organizer-build.py'),pack,path.join(root,'π/agents/organize-information/index')],{stdio:'inherit',timeout:240000});}finally{fs.rmSync(pack,{force:true});}
}
