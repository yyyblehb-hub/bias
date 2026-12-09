// Two browsers: one plays, one watches by room code. Runs against the local
// relay and the local copy of the site.
import { chromium } from 'playwright';
import fs from 'fs';

const OUT = '/workspace/chats/b51f4a6d2a22599899f88802';
const chart = JSON.parse(fs.readFileSync(OUT + '/charts/user-chart.json', 'utf8'));
const KEYS = ['d', 'f', 'j', 'k'];
const URL = 'http://localhost:8099/index.html?relay=http://localhost:8787';
const log = (...a) => console.log(...a);

const browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--mute-audio'] });
const errs = [];

async function open(who) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => errs.push(who + ': ' + e.message));
  await page.addInitScript(name => {
    try { localStorage.setItem('bias.user', JSON.stringify(name)); } catch (e) {}
  }, who);
  await page.goto(URL, { waitUntil: 'load', timeout: 30000 });
  await page.waitForTimeout(800);
  await page.click('#gate').catch(() => {});
  await page.waitForTimeout(700);
  return page;
}

// ---- the player: open a room, then play
const host = await open('friend');
await host.click('#btn-spectate');
await host.waitForSelector('#spec-overlay.open', { timeout: 5000 });
await host.click('#spec-create');
await host.waitForTimeout(300);
const code = (await host.locator('#spec-code').textContent()).trim();
log('room code:', code, '| state:', (await host.locator('#spec-state').textContent()).trim());
await host.keyboard.press('Escape');
await host.waitForTimeout(300);

// ---- the watcher: join that room
const spec = await open('me');
await spec.click('#btn-spectate');
await spec.waitForSelector('#spec-overlay.open', { timeout: 5000 });
// this headless browser cannot insert text, so set the value the way typing would
await spec.evaluate(c => {
  const el = document.getElementById('spec-input');
  el.value = c;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, code);
await spec.click('#spec-form button[type=submit]');
await spec.waitForTimeout(1200);
log('watcher view open:', await spec.evaluate(() => document.getElementById('spec-view').className.includes('on')));
log('watcher header:', (await spec.locator('#spec-who').textContent()).trim());

// ---- the player starts the 2 star run and plays 15 seconds
await host.click('#btn-play');
await host.waitForSelector('#song-overlay.open', { timeout: 10000 });
await host.click('#song-list .song-row');
await host.waitForFunction(() => document.getElementById('game').className.includes('on'), null, { timeout: 15000 });

const read = () => host.evaluate(() => {
  const a = document.getElementById('chart-audio');
  return { t: a.currentTime, score: document.getElementById('game-score').textContent };
});

let i = 0;
while (true) {
  const s = await read();
  while (i < chart.length && chart[i][0] <= s.t * 1000 + 35) {
    if (chart[i][0] >= s.t * 1000 - 140) await host.keyboard.press(KEYS[chart[i][1]]);
    i++;
  }
  if (s.t > 15) break;
  await host.waitForTimeout(22);
}

await spec.waitForTimeout(1500);
const seen = await spec.evaluate(() => ({
  who: document.getElementById('spec-who').textContent.trim(),
  score: document.getElementById('spec-score').textContent,
  combo: document.getElementById('spec-combo').textContent,
  acc: document.getElementById('spec-acc').textContent,
  notes: document.getElementById('spec-notes').textContent,
  rows: document.querySelectorAll('#spec-feed li').length,
  top: [...document.querySelectorAll('#spec-feed li')].slice(0, 3).map(li => li.textContent.trim())
}));
log('watcher sees:', JSON.stringify(seen));
log('player score:', await host.locator('#game-score').innerText());
await spec.screenshot({ path: OUT + '/pw-spectate.png' });
log('errors:', errs.length ? errs.slice(0, 5) : 'none');
await browser.close();
log('done');
