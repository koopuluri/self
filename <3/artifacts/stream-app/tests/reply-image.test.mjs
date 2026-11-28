import test from 'node:test';
import assert from 'node:assert/strict';
import media from '../service/reply-media.cjs';
const {replyMedia} = media;
test('local Markdown attachments, including older screenshot replies and mixed media', () => {
  for (const [name,kind] of [['pi-'+'a'.repeat(64)+'.png','image'],['two%20words.MOV','video'],['voice.m4a','audio']]) assert.equal(replyMedia('assets/'+name).kind,kind);
  for (const url of ['file:///tmp/x.png','https://example.com/assets/x.png','assets/../x.png','assets/%2fx.png','assets/x.svg','assets/x.png?x','assets/.private.png','assets/%00.png','assets/%252f.png']) assert.equal(replyMedia(url),undefined);
});
