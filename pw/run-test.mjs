// Test the live Render game in a real browser.
// Run A: do the keys light and hit notes?
// Run B: jump to 1:52 and test the apple (mouse bounce, cost when it drops).
import { chromium } from 'playwright';

const OUT = '/workspace/chats/b51f4a6d2a22599899f88802';
const log = (...a) => console.log(...a);

const browser = await chromium.launch({
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--mute-audio']
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message));

await page.addInitScript(() => {
  try { localStorage.setItem('bias.user', JSON.stringify('tester')); } catch (e) {}
});

async function startRun() {
  await page.goto('https://bias-rhythm-game.onrender.com/', { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(1200);
  await page.click('#gate').catch(() => {});
  await page.waitForTimeout(900);
  await page.click('#btn-play');
  await page.waitForSelector('#song-overlay.open', { timeout: 15000 });
  const card = (await page.locator('#song-list .song-row').first().innerText()).replace(/\n/g, ' | ');
  await page.click('#song-list .song-row');
  await page.waitForFunction(() => document.getElementById('game').className.includes('on'), null, { timeout: 15000 });
  await page.waitForTimeout(1400);
  return card;
}

const num = s => Number(String(s).replace(/[^0-9]/g, '')) || 0;

// ---------------------------------------------------------------- run A: keys
log('RUN A - keys');
const card = await startRun();
log('song card:', card);

const lit = {};
for (const k of ['d', 'f', 'j', 'k']) {
  await page.keyboard.down(k);
  await page.waitForTimeout(60);
  lit[k] = await page.evaluate(() => [...document.querySelectorAll('#game-keys .game-key')]
    .map(el => (el.className.includes('pressed') ? '1' : '0')).join(''));
  await page.keyboard.up(k);
  await page.waitForTimeout(80);
}
log('key boxes lit (d f j k):', JSON.stringify(lit));

const before = await page.evaluate(() => ({
  score: document.getElementById('game-score').textContent,
  perfect: document.getElementById('j-perfect').textContent,
  great: document.getElementById('j-great').textContent,
  bad: document.getElementById('j-bad').textContent,
  miss: document.getElementById('j-miss').textContent
}));
for (let i = 0; i < 60; i++) {
  await page.keyboard.press(['d', 'f', 'j', 'k'][i % 4]);
  await page.waitForTimeout(75);
}
const after = await page.evaluate(() => ({
  score: document.getElementById('game-score').textContent,
  perfect: document.getElementById('j-perfect').textContent,
  great: document.getElementById('j-great').textContent,
  bad: document.getElementById('j-bad').textContent,
  miss: document.getElementById('j-miss').textContent
}));
log('before burst:', JSON.stringify(before));
log('after burst: ', JSON.stringify(after));
log('score went up:', num(after.score) > num(before.score), '| hits landed:', num(after.perfect) + num(after.great) + num(after.bad));
await page.screenshot({ path: OUT + '/pw-keys.png' });

// --------------------------------------------------------------- run B: apple
log('');
log('RUN B - apple at 1:52');
await startRun();

// jump the song clock to just before 1:52 (the file can be seeked on Render)
const jumped = await page.evaluate(async () => {
  const a = document.getElementById('chart-audio');
  for (let i = 0; i < 60 && a.readyState < 2; i++) await new Promise(r => setTimeout(r, 100));
  a.currentTime = 111.3;
  await new Promise(r => setTimeout(r, 700));
  return { t: a.currentTime, ranges: a.seekable.length ? a.seekable.end(0) : null };
});
log('clock jumped to:', JSON.stringify(jumped));

await page.waitForTimeout(2200);
const appleAt = () => page.evaluate(() => {
  const layer = document.getElementById('apple-layer');
  const el = document.getElementById('apple');
  const b = el.getBoundingClientRect();
  return {
    on: layer.className.includes('on'),
    x: Math.round(b.x + b.width / 2),
    y: Math.round(b.y + b.height / 2),
    size: Math.round(b.width),
    line: Math.round(window.innerHeight * 0.706),
    score: document.getElementById('game-score').textContent,
    pop: document.getElementById('judge-pop').textContent
  };
});

let a0 = await appleAt();
log('apple when it appears:', JSON.stringify(a0));
await page.screenshot({ path: OUT + '/pw-apple.png' });

if (!a0.on) {
  log('apple did not appear - stop here');
} else {
  // mouse into the apple
  await page.mouse.move(a0.x, a0.y);
  await page.waitForTimeout(60);
  const a1 = await appleAt();
  await page.waitForTimeout(160);
  const a2 = await appleAt();
  log('after mouse touch: y', a1.y, '->', a2.y, '| went up:', a2.y < a0.y, '| bop class:', await page.evaluate(() => document.getElementById('apple').className.includes('bop')));

  // mouse away, watch it drop
  await page.mouse.move(40, 80);
  let drop = null;
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(150);
    const s = await appleAt();
    if (num(s.score) !== num(a2.score) || s.pop === 'MISS!') { drop = s; break; }
  }
  log('score before the drop:', a2.score, '| at the drop:', drop ? JSON.stringify(drop) : 'no drop seen in 9s');
  if (drop) {
    log('cost:', num(a2.score) - num(drop.score), 'points | apple back above the line:', drop.y < drop.line);
  }
  await page.screenshot({ path: OUT + '/pw-apple-drop.png' });
}

log('');
log('console errors:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();
log('done');
