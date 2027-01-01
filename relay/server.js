// Tiny relay: no dependencies, no accounts.
//
//   POST /room/CODE          one JSON event, kept in memory and pushed out
//   GET  /room/CODE/events   event stream (SSE) of everything in that room
//   POST /scores             add one run to the shared leaderboard
//   GET  /scores             the shared leaderboard, best first
//   POST /claim              take a name, once
//   POST /runs               one cleared run, for a song's accuracy board
//   GET  /runs?song=ID       that song's best 50 by accuracy
//   POST /plays              one started run, counted against its song
//   GET  /plays              how many runs each song has taken
//
// Rooms live in memory and are dropped two hours after the last use, so a
// room code is only good for one session. The boards are saved to a small
// outside store, so a restart or a deploy keeps every point: see the "saved
// board" part below. Without the store settings the boards stay in memory, as
// before. Test names are refused, and the owner's row is never taken from a
// browser copy.
const http = require('http');

const PORT = process.env.PORT || 8787;
const ROOM_TTL = 2 * 60 * 60 * 1000;
const MAX_EVENTS = 4000;
const rooms = new Map();
const MAX_ROWS = 500;
const MAX_RUNS = 50;

// The points of a run come from the browser, so the relay cannot prove them.
// It can still refuse what no honest run can reach: a single post above
// MAX_RUN_POINTS, a row above MAX_ROW_POINTS, and floods from one name or one
// address. These are walls around the numbers, not a proof of play.
const MAX_RUN_POINTS = 5000000;
const MAX_ROW_POINTS = 100000000;
// The point scale the game posts. The first scale grew into the hundreds of
// thousands; scale 2 is tiny: 1 star pays 10 points, 9 stars pay 90. Scale 3
// is the same points after one wipe more, because a browser copy put two big
// rows back: only this relay writes a row now.
const SCALE = 3;
// The note every player reads once after the elo reset for the new scale.
const RESET_NOTE = 'All elo was reset for the new small points system: 1 star now gives 10 points, 9 stars give 90. We had to do this so the numbers stay short.';
// The new year wipe of 1 Jan 2027 was not wanted: the board that was cleared
// is put back once from the rows copied before the wipe, and the wipe note
// leaves every menu. The undo marker is saved with the board, so this runs
// only one time.
const UNDO = 1;
const OLD_ROWS = [
  { name: 'Tey', score: 121, max: 164, at: 1798110224817 },
  { name: 'Jakethedrake', score: 29, max: 0, at: 1797440879235 },
  { name: 'Sernik', score: 1724, max: 1368, at: 1798223265168 }
];
const WIPE_NOTE = /^Happy new year! All elo was reset for \d{4}\./;
// Preview test rows that are not real players.
const TEST_NAMES = ['Pvcheck', 'pvtmp181'];
const RUN_GAP_MS = 2000;              // one score post per name per two seconds
const IP_WINDOW_MS = 10 * 60 * 1000;  // one address: this many posts in ten minutes
const IP_MAX_POSTS = 60;
const lastPost = new Map();           // name -> time of the last score post
const ipPosts = new Map();            // address -> [times of score posts]

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || String(req.socket.remoteAddress || '');
}

// A flood from one address is stopped here. An honest player posts once a run.
function ipAllowed(req) {
  const ip = clientIp(req);
  if (!ip) return true;
  const now = Date.now();
  const list = (ipPosts.get(ip) || []).filter(t => now - t < IP_WINDOW_MS);
  if (list.length >= IP_MAX_POSTS) {
    ipPosts.set(ip, list);
    return false;
  }
  list.push(now);
  ipPosts.set(ip, list);
  return true;
}

// A bot farm makes a new name for every row: fifty names, one failed run each.
// An honest address brings a few new players in ten minutes, never dozens.
const IP_MAX_NEW_NAMES = 12;
const ipNames = new Map(); // address -> [times a new name appeared]

function ipNameAllowed(req) {
  const ip = clientIp(req);
  if (!ip) return true;
  const now = Date.now();
  const list = (ipNames.get(ip) || []).filter(t => now - t < IP_WINDOW_MS);
  if (list.length >= IP_MAX_NEW_NAMES) {
    ipNames.set(ip, list);
    return false;
  }
  list.push(now);
  ipNames.set(ip, list);
  return true;
}

// The owner plays for fun: the name never takes a place on a board.
const OWNER = 'sernik';
const BUILD = 'r75';
const STARTED = Date.now();
// Names that only ever came from test runs. "duelhost" was one test page in a
// two-page duel run; its empty row is dropped on the next load.
const BLOCKED = new Set(['me', 'bot', 'tester', 'player', 'buffy', 'buffytest', 'alice', 'bob', 'duelhost']);
// Names deleted from the board on purpose: a copy of the board kept in some
// browser must not put them back, so they are refused and dropped on load.
// Compared as written, so the real "radmehr" is not touched by "Radmehr".
const RETIRED = new Set(['Radmehr', 'zed', 'MobileTest']);

// The owner's own tools. A hidden name keeps its rows but shows on no board.
// A gone name is removed for good: its rows are deleted, and a browser copy
// that still remembers it is refused, the same way a retired name is.
const hidden = new Set();
const gone = new Set();
// The achievement a player wears next to their name on the boards. One per
// name, kept by the relay so every other player sees the same badge.
const badges = new Map(); // name -> achievement id
// One message per player, from the owner. The last ten are kept.
const messages = new Map(); // name -> [{ id, text, at, from }]
// One message for everyone at once, from the owner.
const broadcasts = []; // [{ id, text, at, from }]
let msgSeq = 0;

// Open lobbies for the duel tab: a room code, its mode and its chart, so any
// player can see what is open and join with one click. A lobby is only a sign
// on the door: the room itself carries the game. A host refreshes its own
// sign, and a sign that stops being refreshed falls out on its own.
const lobbies = new Map(); // code -> { code, mode, song, host, uid, at }
const LOBBY_TTL = 90 * 1000;

function isRetired(name) {
  return RETIRED.has(String(name || '')) || gone.has(name);
}

// Only the songs in the game can be counted, so a stray request cannot fill
// the store with made-up ids.
const SONGS = new Set(['bad-apple', 'verity', 'jane', 'cutie-mew-mew-magic', 'your-reality', 'megalovania', 'megalovania-tungsten', 'isolation', 'meowgen']);
const plays = new Map(); // song id -> runs started

const board = new Map(); // name -> { name, score, max, at }
const owners = new Map(); // name -> browser id that took it
const runs = new Map(); // song + '\n' + name -> { name, song, acc, score, at }

// The owner's row: the one on the board, or an empty one before he has played
// or had his elo set by hand. He always keeps his place at the end.
function ownerBoardRow() {
  for (const row of board.values()) {
    if (row.name.toLowerCase() === OWNER) return row;
  }
  return { name: ownerName(), score: 0, max: 0, at: 0 };
}

function boardRows() {
  const out = [...board.values()]
    .filter(row => row.name.toLowerCase() !== OWNER && !hidden.has(row.name) && !gone.has(row.name))
    // A row no honest player could hold is not put in front of anyone.
    .filter(row => row.score <= MAX_ROW_POINTS)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, MAX_ROWS)
    .map(row => Object.assign({}, row, { badge: badges.get(row.name) || '' }));
  // The owner keeps no place in the ranking: the row goes last and is tagged.
  const mine = ownerBoardRow();
  out.push({
    name: mine.name, score: mine.score, max: mine.max, at: mine.at, owner: true,
    badge: badges.get(mine.name) || ''
  });
  return out;
}

function runRows(song) {
  const out = [];
  for (const row of runs.values()) {
    if (row.song !== song) continue;
    if (row.name.toLowerCase() === OWNER) continue;
    if (hidden.has(row.name) || gone.has(row.name)) continue;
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

// Every player the relay knows, hidden ones too, so the owner sees the whole
// list and not only what a board shows.
function playerRows() {
  const out = [];
  const seen = new Set();
  for (const row of board.values()) {
    if (row.name.toLowerCase() === OWNER) continue;
    out.push({ name: row.name, score: row.score, max: row.max, at: row.at, hidden: hidden.has(row.name) });
    seen.add(row.name);
  }
  for (const name of owners.keys()) {
    if (seen.has(name) || name.toLowerCase() === OWNER) continue;
    out.push({ name, score: 0, max: 0, at: 0, hidden: hidden.has(name) });
    seen.add(name);
  }
  // The owner is on his own list too, so he can set his own elo or message
  // himself. His row is tagged, and the browser hides remove and hide on it.
  const mine = ownerBoardRow();
  out.push({
    name: mine.name, score: mine.score, max: mine.max, at: mine.at,
    hidden: false, owner: true
  });
  out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return out;
}

// The words the owner sent to one player. A player reads only their own name.
function messageRows(name) {
  const who = cleanName(name);
  // A player reads their own messages and every message for all players.
  const list = (who ? (messages.get(who) || []) : []).concat(broadcasts);
  list.sort((a, b) => a.id - b.id);
  return list.slice(-10);
}

// Every song in the game, with a count of the runs it has taken.
function playRows() {
  const out = {};
  for (const id of SONGS) out[id] = plays.get(id) || 0;
  return out;
}

function clip(n) {
  const v = Math.floor(Number(n) || 0);
  return Math.max(0, Math.min(1e9, v));
}

function cleanName(v) {
  return String(v || '').trim().replace(/\s+/g, ' ').slice(0, 16);
}

function cleanBadge(v) {
  return String(v || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24);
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

// The browser id that holds the owner's name, or '' before he has claimed it.
function ownerUid() {
  for (const [name, uid] of owners) if (name.toLowerCase() === OWNER) return uid;
  return '';
}

// The owner's own browser, and no other: a browser that only uses his name
// gets nothing from the tools below.
function isOwnerUid(uid) {
  const mine = ownerUid();
  return !!mine && String(uid || '') === mine;
}

// His name as he wrote it, for the "from" line of a message.
function ownerName() {
  for (const name of owners.keys()) if (name.toLowerCase() === OWNER) return name;
  return 'Sernik';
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

// ------------------------------------------------------------- saved board
// The relay has no disk that keeps its memory: a deploy restarts it, and a
// free service also sleeps when nobody is here. So both boards and the names
// that were taken go into one JSON document in a small outside store, and the
// relay reads that document before it opens its port.
//
// Settings (Render: the relay service -> Environment):
//   UPSTASH_REDIS_REST_URL    store address
//   UPSTASH_REDIS_REST_TOKEN  store token
//   BOARD_KEY                 optional, defaults to bias:board:v1
//   RESET_TOKEN               optional, the word that lets /scores/reset clear
// Without the store settings nothing is saved, and the relay works as before.
const STORE_URL = String(process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
const STORE_TOKEN = String(process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '');
const STORE_KEY = String(process.env.BOARD_KEY || 'bias:board:v1');
const RESET_TOKEN = String(process.env.RESET_TOKEN || '');

// One-time repairs: a test round once added its ceiling to a real player's
// row. The list is applied to the saved copy once, then the number saved in
// the copy stops it from running again, so later plays are never cut down.
const REPAIR = 2;
const REPAIRS = new Map([
  // radmehr: a test play added 918,000 to his ceiling. The points and the
  // ceiling must still be exactly the broken values, so a real play made
  // before the fix is never cut down.
  ['radmehr', { was: { score: 512800, max: 1750000 }, score: 512800, max: 832000 }]
]);
const RESET_OPEN = process.env.RESET_OPEN === '1';

// One-time cleanup: two test rows reached the live board by mistake. They are
// dropped once, and the marker saved with the board stops this from running
// again, so a real player of that name is free to play later.
const PURGE = ['Tomek', 'Zdzichu', 'Kasia', 'QaCombo', 'BigYahu'];
const PURGE_MARK = 4;

// A name taken off the gone list once: the owner pressed remove on it by
// mistake. The name is free to claim again after this runs.
const UNGONE = ['radmehr'];
const UNGONE_MARK = 1;

const saved = { ready: false, saving: false, timer: null, again: false };

function savedText() {
  return JSON.stringify({
    v: 1,
    savedAt: Date.now(),
    scale: SCALE,
    undo: UNDO,
    repair: REPAIR,
    board: [...board.values()],
    runs: [...runs.values()],
    owners: [...owners.entries()],
    plays: [...plays.entries()],
    purge: PURGE_MARK,
    ungone: UNGONE_MARK,
    hidden: [...hidden],
    gone: [...gone],
    badges: [...badges.entries()],
    messages: [...messages.entries()],
    broadcasts,
    msgSeq
  });
}

function stop(ms) {
  return typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined;
}

async function storeGet() {
  const res = await fetch(STORE_URL + '/get/' + encodeURIComponent(STORE_KEY), {
    headers: { Authorization: 'Bearer ' + STORE_TOKEN },
    signal: stop(4000)
  });
  if (!res.ok) throw new Error('get ' + res.status);
  const data = await res.json();
  const found = data ? data.result : null;
  if (found === null || found === undefined || found === '') return null;
  return JSON.parse(typeof found === 'string' ? found : JSON.stringify(found));
}

async function storeSet(text) {
  const res = await fetch(STORE_URL + '/set/' + encodeURIComponent(STORE_KEY), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + STORE_TOKEN, 'Content-Type': 'text/plain' },
    body: text,
    signal: stop(6000)
  });
  if (!res.ok) throw new Error('set ' + res.status);
}

// A saved row never lowers a live one, so reading the copy twice is safe.
let pruned = false;

function putBoardRow(row) {
  if (!row) return;
  const who = cleanName(row.name);
  if (who && isRetired(who)) pruned = true;
  if (!who || BLOCKED.has(who.toLowerCase()) || isRetired(who)) return;
  // A saved row above every honest total is dropped when the board loads.
  if (clip(row.score) > MAX_ROW_POINTS) { pruned = true; return; }
  const kept = board.get(who) || { name: who, score: 0, max: 0, at: 0 };
  kept.score = Math.min(MAX_ROW_POINTS, Math.max(kept.score, clip(row.score)));
  kept.max = Math.min(MAX_ROW_POINTS, Math.max(kept.max, clip(row.max)));
  kept.at = Math.max(kept.at, Math.max(0, Math.min(1e15, Math.floor(Number(row.at) || 0))));
  board.set(who, kept);
}

function putRunRow(row) {
  if (!row) return;
  const name = cleanName(row.name);
  const song = cleanSong(row.song);
  if (name && isRetired(name)) pruned = true;
  if (!name || !song || BLOCKED.has(name.toLowerCase()) || isRetired(name)) return;
  const acc = Math.max(0, Math.min(100, Number(row.acc) || 0));
  const key = song + '\n' + name;
  const kept = runs.get(key);
  if (!kept || acc > kept.acc || (acc === kept.acc && clip(row.score) > kept.score)) {
    runs.set(key, {
      name,
      song,
      acc,
      score: clip(row.score),
      at: Math.max(0, Math.floor(Number(row.at) || Date.now()))
    });
  }
}

function mergeSaved(doc) {
  if (!doc) return;
  if (Array.isArray(doc.hidden)) {
    for (const raw of doc.hidden) {
      const who = cleanName(raw);
      if (who) hidden.add(who);
    }
  }
  if (Array.isArray(doc.gone)) {
    for (const raw of doc.gone) {
      const who = cleanName(raw);
      if (who) gone.add(who);
    }
  }
  if (Array.isArray(doc.badges)) {
    for (const pair of doc.badges) {
      if (!Array.isArray(pair)) continue;
      const who = cleanName(pair[0]);
      const id = cleanBadge(pair[1]);
      if (who && id) badges.set(who, id);
    }
  }
  if (Array.isArray(doc.broadcasts)) {
    for (const m of doc.broadcasts) {
      if (!m || !m.text) continue;
      const id = Math.max(0, Math.floor(Number(m.id) || 0));
      broadcasts.push({
        id,
        text: String(m.text).slice(0, 200),
        at: Math.max(0, Math.floor(Number(m.at) || 0)),
        from: String(m.from || ownerName()).slice(0, 16)
      });
      msgSeq = Math.max(msgSeq, id);
    }
    while (broadcasts.length > 10) broadcasts.shift();
  }
  if (Array.isArray(doc.messages)) {
    for (const pair of doc.messages) {
      if (!Array.isArray(pair) || !pair[0] || !Array.isArray(pair[1])) continue;
      const who = cleanName(pair[0]);
      if (!who) continue;
      const list = pair[1]
        .filter(m => m && m.text)
        .map(m => ({
          id: Math.max(0, Math.floor(Number(m.id) || 0)),
          text: String(m.text).slice(0, 200),
          at: Math.max(0, Math.floor(Number(m.at) || 0)),
          from: String(m.from || ownerName()).slice(0, 16)
        }))
        .slice(-10);
      for (const m of list) msgSeq = Math.max(msgSeq, m.id);
      if (list.length) messages.set(who, list);
    }
  }
  if (Array.isArray(doc.plays)) {
    for (const pair of doc.plays) {
      if (!Array.isArray(pair) || !SONGS.has(String(pair[0]))) continue;
      const kept = plays.get(pair[0]) || 0;
      plays.set(pair[0], Math.max(kept, clip(pair[1])));
    }
  }
  if (Array.isArray(doc.board)) for (const row of doc.board) putBoardRow(row);
  if (Array.isArray(doc.runs)) for (const row of doc.runs) putRunRow(row);
  if (Array.isArray(doc.owners)) {
    for (const pair of doc.owners) {
      if (!Array.isArray(pair) || !pair[0] || !pair[1]) continue;
      const who = cleanName(pair[0]);
      const uid = String(pair[1]).slice(0, 40);
      if (!who || !uid || BLOCKED.has(who.toLowerCase()) || isRetired(who)) continue;
      if (!owners.has(who)) owners.set(who, uid);
    }
  }
}

async function loadSaved(tries) {
  if (!STORE_URL) return;
  for (let i = 0; i < tries; i++) {
    try {
      const doc = await storeGet();
      mergeSaved(doc);
      if (!doc || doc.scale !== SCALE) {
        // The points moved to the small scale: every old elo is from the big
        // numbers, so the board starts again at zero. One note tells everyone.
        board.clear();
        if (!broadcasts.some(m => m.text === RESET_NOTE)) {
          broadcasts.push({ id: ++msgSeq, text: RESET_NOTE, at: Date.now(), from: ownerName() });
          while (broadcasts.length > 10) broadcasts.shift();
        }
        pruned = true;
      }
      if (!doc || doc.undo !== UNDO) {
        // Put the rows the wipe cleared back. A player who already earned more
        // this year keeps the higher number.
        for (const old of OLD_ROWS) {
          const kept = board.get(old.name);
          if (!kept || kept.score < old.score) {
            board.set(old.name, Object.assign({}, old));
          }
        }
        // The wipe note leaves every menu.
        for (let i = broadcasts.length - 1; i >= 0; i--) {
          if (WIPE_NOTE.test(String(broadcasts[i].text || ''))) broadcasts.splice(i, 1);
        }
        // Rows left by preview checks are not players.
        for (const name of TEST_NAMES) {
          board.delete(name);
          for (const [key, row] of runs) if (row.name === name) runs.delete(key);
          owners.delete(name);
          badges.delete(name);
          messages.delete(name);
          hidden.delete(name);
        }
        pruned = true;
      }
      if (!doc || doc.repair !== REPAIR) {
        for (const [name, row] of REPAIRS) {
          const kept = board.get(name);
          if (!kept) continue;
          if (kept.score !== row.was.score || kept.max !== row.was.max) continue;
          kept.score = row.score;
          kept.max = row.max;
          pruned = true;
        }
      }
      if (!doc || doc.purge !== PURGE_MARK) {
        for (const name of PURGE) {
          if (board.delete(name)) pruned = true;
          for (const [key, row] of runs) if (row.name === name) { runs.delete(key); pruned = true; }
          if (owners.delete(name)) pruned = true;
          if (hidden.delete(name)) pruned = true;
          if (messages.delete(name)) pruned = true;
        }
      }
      if (!doc || doc.ungone !== UNGONE_MARK) {
        for (const name of UNGONE) {
          if (gone.delete(name)) pruned = true;
        }
      }
      saved.ready = true;
      console.log('saved board read: ' + board.size + ' players, ' + runs.size + ' runs');
      // A retired name that was still in the saved copy is now gone from the
      // boards; write the clean copy back once.
      if (pruned) {
        pruned = false;
        saveSoon();
      }
      return;
    } catch (e) {
      console.log('saved board read failed: ' + e.message);
      await new Promise(done => setTimeout(done, 1500));
    }
  }
}

// One save at a time, a short wait after the last change.
function saveSoon() {
  if (!STORE_URL) return;
  clearTimeout(saved.timer);
  saved.timer = setTimeout(() => { saveNow(); }, 1200);
}

async function saveNow() {
  if (!STORE_URL) return;
  if (saved.saving) { saved.again = true; return; }
  if (!saved.ready) {
    // Never write over a saved board that could not be read first.
    await loadSaved(2);
    if (!saved.ready) return;
  }
  saved.saving = true;
  saved.again = false;
  try {
    await storeSet(savedText());
  } catch (e) {
    console.log('saved board write failed: ' + e.message);
  } finally {
    saved.saving = false;
  }
  if (saved.again) saveSoon();
}

setInterval(() => {
  if (STORE_URL && !saved.ready) loadSaved(1);
}, 60000).unref();

// --------------------------------------------------------- open lobby signs
function lobbyRows() {
  const now = Date.now();
  const out = [];
  for (const [code, l] of lobbies) {
    if (now - l.at > LOBBY_TTL) { lobbies.delete(code); continue; }
    out.push({ code: l.code, mode: l.mode, song: l.song, host: l.host, at: l.at });
  }
  out.sort((a, b) => b.at - a.at);
  return out.slice(0, 40);
}

setInterval(() => {
  const now = Date.now();
  for (const [code, l] of lobbies) if (now - l.at > LOBBY_TTL) lobbies.delete(code);
}, 30000).unref();

const server = http.createServer((req, res) => {
  cors(res);
  const url = new URL(req.url, 'http://relay');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  if (url.pathname === '/' || url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    const up = Math.floor((Date.now() - STARTED) / 1000);
    return res.end('bias relay ok ' + BUILD + (STORE_URL ? ' saved' : ' memory') + ' up ' + up + 's');
  }

  // Clearing the boards is not open to the internet: a stranger could wipe
  // every point. Three ways in: this machine (a local run), the owner's own
  // browser (his id holds the owner name), or the word from RESET_TOKEN.
  if (url.pathname === '/scores/reset' && req.method === 'POST') {
    // "This machine" only counts when no proxy carried the request: on Render
    // every real visitor arrives through the proxy, which sets that header.
    const from = String(req.socket.remoteAddress || '');
    const proxied = !!req.headers['x-forwarded-for'];
    const local = !proxied && (from === '127.0.0.1' || from === '::1' || from === '::ffff:127.0.0.1');
    const token = String(req.headers['x-reset-token'] || url.searchParams.get('token') || '');
    const uid = String(url.searchParams.get('uid') || '');
    const allowed = RESET_OPEN || local ||
      (!!RESET_TOKEN && token === RESET_TOKEN) ||
      (!!uid && uid === ownerUid());
    if (!allowed) return json(res, 403, { ok: false, reason: 'no' });
    board.clear();
    runs.clear();
    owners.clear();
    saveNow();
    return json(res, 200, []);
  }

  // ---------------------------------------------- the owner's own tools
  // Every player, hidden ones too. Only the owner's browser id gets in.
  if (url.pathname === '/players' && req.method === 'GET') {
    if (!isOwnerUid(url.searchParams.get('uid'))) return json(res, 403, { ok: false, reason: 'no' });
    return json(res, 200, { ok: true, rows: playerRows() });
  }

  // The relay's clock. Two players start a duo on one instant of it, so their
  // screens and their sound begin together.
  if (url.pathname === '/time' && req.method === 'GET') {
    return json(res, 200, { ok: true, t: Date.now() });
  }

  // A player wears one unlocked achievement next to their name. Only the
  // browser that holds the name may change it.
  if (url.pathname === '/badge' && req.method === 'POST') {
    return body(req, res, 2000, data => {
      const name = cleanName(data.name);
      if (!name || isRetired(name) || BLOCKED.has(name.toLowerCase())) {
        return json(res, 400, { ok: false, reason: 'name' });
      }
      if (!nameFree(name, String(data.uid || ''))) return json(res, 403, { ok: false, reason: 'taken' });
      const id = cleanBadge(data.badge);
      if (id) badges.set(name, id);
      else badges.delete(name);
      saveSoon();
      return json(res, 200, { ok: true, badge: id });
    });
  }

  // The hidden names, so a browser can drop them from its own copy too.
  if (url.pathname === '/hidden' && req.method === 'GET') {
    return json(res, 200, [...hidden]);
  }

  // Hide a player from every board, or bring them back.
  if (url.pathname === '/players/hide' && req.method === 'POST') {
    return body(req, res, 2000, data => {
      if (!isOwnerUid(data.uid)) return json(res, 403, { ok: false, reason: 'no' });
      const name = cleanName(data.name);
      if (!name || name.toLowerCase() === OWNER) return json(res, 400, { ok: false, reason: 'name' });
      if (data.hidden === false) hidden.delete(name);
      else hidden.add(name);
      saveSoon();
      return json(res, 200, { ok: true, rows: playerRows() });
    });
  }

  // Remove a player: no row on any board, no song runs, and the name cannot
  // come back from a browser copy.
  if (url.pathname === '/players/remove' && req.method === 'POST') {
    return body(req, res, 2000, data => {
      if (!isOwnerUid(data.uid)) return json(res, 403, { ok: false, reason: 'no' });
      const name = cleanName(data.name);
      if (!name || name.toLowerCase() === OWNER) return json(res, 400, { ok: false, reason: 'name' });
      board.delete(name);
      for (const [key, row] of runs) if (row.name === name) runs.delete(key);
      owners.delete(name);
      messages.delete(name);
      hidden.delete(name);
      gone.add(name);
      saveSoon();
      return json(res, 200, { ok: true, rows: playerRows() });
    });
  }

  // The owner can put a player's elo where he wants it by hand, for example
  // after the elo reset. The player gets a note on their menu about it. He
  // can set his own elo too.
  if (url.pathname === '/players/elo' && req.method === 'POST') {
    return body(req, res, 2000, data => {
      if (!isOwnerUid(data.uid)) return json(res, 403, { ok: false, reason: 'no' });
      const name = cleanName(data.name);
      if (!name || isRetired(name) || BLOCKED.has(name.toLowerCase())) {
        return json(res, 400, { ok: false, reason: 'name' });
      }
      const raw = Number(data.score);
      if (!isFinite(raw) || raw < 0) return json(res, 400, { ok: false, reason: 'score' });
      const entry = board.get(name) || { name, score: 0, max: 0, at: 0 };
      entry.score = Math.min(MAX_ROW_POINTS, clip(Math.round(raw)));
      entry.at = Date.now();
      board.set(name, entry);
      const list = messages.get(name) || [];
      list.push({
        id: ++msgSeq,
        text: 'Owner altered your elo. Your elo is now ' + entry.score + '.',
        at: Date.now(),
        from: ownerName()
      });
      while (list.length > 10) list.shift();
      messages.set(name, list);
      saveSoon();
      return json(res, 200, { ok: true, rows: playerRows() });
    });
  }

  // One message for every player at once.
  if (url.pathname === '/message/all' && req.method === 'POST') {
    return body(req, res, 4000, data => {
      if (!isOwnerUid(data.uid)) return json(res, 403, { ok: false, reason: 'no' });
      const text = String(data.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!text) return json(res, 400, { ok: false, reason: 'empty' });
      broadcasts.push({ id: ++msgSeq, text, at: Date.now(), from: ownerName() });
      while (broadcasts.length > 10) broadcasts.shift();
      saveSoon();
      return json(res, 200, { ok: true });
    });
  }

  // A message from the owner to one player. The player reads their own list
  // by name, so the words show in that player's menu.
  if (url.pathname === '/message') {
    if (req.method === 'GET') return json(res, 200, { ok: true, rows: messageRows(url.searchParams.get('name')) });
    if (req.method === 'POST') {
      return body(req, res, 4000, data => {
        if (!isOwnerUid(data.uid)) return json(res, 403, { ok: false, reason: 'no' });
        const name = cleanName(data.name);
        const text = String(data.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (!name || !text) return json(res, 400, { ok: false, reason: 'empty' });
        const list = messages.get(name) || [];
        list.push({ id: ++msgSeq, text, at: Date.now(), from: ownerName() });
        while (list.length > 10) list.shift();
        messages.set(name, list);
        saveSoon();
        return json(res, 200, { ok: true, rows: playerRows() });
      });
    }
  }

  // Take a name. One name, one player.
  if (url.pathname === '/claim' && req.method === 'POST') {
    return body(req, res, 2000, data => {
      const name = cleanName(data.name);
      const uid = String(data.uid || '').slice(0, 40);
      if (!name) return json(res, 400, { ok: false, reason: 'empty' });
              if (BLOCKED.has(name.toLowerCase()) || isRetired(name)) return json(res, 409, { ok: false, reason: 'reserved' });
        if (!uid) return json(res, 400, { ok: false, reason: 'no id' });
      if (!nameFree(name, uid)) return json(res, 409, { ok: false, reason: 'taken' });
      owners.set(name, uid);
      saveSoon();
      return json(res, 200, { ok: true, name });
    });
  }

  // A started run counts against its song. Ids outside the game are refused.
  if (url.pathname === '/plays') {
    if (req.method === 'GET') return json(res, 200, playRows());
    if (req.method === 'POST') {
      return body(req, res, 2000, data => {
        const song = cleanSong(data.song);
        if (!SONGS.has(song)) return json(res, 400, { ok: false, reason: 'song' });
        plays.set(song, (plays.get(song) || 0) + 1);
        saveSoon();
        return json(res, 200, playRows());
      });
    }
  }

  // A song board is open to everyone: any player's clear goes in, whatever
  // browser they use. Only names that are blocked or retired are refused, so
  // a friend is never told "taken" here and left without a row.
  if (url.pathname === '/runs') {
    if (req.method === 'GET') {
      const song = cleanSong(url.searchParams.get('song'));
      return json(res, 200, { rows: runRows(song), owner: ownerRun(song) });
    }
    if (req.method === 'POST') {
      return body(req, res, 4000, data => {
        const name = cleanName(data.name);
        const song = cleanSong(data.song);
        if (!name || !song) return json(res, 400, { ok: false, reason: 'empty' });
        if (BLOCKED.has(name.toLowerCase()) || isRetired(name)) return json(res, 409, { ok: false, reason: 'reserved' });
        if (!ipAllowed(req)) return json(res, 429, { ok: false, reason: 'ip' });
        const acc = Math.max(0, Math.min(100, Number(data.acc) || 0));
        // A song row carries one clear, so its points also stay under the
        // most an honest run can reach.
        const runScore = Math.min(MAX_RUN_POINTS, clip(data.score));
        const key = song + '\n' + name;
        const kept = runs.get(key);
        if (!kept || acc > kept.acc || (acc === kept.acc && clip(data.score) > kept.score)) {
          runs.set(key, { name, song, acc, score: runScore, at: Date.now() });
          saveSoon();
        }
        return json(res, 200, { ok: true, rows: runRows(song), owner: ownerRun(song) });
      });
    }
  }

  if (url.pathname === '/scores') {
    if (req.method === 'GET') return json(res, 200, boardRows());
    if (req.method === 'POST') {
      return body(req, res, 4000, data => {
        // Only the small point scale goes in now: an older browser copy with
        // the big numbers cannot post its points. A browser never puts rows
        // back either: the saved store is the one copy of the board.
        if (Number(data.scale) !== SCALE) return json(res, 409, { ok: false, reason: 'scale' });
        const name = cleanName(data.name);
        const uid = String(data.uid || '').slice(0, 40);
        if (!name) return json(res, 400, { ok: false, reason: 'empty' });
        if (BLOCKED.has(name.toLowerCase()) || isRetired(name)) return json(res, 409, { ok: false, reason: 'reserved' });
        if (!nameFree(name, uid)) return json(res, 409, { ok: false, reason: 'taken' });
        const points = clip(data.points);
        // No honest run reaches this many points in one song.
        if (points > MAX_RUN_POINTS) return json(res, 422, { ok: false, reason: 'high' });
        if (!ipAllowed(req)) return json(res, 429, { ok: false, reason: 'ip' });
        const last = lastPost.get(name) || 0;
        if (Date.now() - last < RUN_GAP_MS) return json(res, 429, { ok: false, reason: 'fast' });
        lastPost.set(name, Date.now());
        // A brand-new name is a new player. More than a dozen new names from
        // one address in ten minutes is a farm, not players.
        if (!board.has(name) && !ipNameAllowed(req)) {
          return json(res, 429, { ok: false, reason: 'names' });
        }
        const entry = board.get(name) || { name, score: 0, max: 0, at: 0 };
        entry.score = Math.min(MAX_ROW_POINTS, entry.score + points);
        entry.max = Math.min(MAX_ROW_POINTS, entry.max + clip(data.ceiling));
        entry.at = Date.now();
        board.set(name, entry);
        saveSoon();
        return json(res, 200, boardRows());
      });
    }
  }

  // Open lobby signs: a host puts one up, refreshes it while the room lives,
  // and takes it down when he leaves.
  if (url.pathname === '/lobbies' && req.method === 'GET') {
    return json(res, 200, lobbyRows());
  }

  if (url.pathname === '/lobby' && req.method === 'POST') {
    return body(req, res, 2000, data => {
      const code = String(data.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      if (code.length < 2) return json(res, 400, { ok: false, reason: 'code' });
      const host = cleanName(data.host);
      if (!host) return json(res, 400, { ok: false, reason: 'name' });
      const song = cleanSong(data.song);
      lobbies.set(code, {
        code,
        mode: data.mode === 'duo' ? 'duo' : 'duel',
        song: SONGS.has(song) ? song : '',
        host,
        uid: String(data.uid || '').slice(0, 40),
        at: Date.now()
      });
      return json(res, 200, { ok: true, rows: lobbyRows() });
    });
  }

  // The owner closes an open lobby, or every open lobby. The room gets a
  // 'close' event, so a host who is still here leaves too and the sign does
  // not come back.
  if (url.pathname === '/lobby/remove' && req.method === 'POST') {
    return body(req, res, 1000, data => {
      if (!isOwnerUid(data.uid)) return json(res, 403, { ok: false, reason: 'no' });
      const codes = data.all === true ? [...lobbies.keys()] : [String(data.code || '').toUpperCase()];
      for (const code of codes) {
        if (!code) continue;
        lobbies.delete(code);
        const r = rooms.get(code);
        if (!r) continue;
        const ev = { n: r.events.length ? r.events[r.events.length - 1].n + 1 : 1, d: { t: 'close', by: 'owner' } };
        r.events.push(ev);
        const out = line(ev);
        for (const client of r.clients) {
          try { client.write(out); } catch (e) { r.clients.delete(client); }
        }
      }
      return json(res, 200, { ok: true, rows: lobbyRows() });
    });
  }

  if (url.pathname === '/lobby/leave' && req.method === 'POST') {
    return body(req, res, 1000, data => {
      const code = String(data.code || '').toUpperCase();
      const kept = lobbies.get(code);
      if (kept && (!kept.uid || kept.uid === String(data.uid || ''))) lobbies.delete(code);
      return json(res, 200, { ok: true, rows: lobbyRows() });
    });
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
  // Old post times are dropped, so the two maps stay small.
  for (const [ip, list] of ipPosts) {
    const kept = list.filter(t => now - t < IP_WINDOW_MS);
    if (kept.length) ipPosts.set(ip, kept);
    else ipPosts.delete(ip);
  }
  for (const [name, at] of lastPost) if (now - at > 60000) lastPost.delete(name);
}, 60000).unref();

function start() {
  const where = STORE_URL ? ' (saved board on)' : ' (memory only)';
  server.listen(PORT, () => console.log('bias relay listening on ' + PORT + where));
}

if (STORE_URL) loadSaved(2).then(start);
else start();
