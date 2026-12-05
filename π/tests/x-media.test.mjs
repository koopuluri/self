import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';import {artifactDraft} from '../host/artifact-post.mjs';import {SocialPost} from '../host/social-post.mjs';
for(const ext of ['png','mp4'])test(`X ${ext} attachment: scope gate, native upload, attach and deduplicate`,async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'x-attachment-')));t.after(()=>fs.rm(root,{force:true,recursive:true}));
 const dir=path.join(root,'<3/stream/assets'),art=path.join(root,'<3/artifacts');await fs.mkdir(dir,{recursive:true});await fs.mkdir(art);
 const bytes=Buffer.from('fixture'),name=createHash('sha256').update(bytes).digest('hex').slice(0,12)+'-test.'+ext;await fs.writeFile(path.join(dir,name),bytes);await fs.writeFile(path.join(art,'post.md'),`caption\n\n![test](../stream/assets/${name})\n`);
 const d={ids:[1],target:'x',...await artifactDraft(root,'post')};let scopes='tweet.write',urls=[];const p=new SocialPost({root,directory:path.join(root,'private'),confirm:async()=>true,x:{saved:async()=>({handle:'koopuluri',userId:'1',access:'fixture',expiresAt:Date.now()+120000,scopes})},request:async(url,init)=>{
 urls.push(url);if(url.endsWith('/tweets')){assert.deepEqual(JSON.parse(init.body),{text:'caption',media:{media_ids:['22']}});return Response.json({data:{id:'33'}});}
 if(url.endsWith('/upload'))assert.deepEqual(Buffer.from(JSON.parse(init.body).media,'base64'),bytes);
 else if(url.endsWith('/initialize'))assert.equal(JSON.parse(init.body).media_category,'tweet_video');
 else if(url.endsWith('/append')){assert.equal(init.body.get('segment_index'),'0');assert.deepEqual(Buffer.from(await init.body.get('media').arrayBuffer()),bytes);return new Response(null,{status:204});}
 else assert.ok(url.endsWith('/finalize'));return Response.json({data:{id:'22'}});
 }});assert.match(await p.review(d),/media.write/);assert.equal(urls.length,0);scopes+=' media.write';assert.match(await p.review(d),/status\/33/);assert.match(await p.review(d),/Already published/);assert.equal(urls.length,ext==='png'?2:4);
});
