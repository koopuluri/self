"""Deploy published main only. No Git pushes or archive operations."""
import json
from pathlib import Path
import re
import tempfile
from publish import ROOT, git, inside, run, read_json, write_json


def deploy(root):
    remote = git('remote', 'get-url', 'origin', cwd=root)
    if remote not in {'git@github.com:koopuluri/self.git', 'https://github.com/koopuluri/self.git'}:
        raise RuntimeError('unexpected origin')
    git('fetch', 'origin', 'refs/heads/main', cwd=root)
    commit = git('rev-parse', 'FETCH_HEAD^{commit}', cwd=root)
    with tempfile.TemporaryDirectory(prefix='self-site-') as temp:
        clean = Path(temp) / 'self'
        git('clone', '--quiet', '--local', '--no-checkout', str(root), str(clean), cwd=root)
        git('checkout', '--quiet', '--detach', commit, cwd=clean)
        site = read_json(clean / 'ghost.publish.json')['site']
        path = inside(clean, site['directory'])
        scope = ['--scope', site['scope']]
        def vc(*args): return run('vercel', *args, *scope, cwd=path)
        if run('vercel','whoami',cwd=path).stdout.decode().strip() != site['account']:
            raise RuntimeError('unexpected Vercel account')
        vc('link','--yes','--project',site['project_id'])
        if read_json(path/'.vercel/project.json')['projectId'] != site['project_id']:
            raise RuntimeError('unexpected Vercel project')
        vc('pull','--yes','--environment=production')
        run('npm','ci','--no-fund','--no-audit','--legacy-peer-deps',cwd=path)
        for task in ['check:content','test:workspace']:
            run('npm','run',task,cwd=path)
        vc('build','--prod')
        print('production build passed:',commit,flush=True)
        result = vc('deploy','--prebuilt','--archive=tgz','--prod','--yes')
        urls = re.findall(r'https://[\w.-]+\.vercel\.app',result.stdout.decode())
        if not urls: raise RuntimeError('deployment submitted; inspect Vercel before retrying')
        vc('inspect',urls[-1],'--wait')
        receipt = {'commit':commit,'url':urls[-1],'production':site['expected_url']}
        write_json(root/'.ghost/published-site.json',receipt)
        print(json.dumps(receipt))

if __name__ == '__main__':
    deploy(ROOT)
