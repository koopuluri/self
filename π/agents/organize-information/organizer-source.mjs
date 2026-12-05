import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parse } from '../../host/store.mjs';
import { privateBrowserURL, privateCredentialView, redactCredentials } from '../../host/credential-safety.mjs';
export const hash = x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function streamRows(root) {
  const dir=path.join(root,'<3/stream'), meta=JSON.parse(fs.readFileSync(path.join(dir,'metadata.json'))).beats;
  return parse(fs.readFileSync(path.join(dir,'index.md'),'utf8')).flatMap(({id,text},position)=>{
    const m=meta[id]; if(!m) throw Error(`Missing metadata for ${id}`);
    if(m.redacted||m.deletedAt||'redirect' in m) return [];
    // Never open a linked file, page, chat history or media for indexing.
    if(m.kind==='bubble' && m.bubble?.text!=null) text=m.bubble.text;
    if(m.kind==='browser' && privateBrowserURL(m.url||'')) text='[private browser page]';
    if(privateCredentialView(text)||/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/.test(text))text='[credential material omitted]';
    text=redactCredentials(text).trim();
    const b={id,position,at:m.createdAt??null,author:m.bubble?.role??m.author??'unknown',kind:m.kind,text};
    return [{...b,rev:hash([b.id,b.at,b.author,b.kind,b.text])}];
  });
}
