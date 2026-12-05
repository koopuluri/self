import path from 'node:path';
import { preserveAsset } from './store.mjs';
export async function attachMedia(root, file, name = path.basename(file)) {
  if (!/\.(png|jpe?g|webp|gif|heic|heif|mov|mp4|m4v|webm|mp3|wav|m4a|ogg)$/i.test(name)) throw new Error('Choose an image, video or audio file.');
  const {ref} = await preserveAsset(root, file, name);
  return `![${name.replace(/[\[\]\\\r\n<>]/g,'_')}](${ref})`;
}
