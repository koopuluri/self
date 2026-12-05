import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {chatPost} from '../agents/tweet/api.mjs';
import {SocialPost} from '../host/social-post.mjs';

test('crafted drafts publish only approved body and optional native quote, saving all links on the original',async t=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'craft-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const dir=path.join(root,'<3/artifacts');await fs.mkdir(dir,{recursive:true});
  const file=path.join(dir,'new.md'), old=path.join(dir,'old.md');
  const draft='---\ndate: "2026-11-28"\n---\n\nThe thought.\n';
  const a={store:{root}};
  await fs.writeFile(file,draft);
  const first=await chatPost(a,'post this to X',[{bubble:{role:'assistant',text:'The thought.\n\n[view draft](http://localhost:3100/new)'}}],19);
  assert.deepEqual(first.post,{artifact:'new',ids:[19],target:'x',text:'The thought.'});
  const shown={bubble:{role:'assistant',text:'The thought.\n\n[view draft](http://localhost:3100/new)'}};
  let direct=0;a.plan=async(action,d)=>{assert.equal(action,'social-publish');assert.deepEqual(d,first.post);direct++;return 'done';};
  assert.equal((await chatPost(a,'post to x',[shown],19)).text,'done');
  await chatPost(a,'post to x',[{bubble:{...shown.bubble,text:'Old thought.'+shown.bubble.text.slice(12)}}],19);
  await chatPost(a,'post to x',[shown,{kind:'browser',url:'http://localhost:3100/other'}],19);
  assert.equal(direct,1);
  await fs.writeFile(file,draft+'\n[previous thinking](./old.md)\n\n[view on YouTube](https://youtu.be/example)\n');
  await fs.writeFile(old,'Earlier thought.\n');
  const preview=()=>chatPost(a,'post artifact new to X',[],21);
  await assert.rejects(preview(),/X link/);
  const url='https://x.com/koopuluri/status/123';await fs.appendFile(old,`\n[view on X](${url})\n`);
  const m={...await preview(),source:'publish-preview'};
  assert.ok(m.text.includes('quote: '+url));
  const row={chatId:'c',messageIndex:0,bubble:{source:m.source,text:m.text}};
  let calls=0;
  const publisher=new SocialPost({root,directory:path.join(root,'private'),confirm:async()=>true,
    x:{saved:async()=>({handle:'koopuluri',scopes:'tweet.write',userId:'1',expiresAt:Date.now()+900000,access:'fixture'})},
    request:async(_,opts)=>{calls++;assert.deepEqual(JSON.parse(opts.body),{text:'The thought.',quote_tweet_id:'123'});return Response.json({data:{id:'456'}});}});
  Object.assign(a,{chat:async()=>({messages:[m]}),saveChat:async()=>{},plan:(_,d)=>publisher.review(d)});
  const body=await fs.readFile(file,'utf8');await fs.writeFile(file,body.replace('The thought.','Edited.'));
  await assert.rejects(chatPost(a,'publish it',[row]),/changed/);assert.equal(calls,0);
  await fs.writeFile(file,body);assert.match((await chatPost(a,'publish it',[row])).text,/status\/456/);
  assert.match(await publisher.review(m.post),/Already published/);assert.equal(calls,1);
  assert.equal(await fs.readFile(file,'utf8'),body+'\n[view on X](https://x.com/koopuluri/status/456)\n');
  assert.deepEqual((await fs.readdir(dir)).sort(),['new.md','old.md']);
});
