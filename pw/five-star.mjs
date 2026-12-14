// Play the first 30 seconds of the new 5 star chart in a real browser and see
// if the notes line up with the keys.
import { chromium } from 'playwright';
import fs from 'fs';

const OUT = '/workspace/chats/b51f4a6d2a22599899f88802';
const chart = JSON.parse(fs.readFileSync(OUT + '/charts/five-star.json', 'utf8'));
const KEYS = ['d', 'f', 'j', 'k'];
const log = (...a) => console.log(...a);

const browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
await page.addInitScript(() => { try { localStorage.setItem('bias.user', JSON.stringify('tester')); } catch (e) {} });

await page.goto('https://bias-rhythm-game.onrender.com/', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(1200);
await page.click('#gate').catch(() => {});
await page.waitForTimeout(900);
await page.click('#btn-play');
await page.waitForSelector('#song-overlay.open', { timeout: 15000 });
await page.locator('#song-list .diff-btn').nth(1).click();   // the 5 star pick
await page.waitForTimeout(400);
await page.locator('#song-list .song-row').first().click();
await page.waitForFunction(() => document.getElementById('game').className.includes('on'), null, { timeout: 15000 });

const read = () => page.evaluate(() => {
  const a = document.getElementById('chart-audio');
  return {
    t: a.currentTime,
    score: document.getElementById('game-score').textContent,
    perfect: document.getElementById('j-perfect').textContent,
    great: document.getElementById('j-great').textContent,
    bad: document.getElementById('j-bad').textContent,
    miss: document.getElementById('j-miss').textContent,
    health: document.getElementById('game-health-pct').textContent
  };
});

let i = 0;
let shots = 0;
while (true) {
  const s = await read();
  while (i < chart.length && chart[i][0] <= s.t * 1000 + 35) {
    if (chart[i][0] >= s.t * 1000 - 140) { await page.keyboard.press(KEYS[chart[i][1]]); shots++; }
    i++;
  }
  if (s.t > 30) { log('30 s in:', JSON.stringify(s), '| key presses:', shots); break; }
  await page.waitForTimeout(22);
}
await page.screenshot({ path: OUT + '/pw-5star-play.png' });
log('errors:', errs.length ? errs : 'none');
await browser.close();
log('done');
