// Inspect the owning worker, not a transcript, ps listing or log tail. Nothing
// here starts work or reads command text, results, model deltas or credentials.
export const workerSlots = 2;
const staleMs = 2 * 60_000;
const toolLabels = new Map(Object.entries({
  run_shell: 'shell call', run_check: 'Stream check', build_stream: 'Stream build',
  read_file: 'file read', write_file: 'file write', list_files: 'directory listing',
  browser_use: 'browser call', computer_use: 'desktop call', view_image: 'image inspection',
  query_stream: 'stream search', read_beat: 'beat lookup', read_previous_beats: 'writing lookup', read_tool_result: 'tool result lookup',
  consume_shelf: 'reading shelf lookup', recent_pages: 'page lookup', recent_statuses: 'status lookup',
  agent_examples: 'feedback lookup', ask_user: 'question for the writer', attach_media: 'media attachment',
  set_model: 'model preference update', set_reasoning: 'reasoning preference update',
  list_models: 'model list', update_pi_service: 'π service update',
}));
// Only recognize a complete simple invocation. Never promote a filename,
// a keyword buried in a script, or model-written prose to a "current step".
export function shellKind(command) {
  if (typeof command !== 'string') return;
  const simple = command.trim();
  if (/^(?:node[ \t]+--test|npm[ \t]+(?:run[ \t]+)?test|python3[ \t]+-m[ \t]+pytest)(?:[ \t]+[A-Za-z0-9._/*-]+)*$/.test(simple)) return 'test-command';
  if (/^node[ \t]+--check[ \t]+[A-Za-z0-9._/-]+$/.test(simple)) return 'syntax-check';
}
export function toolLabel(name, check, kind) {
  if (name === 'run_check' && ['check','test','build'].includes(check)) return `Stream ${check}`;
  if (name === 'run_shell' && kind === 'test-command') return 'shell test command';
  if (name === 'run_shell' && kind === 'syntax-check') return 'JavaScript syntax check command';
  return toolLabels.get(name) ?? 'tool call';
}

// Scoped to the exact promise the coordinator awaits. No active marker is
// persisted or restored. An outstanding call does not prove CPU or subprocess progress.
export async function duringStep(job, action, run) {
  const since = new Date().toISOString();
  job.inFlight = { action, since };
  job.lastObservation = { action, event: 'started', at: since };
  try {
    const result = await run();
    job.lastObservation = { action, event: 'returned', at: new Date().toISOString() };
    return result;
  } catch (error) {
    job.lastObservation = { action, event: 'threw', at: new Date().toISOString() };
    throw error;
  } finally { delete job.inFlight; }
}

function observed(record, now) {
  if (!record || typeof record.at !== 'string') return null;
  const time = Date.parse(record.at);
  if (!Number.isFinite(time) || time > now) return null;
  return { ...record, at: new Date(time).toISOString(), stale: now - time >= staleMs };
}

export function inspectExecution(agent, thread, now = Date.now()) {
  const candidate = agent.jobs.get(thread.chatId);
  const job = candidate?.thread.id === thread.id ? candidate : undefined;
  const live = job && thread.status === 'running' && agent.running.has(thread.id) && !job.controller.signal.aborted;
  const progress = thread.progress;
  // Thread-wide history, possibly from an earlier turn. "returned" is not
  // success: run_shell may return normally with a nonzero exit code.
  const lastToolResult = progress ? observed({ action: toolLabel(progress.tool, progress.check, progress.shellKind),
    event: progress.failed ? 'tool error recorded' : 'tool result recorded', at: progress.at,
    ...(Number.isInteger(progress.exitCode) ? {exitCode:progress.exitCode} : {}) }, now) : null;
  const local = observed(job?.lastObservation, now);
  const lastObserved = local && (!lastToolResult || local.at >= lastToolResult.at) ? local : lastToolResult;
  let wait = null;
  if (job && !job.controller.signal.aborted && thread.status === 'queued' && agent.runQueue.includes(job)) {
    wait = { reason: agent.running.has(thread.id) ? 'previous run of this thread still holds a worker slot'
      : agent.running.size >= workerSlots ? 'all π worker slots occupied' : 'queued for dispatch by π' };
  } else if (job && !job.controller.signal.aborted && thread.status === 'paused' && Number.isSafeInteger(thread.retry?.at) && Number.isFinite(new Date(thread.retry.at).getTime())) {
    wait = { reason: 'automatic model retry', notBefore: new Date(thread.retry.at).toISOString() };
  } else if (thread.status === 'waiting_for_you' && thread.question) {
    wait = { reason: 'writer input requested' };
  } else if (thread.status === 'waiting_for_configuration') {
    wait = { reason: 'model connection required' };
  }
  return { asOf: new Date(now).toISOString(), current: live && job.inFlight ? {...job.inFlight} : null,
    lastObserved, lastToolResult, wait };
}
