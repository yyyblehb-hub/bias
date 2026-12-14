// Play the whole 2 star chart in a real browser on the live Render site,
// pressing the right key for every note, then test the apple at 1:52.
import { chromium } from 'playwright';
import fs from 'fs';

const OUT = '/workspace/chats/b51f4a6d2a22599899f88802';
const chart = JSON.parse(fs.readFileSync(OUT + '/charts/user-chart.json', 'utf8'));
const KEYS = ['d', 'f', 'j', 'k'];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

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

await page.goto('https://bias-rhythm-game.onrender.com/', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(1200);
await page.click('#gate').catch(() => {});
await page.waitForTimeout(900);
await page.click('#btn-play');
await page.waitForSelector('#song-overlay.open', { timeout: 15000 });
log('card:', (await page.locator('#song-list .song-row').first().innerText()).replace(/\n/g, ' | '));
await page.click('#song-list .song-row');
await page.waitForFunction(() => document.getElementById('game').className.includes('on'), null, { timeout: 15000 });

const state = () => page.evaluate(() => {
  const a = document.getElementById('chart-audio');
  const apple = document.getElementById('apple');
  const b = apple.getBoundingClientRect();
  return {
    t: a.currentTime,
    playing: !a.paused,
    score: document.getElementById('game-score').textContent,
    health: document.getElementById('game-health-pct').textContent,
    perfect: document.getElementById('j-perfect').textContent,
    great: document.getElementById('j-great').textContent,
    bad: document.getElementById('j-bad').textContent,
    miss: document.getElementById('j-miss').textContent,
    appleOn: document.getElementById('apple-layer').className.includes('on'),
    ax: Math.round(b.x + b.width / 2),
    ay: Math.round(b.y + b.height / 2),
    size: Math.round(b.width),
    line: Math.round(window.innerHeight * 0.706),
    pop: document.getElementById('judge-pop').textContent,
    done: document.getElementById('game-result').textContent.slice(0, 40)
  };
});

const num = s => Number(String(s).replace(/[^0-9]/g, '')) || 0;
let i = 0;
let appleSeen = null;
let touched = null;
let dropped = null;
let failures = 0;

while (true) {
  const s = await state();
  if (s.t > 0.15 && s.playing === false) log('audio is paused');
  // press every note that is due
  while (i < chart.length && chart[i][0] <= s.t * 1000 + 35) {
    if (chart[i][0] >= s.t * 1000 - 140) {
      await page.keyboard.press(KEYS[chart[i][1]]);
    }
    i++;
  }
  // the apple part
  if (!appleSeen && s.appleOn) {
    appleSeen = s;
    log('APPLE APPEARS at t=' + s.t.toFixed(2) + 's', JSON.stringify({ y: s.ay, size: s.size, line: s.line, score: s.score }));
    await page.screenshot({ path: OUT + '/pw-apple-on.png' });
    await page.mouse.move(s.ax, s.ay);
  }
  if (appleSeen && !touched) {
    await page.waitForTimeout(120);
    const t1 = await state();
    touched = { before: appleSeen.ay, after: t1.ay, bop: await page.evaluate(() => document.getElementById('apple').className.includes('bop')) };
    log('MOUSE TOUCH: apple y', touched.before, '->', touched.after, '| bop class:', touched.bop);
    await page.screenshot({ path: OUT + '/pw-apple-touch.png' });
    await page.mouse.move(40, 80);   // get the pointer out of the way
    touched.score = t1.score;
  }
  if (touched && !dropped) {
    if (num(s.score) !== num(touched.score)) {
      dropped = { scoreBefore: touched.score, scoreAfter: s.score, y: s.ay, line: s.line, pop: s.pop };
      log('DROP: score', dropped.scoreBefore, '->', dropped.scoreAfter, '| cost', num(dropped.scoreBefore) - num(dropped.scoreAfter),
          '| apple y', dropped.y, 'under line', dropped.line, '| pop', JSON.stringify(dropped.pop));
      await page.screenshot({ path: OUT + '/pw-apple-drop.png' });
    }
  }
  if (s.t > 141 || s.done) {
    log('END at t=' + s.t.toFixed(2), '| result:', JSON.stringify(s.done));
    log('final score', s.score, '| perfect', s.perfect, 'great', s.great, 'bad', s.bad, 'miss', s.miss, '| health', s.health);
    break;
  }
  if (i >= chart.length && s.t > 212) {
    log('chart done at t=' + s.t.toFixed(2));
    break;
  }
  await page.waitForTimeout(22);
}

log('apple:', JSON.stringify({ appleSeen: !!appleSeen, touched, dropped }));
log('console errors:', errs.length ? errs.slice(0, 8) : 'none');
await browser.close();
log('done');
