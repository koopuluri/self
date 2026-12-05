import {execFile} from 'node:child_process';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {LocalBrowser} from './local-browser.mjs';

const relay = 'exec /usr/bin/curl --silent --show-error --fail --max-time 55 --unix-socket "$HOME/.pi-browser/worker.sock" --data-binary @- http://localhost/v1';

class BrowserUnavailable extends Error {}

export class RemoteBrowser {
  constructor(host, runtime) {
    if (host !== null && !/^(?:[a-zA-Z0-9_][\w.-]*@)?[a-zA-Z0-9][\w.-]*$/.test(host)) throw Error('Invalid browser Mac SSH destination.');
    this.host = host;
    this.localGuard = new LocalBrowser(runtime);
    this.active = new Set();
    this.handoffs = new Set();
  }
  desktopBlocked() { return this.localGuard.desktopBlocked(); }
  request(method, thread, args, signal) {
    signal?.throwIfAborted();
    if (!this.host) throw new BrowserUnavailable('π is waiting for its browser Mac to be paired.');
    return new Promise((resolve, reject) => {
      const child = execFile('/usr/bin/ssh', ['-T','-oBatchMode=yes','-oStrictHostKeyChecking=yes',
        '-oConnectTimeout=5','-oServerAliveInterval=5','-oServerAliveCountMax=2',this.host,relay],
      {timeout:65000,maxBuffer:24*1024*1024,signal}, (error, stdout) => {
        if (error) {
          reject(signal?.aborted ? signal.reason : new BrowserUnavailable('Could not reach π’s browser worker. Check Remote Login, the worker, and the signed-in Mac.'));
          return;
        }
        try {
          const reply = JSON.parse(stdout);
          if (reply.ok !== true) throw Error(reply.error || 'Invalid browser worker reply.');
          resolve(reply.value);
        } catch (e) { reject(e); }
      });
      child.stdin.on('error', () => {}); // ssh reports connection failures in its exit status
      child.stdin.end(JSON.stringify({method,thread,args}));
    });
  }
  async run(thread, args, signal) {
    this.active.add(thread);
    try {
      const value = await this.request('run', thread, args, signal);
      if (value?.waiting) this.handoffs.add(thread);
      return value;
    } catch (e) {
      signal?.throwIfAborted();
      if (!(e instanceof BrowserUnavailable)) throw e;
      if (!this.host) return {waiting:true,question:e.message};
      return {waiting:true,question:e.message + ' Check the browser Mac before continuing. The last action may already have happened.'};
    }
  }
  async login(site, thread) {
    if (!this.host) return 'π is waiting for its browser Mac to be paired.';
    const result = await this.request('login',thread,{url:site});
    this.handoffs.add(thread);
    return result;
  }
  async ready(thread, resumedBrowser = false) {
    if (!this.host) return false;
    if (thread !== undefined && !resumedBrowser && !this.handoffs.has(thread)) return false;
    let result;
    try { result = await this.request('ready',thread); }
    catch (error) {
      // Keep a submitted thread reply when its browser Mac is asleep.
      // The next browser action will pause the task with the connection status.
      if (thread !== undefined && error instanceof BrowserUnavailable) return false;
      throw error;
    }
    this.handoffs.delete(thread);
    return result;
  }
  async finish(thread) {
    if (!this.active.has(thread)) return;
    if (this.host) await this.request('finish',thread);
    this.active.delete(thread);
    this.handoffs.delete(thread);
  }
}

export function configuredBrowser(runtime) {
  let host;
  try { host = readFileSync(path.join(runtime,'browser-ssh-host'),'utf8').trim(); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return new LocalBrowser(runtime);
  }
  return new RemoteBrowser(host === 'awaiting-pairing' ? null : host,runtime);
}
