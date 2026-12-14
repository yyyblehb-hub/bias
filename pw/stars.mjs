// Check the star buttons on the live song card, and that the 5 star run starts.
import { chromium } from 'playwright';

const OUT = '/workspace/chats/b51f4a6d2a22599899f88802';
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
await page.waitForTimeout(400);

log('star buttons:', JSON.stringify(await page.locator('#song-list .diff-btn').allInnerTexts()));
log('song card text:', JSON.stringify(await page.locator('#song-list .song-row').first().innerText()));
log('side panel:', JSON.stringify(await page.locator('#song-info').innerText()));
await page.screenshot({ path: OUT + '/pw-stars.png' });

// pick the 5 star chart and start it
await page.locator('#song-list .diff-btn').nth(1).click();
await page.waitForTimeout(400);
log('after picking 5 stars, side panel:', JSON.stringify(await page.locator('#song-info').innerText()));
await page.locator('#song-list .song-row').first().click();
await page.waitForFunction(() => document.getElementById('game').className.includes('on'), null, { timeout: 15000 });
await page.waitForTimeout(1500);

const lit = {};
for (const k of ['d', 'f', 'j', 'k']) {
  await page.keyboard.down(k);
  await page.waitForTimeout(60);
  lit[k] = await page.evaluate(() => [...document.querySelectorAll('#game-keys .game-key')].map(el => el.className.includes('pressed') ? '1' : '0').join(''));
  await page.keyboard.up(k);
}
log('5 star run - key boxes:', JSON.stringify(lit));
await page.waitForTimeout(1500);
log('score:', await page.locator('#game-score').innerText(), '| hits:', await page.locator('#j-perfect').innerText(), '/', await page.locator('#j-great').innerText());
await page.screenshot({ path: OUT + '/pw-5star.png' });
log('errors:', errs.length ? errs : 'none');
await browser.close();
log('done');
