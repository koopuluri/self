import test from 'node:test';
import assert from 'node:assert/strict';
import { browserTrail } from '../lib/browser-trail.ts';

test('one beat for opening the preview, even when it replaces its history state', () => {
  const changed = browserTrail(), preview = 'http://127.0.0.1:3100/stream-app';
  const visits = [preview]; // The open action writes this beat before mounting the viewer.
  for (const url of [preview, preview, `${preview}#details`, `${preview}#details`, preview, `${preview}#details`]) {
    if (changed(url)) visits.push(url);
  }
  assert.deepEqual(visits, [preview, `${preview}#details`, preview, `${preview}#details`]);
});

test('ignore subframes and non-pages; the first landing belongs to the open, even after a redirect', () => {
  const changed = browserTrail();
  assert.equal(changed('about:blank'), false);
  assert.equal(changed('https://example.com/embed', false), false);
  assert.equal(changed('https://example.com/landing'), false);
  assert.equal(changed('https://example.com/frame', false), false);
  assert.equal(changed('https://example.com/landing'), false);
  assert.equal(changed('https://example.com/next'), true);
});
