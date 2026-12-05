import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { XConnection, xCallback } from '../host/x-connection.mjs';
import { xSignals, xSubscriptions } from '../host/x-signals.mjs';
const person = { id:'2', verified:true, username:'Example', name:'A Person', profile_image_url:'https://pbs.twimg.com/profile_images/example.png' };
const event = (type,payload) => ({ data:{ filter:{user_id:'1'}, event_uuid:'delivery-9', event_type:type, payload } });
const lookup = async id => id === '2' ? person : null;
test('inbound replies, DMs and follows use the verified sender, not the account owner', async () => {
  const subs = xSubscriptions('1'); assert.equal(subs.length,4); assert.deepEqual(subs[1].filter.qualifiers,{direction:'inbound'});
  const r = event('post.reply.create',{id:'14',author_id:'2',text:'why?',in_reply_to_tweet_id:'10'});
  const [reply] = await xSignals(r,'1',lookup); assert.equal(reply.parentId,'10'); assert.equal(reply.person.avatar,person.profile_image_url);
  assert.deepEqual(await xSignals(r,'1',async () => ({...person,verified:false})),[]); assert.deepEqual(await xSignals(r,'42',lookup),[]);
  const dm = event('dm.received',{users:{2:{data:person}},direct_message_events:[{type:'message_create',id:'15',message_create:{sender_id:'2',target:{recipient_id:'1'},message_data:{text:'question'}}}]});
  const [row] = await xSignals(dm,'1',assert.fail); assert.equal(row.text,'question'); assert.equal(row.key,'x:1:dm:15');
  assert.deepEqual(await xSignals(event('like.create',{}),'1',assert.fail),[]);
  const p = {source:{data:person},target:{data:{id:'1'}}}; assert.equal((await xSignals(event('follow.follow',p),'1',assert.fail))[0].kind,'follow');
  assert.deepEqual(await xSignals(event('follow.follow',{source:p.target,target:p.source}),'1',assert.fail),[]);
});
test('encrypted DM rows contain sender information, never ciphertext, tokens or invented text', async () => {
  const e = event('chat.received',{id:'m-id',sender_id:'2',encoded_event:'opaque',conversation_token:'private'});
  const [row] = await xSignals(e,'1',lookup); assert.deepEqual(Object.keys(row),['key','kind','person']); assert.equal(row.kind,'encrypted-dm');
});
test('native OAuth uses a fixed loopback callback, S256, and returns only safe status', async t => {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'x-connect-')); t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  let challenge, scope, denied=false;
  const x=new XConnection({directory,safeStorage:{isEncryptionAvailable:()=>true, encryptString:Buffer.from.bind(Buffer),decryptString:b=>b.toString()},promptId:async()=>'app-fixture',
    async callback(state,signal,authorize,{port,pathname}) { assert.equal(xCallback,`http://127.0.0.1:${port}${pathname}`); await authorize(xCallback); return new URL(xCallback+(denied?'?error=access_denied':'?code=fixture')); },
    async openBrowser(url) {const u=new URL(url);assert.equal(u.origin,'https://x.com');assert.equal(u.searchParams.get('code_challenge_method'),'S256');challenge=u.searchParams.get('code_challenge'); scope=u.searchParams.get('scope');assert.ok(!scope.includes('dm.write'));assert.equal(u.searchParams.get('redirect_uri'),xCallback);},
    async request(url,opts){if(url.endsWith('/token')){assert.equal(createHash('sha256').update(opts.body.get('code_verifier')).digest('base64url'),challenge);return Response.json({access_token:'test-access',refresh_token:'test-refresh',scope,expires_in:7200});}assert.ok(url.endsWith('/users/me'));return Response.json({data:person});}});
  await x.handle('x-connect');await x.pending;assert.equal(await x.handle('x-status'),'X authorization saved for @Example. Posting permission granted. Media upload permission granted.');
  const prior = await x.saved();
  await fs.writeFile(x.file, JSON.stringify({...prior, scopes:'tweet.read tweet.write users.read offline.access'}));
  assert.match(await x.handle('x-status'), /Posting permission granted\. Use \/connect X to grant media\.write/);
  await fs.writeFile(x.file, JSON.stringify({...prior, scopes:'tweet.read users.read dm.read follows.read offline.access'}));
  assert.match(await x.handle('x-status'), /posting needs tweet.write/);
  await x.connect();
  assert.deepEqual(new Set(scope.split(' ')), new Set(['tweet.read','tweet.write','media.write','users.read','dm.read','follows.read','offline.access']));
  denied=true;await x.handle('x-connect');await x.pending;assert.match(await x.handle('x-status'),/declined/);assert.equal((await x.saved()).handle,'Example');
});
