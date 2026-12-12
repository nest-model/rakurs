// Единый источник геометрии зала: 2D-схема, 3D-сцена, мини-карта, расчёты и бронирование.
// Оси: X вправо при взгляде на экран, Y вверх, Z от экрана в зал. Метры.

export type SeatType = 'standard' | 'recliner';

export interface Seat {
  /** Стабильный ID: не зависит от версии зала, привязан к физическому креслу. */
  id: string;
  row: string;
  number: number;
  block: number; // 0 — левый, 1 — центр, 2 — правый
  type: SeatType;
  x: number;
  z: number;
  floorY: number;
  cushionY: number; // высота подушки от пола ряда
  yaw: number; // поворот кресла, рад (0 — смотрит на экран)
  /** Технически недоступно (колонна, сломано) — независимо от продаж. */
  disabled?: boolean;
}

export interface ScreenGeom {
  width: number;
  height: number;
  bottomY: number;
  z: number;
}

export interface Obstacle {
  id: string;
  label: string;
  min: [number, number, number];
  max: [number, number, number];
}

export interface HallGeometry {
  hallId: string;
  name: string;
  version: number;
  screen: ScreenGeom;
  rows: string[];
  seats: Seat[];
  aisleAfter: number[];
  obstacles: Obstacle[];
  /** Оформление зала для 3D-сцены. */
  decor?: 'lounge' | 'comfort';
  /** X-координаты проходов со ступенями (если не вычисляются из aisleAfter). */
  aisleX?: number[];
  /** true — размеры проверены обмером; false — примерная демонстрационная модель. */
  calibrated: boolean;
  basePrices: Record<SeatType, number>; // в минимальных единицах валюты (тиын)
}

export const DEMO_SEAT_X = [-4.55, -3.93, -3.31, -2.17, -1.55, -0.93, -0.31, 0.31, 0.93, 1.55, 2.17, 3.31, 3.93, 4.55];
export const DEMO_ROW_Z = [4.94, 5.91, 6.88, 7.85, 8.82, 9.8, 10.78, 11.83, 12.88];
/** Ряды нумеруются цифрами: 1 — ближе всего к экрану. Места 1–14 слева направо при взгляде на экран. */
export const DEMO_ROWS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
/**
 * Подъём ряда (стадионный зал). В исходных данных ТЗ было 0,15 м — так выглядит почти плоский зал.
 * На фото референсных залов по 2–3 ступени на ряд, т.е. ≈0,38–0,42 м. Для реального зала — из обмера.
 */
export const ROW_RISE = 0.42;
export const ROW_RISE_COMFORT = 0.38;

export function seatId(row: string, n: number) {
  return `${row}-${n}`;
}

export function buildDemoHall(): HallGeometry {
  const seats: Seat[] = [];
  DEMO_ROWS.forEach((row, ri) => {
    const recliner = row === '8' || row === '9'; // ряды 8–9 — реклайнеры
    DEMO_SEAT_X.forEach((x, i) => {
      const n = i + 1;
      seats.push({
        id: seatId(row, n),
        row,
        number: n,
        block: n <= 3 ? 0 : n <= 11 ? 1 : 2,
        type: recliner ? 'recliner' : 'standard',
        x,
        z: DEMO_ROW_Z[ri],
        floorY: +(ri * ROW_RISE).toFixed(3),
        cushionY: recliner ? 0.42 : 0.44,
        yaw: 0,
      });
    });
  });
  return {
    hallId: 'hall-3',
    name: 'Зал 3',
    version: 1,
    screen: { width: 11.4, height: 4.8, bottomY: 1.25, z: 0 },
    rows: DEMO_ROWS,
    seats,
    aisleAfter: [3, 11],
    obstacles: [],
    decor: 'lounge',
    calibrated: false,
    basePrices: { standard: 250000, recliner: 400000 },
  };
}

/** Зал 1 «Комфорт»: ряды 1–7, один блок из 14 кресел, проход со ступенями у левой стены. */
export function buildSmallHall(): HallGeometry {
  const h = buildDemoHall();
  const rows = DEMO_ROWS.slice(0, 7);
  const seats: Seat[] = [];
  rows.forEach((row, ri) => {
    for (let i = 0; i < 14; i++) {
      seats.push({
        id: seatId(row, i + 1),
        row,
        number: i + 1,
        block: 0,
        type: 'standard',
        x: +(-3.6 + i * 0.6).toFixed(2),
        z: DEMO_ROW_Z[ri],
        floorY: +(ri * ROW_RISE_COMFORT).toFixed(3),
        cushionY: 0.44,
        yaw: 0,
      });
    }
  });
  return {
    ...h,
    hallId: 'hall-1',
    name: 'Зал 1',
    rows,
    seats,
    aisleAfter: [],
    aisleX: [-4.55],
    decor: 'comfort',
    basePrices: { standard: 200000, recliner: 350000 },
  };
}

export const DEMO_HALLS = () => [buildDemoHall(), buildSmallHall()];

export function seatMap(hall: HallGeometry) {
  const m = new Map<string, Seat>();
  for (const s of hall.seats) m.set(s.id, s);
  return m;
}

export interface SeatMetrics {
  distance: number; // до центра экрана по горизонтали, м
  angleDeg: number; // горизонтальный угол, который занимает полотно
  offset: number; // смещение от центра, + справа
  label: 'close' | 'center' | 'full' | 'balanced' | 'side';
}

/** Расчёт по формулам ТЗ. Ничего не хранится готовыми числами. */
export function seatMetrics(seat: Pick<Seat, 'x' | 'z'>, screen: ScreenGeom): SeatMetrics {
  const X = seat.x;
  const Z = seat.z - screen.z;
  const W = screen.width;
  const distance = Math.hypot(X, Z);
  const angle = Math.atan2(W / 2 - X, Z) - Math.atan2(-W / 2 - X, Z);
  const angleDeg = (angle * 180) / Math.PI;
  let label: SeatMetrics['label'];
  if (angleDeg >= 72) label = 'close';
  else if (angleDeg < 50) label = 'full';
  else if (Math.abs(X) <= 0.8) label = 'center';
  else if (Math.abs(X) >= 3) label = 'side';
  else label = 'balanced';
  return { distance, angleDeg, offset: X, label };
}

// ---------- Высота глаз и модель сидящего человека ----------

export const DEFAULT_HEIGHT_CM = 175;
export const MIN_HEIGHT_CM = 110;
export const MAX_HEIGHT_CM = 210;

/** Настраиваемое приближение из ТЗ. Рост стоя сам по себе не задаёт точную высоту глаз сидя. */
export function eyeY(seat: Pick<Seat, 'floorY' | 'cushionY'>, heightCm: number, trimCm = 0) {
  return seat.floorY + seat.cushionY + 0.72 + (0.42 * (heightCm - 175)) / 100 + trimCm / 100;
}

/** Точка глаз: немного впереди центра подушки. */
export const EYE_FORWARD = -0.1; // по Z (к экрану)
export function eyePosition(seat: Seat, heightCm: number, trimCm = 0): [number, number, number] {
  return [seat.x, eyeY(seat, heightCm, trimCm), seat.z + EYE_FORWARD];
}

/** Габариты кресла — одинаковы для рендера и для расчёта перекрытий. */
export function seatDims(type: SeatType) {
  return type === 'recliner'
    ? { width: 0.56, backHeight: 1.0, backThickness: 0.2, backZ: 0.3, cushionDepth: 0.56, armHeight: 0.62 }
    : { width: 0.52, backHeight: 0.98, backThickness: 0.12, backZ: 0.28, cushionDepth: 0.46, armHeight: 0.62 };
}

export type HairStyle = 'short' | 'bun' | 'long' | 'cap' | 'curly';

export interface PersonVariant {
  heightCm: number;
  shoulder: number; // полуширина плеч
  headScale: number;
  hair: HairStyle;
  hairColor: number;
  clothColor: number;
  skinColor: number;
  lean: number; // небольшой наклон по X
  hood: boolean; // капюшон толстовки на спине
  pose: 'armrests' | 'lap'; // руки на подлокотниках или одна рука на коленях
  sleeve: number; // цвет второго слоя одежды
}

function hash32(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function seededRandom(seed: string) {
  let s = hash32(seed) || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const HAIR: HairStyle[] = ['short', 'bun', 'long', 'cap', 'curly'];
const HAIR_COLORS = [0x1b1512, 0x2a1d16, 0x3b2a1f, 0x0f0f10, 0x4a3628, 0x2b2724];
const CLOTH = [0x24262b, 0x2f3136, 0x3a2f2a, 0x1f2a33, 0x34302b, 0x2a2a2e, 0x3b3f45, 0x40342e];
const SKIN = [0xc79a7c, 0xb58467, 0x9c6d52, 0xd6ae90, 0x8a5c44];

/** Детерминированный вариант: не меняется при перерисовке. Габариты вариаций попадают в расчёт. */
export function personVariant(sessionId: string, seatIdStr: string, heightCm = DEFAULT_HEIGHT_CM): PersonVariant {
  const r = seededRandom(`${sessionId}:${seatIdStr}`);
  return {
    heightCm,
    shoulder: 0.19 + r() * 0.03,
    headScale: 0.96 + r() * 0.08,
    hair: HAIR[Math.floor(r() * HAIR.length)],
    hairColor: HAIR_COLORS[Math.floor(r() * HAIR_COLORS.length)],
    clothColor: CLOTH[Math.floor(r() * CLOTH.length)],
    skinColor: SKIN[Math.floor(r() * SKIN.length)],
    lean: (r() - 0.5) * 0.04,
    hood: r() < 0.3,
    pose: r() < 0.35 ? 'lap' : 'armrests',
    sleeve: CLOTH[Math.floor(r() * CLOTH.length)],
  };
}

export type Primitive =
  | { kind: 'ellipsoid'; c: [number, number, number]; r: [number, number, number]; tag: string }
  | { kind: 'box'; min: [number, number, number]; max: [number, number, number]; tag: string };

/** Позы и размеры частей тела сидящего зрителя (мировые координаты). Используется и 3D, и расчётом перекрытий. */
export function personLayout(seat: Seat, v: PersonVariant) {
  type V = [number, number, number];
  const ey = eyeY(seat, v.heightCm);
  const hs = v.headScale;
  const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const headC: V = [seat.x + v.lean, ey + 0.03, seat.z + 0.02];
  const headR: V = [0.08 * hs, 0.11 * hs, 0.098 * hs];
  const hairExtra = v.hair === 'curly' ? 0.03 : v.hair === 'bun' ? 0.012 : v.hair === 'cap' ? 0.016 : 0.01;
  const hairR: V = [headR[0] + hairExtra, headR[1] + hairExtra * 0.9, headR[2] + hairExtra];
  const hairC: V = [headC[0], headC[1] + 0.014, headC[2] + 0.01];
  const shoulderY = ey - 0.19;
  const shoulderZ = seat.z + 0.1;
  const torsoTop = shoulderY + 0.03;
  const torsoBottom = seat.floorY + seat.cushionY + 0.05;
  const arm = seatDims(seat.type).armHeight;
  const arms = [-1, 1].map((sd) => {
    const onLap = v.pose === 'lap' && sd === 1;
    const from: V = [seat.x + sd * (v.shoulder + 0.01), shoulderY - 0.02, shoulderZ];
    const elbow: V = onLap ? [seat.x + sd * (v.shoulder + 0.02), seat.floorY + arm + 0.04, seat.z + 0.0] : [seat.x + sd * (v.shoulder + 0.05), seat.floorY + arm + 0.06, seat.z + 0.02];
    const hand: V = onLap ? [seat.x + sd * 0.07, seat.floorY + seat.cushionY + 0.16, seat.z - 0.2] : [seat.x + sd * (v.shoulder + 0.04), seat.floorY + arm + 0.05, seat.z - 0.24];
    return { from, elbow, hand };
  });
  return {
    eye: ey,
    head: { c: headC, r: headR },
    hair: { c: hairC, r: hairR },
    ears: [-1, 1].map((sd) => ({ c: add(headC, [sd * headR[0] * 0.96, -0.012, 0.006]), r: [0.016, 0.03, 0.022] as V })),
    nose: { c: add(headC, [0, -0.02, -headR[2] * 0.97]), r: [0.014, 0.02, 0.018] as V },
    longHair: v.hair === 'long' ? { c: add(headC, [0, -0.1, 0.06]), r: [0.082, 0.13, 0.04] as V } : null,
    bun: v.hair === 'bun' ? { c: add(headC, [0, 0.055, 0.095]), r: [0.045, 0.042, 0.045] as V } : null,
    visor: v.hair === 'cap' ? { c: add(headC, [0, 0.06, -0.125]), size: [0.16, 0.014, 0.08] as V } : null,
    hood: v.hood && v.hair !== 'long' ? { c: [seat.x + v.lean * 0.5, ey - 0.13, headC[2] + 0.12] as V, r: [0.13, 0.075, 0.06] as V } : null,
    neck: { c: [headC[0], ey - 0.12, headC[2] + 0.04] as V, r: 0.05, h: 0.1 },
    shoulders: { c: [seat.x + v.lean * 0.5, shoulderY, shoulderZ] as V, halfW: v.shoulder, r: 0.065 },
    torso: {
      min: [seat.x - v.shoulder + 0.04, torsoBottom, shoulderZ - 0.1] as V,
      max: [seat.x + v.shoulder - 0.04, torsoTop, shoulderZ + 0.12] as V,
    },
    arms,
  };
}

export function personPrimitives(seat: Seat, v: PersonVariant): Primitive[] {
  const L = personLayout(seat, v);
  const sh = L.shoulders;
  const out: Primitive[] = [
    { kind: 'ellipsoid', c: L.hair.c, r: L.hair.r, tag: `head:${seat.id}` },
    { kind: 'ellipsoid', c: L.head.c, r: L.head.r, tag: `head:${seat.id}` },
    {
      kind: 'box',
      min: [sh.c[0] - sh.halfW - sh.r, sh.c[1] - sh.r, sh.c[2] - sh.r],
      max: [sh.c[0] + sh.halfW + sh.r, sh.c[1] + sh.r, sh.c[2] + sh.r],
      tag: `shoulders:${seat.id}`,
    },
    { kind: 'box', min: L.torso.min, max: L.torso.max, tag: `body:${seat.id}` },
  ];
  // вариации габаритов попадают в расчёт так же, как в рендер
  if (L.bun) out.push({ kind: 'ellipsoid', c: L.bun.c, r: L.bun.r, tag: `head:${seat.id}` });
  if (L.longHair) out.push({ kind: 'ellipsoid', c: L.longHair.c, r: L.longHair.r, tag: `head:${seat.id}` });
  if (L.hood) out.push({ kind: 'ellipsoid', c: L.hood.c, r: L.hood.r, tag: `body:${seat.id}` });
  if (L.visor)
    out.push({
      kind: 'box',
      min: [L.visor.c[0] - L.visor.size[0] / 2, L.visor.c[1] - L.visor.size[1] / 2, L.visor.c[2] - L.visor.size[2] / 2],
      max: [L.visor.c[0] + L.visor.size[0] / 2, L.visor.c[1] + L.visor.size[1] / 2, L.visor.c[2] + L.visor.size[2] / 2],
      tag: `head:${seat.id}`,
    });
  return out;
}

export function seatBackPrimitive(seat: Seat): Primitive {
  const d = seatDims(seat.type);
  return {
    kind: 'box',
    min: [seat.x - d.width / 2, seat.floorY + 0.4, seat.z + d.backZ - d.backThickness / 2],
    max: [seat.x + d.width / 2, seat.floorY + d.backHeight, seat.z + d.backZ + d.backThickness / 2],
    tag: `back:${seat.id}`,
  };
}
