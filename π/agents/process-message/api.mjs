import {randomUUID} from 'node:crypto';
import {card,manageThreads} from '../manage-threads/api.mjs';
import {selectedThread} from '../../host/status.mjs';
import {judgment,InvalidJudgment,functionConfig,eventLog} from '../../judgment.mjs';

function validPageURL(value) {
  const url = typeof value === 'string' && URL.parse(value);
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
}

export function beatContext(beats) {
  return beats.map(b => ({ id: b.id, kind: b.kind, text: b.bubble?.text ?? b.text }));
}

export async function processMessage(agent, config, text, beats, link, lastStatus, focus, completion) {
  const open = (await agent.trackedThreads()).filter(t => t.lifecycle !== 'archived');
  // The model chooses a short reference local to this request. Persisted IDs
  // stay in the service, including when a delivered status lists older tasks.
  const ids = [...new Set([...open, ...(lastStatus?.open ?? [])].map(t => t.id))];
  const refs = new Map(ids.map((id, i) => [id, 't' + (i + 1)]));
  const targets = new Map(ids.map(id => [refs.get(id), id]));
  const withRef = card => ({ ...card, id: refs.get(card.id) });
  const data = { message: text, beats, completion, focused: refs.get(focus), receipts:[], threads: open.map(t => withRef(card(t))),
    lastStatus: lastStatus && { ...lastStatus, open: (lastStatus.open ?? []).map(withRef) } };
  let format = '{"action":"new|resume|steer|follow-up|abort|check-in|result|status-history|open-page","threadId":string|null,"beatIds":number[],"tier":"easy|medium|hard","title":string,"count"?:number,"url"?:string}. Use a supplied thread reference such as t1 for a targeted action. For result choose from the delivered list or open tasks, or null if unclear. For status-history supply count (1 to 50). For open-page supply an explicit or confidently resolved http(s) URL.';
  format += ' Or {"action":"reply","text":string} to answer now. Or {"action":"manage","op":"read|create|amend|launch|pause|merge|archive","threadId"?:reference,"target"?:destination reference,"title"?:string,"note"?:string,"wake"?:string}. One operation per judgment; you see the receipt before deciding again. read returns recent messages and an execution snapshot: asOf, current, lastObserved, lastToolResult, wait. For live status inspect with read, then reply. create returns a reference; launch needs a scoped instruction in note. Attach wake to launch for a dependent next decision; describe what to verify. Never claim queued work has finished.';
  const taskActions = ['resume','steer','follow-up','abort'];
  const signal = new AbortController().signal;
  let reason;
  for (let attempt = 0; attempt < 2 && data.receipts.length < 20; attempt++) {
    const callId = randomUUID();
    const instructions = reason ? format + ' Correct the previous response: ' + reason : format;
    let decision;
    try {
      decision = await judgment(agent, 'process-message', config, data, instructions, { ...link, callId }, signal);
    } catch (error) {
      if (!(error instanceof InvalidJudgment)) throw error;
    }
    const action = decision?.action;
    const id = targets.get(decision?.threadId);
    const known = id !== undefined && open.some(t => t.id === id);
    const fromStatus = id !== undefined && lastStatus?.open?.some(t => t.id === id);
    if(action==='reply' && typeof decision.text==='string' && decision.text.trim())return {action,text:decision.text,callId,context:beats};
    if(action==='manage') {
      if(data.receipts.some(r=>r.operation.op!=='read' && JSON.stringify(r.operation)===JSON.stringify(decision)))throw Error('Repeated manager operation blocked. Check the saved receipts before retrying.');
      let receipt;
      try {receipt=await manageThreads(agent,decision,{link,text,context:beats,config:functionConfig(config,'hard'),source:id,target:targets.get(decision.target)});
        if(receipt.created){const ref='t'+(targets.size+1);targets.set(ref,receipt.created);refs.set(receipt.created,ref);receipt={created:ref};}
        if(receipt.archived)receipt={state:'archived'};
        if(receipt.id)receipt.id=decision.threadId;
      } catch(e){receipt={error:e.message};}
      if(decision.op==='create' && receipt.created)data.threads.push({id:receipt.created,title:decision.title,state:'idle'});
      data.receipts.push({operation:decision,receipt});
      await eventLog(agent,{...link,callId,function:'manage-threads',op:decision.op,threadId:id,error:receipt.error});
      attempt--;continue;
    }
    if (!decision || typeof decision !== 'object' || Array.isArray(decision)) reason = 'Return one JSON object.';
    else if (completion) reason = 'For a completion use manage operations and finish with reply.';
    else if (![...taskActions,'new','result','check-in','status-history','open-page'].includes(action)) reason = 'Choose one of the listed actions.';
    else if (taskActions.includes(action) && !known && !(fromStatus && action !== 'abort')) reason = 'Choose an eligible target thread from the supplied references.';
    else if (action === 'open-page' && !validPageURL(decision.url)) reason = 'Provide a valid HTTP or HTTPS page URL without credentials.';
    else {
      // Optional routing metadata can never discard an otherwise usable request.
      decision.threadId = action === 'result' ? selectedThread(text, lastStatus, id ?? null) : id ?? null;
      if (!known && fromStatus && ['follow-up','steer'].includes(action)) decision.action = 'resume';
      if (!['easy','medium','hard'].includes(decision.tier)) decision.tier = 'medium';
      if (typeof decision.title !== 'string') decision.title = text.slice(0, 100);
      if (action === 'status-history' && !(Number.isInteger(decision.count) && decision.count >= 1 && decision.count <= 50)) decision.count = 1;
      const selected = Array.isArray(decision.beatIds) ? beats.filter(b => decision.beatIds.includes(b.id)) : beats.slice(-5);
      return { ...decision, callId, context: selected };
    }
    await eventLog(agent, { ...link, callId, function: 'process-message', rejected: reason, attempt: attempt + 1 });
  }
  if(data.receipts.length) return {action:'reply',text:'i stopped coordinating before finishing. some steps may already be queued; i need to check their results before retrying.',context:beats};
  throw new Error('Routing could not finish after two attempts. ' + reason);
}
