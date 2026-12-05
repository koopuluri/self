import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inventory, pageEntries, canonicalPath, resolveLink, prepareMarkdown, readDocument, essaySources } from '../lib/workspace.mjs';
function fixture(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'self-workspace-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (name, text) => { mkdirSync(path.dirname(path.join(root, name)), { recursive: true }); writeFileSync(path.join(root, name), text); };
  write('README.md', 'intro'); write('<3/README.md', '# expressions');
  write('<3/stream/notes/hello world.md', '# my note\n\nunchanged text');
  write('<3/stream/assets/photo.png', 'image');
  write('<3/artifacts/new-essay.md', '---\ntitle: My Essay\n---\n\nDraft');
  write('π/README.md', '# personal ai'); write('$/README.md', '# stock');
  return { root, write };
}
test('new records and essays appear without a selection list', t => {
  const { root, write } = fixture(t);
  assert(pageEntries(root).has('/%3C3/stream/notes/hello%20world'));
  write('<3/stream/chats/new.md', '# conversation');
  assert(pageEntries(root).has('/%3C3/stream/chats/new'));
  assert.deepEqual(essaySources(root), ['<3/artifacts/new-essay.md']);
  assert.equal(canonicalPath('<3/artifacts/new-essay.md'), '/new-essay');
});
test('runtime state, dependencies, symlinks and traversal cannot expose files', t => {
  const { root, write } = fixture(t);
  write('<3/artifacts/app/.env.local', 'secret'); write('<3/artifacts/app/node_modules/package/key.json', 'secret'); write('.ghost/private.md', 'secret');
  symlinkSync(path.join(root, '.ghost'), path.join(root, '<3/leak'));
  const files = inventory(root).files;
  assert(![...files.keys()].some(name => /secret|\.env|node_modules|leak|\.ghost/.test(name)));
  assert.equal(readDocument('../outside.md', root), null);
});
test('passive browsing is not a public document, media source or directory listing', t => {
  const { root, write } = fixture(t);
  write('<3/data/browsing/2026-12/visits.json', '{}');
  write('<3/data/browsing/page.png', 'image');
  const { files, directories } = inventory(root);
  assert.equal([...files.keys(), ...directories].some(name => name.startsWith('<3/data/browsing')), false);
  assert.equal([...pageEntries(root).keys()].some(route => route.startsWith('/%3C3/data/browsing')), false);
});
test('relative links, README links and symbol/space paths resolve', t => {
  const { root } = fixture(t);
  assert.equal(resolveLink('<3/README.md', 'stream/notes/', root), '/%3C3/stream/notes');
  assert.equal(resolveLink('<3/stream/notes/hello world.md', '../../artifacts/new-essay.md', root), '/new-essay');
  assert.equal(resolveLink('<3/stream/notes/hello world.md', '../../../π/README.md', root), '/%CF%80');
  assert.equal(resolveLink('<3/README.md', 'stream/notes/hello%20world.md#section', root), '/%3C3/stream/notes/hello%20world#section');
});
test('Obsidian embeds resolve without changing source records', t => {
  const { root } = fixture(t);
  assert.equal(prepareMarkdown('<3/stream/notes/hello world.md', '![[photo.png]]', root), '![photo.png](/api/files/%3C3/stream/assets/photo.png)');
  assert.equal(prepareMarkdown('<3/README.md', '[[new-essay|read this]]', root), '[read this](/new-essay)');
  assert.equal(readDocument('<3/stream/notes/hello world.md', root).markdown, '# my note\n\nunchanged text');
});

test('historical attachment paths resolve without rewriting transcripts', t => {
  const { root, write } = fixture(t);
  write('<3/stream/chats/old.md', '![original](../../assets/photo.png)');
  assert.equal(resolveLink('<3/stream/chats/old.md', '../../assets/photo.png', root), '/%3C3/stream/assets/photo.png');
  assert.equal(resolveLink('<3/stream/chats/old.md', '/Users/example/code/ghost/assets/photo.png', root), '/%3C3/stream/assets/photo.png');
  assert.equal(prepareMarkdown('<3/stream/chats/old.md', '![[assets/photo.png]]', root), '![assets/photo.png](/api/files/%3C3/stream/assets/photo.png)');
  assert.equal(readDocument('<3/stream/chats/old.md', root).markdown, '![original](../../assets/photo.png)');
});

test('artifact directories get short URLs without moving the README or its links', t => {
  const { root, write } = fixture(t);
  const dir = '<3/artifacts/my app';
  write(`${dir}/README.md`, '# my app\n\n[notes](docs/)');
  write(`${dir}/docs/README.md`, '# notes');
  write('<3/artifacts/no-readme/part.md', 'part');
  const routes = pageEntries(root);
  assert.deepEqual(routes.get('/my%20app'), { source: `${dir}/README.md`, directory: true });
  assert.deepEqual(routes.get('/%3C3/artifacts/my%20app'), routes.get('/my%20app'));
  assert.equal(canonicalPath(`${dir}/README.md`), '/my%20app');
  for (const href of ['artifacts/my app/', 'artifacts/my%20app/README.md']) {
    assert.equal(resolveLink('<3/README.md', href + '#use', root), '/my%20app#use');
  }
  assert.equal(resolveLink(`${dir}/README.md`, 'docs/', root), '/%3C3/artifacts/my%20app/docs');
  assert(!routes.has('/docs'));
  assert.deepEqual(routes.get('/no-readme'), { source: '<3/artifacts/no-readme', directory: true });
});

test('artifact directories cannot shadow an existing slug', t => {
  const { root, write } = fixture(t);
  write('<3/artifacts/example/README.md', '# example');
  assert.throws(() => pageEntries(root, ['example']), /Artifact route collision: \/example/);
  write('<3/artifacts/example.md', 'example');
  assert.throws(() => pageEntries(root), /Artifact route collision: \/example/);
});

test('posts use the authored opening, not a slug or generated headline', async t => {
  const { postOpening } = await import('../lib/post-opening.mjs');
  const { root, write } = fixture(t);
  const source = '<3/artifacts/id.md';
  write(source, '---\ndate: "2026-11-25"\n---\n\nopening line\n\nrest');
  assert.equal(readDocument(source, root).title, 'opening line');
  assert.equal(postOpening(readDocument(source, root).markdown), 'opening line');
  assert.equal(postOpening('\n## Principles\r\n## Design'), '## Principles');
  const long = 'A whole paragraph. '.repeat(18).trim();
  assert.equal(postOpening(long + '\ncontinued'), long);
});

test('post dates render with a comma and preserve historical precision', async () => {
  const { formatPostDate } = await import('../lib/post-date.mjs');
  assert.equal(formatPostDate('2026-11-25'), 'November 25, 2026');
  assert.equal(formatPostDate('2026-11-03'), 'November 3, 2026');
  assert.equal(formatPostDate('2026-08'), 'August 2026');
  assert.throws(() => formatPostDate('2026-02-30'));
});
