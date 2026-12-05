import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {configuredBrowser, RemoteBrowser} from '../host/remote-browser.mjs';
import {LocalBrowser} from '../host/local-browser.mjs';
import {browserServer} from '../host/browser-mac/worker.mjs';

test('choosing the second Mac prevents a local launch even before pairing', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'pi-browser-config-'));
  t.after(() => fs.rm(dir,{recursive:true,force:true}));
  const file = path.join(dir,'browser-ssh-host');
  assert.ok(configuredBrowser(dir) instanceof LocalBrowser);
  await fs.writeFile(file,'awaiting-pairing');
  const pending = configuredBrowser(dir);
  assert.ok(pending instanceof RemoteBrowser);
  const result = await pending.run('task',{action:'open',url:'https://example.org'});
  assert.equal(result.waiting,true);
  assert.match(result.question,/paired/);
  assert.match(await pending.login('example.org'),/paired/);
  for (const invalid of ['','-oProxyCommand=foo','a b']) {
    await fs.writeFile(file,invalid);
    assert.throws(() => configuredBrowser(dir),/Invalid/);
  }
  await fs.writeFile(file,'pi@browser.local');
  assert.equal(configuredBrowser(dir).host,'pi@browser.local');
});

test('the Mac worker accepts a private socket request and preserves thread ownership', async t => {
  const dir = await fs.mkdtemp('/tmp/pi-browser-worker-');
  const socket = path.join(dir,'worker.sock');
  const browser = new LocalBrowser(dir);
  browser.tabs.set(1,{thread:'one',page:{url:()=>'https://example.org/'}});
  const server = browserServer(browser);
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await fs.rm(dir,{recursive:true,force:true});
  });
  server.listen(socket);
  await once(server,'listening');
  async function send(body) {
    const {stdout} = await promisify(execFile)('/usr/bin/curl',['-fsS','--unix-socket',socket,'--data-binary',JSON.stringify(body),'http://localhost/v1']);
    return JSON.parse(stdout);
  }
  assert.deepEqual(await send({method:'status'}),{ok:true,value:'ready'});
  assert.deepEqual(await send({method:'run',thread:'other',args:{action:'tabs'}}),{ok:true,value:[]});
  assert.equal((await send({method:'run',thread:'one',args:{action:'tabs'}})).value[0].tab,1);
  assert.equal((await send({method:'run',thread:'two',args:{action:'read',tab:1}})).ok,false);
  assert.equal((await send({method:'run',thread:'one',args:{action:'unknown'}})).ok,false);
});

test('a Chrome click locates the visible cursor even inside a child frame',
  {skip:!process.env.PI_REMOTE_BROWSER_FIXTURE}, async t => {
    const {chromium} = await import('playwright-core');
    const {pointAt} = await import('../host/browser-mac/pointer.mjs');
    const chrome = await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless:true});
    t.after(()=>chrome.close());
    const page = await chrome.newPage();
    await page.setContent('<iframe srcdoc="<button>Test</button>"></iframe>');
    const button = page.frameLocator('iframe').getByRole('button');
    const points = [];
    for (let i=0; i<2; i++) await pointAt(page,button,{},undefined,async xy=>points.push(xy));
    assert.equal(points.length,2);
    assert.ok(points[0].every(Number.isFinite));
    assert.deepEqual(points[0],points[1]);
  });
