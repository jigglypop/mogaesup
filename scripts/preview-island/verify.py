"""Verify the loopback API (or its local Vite proxy) without contacting production."""
import hashlib, json, sys
from urllib.request import Request
from urllib.error import HTTPError
from urllib.parse import urlsplit
from snapshot import ROOT, BASE, client


def verify(url):
    parts = urlsplit(url)
    if parts.scheme != 'http' or parts.hostname not in ('127.0.0.1', 'localhost') or parts.path not in ('', '/'):
        raise ValueError('Loopback HTTP origin required')
    url = url.rstrip('/')
    routes = json.loads((ROOT / 'routes.json').read_bytes())
    def get(path):
        with client.open(url + path, timeout=5) as response:
            return response.read()
    health = json.loads(get('/api/health'))
    if (health['status'], health['server'], health['database']) != ('ok','rust','postgresql'):
        raise RuntimeError('Rust/PostgreSQL health failure')
    assert json.loads(get('/api/auth/me'))['user'] is None
    for route, record in routes.items():
        payload = get(route)
        if len(payload) != record['size'] or hashlib.sha256(payload).hexdigest() != record['sha256']:
            raise ValueError('Snapshot mismatch on ' + route)
    # Unsupported methods cannot be forwarded.
    try:
        client.open(Request(url+BASE+'/saju/decor', method='OPTIONS'), timeout=5)
    except HTTPError as exc:
        if exc.code not in (405,501):
            raise
    print(json.dumps(dict(origin=url, health=health, verified=len(routes),
                        decorHash=routes[BASE+'/saju/decor']['sha256'])))

if __name__ == '__main__':
    verify(sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:18081')
