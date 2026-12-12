import { HallGeometry, Seat, seatMetrics } from './geometry';
import { OccupancyInput, computeVisibility } from './sightlines';

export interface GroupPrefs {
  size: number; // 1..6
  budget?: number; // минимальные единицы
  center?: boolean;
  aisle?: boolean;
  subtitles?: boolean;
  /** рост самого низкого зрителя группы */
  minHeightCm?: number;
}

export interface GroupOption {
  seatIds: string[];
  total: number;
  reason: string[]; // ключи причин для i18n
  score: number;
}

/** Смежность только внутри одного непрерывного блока ряда: места 3 и 4 через проход — не пара. */
export function contiguousRuns(hall: HallGeometry, available: Set<string>) {
  const runs: Seat[][] = [];
  for (const row of hall.rows) {
    const seats = hall.seats.filter((s) => s.row === row).sort((a, b) => a.number - b.number);
    let cur: Seat[] = [];
    let prev: Seat | null = null;
    for (const s of seats) {
      const ok = available.has(s.id) && !s.disabled;
      const sameBlock = prev && prev.block === s.block && s.number === prev.number + 1;
      if (ok && (cur.length === 0 || sameBlock)) cur.push(s);
      else {
        if (cur.length) runs.push(cur);
        cur = ok ? [s] : [];
      }
      prev = s;
    }
    if (cur.length) runs.push(cur);
  }
  return runs;
}

export function findGroupOptions(
  hall: HallGeometry,
  available: Set<string>,
  priceOf: (s: Seat) => number,
  occ: OccupancyInput,
  prefs: GroupPrefs,
  limit = 3,
): GroupOption[] {
  const opts: GroupOption[] = [];
  const h = prefs.minHeightCm ?? 175;
  const visCache = new Map<string, number>();
  const vis = (s: Seat) => {
    let v = visCache.get(s.id);
    if (v === undefined) {
      const r = computeVisibility(hall, s, h, occ, 0, { nx: 10, ny: 5 });
      v = prefs.subtitles ? r.subtitleVisible * 0.7 + r.screenVisible * 0.3 : r.screenVisible;
      visCache.set(s.id, v);
    }
    return v;
  };
  for (const run of contiguousRuns(hall, available)) {
    for (let i = 0; i + prefs.size <= run.length; i++) {
      const g = run.slice(i, i + prefs.size);
      const total = g.reduce((a, s) => a + priceOf(s), 0);
      if (prefs.budget && total > prefs.budget) continue;
      const cx = g.reduce((a, s) => a + s.x, 0) / g.length;
      const m = seatMetrics({ x: cx, z: g[0].z }, hall.screen);
      const worstVis = Math.min(...g.map(vis)); // обзор самого низкого/хуже всех сидящего
      let score = worstVis * 3 - Math.abs(m.angleDeg - 58) / 30 - Math.abs(cx) / (prefs.center ? 2 : 5);
      const reason: string[] = [];
      const onAisle = g.some((s) => [3, 4, 11, 12].includes(s.number));
      if (prefs.aisle && onAisle) {
        score += 0.6;
        reason.push('aisle');
      }
      if (Math.abs(cx) < 1) reason.push('center');
      if (worstVis > 0.97) reason.push(prefs.subtitles ? 'subtitles' : 'clear');
      if (m.angleDeg >= 72) reason.push('close');
      opts.push({ seatIds: g.map((s) => s.id), total, reason, score });
    }
  }
  opts.sort((a, b) => b.score - a.score);
  // не возвращаем пересекающиеся варианты
  const picked: GroupOption[] = [];
  for (const o of opts) {
    if (picked.some((p) => p.seatIds.some((id) => o.seatIds.includes(id)))) continue;
    picked.push(o);
    if (picked.length >= limit) break;
  }
  return picked;
}

export function areAdjacent(hall: HallGeometry, ids: string[]) {
  if (ids.length < 2) return true;
  const seats = ids.map((id) => hall.seats.find((s) => s.id === id)!).sort((a, b) => a.number - b.number);
  return seats.every((s, i) => i === 0 || (s.row === seats[0].row && s.block === seats[i - 1].block && s.number === seats[i - 1].number + 1));
}
