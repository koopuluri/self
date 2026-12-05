import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { composeStatus, manageThreads } from '../agents/manage-threads/api.mjs';
import { Coordinator, archiveScope } from '../api.mjs';
import { StreamStore } from '../host/store.mjs';
import { hydrate, serializeThread, taskContext } from '../host/thread-session.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'stream-architecture-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = await new StreamStore(root).init();
  const agent = new Coordinator(store);
  await agent.initialized;
  agent.available = () => true;
  return { agent, store };
}
function modelReply(content, stopReason = 'stop') {
  return { role: 'assistant', api: 'openai-responses', provider: 'openai', model: 'fixture', timestamp: Date.now(),
    content, stopReason, usage: { input: 10, output: 3, cacheRead: 0, cacheWrite: 0, totalTokens: 13 } };
}
function answer(value) { return modelReply([{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]); }
async function send(agent, store, text) {
  const sourceText = '/' + text;
  const sourceBeatId = await store.append(sourceText);
  const id = await agent.prompt({ bubble: true, sourceBeatId, sourceText, text });
  return agent.chat(id);
}
async function idle(agent) {
  const end = Date.now() + 5000;
  while (agent.running.size || agent.runQueue.length) {
    assert.ok(Date.now() < end, 'work should finish');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
function useMock(agent, respond) {
  agent.catalog = { getModel: () => ({ id: 'fixture', contextWindow: 100000 }),
    streamSimple(_model, context, options) {
      return { async *[Symbol.asyncIterator]() {}, result: () => respond(context, options.signal) };
    } };
}
function route(data, action, threadId) {
  return answer({ action, threadId, title: data.message, tier: 'medium', beatIds: data.beats.slice(-1).map(b => b.id) });
}
function organize(data) {
  return answer({ title: data.task.title, human_context: data.exchange.at(-1)?.text, summary: data.outcome.answer || 'Reading', nextAction: 'read the result', disposition: 'read' });
}

test('router selects an open thread across writing beats; organizer holds the result through restart', async t => {
  const { agent, store } = await fixture(t);
  useMock(agent, context => {
    if (context.systemPrompt.includes('name: process-message')) {
      const data = JSON.parse(context.messages[0].content);
      return route(data, data.threads.length ? 'resume' : 'new', data.threads[0]?.id);
    }
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
    return answer('Scroll fix staged.');
  });
  const chat = await send(agent, store, 'fix scrolling');
  await idle(agent);
  await store.append('coffee');
  const second = await send(agent, store, 'explain the scroll fix');
  await idle(agent);
  assert.equal(chat.threadId, second.threadId);
  const updated = await agent.thread(chat.threadId);
  assert.equal(updated.human_context, 'explain the scroll fix');
  assert.ok(updated.humanContextTraceId);
  const reopened = new Coordinator(store);
  await reopened.initialized;
  reopened.available = () => false;
  await send(reopened, store, '');
  await send(reopened, store, '1');
  assert.equal(store.snapshot().beats.at(-2).bubble.text, 'Scroll fix staged.');
  const events = (await fs.readFile(path.join(store.pi, 'logs/events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(events.some(e => e.action === 'resume' && e.targetThreadId === chat.threadId));
  assert.ok(events.some(e => e.function === 'update-thread' && e.affectedThreadIds.includes(chat.threadId)));
  const calls = (await fs.readFile(path.join(store.pi, 'logs/model-calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(calls.map(c => c.function), ['process-message','run-thread','update-thread','process-message','run-thread','update-thread']);
  assert.ok(calls.every(c => c.traceId && !('request' in c) && !('response' in c) && !('requestBodies' in c)));
});

test('a follow-up to a just-read result keeps its thread open with the earlier answer', async t => {
  const { agent, store } = await fixture(t);
  let target, continuation;
  useMock(agent, context => {
    if (context.systemPrompt.includes('name: process-message')) {
      const data = JSON.parse(context.messages[0].content);
      if (!target) return route(data, 'new');
      assert.equal(data.lastStatus.open[0].id, data.threads[0].id);
      return route(data, data.message === '1' ? 'result' : 'follow-up', data.lastStatus.open[0].id);
    }
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
    if (!target) return answer('1. keep the original words');
    continuation = context.messages;
    return answer('revised list');
  });
  const first = await send(agent, store, 'list principles');
  await idle(agent);
  target = first.threadId;
  await send(agent, store, '');
  await send(agent, store, '1');
  assert.equal((await agent.thread(target)).lifecycle, 'open');
  const next = await send(agent, store, 'revise that list using my words');
  await idle(agent);
  assert.equal(next.id, first.id);
  assert.equal((await agent.thread(target)).lifecycle, 'open');
  assert.ok(continuation.some(m => m.role === 'assistant' && m.content.some(b => b.text === '1. keep the original words')));
  assert.equal(continuation.at(-1).content, 'revise that list using my words');
});

test('a malformed resume target is retried before any work is dispatched', async t => {
  const { agent, store } = await fixture(t);
  let attempts = 0, executions = 0;
  useMock(agent, context => {
    if (context.systemPrompt.includes('name: process-message')) {
      const data = JSON.parse(context.messages[0].content);
      if (!data.threads.length) return route(data, 'new');
      assert.equal(data.threads[0].id, 't1');
      if (data.message === 'stop that task') { attempts++; return route(data, 'abort', 'missing'); }
      return route(data, 'resume', ++attempts === 1 ? 'f652ea-9a53-4569-8b76-ecf2044262a0' : data.threads[0].id);
    }
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
    executions++;
    return answer('done');
  });
  const first = await send(agent, store, 'choose a training task');
  await idle(agent);
  const resumed = await send(agent, store, 'which data can we use?');
  await idle(agent);
  assert.equal(resumed.id, first.id);
  assert.equal(attempts, 2);
  assert.equal(executions, 2);
  await assert.rejects(send(agent, store, 'stop that task'), /two attempts.*eligible target thread/);
  assert.equal(attempts, 4);
  assert.equal((await agent.thread(first.threadId)).status, 'idle');
});

test('a retry below a recalled routing error uses the failed request and its original context', async t => {
  const { agent, store } = await fixture(t);
  await store.append('training examples');
  const original = await store.append('/choose a training example');
  const failure = 'Routing stopped. Your message is saved in the stream. π returned an invalid routing decision.';
  await store.transact(() => {
    Object.assign(store.metadata.beats[original], {kind:'bubble', bubble:{role:'user', text:'choose a training example', failure}});
  });
  await store.append('unrelated posting question');
  await store.transact(() => store.insertBlock('[π request](https://koopuluri.com/stream/' + original + ')', 'bubble', {
    author:'π', bubble:{role:'assistant', source:'system-status', text:failure} }));
  let attempts = 0;
  useMock(agent, context => {
    if (context.systemPrompt.includes('name: process-message')) {
      const data = JSON.parse(context.messages[0].content);
      assert.equal(data.message, 'choose a training example');
      assert.equal(data.beats.at(-1).text, 'training examples');
      return ++attempts === 1 ? answer('bad JSON') : answer({action:'new'});
    }
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
    assert.equal(context.messages.at(-1).content, 'choose a training example');
    return answer('training result');
  });
  const chat = await send(agent, store, 'try again plz');
  await idle(agent);
  assert.equal(attempts, 2);
  assert.equal(chat.messages.find(m => m.role === 'user').text, 'try again plz');
  assert.equal(chat.messages.at(-1).text, 'training result');
});

test('each call reads fresh workspace guidance before its own system instructions', async t => {
  const { agent, store } = await fixture(t);
  agent.instructionsFile = path.join(store.root, 'AGENTS.md');
  const seen = [];
  const guidance = n => 'test workspace revision ' + n;
  await fs.writeFile(agent.instructionsFile, guidance(0));
  useMock(agent, async context => {
    const prompt = context.systemPrompt;
    assert.ok(prompt.includes(guidance(seen.length) + '\n\nInstructions for this call:\n'));
    assert.ok(!JSON.stringify(context.messages).includes('test workspace revision'));
    await fs.writeFile(agent.instructionsFile, guidance(seen.length + 1));
    if (prompt.includes('name: process-message')) {
      seen.push('route');
      return route(JSON.parse(context.messages[0].content), 'new', null);
    }
    if (prompt.includes('name: update-thread')) {
      seen.push('organize');
      return organize(JSON.parse(context.messages[0].content));
    }
    seen.push('reply');
    return answer('done');
  });
  await send(agent, store, 'test shared instructions');
  await idle(agent);
  assert.deepEqual(seen, ['route', 'reply', 'organize']);
});

test('steering reaches the next model call and follow-up waits for the tool loop to finish', async t => {
  const { agent, store } = await fixture(t);
  const first = Promise.withResolvers(), release = Promise.withResolvers();
  const turns = [];
  useMock(agent, async context => {
    if (context.systemPrompt.includes('name: process-message')) {
      const data = JSON.parse(context.messages[0].content);
      const action = data.message.startsWith('after') ? 'follow-up' : data.threads.length ? 'steer' : 'new';
      return route(data, action, data.threads[0]?.id);
    }
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
    turns.push(context.messages.filter(m => m.role === 'user').map(m => m.content));
    if (turns.length === 1) {
      first.resolve(); await release.promise;
      return modelReply([{ type: 'toolCall', id: 'read', name: 'read_beat', arguments: { id: 0 } }], 'toolUse');
    }
    return answer('Done');
  });
  await send(agent, store, 'fix scrolling');
  await first.promise;
  await send(agent, store, 'keep the previous beat visible');
  await send(agent, store, 'after that explain the fix');
  release.resolve();
  await idle(agent);
  assert.deepEqual(turns.map(turn => turn.at(-1)), ['fix scrolling', 'keep the previous beat visible', 'after that explain the fix']);
});

test('natural language references use the delivered order across new tasks, drafts and restart', async t => {
  const { agent, store } = await fixture(t);
  const routed = [];
  const mock = a => {
    a.available = () => true;
    useMock(a, context => {
      if (context.systemPrompt.includes('name: process-message')) {
        const d = JSON.parse(context.messages[0].content);
        routed.push(d);
        if (['the first one please', 'show me 1', '1'].includes(d.message)) return route(d, 'result', ['1', 'show me 1'].includes(d.message) ? d.threads[0]?.id : d.lastStatus.open[0].id);
        if (d.message === 'where are we at?') return route(d, 'check-in');
        if (d.message === 'what did the last two updates say?') return answer({ action: 'status-history', count: 2, title: '', tier: 'easy', beatIds: [] });
        return route(d, 'new');
      }
      if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
      return answer('lesson for ' + context.messages.at(-1).content);
    });
  };
  mock(agent);
  await send(agent, store, 'botany'); await idle(agent);
  await send(agent, store, 'astronomy'); await idle(agent);
  await store.append('still writing');
  assert.equal(store.snapshot().beats.filter(b => b.bubble?.role === 'assistant').length, 0);
  await send(agent, store, 'where are we at?');
  const status = store.snapshot().beats.at(-2).bubble.text;
  assert.equal(status, '1. astronomy (read the result)\n2. botany (read the result)');
  await send(agent, store, 'algebra'); await idle(agent);
  const source = await store.append('/'), slot = store.beats.at(-1).id;
  const draft = await agent.prompt({ bubble: true, text: '', sourceText: '/', sourceBeatId: source, slot });
  await Promise.all(agent.displays);
  await store.edit([{ id: slot, before: '', text: 'keep writing' }]);
  await agent.deliver(draft, source, slot);
  assert.equal(store.metadata.statusHistory.length, 1);
  const reopened = new Coordinator(store); await reopened.initialized; mock(reopened);
  for (const text of ['the first one please','1','show me 1']) {
    await send(reopened, store, text);
    assert.equal(store.snapshot().beats.at(-2).bubble.text, 'lesson for astronomy');
  }
  await send(reopened, store, '');
  assert.match(store.snapshot().beats.at(-2).bubble.text, /2\. astronomy/);
  await send(reopened, store, '');
  assert.equal(store.snapshot().beats.at(-2).bubble.text, '1. algebra (read the result)\n2. astronomy (read the result)\n3. botany (read the result)');
  await send(reopened, store, 'what did the last two updates say?');
  assert.equal(store.snapshot().beats.at(-2).bubble.text, store.metadata.statusHistory.slice(-2).reverse().map(r => r.text).join('\n\n—\n\n'));
  assert.ok(routed.every(d => d.message !== ''));
  assert.equal(store.metadata.statusHistory.length, 3);
});

test('an open pre-routing thread can be read without rewriting its historical transcript', async t => {
  const { agent, store } = await fixture(t);
  const thread = { id: 'legacy-thread', title: 'Links', status: 'idle', lifecycle: 'open', messages: [] };
  const chat = agent.newChat(thread);
  chat.messages = [{ role: 'user', text: 'beat links?' }, { role: 'assistant', text: 'An old answer.' }];
  await agent.saveThread(thread); await agent.saveChat(chat);
  const file = path.join(store.pi, 'chats', chat.id + '.md'), before = await fs.readFile(file, 'utf8');
  agent.available = () => false;
  await send(agent, store, '');
  assert.match(store.snapshot().beats.at(-2).bubble.text, /1. Links/);
  await send(agent, store, '1');
  assert.equal(store.snapshot().beats.at(-2).bubble.text, 'An old answer.');
  assert.equal(await fs.readFile(file, 'utf8'), before);
});

test('Pi compaction survives a JSON round trip and preserves tool evidence in the session', async t => {
  const { agent, store } = await fixture(t);
  const user = content => ({ role: 'user', content, timestamp: Date.now() });
  const thread = { id: 'round-trip', title: 'Scrolling', status: 'idle', messages: [
    user('fix scrolling ' + 'older text '.repeat(1800)), answer('Inspecting'),
    user('run checks'), modelReply([{ type: 'toolCall', id: 'check', name: 'run_check', arguments: { check: 'test' } }], 'toolUse'),
    { role: 'toolResult', toolCallId: 'check', toolName: 'run_check', content: [{ type: 'text', text: '33 passed' }], timestamp: Date.now(), isError: false },
    answer('Tests passed.'), user('what remains?')] };
  await agent.saveThread(thread);
  const model = { id: 'fixture', api: 'openai-responses', provider: 'openai', contextWindow: 4200, maxTokens: 1024 };
  let count = 0;
  const call = async (_context, fn) => { assert.equal(fn, 'compact-thread'); count++; return answer('Fix staged. Tests passed. Visual check pending.'); };
  await taskContext(agent, thread, model, {}, 'π', [], new AbortController().signal, call, true);
  assert.ok(count);
  const raw = JSON.parse(await fs.readFile(path.join(store.pi, 'threads/round-trip.json'), 'utf8'));
  assert.equal(raw.status, 'open');
  assert.ok(raw.session.some(e => e.type === 'compaction'));
  assert.ok(raw.session.some(e => e.message?.toolCallId === 'check'));
  const restored = hydrate(raw);
  restored.messages.push(user('promote that'));
  const ctx = await taskContext(agent, restored, { ...model, contextWindow: 128000 }, {}, 'π', [], new AbortController().signal, call);
  assert.match(JSON.stringify(ctx.messages), /Visual check pending/);
  assert.doesNotMatch(JSON.stringify(ctx.messages), /older text older text/);
  assert.equal(ctx.messages.at(-1).content, 'promote that');
  assert.equal(serializeThread(restored, store.root).session[0].id, 'round-trip');
});

test('a routed cancellation stops its target and leaves a second task independent', async t => {
  const { agent, store } = await fixture(t);
  const started = Promise.withResolvers();
  useMock(agent, async (context, signal) => {
    if (context.systemPrompt.includes('name: process-message')) {
      const data = JSON.parse(context.messages[0].content);
      const target = data.threads.find(item => item.title === 'long task');
      return route(data, data.message === 'stop the long task' ? 'abort' : 'new', target?.id);
    }
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content), 'now');
    if (context.messages.at(-1).content === 'long task') {
      started.resolve();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      signal.throwIfAborted();
    }
    return answer('Second task complete');
  });
  const first = await send(agent, store, 'long task');
  await started.promise;
  const second = await send(agent, store, 'second task');
  const stopped = await send(agent, store, 'stop the long task');
  await idle(agent);
  assert.equal(stopped.threadId, first.threadId);
  assert.equal((await agent.thread(first.threadId)).status, 'stopped');
  assert.equal((await agent.thread(second.threadId)).status, 'idle');
  assert.ok(!store.snapshot().beats.some(b => b.bubble?.text === 'Second task complete'));
});

test('a completed action stays open across concurrent status deliveries', async t => {
  const { agent, store } = await fixture(t);
  useMock(agent, context => {
    if (context.systemPrompt.includes('name: process-message')) return route(JSON.parse(context.messages[0].content), 'new');
    if (context.systemPrompt.includes('name: update-thread')) return answer({ title: 'filed receipt', summary: 'filed', nextAction: '', disposition: 'closed' });
    return answer('filed');
  });
  await send(agent, store, 'file receipt'); await idle(agent);
  const request = async () => {
    const after = await store.append('/'), slot = store.beats.at(-1).id;
    const id = await agent.prompt({ text: '', sourceText: '/', sourceBeatId: after, slot, bubble: true });
    await Promise.all(agent.displays);
    return () => agent.deliver(id, after, slot);
  };
  const first = await request();
  // Reserve a new writing beat after the first slot before requesting again.
  await store.complete(store.beats.at(-1).id);
  const second = await request();
  await Promise.all([first(), second()]);
  assert.deepEqual(store.metadata.statusHistory.map(r => r.closed.length), [0, 0]);
  assert.ok(store.metadata.statusHistory.every(r => r.open.some(t => t.title === 'filed receipt')));
});

test('a task can use the account home, Git metadata and network outside self', { skip: process.platform !== 'darwin' }, async t => {
  const { agent, store } = await fixture(t);
  const elsewhere = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-shell-repo-'));
  t.after(() => fs.rm(elsewhere, { recursive: true, force: true }));
  const server = http.createServer((_req, res) => res.end('connected'));
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  let executed = false;
  useMock(agent, context => {
    if (context.systemPrompt.includes('name: process-message')) return route(JSON.parse(context.messages[0].content), 'new');
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
    if (!executed) {
      executed = true;
      const command = 'git init -q && git rev-parse --git-dir && echo "$HOME" && curl -fsS http://127.0.0.1:' + server.address().port;
      return modelReply([{ type: 'toolCall', id: 'shell', name: 'run_shell', arguments: { command, cwd: elsewhere } }], 'toolUse');
    }
    return answer('done');
  });
  const task = await send(agent, store, 'check the fixture');
  await idle(agent);
  const thread = await agent.thread(task.threadId);
  assert.equal(thread.status, 'idle');
  const result = thread.messages.find(m => m.toolCallId === 'shell' && m.role === 'toolResult');
  const shell = JSON.parse(result.content[0].text);
  assert.equal(shell.exitCode, 0, shell.output);
  assert.equal(shell.output.trim(), ['.git', os.homedir(), 'connected'].join('\n'));
  assert.ok((await fs.stat(path.join(elsewhere, '.git', 'HEAD'))).isFile());
});

test('a large tool result triggers SDK compaction mid-run; restart resumes without repeating the tool', async t => {
  const { agent, store } = await fixture(t);
  await fs.writeFile(path.join(store.root, 'report.txt'), 'passed '.repeat(8000));
  const small = { id: 'fixture', provider: 'openai', api: 'openai-responses', contextWindow: 11000, maxTokens: 2048 };
  let reads = 0, summaries = 0;
  const configure = a => {
    a.available = () => true;
    useMock(a, context => {
      if (context.systemPrompt?.includes('name: process-message')) {
        const data = JSON.parse(context.messages[0].content);
        return route(data, data.threads.length ? 'resume' : 'new', data.threads[0]?.id);
      }
      if (context.systemPrompt?.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
      if (!context.tools?.length) { summaries++; return answer('Read report.txt. Checks passed.'); }
      if (!reads) {
        reads++;
        return modelReply([{ type: 'toolCall', id: 'read-report', name: 'read_file', arguments: { path: 'report.txt' } }], 'toolUse');
      }
      assert.ok(JSON.stringify(context.messages).length < small.contextWindow * 4);
      return answer('Checks passed.');
    });
    a.catalog.getModel = () => small;
  };
  configure(agent);
  const first = await send(agent, store, 'read report.txt and report back');
  await idle(agent);
  assert.equal(first.status, 'idle');
  assert.ok(summaries > 0, JSON.stringify((await agent.thread(first.threadId)).messages.filter(m => m.role === 'toolResult').map(m => [m.isError, m.content[0].text.slice(0,90)])));
  const reopened = new Coordinator(store);
  await reopened.initialized;
  configure(reopened);
  const next = await send(reopened, store, 'what did the check find?');
  await idle(reopened);
  assert.equal(next.threadId, first.threadId);
  assert.equal(next.messages.at(-1).text, 'Checks passed.');
  const raw = JSON.parse(await fs.readFile(path.join(store.pi, 'threads', first.threadId + '.json')));
  assert.ok(raw.session.some(e => e.type === 'compaction'));
  assert.equal(raw.session.filter(e => e.message?.toolName === 'read_file').length, 1);
});

test('margin order follows last edit even with a stale ranking and previously delivered status', async t => {
  const { agent, store } = await fixture(t);
  const older = { id: 'a', title: 'answer needed', status: 'waiting_for_you', messages: [] };
  const newer = { id: 'z', title: 'finished', status: 'idle', messages: [] };
  for (const thread of [older, newer]) await agent.saveThread(thread);
  older.updatedAt = '2026-01-01T00:00:00.000Z';
  newer.updatedAt = '2026-01-02T00:00:00.000Z';
  const stale = [{ id: older.id }, { id: newer.id }];
  await fs.writeFile(path.join(store.pi, '.runtime/status-ranking.json'), JSON.stringify({ ranking: stale }));
  store.metadata.statusHistory = [{ open: stale }];
  const ids = async () => (await composeStatus(agent)).open.map(row => row.id);
  assert.deepEqual(await ids(), ['z', 'a']);
  older.title = 'revised question';
  await agent.saveThread(older);
  assert.deepEqual(await ids(), ['a', 'z']);
});

test('a check-in reads live cards without a model call while intake is blocked', async t => {
  const { agent, store } = await fixture(t);
  const thread = { id: 'example', title: 'one task', status: 'idle', lifecycle: 'open', messages: [] };
  const chat = agent.newChat(thread);
  await agent.saveChat(chat);
  await agent.saveThread(thread);
  const release = Promise.withResolvers();
  let calls = 0;
  useMock(agent, () => { calls++; throw new Error('unexpected model call'); });
  agent.intake = release.promise;
  try {
    thread.status = 'waiting_for_you';
    thread.question = 'which day?';
    await agent.saveThread(thread);
    const check = await send(agent, store, '');
    assert.equal(check.messages.at(-1).text, '1. one task (which day?)');
    assert.equal(calls, 0);
  } finally { release.resolve(); }
  assert.equal((await send(agent, store, 'status')).messages.at(-1).text, '1. one task (which day?)');
  const click = { at: '2026-11-25T00:45:02.769Z', runStateAtClick: 'waiting_for_you', focusedBeatId: 0 };
  assert.deepEqual(await agent.archiveThreads([thread.id], click), [thread.id]);
  assert.deepEqual(await agent.archiveThreads([thread.id], click), []);
  const saved = JSON.parse(await fs.readFile(path.join(store.pi, 'threads', thread.id + '.json'), 'utf8'));
  assert.equal(saved.status, 'archived');
  assert.deepEqual(saved.session.filter(e => e.customType === 'thread.archived').map(e => e.data),
    [{ ...click, threadId: thread.id, actor: 'writer', source: 'left-pane', action: 'archive', stoppedRun: false }]);
  assert.equal((await send(agent, store, '')).messages.at(-1).text, 'nothing open or newly closed.');
  assert.equal((await agent.chat(chat.id)).id, chat.id);
  assert.equal(calls, 0);
});

test('a close command archives the referenced chat and confirms it inline without routing or creating a thread', async t => {
  const { agent, store } = await fixture(t);
  useMock(agent, context => context.systemPrompt.includes('name: process-message')
    ? route(JSON.parse(context.messages[0].content), 'new')
    : context.systemPrompt.includes('name: update-thread') ? organize(JSON.parse(context.messages[0].content)) : answer('done'));
  const target = await send(agent, store, 'fix scrolling'); await idle(agent);
  const other = await send(agent, store, 'change spacing'); await idle(agent);
  await store.transact(() => store.insertBlock(`[chat with π](../../π/chats/${target.id}.md)`, 'bubble', {bubble:{role:'assistant',text:'done'}}));
  const before = target.messages.length;
  agent.route = () => assert.fail('must not route');
  assert.equal((await send(agent, store, 'archive')).id, target.id);
  assert.equal(target.messages.length, before + 2);
  const command = target.messages.at(-2), receipt = target.messages.at(-1);
  assert.equal(receipt.text, 'archived: ' + (await agent.thread(target.threadId)).title);
  const rows = store.snapshot().beats;
  assert.equal(rows[rows.findIndex(b => b.id === command.sourceBeatId) + 1].bubble.text, receipt.text);
  assert.equal(receipt.role, 'assistant');
  assert.equal(agent.replyState(target).phase, 'done');
  assert.equal((await agent.thread(other.threadId)).lifecycle, 'open');
  assert.equal((await agent.threads()).length, 2);
  const saved = JSON.parse(await fs.readFile(path.join(store.pi, 'threads', target.threadId + '.json')));
  assert.equal(saved.status, 'archived');
  assert.equal(saved.session.find(e => e.customType === 'thread.archived').data.source, 'stream-command');
});


test('archive commands accept conversational variants but not discussion or other targets', () => {
  for (const verb of ['archive', 'close']) {
    for (const target of ['', ' thread', ' this thread', ' the current chat', ' conversation', ' it', ' that one']) {
      assert.equal(archiveScope(verb + target), 'one', verb + target);
    }
  }
  for (const verb of ['archive', 'close', 'close out']) {
    for (const target of ['all', 'all threads', 'all open chats', 'all of my conversations', 'all of them',
      'them all', 'every thread', 'every single open chat']) {
      assert.equal(archiveScope(`please ${verb} ${target}!`), 'all');
    }
  }
  for (const text of ['OK, please CLOSE this THREAD!', 'could you please archive it for me?',
    'close / archive this thread', 'let’s close out the conversation', 'archive, thanks.']) assert.equal(archiveScope(text), 'one', text);
  for (const text of ['do not close', 'how do I archive this thread?', '“archive”', 'close all threads except this one', 'add an archive all command', 'close all tabs',
    'close the other chat', 'close the window', 'archive thread after replying', 'can you archive it later?',
    'is close / archive thread a specific keyword match?']) assert.equal(archiveScope(text), null, text);
});


test('archive all needs no selected chat and confirms only newly archived titles, even on repeat', async t => {
  const { agent, store } = await fixture(t);
  agent.route = () => assert.fail('must not route');
  for (const [id, title, lifecycle] of [['first', 'First Draft', 'open'], ['second', 'Second Draft', 'open'], ['old', 'Old Draft', 'archived']]) {
    const thread = { id, title, lifecycle, status: 'waiting_for_you', messages: [] };
    await agent.saveChat(agent.newChat(thread));
    await agent.saveThread(thread);
  }
  const receipt = await send(agent, store, 'close all threads');
  const message = receipt.messages.at(-1);
  assert.deepEqual(message.text.split('\n').sort(), ['archived:', '- First Draft', '- Second Draft'].sort());
  const rows = store.snapshot().beats;
  assert.equal(rows[rows.findIndex(b => b.id === receipt.messages[0].sourceBeatId) + 1].bubble.text, message.text);
  assert.equal(message.source, 'archive-receipt');
  const repeat = await send(agent, store, 'archive all');
  assert.equal(repeat.messages.at(-1).text, 'no open threads to archive.');
  assert.ok((await agent.threads()).every(t => t.lifecycle === 'archived'));
});

test('archive and close all protect running and queued jobs and archive only idle threads', async t => {
  const { agent, store } = await fixture(t);
  const started = [], bothRunning = Promise.withResolvers();
  useMock(agent, async (context, signal) => {
    if (context.systemPrompt.includes('name: process-message')) return route(JSON.parse(context.messages[0].content), 'new');
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
    started.push(context.messages.at(-1).content);
    if (started.length === 2) bothRunning.resolve();
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    signal.throwIfAborted();
  });
  const titles = ['long task A', 'long task B', 'queued task C'];
  for (const title of titles) await send(agent, store, title);
  await bothRunning.promise;
  assert.equal(agent.runQueue.length, 1);
  const jobs = [...agent.jobs.values()];
  try {
    const chat = jobs[0].chat, count = chat.messages.length;
    const source = await store.append('/archive');
    const id = await agent.prompt({ bubble: true, chatId: chat.id, text: 'archive', sourceText: '/archive', sourceBeatId: source });
    assert.match((await agent.chat(id)).messages.at(-1).text, /is active.*didn’t archive.*stop/);
    assert.equal(chat.messages.length, count);
    const inactive = { id: 'idle', title: 'finished draft', lifecycle: 'open', status: 'idle', messages: [] };
    await agent.saveChat(agent.newChat(inactive)); await agent.saveThread(inactive);
    const receipt = await send(agent, store, 'close all');
    const [archived, skipped] = receipt.messages.at(-1).text.split('\n\n');
    assert.equal(archived, 'archived:\n- finished draft');
    assert.deepEqual(skipped.split('\n').slice(1).sort(), titles.map(title => '- ' + title));
    assert.ok(jobs.every(j => !j.controller.signal.aborted && j.thread.lifecycle === 'open'));
    assert.equal(agent.runQueue.length, 1);
    assert.equal(inactive.lifecycle, 'archived');
  } finally {
    await Promise.all(jobs.map(j => agent.stop(j.chat.id)));
    await idle(agent);
  }
  assert.ok(jobs.every(j => j.thread.lifecycle === 'open'));
});

test('credentials in tool output stay out of model requests, saved threads and call logs', async t => {
  const {agent, store} = await fixture(t);
  const bearer = 'A'.repeat(20) + 'sample12%3D' + 'abcdef123'.repeat(5);
  const secret = 'Example123456789'.repeat(3);
  agent.execute = async () => ({page: 'Client Secret\n  - paragraph [ref=e17]: '+secret+'\n'+bearer});
  let calls = 0;
  useMock(agent, context => {
    const serialized = JSON.stringify(context);
    assert.ok(!serialized.includes(secret) && !serialized.includes(bearer));
    if (context.systemPrompt.includes('name: process-message')) return route(JSON.parse(context.messages[0].content), 'new');
    if (context.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(context.messages[0].content));
    if (++calls === 1) return modelReply([{type:'toolCall', id:'fixture-read', name:'browser_use', arguments:{action:'read'}}], 'toolUse');
    assert.match(serialized, /\[redacted\]/);
    return answer('done');
  });
  const chat = await send(agent, store, 'check the fixture');
  await idle(agent);
  assert.equal(calls, 2);
  for (const file of [path.join('threads', chat.threadId+'.json'),path.join('logs','model-calls.jsonl')]) {
    const contents = await fs.readFile(path.join(store.pi,file),'utf8');
    assert.ok(!contents.includes(secret) && !contents.includes(bearer));
  }
});

test('primary interface answers and launches a scoped prerequisite; only a completed result wakes the decision',async t=>{
 const {agent,store}=await fixture(t);const release=Promise.withResolvers();let woke=0,work=0;
 await agent.updateConfig(c=>({...c,tiers:{openai:{hard:{model:'hard-fixture',reasoning:'high'}}}}));
 useMock(agent,async ctx=>{
   if(ctx.systemPrompt.includes('name: process-message')){
     const d=JSON.parse(ctx.messages[0].content);
     if(d.completion){assert.equal(d.completion.state,'idle');assert.equal(d.completion.result,'directory verified');woke++;return answer({action:'reply',text:'the check passed.'});}
     if(!d.receipts.length)return answer({action:'manage',op:'create',title:'check directory'});
     if(d.receipts.length===1)return answer({action:'manage',op:'launch',threadId:d.receipts[0].receipt.created,note:'verify directory only',wake:'is the directory ready?'});
     assert.equal(d.receipts[1].receipt.state,'queued');return answer({action:'reply',text:'checking the directory.'});
   }
   if(ctx.systemPrompt.includes('name: update-thread'))return organize(JSON.parse(ctx.messages[0].content));
   work++;await release.promise;return answer('directory verified');
 });
 const c=await send(agent,store,'check the directory and tell me whether we can proceed');assert.equal(c.messages.at(-1).text,'checking the directory.');assert.equal(woke,0);
 release.resolve();await idle(agent);assert.equal(work,1);assert.equal(woke,1);
 const calls=(await fs.readFile(path.join(store.pi,'logs/model-calls.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);assert.ok(calls.filter(c=>c.function==='process-message').every(c=>c.requestedModel==='hard-fixture'));
});

test('the primary interface can inspect a blocked tool without interrupting it or reading raw execution data', async t => {
  const {agent, store} = await fixture(t);
  const toolEntered = Promise.withResolvers(), releaseTool = Promise.withResolvers();
  const modelEntered = Promise.withResolvers(), releaseModel = Promise.withResolvers();
  let taskCalls = 0, target, snapshot;
  agent.execute = async name => {
    assert.equal(name, 'run_shell');
    toolEntered.resolve();
    await releaseTool.promise;
    return {exitCode: 19, output: 'private-output-marker'};
  };
  useMock(agent, async ctx => {
    if (ctx.systemPrompt.includes('name: process-message')) {
      const data = JSON.parse(ctx.messages[0].content);
      if (data.message === 'start a fixture') return route(data, 'new');
      if (!data.receipts.length) return answer({action:'manage', op:'read', threadId:data.threads.find(t => t.title === 'start a fixture').id});
      snapshot = data.receipts[0].receipt.execution;
      assert.doesNotMatch(JSON.stringify(data.receipts), /private-(output|command)-marker/);
      return answer({action:'reply', text:'i checked the worker.'});
    }
    if (ctx.systemPrompt.includes('name: update-thread')) return organize(JSON.parse(ctx.messages[0].content));
    if (++taskCalls === 1) return modelReply([{type:'toolCall', id:'call', name:'run_shell', arguments:{command:'node --test tests/private-command-marker.mjs', cwd:'.'}}], 'toolUse');
    modelEntered.resolve(); await releaseModel.promise; return answer('fixture finished');
  });
  try {
    target = await send(agent, store, 'start a fixture'); await toolEntered.promise;
    const thread = await agent.thread(target.threadId);
    const before = thread.updatedAt;
    await send(agent, store, 'what is it doing?');
    assert.equal(thread.updatedAt, before); assert.equal(thread.inbox?.length ?? 0, 0);
    assert.equal(snapshot.current.action, 'shell test command');
    assert.ok(Date.parse(snapshot.current.since) <= Date.parse(snapshot.asOf));
    assert.equal(snapshot.lastObserved.event, 'started'); assert.equal(snapshot.wait, null);
    assert.equal(snapshot.lastToolResult, null);
    releaseTool.resolve(); await modelEntered.promise;
    await send(agent, store, 'what is it doing now?');
    assert.equal(snapshot.current.action, 'task model call');
    assert.equal(snapshot.lastToolResult.action, 'shell test command');
    assert.equal(snapshot.lastToolResult.exitCode, 19);
    assert.ok(Date.parse(snapshot.lastToolResult.at) <= Date.parse(snapshot.asOf));
    assert.equal(taskCalls, 2);
  } finally { releaseTool.resolve(); releaseModel.resolve(); await idle(agent); }
  const after = await manageThreads(agent, {op:'read'}, {source:target.threadId});
  assert.equal(after.execution.current, null); assert.equal(after.execution.wait, null);
  assert.equal(after.execution.lastToolResult.exitCode, 19);
});
