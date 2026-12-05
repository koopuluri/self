import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectExecution, duringStep, shellKind} from '../agents/manage-threads/execution.mjs';

const now = Date.UTC(2026, 11, 4);
function fixture(status) {
  const thread = {id:'t',chatId:'c',status};
  const job = {thread, controller:new AbortController()};
  const agent = {jobs:new Map(), running:new Set(), runQueue:[]};
  return {agent, thread, job, snapshot:()=>inspectExecution(agent,thread,now)};
}

test('a missing job and a stale tool receipt never confirm current work or a blocker', () => {
  const {agent,thread,job,snapshot} = fixture('running');
  thread.inbox = [{action:'steer'}]; thread.question = 'old question';
  thread.wake = {condition:'check the tests'};
  assert.equal(snapshot().lastObserved, null);
  thread.progress = {tool:'run_shell',at:new Date(now - 600000).toISOString(),failed:false,output:'secret'};
  for (const state of ['running','queued','paused','interrupted','stopped','idle']) {
    thread.status = state;
    assert.deepEqual(snapshot().lastObserved, {action:'shell call', event:'tool result recorded', at:thread.progress.at, stale:true});
    assert.equal(snapshot().current, null); assert.equal(snapshot().wait, null);
  }
  thread.status = 'running'; agent.running.add('t'); agent.jobs.set('c',job);
  // Even active scheduler membership does not establish a specific step.
  assert.equal(snapshot().current, null); assert.equal(snapshot().wait, null);
  thread.progress.at = 'invalid'; assert.equal(snapshot().lastObserved, null);
});

test('wait reasons require evidence for the exact thread and current scheduler state', () => {
  const {agent,thread,job,snapshot} = fixture('queued');
  agent.jobs.set('c', job); agent.running.add('other-1').add('other-2');
  assert.equal(snapshot().wait, null);
  agent.runQueue.push(job);
  assert.equal(snapshot().wait.reason, 'all π worker slots occupied');
  agent.runQueue.length = 0; thread.status = 'paused';
  assert.equal(snapshot().wait, null);
  thread.retry = {at:now+3000};
  assert.deepEqual(snapshot().wait, {reason:'automatic model retry',notBefore:new Date(now+3000).toISOString()});
  job.controller.abort(); assert.equal(snapshot().wait, null);
  thread.status = 'waiting_for_you'; thread.question = 'Which file?';
  assert.equal(snapshot().wait.reason,'writer input requested');
  thread.status = 'idle'; assert.equal(snapshot().wait, null);
});

test('a thrown tool clears its live marker and keeps no exception text', async () => {
  const job = {};
  await assert.rejects(duringStep(job, 'file read', () => {throw Error('not-for-receipt');}));
  assert.equal(job.inFlight, undefined); assert.equal(job.lastObservation.event, 'threw');
  assert.doesNotMatch(JSON.stringify(job), /not-for-receipt/);
});

test('recognize only complete simple commands, never keywords from an opaque script', () => {
  assert.equal(shellKind('node --test tests/example.test.mjs'), 'test-command');
  assert.equal(shellKind('node --check index.mjs'), 'syntax-check');
  for (const command of ['echo node --test', 'node --test; build', 'node --test && sleep 2', 'node --test $(another-command)', '# node --test', 'node --test\nsleep 2']) assert.equal(shellKind(command), undefined);
});
