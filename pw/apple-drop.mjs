// Play to 1:52, then leave the apple alone and record what the drop costs.
import { chromium } from 'playwright';
import fs from 'fs';

const OUT = '/workspace/chats/b51f4a6d2a22599899f88802';
const chart = JSON.parse(fs.readFileSync(OUT + '/charts/user-chart.json', 'utf8'));
const KEYS = ['d', 'f', 'j', 'k'];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const num = s => Number(String(s).replace(/[^0-9]/g, '')) || 0;

const browser = await chromium.launch({
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--mute-audio']
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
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
await page.click('#song-list .song-row');
await page.waitForFunction(() => document.getElementById('game').className.includes('on'), null, { timeout: 15000 });
await page.mouse.move(40, 80);   // pointer stays far away from the apple

const read = () => page.evaluate(() => {
  const a = document.getElementById('chart-audio');
  const b = document.getElementById('apple').getBoundingClientRect();
  return {
    t: Math.round(a.currentTime * 1000),
    score: document.getElementById('game-score').textContent,
    y: Math.round(b.y + b.height / 2),
    on: document.getElementById('apple-layer').className.includes('on'),
    pop: document.getElementById('judge-pop').textContent,
    health: document.getElementById('game-health-pct').textContent,
    line: Math.round(window.innerHeight * 0.706)
  };
});

// play the chart up to 1:52, mouse far away the whole time
let i = 0;
let at = null;
while (true) {
  const s = await read();
  if (s.t >= 111500) { at = s; break; }
  while (i < chart.length && chart[i][0] <= s.t + 35) {
    if (chart[i][0] >= s.t - 140) await page.keyboard.press(KEYS[chart[i][1]]);
    i++;
  }
  await page.waitForTimeout(22);
}
log('at 1:51.5:', JSON.stringify(at));

// stop pressing: notes will be missed, that is fine. watch only the apple and score.
const series = [];
let dropSeen = null;
const start = Date.now();
let appleOn = false;
while (Date.now() - start < 9000) {
  const s = await read();
  series.push(s);
  if (s.on && !appleOn) { appleOn = true; log('apple appears at t=' + s.t + 'ms  y=' + s.y + '  line=' + s.line + '  score=' + s.score); }
  if (appleOn && !dropSeen && series.length > 1 && num(s.score) < num(series[series.length - 2].score)) {
    dropSeen = { before: series[series.length - 2], after: s };
    log('DROP at t=' + s.t + 'ms: score', dropSeen.before.score, '->', s.score,
        '| cost', num(dropSeen.before.score) - num(s.score),
        '| apple y', dropSeen.before.y, '->', s.y, '(line ' + s.line + ')',
        '| pop', JSON.stringify(s.pop));
    await page.screenshot({ path: OUT + '/pw-apple-drop.png' });
  }
  await page.waitForTimeout(50);
}

const maxY = Math.max(...series.filter(s => s.on).map(s => s.y));
log('apple seen:', appleOn, '| lowest apple y while alone:', maxY, '| line:', series[0].line);
log('score path:', [...new Set(series.map(s => s.score))].join(' -> '));
log('pops seen:', [...new Set(series.map(s => s.pop))].join(', '));
log('after the drop, apple y:', series.slice(-3).map(s => s.y).join(', '));
log('errors:', errs.length ? errs : 'none');
await browser.close();
log('done');
