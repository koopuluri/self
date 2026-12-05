import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('cost is a local rebuildable view, not a bill or a task', async t => {
  const pi = await fs.mkdtemp(path.join(os.tmpdir(), 'work-cost-'));
  t.after(() => fs.rm(pi, {recursive:true, force:true}));
  await fs.mkdir(path.join(pi, 'logs'));
  const src = path.join(pi, 'logs/model-calls.jsonl');
  const rows = [
    { auth:'chatgpt-plan', costUSD:9, usage:{totalTokens:13}, returnedModel:'plan', request:'sensitive fixture' },
    { costBasis:'catalog-estimate', costUSD:0.12, requestedModel:'api' },
    { costBasis:'provider-reported', costUSD:0, requestedModel:'api' },
    { costBasis:'unavailable', costUSD:null, usage:{totalTokens:0}, requestedModel:'api' },
  ];
  await fs.writeFile(src, rows.map(r=>JSON.stringify(r)).join('\n') + '\n{"incomplete":');
  const build = () => execFileSync('python3', [fileURLToPath(new URL('../agents/manage-threads/work-cost.py', import.meta.url)), pi], {stdio:'pipe'});
  build(); build();
  const dest = path.join(pi, 'threads/summary/cost.json');
  const saved = await fs.readFile(dest, 'utf8');
  assert(!saved.includes('sensitive fixture'));
  assert.deepEqual(JSON.parse(saved).totals, { calls:4, planCalls:1, providerReportedUSD:0, catalogEstimateUSD:0.12,
    unpricedCalls:1, callsWithTokenCount:2, recordedTokens:13 });
  const plan = JSON.parse(saved).byModel.find(m => m.model === 'plan');
  assert.equal(plan.providerReportedUSD, null); assert.equal(plan.catalogEstimateUSD, null);
  assert.equal((await fs.stat(dest)).mode & 0o077, 0);
  assert.deepEqual(await fs.readdir(path.join(pi, 'threads')), ['summary']);
  await fs.appendFile(src, '\n'); assert.throws(build);
  assert.equal(await fs.readFile(dest, 'utf8'), saved);
});
