"""Read-only loopback facade for a frozen, public /@ydh2244 island.
Only --capture contacts the public host. No cookies, credentials, mutations, or redirects.
"""
import argparse, hashlib, json, re, urllib.request
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from urllib.error import URLError, HTTPError

ROOT = Path(__file__).resolve().parents[2] / '.data' / 'preview-api' / 'snapshot'
BASE = '/api/homes/ydh2244'
PARTS = {
    'home': '', 'village': '/saju', 'decor': '/saju/decor',
    'care': '/saju/care', 'christmas': '/saju/christmas',
    'picture': '/saju/picture', 'reading': '/saju/reading',
    'guestbook': '/guestbook', 'ilchons': '/ilchons',
}
RUST = 'http://127.0.0.1:18082'
PUBLIC = 'https://mogaesup.com'

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

client = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)
def sha(b):
    return hashlib.sha256(b).hexdigest()

def capture():
    ROOT.mkdir(parents=True, exist_ok=True)
    manifest = {}
    def store(path, name, content_type=None):
        dest = ROOT / name
        if not dest.is_file():
            with client.open(PUBLIC + path, timeout=25) as res:
                raw = res.read()
                content_type = res.headers.get_content_type()
            if name.endswith('.json'):
                json.loads(raw)
            elif not content_type.startswith('image/'):
                raise ValueError('unexpected content type ' + content_type)
            dest.write_bytes(raw)
        raw = dest.read_bytes()
        if not content_type:
            content_type = 'application/json' if name.endswith('.json') else 'image/webp' if raw[:4] == b'RIFF' else 'image/png' if raw[:4] == b'\x89PNG' else 'image/jpeg'
        manifest[path] = dict(file=name, mime=content_type, sha256=sha(raw), size=len(raw))
        print(path, content_type, len(raw), sha(raw))
        return raw

    urls = set()
    for key, tail in PARTS.items():
        raw = store(BASE + tail, key + '.json')
        urls.update(re.findall(r'"/models/([a-f0-9]{64}\.(?:jpg|webp|png))"',raw.decode('utf-8')))
    board = json.loads((ROOT / 'decor.json').read_bytes()).get('photoBoard')
    if board:
        version = board['version']
        assert re.fullmatch(r'[a-f0-9-]{36}',version)
        store(BASE + '/saju/photo-board/' + version, 'board-' + version)
    for name in sorted(urls):
        raw = store('/models/' + name,name)
        if sha(raw) != name.split('.')[0]:
            raise ValueError('asset hash mismatch')
    (ROOT / 'routes.json').write_text(json.dumps(manifest,indent=2) + '\n',encoding='utf-8')

def serve():
    frozen = {}
    for url, row in json.loads((ROOT/'routes.json').read_bytes()).items():
        b = (ROOT/row['file']).read_bytes()
        assert sha(b) == row['sha256']
        frozen[url] = (b,row['mime'])
    visits = json.dumps(json.loads(frozen[BASE][0])['visits']).encode()
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            print(self.command, urlsplit(self.path).path, args[1] if len(args)>1 else '', flush=True)
        def emit(self, b, mime='application/json', code=200, *, source='snapshot'):
            self.send_response(code)
            self.send_header('Cache-Control','no-store')
            self.send_header('Content-Type',mime)
            self.send_header('Content-Length',str(len(b)))
            self.send_header('X-Preview-Source',source)
            self.send_header('X-Content-Type-Options','nosniff')
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(b)
        def do_GET(self):
            url = urlsplit(self.path).path
            if url in frozen:
                return self.emit(*frozen[url])
            if url in ('/api/health','/api/auth/me','/api/auth/google','/api/auth/kakao','/api/pets/breeds'):
                try:
                    with client.open(RUST + url, timeout=4) as res:
                        return self.emit(res.read(),res.headers.get_content_type(),source='rust-loopback')
                except HTTPError as err:
                    return self.emit(err.read(),err.headers.get_content_type(),err.code,source='rust-loopback')
                except URLError:
                    if url == '/api/auth/me':
                        return self.emit(b'{"user":null}',source='anonymous')
                    return self.emit(b'{"error":"Rust backend unavailable"}',code=503)
            self.emit(b'{"error":"outside preview"}',code=404)
        do_HEAD = do_GET
        def do_POST(self):
            if urlsplit(self.path).path == BASE + '/visits':
                return self.emit(visits)
            self.emit(b'{"error":"read-only preview"}',code=405)
        do_PATCH = do_PUT = do_DELETE = do_POST
    with ThreadingHTTPServer(('127.0.0.1',18081), Handler) as server:
        print('Serving frozen public GETs on 127.0.0.1:18081',flush=True)
        server.serve_forever()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--capture', action='store_true')
    args=parser.parse_args()
    capture() if args.capture else serve()
