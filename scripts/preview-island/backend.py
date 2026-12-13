"""Start the loopback preview's isolated local PostgreSQL, Rust server and read-only API.
Run from repository root after building the server and capturing the snapshot.
"""
from pathlib import Path
import os, secrets, socket, subprocess, time, urllib.request
import snapshot

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / '.data' / 'preview-api'
PG = DATA / 'pgdata'
PG_BIN = Path(os.environ.get('PREVIEW_POSTGRES_BIN', 'C:/Program Files/PostgreSQL/18/bin'))
RUST = ROOT / 'server' / 'target' / 'debug' / 'mogaesup-server.exe'
PG_PORT = 55438
HIDDEN = getattr(subprocess, 'CREATE_NO_WINDOW', 0)
env = {k:v for k,v in os.environ.items() if k.upper() in {
    'SYSTEMROOT','WINDIR','PROGRAMDATA','LOCALAPPDATA','APPDATA','USERPROFILE',
    'COMSPEC','PATH','PATHEXT','TEMP','TMP','USERNAME','HOMEDRIVE','HOMEPATH'
}}

def free(port):
    with socket.socket() as s:
        try:
            s.bind(('127.0.0.1',port))
        except OSError:
            return False
    return True

def pg_cmd(name, args, **opts):
    return subprocess.run([str(PG_BIN/(name+'.exe')),*args],cwd=DATA,env=env,creationflags=HIDDEN,**opts)

def start():
    DATA.mkdir(exist_ok=True,parents=True)
    if not RUST.is_file():
        raise SystemExit('Build the Rust API first.')
    if not (snapshot.ROOT/'routes.json').is_file():
        raise SystemExit('Capture the island before starting the preview.')
    pg_secret = DATA/'pg-pass.local'
    # Use a distinct cluster and a generated credential. No existing DATABASE_URL is inherited.
    if not PG.is_dir():
        if not free(PG_PORT):
            raise SystemExit('Preview PostgreSQL port in use')
        pg_secret.write_text(secrets.token_hex(32)+'\n',encoding='ascii')
        pg_cmd('initdb',['-D',str(PG),'-U','preview_island','-E','UTF8','--locale=C','--auth=scram-sha-256',
                 '--pwfile='+str(pg_secret)],check=True)
    if not pg_secret.is_file() or not (PG/'PG_VERSION').is_file():
        raise SystemExit('Incomplete preview database')
    if pg_cmd('pg_ctl',['-D',str(PG),'status'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode:
        if not free(PG_PORT):
            raise SystemExit('Unexpected database on preview port')
        pg_cmd('pg_ctl',['-D',str(PG),'-l',str(DATA/'postgres.log'),'-o',
               '-c listen_addresses=127.0.0.1 -p '+str(PG_PORT),'-w','start'],check=True)

    if free(18082):
        child_env={**env,
            'DATABASE_URL':'postgres://preview_island:'+pg_secret.read_text('ascii').strip()+'@127.0.0.1:'+str(PG_PORT)+'/postgres',
            'APP_ORIGIN':'http://127.0.0.1:5180,http://localhost:5180',
            'LISTEN_ADDR':'127.0.0.1:18082',
            'REALTIME_TICKET_SECRET':secrets.token_hex(32),
            'COOKIE_SECURE':'false',
            'MODEL_STORE':str(DATA/'models'),
            'MODEL_SWEEP':'off',
            'RUST_LOG':'info',
        }
        with (DATA/'rust.log').open('ab') as logfile:
            proc=subprocess.Popen([str(RUST)],cwd=ROOT,env=child_env,creationflags=HIDDEN,
                                   stdin=subprocess.DEVNULL,stdout=logfile,stderr=subprocess.STDOUT)
        (DATA/'rust.pid').write_text(str(proc.pid),encoding='ascii')
        for _ in range(90):
            if proc.poll() is not None:
                raise SystemExit('Rust startup failed. Check local rust.log')
            try:
                with urllib.request.urlopen(snapshot.RUST+'/api/health',timeout=2) as res:
                    print('Rust health',res.status,res.read().decode(),flush=True)
                break
            except OSError:
                time.sleep(.3)
        else:
            raise SystemExit('Timed out waiting for the Rust API')
    if free(18081):
        (DATA/'gateway.pid').write_text(str(os.getpid()),encoding='ascii')
        snapshot.serve()
    else:
        print('Gateway port already in use. Validate /api/health via port 18081.')

if __name__=='__main__':
    start()
