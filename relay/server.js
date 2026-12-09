// Tiny relay: no dependencies, no accounts.
//
//   POST /room/CODE          one JSON event, kept in memory and pushed out
//   GET  /room/CODE/events   event stream (SSE) of everything in that room
//   POST /scores             add one run to the shared leaderboard
//   GET  /scores             the shared leaderboard, best first
//
// Rooms live in memory and are dropped two hours after the last use, so a
// room code is only good for one session. The board lives in memory too, so it
// starts again empty when the service restarts.
const http = require('http');

const PORT = process.env.PORT || 8787;
const ROOM_TTL = 2 * 60 * 60 * 1000;
const MAX_EVENTS = 4000;
const rooms = new Map();
const MAX_ROWS = 500;
const board = new Map(); // name -> { name, score, max, at }

function boardRows() {
  return [...board.values()]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, MAX_ROWS);
}

function clip(n) {
  const v = Math.floor(Number(n) || 0);
  return Math.max(0, Math.min(1e9, v));
}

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

  if (url.pathname === '/scores/reset' && req.method === 'POST') {
    board.clear();
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end('[]');
  }

  if (url.pathname === '/scores') {
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(boardRows()));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', chunk => {
        body += chunk;
        if (body.length > 4000) req.destroy();
      });
      req.on('end', () => {
        let data;
        try {
          data = JSON.parse(body);
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          return res.end('bad json');
        }
        if (Array.isArray(data.restore)) {
          // A browser puts back rows it remembers after a restart. The best
          // value wins, so nothing is counted twice.
          for (const row of data.restore.slice(0, 100)) {
            if (!row) continue;
            const who = String(row.name || '').trim().replace(/\s+/g, ' ').slice(0, 16);
            if (!who) continue;
            const kept = board.get(who) || { name: who, score: 0, max: 0, at: 0 };
            kept.score = Math.max(kept.score, clip(row.score));
            kept.max = Math.max(kept.max, clip(row.max));
            kept.at = Math.max(kept.at, Math.max(0, Math.min(1e15, Math.floor(Number(row.at) || 0))));
            board.set(who, kept);
          }
          res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify(boardRows()));
        }
        const name = String(data.name || '').trim().replace(/\s+/g, ' ').slice(0, 16);
        if (!name) {
          res.writeHead(400, { 'Content-Type': 'text/plain' });
          return res.end('no name');
        }
        const entry = board.get(name) || { name, score: 0, max: 0, at: 0 };
        entry.score += clip(data.points);
        entry.max += clip(data.ceiling);
        entry.at = Date.now();
        board.set(name, entry);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(boardRows()));
      });
      return;
    }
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
