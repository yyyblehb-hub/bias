// Play the live Render game: start the 2 star chart, check the keys, then jump
// to 1:52 and test the apple (bounce off the mouse, cost when it drops).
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

// a saved name, so the game goes straight to the song list
await page.addInitScript(() => {
  try { localStorage.setItem('bias.user', JSON.stringify('tester')); } catch (e) {}
});
await page.goto('https://bias-rhythm-game.onrender.com/', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(1500);

// start gate, then a name, then the song list
await page.click('#gate').catch(() => {});
await page.waitForTimeout(1200);
log('after gate:', await page.evaluate(() => [...document.querySelectorAll('.overlay')]
  .map(el => el.id + (el.className.includes('open') ? ':open' : ':shut')).join(' ')));

async function tryPlay() {
  await page.click('#btn-play');
  await page.waitForTimeout(700);
  if (await page.locator('#name-overlay.open').count()) {
    log('name asked for');
    await page.fill('#name-input', 'tester');
    await page.click('#name-form button[type=submit]');
    await page.waitForTimeout(900);
    if (await page.locator('#name-overlay.open').count()) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);
    }
    await page.click('#btn-play', { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(900);
  }
}
await tryPlay();
await page.waitForSelector('#song-overlay.open', { timeout: 10000 }).catch(async () => {
  await page.screenshot({ path: OUT + '/pw-stuck.png' });
  log('stuck:', await page.evaluate(() => [...document.querySelectorAll('.overlay')]
    .map(el => el.id + (el.className.includes('open') ? ':open' : ':shut')).join(' ') +
    ' | gate aria: ' + document.getElementById('gate').getAttribute('aria-hidden') +
    ' | body: ' + document.body.className));
  throw new Error('song list did not open');
});
const card = (await page.locator('#song-list .song-row').first().innerText()).replace(/\n/g, ' | ');
log('song card:', card);

const diff = await page.locator('#song-list .song-row .diff-btn').allInnerTexts();
log('chart buttons:', diff.join(' / '));

await page.click('#song-list .song-row');
await page.waitForTimeout(4500);
const inGame = await page.evaluate(() => {
  const g = document.getElementById('game');
  return { cls: g.className, aria: g.getAttribute('aria-hidden'), keys: document.querySelectorAll('#game-keys .game-key').length };
});
log('game:', JSON.stringify(inGame));
await page.screenshot({ path: OUT + '/pw-run.png' });

// keys: press each chart key and see the box light up
const pressed = {};
for (const k of ['d', 'f', 'j', 'k']) {
  await page.keyboard.down(k);
  pressed[k] = await page.evaluate(() => [...document.querySelectorAll('#game-keys .game-key')]
    .map(el => el.className.includes('pressed') ? 1 : 0).join(''));
  await page.keyboard.up(k);
  await page.waitForTimeout(120);
}
log('key boxes pressed (one per key):', JSON.stringify(pressed));

const scoreBefore = await page.locator('#game-score').innerText();
for (let i = 0; i < 40; i++) {
  await page.keyboard.press(['d', 'f', 'j', 'k'][i % 4]);
  await page.waitForTimeout(90);
}
const scoreAfter = await page.locator('#game-score').innerText();
log('score after key burst:', scoreBefore, '->', scoreAfter,
    '| hits:', await page.locator('#j-perfect').innerText(), '/', await page.locator('#j-great').innerText(),
    '| misses:', await page.locator('#j-miss').innerText());

// can we jump the song clock to 1:52?
const seek = await page.evaluate(async () => {
  const a = document.getElementById('chart-audio');
  const before = { t: a.currentTime, ranges: a.seekable.length ? [[a.seekable.start(0), a.seekable.end(0)]] : [] };
  try { a.currentTime = 111.4; } catch (e) { return { before, error: String(e) }; }
  await new Promise(r => setTimeout(r, 900));
  return { before, after: a.currentTime, duration: a.duration };
});
log('seek:', JSON.stringify(seek));

await page.waitForTimeout(2500);
const appleOn = await page.evaluate(() => {
  const layer = document.getElementById('apple-layer');
  const el = document.getElementById('apple');
  const b = el.getBoundingClientRect();
  return { layerOn: layer.className.includes('on'), x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2), w: Math.round(b.width) };
});
log('apple:', JSON.stringify(appleOn));
await page.screenshot({ path: OUT + '/pw-apple.png' });

// mouse into the apple: it must be kicked up
await page.mouse.move(appleOn.x, appleOn.y);
await page.waitForTimeout(140);
const afterTouch = await page.evaluate(() => {
  const b = document.getElementById('apple').getBoundingClientRect();
  return { y: Math.round(b.y + b.height / 2), bop: document.getElementById('apple').className.includes('bop') };
});
log('apple after mouse touch:', JSON.stringify(afterTouch), '(start y was ' + appleOn.y + ')');

// mouse away: it must fall, cost points, and be thrown back up
const scoreStart = await page.locator('#game-score').innerText();
await page.mouse.move(30, 60);
let drop = null;
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(200);
  const s = await page.evaluate(() => {
    const b = document.getElementById('apple').getBoundingClientRect();
    return {
      y: Math.round(b.y + b.height / 2),
      score: document.getElementById('game-score').textContent,
      pop: document.getElementById('judge-pop').textContent
    };
  });
  if (s.score !== scoreStart) { drop = s; break; }
}
log('score before drop:', scoreStart, '| after drop:', drop ? JSON.stringify(drop) : 'no change in 8s');

await page.screenshot({ path: OUT + '/pw-apple-drop.png' });
log('console errors:', errs.length ? errs.slice(0, 6) : 'none');
await browser.close();
log('done');
