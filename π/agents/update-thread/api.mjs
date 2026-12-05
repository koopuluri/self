import {judgment,eventLog} from '../../judgment.mjs';

function indexEntry(thread) {
  return { id: thread.id, title: thread.title, summary: thread.summary ?? '', state: thread.status,
    sourceBeatId: thread.sourceBeatId, queued: thread.inbox?.map(q => q.message.content) };
}

// Only this task's compact card can change. There is no delivery decision here.
export async function organizeThreads(agent, job, outcome) {
  const { thread } = job;
  const link = { traceId: job.traceId, triggerThreadId: thread.id, triggerCallId: job.taskCallId };
  const messages = job.chat.messages;
  const ask = messages.findLastIndex(m => m.role === 'user' && m.traceId === job.traceId);
  const exchange = ask < 0 ? [] : messages.slice(Math.max(0, ask - 4), ask + 1)
    .map(({ role, text }) => ({ role, text: text.slice(0, 6000) }));
  const card = await judgment(agent, 'update-thread', job.config, { task: indexEntry(thread),
    previous_human_context: thread.human_context ?? '', exchange,
    context: (thread.context ?? []).slice(-5).map(({ text }) => text?.slice(0, 2400)), outcome },
    '{"title":string,"summary":string,"human_context":string,"nextAction":string}', link, job.controller.signal);
  if (![card.title, card.summary, card.nextAction].every(v => typeof v === 'string')) throw new Error('Invalid thread card');
  job.controller.signal.throwIfAborted();
  if (thread.inbox?.length) return;
  thread.title = card.title.trim() || thread.title;
  thread.summary = card.summary;
  if (ask >= 0 && typeof card.human_context === 'string' && card.human_context.trim()) {
    thread.human_context = card.human_context.trim();
    thread.humanContextTraceId = job.traceId;
  }
  thread.nextAction = card.nextAction;
  await agent.saveThread(thread);
  await eventLog(agent, { ...link, function: 'update-thread', affectedThreadIds: [thread.id] });
}
