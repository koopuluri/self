// Runs on the browser Mac, inside a freshly staged worker release.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import './worker.mjs';

const home = os.homedir();
const root = path.join(home,'.pi-browser');
const label = 'local.self.pi.browser';
const domain = 'gui/' + process.getuid();
const agentDir = path.join(home,'Library/LaunchAgents');
const file = path.join(agentDir,label + '.plist');
const entry = fileURLToPath(new URL('./worker.mjs',import.meta.url));
const launch = (...args) => execFileSync('/bin/launchctl',args,{stdio:'pipe'});
await fs.access('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',fs.constants.X_OK);
launch('print',domain); // The worker belongs to the signed-in desktop user.
await fs.mkdir(agentDir,{recursive:true});
const previous = await fs.readFile(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
const staged = file + '.' + process.pid;
const plist = {Label:label,ProgramArguments:[process.execPath,entry],RunAtLoad:true,KeepAlive:true,
  LimitLoadToSessionType:'Aqua',StandardErrorPath:path.join(root,'worker.log')};
await fs.writeFile(staged,JSON.stringify(plist),{mode:0o600,flag:'wx'});
execFileSync('/usr/bin/plutil',['-convert','xml1',staged]);
let loaded = true;
try { launch('print',domain+'/'+label); } catch { loaded = false; }
if (loaded) launch('bootout',domain+'/'+label);
try {
  await fs.rename(staged,file);
  launch('bootstrap',domain,file);
  for (let i=0; ; i++) {
    try {
      const reply = execFileSync('/usr/bin/curl',['-fsS','--max-time','2','--unix-socket',path.join(root,'worker.sock'),
        '--data-binary','{"method":"status"}','http://localhost/v1'],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
      if (JSON.parse(reply).value === 'ready') break;
    } catch {}
    if (i >= 39) throw Error('Browser worker failed to start. See ~/.pi-browser/worker.log on the browser Mac.');
    await new Promise(resolve=>setTimeout(resolve,250));
  }
} catch (error) {
  try { launch('bootout',domain+'/'+label); } catch {}
  if (previous) {
    await fs.writeFile(file,previous);
    if (loaded) launch('bootstrap',domain,file);
  } else { await fs.rm(file,{force:true}); }
  throw error;
}
console.log('Browser worker is ready in the signed-in desktop session.');
