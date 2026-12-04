import test from 'node:test';
import assert from 'node:assert/strict';
import { observeWriterBeat } from '../beat-observation.mjs';

const input = {beat:{id:12,text:'i liked the failed experiment, not the roundup'}, eligible:[{id:'consume',interest:'work worth reading'}, {id:'tweet',interest:'editorial feedback'}], modelVersion:'fixture-v1'};
const pick = async () => ({nominations:[{agent:'consume',reason:'A reaction to a selection.'}]});
test('repeatable observation identity, no raw beat in returned record', async () => {
  const a = await observeWriterBeat(input,pick);
  const b = await observeWriterBeat({...input,eligible:input.eligible.toReversed()},pick);
  assert.deepEqual(a,b);
  assert.ok(!JSON.stringify(a).includes(input.beat.text));
  for (const change of [{beat:{...input.beat,text:'an edit'}},{modelVersion:'fixture-v2'},{eligible:input.eligible.slice(0,1)}]) {
    assert.notEqual((await observeWriterBeat({...input,...change},pick)).observationId,a.observationId);
  }
});
test('nothing is a valid nomination; no recipients needs no judgment', async () => {
  assert.deepEqual((await observeWriterBeat({...input,eligible:[]},()=>assert.fail())).nominations,[]);
  assert.deepEqual((await observeWriterBeat(input,async()=>({nominations:[]}))).nominations,[]);
});
test('reject invented recipients, duplicate nominations and action-bearing results', async () => {
  for (const output of [{nominations:[{agent:'missing',reason:'x'}]}, {nominations:[{agent:'consume',reason:'x'},{agent:'consume',reason:'y'}]}, {nominations:[],execute:'publish'}, {nominations:[{agent:'consume',reason:'x',permissions:['send']}]}]) {
    await assert.rejects(observeWriterBeat(input,async()=>output));
  }
});
