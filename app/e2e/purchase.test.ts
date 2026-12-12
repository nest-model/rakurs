// Браузерный путь: афиша-ссылка /demo/hall → 2 места рядом → оплата (демо) → 2 QR → вторая вкладка видит продажу → контролёр: 1 вход на билет.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch, BASE, collectErrors } from './browser.ts';

test('покупка двух мест, билеты и контроль входа', async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  const errors = collectErrors(p);
  await p.goto(BASE + '/demo/hall');
  await p.waitForSelector('[data-seat="6-8"]');
  // вторая вкладка того же браузера (общая демо-база)
  const p2 = await ctx.newPage();
  await p2.goto(p.url());
  await p2.waitForSelector('[data-seat="6-8"]');
  await p.click('[data-seat="6-7"]');
  await p.click('[data-seat="6-8"]');
  assert.match((await p.textContent('[data-testid="sel-label"]'))!, /6-7, 6-8/);
  await p.click('[data-testid="buy-btn"]');
  await p.waitForURL(/\/checkout\//);
  await p.waitForSelector('[data-testid="hold-timer"]');
  // во второй вкладке места стали недоступны (удержание), но зрителя ещё нет
  await p2.waitForFunction(() => document.querySelector('[data-seat="6-8"]')?.classList.contains('held'), null, { timeout: 5000 });
  await p.fill('#email', 'guest@example.com');
  await p.click('[data-testid="pay-btn"]');
  await p.waitForURL(/\/pay\/demo\//);
  await p.click('[data-testid="demo-success"]');
  await p.waitForURL(/\/order\//);
  await p.waitForSelector('[data-testid="ticket"]');
  const codes = await p.$$eval('[data-testid="ticket-code"]', (els) => els.map((e) => e.textContent!.trim()));
  assert.equal(codes.length, 2);
  assert.notEqual(codes[0], codes[1]);
  await p2.waitForFunction(() => document.querySelector('[data-seat="6-8"]')?.classList.contains('sold'), null, { timeout: 5000 });
  // контролёр
  const s = await ctx.newPage();
  await s.goto(BASE + '/staff/login');
  await s.fill('#lg', 'controller');
  await s.fill('#pw', 'demo-controller');
  await s.click('button.btn-primary');
  await s.waitForURL(/\/staff\/scan/);
  for (const c of codes) {
    await s.fill('[data-testid="scan-input"]', c);
    await s.click('[data-testid="scan-submit"]');
    await s.waitForSelector('[data-testid="scan-result"][data-code="admitted"]');
  }
  await s.fill('[data-testid="scan-input"]', codes[0]);
  await s.click('[data-testid="scan-submit"]');
  await s.waitForSelector('[data-testid="scan-result"][data-code="already_used"]');
  assert.deepEqual(errors, []);
  await b.close();
});

test('конфликт: две вкладки бронируют одно место — бронь получает только одна', async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const [a, c] = [await ctx.newPage(), await ctx.newPage()];
  await a.goto(BASE + '/demo/hall');
  await a.waitForSelector('[data-seat="2-4"]');
  await c.goto(a.url());
  await c.waitForSelector('[data-seat="2-4"]');
  // разные «покупатели» внутри браузера: вкладка c использует другой owner
  await c.evaluate(() => sessionStorage.setItem('rakurs.owner', 'other-tab-owner'));
  await a.click('[data-seat="2-4"]');
  await c.click('[data-seat="2-4"]');
  // вторая вкладка может узнать о брони по живому обновлению раньше клика — тогда кнопка уже выключена
  await Promise.all([a, c].map((pg) => pg.click('[data-testid="buy-btn"]', { timeout: 3000 }).catch(() => undefined)));
  await a.waitForTimeout(1500);
  const urls = [a.url(), c.url()].filter((u) => u.includes('/checkout/'));
  await b.close();
  assert.equal(urls.length, 1, 'ровно одна бронь');
});
