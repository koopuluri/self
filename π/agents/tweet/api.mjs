import {artifactDraft,verifyDraft} from '../../host/artifact-post.mjs';
// Only a direct writer bubble immediately below our exact preview can approve it.
export async function chatPost(agent,text,prior,sourceBeatId){
  const last=prior.at(-1);
  if(/^publish it[.!]?$/i.test(text)){
    if(last?.bubble?.source!=='publish-preview'||!last.chatId)return {text:'Ask me to preview the post first.'};
    const chat=await agent.chat(last.chatId),m=chat.messages[last.messageIndex];
    if(!m?.post||m.source!=='publish-preview'||m.text!==last.bubble.text||m.used||last.redacted)return {text:'Ask for a fresh preview first.'};
    const b=prior.find(b=>b.id===m.post.ids[0]);
    if(m.post.artifact)await verifyDraft(agent.store.root,m.post);
    else if(!b||b.redacted||(m.post.target==='x'?(b.bubble?.text??b.text).replaceAll('\u2028','\n')!==m.post.text:b.asset?.path!==m.post.video))return {text:'The source changed. Ask for a fresh preview.'};
    m.used=true;await agent.saveChat(chat);
    return {text:await agent.plan('social-publish',m.post)};
  }
  if(/^post to x[.!]?$/i.test(text)){
    // Opening the preview in the browser does not change the selected draft.
    const row=last?.kind==='browser'?prior.at(-2):last;
    const shown=row?.bubble?.role==='assistant'&&!row.redacted&&row.bubble.text;
    const link=shown&&/\n\n\[view draft\]\((http:\/\/localhost:\d+\/([a-z0-9-]+))\)\s*$/i.exec(shown);
    if(!link||(last?.kind==='browser'&&last.url!==link[1]))return {text:'Which draft should I post?'};
    const d=await artifactDraft(agent.store.root,link[2]);
    if(shown.slice(0,link.index).trim()!==d.text+(d.quote?'\n\nquote: '+d.quote:''))return {text:'The draft or quote differs from what you saw. Show the current draft before posting.'};
    return {text:await agent.plan('social-publish',{target:'x',ids:[sourceBeatId],...d})};
  }
  const cmd=/^post artifact ([a-z0-9-]+) to X[.!]?$/i.exec(text);
  const ref=/^post this to X[.!]?$/i.test(text)&&last?.bubble?.role==='assistant'&&!last.redacted&&/\[view draft\]\(http:\/\/localhost:\d+\/([a-z0-9-]+)\)\s*$/i.exec(last.bubble.text);
  if(cmd||ref){
    const d={target:'x',ids:[sourceBeatId],...await artifactDraft(agent.store.root,(cmd||ref)[1])};
    return {post:d,text:`X · @koopuluri\n\n${d.text}${d.media?'\n\nattachments: '+d.media.join(', '):''}${d.quote?'\n\nquote: '+d.quote:''}\n\nreply “publish it” below this preview to confirm.`};
  }
  const match=/^(?:post|upload) (this|beat #?(\d+)) to (X|YouTube)(?:[.!]|\n([\s\S]+))?$/i.exec(text);
  if(!match)return null;
  const b=match[2]?prior.find(b=>b.id===Number(match[2])):last, target=match[3].toLowerCase();
  if(!b||b.redacted)return {text:'Which draft did you mean? Give me its beat number.'};
  const d={target,ids:[b.id]};let detail;
  if(target==='x'){
    if(!(b.kind==='text'||(b.kind==='bubble'&&match[2]))||match[4])return {text:'Which draft did you mean? Say “post beat 123 to X” with its beat number.'};
    d.text=(b.bubble?.text??b.text).replaceAll('\u2028','\n');detail=d.text;
  }else{
    const meta=/^title: ([^\n]+)\ndescription: ([\s\S]*?)\nkids: (yes|no)$/i.exec(match[4]??'');
    if(!b.asset?.path||!meta)return {text:'Say “post beat <video beat number> to YouTube”, followed by three lines: “title: …”, “description: …”, and “kids: yes” or “kids: no”. The upload will be private.'};
    Object.assign(d,{video:b.asset.path,title:meta[1],description:meta[2],madeForKids:meta[3]==='yes'});
    const stat=await agent.plan('video-identity',d.video);Object.assign(d,stat);
    detail=`${d.video}\n\ntitle: ${d.title}\ndescription: ${d.description}\nvisibility: private\nmade for kids: ${meta[3]}\nthumbnail: YouTube default`;
  }
  return {post:d,text:`${target==='x'?'X':'YouTube'} · @koopuluri\n\n${detail}\n\nreply “publish it” below this preview to confirm.`};
}
