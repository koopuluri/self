// Both the Markdown renderer and the local protocol enforce a single assets/ leaf.
function replyMedia(href) {
  if (!href.startsWith('assets/')) return;
  let name; try { name = decodeURIComponent(href.slice(7)); } catch { return; }
  if (!name || name.startsWith('.') || /[/\\\x00-\x1f\x7f?#%]/.test(name)) return;
  const ext = name.split('.').pop().toLowerCase();
  const kind = /^(png|jpg|jpeg|gif|webp|heic|heif)$/.test(ext) ? 'image' : /^(mov|mp4|m4v|webm)$/.test(ext) ? 'video' : /^(wav|mp3|m4a|ogg)$/.test(ext) ? 'audio' : null;
  if (kind && name.includes('.')) return {name, kind, key:encodeURIComponent(name)};
}
module.exports = {replyMedia};
