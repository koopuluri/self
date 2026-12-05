// One-shot desktop entry point for an explicitly authorized artifact publication.
const {app,safeStorage}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),{createHash}=require('node:crypto');
app.setName('stream');app.dock?.hide();
app.whenReady().then(async()=>{
  const [id,source,mode,parent,text,...extra]=process.argv.slice(2),root=await fs.realpath(process.cwd());
  const directory=path.join(app.getPath('appData'),'local.self.stream',createHash('sha256').update(root).digest('hex'));
  const {artifactDraft}=await import('../../host/artifact-post.mjs'),{SocialPost}=await import('../../host/social-post.mjs'),{XConnection}=await import('../../host/x-connection.mjs');
  const publisher=new SocialPost({root,directory,x:new XConnection({directory,safeStorage}),confirm:async()=>true});
  if(id==='--tweet'){
    if(!/^\d+$/.test(source||'')||!mode?.trim()||process.argv.length!==5)throw Error('Expected source beat and exact approved text.');
    console.log(await publisher.review({target:'x',ids:[Number(source)],text:mode}));return;
  }
  if(!/^[a-z0-9][a-z0-9-]{0,119}$/i.test(id||'')||!/^\d+$/.test(source||''))throw Error('Expected artifact and source beat.');
  const file=path.join(root,'<3/artifacts',id+'.md');if(await fs.realpath(file)!==file)throw Error('Choose original artifact.');
  const saved=(await fs.readFile(file,'utf8')).match(/^\[view on X\]\((https:\/\/x\.com\/koopuluri\/status\/\d+)\)$/mi);
  let reply;
  if(mode!==undefined){
    if(mode!=='--reply'||!/^https:\/\/x\.com\/koopuluri\/status\/\d+$/.test(parent)||!text?.trim()||extra.length)throw Error('Expected --reply <own parent URL> <exact text>.');
    reply={artifact:id,text,replyTo:parent};
  }
  if(!reply&&saved){console.log('Already published: '+saved[1]);return;}
  console.log(await publisher.review({target:'x',ids:[Number(source)],...(reply||await artifactDraft(root,id))}));
}).then(()=>app.quit(),error=>{console.error(error.message);app.exit(1);});
