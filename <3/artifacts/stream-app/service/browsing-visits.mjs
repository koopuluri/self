import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';

// The append-only identity is in the name. The recorder atomically replaces the file as
// the visit grows; Stream needs only its immutable first line, never HTML or clicks.
export function visitReader(root) {
  const dir = path.join(root, '<3/data/browsing'), cache = new Map();
  const pattern = /^(\d{13})-([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.jsonl$/;
  return async () => {
    const entries = await fs.readdir(dir,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT') return []; throw e;});
    const live = new Set();
    for (const entry of entries) {
      const m = pattern.exec(entry.name); if (!m || !entry.isFile()) continue;
      live.add(entry.name); if (cache.has(entry.name)) continue;
      const file = await fs.open(path.join(dir,entry.name),constants.O_RDONLY | constants.O_NOFOLLOW).catch(()=>null);
      if (!file) continue;
      try {
        const buf=Buffer.alloc(8192), {bytesRead}=await file.read(buf); const stop=buf.subarray(0,bytesRead).indexOf(10);
        if (stop < 0) continue;
        const h=JSON.parse(buf.toString('utf8',0,stop)), url=new URL(h.url);
        if (h.version!==1 || h.start!==Number(m[1]) || h.id?.toLowerCase()!==m[2] ||
            !['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) continue;
        cache.set(entry.name,{id:m[2],start:h.start,url:url.href});
      } catch {} finally { await file.close(); }
    }
    for (const k of cache.keys()) if (!live.has(k)) cache.delete(k);
    return [...cache.values()].sort((a,b)=>a.start-b.start || a.id.localeCompare(b.id));
  };
}
