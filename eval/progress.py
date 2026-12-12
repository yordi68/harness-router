"""Read only admission totals from running containers for the specified plan."""
import json
from pathlib import Path
import subprocess
import sys

def progress(plan):
    names = subprocess.check_output(['docker','ps','--format','{{.Names}}'],text=True).splitlines()
    for job in sorted((Path(plan)/'jobs').glob('evaluation-*')):
        for trial in job.iterdir():
            if not trial.is_dir() or not (trial/'config.json').exists():continue
            containers=[name for name in names if name.startswith(trial.name.lower()+'__env-main-')]
            if not containers:
                print(job.name,trial.name,'terminal' if (trial/'result.json').exists() else 'no active container')
                continue
            get=subprocess.run(['docker','exec',containers[0],'cat','/logs/agent/router-budget/transport-receipt.json'],
                               capture_output=True,text=True)
            if get.returncode:
                print(job.name,trial.name,'receipt unavailable')
                continue
            receipt=json.loads(get.stdout)
            print(job.name,trial.name,{k:receipt.get(k) for k in ['requests','usedUsd','retainedUsd']},
                  'paused' if receipt.get('pause') else 'unpaused')
if __name__=='__main__':
    for plan in sys.argv[1:]:progress(plan)
