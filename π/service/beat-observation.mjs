// Offline observation boundary. Input is already-permitted writer text; the caller
// owns source access, retention and durable deduplication. No live worker uses this yet.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const brief = new URL('../functions/route-beat/SKILL.md', import.meta.url);
const digest = s => createHash('sha256').update(s).digest('hex');
const plain = x => x && typeof x === 'object' && !Array.isArray(x);
const only = (x, keys) => plain(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
const short = (x, max) => typeof x === 'string' && x.trim().length > 0 && x.length <= max;

export async function observeWriterBeat({beat, eligible, modelVersion}, judge) {
  if (!only(beat, ['id','text']) || !Number.isSafeInteger(beat.id) || beat.id < 0 || !short(beat.text, 16000)) throw Error('Invalid writer beat');
  if (!short(modelVersion, 128) || !Array.isArray(eligible) || eligible.length > 32 || !eligible.every(x => only(x,['id','interest']) && /^[a-z][a-z0-9-]{0,63}$/.test(x.id) && typeof x.id === 'string' && short(x.interest, 512))) throw Error('Invalid observer configuration');
  const ids = eligible.map(x => x.id);
  if (new Set(ids).size !== ids.length) throw Error('Duplicate agent');
  const instructions = await readFile(brief, 'utf8');
  const candidates = eligible.map(({id,interest}) => ({id,interest})).sort((a,b) => a.id < b.id ? -1 : 1);
  const revision = digest(beat.text);
  const observerVersion = digest(JSON.stringify([1, instructions, modelVersion, candidates]));
  const observationId = digest(JSON.stringify(['route-beat',beat.id,revision,observerVersion]));
  const result = ids.length ? await judge({instructions, beat: {id:beat.id,text:beat.text}, eligible:candidates}) : {nominations:[]};
  if (!only(result,['nominations']) || !Array.isArray(result.nominations) || result.nominations.length > 2) throw Error('Invalid observation');
  const used = new Set();
  const nominations = result.nominations.map(n => {
    if (!only(n,['agent','reason']) || !ids.includes(n.agent) || used.has(n.agent) || !short(n.reason,400)) throw Error('Invalid nomination');
    used.add(n.agent);
    return {agent:n.agent,reason:n.reason.trim()};
  });
  return {observationId, source:{beatId:beat.id,revision}, observerVersion, modelVersion, eligible:ids.slice().sort(), nominations};
}
