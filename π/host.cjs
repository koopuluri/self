const { app, safeStorage, shell, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const root = process.env.PI_SELF_ROOT;
if (!root) throw new Error('Set PI_SELF_ROOT to the workspace.');
const appName = 'stream';
// Retain the Keychain encryption identity across the service extraction.
app.setName(appName);
app.setPath('userData', path.join(root, 'π/.runtime/pi-host-v1'));
app.dock?.hide();
if (!app.requestSingleInstanceLock()) { app.quit(); return; }
app.whenReady().then(async () => {
  const { setTimeout: delay } = require('node:timers/promises');
  const legacy = path.join(root,'π/.runtime/pi-service.json');
  while (true) {
    try {
      const {pid} = JSON.parse(await fs.readFile(legacy,'utf8'));
      process.kill(pid,0);
    } catch (e) { if (['ENOENT','ESRCH'].includes(e.code)) break; throw e; }
    await delay(500);
  }
  // A pre-v1 writing session owns these threads until its ordinary close.
  // Its first v1 successor creates the mailbox when opening the document.
  const inbox = path.join(root,'π/.runtime/mailbox-v1/in');
  const legacyDocument = await fs.stat(path.join(root,'<3/stream/stream.md')).catch(()=>null);
  while (legacyDocument && !await fs.stat(inbox).catch(()=>null)) await delay(500);
  const { PlanConnection } = await import('./host/plan.mjs');
  const canonical = await fs.realpath(root);
  const connections = { safeStorage, appName, openBrowser: url => shell.openExternal(url),
    directory: path.join(app.getPath('appData'),'local.self.stream',createHash('sha256').update(canonical).digest('hex')) };
  const plan = new PlanConnection(connections);
  const { XConnection } = await import('./host/x-connection.mjs');
  const x = new XConnection(connections);
  const { YouTubeConnection } = await import('./host/youtube-connection.mjs');
  const youtube = new YouTubeConnection({ ...connections, pickClient: async () => {
    const picked = await dialog.showOpenDialog({ title:'Choose the Google desktop OAuth client JSON', properties:['openFile'], filters:[{name:'Google OAuth client',extensions:['json']}] });
    return picked.canceled ? null : picked.filePaths[0];
  }});
  const { SocialPost } = await import('./host/social-post.mjs');
  const publisher = new SocialPost({ root:canonical,directory:connections.directory,x,youtube,confirm:async ()=>true }); // Only chatPost consumes a writer-approved preview.
  const { XListener } = await import('./host/x-listener.mjs');
  const { signalThread } = await import('./host/x-webhook.mjs');
  const listener=new XListener({...connections,x,promptBearer:async()=>{
    const run=require('node:util').promisify(require('node:child_process').execFile);
    return (await run('/usr/bin/osascript',['-e','text returned of (display dialog "Enter the app-only Bearer Token for Stream by koopuluri." default answer "" with hidden answer with title "X listener")'],{timeout:180000})).stdout;
  }});
  const { startWorker } = await import('./worker.mjs');
  const {agent} = await startWorker(root, async (action, data) => {
    if(action==='video-identity'){if(!/^<3\/stream\/assets\/[^/]+\.(mp4|mov|webm)$/i.test(data))throw Error('Choose an original video beat.');const f=path.join(canonical,data);if(await fs.realpath(f)!==f)throw Error('Choose the original video.');const st=await fs.stat(f);return {bytes:st.size,modified:st.mtimeMs};}
    if(action==='x-listen')return listener.enable();
    if(action==='x-listener-status')return 'X listener: '+listener.status+'.';
    if (action === 'social-publish') return publisher.review(data);
    if (['x-connect','youtube-connect'].includes(action) && publisher.busy) return 'Finish the open publication preview first.';
    if (['youtube-status','youtube-connect'].includes(action)) return youtube.handle(action);
    if (['x-status','x-connect'].includes(action)) return x.handle(action);
    return plan.handle(action);
  },
    async () => !x.pending && !youtube.pending && !publisher.busy && (await fs.realpath(path.join(root,'π/.runtime/selected-service'))) !== __dirname, () => app.quit());
  listener.deliver=s=>signalThread(agent,s);
  if(process.env.PI_X_WEBHOOK_ENABLED!=='1')await listener.restore().catch(()=>{listener.status='off; reconnect X';});
  if(process.env.PI_X_WEBHOOK_ENABLED==='1') {
    const {xWebhook,signalThread}=await import('./host/x-webhook.mjs');
    const saved=await x.saved();
    if(!saved||saved.handle.toLowerCase()!=='koopuluri')throw Error('Connect @koopuluri before enabling webhook delivery.');
    const server=xWebhook({secret:process.env.PI_X_WEBHOOK_SECRET,myId:saved.userId,
      getUser:async id=>{
        const r=await fetch(`https://api.x.com/2/users/${id}?user.fields=verified,profile_image_url`,{headers:{Authorization:'Bearer '+process.env.PI_X_APP_BEARER},redirect:'error',signal:AbortSignal.timeout(4000)});
        if(r.status===404)return null;if(!r.ok)throw Error('Profile lookup unavailable.');return (await r.json()).data;
      },deliver:s=>signalThread(agent,s)});
    server.listen(48373,'127.0.0.1');
  }
  const { atomicWrite } = await import('./host/io.mjs');
  await atomicWrite(path.join(root,'π/.runtime/worker.json'), JSON.stringify({ pid: process.pid, version: 1, release:__dirname }));
}).catch(e => { console.error(e); app.exit(1); });
