import http from 'node:http';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {xSignals} from './x-signals.mjs';

// Id is derived from the provider event, so a retry (even after archive or
// restart) cannot resurrect a row. Never copy DM bodies into publishable chats.
export async function signalThread(agent,s){
  const id='x-'+createHash('sha256').update(s.key).digest('hex');
  if((await agent.threads()).some(t=>t.id===id))return;
  const action={reply:'replied',follow:'followed you',dm:'sent you a message','encrypted-dm':'sent you a message'}[s.kind];
  const title=`@${s.person.handle} ${action}`,at=new Date().toISOString();
  const thread={id,title,status:'idle',lifecycle:'open',messages:[],createdAt:at,summary:title,origin:{provider:'x',eventKey:s.key,actorId:s.person.id},...(s.person.avatar?{iconSrc:s.person.avatar}:{})};
  const chat=agent.newChat(thread); // deterministic chat ID also repairs a partial first delivery
  chat.id=thread.chatId=id;chat.bubbles=true;
  const postId=s.key.split(':').at(-1);
  const link=s.kind==='reply'&&/^\d+$/.test(postId)?`https://x.com/i/web/status/${postId}`:s.kind==='follow'?`https://x.com/${s.person.handle}`:'https://x.com/messages';
  chat.messages.push({role:'assistant',source:'signal-receipt',at,text:`${title} on X. ${link}`});
  await agent.saveChat(chat);await agent.saveThread(thread);
}
export function xWebhook({secret,myId,getUser,deliver}){
  if(!secret||!/^\d+$/.test(myId))throw Error('Configure the webhook signing secret and account ID first.');
  const mac=b=>'sha256='+createHmac('sha256',secret).update(b).digest('base64');let queue=Promise.resolve();
  return http.createServer(async(req,res)=>{try{
    const u=new URL(req.url,'http://localhost');if(u.pathname!=='/x/webhook')return res.writeHead(404).end();
    if(req.method==='GET'&&u.searchParams.get('crc_token'))return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({response_token:mac(u.searchParams.get('crc_token'))}));
    if(req.method!=='POST')return res.writeHead(405).end();
    let size=0;const parts=[];for await(const b of req){size+=b.length;if(size>1048576)return res.writeHead(413).end();parts.push(b);}
    const body=Buffer.concat(parts),given=Buffer.from(String(req.headers['x-twitter-webhooks-signature-oauth2']??req.headers['x-twitter-webhooks-signature']??'')),expected=Buffer.from(mac(body));
    if(given.length!==expected.length||!timingSafeEqual(given,expected))return res.writeHead(401).end();
    let e;try{e=JSON.parse(body);}catch{return res.writeHead(400).end();}
    const work=queue.then(async()=>{for(const s of await xSignals(e,myId,getUser))await deliver(s);});queue=work.catch(()=>{});await work;res.writeHead(200).end();
  }catch{res.writeHead(503).end();}});
}
