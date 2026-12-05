// Mechanical operations only. IDs must be resolved against the current intake's catalog.
import {randomUUID} from 'node:crypto';
import {actionFor} from '../../host/status.mjs';
import {inspectExecution} from './execution.mjs';
import {stamp} from '../../host/io.mjs';

export function card(t){return {id:t.id,title:t.title,state:t.status,summary:t.summary||'',next:t.nextAction,question:t.question,merged:t.mergedSources,notes:t.amendments?.slice(-5).map(x=>x.note),pending:t.inbox?.length||0};}
const active=(a,t)=>a.jobs.has(t.chatId)||a.running.has(t.id)||['running','queued','paused'].includes(t.status);
export async function manageThreads(a,op,{link,text,config,context,source,target}) {
  if(op.op==='create') {
    if(!op.title?.trim())throw Error('Provide a title.');
    const t={id:randomUUID(),title:op.title.slice(0,160),sourceBeatId:link.sourceBeatId,createdAt:stamp(),status:'idle',lifecycle:'open',messages:[],context};
    const c=a.newChat(t);c.bubbles=true;await a.saveChat(c);await a.saveThread(t);return {created:t.id};
  }
  if(!source)throw Error('Choose a supplied reference.');
  const t=await a.thread(source);
  if(op.op==='read') {const c=await a.chat(t.chatId);return {...card(t),execution:inspectExecution(a,t),recent:c.messages.slice(-12).map(m=>({role:m.role,text:m.text?.slice(-3000)}))};}
  if(t.lifecycle==='archived')throw Error('Work is already archived.');
  if(op.op==='pause')return {state:await a.stop(t.chatId)?'stop requested; verify state before assuming stopped':t.status};
  if(op.op==='archive'||op.op==='merge') {
    if(active(a,t)||t.inbox?.length||t.wake)throw Error('Unfinished work: cannot archive.');
    if(op.op==='merge') {
      if(!target||target===source||!op.note?.trim())throw Error('Merge needs another destination and a handoff.');
      const d=await a.thread(target);if(d.lifecycle==='archived')throw Error('Destination is archived.');
      await manageThreads(a,{op:'amend',note:op.note},{link,text,config,context,source:target});
      d.mergedSources=[...new Set([...(d.mergedSources||[]),source])];await a.saveThread(d);
    }
    return {archived:await a.archiveThreads([source],{focusedBeatId:link.sourceBeatId},'process-message')};
  }
  if(!['amend','launch'].includes(op.op)||!op.note?.trim())throw Error('Provide the scoped instruction.');
  const c=await a.chat(t.chatId), traceId=randomUUID();
  const message={role:'user',content:JSON.stringify({writerMessage:text,scopeFromPi:op.note,sourceBeatId:link.sourceBeatId}),timestamp:Date.now()};
  const q={action:'steer',message,traceId,sourceBeatId:link.sourceBeatId,context};
  if(op.wake && (op.op!=='launch'||t.wake||typeof op.wake!=='string'))throw Error('Cannot attach a second continuation.');
  if(op.wake)t.wake={text,condition:op.wake,link,context,traceId};
  (t.amendments??=[]).push({note:op.note,traceId,sourceBeatId:link.sourceBeatId,at:stamp()});
  (t.inbox??=[]).push(q);await a.saveThread(t);
  if(a.jobs.has(c.id)){if(t.status==='paused')a.wakeRetry(a.jobs.get(c.id));return {state:'queued',traceId};}
  if(op.op==='amend')return {state:'saved for next run',traceId};
  const job={thread:t,chat:c,config,traceId,controller:new AbortController(),store:a.store,contextId:randomUUID(),liveText:'',activity:'Queued…'};
  await job.store.saveContext?.(job.contextId);t.status=c.status='queued';await a.saveChat(c);await a.saveThread(t);
  a.jobs.set(c.id,job);a.runQueue.push(job);void a.drain();return {state:'queued',traceId};
}

export async function composeStatus(agent) {
  // trackedThreads preserves the last-edited order used by the margin and check-ins.
  const threads = await agent.trackedThreads();
  const open = threads.filter(t => t.lifecycle !== 'archived').map(t => ({ id: t.id, title: t.title,
    chatId: t.chatId, ...(t.iconSrc ? {iconSrc:t.iconSrc} : {}), human_context: t.human_context, humanContextTraceId: t.humanContextTraceId, summary: t.summary || '', state: t.status, progress: t.progress, action: actionFor(t) }));
  const closed = threads.flatMap(t => t.closures ?? []).filter(c => !agent.store.metadata.reportedClosures?.[c.closureId]);
  return { open, closed };
}
