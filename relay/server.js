// Tiny spectate relay: no dependencies, no accounts.
//
//   POST /room/CODE          one JSON event, kept in memory and pushed out
//   GET  /room/CODE/events   event stream (SSE) of everything in that room
//
// Rooms live in memory and are dropped two hours after the last use, so a
// room code is only good for one session.
const http = require('http');

const PORT = process.env.PORT || 8787;
const ROOM_TTL = 2 * 60 * 60 * 1000;
const MAX_EVENTS = 4000;
const rooms = new Map();

function room(code) {
  let r = rooms.get(code);
  if (!r) {
    r = { events: [], clients: new Set(), seen: Date.now() };
    rooms.set(code, r);
  }
  r.seen = Date.now();
  return r;
}

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function line(ev) {
  return 'id: ' + ev.n + '\ndata: ' + JSON.stringify(ev) + '\n\n';
}

const server = http.createServer((req, res) => {
  cors(res);
  const url = new URL(req.url, 'http://relay');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  if (url.pathname === '/' || url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('bias relay ok');
  }

  const m = url.pathname.match(/^\/room\/([A-Za-z0-9]{2,12})(\/events)?$/);
  if (!m) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('no such room');
  }
  const code = m[1].toUpperCase();
  const r = room(code);

  if (req.method === 'POST' && !m[2]) {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 20000) req.destroy();
    });
    req.on('end', () => {
      let data;
      try {
        data = JSON.parse(body);
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('bad json');
      }
      const ev = { n: r.events.length ? r.events[r.events.length - 1].n + 1 : 1, d: data };
      r.events.push(ev);
      if (r.events.length > MAX_EVENTS) r.events.splice(0, r.events.length - MAX_EVENTS);
      const out = line(ev);
      for (const client of r.clients) {
        try { client.write(out); } catch (e) { r.clients.delete(client); }
      }
      res.writeHead(204);
      res.end();
    });
    return;
  }

  if (req.method === 'GET' && m[2]) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 1500\n\n');
    for (const ev of r.events) res.write(line(ev));
    r.clients.add(res);
    const ping = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (e) {}
    }, 20000);
    req.on('close', () => {
      clearInterval(ping);
      r.clients.delete(res);
    });
    return;
  }

  res.writeHead(405, { 'Content-Type': 'text/plain' });
  res.end('no');
});

setInterval(() => {
  const now = Date.now();
  for (const [code, r] of rooms) {
    if (now - r.seen > ROOM_TTL && r.clients.size === 0) rooms.delete(code);
  }
}, 60000).unref();

server.listen(PORT, () => console.log('bias relay listening on ' + PORT));
