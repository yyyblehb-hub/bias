// Local check of the update note, the changelog and the new Fearful Critter
// song. The relay is stubbed, so nothing reaches the live boards.
import { chromium } from 'playwright';

const OUT = '/workspace/chats/b51f4a6d2a22599899f88802';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const browser = await chromium.launch({
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader', '--mute-audio']
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });

const stub = body => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(body)
});
await page.route('**/plays', r => r.fulfill(stub({ ok: true, plays: {} })));
await page.route('**/scores**', r => r.fulfill(stub({ ok: true, rows: [] })));
await page.route('**/runs**', r => r.fulfill(stub({ ok: true, rows: [] })));
await page.route('**/claim', r => r.fulfill(stub({ ok: true })));

await page.addInitScript(() => {
  try {
    localStorage.removeItem('bias.notes');
    localStorage.setItem('bias.user', JSON.stringify('Sernik'));
  } catch (e) {}
});

await page.goto('http://127.0.0.1:3000/index.html?x=' + Date.now(), { waitUntil: 'load', timeout: 40000 });
await page.waitForTimeout(1200);
await page.click('#gate').catch(() => {});
await page.waitForTimeout(2400);

log('note:', await page.evaluate(() => ({
  open: document.getElementById('notes-overlay').classList.contains('open'),
  name: document.getElementById('notes-name').textContent,
  ver: document.querySelector('#notes-body .news-ver').textContent,
  items: [...document.querySelectorAll('#notes-body .news-item')].map(e => e.textContent)
})));
await page.screenshot({ path: OUT + '/shots/update-note.png' });

await page.click('#notes-log');
await page.waitForTimeout(600);
log('log:', await page.evaluate(() => ({
  open: document.getElementById('log-overlay').classList.contains('open'),
  noteClosed: !document.getElementById('notes-overlay').classList.contains('open'),
  names: [...document.querySelectorAll('#log-body .news-name')].map(e => e.textContent),
  items: document.querySelectorAll('#log-body .news-item').length,
  seen: localStorage.getItem('bias.notes')
})));
await page.screenshot({ path: OUT + '/shots/changelog.png' });

await page.click('#log-overlay [data-close]');
await page.waitForTimeout(400);
await page.click('#btn-log');
await page.waitForTimeout(500);
const menuLog = await page.evaluate(() => document.getElementById('log-overlay').classList.contains('open'));
log('menu changelog button:', menuLog);
await page.click('#log-overlay [data-close]');
await page.waitForTimeout(300);

// Song list: hover the new song, read the card, then play it.
await page.click('#btn-play');
await page.waitForSelector('#song-overlay.open', { timeout: 15000 });
await page.waitForTimeout(900);
if (await page.locator('#name-overlay.open').count()) {
  await page.fill('#name-input', 'Sernik');
  await page.click('#name-form button[type=submit]');
  await page.waitForTimeout(900);
}
const rows = await page.evaluate(() => [...document.querySelectorAll('#song-list .song-row')].map(r => r.innerText.replace(/\n/g, ' | ')));
log('rows:', rows);

await page.evaluate(() => {
  const row = [...document.querySelectorAll('#song-list .song-row')].find(r => r.textContent.includes('Fearful'));
  row.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
});
await page.waitForTimeout(800);
const card = await page.evaluate(() => ({
  text: document.getElementById('song-info').textContent.replace(/\s+/g, ' ').trim(),
  cover: (() => {
    const art = [...document.querySelectorAll('#song-list .song-row')].find(r => r.textContent.includes('Fearful')).querySelector('.song-art');
    const b = art.getBoundingClientRect();
    return {
      box: Math.round(b.width) + 'x' + Math.round(b.height),
      nat: art.naturalWidth + 'x' + art.naturalHeight,
      src: art.getAttribute('src')
    };
  })()
}));
log('card:', card);
await page.screenshot({ path: OUT + '/shots/critter-card.png' });

await page.evaluate(() => {
  const row = [...document.querySelectorAll('#song-list .song-row')].find(r => r.textContent.includes('Fearful'));
  row.click();
});
await page.waitForFunction(() => document.getElementById('game').className.includes('on'), null, { timeout: 20000 });
await page.waitForTimeout(6000);
const run = await page.evaluate(() => {
  const a = document.getElementById('chart-audio');
  const stage = document.querySelector('.game-stage');
  return {
    time: Math.round(a.currentTime * 100) / 100,
    playing: !a.paused,
    src: a.currentSrc.split('/').pop(),
    notes: stage ? stage.querySelectorAll('.note').length : -1,
    score: document.getElementById('game-score').textContent,
    miss: document.getElementById('j-miss').textContent
  };
});
log('run:', run);
await page.screenshot({ path: OUT + '/shots/critter-play.png' });

log('errors:', errs.slice(0, 6));
await browser.close();
