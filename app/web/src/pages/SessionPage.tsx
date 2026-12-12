import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  type GroupOption,
  type Seat,
  type SeatStatus,
  type SessionDef,
  type SessionView,
  type ViewerMode,
  computeVisibility,
  findBestSeats,
  findGroupOptions,
  formatDate,
  formatTime,
  occupantsForMode,
  seatMetrics,
} from '@shared';
import { api, isConflict } from '../api';
import { useApp, useMedia, useReducedMotion, useStoredHeight, webglAvailable } from '../lib/app';
import { Legend, MiniMap, SeatMap, type MapHandle } from '../hall/SeatMap';
import { HeightControl } from '../hall/HeightControl';
import { SideView } from '../hall/SideView';
import type { Hall3DHandle } from '../hall/Hall3D';
import type { RigState } from '../hall/rig';

const Hall3D = lazy(() => import('../hall/Hall3D').then((m) => ({ default: m.Hall3D })));

const MAX_SELECT = 6;

export function SessionPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const { t, lang, cfg, money } = useApp();
  const reduced = useReducedMotion();
  const desktop = useMedia('(min-width: 1024px) and (min-aspect-ratio: 5/4)');
  const { heightCm, setHeight, trimCm, setTrim, clear: clearHeight } = useStoredHeight();

  const [view, setView] = useState<SessionView | null>(null);
  const [sessions, setSessions] = useState<SessionDef[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Record<string, SeatStatus>>({});
  const [selected, setSelected] = useState<string[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem('rakurs.sel') || '[]');
    } catch {
      return [];
    }
  });
  const [active, setActive] = useState<string | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const [seatHeights, setSeatHeights] = useState<Record<string, number>>({});
  const [rigState, setRigState] = useState<RigState>('map');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetCollapsed, setSheetCollapsed] = useState(false);
  const [viewers, setViewers] = useState<ViewerMode>('sold');
  const [tallFront, setTallFront] = useState(false);
  const [withCompany, setWithCompany] = useState(false);
  const [subs, setSubs] = useState(false);
  const [menu, setMenu] = useState<null | 'viewers' | 'posture'>(null);
  const [dialog, setDialog] = useState<null | 'together' | 'picker' | 'info'>(null);
  const [toast, setToast] = useState<null | { text: string; action?: { label: string; run: () => void } }>(null);
  const [better, setBetter] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [gl3d, setGl3d] = useState(() => webglAvailable());
  const [liveState, setLiveState] = useState<'live' | 'polling' | 'offline'>('live');
  const [activeOrder, setActiveOrder] = useState<{ id: string } | null>(null);

  const mapRef = useRef<MapHandle>(null);
  const h3d = useRef<Hall3DHandle>(null);
  const sceneLayer = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const startTf = useRef<{ k: number; tx: number; ty: number } | null>(null);
  const zoomTf = useRef<{ k: number; tx: number; ty: number } | null>(null);
  const flyingSeat = useRef<string | null>(null);
  const sheetCollapsedRef = useRef(false);
  sheetCollapsedRef.current = sheetCollapsed;

  // ---------- загрузка сеанса ----------
  useEffect(() => {
    let alive = true;
    setView(null);
    setError(null);
    api
      .getSession(id)
      .then((v) => {
        if (!alive) return;
        setView(v);
        setStatuses(v.statuses);
        // при смене сеанса цены и доступность загружаются заново; сохраняем только свободные места выбора
        setSelected((sel) => sel.filter((s) => v.statuses[s] === 'free'));
      })
      .catch((e) => alive && setError(String(e.message || e)));
    api.listSessions().then((s) => alive && setSessions(s));
    api.findActiveOrder(id).then((o) => alive && setActiveOrder(o ? { id: o.id } : null)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    try {
      sessionStorage.setItem('rakurs.sel', JSON.stringify(selected));
    } catch {
      /* noop */
    }
  }, [selected]);

  const hall = view?.hall;
  const seatById = useMemo(() => new Map(hall?.seats.map((s) => [s.id, s]) ?? []), [hall]);
  const selSet = useMemo(() => new Set(selected), [selected]);
  const cmpSet = useMemo(() => new Set(compare), [compare]);
  const priceOf = useCallback((s: Seat) => (view ? view.prices[s.type] : 0), [view]);
  const total = selected.reduce((a, sid) => a + (seatById.get(sid) ? priceOf(seatById.get(sid)!) : 0), 0);
  const heightFor = useCallback((sid: string | null) => (sid && seatHeights[sid]) || heightCm, [seatHeights, heightCm]);

  // ---------- изменения в реальном времени ----------
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    if (!view) return;
    let lastVersion = view.version;
    return api.subscribe(
      id,
      (e) => {
        if (e.version <= lastVersion && Object.keys(e.seats).length < 20) {
          /* старое событие — состояние уже актуально */
        }
        lastVersion = Math.max(lastVersion, e.version);
        setStatuses((prev) => ({ ...prev, ...e.seats }));
        const lost = selectedRef.current.filter((s) => e.seats[s] && e.seats[s] !== 'free');
        if (lost.length && !activeOrderRef.current) {
          setSelected((sel) => sel.filter((s) => !lost.includes(s)));
          const seat = seatById.get(lost[0]);
          const repl = seat ? suggestReplacement(seat, { ...statusesRef.current, ...e.seats }) : null;
          setToast({
            text: `${t('seat_taken_now', { seat: lost.join(', ') })}${repl ? ` · ${t('replacement', { seat: repl })}` : ''}`,
            action: repl ? { label: t('replace'), run: () => setSelected((sel) => (sel.includes(repl) ? sel : [...sel, repl])) } : undefined,
          });
        }
      },
      setLiveState,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, view?.session.id]);
  const statusesRef = useRef(statuses);
  statusesRef.current = statuses;
  const activeOrderRef = useRef(activeOrder);
  activeOrderRef.current = activeOrder;

  /** Равноценная замена: тот же тип, ближайшее по положению свободное место. */
  const suggestReplacement = (seat: Seat, st: Record<string, SeatStatus>) => {
    if (!hall) return null;
    const cands = hall.seats
      .filter((s) => s.type === seat.type && st[s.id] === 'free' && !selectedRef.current.includes(s.id))
      .sort((a, b) => Math.hypot(a.x - seat.x, (a.z - seat.z) * 1.4) - Math.hypot(b.x - seat.x, (b.z - seat.z) * 1.4));
    return cands[0]?.id ?? null;
  };

  // ---------- выбор места ----------
  const onSeat = (sid: string) => {
    if (statuses[sid] !== 'free' && !selSet.has(sid)) return;
    if (selSet.has(sid)) {
      setSelected(selected.filter((s) => s !== sid));
      if (active === sid) setActive(selected.filter((s) => s !== sid).slice(-1)[0] ?? null);
      return;
    }
    if (selected.length >= MAX_SELECT) {
      setToast({ text: `max ${MAX_SELECT}` });
      return;
    }
    setSelected([...selected, sid]);
    setActive(sid);
  };

  // ---------- 3D: занятость по режиму зрителей ----------
  const soldIds = useMemo(() => Object.keys(statuses).filter((k) => statuses[k] === 'sold'), [statuses]);
  const occupancy = useMemo(() => {
    if (!hall || !view) return { occupied: new Set<string>(), heights: new Map<string, number>() };
    const own = active ? [active] : [];
    const o = occupantsForMode(hall, viewers, viewers === 'sold' ? soldIds : [], own, {
      activeSeatId: active ?? undefined,
      tallFront,
      companions: withCompany ? selected : undefined,
    });
    if (withCompany) for (const s of selected) if (s !== active) o.heights.set(s, heightFor(s));
    return o;
  }, [hall, view, viewers, soldIds, active, tallFront, withCompany, selected, heightFor]);

  const activeSeat = active ? seatById.get(active) ?? null : null;
  const activeHeight = heightFor(active);
  const visibility = useMemo(() => {
    if (!hall || !activeSeat || !view) return null;
    // пересчёт по изменению позы, места, геометрии или рассадки — не каждый кадр
    return computeVisibility(hall, activeSeat, activeHeight, { sessionId: view.session.id, ...occupancy }, trimCm);
  }, [hall, activeSeat, activeHeight, trimCm, occupancy, view]);

  // ---------- перелёт ----------
  const freeRect = useCallback(() => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (desktop) return { x: 0, y: 0, w: w - 380 - 32, h };
    const sh = sheetRef.current?.offsetHeight ?? 300;
    const vis = sheetCollapsedRef.current ? 58 : sh;
    return { x: 0, y: 0, w, h: Math.max(200, h - vis + 18) };
  }, [desktop]);

  const dom = useCallback(
    (p: number) => {
      const m = mapRef.current;
      if (!m) return null;
      const sid = flyingSeat.current;
      const a = Math.min(1, p / 0.2);
      const e = a < 0.5 ? 2 * a * a : 1 - Math.pow(-2 * a + 2, 2) / 2;
      if (!startTf.current) startTf.current = m.getTransform();
      if (!zoomTf.current && sid) {
        const f = freeRect();
        const wr = m.wrapEl()!.getBoundingClientRect();
        const k = Math.min(4, startTf.current.k * 1.45);
        zoomTf.current = m.transformFor(sid, k, wr.left + wr.width / 2, Math.min(wr.top + wr.height * 0.42, f.y + f.h * 0.5));
      }
      const s0 = startTf.current;
      const z = zoomTf.current ?? s0;
      m.setTransform({ k: s0.k + (z.k - s0.k) * e, tx: s0.tx + (z.tx - s0.tx) * e, ty: s0.ty + (z.ty - s0.ty) * e });
      const cross = Math.min(1, Math.max(0, (p - 0.2) / 0.25));
      const vp = m.viewportEl();
      if (vp) vp.style.opacity = String(1 - cross);
      if (sceneLayer.current) sceneLayer.current.style.opacity = String(cross);
      const chrome = String(1 - a);
      if (headRef.current) headRef.current.style.opacity = chrome;
      if (barRef.current) barRef.current.style.opacity = chrome;
      return m.alignment();
    },
    [freeRect],
  );

  const callbacks = useMemo(
    () => ({
      dom,
      free: freeRect,
      viewport: () => ({ w: window.innerWidth, h: window.innerHeight }),
      onArrive: () => setSheetOpen(true),
      onReturn: () => {
        startTf.current = null;
        zoomTf.current = null;
        flyingSeat.current = null;
      },
    }),
    [dom, freeRect],
  );

  const viewParam = params.get('view');
  const enterView = (sid: string) => {
    if (!seatById.has(sid)) return;
    setActive(sid);
    if (!gl3d) {
      setRigState('seat');
      setSheetOpen(true);
      if (viewParam !== sid) setParams({ view: sid });
      return;
    }
    const rig = h3d.current?.rig();
    if (!rig) return;
    rig.heightCm = heightFor(sid);
    rig.trimCm = trimCm;
    if (rig.state === 'seat' || rig.state === 'hop') {
      rig.hop(seatById.get(sid)!, performance.now());
      if (viewParam !== sid) setParams({ view: sid }, { replace: true });
      return;
    }
    flyingSeat.current = sid;
    startTf.current = null;
    zoomTf.current = null;
    setSheetOpen(false);
    rig.flyIn(seatById.get(sid)!, performance.now());
    if (viewParam !== sid) setParams({ view: sid });
  };

  const exitView = () => {
    setSheetOpen(false);
    setMenu(null);
    if (!gl3d) {
      setRigState('map');
      return;
    }
    h3d.current?.rig()?.flyOut(performance.now());
  };

  // кнопка «Назад» браузера/системы управляет видом: ?view=F8
  useEffect(() => {
    if (!view) return;
    if (!viewParam && (rigState === 'seat' || rigState === 'in' || rigState === 'hop')) exitView();
    if (viewParam && rigState === 'map' && seatById.has(viewParam)) {
      // прямой переход по ссылке с ?view= (после загрузки сцены)
      const tmr = setTimeout(() => enterView(viewParam), gl3d ? 350 : 0);
      return () => clearTimeout(tmr);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewParam, view]);

  const goBackFromView = () => {
    if (viewParam) nav(-1);
    else exitView();
  };

  // рост: плавная смена Y камеры без перезагрузки
  useEffect(() => {
    h3d.current?.rig()?.setHeight(activeHeight, trimCm, performance.now());
  }, [activeHeight, trimCm]);

  useEffect(() => {
    if (rigState === 'map') {
      const m = mapRef.current;
      const vp = m?.viewportEl();
      if (vp) vp.style.opacity = '1';
      if (headRef.current) headRef.current.style.opacity = '1';
      if (barRef.current) barRef.current.style.opacity = '1';
      if (sceneLayer.current) sceneLayer.current.style.opacity = '0';
    }
  }, [rigState]);

  // смена сеанса во время перелёта — отменяем переход
  useEffect(() => () => h3d.current?.rig()?.cancel(), [id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && rigState !== 'map') goBackFromView();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const setActiveHeight = (v: number) => {
    if (selected.length > 1 && active) setSeatHeights((m) => ({ ...m, [active]: v }));
    else {
      setHeight(v);
      if (active) setSeatHeights((m) => {
        const n = { ...m };
        delete n[active];
        return n;
      });
    }
  };

  // ---------- покупка ----------
  const buy = async () => {
    if (!view || selected.length === 0 || busy) return;
    setBusy(true);
    try {
      const r = await api.createHold(view.session.id, selected);
      if (isConflict(r)) {
        setStatuses((s) => ({ ...s, ...Object.fromEntries(r.unavailable.map((x) => [x, 'sold' as SeatStatus])) }));
        setSelected((sel) => sel.filter((x) => !r.unavailable.includes(x)));
        setToast({ text: t('conflict_seats', { seats: r.unavailable.join(', ') }) });
        return;
      }
      nav(`/checkout/${r.order.id}`);
    } catch (e) {
      setToast({ text: `${t('error')}: ${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  const findBetter = () => {
    if (!hall || !view || !activeSeat) return;
    const avail = new Set(hall.seats.filter((s) => statuses[s.id] === 'free' || s.id === active).map((s) => s.id));
    const occ = occupantsForMode(hall, viewers, viewers === 'sold' ? soldIds : [], [], {});
    const best = findBestSeats(hall, avail, activeHeight, { sessionId: view.session.id, ...occ }, 3, { subtitles: true });
    setBetter(best.map((b) => b.seatId));
  };

  // ---------- рендер ----------
  if (error)
    return (
      <div className="page">
        <p className="empty">
          {t('error')}: {error}
        </p>
        <Link className="btn" to="/">
          {t('nav_afisha')}
        </Link>
      </div>
    );
  if (!view || !hall)
    return (
      <div className="hall-page">
        <div className="empty">{t('loading')}</div>
      </div>
    );

  const s = view.session;
  const film = view.film;
  const daySessions = sessions.filter((x) => x.filmId === s.filmId && x.hallId === s.hallId && x.startsAt.slice(0, 10) === s.startsAt.slice(0, 10));
  const metrics = activeSeat ? seatMetrics(activeSeat, hall.screen) : null;
  const inScene = rigState !== 'map';
  const activeInOrder = !!active && selSet.has(active);
  const oneSeatLabel = activeSeat ? t('row_seat', { row: activeSeat.row, n: activeSeat.number }) : '';
  const allSold = hall.seats.every((x) => statuses[x.id] !== 'free');

  return (
    <div className="hall-page" data-testid="hall-page">
      <div ref={headRef}>
        <div className="hall-head">
          <button className="icon-btn" aria-label={t('back')} onClick={() => nav(`/film/${film.id}`)}>
            <Chevron />
          </button>
          <div className="title">
            <span>
              {hall.name} · {formatDate(s.startsAt, cfg.timeZone, lang === 'kk' ? 'kk-KZ' : 'ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}
            </span>
            <b>{film.title[lang]}</b>
          </div>
          <button className="icon-btn" aria-label="Info" onClick={() => setDialog('info')}>
            <InfoIcon />
          </button>
        </div>
        <nav className="time-capsule" aria-label={t('choose_time')}>
          {daySessions.map((x) => (
            <Link key={x.id} to={`/session/${x.id}`} aria-current={x.id === s.id} replace>
              {formatTime(x.startsAt, cfg.timeZone)}
              <small>{film.format}</small>
            </Link>
          ))}
        </nav>
      </div>

      <div className="hall-body">
        <SeatMap ref={mapRef} hall={hall} statuses={statuses} selected={selSet} compare={cmpSet} prices={view.prices} onSeat={onSeat} />
      </div>
      <Legend />
      {(compare.length > 0 || activeOrder || liveState !== 'live') && (
        <div className="compare-tray" style={{ opacity: inScene ? 0 : 1 }}>
          {activeOrder && (
            <Link className="chip on" to={`/checkout/${activeOrder.id}`}>
              {t('hold_title')} →
            </Link>
          )}
          {compare.map((c) => (
            <button key={c} className="chip" onClick={() => enterView(c)}>
              {t('compare')}: {c}
            </button>
          ))}
          {liveState !== 'live' && <span className="chip">{liveState === 'polling' ? 'polling' : 'offline'}</span>}
        </div>
      )}
      <div className="compare-tray" style={{ opacity: inScene ? 0 : 1 }}>
        <button className="chip" onClick={() => setDialog('together')}>
          {t('together')}
        </button>
        <button className="chip" onClick={() => setDialog('picker')}>
          {t('pick_by_number')}
        </button>
        {!view.hall.calibrated && <span className="chip" title={t('approx')}>≈ {t('approx').split(':')[0]}</span>}
      </div>

      <div className="bottom-bar" ref={barRef}>
        <div className="sel-info" aria-live="polite">
          {selected.length === 0 ? (
            <>
              <small>{allSold ? t('sold_out') : t('choose_seat')}</small>
              <b>—</b>
            </>
          ) : selected.length === 1 ? (
            <>
              <small data-testid="sel-label">{t('row_seat', { row: seatById.get(selected[0])!.row, n: seatById.get(selected[0])!.number })}</small>
              <b>{money(total)}</b>
            </>
          ) : (
            <>
              <small data-testid="sel-label">
                {t('seats_count', { n: selected.length })} · {selected.join(', ')}
              </small>
              <b>{money(total)}</b>
            </>
          )}
        </div>
        <button className="btn btn-ghost" disabled={!active && selected.length === 0} onClick={() => enterView(active ?? selected[selected.length - 1])} data-testid="view-btn">
          {t('view_from_seat')}
        </button>
        <button className="btn btn-accent" disabled={selected.length === 0 || busy} onClick={buy} data-testid="buy-btn">
          {t('buy')}
        </button>
      </div>

      {/* 3D-слой: загружается заранее, пока пользователь смотрит схему */}
      <div ref={sceneLayer} className={`scene-layer ${rigState === 'seat' || rigState === 'hop' ? 'interactive' : ''}`} aria-hidden={!inScene}>
        {gl3d ? (
          <Suspense fallback={null}>
            <Hall3D
              ref={h3d}
              hall={hall}
              sessionId={s.id}
              occupied={occupancy.occupied}
              heights={occupancy.heights}
              selected={selSet}
              activeSeat={active}
              subtitles={subs}
              subtitleLines={[t('subtitles_line1'), t('subtitles_line2')]}
              callbacks={callbacks}
              heightCm={activeHeight}
              trimCm={trimCm}
              reduced={reduced}
              visible={inScene}
              onState={setRigState}
              onError={() => {
                setGl3d(false);
                setRigState('map');
              }}
            />
          </Suspense>
        ) : (
          inScene &&
          activeSeat && (
            <div style={{ position: 'absolute', inset: 0, background: 'var(--bg)', padding: '70px 12px 0' }}>
              <div className="fallback-note">
                {t('webgl_off')} {t('side_view')}.
              </div>
              <SideView hall={hall} seat={activeSeat} heightCm={activeHeight} trimCm={trimCm} occupied={occupancy.occupied} heights={occupancy.heights} sessionId={s.id} />
            </div>
          )
        )}
      </div>

      {inScene && (
        <div className="scene-ui">
          <div className="scene-top">
            <button className="icon-btn glass" aria-label={t('back')} onClick={goBackFromView} data-testid="scene-back">
              <Chevron />
            </button>
            <span className="view-pill" data-testid="view-pill">
              <span className="dot" /> {t('view_from', { seat: active ?? '' })}
            </span>
            <span className="grow" />
            <button className="icon-btn glass" aria-label={t('to_screen')} title={t('to_screen')} onClick={() => h3d.current?.rig()?.lookToScreen(performance.now())}>
              <TargetIcon />
            </button>
            <button
              className="icon-btn glass"
              aria-label={t('fullscreen')}
              title={t('fullscreen')}
              onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}
            >
              <FsIcon />
            </button>
          </div>
          {(rigState === 'in' || rigState === 'out') && !reduced && (
            <button className="btn btn-ghost btn-sm skip-btn" onClick={() => h3d.current?.rig()?.skip(performance.now())}>
              {t('skip')}
            </button>
          )}
          {activeSeat && metrics && (
            <div
              ref={sheetRef}
              className={`sheet ${sheetOpen ? 'open' : ''} ${sheetCollapsed ? 'collapsed' : ''}`}
              data-testid="seat-sheet"
              onPointerDown={(e) => {
                (e.currentTarget as HTMLDivElement).dataset.y = String(e.clientY);
              }}
              onPointerUp={(e) => {
                const y0 = Number((e.currentTarget as HTMLDivElement).dataset.y || e.clientY);
                if (desktop) return;
                if (e.clientY - y0 > 60) setSheetCollapsed(true);
                if (y0 - e.clientY > 60) setSheetCollapsed(false);
              }}
            >
              <button className="handle" aria-label={sheetCollapsed ? t('expand') : t('collapse')} aria-expanded={!sheetCollapsed} onClick={() => setSheetCollapsed(!sheetCollapsed)} />
              {sheetCollapsed ? (
                <div className="row" style={{ marginTop: -4 }}>
                  <b>{oneSeatLabel}</b>
                  <span className="muted">· {money(priceOf(activeSeat))}</span>
                  <span className="spacer" />
                  <button className="btn btn-sm btn-ghost" onClick={() => setSheetCollapsed(false)}>
                    {t('expand')}
                  </button>
                </div>
              ) : (
                <>
                  {compare.length > 0 && (
                    <div className="cmp-tabs" role="tablist" aria-label={t('compare_title')}>
                      {compare.map((c) => {
                        const cs = seatById.get(c)!;
                        const cm = seatMetrics(cs, hall.screen);
                        return (
                          <button key={c} role="tab" aria-pressed={c === active} onClick={() => enterView(c)}>
                            <b>{c}</b>
                            {money(priceOf(cs))} · {Math.round(cm.angleDeg)}° {statuses[c] !== 'free' && !selSet.has(c) ? `· ${t('status_sold')}` : ''}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="row" style={{ alignItems: 'center', gap: 12 }}>
                    <div className="seat-badge" aria-hidden>
                      <div>
                        <b>
                          {activeSeat.row}·{activeSeat.number}
                        </b>
                        <span>{t('row')}·{t('seat')}</span>
                      </div>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="kicker">{t(`label_${metrics.label}`)}</div>
                      <h2 className="seat-title" data-testid="seat-title">
                        {t('row_seat_long', { row: activeSeat.row, n: activeSeat.number })}
                      </h2>
                      <div className="small muted">
                        {activeSeat.type === 'recliner' ? t('type_recliner') : t('type_standard')} · {money(priceOf(activeSeat))}
                        {!hall.calibrated && <span title={t('approx')}> · ≈</span>}
                      </div>
                    </div>
                    <MiniMap hall={hall} active={activeSeat.id} selected={selSet} />
                  </div>
                  <div className="metrics" data-testid="metrics">
                    <div>
                      <b>{metrics.distance.toFixed(1).replace('.', ',')} м</b>
                      <span>{t('to_screen_metric')}</span>
                    </div>
                    <div>
                      <b>{Math.round(metrics.angleDeg)}°</b>
                      <span>{t('angle_metric')}</span>
                    </div>
                    <div>
                      <b>{Math.abs(metrics.offset) < 0.05 ? '0' : Math.abs(metrics.offset).toFixed(1).replace('.', ',')} м</b>
                      <span>{Math.abs(metrics.offset) < 0.05 ? t('center') : metrics.offset < 0 ? t('left_of_center') : t('right_of_center')}</span>
                    </div>
                  </div>
                  {subs && visibility && (
                    <div className={`verdict ${visibility.subtitlesOk ? 'ok' : 'bad'}`} data-testid="subs-verdict" role="status">
                      {visibility.subtitlesOk ? t('subs_ok') : t('subs_blocked')} <span className="faint tiny">({t('by_model')})</span>
                    </div>
                  )}
                  {better && (
                    <div className="verdict" role="status">
                      {better.includes(activeSeat.id) && better[0] === activeSeat.id ? t('no_better') : t('better_found', { seats: '' })}
                      {better
                        .filter((b) => b !== activeSeat.id)
                        .map((b) => (
                          <button key={b} className="chip" onClick={() => enterView(b)}>
                            {b}
                          </button>
                        ))}
                    </div>
                  )}
                  <div className="tools-row">
                    <button className="chip" aria-haspopup="menu" aria-expanded={menu === 'viewers'} onClick={() => setMenu(menu === 'viewers' ? null : 'viewers')} data-testid="viewers-btn">
                      {t('viewers')}: {t(`viewers_${viewers}`)}
                    </button>
                    <button className="chip" aria-pressed={subs} onClick={() => setSubs(!subs)} data-testid="subs-btn">
                      {t('check_subtitles')}
                    </button>
                    <button className="chip" onClick={findBetter}>
                      {t('find_better')}
                    </button>
                    <button
                      className="chip"
                      aria-pressed={cmpSet.has(activeSeat.id)}
                      onClick={() => {
                        if (cmpSet.has(activeSeat.id)) setCompare(compare.filter((c) => c !== activeSeat.id));
                        else if (compare.length >= 3) setToast({ text: t('compare_full') });
                        else setCompare([...compare, activeSeat.id]);
                      }}
                    >
                      {cmpSet.has(activeSeat.id) ? t('compare_remove') : t('compare_add')}
                    </button>
                    <button className="chip" aria-haspopup="menu" aria-expanded={menu === 'posture'} onClick={() => setMenu(menu === 'posture' ? null : 'posture')}>
                      {t('posture')}
                    </button>
                  </div>
                  {menu === 'viewers' && (
                    <div className="menu" role="menu" style={{ marginBottom: 10 }}>
                      {(['sold', 'full', 'empty'] as ViewerMode[]).map((m) => (
                        <button key={m} role="menuitemradio" aria-checked={viewers === m} onClick={() => setViewers(m)} data-testid={`viewers-${m}`}>
                          {viewers === m ? '●' : '○'} {t(`viewers_${m}`)}
                        </button>
                      ))}
                      <button role="menuitemcheckbox" aria-checked={tallFront} onClick={() => setTallFront(!tallFront)}>
                        {tallFront ? '☑' : '☐'} {t('tall_front')} (195 {t('cm')})
                      </button>
                      {selected.length > 1 && (
                        <button role="menuitemcheckbox" aria-checked={withCompany} onClick={() => setWithCompany(!withCompany)}>
                          {withCompany ? '☑' : '☐'} {t('with_company')}
                        </button>
                      )}
                      <span className="tiny faint" style={{ padding: '4px 10px' }}>
                        {t('viewers_hint')}
                      </span>
                    </div>
                  )}
                  {menu === 'posture' && (
                    <div className="menu" style={{ marginBottom: 10, padding: 12 }}>
                      <label htmlFor="trim" className="small">
                        {t('eye_trim')}: {trimCm > 0 ? '+' : ''}
                        {trimCm} {t('cm')}
                      </label>
                      <input id="trim" type="range" min={-10} max={10} step={1} value={trimCm} onChange={(e) => setTrim(Number(e.target.value))} />
                      <div className="row">
                        <button className="btn btn-sm btn-ghost" onClick={() => setTrim(0)}>
                          {t('height_reset')}
                        </button>
                        <button className="btn btn-sm btn-ghost" onClick={clearHeight}>
                          {t('height_clear')}
                        </button>
                      </div>
                    </div>
                  )}
                  {selected.length > 1 && (
                    <div className="line small">
                      <span>
                        {t('order_total')}: {selected.join(', ')}
                      </span>
                      <b>{money(total)}</b>
                    </div>
                  )}
                  <div style={{ margin: '6px 0 12px' }}>
                    <HeightControl value={activeHeight} onChange={setActiveHeight} label={selected.length > 1 ? `${t('my_height')} · ${activeSeat.id}` : undefined} />
                  </div>
                  <div className="sheet-actions">
                    <button className="btn" onClick={goBackFromView}>
                      {t('change_seat')}
                    </button>
                    {activeInOrder ? (
                      <button className="btn btn-primary" onClick={buy} disabled={busy} data-testid="sheet-buy">
                        {t('buy_for', { sum: money(total) })}
                      </button>
                    ) : statuses[activeSeat.id] === 'free' ? (
                      <button
                        className="btn btn-primary"
                        onClick={() => {
                          if (selected.length >= MAX_SELECT) return;
                          setSelected([...selected, activeSeat.id]);
                        }}
                        data-testid="sheet-choose"
                      >
                        {t('choose')} · {money(priceOf(activeSeat))}
                      </button>
                    ) : (
                      <button className="btn" disabled>
                        {t(`status_${statuses[activeSeat.id]}`)}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {toast && <Toast {...toast} onClose={() => setToast(null)} />}
      {dialog === 'together' && (
        <TogetherDialog
          view={view}
          statuses={statuses}
          heightCm={heightCm}
          sessions={sessions}
          onClose={() => setDialog(null)}
          onApply={(o) => {
            setSelected(o.seatIds);
            setActive(o.seatIds[0]);
            setDialog(null);
          }}
        />
      )}
      {dialog === 'picker' && (
        <PickerDialog
          hall={hall}
          statuses={statuses}
          onClose={() => setDialog(null)}
          onPick={(sid) => {
            onSeat(sid);
            setDialog(null);
          }}
        />
      )}
      {dialog === 'info' && (
        <Modal onClose={() => setDialog(null)} title={film.title[lang]}>
          <p className="small muted">{film.description[lang]}</p>
          <p className="small">
            {film.age} · {film.durationMin} {t('min')} · {film.language} · {film.format}
          </p>
          <p className="small muted">
            {cfg.address} · {hall.name}
          </p>
          <p className="tiny faint">{t('demo_note')}</p>
        </Modal>
      )}
    </div>
  );
}

function Toast({ text, action, onClose }: { text: string; action?: { label: string; run: () => void }; onClose: () => void }) {
  useEffect(() => {
    const tm = setTimeout(onClose, 7000);
    return () => clearTimeout(tm);
  }, [onClose, text]);
  return (
    <div className="toast" role="status" data-testid="toast">
      <span>{text}</span>
      {action && (
        <button
          className="btn btn-sm btn-accent"
          onClick={() => {
            action.run();
            onClose();
          }}
        >
          {action.label}
        </button>
      )}
      <button className="icon-btn" style={{ width: 28, height: 28 }} aria-label="×" onClick={onClose}>
        ×
      </button>
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} onClick={(e) => e.stopPropagation()}>
        <div className="row">
          <h3 style={{ flex: 1 }}>{title}</h3>
          <button className="icon-btn" aria-label="×" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function TogetherDialog({ view, statuses, heightCm, sessions, onClose, onApply }: {
  view: SessionView;
  statuses: Record<string, SeatStatus>;
  heightCm: number;
  sessions: SessionDef[];
  onClose: () => void;
  onApply: (o: GroupOption) => void;
}) {
  const { t, money, cfg } = useApp();
  const [n, setN] = useState(2);
  const [budget, setBudget] = useState('');
  const [center, setCenter] = useState(true);
  const [aisle, setAisle] = useState(false);
  const [subsPref, setSubsPref] = useState(false);
  const [minH, setMinH] = useState(heightCm);
  const [res, setRes] = useState<GroupOption[] | null>(null);
  const run = () => {
    const hall = view.hall;
    const avail = new Set(hall.seats.filter((s) => statuses[s.id] === 'free').map((s) => s.id));
    const sold = Object.keys(statuses).filter((k) => statuses[k] === 'sold');
    const occ = occupantsForMode(hall, 'sold', sold, [], {});
    const b = budget ? Math.round(Number(budget) * cfg.minorUnit) : undefined;
    setRes(findGroupOptions(hall, avail, (s) => view.prices[s.type], { sessionId: view.session.id, ...occ }, { size: n, budget: b, center, aisle, subtitles: subsPref, minHeightCm: minH }));
  };
  const others = sessions.filter((x) => x.filmId === view.session.filmId && x.id !== view.session.id && Date.parse(x.startsAt) > Date.now()).slice(0, 3);
  return (
    <Modal title={t('together')} onClose={onClose}>
      <div className="field">
        <label>{t('together_people')}</label>
        <div className="stepper">
          {[1, 2, 3, 4, 5, 6].map((k) => (
            <button key={k} aria-pressed={n === k} onClick={() => setN(k)}>
              {k}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label htmlFor="bud">
          {t('together_budget')}, {cfg.currencySymbol}
        </label>
        <input id="bud" className="input" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value.replace(/\D/g, ''))} />
      </div>
      <div className="row" style={{ flexWrap: 'wrap', marginBottom: 12 }}>
        <button className="chip" aria-pressed={center} onClick={() => setCenter(!center)}>
          {t('pref_center')}
        </button>
        <button className="chip" aria-pressed={aisle} onClick={() => setAisle(!aisle)}>
          {t('pref_aisle')}
        </button>
        <button className="chip" aria-pressed={subsPref} onClick={() => setSubsPref(!subsPref)}>
          {t('pref_subs')}
        </button>
      </div>
      <div style={{ marginBottom: 12 }}>
        <HeightControl value={minH} onChange={setMinH} label={`${t('my_height')} (min)`} />
      </div>
      <button className="btn btn-primary btn-block" onClick={run}>
        {t('find')}
      </button>
      {res && (
        <div style={{ marginTop: 14 }}>
          {res.length === 0 ? (
            <div className="small">
              <p>{t('no_together')}</p>
              {others.map((o) => (
                <Link key={o.id} className="chip" to={`/session/${o.id}`} onClick={onClose} style={{ marginRight: 6 }}>
                  {formatDate(o.startsAt, cfg.timeZone)} {formatTime(o.startsAt, cfg.timeZone)}
                </Link>
              ))}
            </div>
          ) : (
            res.map((o) => (
              <div key={o.seatIds.join()} className="option-card">
                <div style={{ flex: 1 }}>
                  <b>{o.seatIds.join(', ')}</b>
                  <div className="small muted">
                    {money(o.total)} · {o.reason.map((r) => t(`reason_${r}`)).join(', ') || '—'}
                  </div>
                </div>
                <button className="btn btn-sm btn-accent" onClick={() => onApply(o)}>
                  {t('apply')}
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </Modal>
  );
}

/** Доступный выбор по ряду и номеру крупными кнопками. */
function PickerDialog({ hall, statuses, onClose, onPick }: { hall: SessionView['hall']; statuses: Record<string, SeatStatus>; onClose: () => void; onPick: (id: string) => void }) {
  const { t } = useApp();
  const [row, setRow] = useState(hall.rows[Math.floor(hall.rows.length / 2)]);
  const seats = hall.seats.filter((s) => s.row === row);
  return (
    <Modal title={t('pick_by_number')} onClose={onClose}>
      <div className="field">
        <label>{t('row')}</label>
        <div className="stepper">
          {hall.rows.map((r) => (
            <button key={r} aria-pressed={r === row} onClick={() => setRow(r)}>
              {r}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label>{t('seat')}</label>
        <div className="stepper">
          {seats.map((s) => (
            <button key={s.id} disabled={statuses[s.id] !== 'free'} onClick={() => onPick(s.id)} aria-label={`${t('row_seat_long', { row, n: s.number })}, ${t(`status_${statuses[s.id]}`)}`}>
              {s.number}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}

const Chevron = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
    <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const InfoIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
    <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" fill="none" />
    <path d="M12 11v6M12 7.5v.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);
const TargetIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
    <rect x="4" y="6" width="16" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.6" fill="none" />
    <path d="M9 19h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  </svg>
);
const FsIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
  </svg>
);
