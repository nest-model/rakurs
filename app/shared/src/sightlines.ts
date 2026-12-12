import {
  DEFAULT_HEIGHT_CM,
  HallGeometry,
  Primitive,
  Seat,
  eyePosition,
  personPrimitives,
  personVariant,
  seatBackPrimitive,
  seatMetrics,
} from './geometry';

type V3 = [number, number, number];

export type ViewerMode = 'sold' | 'full' | 'empty';

export interface OccupancyInput {
  sessionId: string;
  /** Места, на которых сидят зрители (проданные или все при симуляции). */
  occupied: Set<string>;
  /** Рост условного зрителя на месте (по умолчанию 175). */
  heights?: Map<string, number>;
}

/** Набор людей для режима зрителей. Никогда не меняет статусы бронирования. */
export function occupantsForMode(
  hall: HallGeometry,
  mode: ViewerMode,
  soldSeatIds: Iterable<string>,
  ownSeatIds: Iterable<string>,
  opts: { tallFront?: boolean; activeSeatId?: string; companions?: Iterable<string> } = {},
) {
  const own = new Set(ownSeatIds);
  const occupied = new Set<string>();
  if (mode === 'sold') for (const s of soldSeatIds) if (!own.has(s)) occupied.add(s);
  if (mode === 'full') for (const s of hall.seats) if (!s.disabled && !own.has(s.id)) occupied.add(s.id);
  if (opts.companions) for (const s of opts.companions) if (s !== opts.activeSeatId) occupied.add(s);
  if (opts.activeSeatId) occupied.delete(opts.activeSeatId);
  const heights = new Map<string, number>();
  if (opts.tallFront && opts.activeSeatId) {
    const front = nearestFrontNeighbour(hall, opts.activeSeatId, occupied, mode !== 'empty');
    if (front) {
      occupied.add(front);
      heights.set(front, 195);
    }
  }
  return { occupied, heights };
}

/** Ближайший подходящий сосед перед пользователем (тот же ряд впереди, минимальный |dx|). */
export function nearestFrontNeighbour(hall: HallGeometry, seatIdStr: string, occupied: Set<string>, preferOccupied = true) {
  const seat = hall.seats.find((s) => s.id === seatIdStr);
  if (!seat) return null;
  const ri = hall.rows.indexOf(seat.row);
  if (ri <= 0) return null;
  const frontRow = hall.rows[ri - 1];
  const candidates = hall.seats
    .filter((s) => s.row === frontRow && !s.disabled)
    .sort((a, b) => Math.abs(a.x - seat.x) - Math.abs(b.x - seat.x));
  if (preferOccupied) {
    const occ = candidates.find((s) => occupied.has(s.id) && Math.abs(s.x - seat.x) < 0.7);
    if (occ) return occ.id;
  }
  return candidates[0]?.id ?? null;
}

function rayBox(o: V3, d: V3, min: V3, max: V3, tMax: number) {
  let t0 = 0;
  let t1 = tMax;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < min[i] || o[i] > max[i]) return false;
    } else {
      let a = (min[i] - o[i]) / d[i];
      let b = (max[i] - o[i]) / d[i];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
      if (t0 > t1) return false;
    }
  }
  return t1 > 1e-4;
}

function rayEllipsoid(o: V3, d: V3, c: V3, r: V3, tMax: number) {
  const ox = (o[0] - c[0]) / r[0];
  const oy = (o[1] - c[1]) / r[1];
  const oz = (o[2] - c[2]) / r[2];
  const dx = d[0] / r[0];
  const dy = d[1] / r[1];
  const dz = d[2] / r[2];
  const A = dx * dx + dy * dy + dz * dz;
  const B = 2 * (ox * dx + oy * dy + oz * dz);
  const C = ox * ox + oy * oy + oz * oz - 1;
  const disc = B * B - 4 * A * C;
  if (disc < 0) return false;
  const s = Math.sqrt(disc);
  const t0 = (-B - s) / (2 * A);
  const t1 = (-B + s) / (2 * A);
  return (t0 > 1e-4 && t0 < tMax) || (t1 > 1e-4 && t1 < tMax && t0 < 0);
}

export interface VisibilityResult {
  screenVisible: number; // 0..1 доля видимых точек экрана
  bottomVisible: number; // нижняя полоса 15% высоты
  subtitleVisible: number; // область тестовых субтитров
  blockers: string[]; // теги объектов, закрывающих субтитры
  subtitlesOk: boolean;
}

/** Область субтитров в долях от низа экрана (совпадает с текстурой экрана). */
export const SUBTITLE_BAND = { from: 0.06, to: 0.2, widthFrac: 0.56 };

export function collectPrimitives(hall: HallGeometry, viewer: Seat, occ: OccupancyInput): Primitive[] {
  const prims: Primitive[] = [];
  for (const s of hall.seats) {
    if (s.z >= viewer.z - 0.05) continue; // учитываем только объекты между глазом и экраном
    prims.push(seatBackPrimitive(s));
    if (occ.occupied.has(s.id)) {
      const v = personVariant(occ.sessionId, s.id, occ.heights?.get(s.id) ?? DEFAULT_HEIGHT_CM);
      prims.push(...personPrimitives(s, v));
    }
  }
  for (const ob of hall.obstacles) prims.push({ kind: 'box', min: ob.min, max: ob.max, tag: `obstacle:${ob.id}` });
  return prims;
}

function blockedBy(o: V3, target: V3, prims: Primitive[]): string | null {
  const d: V3 = [target[0] - o[0], target[1] - o[1], target[2] - o[2]];
  for (const p of prims) {
    const hit = p.kind === 'box' ? rayBox(o, d, p.min, p.max, 1) : rayEllipsoid(o, d, p.c, p.r, 1);
    if (hit) return p.tag;
  }
  return null;
}

/** Лучи от глаз к сетке точек экрана. Вызывается по изменению позы/места/рассадки, не каждый кадр. */
export function computeVisibility(
  hall: HallGeometry,
  viewer: Seat,
  heightCm: number,
  occ: OccupancyInput,
  trimCm = 0,
  grid = { nx: 28, ny: 12 },
): VisibilityResult {
  const eye = eyePosition(viewer, heightCm, trimCm);
  const prims = collectPrimitives(hall, viewer, occ);
  const { width: W, height: H, bottomY, z } = hall.screen;
  let vis = 0;
  let total = 0;
  let bVis = 0;
  let bTot = 0;
  for (let j = 0; j < grid.ny; j++) {
    const fy = (j + 0.5) / grid.ny;
    for (let i = 0; i < grid.nx; i++) {
      const fx = (i + 0.5) / grid.nx;
      const p: V3 = [-W / 2 + fx * W, bottomY + fy * H, z];
      const ok = !blockedBy(eye, p, prims);
      total++;
      if (ok) vis++;
      if (fy < 0.15) {
        bTot++;
        if (ok) bVis++;
      }
    }
  }
  let sVis = 0;
  let sTot = 0;
  const blockers = new Set<string>();
  const sx = 24;
  const sy = 6;
  for (let j = 0; j < sy; j++) {
    const fy = SUBTITLE_BAND.from + ((j + 0.5) / sy) * (SUBTITLE_BAND.to - SUBTITLE_BAND.from);
    for (let i = 0; i < sx; i++) {
      const fx = 0.5 - SUBTITLE_BAND.widthFrac / 2 + ((i + 0.5) / sx) * SUBTITLE_BAND.widthFrac;
      const p: V3 = [-W / 2 + fx * W, bottomY + fy * H, z];
      const b = blockedBy(eye, p, prims);
      sTot++;
      if (!b) sVis++;
      else blockers.add(b);
    }
  }
  const subtitleVisible = sVis / sTot;
  return {
    screenVisible: vis / total,
    bottomVisible: bTot ? bVis / bTot : 1,
    subtitleVisible,
    blockers: [...blockers],
    subtitlesOk: subtitleVisible >= 0.97,
  };
}

export interface SeatScore {
  seatId: string;
  score: number;
  visibility: VisibilityResult;
}

/** Оценка места для подбора: видимость (особенно субтитров), угол около 50–65°, близость к центру. */
export function scoreSeat(hall: HallGeometry, seat: Seat, heightCm: number, occ: OccupancyInput, prefs: { subtitles?: boolean; center?: boolean; aisle?: boolean } = {}) {
  const vis = computeVisibility(hall, seat, heightCm, occ, 0, { nx: 14, ny: 6 });
  const m = seatMetrics(seat, hall.screen);
  const anglePenalty = Math.abs(m.angleDeg - 58) / 40;
  const centerPenalty = Math.abs(m.offset) / 5;
  let score = vis.screenVisible * 2 + vis.subtitleVisible * (prefs.subtitles ? 3 : 1.5) - anglePenalty - centerPenalty * (prefs.center ? 1.6 : 0.8);
  if (prefs.aisle && [3, 4, 11, 12].includes(seat.number)) score += 0.4;
  return { seatId: seat.id, score, visibility: vis } satisfies SeatScore;
}

export function findBestSeats(
  hall: HallGeometry,
  available: Set<string>,
  heightCm: number,
  occ: OccupancyInput,
  limit = 3,
  prefs: { subtitles?: boolean; center?: boolean } = { subtitles: true },
) {
  const scored: SeatScore[] = [];
  for (const s of hall.seats) {
    if (!available.has(s.id)) continue;
    scored.push(scoreSeat(hall, s, heightCm, occ, prefs));
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}
