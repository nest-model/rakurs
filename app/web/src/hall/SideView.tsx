import { DEFAULT_HEIGHT_CM, type HallGeometry, type Seat, eyePosition, personLayout, personVariant, seatDims } from '@shared';

/** Расчётный вид сбоку (резерв при отключённом WebGL): профиль рядов, голова впереди и линии взгляда. */
export function SideView({ hall, seat, heightCm, trimCm, occupied, heights, sessionId }: {
  hall: HallGeometry;
  seat: Seat;
  heightCm: number;
  trimCm: number;
  occupied: Set<string>;
  heights: Map<string, number>;
  sessionId: string;
}) {
  const zMax = Math.max(...hall.seats.map((s) => s.z)) + 1;
  const yMax = hall.screen.bottomY + hall.screen.height + 0.6;
  const W = 640;
  const H = Math.round((W * yMax) / zMax) + 20;
  const k = W / zMax;
  const X = (z: number) => z * k;
  const Y = (y: number) => H - 10 - y * k;
  const eye = eyePosition(seat, heightCm, trimCm);
  const column = hall.seats.filter((s) => Math.abs(s.x - seat.x) < 0.35 && s.z < seat.z);
  const sc = hall.screen;
  const subY = sc.bottomY + sc.height * 0.13;
  return (
    <svg className="side-view" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Расчётный вид сбоку">
      <rect x={X(0)} y={Y(sc.bottomY + sc.height)} width={4} height={sc.height * k} fill="#d9c4a8" />
      {hall.rows.map((r) => {
        const s = hall.seats.find((x) => x.row === r)!;
        return <rect key={r} x={X(s.z - 0.5)} y={Y(s.floorY)} width={0.97 * k} height={s.floorY * k + 10} fill="#1d1b1f" />;
      })}
      {column.map((s) => {
        const d = seatDims(s.type);
        const occ = occupied.has(s.id);
        const L = occ ? personLayout(s, personVariant(sessionId, s.id, heights.get(s.id) ?? DEFAULT_HEIGHT_CM)) : null;
        return (
          <g key={s.id}>
            <rect x={X(s.z + d.backZ - d.backThickness / 2)} y={Y(s.floorY + d.backHeight)} width={d.backThickness * k} height={(d.backHeight - 0.4) * k} rx={3} fill={s.type === 'recliner' ? '#2a2a2c' : '#56575c'} />
            {L && <ellipse cx={X(L.hair.c[2])} cy={Y(L.hair.c[1])} rx={L.hair.r[2] * k} ry={L.hair.r[1] * k} fill="#5b5a60" />}
          </g>
        );
      })}
      <circle cx={X(eye[2])} cy={Y(eye[1])} r={5} fill="var(--accent)" />
      <line x1={X(eye[2])} y1={Y(eye[1])} x2={X(0)} y2={Y(sc.bottomY)} stroke="rgba(245,244,241,0.5)" strokeDasharray="4 4" />
      <line x1={X(eye[2])} y1={Y(eye[1])} x2={X(0)} y2={Y(subY)} stroke="var(--accent)" strokeDasharray="2 3" />
      <line x1={X(eye[2])} y1={Y(eye[1])} x2={X(0)} y2={Y(sc.bottomY + sc.height)} stroke="rgba(245,244,241,0.3)" strokeDasharray="4 4" />
    </svg>
  );
}
