import { buildDemoHall, computeVisibility, occupantsForMode, CONTROL_SOLD } from '../../shared/src/index.ts';
const hall = buildDemoHall();
const S = (id: string) => hall.seats.find((s) => s.id === id)!;
for (const tall of [false, true]) for (const h of [120, 155, 175, 195]) {
  const o = occupantsForMode(hall, 'sold', CONTROL_SOLD, ['6-8'], { activeSeatId: '6-8', tallFront: tall });
  const v = computeVisibility(hall, S('6-8'), h, { sessionId: 'x', ...o });
  console.log(tall ? 'tall' : 'norm', h, v.screenVisible.toFixed(3), v.bottomVisible.toFixed(3), v.subtitleVisible.toFixed(3), v.subtitlesOk);
}
