import { chromium } from 'playwright';

const browser = await chromium.launch({
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-gl=swiftshader']
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errs = [];
page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', e => errs.push('pageerror: ' + e.message));

await page.goto('https://bias-rhythm-game.onrender.com/', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(2500);
console.log('title:', await page.title());
console.log('errors:', errs.length ? errs.slice(0, 6) : 'none');
await page.screenshot({ path: '/workspace/chats/b51f4a6d2a22599899f88802/pw-home.png' });
await browser.close();
console.log('done');
