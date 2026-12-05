import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {attachMedia} from './reply-media.mjs';
const exec = promisify(execFile);
export async function computerUse(args, signal, root) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'pi-computer-'));
  try {
    await fs.writeFile(path.join(dir,'request'), JSON.stringify(args), {mode:0o600});
    await exec('/usr/bin/open',['-g','-n','-W','-a',path.join(os.homedir(),'Applications/π.app'),'--args',dir],{signal,timeout:20000});
    const reply = JSON.parse(await fs.readFile(path.join(dir,'reply'),'utf8'));
    if (reply.error) throw new Error(reply.error);
    if (args.action !== 'screenshot') return reply;
    if (args.attach) return {markdown:await attachMedia(root,path.join(dir,'image'),'Screenshot.jpg')};
    return {type:'image',mimeType:'image/jpeg',data:await fs.readFile(path.join(dir,'image'),'base64')};
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
}
