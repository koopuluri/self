import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { browserCallback } from './plan.mjs';
import { atomicWrite } from './io.mjs';
const required = ['https://www.googleapis.com/auth/youtube.upload','https://www.googleapis.com/auth/youtube.readonly'];
const tokenURL = 'https://oauth2.googleapis.com/token';
export class YouTubeConnection {
  constructor({directory, safeStorage, openBrowser, pickClient, request=fetch, callback=browserCallback}) {
    Object.assign(this,{file:path.join(directory,'youtube-session.bin'),safeStorage,openBrowser,pickClient,request,callback});
  }
  async saved() {
    try { return JSON.parse(this.safeStorage.decryptString(await fs.readFile(this.file))); }
    catch(e){if(e.code==='ENOENT')return null;throw e;}
  }
  write(record){return atomicWrite(this.file,this.safeStorage.encryptString(JSON.stringify(record)));}
  async handle(action){
    if(action==='youtube-status'){
      if(this.pending)return 'YouTube connection in progress.';
      if(this.problem)return this.problem;
      const s=await this.saved();return s?`YouTube authorization saved for ${s.handle}.`:'YouTube is not connected.';
    }
    if(action!=='youtube-connect')throw Error('Unknown YouTube operation.');
    if(this.pending)return 'YouTube connection already in progress.';
    if(!this.safeStorage.isEncryptionAvailable())return 'Unlock macOS Keychain before connecting YouTube.';
    this.problem=null;
    this.pending=this.connect().catch(e=>{this.problem=e instanceof SetupError?e.message:'YouTube setup did not finish. Check the desktop client, consent screen and Keychain.';}).finally(()=>{this.pending=null;});
    return 'Choose the downloaded Google desktop OAuth client JSON in the Mac dialog. Approve channel lookup and uploads in the browser, then check /YouTube status.';
  }
  async connect(){
    const file=await this.pickClient();if(!file)throw new SetupError('YouTube setup cancelled.');
    if((await fs.stat(file)).size>65536)throw new SetupError('Choose a Google desktop OAuth client JSON.');
    const app=JSON.parse(await fs.readFile(file,'utf8')).installed;
    if(!app || !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(app.client_id) || !app.client_secret)throw new SetupError('Choose a Google desktop OAuth client JSON.');
    const state=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');let redirect;
    const returned=await this.callback(state,AbortSignal.timeout(300000),async uri=>{
      redirect=uri;const q=new URLSearchParams({client_id:app.client_id,redirect_uri:uri,response_type:'code',scope:required.join(' '),state,access_type:'offline',prompt:'consent',code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')});
      await this.openBrowser('https://accounts.google.com/o/oauth2/v2/auth?'+q);
    },{pathname:'/'});
    if(returned.searchParams.has('error'))throw new SetupError('YouTube authorization declined.');
    const token=await this.request(tokenURL,{method:'POST',body:new URLSearchParams({client_id:app.client_id,client_secret:app.client_secret,grant_type:'authorization_code',code:returned.searchParams.get('code'),code_verifier:verifier,redirect_uri:redirect}),redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!token.ok)throw new SetupError(`Google declined the token exchange (HTTP ${token.status}).`);
    const t=await token.json();if(!t.refresh_token||!t.access_token||!(t.expires_in>0)||!required.every(s=>t.scope?.split(' ').includes(s)))throw new SetupError('Google did not grant channel lookup and upload access.');
    const profile=await this.request('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',{headers:{Authorization:'Bearer '+t.access_token},redirect:'error',signal:AbortSignal.timeout(20000)});
    if(!profile.ok)throw new SetupError(`YouTube channel lookup failed (HTTP ${profile.status}). Check YouTube Data API v3 is enabled.`);
    const {items}=await profile.json();const ch=items?.[0];if(items?.length!==1||!ch?.id||!/^@koopuluri$/i.test(ch.snippet?.customUrl??''))throw new SetupError('Select the YouTube channel @koopuluri. No new connection was saved.');
    await this.write({clientId:app.client_id,clientSecret:app.client_secret,userId:ch.id,handle:ch.snippet.customUrl,access:t.access_token,refresh:t.refresh_token,expiresAt:Date.now()+1000*t.expires_in});
  }
}
class SetupError extends Error {}
