import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StreamStore } from '../host/store.mjs';
import { viewImage } from '../agents/organize-information/api.mjs';

test('media references are discoverable without opening video or following a link outside assets', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'view-image-'));
  t.after(() => fs.rm(root, {recursive:true, force:true}));
  const store = await new StreamStore(root).init();
  const file = path.join(root, 'movie.mp4');
  await fs.writeFile(file, Buffer.from('000000146674797069736f6d','hex'));
  const id = await store.importAsset(file);
  assert.equal(store.precedingTextBeats(null, 1, true)[0].id, id);
  assert.deepEqual(store.precedingTextBeats(null, 1), []);
  await assert.rejects(viewImage(store, id), /Videos stay path-only/);
  const target = path.join(root, store.resolve(id).beat.asset.path);
  await fs.unlink(target); await fs.symlink(file, target);
  await assert.rejects(viewImage(store, id), /Linked assets/);
  await assert.rejects(viewImage(store, 999), /live image/);
});

test('organizer image API reads original bytes by beat ID, never a redacted image', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'organizer-image-'));
  t.after(() => fs.rm(root,{recursive:true,force:true}));
  const store = await new StreamStore(root).init();
  const file = path.join(root,'pixel.png');
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aO9sAAAAASUVORK5CYII=';
  await fs.writeFile(file,Buffer.from(data,'base64'));
  const id = await store.importAsset(file);
  assert.deepEqual(await viewImage(store,id), {type:'image',mimeType:'image/png',data});
  await store.redact(id,true);
  await assert.rejects(viewImage(store,id), /live image/);
});
