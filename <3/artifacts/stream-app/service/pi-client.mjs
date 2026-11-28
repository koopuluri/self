import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { atomicWrite, readJSON, stamp } from './store.mjs';
import { expandHistoricalChats, attachMessage, historicalChat, messageFields, pendingReplies, placeMessage, recentPages, routePage } from './bubbles.mjs';
import { reportText } from './report-text.mjs';

import { readWorkspaceDocument } from './documents.mjs';

export async function piClient(store, send) {
  const box = path.join(store.pi,'.runtime/mailbox-v1');
  for (const dir of ['in','out','running','applied']) await fs.mkdir(path.join(box,dir), {recursive:true});
  const chat = id => {
    if (!/^[\w-]+$/.test(id)) throw new Error('Invalid chat.');
    return readJSON(path.join(store.pi,'chats',id+'.json'), null);
  };
  const marginFile = path.join(store.pi, '.runtime/open-threads.json');
  // Intake can fail before π creates a thread. Keep these errors reachable in
  // the same margin, including failures recorded by older releases.
  function failedRequests() {
    return store.beats.flatMap(({ id }) => {
      const beat = store.metadata.beats[id];
      if (!beat.bubble?.failure || beat.failureArchived) return [];
      return [{ id: 'request-' + id, source: id, title: beat.bubble.text.slice(0, 100) || 'π request',
        state: 'failed', action: 'read the error', summary: '' }];
    });
  }
  let failures = failedRequests();
  store.on('changed', () => { failures = failedRequests(); });
  // Mailbox requests survive editor restarts. Keep their UI separate from
  // real threads: a routing row has neither a title nor thread actions.
  const pendingRequests = () => store.beats.filter(({ id }) => {
    const beat = store.metadata.beats[id];
    return beat.requestId && beat.requestId !== beat.appliedRequest && !beat.chatId && !beat.bubble?.failure;
  }).map(({ id }) => id);
  let pending = pendingRequests();
  store.on('changed', () => { pending = pendingRequests(); });
  // The result mailbox and ranked margin are two independent publications.
  // Bridge a routed, still-working chat until its card catches up.
  const handoffs = new Map();
  // A finished reply is unread until Stream has placed it (inline or on demand),
  // or a status pull delivered it. Match the reply, not just the thread ID.
  function shownReplies() {
    const shown = new Map();
    for (const beat of Object.values(store.metadata.beats)) {
      if (beat.chatId && beat.bubble?.role === 'assistant' && Number.isInteger(beat.messageIndex))
        shown.set(beat.chatId, Math.max(shown.get(beat.chatId) ?? -1, beat.messageIndex));
    }
    return shown;
  }
  let shown = shownReplies();
  store.on('changed', () => { shown = shownReplies(); });
  const transcripts = new Map();
  async function chatActivity(id) {
    if (!id || !/^[\w-]+$/.test(id)) return null;
    const file = path.join(store.pi, 'chats', id + '.json');
    // Chats are atomically replaced. Don't parse every transcript on each margin poll.
    const stat = await fs.stat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
    if (!stat) return null;
    const version = `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
    if (transcripts.get(id)?.version === version) return transcripts.get(id);
    const c = await chat(id);
    const last = c?.messages.findLastIndex(m => m.role === 'assistant' && !m.partial) ?? -1;
    const index = c && last > c.messages.findLastIndex(m => m.role === 'user') ? last : -1;
    const activity = { version, index, state: c?.status, sources: new Set(c?.messages.filter(m => m.role === 'user').map(m => m.sourceBeatId)) };
    transcripts.set(id, activity);
    return activity;
  }
  const rawCards = async () => [...failures, ...await readJSON(marginFile, [])];
  async function openThreads() {
    const cards = await rawCards();
    const unresolved = new Set(pending);
    const active = state => ['queued', 'running', 'paused'].includes(state);
    const keep = new Set();
    const ranked = await Promise.all(cards.map(async card => {
      const receipt = store.metadata.readResults?.[card.id];
      const read = Math.max(shown.get(card.chatId) ?? -1, receipt?.chatId === card.chatId ? receipt?.index ?? -1 : -1);
      const bridge = handoffs.has(card.chatId);
      let state = card.state, activity;
      if (state === 'idle' || bridge || (pending.length && card.chatId)) {
        keep.add(card.chatId);
        activity = await chatActivity(card.chatId);
        if (bridge) {
          if (!active(state) && active(activity?.state)) state = activity.state;
          else handoffs.delete(card.chatId);
        }
        for (const id of unresolved) {
          if (!activity?.sources.has(id)) continue;
          if (active(activity.state)) state = activity.state;
          if (active(state)) unresolved.delete(id);
        }
      }
      return { ...card, state, title: card.title.toLowerCase(), unread: state === 'idle' && (activity?.index ?? -1) > read };
    }));
    for (const [id, source] of handoffs) {
      if (cards.some(card => card.chatId === id)) continue;
      keep.add(id);
      if (active((await chatActivity(id))?.state)) unresolved.add(source);
      else handoffs.delete(id);
    }
    for (const id of transcripts.keys()) if (!keep.has(id)) transcripts.delete(id);
    return [...Array.from(unresolved, id => ({ id: 'routing-' + id, state: 'routing', title: '', action: '', summary: '', unread: false })), ...ranked];
  }
  async function archiveThread({ threadId, click }) {
    const failed = failures.find(row => row.id === threadId);
    if (failed) return store.transact(() => { store.metadata.beats[failed.source].failureArchived = true; });
    return control('archiveThreads', { ids: [threadId], stopActive: false, click });
  }
  let previousMargin;
  let marginQueue = Promise.resolve();
  function syncMargin() {
    const work = marginQueue.then(publishMargin);
    marginQueue = work.catch(() => {});
    return work;
  }
  async function publishMargin() {
    const cards = await openThreads();
    const version = JSON.stringify(cards);
    if (version !== previousMargin) {
      previousMargin = version;
      send({ event: 'open-threads', cards });
    }
  }
  function threadPlacement(writingSlot) {
    const candidate = store.beat(writingSlot) ?? store.beats.at(-1);
    const slot = candidate?.text === '' && store.metadata.beats[candidate.id].kind === 'text' ? candidate : null;
    return {
      previous: slot ? store.beats[store.beats.indexOf(slot) - 1] : store.beats.at(-1),
      slot: () => slot?.id ?? store.beats.at(-1).id,
      insert(reference, details) {
        if (!slot) return store.insertBlock(reference, 'bubble', details);
        const id = store.add(reference, 'bubble', details);
        const row = store.beats.pop();
        store.beats.splice(store.beats.indexOf(slot), 0, row);
        return id;
      },
    };
  }
  // A queued input can precede the answer to an older turn in the transcript.
  // Use the answer's trace when available, not just its array position.
  function lastResponse(c) {
    const index = c.messages.findLastIndex(m => m.role === 'assistant' && !m.partial && (m.offeredText ?? m.text)?.trim());
    const answer = c.messages[index];
    const prior = c.messages.slice(0, index < 0 ? 0 : index);
    const traced = answer?.traceId ? prior.findLastIndex(m => m.role === 'user' && m.traceId === answer.traceId) : -1;
    return { index, ask: traced >= 0 ? traced : prior.findLastIndex(m => m.role === 'user') };
  }
  // Only the chats represented by mounted user bubbles are queried. Cache
  // parsed transcripts by atomic-file version, never by unread/card state.
  const responseCache = new Map();
  const statIfPresent = file => fs.stat(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
  const fileVersion = file => `${file.ino}:${file.mtimeMs}:${file.size}`;
  async function responseChat(id, keep) {
    if (!id || !/^[\w-]+$/.test(id)) return null;
    keep.add(id);
    const base = path.join(store.pi, 'chats', id);
    const file = await statIfPresent(base + '.json') ?? await statIfPresent(base + '.md');
    if (!file) return null;
    const version = fileVersion(file);
    if (responseCache.get(id)?.version !== version) {
      const c = await historicalChat(store, id);
      if (!c || c.id !== id) return null;
      const replies = new Map(), traces = new Map();
      let lastUser = -1;
      c.messages.forEach((m, index) => {
        if (m.role === 'user') {
          lastUser = index;
          if (m.traceId) traces.set(m.traceId, index);
        } else if (m.role === 'assistant' && !m.partial && (m.offeredText ?? m.text)?.trim()) {
          const ask = m.traceId ? traces.get(m.traceId) : lastUser;
          if (ask != null && ask >= 0) replies.set(ask, index);
        }
      });
      responseCache.set(id, { version, c, replies, lastUser });
    }
    return responseCache.get(id);
  }
  async function responseFor(id, cards, keep) {
    const source = store.metadata.beats[id];
    if (source?.bubble?.role !== 'user' || source.redacted || source.deletedAt || 'redirect' in source) return;
    if (source.bubble.failure) return { state: 'failed', notice: source.bubble.failure };
    if (!source.chatId) return source.requestId && !source.appliedRequest ? { state: 'working' } : undefined;
    const record = await responseChat(source.chatId, keep);
    if (!record || record.c.messages[source.messageIndex]?.role !== 'user') return;
    const { c, replies, lastUser } = record;
    const index = replies.get(source.messageIndex);
    const card = cards.find(t => t.chatId === c.id);
    const status = c.status ?? card?.state;
    const current = source.messageIndex === lastUser;
    const failure = ['failed', 'interrupted', 'stopped', 'waiting_for_configuration'].includes(status);
    if (index != null) {
      const message = c.messages[index];
      const state = (current && failure || message.source === 'system-status' && message.text?.startsWith('The model call stopped:')) ? 'failed'
        : current && status === 'waiting_for_you' ? 'question' : 'answered';
      return { state, c, index };
    }
    if (status === 'paused') {
      // A later follow-up can already be queued while the older run is retrying.
      const thread = c.threadId && /^[\w-]+$/.test(c.threadId) && await readJSON(path.join(store.pi, 'threads', c.threadId + '.json'), null);
      const retry = thread?.retry?.traceId;
      if (retry ? retry === c.messages[source.messageIndex].traceId : current)
        return { state: 'paused', notice: 'Waiting for the connection. π will retry automatically.' };
    }
    if (current && failure) return { state: 'failed', notice: card?.action || `Work ${status.replaceAll('_', ' ')}.` };
    if (['queued', 'running', 'paused'].includes(status)) return { state: 'working' };
  }
  async function responseStates({ ids }) {
    const cards = await rawCards(), keep = new Set(), states = {};
    for (const id of new Set(ids)) {
      const hit = await responseFor(id, cards, keep);
      if (hit) states[id] = hit.state;
    }
    for (const id of responseCache.keys()) if (!keep.has(id)) responseCache.delete(id);
    return states;
  }
  function recapText(card, ask) {
    const title = card?.title?.trim().toLowerCase() || 'thread';
    const redacted = store.metadata.beats[ask?.sourceBeatId]?.redacted;
    const reminder = !redacted && ((ask?.traceId && ask.traceId === card?.humanContextTraceId && card.human_context) || (ask?.text && `you wrote: “${ask.text}”`));
    return `${title} recapped: ${reminder || (redacted ? 'saved request' : card?.summary || 'latest thread activity')}`;
  }
  function placeSelection(c, card, askIndex, replyIndex, writingSlot, visible, reuse) {
    const placement = threadPlacement(writingSlot);
    const previous = placement.previous;
    const adjacent = store.metadata.beats[previous?.id];
    const reference = '[chat with π](../../π/chats/' + c.id + '.md)';
    const bubble = (text, source) => placement.insert(reference, { chatId: c.id, author: 'π', bubble: { role: 'assistant', source, text } });
    if (reuse && adjacent?.chatId === c.id && adjacent.messageIndex === replyIndex && adjacent.bubble?.role === 'assistant' && !adjacent.redacted && previous.id !== placement.slot()) {
      adjacent.replyChatId = c.id;
      const recap = store.beats[store.beats.indexOf(previous) - 1];
      const prior = store.metadata.beats[recap?.id];
      const first = prior?.chatId === c.id && prior.bubble?.source === 'thread-recap' ? recap.id : previous.id;
      return { first, result: previous.id, slot: placement.slot() };
    }
    const ask = c.messages[askIndex];
    let first;
    if (!(adjacent?.chatId === c.id && adjacent.bubble?.role === 'user' && adjacent.messageIndex === askIndex && !adjacent.redacted && visible.includes(previous.id))) {
      first = bubble(recapText(card, ask), 'thread-recap');
    }
    const result = replyIndex >= 0 ? displayMessage(c, replyIndex, fields => placement.insert(reference, fields))
      : bubble([card.state.replaceAll('_', ' '), card.action].filter(Boolean).join(' · '), 'system-status');
    store.metadata.beats[result].replyChatId = c.id;
    return { first: first ?? result, result, slot: placement.slot() };
  }
  async function showResponse({ id, visible = [] }) {
    const hit = await responseFor(id, await rawCards(), new Set());
    if (hit?.notice) return { notice: hit.notice };
    if (!hit?.c) throw new Error('No finished response is available for this message.');
    const { c, index } = hit;
    return store.transact(() => {
      const existing = store.beats.filter(({ id }) => {
        const b = store.metadata.beats[id];
        return b.chatId === c.id && b.messageIndex === index && b.bubble?.role === 'assistant' && !b.redacted && !b.deletedAt;
      });
      const match = existing.find(b => visible.includes(b.id)) ?? existing.at(-1);
      if (match) return { first: match.id, result: match.id, existing: true };
      const placement = threadPlacement(null);
      const result = displayMessage(c, index, fields => placement.insert(`[chat with π](../../π/chats/${c.id}.md)`, fields));
      store.metadata.beats[result].replyChatId = c.id;
      return { first: result, result, slot: placement.slot() };
    });
  }
  // Only the renderer knows whether the original ask still fits after the scroll.
  async function recapResponse({ id, result }) {
    const cards = await rawCards();
    const hit = await responseFor(id, cards, new Set());
    if (!hit?.c) return null;
    const { c, index } = hit;
    return store.transact(() => {
      const source = store.resolve(id).beat, reply = store.resolve(result).beat;
      if (source?.id !== id || source.redacted || source.chatId !== c.id || reply?.id !== result ||
          reply.redacted || reply.chatId !== c.id || reply.messageIndex !== index) return null;
      const pos = store.beats.findIndex(b => b.id === result), previous = store.beats[pos - 1];
      if (!previous) return null;
      const prior = store.metadata.beats[previous.id];
      if (prior.chatId === c.id && prior.bubble?.source === 'thread-recap' && !prior.redacted) return previous.id;
      const text = recapText(cards.find(t => t.chatId === c.id), c.messages[source.messageIndex]);
      return store.insertBlockAfter(previous.id, store.beat(result).text, 'bubble', {
        chatId: c.id, author: 'π', bubble: { role: 'assistant', source: 'thread-recap', text },
      });
    });
  }
  async function showThread({ threadId, visible, writingSlot }) {
    const card = (await rawCards()).find(t => t.id === threadId);
    if (!card) throw new Error('This thread is no longer open.');
    if (card.source !== undefined) {
      return store.transact(() => {
        const placement = threadPlacement(writingSlot);
        const failed = store.metadata.beats[card.source];
        const reference = '[π request](https://koopuluri.com/stream/' + card.source + ')';
        const label = failed.redacted ? 'saved request' : 'saved request: ' + card.title;
        const text = label + '\n\n' + failed.bubble.failure;
        const tail = store.beats.at(-1), previous = store.beats.at(-2);
        const bubble = previous && store.metadata.beats[previous.id].bubble;
        const atTail = tail?.id === placement.slot() && tail?.text === '' && previous?.text === reference &&
          bubble?.source === 'system-status' && bubble.text === text;
        const result = atTail ? previous.id : placement.insert(reference, {
          author: 'π', bubble: { role: 'assistant', source: 'system-status', text } });
        return { first: result, result, slot: placement.slot() };
      });
    }
    const c = await chat(card.chatId);
    if (!c) throw new Error('The conversation is unavailable.');
    const lastUser = c.messages.findLastIndex(m => m.role === 'user');
    const latest = lastResponse(c);
    const active = ['running', 'queued', 'paused'].includes(card.state);
    const index = !active && latest.ask === lastUser ? latest.index : -1;
    return store.transact(() => placeSelection(c, card, lastUser, index, writingSlot, visible ?? [], false));
  }
  async function prompt(args) {
    const { sourceBeatId:source, sourceText, text } = args;
    const beat = store.resolve(source).beat;
    if (args.bubble && (!beat || beat.text !== sourceText || beat.kind !== 'text' && !beat.requestId)) throw new Error('The submitted beat has changed.');
    if (beat?.requestId) return beat.requestId;
    const documentMatch = args.bubble && /^(?:open\s+)?(?:self\/)?((?:(?:<3|π|\$|tools)\/[^\n]+|[^\s/]+)\.(?:md|txt))$/iu.exec(text.trim());
    const filepath = documentMatch?.[1];
    if (filepath) await readWorkspaceDocument(store.root, filepath);
    let opened;
    const url = !filepath && args.bubble && routePage(text,recentPages(store,store.beats.findIndex(b => b.id === source)));
    const edit = args.bubble && /^(redact|unredact|clear) (?:beat )?(this|that|#?\d+)(?: beat)?[.!]?$/i.exec(text.trim());
    if (url || edit || filepath) {
      const link = url && /^https?:\/\/(?:www\.)?koopuluri\.com\/stream\/(\d+)\/?$/i.exec(url);
      if (link && store.resolve(Number(link[1])).status !== 'live') throw new Error('That beat is unavailable.');
      await store.transact(() => {
        if (store.beat(source)?.text !== sourceText || store.metadata.beats[source].kind !== 'text') throw new Error('The submitted beat has changed.');
        let edited, operation;
        if (edit) {
          operation = edit[1].toLowerCase();
          const before = store.beats.slice(0,store.beats.findIndex(b=>b.id===source));
          const id = /\d/.test(edit[2]) ? Number(edit[2].replace('#','')) : before.findLast(b=>b.text.trim())?.id;
          edited = store.resolve(id).beat;
          if (!edited) throw new Error('That beat is unavailable.');
        }
        Object.assign(store.metadata.beats[source],{kind:'bubble',author:'user',bubble:{role:'user',text}});
        if (filepath) opened = store.insertBlockAfter(source, '[' + filepath + '](../../' + encodeURI(filepath).replaceAll(')', '%29') + ')', 'document', { filepath });
        if (url && !link) opened = store.insertBlockAfter(source,'['+url+']('+url+')','browser',{url});
        if (edited) {
          if (operation === 'clear') store.deleteBeat(edited.id);
          else Object.assign(store.metadata.beats[edited.id],{redacted:operation === 'redact',redactedAt:operation === 'redact' ? stamp() : null});
        }
      });
      if (opened != null) send({event:'open-block',id:opened,source});
      if (link) send({event:'open-beat',id:Number(link[1])});
      return null;
    }
    const id = args.bubble ? 'beat-'+source : randomUUID();
    const context = store.snapshot();
    // The submission snapshot also permits execution after closing the editor.
    context.beats = context.beats.map(({id,text,kind,url,bubble,chatId,messageIndex,asset,redacted}) => ({id,text,kind,url,bubble,chatId,messageIndex,asset,redacted}));
    const position = context.beats.findIndex(b => b.id === source);
    const previous = position > 0 && store.metadata.beats[context.beats[position - 1].id];
    if (previous?.replyChatId && text.trim()) args = { ...args, chatId: previous.replyChatId };
    const request = { version:1,id,at:Date.now(),args,context, lastStatus:store.metadata.statusHistory?.at(-1) ?? null };
    await atomicWrite(path.join(box,'in',id+'.json'),JSON.stringify(request));
    if (beat) await store.transact(() => {
      if (store.beat(source)?.text === sourceText) Object.assign(store.metadata.beats[source],
        {kind:'bubble',author:'user',requestId:id,bubble:{role:'user',text}});
    });
    await syncMargin();
    return id;
  }
  async function state(source) {
    const beat = store.metadata.beats[source];
    if (!beat?.requestId && !beat?.chatId) return null;
    if (beat.bubble?.failure) return {id:source,phase:'done'};
    if (!beat.chatId) { waiting.add(source); return { id:source,phase:'working' }; }
    const c = await chat(beat.chatId);
    if (!c || c.displaySourceId !== source) return {id:source,phase:'done'};
    const i = c.messages.length-1;
    if (c.messages[i]?.role !== 'assistant' && c.status === 'running') waiting.add(source);
    return {event:'reply-state',id:source,chatId:c.id,messageIndex:i,
      phase:c.messages[i]?.role === 'assistant' ? 'ready' : c.status === 'running' ? 'working' : 'done'};
  }
  let syncing = false;
  const waiting = new Set();
  async function sync() {
    if (syncing) return;
    syncing = true;
    try {
      for (const file of await fs.readdir(path.join(box,'out'))) {
        if (!/^[\w-]+\.json$/.test(file)) continue;
        const result = await readJSON(path.join(box,'out',file));
        const c = result.chatId && await chat(result.chatId);
        const source = result.source;
        const id = file.slice(0,-5);
        if (source == null && !c && !result.effects?.length) {
          await fs.rename(path.join(box,'out',file),path.join(box,'applied',file));
          continue;
        }
        let opened;
        await store.transact(() => {
          if (source == null) {
            for (const effect of result.effects ?? []) {
              if (effect.kind==='chat' && !store.beats.some(b=>store.metadata.beats[b.id].chatId===effect.chatId))
                store.insertBlock('[chat with π](../../π/chats/'+effect.chatId+'.md)','chat',{chatId:effect.chatId});
            }
            if (c && !store.beats.some(b=>store.metadata.beats[b.id].chatId===c.id)) store.insertBlock('[chat with π](../../π/chats/'+c.id+'.md)','chat',{chatId:c.id});
            return;
          }
          const m = store.metadata.beats[source];
          if (!store.beat(source) || store.beat(source).text !== result.sourceText || m.appliedRequest === id) return;
          m.requestId = id;
          if (result.error) {
            m.kind = 'bubble'; m.bubble ??= {role:'user',text:result.sourceText.slice(1)};
            m.bubble.failure = result.error;
          } else {
            const i = c.messages.findIndex(m=>m.traceId===id && m.role==='user');
            if (i>=0) {
              attachMessage(store,source,c,i);
              const reply = c.messages[i+1];
              if (reply?.role === 'assistant' && reply.traceId === id && reply.source === 'archive-receipt') {
                placeMessage(store,c,i+1,source);
              }
            }
            for (const effect of result.effects ?? []) {
              if (effect.kind==='chat') store.insertBlockAfter(source,'[chat with π](../../π/chats/'+effect.chatId+'.md)','chat',{chatId:effect.chatId});
              if (effect.kind==='browser') opened = store.insertBlockAfter(source,'['+effect.url+']('+effect.url+')','browser',{url:effect.url});
              if (effect.kind==='redact' && store.beat(effect.id)) Object.assign(store.metadata.beats[effect.id],{redacted:effect.value,redactedAt:effect.value?stamp():null});
              if (effect.kind==='open-beat') send({event:'open-beat',id:effect.id});
              if (effect.kind==='remove' && store.beat(effect.id)) store.deleteBeat(effect.id);
            }
          }
          m.appliedRequest = id;
        });
        if (source != null && c && ['queued', 'running', 'paused'].includes(c.status) && c.displaySourceId !== source) handoffs.set(c.id, source);
        if (opened != null) send({event:'open-block',id:opened,source});
        if (source == null || result.effects?.some(e=>e.kind==='chat')) await expandHistoricalChats(store);
        await fs.rename(path.join(box,'out',file),path.join(box,'applied',file));
        if (source != null) waiting.add(source);
      }
      for (const source of waiting) {
        const event = await state(source);
        if (event?.phase === 'working') continue;
        waiting.delete(source);
        if (event) send({...event,event:'reply-state'});
      }
    } finally { syncing=false; }
  }
  function displayMessage(c, index, insert) {
    const fields = messageFields(c, index), message = c.messages[index], meta = store.metadata;
    const prior = message.report && meta.statusHistory?.find(h => h.chatId === c.id && h.messageIndex === index);
    const report = message.report && !prior && reportText(message.report, meta.reportedClosures ?? {});
    if (prior || report) fields.bubble.text = (prior || report).text;
    const beatId = insert(fields);
    if (report) {
      (meta.statusHistory ??= []).push({ beatId, chatId: c.id, messageIndex: index, text: report.text,
        open: message.report.open.map(({ id, title }) => ({ id, title })), closed: report.closed });
      for (const item of report.closed) (meta.reportedClosures ??= {})[item.closureId] = beatId;
    }
    const read = message.read;
    if (read && !(meta.readResults?.[read.threadId]?.chatId === read.chatId && meta.readResults[read.threadId].index >= read.index))
      (meta.readResults ??= {})[read.threadId] = read;
    return beatId;
  }
  async function deliver({chatId,after,slot,messageIndex}) {
    const c = await chat(chatId);
    if (!c || c.sourceBeatId!==after || c.displaySourceId!==after || c.messages.length-1!==messageIndex) return;
    await store.transact(() => {
      const index=store.beats.findIndex(b=>b.id===after), next=store.beats[index+1];
      if (index<0 || store.metadata.beats[after].chatId!==c.id || next?.id!==slot || next.text || !pendingReplies(store,c).includes(messageIndex)) return;
      displayMessage(c, messageIndex, fields => store.insertBlockAfter(after, '[chat with π](../../π/chats/'+c.id+'.md)', 'bubble', fields));
    });
  }
  async function control(method,args={}) {
    const id = randomUUID(), file=id+'.json';
    await atomicWrite(path.join(box,'in',file),JSON.stringify({version:1,id,at:Date.now(),method,args,context:store.snapshot()}));
    const start = Date.now();
    while (Date.now()-start<115000) {
      const result = await readJSON(path.join(box,'applied',file),null);
      if (result?.error) throw new Error(result.error);
      if (result) return result.value;
      await delay(100);
    }
    throw new Error('π has not answered yet. The request is saved.');
  }
  return { openThreads, archiveThread, showThread, responseStates, showResponse, recapResponse, syncMargin, prompt, state, sync, deliver, chat, control };
}
