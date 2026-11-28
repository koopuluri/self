import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { LocalBrowser, browserLoginCommand } from '../local-browser.mjs';

test('a direct request to sign in opens the human browser path', async () => {
  const { Coordinator } = await import('../agent.mjs');
  const calls = [];
  const coordinator = {browser:{login: site => { calls.push(site); return 'opened'; }}};
  for (const text of ["let's log into x.com on your browser", 'please sign in to x.com', 'browser login x.com']) {
    assert.equal(await Coordinator.prototype.localControl.call(coordinator, text), 'opened');
  }
  assert.deepEqual(calls, ['x.com','x.com','x.com']);
  assert.equal(browserLoginCommand('check whether I am signed in to x.com'), undefined);
  const browser = new LocalBrowser('/unused');
  browser.login = async (site, thread) => `opened ${site} for ${thread}`;
  assert.deepEqual(await browser.run('task',{action:'login',url:'x.com'}), {waiting:true,question:'opened x.com for task'});
});

test('login and open validate website addresses before launching a browser', async () => {
  const browser = new LocalBrowser('/unused');
  await assert.rejects(browser.login('file:///etc/hosts'), /HTTP/);
  await assert.rejects(browser.run('one', {action:'open', url:'https://user:pass@example.org'}), /without credentials/);
  await assert.rejects(browser.run('one', {action:'read', tab:1}), /No such/);
});

test('an existing manual Chrome profile can be connected without quitting', async t => {
  const runtime = await fs.mkdtemp(path.join(os.tmpdir(),'pi-chrome-setup-'));
  t.after(() => fs.rm(runtime, {recursive:true, force:true}));
  const browser = new LocalBrowser(runtime);
  const opened = [];
  browser.showInChrome = async url => opened.push(url);
  await fs.mkdir(browser.profile);
  await fs.symlink('fixture-' + process.pid, path.join(browser.profile,'SingletonLock'));
  const site = 'https://example.org/';
  assert.match(await browser.login(site), /browser ready/);
  assert.equal((await browser.run('task', {action:'open',url:site})).waiting, true);
  assert.deepEqual(opened, [site]);
  assert.equal(browser.ready(), true);
  const result = await browser.run('task', {action:'open',url:site});
  assert.equal(result.waiting, true);
  assert.match(result.question, /Allow remote debugging/);
  assert.deepEqual(opened, [site, 'chrome://inspect/#remote-debugging']);
});

test('visible task tabs share the open Chrome session and leave human tabs alone',
  {skip: !process.env.PI_BROWSER_FIXTURE}, async t => {
    const runtime = await fs.mkdtemp(path.join(os.tmpdir(),'pi-browser-test-'));
    const browser = new LocalBrowser(runtime);
    const server = http.createServer((req,res) => {
      if (req.url === '/signin') res.setHeader('Set-Cookie','account=fixture; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax');
      res.setHeader('Content-Type','text/html');
      res.end('<h1>' + (req.headers.cookie?.includes('account=fixture') ? 'Signed in' : 'Fixture') +
        '</h1><label>Draft<input></label><button onclick="document.querySelector(\'output\').innerText=document.querySelector(\'input\').value">Save draft</button><output></output>');
    });
    server.listen(0,'127.0.0.1');
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    // Only the isolated fixture supplies a port at launch in lieu of clicking Chrome's consent dialog.
    const executable = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const child = spawn(executable, ['--user-data-dir=' + browser.profile, '--remote-debugging-port=0',
      '--no-first-run', '--no-default-browser-check', '--disable-background-mode', base + '/signin'], {stdio:'ignore'});
    const closed = once(child, 'exit');
    t.after(async () => {
      child.kill();
      await closed;
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await fs.rm(runtime, {recursive:true, force:true});
    });
    await once(child, 'spawn');
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await fs.stat(path.join(browser.profile,'DevToolsActivePort')).catch(() => false)) break;
      await delay(100);
    }
    assert.equal(await browser.connect(), undefined);
    const human = browser.context.pages().find(page => page.url() === base + '/signin') ?? browser.context.pages()[0];
    await human.waitForURL(base + '/signin');
    await human.getByRole('heading').waitFor();
    const screen = await browser.run('write', {action:'open',url:base});
    assert.match(screen.page, /Signed in/);
    const work = browser.tabs.get(screen.tab).page;
    assert.equal(await work.evaluate(() => document.visibilityState), 'visible');
    assert.equal(await human.evaluate(() => document.visibilityState), 'hidden');
    assert.deepEqual((await browser.run('write',{action:'tabs'})).map(tab => tab.tab), [screen.tab]);
    const field = /textbox "Draft".*?\[ref=(\w+)\]/.exec(screen.page)[1];
    const button = /button "Save draft".*?\[ref=(\w+)\]/.exec(screen.page)[1];
    await browser.run('write',{action:'fill', ref:field, text:'draft saved'});
    const saved = await browser.run('write',{action:'click',ref:button});
    assert.match(saved.page,/status \[ref=\w+\]: draft saved/);
    assert.equal((await browser.run('write',{action:'screenshot'})).mimeType,'image/jpeg');
    // On this static page hiding the pointer changes pixels at the click target.
    const box = await work.getByRole('button').boundingBox();
    const clip = {x:Math.floor(box.x + box.width / 2), y:Math.floor(box.y + box.height / 2), width:30, height:30};
    const withPointer = await work.screenshot({clip});
    await work.screencast.hideActions();
    assert.notDeepEqual(await work.screenshot({clip}), withPointer);
    const handoff = await browser.run('write',{action:'handoff'});
    assert.equal(handoff.waiting, true);
    await browser.finish('write');
    assert.equal(browser.ready('other'), false);
    assert.equal((await browser.run('other',{action:'open',url:base})).waiting, true);
    assert.equal(await browser.desktopBlocked(), true);
    assert.equal(browser.ready('write'), true);
    assert.match((await browser.run('write',{action:'read',tab:screen.tab})).page, /draft saved/);
    assert.deepEqual(await browser.run('read',{action:'tabs'}), []);
    await assert.rejects(browser.run('read',{action:'read', tab:screen.tab}), /No such/);
    await browser.run('read',{action:'open',url:base});
    await browser.finish('write');
    assert.match((await browser.run('read',{action:'read'})).page,/Signed in/);
    await browser.finish('read');
    assert.deepEqual(browser.context.pages(), [human]);
    assert.equal(await browser.profileInUse(), true);
  });

test('private console pages cannot return a DOM snapshot, screenshot or callback URL', async () => {
  const browser = new LocalBrowser('/unused');
  const url = 'https://console.x.com/accounts/1/apps/2';
  await assert.rejects(browser.run('one', {action:'open', url}), /private/);
  browser.tabs.set(1, {thread:'one', page:{
    bringToFront: async () => {},
    url: () => 'https://localhost/callback?code=fixture',
    frames: () => [{url: () => url}],
  }});
  for (const action of ['read','screenshot','click']) {
    await assert.rejects(browser.run('one', {action, tab:1}), /private/);
  }
  assert.deepEqual(await browser.run('one', {action:'tabs'}), [{tab:1,url:'[private page]'}]);
});

test('tool output redacts X bearer tokens and OAuth secrets', async () => {
  const {redactCredentials} = await import('../credential-safety.mjs');
  const bearer = 'A'.repeat(20) + 'sample12%3D' + 'abcdef123'.repeat(5);
  const secret = 'sample-client-fixture'.repeat(2);
  assert.equal(redactCredentials(bearer), '[redacted]');
  assert.equal(redactCredentials('client_secret="'+secret+'"'), 'client_secret="[redacted]"');
});
