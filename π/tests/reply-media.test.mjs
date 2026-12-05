import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path';
import {attachMedia} from '../host/reply-media.mjs'; import {StreamStore} from '../host/store.mjs';
test('reply attachment and a drop share the original without inserting a reply asset beat', async t => {
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'pi-attachment-')); t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const store=await new StreamStore(root).init(), file=path.join(root,'two clips.mp4'); await fs.writeFile(file,'fixture');
 const before=store.beats.length; const markdown=await attachMedia(root,file); assert.equal(store.beats.length,before);
 const id=await store.importAsset(file); assert.equal(markdown,store.beat(id).text);
 const files=await fs.readdir(path.join(root,'<3/stream/assets')); assert.equal(files.length,1); assert.equal(await fs.readFile(path.join(root,'<3/stream/assets',files[0]),'utf8'),'fixture');
});
