// Скриншоты приёмочного сценария: схема, перелёт, B4/F8/I12, рост 155/195, субтитры, компьютер.
import { launch, BASE, collectErrors } from '../browser.ts';
const OUT = process.env.OUT ?? 'docs/screens';
const b = await launch();
async function phone(w = 390, h = 844) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { (window as any).__RAKURS_DEBUG = true; localStorage.removeItem('rakurs.heightCm'); });
  return ctx.newPage();
}
const p = await phone();
const errs = collectErrors(p);
await p.goto(BASE + '/demo/hall');
await p.waitForSelector('[data-seat="6-8"]');
await p.waitForTimeout(1200);
await p.screenshot({ path: `${OUT}/01-map.png` });
await p.click('[data-seat="2-4"]');
await p.screenshot({ path: `${OUT}/02-map-2-4.png` });
await p.click('[data-testid="view-btn"]');
for (const [i, fr] of [[0, 0.12], [1, 0.32], [2, 0.6]] as const) {
  await p.waitForFunction(() => (window as any).__rig?.state === 'in', null, { timeout: 5000 }).catch(() => {});
  await p.evaluate((f) => (window as any).__rig.freezeAt(f, performance.now()), fr);
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/03-flight-${i}.png` });
}
await p.evaluate(() => (window as any).__rig.skip(performance.now()));
await p.waitForSelector('[data-testid="seat-sheet"].open');
await p.waitForTimeout(600);
await p.screenshot({ path: `${OUT}/04-view-2-4.png` });
await p.click('[data-testid="scene-back"]');
await p.waitForFunction(() => (window as any).__rig?.state === 'map', null, { timeout: 6000 });
await p.waitForTimeout(400);
await p.screenshot({ path: `${OUT}/05-back-map.png` });
// F8
await p.click('[data-seat="2-4"]'); // снять выбор B4
await p.click('[data-seat="6-8"]');
await p.click('[data-testid="view-btn"]');
await p.waitForSelector('[data-testid="seat-sheet"].open', { timeout: 8000 });
await p.waitForTimeout(700);
await p.screenshot({ path: `${OUT}/06-view-6-8-175.png` });
await p.click('[data-testid="subs-btn"]');
for (const target of [155, 195]) {
  for (let i = 0; i < 20; i++) {
    const v = Number((await p.textContent('[data-testid="height-value"]'))!.replace(/\D/g, ''));
    if (v === target) break;
    await p.dispatchEvent(`[data-testid="height-${v > target ? 'minus' : 'plus'}"]`, 'pointerdown');
    await p.dispatchEvent(`[data-testid="height-${v > target ? 'minus' : 'plus'}"]`, 'pointerup');
  }
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${OUT}/07-view-6-8-${target}-subs.png` });
  console.log(target, await p.textContent('[data-testid="subs-verdict"]'));
}
// I12
await p.click('[data-testid="scene-back"]');
await p.waitForFunction(() => (window as any).__rig?.state === 'map');
await p.click('[data-seat="6-8"]');
await p.click('[data-seat="9-12"]');
await p.click('[data-testid="view-btn"]');
await p.waitForSelector('[data-testid="seat-sheet"].open', { timeout: 8000 });
await p.waitForTimeout(700);
await p.screenshot({ path: `${OUT}/08-view-9-12.png` });
console.log('metrics 9-12', await p.textContent('[data-testid="metrics"]'));
console.log('errors:', errs.join('\n') || 'none');
// компьютер 1440×900
const dctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
await dctx.addInitScript(() => { (window as any).__RAKURS_DEBUG = true; });
const d = await dctx.newPage();
await d.goto(BASE + '/demo/hall');
await d.waitForSelector('[data-seat="6-8"]');
await d.waitForTimeout(800);
await d.screenshot({ path: `${OUT}/09-desktop-map.png` });
await d.click('[data-seat="6-8"]');
await d.click('[data-testid="view-btn"]');
await d.waitForSelector('[data-testid="seat-sheet"].open', { timeout: 8000 });
await d.waitForTimeout(700);
await d.screenshot({ path: `${OUT}/10-desktop-6-8.png` });
// Зал 1 «Комфорт»
const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty' }).format(new Date(Date.now() + 86400e3));
const h1 = await phone();
await h1.goto(`${BASE}/session/hall-1-${key}-1920`);
await h1.waitForSelector('[data-seat="5-1"]');
await h1.waitForTimeout(600);
await h1.screenshot({ path: `${OUT}/11-hall1-map.png` });
const free = await h1.evaluate(() => [...document.querySelectorAll('button.seat:not(:disabled)')].map((e) => (e as HTMLElement).dataset.seat!).filter((id) => /^[45]-/.test(id)).sort((a, b) => Math.abs(+a.split('-')[1] - 7.5) - Math.abs(+b.split('-')[1] - 7.5))[0]);
await h1.click(`[data-seat="${free}"]`);
await h1.click('[data-testid="view-btn"]');
await h1.waitForSelector('[data-testid="seat-sheet"].open', { timeout: 8000 });
await h1.waitForTimeout(700);
await h1.screenshot({ path: `${OUT}/12-hall1-view.png` });
await h1.evaluate(() => (window as any).__rig.look(-260, 60));
await h1.waitForTimeout(400);
await h1.screenshot({ path: `${OUT}/13-hall1-look-left.png` });
await b.close();
