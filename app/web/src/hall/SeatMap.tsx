import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { HallGeometry, Seat, SeatStatus } from '@shared';
import { useApp } from '../lib/app';

export interface MapHandle {
  /** Проекция мира на экран для совмещения 2D и 3D: экранные px = origin + (X - x0, Z - z0) * s */
  alignment(): { s: number; ox: number; oy: number; x0: number; z0: number } | null;
  getTransform(): { k: number; tx: number; ty: number };
  setTransform(t: { k: number; tx: number; ty: number }, animate?: boolean): void;
  /** Трансформ, при котором место окажется в точке (px, py) с масштабом k */
  transformFor(seatId: string, k: number, px: number, py: number): { k: number; tx: number; ty: number };
  viewportEl(): HTMLDivElement | null;
  wrapEl(): HTMLDivElement | null;
}

interface Props {
  hall: HallGeometry;
  statuses: Record<string, SeatStatus>;
  selected: Set<string>;
  compare?: Set<string>;
  prices: { standard: number; recliner: number };
  onSeat: (id: string) => void;
  /** разрешить выбор занятых (для админки: блокировка) */
  allowAll?: boolean;
  compact?: boolean;
}

export function hallBounds(hall: HallGeometry) {
  const xs = hall.seats.map((s) => s.x);
  const zs = hall.seats.map((s) => s.z);
  return { x0: Math.min(...xs) - 0.55, x1: Math.max(...xs) + 0.55, z0: Math.min(...zs) - 1.5, z1: Math.max(...zs) + 0.6 };
}

export const SeatMap = forwardRef<MapHandle, Props>(function SeatMap({ hall, statuses, selected, compare, prices, onSeat, allowAll, compact }, ref) {
  const { t, money } = useApp();
  const wrap = useRef<HTMLDivElement>(null);
  const vp = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 360, h: 420 });
  const tf = useRef({ k: 1, tx: 0, ty: 0 });
  const B = useMemo(() => hallBounds(hall), [hall]);

  useLayoutEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const pad = 14;
  const s = Math.max(8, Math.min((size.w - pad * 2 - 18) / (B.x1 - B.x0), (size.h - 12) / (B.z1 - B.z0)));
  const planeW = (B.x1 - B.x0) * s;
  const planeH = (B.z1 - B.z0) * s;
  const left = (size.w - planeW) / 2 + 6;
  const top = Math.max(4, (size.h - planeH) * 0.3);

  const apply = useCallback((animate = false) => {
    const el = vp.current;
    if (!el) return;
    el.style.transition = animate ? 'transform 0.35s cubic-bezier(0.2,0.8,0.2,1)' : 'none';
    el.style.transform = `translate(${tf.current.tx}px, ${tf.current.ty}px) scale(${tf.current.k})`;
  }, []);

  const clamp = useCallback(() => {
    const k = Math.min(4, Math.max(1, tf.current.k));
    const maxX = 0;
    const minX = size.w - size.w * k;
    const maxY = 0;
    const minY = size.h - size.h * k;
    tf.current = { k, tx: Math.min(maxX, Math.max(minX, tf.current.tx)), ty: Math.min(maxY, Math.max(minY, tf.current.ty)) };
  }, [size]);

  useImperativeHandle(ref, () => ({
    alignment() {
      const el = plane.current;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { s: r.width / (B.x1 - B.x0), ox: r.left, oy: r.top, x0: B.x0, z0: B.z0 };
    },
    getTransform: () => ({ ...tf.current }),
    setTransform(n, animate) {
      tf.current = { ...n };
      apply(animate);
    },
    transformFor(id, k, px, py) {
      const seat = hall.seats.find((x) => x.id === id)!;
      const wr = wrap.current!.getBoundingClientRect();
      const lx = left + (seat.x - B.x0) * s; // локальные координаты внутри viewport при k=1
      const ly = top + (seat.z - B.z0) * s;
      return { k, tx: px - wr.left - lx * k, ty: py - wr.top - ly * k };
    },
    viewportEl: () => vp.current,
    wrapEl: () => wrap.current,
  }));

  // жесты: перетаскивание и увеличение пальцами, колесо с Ctrl
  useEffect(() => {
    const el = wrap.current!;
    const pts = new Map<number, { x: number; y: number }>();
    let start: { d: number; k: number; tx: number; ty: number; cx: number; cy: number } | null = null;
    let drag: { x: number; y: number; tx: number; ty: number; moved: boolean } | null = null;
    const down = (e: PointerEvent) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const r = el.getBoundingClientRect();
        start = { d: Math.hypot(a.x - b.x, a.y - b.y), ...tf.current, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top };
        drag = null;
      } else if (pts.size === 1) {
        drag = { x: e.clientX, y: e.clientY, tx: tf.current.tx, ty: tf.current.ty, moved: false };
      }
    };
    const move = (e: PointerEvent) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2 && start) {
        const [a, b] = [...pts.values()];
        const k = Math.min(4, Math.max(1, (start.k * Math.hypot(a.x - b.x, a.y - b.y)) / start.d));
        const wx = (start.cx - start.tx) / start.k;
        const wy = (start.cy - start.ty) / start.k;
        tf.current = { k, tx: start.cx - wx * k, ty: start.cy - wy * k };
        clamp();
        apply();
      } else if (drag && tf.current.k > 1.01) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (Math.hypot(dx, dy) > 6) drag.moved = true;
        if (drag.moved) {
          tf.current = { ...tf.current, tx: drag.tx + dx, ty: drag.ty + dy };
          clamp();
          apply();
        }
      }
    };
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) start = null;
      if (drag?.moved) {
        // подавляем «клик» после перетаскивания
        const stop = (ev: Event) => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        el.addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => el.removeEventListener('click', stop, { capture: true }), 50);
      }
      if (pts.size === 0) drag = null;
    };
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && Math.abs(e.deltaY) < 40 && tf.current.k === 1) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cx = e.clientX - r.left;
      const cy = e.clientY - r.top;
      const k = Math.min(4, Math.max(1, tf.current.k * Math.exp(-e.deltaY * 0.002)));
      const wx = (cx - tf.current.tx) / tf.current.k;
      const wy = (cy - tf.current.ty) / tf.current.k;
      tf.current = { k, tx: cx - wx * k, ty: cy - wy * k };
      clamp();
      apply();
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel);
    };
  }, [apply, clamp]);

  const zoomBy = (f: number) => {
    const cx = size.w / 2;
    const cy = size.h / 2;
    const k = Math.min(4, Math.max(1, tf.current.k * f));
    const wx = (cx - tf.current.tx) / tf.current.k;
    const wy = (cy - tf.current.ty) / tf.current.k;
    tf.current = { k, tx: cx - wx * k, ty: cy - wy * k };
    clamp();
    apply(true);
  };

  const cellW = 0.62 * s;
  const cellH = 0.97 * s;
  const seatW = Math.min(cellW * 0.86, 30);
  const seatH = Math.min(cellH * 0.56, seatW * 0.86);
  const label = (seat: Seat, st: SeatStatus) =>
    `${t('row_seat_long', { row: seat.row, n: seat.number })}, ${seat.type === 'recliner' ? t('type_recliner') : t('type_standard')}, ${t(`status_${st}`)}${
      st === 'free' ? `, ${money(prices[seat.type])}` : ''
    }${selected.has(seat.id) ? `, ${t('legend_selected').toLowerCase()}` : ''}`;

  const arcY = Math.max(22, 0.75 * s); // планка экрана над первым рядом (схематично)
  const screenHalf = (hall.screen.width / 2) * s * 0.92;
  const cxPlane = (0 - B.x0) * s;

  return (
    <div className="map-wrap" ref={wrap} role="group" aria-label={t('choose_seat')}>
      <div className="map-viewport" ref={vp}>
        <div className="hall-plane" ref={plane} style={{ left, top, width: planeW, height: planeH }}>
          <svg className="screen-arc" width={planeW} height={arcY + 46} style={{ top: 0 }} aria-hidden>
            <defs>
              <linearGradient id="beam" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="rgba(240,180,76,0.22)" />
                <stop offset="1" stopColor="rgba(240,180,76,0)" />
              </linearGradient>
            </defs>
            {/* экран — прямая светлая планка с конусом света */}
            <path d={`M ${cxPlane - screenHalf} ${arcY} L ${cxPlane + screenHalf} ${arcY} L ${cxPlane + screenHalf * 0.72} ${arcY + 40} L ${cxPlane - screenHalf * 0.72} ${arcY + 40} Z`} fill="url(#beam)" />
            <rect x={cxPlane - screenHalf} y={arcY - 2} width={screenHalf * 2} height={3} rx={1.5} fill="rgba(244,239,231,0.85)" />
          </svg>
          {!compact && (
            <span style={{ position: 'absolute', top: Math.max(0, arcY - 16), left: 0, right: 0, textAlign: 'center', fontSize: 9, letterSpacing: '0.24em', color: 'var(--faint)' }}>
              {t('screen').toUpperCase()}
            </span>
          )}
          {hall.rows.map((r) => {
            const z = hall.seats.find((x) => x.row === r)!.z;
            return (
              <span key={r} className="row-label" style={{ left: -16, top: (z - B.z0) * s }} aria-hidden>
                {r}
              </span>
            );
          })}
          {hall.seats.map((seat) => {
            const st = statuses[seat.id] ?? 'free';
            const sel = selected.has(seat.id);
            const cls = ['seat', seat.type === 'recliner' ? 'recliner' : '', st !== 'free' ? st : '', sel ? 'selected' : '', compare?.has(seat.id) ? 'compare' : ''].join(' ');
            const cx = (seat.x - B.x0) * s;
            const cy = (seat.z - B.z0) * s;
            return (
              <button
                key={seat.id}
                className={cls}
                data-seat={seat.id}
                disabled={!allowAll && st !== 'free' && !sel}
                aria-pressed={sel}
                aria-label={label(seat, st)}
                title={`${seat.row}${seat.number}`}
                onClick={() => onSeat(seat.id)}
                style={{ left: cx - cellW / 2, top: cy - cellH / 2, width: cellW, height: cellH }}
              >
                <i style={{ width: seatW, height: seatH, fontSize: Math.max(8, Math.min(11, seatW * 0.5)) }}>{sel ? seat.number : ''}</i>
              </button>
            );
          })}
        </div>
      </div>
      {!compact && (
        <div className="map-tools">
          <button className="icon-btn glass" aria-label="+" onClick={() => zoomBy(1.4)}>
            +
          </button>
          <button className="icon-btn glass" aria-label="−" onClick={() => zoomBy(1 / 1.4)}>
            −
          </button>
        </div>
      )}
    </div>
  );
});

export function Legend() {
  const { t } = useApp();
  return (
    <div className="legend" aria-hidden>
      <span>
        <i /> {t('legend_free')}
      </span>
      <span>
        <i className="sold" /> {t('legend_sold')}
      </span>
      <span>
        <i className="rec" /> {t('legend_recliner')}
      </span>
      <span>
        <i className="sel" /> {t('legend_selected')}
      </span>
    </div>
  );
}

/** Мини-карта для панели вида из кресла. */
export function MiniMap({ hall, active, selected, width = 74 }: { hall: HallGeometry; active: string; selected: Set<string>; width?: number }) {
  const B = hallBounds(hall);
  const s = width / (B.x1 - B.x0);
  const h = (B.z1 - B.z0) * s;
  return (
    <svg className="minimap" width={width} height={h} viewBox={`0 0 ${width} ${h}`} aria-hidden>
      <rect x={width * 0.12} y={1} width={width * 0.76} height={1.5} fill="rgba(244,239,231,0.7)" />
      {hall.seats.map((seat) => (
        <rect
          key={seat.id}
          x={(seat.x - B.x0) * s - 1.6}
          y={(seat.z - B.z0) * s - 1.3}
          width={3.2}
          height={2.6}
          rx={0.8}
          fill={seat.id === active ? 'var(--accent)' : selected.has(seat.id) ? 'rgba(240,180,76,0.45)' : seat.type === 'recliner' ? '#6a2a33' : '#3d3934'}
        />
      ))}
    </svg>
  );
}
