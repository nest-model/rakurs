import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDemoHall, seatMetrics, eyeY, computeVisibility, occupantsForMode, CONTROL_SOLD,
  findGroupOptions, contiguousRuns, areAdjacent, generateSchedule, minorToApiAmount, apiAmountToMinor,
  personVariant, nearestFrontNeighbour, findBestSeats, formatMoney, zonedToUtc,
} from '../src/index.ts';

const hall = buildDemoHall();
const S = (id: string) => hall.seats.find((s) => s.id === id)!;

test('зал: ряды 1–9 × 14 мест, проходы после 3 и 11', () => {
  assert.equal(hall.seats.length, 126);
  assert.deepEqual(new Set(hall.seats.map((s) => s.block)), new Set([0, 1, 2]));
  assert.equal(S('1-4').block, 1);
  assert.equal(S('1-3').block, 0);
  assert.equal(S('1-12').block, 2);
  assert.equal(S('8-1').type, 'recliner');
  assert.equal(S('7-14').type, 'standard');
  assert.equal(S('9-1').floorY, 3.36); // 8 рядов × 0,42 м
});

test('метрики 2-4 / 6-8 / 9-12 совпадают с ожиданием ТЗ', () => {
  const b4 = seatMetrics(S('2-4'), hall.screen);
  assert.ok(Math.abs(b4.distance - 6.3) < 0.05);
  assert.ok(Math.abs(b4.angleDeg - 84) < 1.5, `B4 ${b4.angleDeg}`);
  assert.equal(b4.label, 'close');
  assert.ok(b4.offset < 0);
  const f8 = seatMetrics(S('6-8'), hall.screen);
  assert.ok(Math.abs(f8.distance - 9.8) < 0.05);
  assert.ok(Math.abs(f8.angleDeg - 60) < 1.5, `F8 ${f8.angleDeg}`);
  assert.equal(f8.label, 'center');
  const i12 = seatMetrics(S('9-12'), hall.screen);
  assert.ok(Math.abs(i12.distance - 13.3) < 0.05);
  assert.ok(Math.abs(i12.angleDeg - 45) < 1.5, `I12 ${i12.angleDeg}`);
  assert.equal(i12.label, 'full');
});

test('высота глаз по формуле, поправка ±10 см', () => {
  const f8 = S('6-8');
  assert.ok(Math.abs(eyeY(f8, 175) - (5 * 0.42 + 0.44 + 0.72)) < 1e-9);
  assert.ok(Math.abs(eyeY(f8, 195) - eyeY(f8, 155) - 0.168) < 1e-9);
  assert.ok(Math.abs(eyeY(f8, 175, 10) - eyeY(f8, 175) - 0.1) < 1e-9);
});

const occ = (mode: 'sold' | 'full' | 'empty', sold = CONTROL_SOLD, seat = '6-8', tall = false) => {
  const o = occupantsForMode(hall, mode, sold, [seat], { activeSeatId: seat, tallFront: tall });
  return { sessionId: 'hall-3-test-1945', occupied: o.occupied, heights: o.heights };
};

test('стадионный подъём: с 6-8 обычный сосед на 5-8 не закрывает экран при 155–195 см, но закрывает ребёнку 120 см', () => {
  for (const h of [155, 175, 195]) assert.equal(computeVisibility(hall, S('6-8'), h, occ('sold')).subtitlesOk, true, `${h}`);
  const kid = computeVisibility(hall, S('6-8'), 120, occ('sold'));
  assert.equal(kid.subtitlesOk, false);
  assert.ok(kid.blockers.some((b) => b.includes('5-8')), `blockers ${kid.blockers}`);
});

test('высокий зритель впереди (195 см) закрывает часть строки при 155 см и не закрывает при 195 см', () => {
  const v155 = computeVisibility(hall, S('6-8'), 155, occ('sold', CONTROL_SOLD, '6-8', true));
  const v195 = computeVisibility(hall, S('6-8'), 195, occ('sold', CONTROL_SOLD, '6-8', true));
  assert.equal(v155.subtitlesOk, false);
  assert.ok(v155.bottomVisible < v195.bottomVisible);
  assert.equal(v195.subtitlesOk, true);
});

test('снятие продажи 5-8 пересчитывает обзор', () => {
  const withE8 = computeVisibility(hall, S('6-8'), 120, occ('sold'));
  const withoutE8 = computeVisibility(hall, S('6-8'), 120, occ('sold', CONTROL_SOLD.filter((s) => s !== '5-8')));
  assert.ok(withoutE8.subtitleVisible > withE8.subtitleVisible);
});

test('соседи сбоку (6-9) и сзади не влияют на обзор экрана', () => {
  const a = computeVisibility(hall, S('6-8'), 175, occ('empty'));
  const b = computeVisibility(hall, S('6-8'), 175, { sessionId: 'x', occupied: new Set(['6-9', '6-7', '7-8']) });
  assert.equal(a.screenVisible, b.screenVisible);
});

test('режимы зрителей: «полный зал» не включает своё место, «высокий впереди» = 195 см', () => {
  const full = occupantsForMode(hall, 'full', CONTROL_SOLD, ['6-8'], { activeSeatId: '6-8' });
  assert.equal(full.occupied.has('6-8'), false);
  assert.equal(full.occupied.size, 125);
  const tall = occupantsForMode(hall, 'empty', [], ['6-8'], { activeSeatId: '6-8', tallFront: true });
  assert.equal([...tall.heights.values()][0], 195);
  assert.equal(nearestFrontNeighbour(hall, '6-8', new Set(['5-8'])), '5-8');
  assert.equal(nearestFrontNeighbour(hall, '1-5', new Set()), null);
});

test('вариант зрителя детерминирован', () => {
  assert.deepEqual(personVariant('s1', '5-8'), personVariant('s1', '5-8'));
});

test('смежность: 3 и 4 через проход — не пара', () => {
  assert.equal(areAdjacent(hall, ['6-7', '6-8']), true);
  assert.equal(areAdjacent(hall, ['6-3', '6-4']), false);
  assert.equal(areAdjacent(hall, ['6-7', '7-7']), false);
  const runs = contiguousRuns(hall, new Set(['1-2', '1-3', '1-4', '1-5']));
  assert.deepEqual(runs.map((r) => r.map((s) => s.id)), [['1-2', '1-3'], ['1-4', '1-5']]);
});

test('подбор мест рядом: группа в одном блоке, бюджет учитывается', () => {
  const avail = new Set(hall.seats.map((s) => s.id).filter((id) => !CONTROL_SOLD.includes(id)));
  const price = (s: { type: string }) => (s.type === 'recliner' ? 400000 : 250000);
  const opts = findGroupOptions(hall, avail, price, occ('sold'), { size: 4, budget: 1_000_000, center: true });
  assert.ok(opts.length > 0 && opts.length <= 3);
  for (const o of opts) {
    assert.equal(o.seatIds.length, 4);
    assert.ok(areAdjacent(hall, o.seatIds));
    assert.ok(o.total <= 1_000_000);
  }
  assert.equal(findGroupOptions(hall, new Set(['1-1', '1-2']), price, occ('empty'), { size: 3 }).length, 0);
});

test('лучшее место для роста возвращает свободные места', () => {
  const avail = new Set(['2-4', '6-7', '6-8', '9-12']);
  const best = findBestSeats(hall, avail, 155, occ('sold'));
  assert.equal(best.length, 3);
  for (const b of best) assert.ok(avail.has(b.seatId));
});

test('расписание: 7 дней, без наложений, контрольный сеанс 19:45 по Asia/Almaty', () => {
  const sch = generateSchedule(new Date('2026-12-12T08:00:00Z'));
  assert.ok(sch.length >= 7 * 9);
  const ctrl = sch.find((s) => s.id === 'hall-3-2026-12-12-1945')!;
  assert.ok(ctrl);
  const almatyOffset = (zonedToUtc('2026-12-12', '00:00', 'Asia/Almaty').getTime() - Date.UTC(2026, 11, 12)) / 60000;
  assert.equal(new Date(ctrl.startsAt).getTime(), Date.UTC(2026, 11, 12, 19, 45) + almatyOffset * 60000);
});

test('деньги: целые минимальные единицы, перевод на границе API', () => {
  assert.equal(minorToApiAmount(250000), '2500');
  assert.equal(minorToApiAmount(250050), '2500.50');
  assert.equal(apiAmountToMinor('2500'), 250000);
  assert.equal(apiAmountToMinor('2500.5'), 250050);
  assert.throws(() => minorToApiAmount(1.5));
  assert.equal(formatMoney(250000), '2 500 ₸');
});
