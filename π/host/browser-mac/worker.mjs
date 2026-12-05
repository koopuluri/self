import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomInt} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {LocalBrowser, browserTool} from '../local-browser.mjs';
import {pointAt} from './pointer.mjs';

export function browserServer(browser) {
  return http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1') { res.writeHead(404).end(); return; }
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 256 * 1024) throw Error('Browser request too large.');
        chunks.push(chunk);
      }
      const {method, thread, args} = JSON.parse(Buffer.concat(chunks));
      if (thread !== undefined && (typeof thread !== 'string' || !thread)) throw Error('Invalid thread.');
      let value;
      switch (method) {
        case 'status': value = 'ready'; break;
        case 'login': value = await browser.login(args.url, thread); break;
        case 'ready': value = await browser.serial(() => browser.ready(thread)); break;
        case 'finish': if (!thread) throw Error('Choose a task.'); await browser.finish(thread); break;
        case 'run':
          if (!thread || !browserTool.parameters.properties.action.enum.includes(args.action)) throw Error('Invalid browser action.');
          value = await browser.run(thread, args, controller.signal);
          break;
        default: throw Error('Unknown browser request.');
      }
      res.end(JSON.stringify({ok:true, value}));
    } catch (error) { res.end(JSON.stringify({ok:false, error:error.message})); }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const root = path.join(os.homedir(), '.pi-browser');
  const socket = path.join(root, 'worker.sock');
  await fs.mkdir(root, {recursive:true, mode:0o700});
  // launchd owns the single worker instance. A crash may leave its socket on disk.
  await fs.rm(socket, {force:true});
  const browser = new LocalBrowser(root, pointAt);
  browser.nextTab = randomInt(1, 2 ** 40);
  browserServer(browser).listen(socket);
}
