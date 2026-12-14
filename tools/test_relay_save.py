#!/usr/bin/env python3
"""Test: the relay keeps both boards and the taken names across a restart."""
import json, os, subprocess, sys, threading, time, random, urllib.parse
import urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = '/workspace/chats/b51f4a6d2a22599899f88802'
SPORT, RPORT = 8899, 8801
BASE = 'http://127.0.0.1:%d' % RPORT
STORE_FILE = '/tmp/store-%d.json' % random.randint(1000, 9999)
failures = []


def ok(label, cond, extra=''):
    print(('PASS ' if cond else 'FAIL ') + label + ((' :: ' + str(extra)) if extra and not cond else ''))
    if not cond:
        failures.append(label)


def call(path, data=None, base=BASE, timeout=10, headers=None):
    body = None if data is None else json.dumps(data).encode()
    req = urllib.request.Request(base + path, data=body, method='POST' if body is not None else 'GET')
    req.add_header('Content-Type', 'application/json')
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read().decode()
            return r.status, (json.loads(raw) if raw.strip() else None)
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        return e.code, (json.loads(raw) if raw.strip() else None)


# ---- a stand-in for the Upstash REST store (GET /get/k, POST /set/k) ----
LOCK = threading.Lock()


def store_read():
    try:
        with open(STORE_FILE) as f:
            return json.load(f)
    except Exception:
        return {}


def store_write(d):
    with open(STORE_FILE, 'w') as f:
        json.dump(d, f)


class Store(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if not self.path.startswith('/get/'):
            self.send_response(404); self.end_headers(); return
        key = urllib.parse.unquote(self.path[5:])
        with LOCK:
            val = store_read().get(key)
        out = json.dumps({'result': val}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def do_POST(self):
        if not self.path.startswith('/set/'):
            self.send_response(404); self.end_headers(); return
        key = urllib.parse.unquote(self.path[5:])
        n = int(self.headers.get('Content-Length') or 0)
        val = self.rfile.read(n).decode()
        with LOCK:
            d = store_read()
            d[key] = val
            store_write(d)
        out = b'{"result":"OK"}'
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(out)))
        self.end_headers()
        self.wfile.write(out)


srv = ThreadingHTTPServer(('127.0.0.1', SPORT), Store)
threading.Thread(target=srv.serve_forever, daemon=True).start()

relay = None
log = None


def start_relay(tag):
    env = dict(os.environ)
    env.update({
        'PORT': str(RPORT),
        'UPSTASH_REDIS_REST_URL': 'http://127.0.0.1:%d' % SPORT,
        'UPSTASH_REDIS_REST_TOKEN': 'tok',
        'RESET_TOKEN': 'wipeword',
    })
    env.pop('RESET_OPEN', None)
    out = open('/tmp/relay-%s.log' % tag, 'w')
    p = subprocess.Popen(['node', 'relay/server.js'], cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT)
    for _ in range(80):
        time.sleep(0.25)
        try:
            with urllib.request.urlopen(BASE + '/health', timeout=2) as r:
                if r.status == 200:
                    return p, out
        except Exception:
            pass
    print(open('/tmp/relay-%s.log' % tag).read())
    raise SystemExit('relay did not start')


def stop(p, o):
    if p is None:
        return
    p.terminate()
    try:
        p.wait(timeout=8)
    except Exception:
        p.kill()
    if o:
        o.close()


def by_name(rows, name):
    for r in rows or []:
        if r and r.get('name') == name:
            return r
    return None


try:
    relay, log = start_relay('1')

    # 1. a big elo, a normal player, and one cleared run each
    code, rows = call('/scores', {'name': 'Sernik', 'uid': 'u-owner', 'points': 6004049, 'ceiling': 7000000})
    ok('owner run accepted', code == 200, (code, rows))
    call('/scores', {'name': 'Kasia', 'uid': 'u-k', 'points': 2500, 'ceiling': 3000})
    call('/runs', {'name': 'Kasia', 'uid': 'u-k', 'song': 'bad-apple-normal', 'acc': 97.5, 'score': 1200})
    call('/runs', {'name': 'Sernik', 'uid': 'u-owner', 'song': 'bad-apple-normal', 'acc': 99.1, 'score': 1500})
    time.sleep(2.5)

    code, rows = call('/scores')
    ok('owner is last and tagged', bool(rows) and rows[-1].get('owner') is True and rows[-1].get('name') == 'Sernik', rows)
    ok('owner keeps his big elo', bool(rows) and rows[-1].get('score') == 6004049, rows[-1] if rows else None)
    ok('ranked player first', bool(rows) and rows[0].get('name') == 'Kasia', rows)

    code, data = call('/runs?song=bad-apple-normal')
    ok('song board has Kasia', by_name(data.get('rows'), 'Kasia') is not None, data)
    ok('song board keeps the owner run', bool(data.get('owner')) and data['owner'].get('acc') == 99.1, data)

    stop(relay, log)
    relay = None
    ok('store file written', os.path.exists(STORE_FILE), STORE_FILE)

    # 2. the relay starts again: nothing is lost
    relay, log = start_relay('2')
    code, rows = call('/scores')
    ok('elo survives the restart', bool(rows) and rows[-1].get('score') == 6004049, rows)
    ok('owner still last and tagged', bool(rows) and rows[-1].get('owner') is True, rows)
    ok('ranked rows survive the restart', by_name(rows, 'Kasia') and by_name(rows, 'Kasia')['score'] == 2500, rows)
    code, data = call('/runs?song=bad-apple-normal')
    ok('song board survives the restart', by_name(data.get('rows'), 'Kasia') is not None, data)
    ok('owner run survives the restart', bool(data.get('owner')) and data['owner'].get('acc') == 99.1, data)

    # 3. a name stays taken after the restart
    code, _ = call('/claim', {'name': 'Kasia', 'uid': 'u-k'})
    ok('name claimed before the next restart', code == 200, code)
    time.sleep(2.5)
    stop(relay, log)
    relay = None
    relay, log = start_relay('2b')
    code, _ = call('/claim', {'name': 'Kasia', 'uid': 'someone-else'})
    ok('taken name still refused after a restart', code == 409, code)
    code, _ = call('/claim', {'name': 'Kasia', 'uid': 'u-k'})
    ok('same browser keeps its name', code == 200, code)

    # 4. a browser copy never puts the owner's points back or down
    code, rows = call('/scores', {'restore': [{'name': 'Sernik', 'score': 9999999, 'max': 9999999}]})
    ok('browser copy of the owner row is ignored',
       bool(by_name(rows, 'Sernik')) and by_name(rows, 'Sernik')['score'] == 6004049, rows)

    # 5. the reset door: refused from the internet, open with the word
    ip = subprocess.run(['hostname', '-I'], capture_output=True, text=True).stdout.split()[0].strip()
    code, _ = call('/scores/reset', {}, base='http://%s:%d' % (ip, RPORT))
    ok('reset refused from a network address', code == 403, code)
    code, _ = call('/scores/reset', {}, headers={'X-Forwarded-For': '203.0.113.9'})
    ok('reset refused when a proxy carried it', code == 403, code)
    code, rows = call('/scores')
    ok('refused reset kept the points', bool(rows) and rows[-1].get('score') == 6004049, rows)
    code, _ = call('/scores/reset?token=wipeword', {})
    ok('reset open with the word', code == 200, code)
    code, rows = call('/scores')
    ok('word reset cleared the board', rows == [], rows)
    code, _ = call('/scores/reset', {})
    ok('reset open from this machine', code == 200, code)
    time.sleep(2.5)

    # 6. the cleared board stays cleared after a restart
    stop(relay, log)
    relay = None
    relay, log = start_relay('3')
    code, rows = call('/scores')
    ok('cleared board stays cleared', rows == [], rows)
    code, data = call('/runs?song=bad-apple-normal')
    ok('cleared song board stays cleared', data.get('rows') == [] and data.get('owner') is None, data)

    # 7. memory-only mode still starts and serves
    stop(relay, log)
    relay = None
    env = dict(os.environ)
    env.update({'PORT': str(RPORT)})
    for k in ('UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'RESET_TOKEN'):
        env.pop(k, None)
    log = open('/tmp/relay-4.log', 'w')
    relay = subprocess.Popen(['node', 'relay/server.js'], cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)
    time.sleep(2)
    code, rows = call('/scores')
    ok('no store settings -> memory only still works', code == 200 and rows == [], (code, rows))
    stop(relay, log)
    relay = None
finally:
    stop(relay, log)
    srv.shutdown()
    if os.path.exists(STORE_FILE):
        os.remove(STORE_FILE)

print('')
print('FAILURES: %d' % len(failures))
sys.exit(1 if failures else 0)
