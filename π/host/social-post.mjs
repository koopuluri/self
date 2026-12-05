import {uploadXMedia} from './x-media.mjs';
import {hasXWrite, hasXMediaWrite, missingXWrite} from './x-connection.mjs';
import {recordArtifactLink,verifyDraft,verifyReply} from './artifact-post.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { atomicWrite, readJSON } from './io.mjs';
const digest=s=>createHash('sha256').update(s).digest('hex');
const labels={x:'X',youtube:'YouTube'};
// Desktop host transport. Never exposed as a model tool or renderer operation.
export class SocialPost {
  constructor({root,directory,x,youtube,confirm,request=fetch}){Object.assign(this,{root,directory,x,youtube,confirm,request});}
  async review(d){
    if(this.busy)return 'Another publishing preview is open.';
    this.busy=true;try{return await this.submit(d);}finally{this.busy=false;}
  }
  async submit(d){
    const target=d?.target;if(!Object.hasOwn(labels,target))throw Error('Choose X or YouTube.');
    if(!Array.isArray(d.ids)||!d.ids.length||d.ids.length>100||!d.ids.every(i=>Number.isSafeInteger(i)&&i>=0))throw Error('Select the source beats.');
    const c=this[target];if(c.pending)throw Error('Finish connecting the account first.');
    const record=await c.saved();if(!record)throw Error(`Connect ${labels[target]} first.`);
    const handle='@'+record.handle.replace(/^@/,'');if(handle.toLowerCase()!=='@koopuluri')throw Error(`Connect @koopuluri on ${labels[target]} first.`);
    const payload=target==='x'?{text:d.text}:{video:d.video,title:d.title,description:d.description,privacy:'private',madeForKids:d.madeForKids};
    if(target==='x'&&(typeof d.text!=='string'||!d.text.trim()||d.text.length>4000))throw Error('Choose a short nonempty X post.');
    if(d.artifact){if(target!=='x')throw Error('Artifact preview requires X.');if(d.replyTo){if(d.quote)throw Error('Choose reply or quote.');payload.reply={in_reply_to_tweet_id:await verifyReply(this.root,d)};}else await verifyDraft(this.root,d);}
    if(d.quote){if(!d.artifact)throw Error('Quote target requires an artifact.');payload.quote_tweet_id=d.quote.split('/').at(-1);}
    if(d.media&&(!d.artifact||d.replyTo||target!=='x'))throw Error('Choose a media artifact.');
    let fd,stat,mime;
    try{
      if(target==='youtube'){
        if(typeof d.title!=='string'||!d.title.trim()||d.title.length>100||typeof d.description!=='string'||Buffer.byteLength(d.description)>5000||typeof d.madeForKids!=='boolean'||/[<>]/.test(d.title+d.description))throw Error('Check the YouTube title, description, and audience.');
        if(typeof d.video!=='string'||!/^<3\/stream\/assets\/[^/]+\.(mp4|mov|webm)$/i.test(d.video))throw Error('Select one original video beat.');
        const file=path.resolve(this.root,d.video);if(await fs.realpath(file)!==file)throw Error('Choose the original video.');
        fd=await fs.open(file,'r');stat=await fd.stat();if(!stat.isFile()||!stat.size)throw Error('Video unavailable.');
        mime=({'mp4':'video/mp4','mov':'video/quicktime','webm':'video/webm'})[path.extname(file).slice(1).toLowerCase()];
        if(d.modified!==undefined&&(d.bytes!==stat.size||d.modified!==stat.mtimeMs))throw Error('Video changed since the chat preview.');
        payload.bytes=stat.size;payload.modified=stat.mtimeMs;
      }
      const artifactId=digest(JSON.stringify(d.ids)).slice(0,20), folder=path.join(this.root,'<3/artifacts','stream-'+artifactId);
      const key=digest(JSON.stringify([record.userId,target,payload,...(d.media??[])]));
      const ledger=path.join(this.directory,'publish-receipts',key+'.json');
      const prior=await readJSON(ledger,null);
      const saveReceipt=async result=>{
        if(d.artifact){if(!d.replyTo)await recordArtifactLink(this.root,d.artifact,result.url);return;}
        if(target==='x')return; // Direct tweets keep only the private submission receipt.
        await atomicWrite(path.join(folder,`${target}-${key.slice(0,16)}.json`),JSON.stringify(result,null,2)+'\n');
        const index=path.join(folder,'README.md'), previous=await fs.readFile(index,'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e;});
        const link=`[view on ${labels[target]}](${result.url})`;
        if(!previous.includes(link))await atomicWrite(index,previous+`[work](${result.artifactVersion}) · ${link}\n\n`);
      };
      if(prior?.url){await saveReceipt(prior);return `Already published: ${prior.url}`;}
      if(prior) return 'Outcome unknown. Check the account before doing anything else; Stream has not sent it again.';
      if (target === 'x' && !hasXWrite(record)) return missingXWrite;
      if(d.media&&!hasXMediaWrite(record))return 'X needs media.write for attachments. Reconnect X before publishing; no post was sent.';
      const preview=target==='x'?d.text+(d.media?'\n\n'+d.media.join('\n'):'')+(d.quote?'\n\nquote: '+d.quote:''):`${path.basename(d.video)} (${stat.size} bytes)\n\n${d.title}\n\n${d.description}\n\nVisibility: private\nMade for kids: ${d.madeForKids?'yes':'no'}\nThumbnail: YouTube default`;
      if(!await this.confirm({target,handle,preview}))return 'Cancelled. Nothing was sent.';
      if(c.pending)throw Error('Account connection changed. Open a fresh preview.');
      if(fd){const now=await fd.stat();if(now.mtimeMs!==stat.mtimeMs||now.size!==stat.size)throw Error('The video changed. Preview it again.');}
      const headers={Authorization:'Bearer '+await this.access(c,record,target)};
      if(d.media){const media_ids=[];for(const name of d.media)media_ids.push(await uploadXMedia(this.root,name,headers,this.request));payload.media={media_ids};}
      const metadata={sourceBeats:d.ids.map(i=>'https://koopuluri.com/stream/'+i),destination:labels[target],account:handle,...payload};
      // Record a content version independently from its remote receipt. The
      // source IDs identify the work; edits create a new immutable version.
      if(d.artifact||target!=='x'){
        const work=target==='x'?d.text+'\n':`${d.title}\n\n${d.description}\n\n[${path.basename(d.video)}](../../stream/assets/${encodeURIComponent(path.basename(d.video))})\n`;
        const receiptFolder=d.artifact?path.join(this.directory,'artifact-versions',d.artifact):folder;
        const version=path.join(receiptFolder,'work-'+digest(work).slice(0,16)+'.md');
        try{await fs.mkdir(receiptFolder,{recursive:true});await fs.writeFile(version,work,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST'||await fs.readFile(version,'utf8')!==work)throw e;}
        metadata.artifactVersion=path.basename(version);
        const prepared=path.join(receiptFolder,`${target}-${key.slice(0,16)}.json`);
        await atomicWrite(prepared,JSON.stringify({...metadata,status:'approved'},null,2)+'\n');
      }
      // Persist intent before the first externally visible write. Never assume
      // that a timeout, invalid response, or service restart means failure.
      await atomicWrite(ledger,JSON.stringify({status:'submitting'}));
      let id;
      try{
        if(target==='x'){
          const res=await this.request('https://api.x.com/2/tweets',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(30000)});
          if(!res.ok)throw await xRejection(res);id=(await res.json())?.data?.id;if(!/^\d+$/.test(id??''))throw Error();
        }else id=await this.upload({fd,stat,mime,headers,d});
      }catch(e){
        if(e instanceof ApiError && [400,401,402,403,404,413,415,422,429].includes(e.status)){
          await fs.rm(ledger,{force:true});if(e.reason)return `X rejected the post (HTTP ${e.status}). ${e.reason}`;return `${labels[target]} rejected the request (HTTP ${e.status}). Check access, credits or quota, and the draft before retrying.`;
        }return 'Outcome unknown. Check the account; the request will not be repeated automatically.';
      }
      const url=target==='x'?`https://x.com/${handle.slice(1)}/status/${id}`:`https://www.youtube.com/watch?v=${id}`;
      const result={...metadata,status:'published',id,url,at:new Date().toISOString()};await atomicWrite(ledger,JSON.stringify(result));await saveReceipt(result);return d.replyTo?`Replied on X: ${url}`:`Saved ${labels[target]} link: ${url}`;
    }finally{await fd?.close();}
  }
  async access(c,r,target){
    if(r.expiresAt>Date.now()+90000)return r.access;
    const youtube=target==='youtube';const body=new URLSearchParams({grant_type:'refresh_token',client_id:r.clientId,refresh_token:r.refresh,...(youtube?{client_secret:r.clientSecret}:{})});
    const res=await this.request(youtube?'https://oauth2.googleapis.com/token':'https://api.x.com/2/oauth2/token',{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!res.ok)throw Error('Authorization expired. Reconnect before posting.');const t=await res.json();if(!t.access_token||!(t.expires_in>0))throw Error('Reconnect the account.');
    const updated = {...r, access:t.access_token, refresh:t.refresh_token||r.refresh, expiresAt:Date.now()+1000*t.expires_in};
    if (!youtube && typeof t.scope === 'string') updated.scopes = t.scope;
    await atomicWrite(c.file,c.safeStorage.encryptString(JSON.stringify(updated)));
    if (!youtube && !hasXWrite(updated)) throw Error(missingXWrite);
    return t.access_token;
  }
  async upload({fd,stat,mime,headers,d}){
    const start=await this.request('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=false',{method:'POST',headers:{...headers,'Content-Type':'application/json','X-Upload-Content-Length':String(stat.size),'X-Upload-Content-Type':mime},body:JSON.stringify({snippet:{title:d.title,description:d.description,categoryId:'22'},status:{privacyStatus:'private',selfDeclaredMadeForKids:d.madeForKids}}),redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!start.ok)throw new ApiError(start.status);
    const url=new URL(start.headers.get('location'));if(url.origin!=='https://www.googleapis.com'||!url.pathname.startsWith('/upload/youtube/')||url.username||url.password)throw Error('Invalid upload session.');
    let at=0;
    while(at<stat.size){const end=Math.min(at+8*1024*1024,stat.size)-1;
      const body=fd.createReadStream({start:at,end,autoClose:false});
      const res=await this.request(url,{method:'PUT',headers:{...headers,'Content-Type':mime,'Content-Length':String(end-at+1),'Content-Range':`bytes ${at}-${end}/${stat.size}`},body,duplex:'half',redirect:'manual',signal:AbortSignal.timeout(240000)});
      if(res.status===308){const m=/^bytes=0-(\d+)$/.exec(res.headers.get('range')??'');if(!m||+m[1]<at||+m[1]>end)throw Error();at=+m[1]+1;continue;}
      if(!res.ok)throw new ApiError(res.status);const id=(await res.json())?.id;if(end!==stat.size-1||!/^[-\w]{11}$/.test(id??''))throw Error();return id;
    }throw Error();
  }
}
class ApiError extends Error {constructor(status){super();this.status=status;}}

// Return fixed diagnostics. Provider bodies can contain submitted text or credentials.
async function xRejection(response) {
  const error = new ApiError(response.status);
  const body = await response.json().catch(() => null);
  const detail = [body?.detail, body?.type, ...(Array.isArray(body?.errors) ? body.errors.map(item => item?.message) : [])].join(' ');
  if (/duplicate/i.test(detail)) error.reason = 'X identified duplicate content. Check the account for the existing post.';
  else if (/insufficient.scope|permission for this action|oauth.*permission/i.test(detail)) error.reason = missingXWrite;
  else if (response.status === 402 || /credits.depleted/i.test(detail)) error.reason = 'Check the app’s API credits in the X developer console.';
  else if (response.status === 403) error.reason = 'The saved grant includes tweet.write. Check the app’s posting access and any account or content restrictions in X.';
  return error;
}
