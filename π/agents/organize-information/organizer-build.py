"""Install only a complete, verified, offline-searchable local snapshot."""
import base64,json,os,pathlib,sqlite3,subprocess,sys,tempfile
os.umask(0o077)
pack=pathlib.Path(sys.argv[1]); data=json.loads(pack.read_text()); home=pathlib.Path(sys.argv[2]); program=pathlib.Path(__file__).with_name('organizer-embed.swift')
with tempfile.TemporaryDirectory(dir=home) as temp:
    # A private temporary directory; never stage it in Git.
    path=pathlib.Path(temp)/'index.sqlite'; c=sqlite3.connect(path);c.executescript((home/'schema.sql').read_text());c.execute('insert into runs values(1,?,?,?)',(data['model'],data['promptHash'],data['snapshotHash'])); embeddings=[]
    for b in data['beats']:
        i=b['id'];tags=json.dumps(b['tags'][:3],ensure_ascii=False);c.execute('insert into beats values(?,?,?,?,?,?,1)',(i,b['position'],b['rev'],b['author'],b['summary'],tags));c.execute('insert into beat_search(rowid,text,summary,tags) values(?,?,?,?)',(i,b['text'],b['summary'],' '.join(b['tags'][:3])))
        if b['text']:embeddings.append({'key':f'b:{i}','text':b['text']})
    for i,e in enumerate(data['episodes'],1):
        c.execute('insert into episodes values(?,?,?,1)',(i,e['title'],e['summary']));c.executemany('insert into membership values(?,?,?)',[(i,k,int(k in e['support'])) for k in e['members']]);c.execute('insert into episode_search(rowid,title,summary) values(?,?,?)',(i,e['title'],e['summary']));embeddings.append({'key':f'e:{i}','text':e['title']+'. '+e['summary']})
    out=subprocess.run(['/usr/bin/swift',str(program)],input=''.join(json.dumps(x)+'\n' for x in embeddings),text=True,stdout=subprocess.PIPE,check=True,timeout=210).stdout
    got=set()
    for line in out.splitlines():
        key,raw=line.split('\t'); v=base64.b64decode(raw,validate=True)
        if len(v)!=2048:raise ValueError('Missing or invalid embedding: '+key)
        got.add(key);c.execute('insert into vectors values(?,?)',(key,v))
    assert got=={x['key'] for x in embeddings}; assert not c.execute('pragma foreign_key_check').fetchall();c.commit();assert c.execute('pragma integrity_check').fetchone()==('ok',);print('installed:',len(data['beats']),'beats,',len(data['episodes']),'episodes,',len(got),'local vectors');c.close();os.replace(path,home/'index.sqlite')
