import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

// Attach only the content-addressed original embedded in this artifact.
export async function uploadXMedia(root,name,headers,request){
  const match=/^([a-f0-9]{12})-[^/\\]+\.(png|jpe?g|webp|mp4)$/i.exec(name);
  if(!match)throw Error('Unsupported X attachment.');
  const file=path.join(root,'<3/stream/assets',name);
  if(await fs.realpath(file)!==file)throw Error('Choose the original stream attachment.');
  const fd=await fs.open(file,'r');
  const base='https://api.x.com/2/media/upload';
  async function api(suffix,method,body,form=false){
    const res=await request(base+suffix,{method,headers:{...headers,...(body&&!form?{'Content-Type':'application/json'}:{})},body:body&&!form?JSON.stringify(body):body,redirect:'error',signal:AbortSignal.timeout(60000)});
    if(!res.ok)throw Error(`X media upload failed (HTTP ${res.status}); no post was sent.`);
    const text=await res.text();return text?JSON.parse(text).data:null;
  }
  const idOf=data=>{if(typeof data?.id!=='string'||!/^\d+$/.test(data.id))throw Error('X returned no media ID.');return data.id;};
  const hash=createHash('sha256'); const check=()=>{if(!hash.digest('hex').startsWith(match[1]))throw Error('The attachment changed. No post was sent.');};
  try{
    const st=await fd.stat(),video=match[2].toLowerCase()==='mp4';
    if(!st.isFile()||!st.size||st.size>(video?512*1024**2:5*1000**2))throw Error('Attachment exceeds the supported X upload size or is empty.');
    if(!video){const bytes=await fd.readFile();hash.update(bytes);check();return idOf(await api('','POST',{media_category:'tweet_image',media:bytes.toString('base64')}));}
    const id=idOf(await api('/initialize','POST',{media_type:'video/mp4',media_category:'tweet_video',total_bytes:st.size}));
    let pos=0,index=0;while(pos<st.size){const buf=Buffer.alloc(Math.min(4*1024**2,st.size-pos));const {bytesRead}=await fd.read(buf,0,buf.length,pos);if(bytesRead!==buf.length)throw Error('Video changed during upload.');hash.update(buf);pos+=bytesRead;
      const form=new FormData();form.set('segment_index',String(index++));form.set('media',new Blob([buf]),'segment.mp4');await api(`/${id}/append`,'POST',form,true);
    }check();let info=(await api(`/${id}/finalize`,'POST'))?.processing_info;
    const end=Date.now()+10*60*1000;while(info&&info.state!=='succeeded'){
      if(!['pending','in_progress'].includes(info.state)||Date.now()>end)throw Error('X video processing did not complete; no post sent.');
      await sleep(Math.min(60,Math.max(1,Number(info.check_after_secs)||1))*1000);info=(await api(`?command=STATUS&media_id=${id}`,'GET'))?.processing_info;if(!info)throw Error('Missing X processing status.');
    }return id;
  }finally{await fd.close();}
}
