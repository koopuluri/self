import path from 'node:path';
import {base,examples} from '../../feedback.mjs';
import {readJSON} from '../../host/io.mjs';
export async function shelf(pi) {
  const saved = await readJSON(path.join(base(pi),'hn.json'),{});
  return {finds:(saved.finds ?? []).slice(-30).reverse(),feedback:await examples(pi,'consume')};
}
