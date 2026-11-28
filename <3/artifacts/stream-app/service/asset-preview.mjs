import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec = promisify(execFile), pending = new Map();
export async function previewFile(original, dir) {
  const ext = path.extname(original).toLowerCase();
  if (!['.mov','.heic','.heif'].includes(ext)) return original;
  const suffix = ext === '.mov' ? '.mp4' : '.jpg', target = path.join(dir, path.basename(original) + suffix);
  if (!pending.has(target)) pending.set(target,(async () => {
    try { await fs.access(target); return target; } catch {}
    await fs.mkdir(dir,{recursive:true}); const temp = path.join(dir,randomUUID()+suffix);
    try {
      if (ext === '.mov') await exec(process.env.PI_FFMPEG_BINARY || '/opt/homebrew/bin/ffmpeg',['-nostdin','-y','-i',original,'-map','0:v:0','-map','0:a?','-c:v','libx264','-preset','veryfast','-crf','23','-c:a','aac','-movflags','+faststart',temp],{timeout:180000});
      else await exec('/usr/bin/sips',['-s','format','jpeg',original,'--out',temp],{timeout:30000});
      await fs.rename(temp,target); return target;
    } finally { await fs.rm(temp,{force:true}); }
  })().finally(() => pending.delete(target)));
  return pending.get(target);
}
