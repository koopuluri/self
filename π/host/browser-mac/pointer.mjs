import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec = promisify(execFile);
const cursor = fileURLToPath(new URL('./cursor.js', import.meta.url));

// Chrome supplies screen coordinates including browser chrome, zoom and frame offsets.
// Move only the system pointer. Playwright still checks the target before clicking.
async function moveCursor(point, signal) {
  await exec('/usr/bin/osascript', ['-l','JavaScript',cursor,...point.map(String)], {signal,timeout:4000});
}

export async function pointAt(page, element, args, signal, move = moveCursor) {
  let {x, y} = args;
  if (element) {
    await element.scrollIntoViewIfNeeded();
    const box = await element.boundingBox();
    if (!box) throw Error('The target is no longer visible. Read the page again.');
    x = box.x + box.width / 2;
    y = box.y + box.height / 2;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('Choose a visible target.');
  // A cross-origin child frame receives its own pointer events.
  const listeners = [];
  try {
    for (const frame of page.frames()) {
      listeners.push(await frame.evaluateHandle(() => {
        const state = {point:null, stop:() => window.removeEventListener('mousemove', record, true)};
        function record(event) {
          if (event.isTrusted) state.point = [event.screenX, event.screenY];
        }
        window.addEventListener('mousemove', record, true);
        return state;
      }));
    }
    await page.mouse.move(x, y);
    for (const listener of listeners) {
      const point = await listener.evaluate(state => state.point);
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) continue;
      await move(point, signal);
      return;
    }
    throw Error('Chrome could not locate the pointer on the desktop. Read the page again.');
  } finally {
    await Promise.allSettled(listeners.map(async listener => {
      try { await listener.evaluate(state => state.stop()); } finally { await listener.dispose(); }
    }));
  }
}
