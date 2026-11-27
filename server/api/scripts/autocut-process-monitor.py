"""Sample only a benchmark-owned process tree. No command lines or credentials are saved."""
import json, time
from pathlib import Path
import argparse
import psutil
p=argparse.ArgumentParser();p.add_argument('--state',required=True);p.add_argument('--stop',required=True);p.add_argument('--output',required=True);a=p.parse_args()
with Path(a.output).open('w',encoding='utf-8') as out:
    while not Path(a.stop).exists():
        try:
            state=json.loads(Path(a.state).read_text(encoding='utf-8'))
            pid=state.get('pid')
            if pid:
                proc=psutil.Process(pid)
                rows=[]
                for process in [proc]+proc.children(recursive=True):
                    try:
                        mem=process.memory_info();cpu=process.cpu_times()
                        rows.append({'pid':process.pid,'rss':mem.rss,'private':getattr(mem,'private',None),'cpu':cpu.user+cpu.system,'threads':process.num_threads()})
                    except (psutil.NoSuchProcess,psutil.AccessDenied):pass
                if rows:
                    out.write(json.dumps({'at':time.time(),'phase':state.get('phase'),'processes':rows})+'\n');out.flush()
        except (ValueError,OSError,psutil.Error):pass
        time.sleep(.2)
