"""Stage only evaluation credentials into private Docker volumes. Never print values."""
from pathlib import Path
import json
import subprocess
import re

ROOT = Path(__file__).resolve().parents[1]
IMAGE = 'node:22.23.5-slim'
VOLUMES = ['router-harness-google-credentials','router-harness-cloudflare-credentials']

def stage():
    existing = subprocess.check_output(['docker','volume','ls','--format','{{.Name}}'],text=True).splitlines()
    if any(name in existing for name in VOLUMES):
        raise SystemExit('Existing evaluation volume found. Inspect ownership before re-staging.')
    if 'model_routing_pi-agent-home' not in existing:
        raise SystemExit('Missing source Pi credential volume.')
    fields = {}
    for line in (ROOT/'.env').read_text().splitlines():
        key,sep,value=line.partition('=')
        if sep and key.strip() in ('CLOUDFLARE_API_TOKEN','CLOUDFLARE_ACCOUNT_ID'):
            fields[key.strip()]=value.strip().strip(chr(34)+chr(39))
    account=fields.get('CLOUDFLARE_ACCOUNT_ID','')
    token=fields.get('CLOUDFLARE_API_TOKEN','')
    if not re.fullmatch('[a-fA-F0-9]{32}',account) or not token or any(c.isspace() for c in token):
        raise SystemExit('Cloudflare configuration is invalid.')
    script = """
    const fs=require('node:fs');
    try {
      const {google}=JSON.parse(fs.readFileSync('/source/auth.json','utf8'));
      if(google?.type!=='api_key'||typeof google.key!=='string'||!google.key.trim())throw Error();
      const cf=JSON.parse(fs.readFileSync(0,'utf8'));
      for(const [path,data] of [['/google/auth.json',{google}],['/cloudflare/cloudflare.json',cf]]){
        fs.writeFileSync(path,JSON.stringify(data),{flag:'wx',mode:0o600});
      }
    }catch{console.error('Credential staging failed. Check source files and volume permissions.');process.exit(1)}
    """
    created=[]
    try:
        for volume in VOLUMES:
            subprocess.run(['docker','volume','create','--label','router-harness=evaluation',volume],check=True,stdout=subprocess.DEVNULL)
            created.append(volume)
        subprocess.run(['docker','run','--rm','-i','--network','none','--pull','never',
            '-v','model_routing_pi-agent-home:/source:ro','-v',VOLUMES[0]+':/google',
            '-v',VOLUMES[1]+':/cloudflare',IMAGE,'node','-e',script],
            input=json.dumps(dict(accountId=account,apiToken=token)),text=True,check=True)
    except BaseException:
        for volume in created:
            subprocess.run(['docker','volume','rm',volume],stdout=subprocess.DEVNULL)
        raise
    print('Staged private Google and Cloudflare credentials in evaluation volumes.')

if __name__=='__main__':
    stage()
