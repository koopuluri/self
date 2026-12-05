import path from 'node:path';
import {readJSON} from './host/io.mjs';
export const base = pi => path.join(pi,'.runtime/discovery-v1');
export const agents = Object.freeze({consume:'Finds and recommendations for Karthik',tweet:'Tweet selection, wording and editorial feedback','process-message':'Mapping a message to the intended task or thread','update-thread':'Accuracy of the thread title, summary or next action'});
export async function examples(pi, id) {
  if (!Object.hasOwn(agents,id)) return [];
  const state = await readJSON(path.join(base(pi),'feedback.json'),{});
  return Object.values(state.rows ?? {}).flatMap(r=>r.examples ?? []).filter(x=>x.agent===id).sort((a,b)=>a.at.localeCompare(b.at)).slice(-8);
}
