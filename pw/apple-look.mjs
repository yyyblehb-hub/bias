// Look at the apple artwork on the live page, without playing.
import { chromium } from 'playwright';

const OUT = '/workspace/chats/b51f4a6d2a22599899f88802';
const browser = await chromium.launch({
  args: ['--no-sandbox', '--use-gl=swiftshader', '--mute-audio']
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.addInitScript(() => {
  try { localStorage.setItem('bias.user', JSON.stringify('tester')); } catch (e) {}
});
await page.goto('https://bias-rhythm-game.onrender.com/', { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(1200);
await page.click('#gate').catch(() => {});
await page.waitForTimeout(900);

const info = await page.evaluate(() => {
  const game = document.getElementById('game');
  game.classList.add('on');
  game.setAttribute('aria-hidden', 'false');
  const layer = document.getElementById('apple-layer');
  const el = document.getElementById('apple');
  layer.classList.add('on');
  el.style.transform = 'translate3d(430px, 300px, 0)';
  const svg = el.querySelector('svg');
  return {
    bodyFill: svg.children[0].getAttribute('fill'),
    bodyStroke: svg.children[0].getAttribute('stroke'),
    leafFill: svg.children[2].getAttribute('fill'),
    box: el.getBoundingClientRect().toJSON()
  };
});
console.log('svg:', JSON.stringify({ bodyFill: info.bodyFill, bodyStroke: info.bodyStroke, leafFill: info.leafFill }));
console.log('box:', JSON.stringify(info.box));

await page.screenshot({ path: OUT + '/pw-apple-look.png', clip: { x: 380, y: 250, width: 300, height: 300 } });
await page.screenshot({ path: OUT + '/pw-apple-screen.png' });
await browser.close();
console.log('done');
