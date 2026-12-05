import fs from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {Readable} from 'node:stream';
import {setTimeout as delay} from 'node:timers/promises';
import {xSubscriptions,xSignals} from './x-signals.mjs';
import {atomicWrite} from './io.mjs';
import {listenerScopes} from './x-connection.mjs';
const api='https://api.x.com/2/';
export class XListener {
  constructor({directory,safeStorage,x,promptBearer,request=fetch}){Object.assign(this,{file:path.join(directory,'x-listener.bin'),safeStorage,x,promptBearer,request,status:'off'});}
  async restore(){let bytes;try{bytes=await fs.readFile(this.file);}catch(e){if(e.code==='ENOENT')return;throw e;}this.start(this.safeStorage.decryptString(bytes));}
  async enable(){if(this.controller)return this.status;this.controller=new AbortController();this.status='waiting for X authorization';this.setup().catch(e=>{this.status=e.safe||'setup did not finish; retry /listen to X';this.controller=null;});return 'Approve inbox access on X. If asked, enter the Stream app bearer token in the private Mac dialog, not in chat.';}
  async setup(){if(!this.safeStorage.isEncryptionAvailable())throw Error();await this.x.connect(listenerScopes);const r=await this.x.saved();if(r.handle.toLowerCase()!=='koopuluri')throw Error();const token=(await this.promptBearer()).trim();if(!token)throw Error();const options=(bearer,more={})=>({...more,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:'Bearer '+bearer,'Content-Type':'application/json'}});const check=async res=>{if(!res.ok)throw Object.assign(Error(),{safe:`X rejected listener setup (HTTP ${res.status}); not listening.`});return res;};
    for(const sub of xSubscriptions(r.userId))await check(await this.request(api+'activity/subscriptions',options(r.access,{method:'POST',body:JSON.stringify({...sub,tag:'stream-inbound'})})));
    await atomicWrite(this.file,this.safeStorage.encryptString(token));this.start(token);
  }
  start(token){this.controller??=new AbortController();this.loop(token,this.controller.signal).catch(()=>{this.status='stopped; check X authorization';this.controller=null;});}
  async loop(token,signal){const record=await this.x.saved();if(!record||record.handle.toLowerCase()!=='koopuluri')throw Error();const headers={Authorization:'Bearer '+token};let wait=1000;
    while(!signal.aborted){this.status='connecting';try{const res=await this.request(api+'activity/stream',{headers,signal,redirect:'error'});if(!res.ok){await res.body?.cancel();if([400,401,402,403,404].includes(res.status)){this.status=`off (X HTTP ${res.status})`;this.controller=null;return;}throw Error();}this.status='listening';const lines=createInterface({input:Readable.fromWeb(res.body),crlfDelay:Infinity});try{for await(const line of lines){if(!line.trim())continue;const event=JSON.parse(line);for(const s of await xSignals(event,record.userId,async id=>{const u=await this.request(api+`users/${id}?user.fields=verified,profile_image_url`,{headers,signal:AbortSignal.timeout(8000),redirect:'error'});if(!u.ok)return null;return (await u.json()).data;}))await this.deliver(s);wait=1000;}}finally{lines.close();}}catch{}this.status='disconnected; retrying';await delay(wait,undefined,{signal});wait=Math.min(120000,wait*2);}
  }
}
