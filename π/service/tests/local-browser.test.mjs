import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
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

test('signed-in background tabs use saved cookies after restart and stay scoped to each task',
  {skip: !process.env.PI_BROWSER_FIXTURE}, async t => {
    const runtime = await fs.mkdtemp(path.join(os.tmpdir(),'pi-browser-test-'));
    const first = new LocalBrowser(runtime);
    const browser = new LocalBrowser(runtime);
    const server = http.createServer((req,res) => {
      if (req.url === '/signin') res.setHeader('Set-Cookie','account=fixture; Path=/; Max-Age=3600; HttpOnly; SameSite=Lax');
      res.setHeader('Content-Type','text/html');
      res.end('<h1>' + (req.headers.cookie?.includes('account=fixture') ? 'Signed in' : 'Fixture') +
        '</h1><label>Draft<input></label><button onclick="document.querySelector(\'output\').innerText=document.querySelector(\'input\').value">Save draft</button><output></output>');
    });
    server.listen(0,'127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      await first.closeContext();
      await browser.closeContext();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      await fs.rm(runtime, {recursive:true, force:true});
    });
    const base = 'http://127.0.0.1:' + server.address().port;
    await first.run('login-fixture', {action:'open',url:base+'/signin'});
    const version = await first.context.newPage();
    await version.goto('chrome://version');
    assert.equal(await version.locator('#executable_path').innerText(), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
    await first.finish('login-fixture');
    const screen = await browser.run('write', {action:'open',url:base});
    assert.match(screen.page, /Signed in/);
    const field = /textbox "Draft".*?\[ref=(\w+)\]/.exec(screen.page)[1];
    const button = /button "Save draft".*?\[ref=(\w+)\]/.exec(screen.page)[1];
    await browser.run('write',{action:'fill', ref:field, text:'draft saved'});
    const saved = await browser.run('write',{action:'click',ref:button});
    assert.match(saved.page,/status \[ref=\w+\]: draft saved/);
    assert.equal((await browser.run('write',{action:'screenshot'})).mimeType,'image/jpeg');
    assert.deepEqual(await browser.run('read',{action:'tabs'}), []);
    await assert.rejects(browser.run('read',{action:'read', tab:screen.tab}), /No such/);
    await browser.run('read',{action:'open',url:base});
    await browser.finish('write');
    assert.match((await browser.run('read',{action:'read'})).page,/Signed in/);
    await browser.finish('read');
  });

test('private console pages cannot return a DOM snapshot, screenshot or callback URL', async () => {
  const browser = new LocalBrowser('/unused');
  const url = 'https://console.x.com/accounts/1/apps/2';
  await assert.rejects(browser.run('one', {action:'open', url}), /private/);
  browser.tabs.set(1, {thread:'one', page:{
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
