// Tiny relay: no dependencies, no accounts.
//
//   POST /room/CODE          one JSON event, kept in memory and pushed out
//   GET  /room/CODE/events   event stream (SSE) of everything in that room
//   POST /scores             add one run to the shared leaderboard
//   GET  /scores             the shared leaderboard, best first
//   POST /claim              take a name, once
//   POST /runs               one cleared run, for a song's accuracy board
//   GET  /runs?song=ID       that song's best 50 by accuracy
//
// Rooms live in memory and are dropped two hours after the last use, so a
// room code is only good for one session. The boards live in memory too, so
// they start again empty when the service restarts. Test names are refused,
// and the owner's row is never taken from a browser copy.
const http = require('http');

const PORT = process.env.PORT || 8787;
const ROOM_TTL = 2 * 60 * 60 * 1000;
const MAX_EVENTS = 4000;
const rooms = new Map();
const MAX_ROWS = 500;
const MAX_RUNS = 50;

// The owner plays for fun: the name never takes a place on a board.
const OWNER = 'sernik';
// Names that only ever came from test runs.
const BLOCKED = new Set(['me', 'bot', 'tester', 'player', 'buffy', 'buffytest', 'alice', 'bob']);

const board = new Map(); // name -> { name, score, max, at }
const owners = new Map(); // name -> browser id that took it
const runs = new Map(); // song + '\n' + name -> { name, song, acc, score, at }

function boardRows() {
  const out = [...board.values()]
    .filter(row => row.name.toLowerCase() !== OWNER)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, MAX_ROWS);
  // The owner keeps no place in the ranking: the row goes last, tagged, and
  // still carries the points that were played for.
  for (const row of board.values()) {
    if (row.name.toLowerCase() === OWNER) {
      out.push({ name: row.name, score: row.score, max: row.max, at: row.at, owner: true });
      break;
    }
  }
  return out;
}

function runRows(song) {
  const out = [];
  for (const row of runs.values()) {
    if (row.song !== song) continue;
    if (row.name.toLowerCase() === OWNER) continue;
    out.push(row);
  }
  out.sort((a, b) => b.acc - a.acc || b.score - a.score || a.name.localeCompare(b.name));
  return out.slice(0, MAX_RUNS);
}

function ownerRun(song) {
  for (const row of runs.values()) {
    if (row.song === song && row.name.toLowerCase() === OWNER) return row;
  }
  return null;
}

function clip(n) {
  const v = Math.floor(Number(n) || 0);
  return Math.max(0, Math.min(1e9, v));
}

function cleanName(v) {
  return String(v || '').trim().replace(/\s+/g, ' ').slice(0, 16);
}

function cleanSong(v) {
  return String(v || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
}

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// A name belongs to one browser. The first one to claim it keeps it.
function nameFree(name, uid) {
  const held = owners.get(name);
  if (!held) return true;
  return !!uid && held === uid;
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

function body(req, res, limit, done) {
  let raw = '';
  req.on('data', chunk => {
    raw += chunk;
    if (raw.length > limit) req.destroy();
  });
  req.on('end', () => {
    let data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('bad json');
    }
    done(data);
  });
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
    runs.clear();
    owners.clear();
    return json(res, 200, []);
  }

  // Take a name. One name, one player.
  if (url.pathname === '/claim' && req.method === 'POST') {
    return body(req, res, 2000, data => {
      const name = cleanName(data.name);
      const uid = String(data.uid || '').slice(0, 40);
      if (!name) return json(res, 400, { ok: false, reason: 'empty' });
      if (BLOCKED.has(name.toLowerCase())) return json(res, 409, { ok: false, reason: 'reserved' });
      if (!uid) return json(res, 400, { ok: false, reason: 'no id' });
      if (!nameFree(name, uid)) return json(res, 409, { ok: false, reason: 'taken' });
      owners.set(name, uid);
      return json(res, 200, { ok: true, name });
    });
  }

  if (url.pathname === '/runs') {
    if (req.method === 'GET') {
      const song = cleanSong(url.searchParams.get('song'));
      return json(res, 200, { rows: runRows(song), owner: ownerRun(song) });
    }
    if (req.method === 'POST') {
      return body(req, res, 4000, data => {
        const name = cleanName(data.name);
        const song = cleanSong(data.song);
        const uid = String(data.uid || '').slice(0, 40);
        if (!name || !song) return json(res, 400, { ok: false, reason: 'empty' });
        if (BLOCKED.has(name.toLowerCase())) return json(res, 409, { ok: false, reason: 'reserved' });
        if (!nameFree(name, uid)) return json(res, 409, { ok: false, reason: 'taken' });
        const acc = Math.max(0, Math.min(100, Number(data.acc) || 0));
        const key = song + '\n' + name;
        const kept = runs.get(key);
        if (!kept || acc > kept.acc || (acc === kept.acc && clip(data.score) > kept.score)) {
          runs.set(key, { name, song, acc, score: clip(data.score), at: Date.now() });
        }
        return json(res, 200, { ok: true, rows: runRows(song), owner: ownerRun(song) });
      });
    }
  }

  if (url.pathname === '/scores') {
    if (req.method === 'GET') return json(res, 200, boardRows());
    if (req.method === 'POST') {
      return body(req, res, 4000, data => {
        if (Array.isArray(data.restore)) {
          // A browser puts back rows it remembers after a restart. The best
          // value wins, so nothing is counted twice.
          for (const row of data.restore.slice(0, 100)) {
            if (!row) continue;
            const who = cleanName(row.name);
            if (!who || BLOCKED.has(who.toLowerCase())) continue;
            // The owner's points come from the owner's own runs. A copy of his
            // row in some browser must not put points back on the board.
            if (who.toLowerCase() === OWNER) continue;
            const kept = board.get(who) || { name: who, score: 0, max: 0, at: 0 };
            kept.score = Math.max(kept.score, clip(row.score));
            kept.max = Math.max(kept.max, clip(row.max));
            kept.at = Math.max(kept.at, Math.max(0, Math.min(1e15, Math.floor(Number(row.at) || 0))));
            board.set(who, kept);
          }
          return json(res, 200, boardRows());
        }
        const name = cleanName(data.name);
        const uid = String(data.uid || '').slice(0, 40);
        if (!name) return json(res, 400, { ok: false, reason: 'empty' });
        if (BLOCKED.has(name.toLowerCase())) return json(res, 409, { ok: false, reason: 'reserved' });
        if (!nameFree(name, uid)) return json(res, 409, { ok: false, reason: 'taken' });
        const entry = board.get(name) || { name, score: 0, max: 0, at: 0 };
        entry.score += clip(data.points);
        entry.max += clip(data.ceiling);
        entry.at = Date.now();
        board.set(name, entry);
        return json(res, 200, boardRows());
      });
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
    return body(req, res, 20000, data => {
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
