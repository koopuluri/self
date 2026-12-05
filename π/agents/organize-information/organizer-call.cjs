// One-shot organizer, using the existing ChatGPT plan connector. No provider change,
// service adoption, model tools, automatic schedule or alternative billing path.
const { app,safeStorage }=require('electron');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../../..'),work=path.join(root,'π/.runtime/organize-information');
process.umask(0o077); process.env.PI_LOG_MODEL_PAYLOADS='0';app.setName('stream');
app.setPath('userData',fs.mkdtempSync(require('os').tmpdir()+'/organizer-host-'));app.dock?.hide();
app.whenReady().then(async()=>{
 const {builtinModels}=await import('@earendil-works/pi-ai/providers/all');const {modelForPlan}=await import('../../host/chatgpt.mjs'),{PlanConnection}=await import('../../host/plan.mjs'),{modelCall}=await import('../../host/model-call.mjs');
 const cfg={provider:'chatgpt',model:'gpt-6-luna',reasoning:'low'}, catalog=builtinModels(),model=modelForPlan(catalog,cfg.model);
 const plan=new PlanConnection({directory:path.join(app.getPath('appData'),'local.self.stream',crypto.createHash('sha256').update(fs.realpathSync(root)).digest('hex')),safeStorage,appName:'stream'});
 const agent={catalog,plan:a=>plan.handle(a),store:{pi:path.join(root,'π')},instructionsFile:path.join(root,'AGENTS.md'),logWrites:Promise.resolve()};
 const dir=__dirname;const read=k=>fs.readFileSync(path.join(dir,k),'utf8');const brief=read('brief.md'),prompts={beats:read('beats.md'),episodes:read('episodes.md')};
 const fmt={episodes:'JSON array of {"title":string,"summary":string,"members":[id,...],"support":[id,...]}. Omit independent beats; [] is a valid result. IDs are integers.',beats:'JSON array of {"id":integer,"summary":string,"tags":[string,...]}. One entry per target ID. Answer in target order. Keep each line short.'};
 const invoke=async(stage,data,label)=>{const res=await modelCall(agent,cfg,model,{systemPrompt:[brief,prompts[stage],fmt[stage],'Return only valid JSON.'].join('\n'),messages:[{role:'user',content:JSON.stringify(data),timestamp:Date.now()}]},new AbortController().signal,{agent:'organize-information',job:label});return JSON.parse(res.content.filter(x=>x.type==='text').map(x=>x.text).join('').trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));};
 await (await import('./organizer-jobs.mjs')).run({root,work,invoke,prompts:[brief,prompts,fmt],mode:process.argv[2]});app.exit(0);
}).catch(e=>{console.error(e.message);app.exit(1)});
