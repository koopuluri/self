import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec = promisify(execFile);

// Copy executable source only. Never package a workspace, an index or agent memory.
export async function copyCode(pi, dest) {
  async function modules(relative, descend) {
    const dir = path.join(pi, relative);
    for (const item of await fs.readdir(dir, {withFileTypes:true})) {
      const name = item.name, file = path.join(relative,name);
      if (item.isDirectory() && descend && !['memory','index','tests','node_modules'].includes(name) && !name.startsWith('.')) {
        await modules(file,true);
      } else if (/\.(?:mjs|cjs)$/.test(name) && name !== 'install.mjs' && (item.isFile() || item.isSymbolicLink())) {
        const src = path.join(pi,file);
        if (item.isSymbolicLink() && !['host/store.mjs','host/bubbles.mjs','host/report-text.mjs'].includes(file)) throw Error('Unexpected linked module: '+file);
        await fs.mkdir(path.dirname(path.join(dest,file)),{recursive:true});
        await fs.copyFile(src,path.join(dest,file));
      }
    }
  }
  await modules('',false);
  await modules('host',true);
  await modules('agents',true);
  await fs.copyFile(path.join(pi,'agents/organize-information/organizer-embed.swift'),path.join(dest,'agents/organize-information/organizer-embed.swift'));
  await fs.copyFile(path.join(pi,'package.json'),path.join(dest,'package.json'));
}

export async function stagePi(pi,runtime) {
  const folder = path.join(runtime,'releases',randomUUID());
  await fs.mkdir(folder,{recursive:true});
  try {
    await copyCode(pi,folder);
    await exec('/bin/cp',['-cR',path.join(pi,'node_modules'),path.join(folder,'node_modules')]);
    const node = process.env.PI_NODE_BINARY || process.execPath;
    const opts = {cwd:folder,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}};
    await exec(node,['--check','host.cjs'],opts);
    await exec(node,['--input-type=module','-e',"await Promise.all([import('./worker.mjs'),import('./host/plan.mjs')])"],opts);
    const next = folder+'.link';
    await fs.symlink(folder,next);
    await fs.rename(next,path.join(runtime,'selected-service'));
    return folder;
  } catch (e) { await fs.rm(folder,{recursive:true,force:true}); throw e; }
}
