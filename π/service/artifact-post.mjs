import fs from 'node:fs/promises';
import path from 'node:path';

async function fileFor(root,id){
  if(!/^[a-z0-9][a-z0-9-]{0,119}$/i.test(id))throw Error('Invalid artifact ID.');
  const file=path.join(root,'<3/artifacts',id+'.md');
  if(await fs.realpath(file)!==file)throw Error('Choose the original artifact file.');
  return file;
}
export async function artifactDraft(root,id){
  const file=await fileFor(root,id);
  const raw=await fs.readFile(file,'utf8');
  const body=raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'').trim();
  const lines=body.split(/\r?\n/);let previous;
  while(lines.length){const line=lines.at(-1);
    if(!line.trim()||/^\[(?:view on [^\]]+|reply on X)\]\(https?:\/\/[^\s)]+\)$/i.test(line)){lines.pop();continue;}
    const match=/^\[previous thinking\]\(\.\/([\w-]+)\.md\)$/.exec(line);
    if(match){previous=match[1];lines.pop();}break;
  }
  const media=[];
  for(let i=0;i<lines.length;i++){
    if(!lines[i].includes('!['))continue;
    const m=/^!\[[^\]]*\]\(\.\.\/stream\/assets\/([a-f0-9]{12}-[^/\\()]+\.(?:png|jpe?g|webp|mp4))\)$/i.exec(lines[i]);
    if(!m)throw Error('Use a standalone embed of an original stream image or MP4.');
    media.push(m[1]);lines[i]='';
  }
  if(media.length>4||(media.some(n=>/\.mp4$/i.test(n))&&media.length!==1))throw Error('Choose up to four images or one MP4.');
  const attachment=media.length?{media}:{};
  const text=lines.join('\n').trim();if(!text)throw Error('The artifact has no post text.');
  if(!previous)return {artifact:id,text,...attachment};
  const prior=await fs.readFile(await fileFor(root,previous),'utf8');
  const links=[...prior.matchAll(/^\[view on X\]\((https:\/\/x\.com\/[\w]+\/status\/\d+)\)\s*$/gmi)];
  if(links.length!==1)throw Error('The previous artifact needs one unambiguous X link. Revise or resolve it before quoting.');
  return {artifact:id,text,...attachment,quote:links[0][1]};
}
export async function verifyDraft(root,d){
  const now=await artifactDraft(root,d.artifact);
  if(now.text!==d.text||now.quote!==d.quote||JSON.stringify(now.media)!==JSON.stringify(d.media))throw Error('The artifact or quote target changed. Ask for a fresh preview.');
}
export async function verifyReply(root,d){
  const raw=await fs.readFile(await fileFor(root,d.artifact),'utf8');
  const own=/^https:\/\/x\.com\/koopuluri\/status\/(\d+)$/.exec(d.replyTo);
  if(!own||!raw.split(/\r?\n/).some(l=>l===`[view on X](${d.replyTo})`||l===`[reply on X](${d.replyTo})`))throw Error('Parent must be a saved X post of this artifact.');
  const draft=await artifactDraft(root,d.artifact);
  if(!draft.text.endsWith('\n'+d.text))throw Error('Save the exact update on a new line first.');
  return own[1];
}
export async function recordArtifactLink(root,id,url){
  const file=await fileFor(root,id),link=`[view on X](${url})`,raw=await fs.readFile(file,'utf8');
  if(!raw.split(/\r?\n/).includes(link))await fs.appendFile(file,(raw.endsWith('\n')?'\n':'\n\n')+link+'\n');
}
