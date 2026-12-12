import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import jsQR from 'jsqr';
import { type HallGeometry, type ScanResult, type SessionDef, type SessionView, formatDate, formatTime } from '@shared';
import { api, isConflict, type AdminOrderRow, type AuditEntry, type StaffUser } from '../../api';
import { getDemoClock, setDemoClock } from '../../api/local';
import { useApp } from '../../lib/app';
import { SeatMap } from '../../hall/SeatMap';

function useStaff(roles: StaffUser['role'][]) {
  const [me, setMe] = useState<StaffUser | null | undefined>(undefined);
  const nav = useNavigate();
  useEffect(() => {
    api.staffMe().then((u) => {
      setMe(u);
      if (!u || !roles.includes(u.role)) nav('/staff/login', { replace: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return me;
}

export function StaffLogin() {
  const { t, cfg } = useApp();
  const nav = useNavigate();
  const [login, setLogin] = useState('controller');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const u = await api.staffLogin(login, pass);
      nav(u.role === 'controller' ? '/staff/scan' : u.role === 'cashier' ? '/staff/cashier' : '/staff/admin');
    } catch (ex) {
      setErr((ex as Error).message);
    }
  };
  return (
    <div className="page checkout">
      <h1>{t('staff_login')}</h1>
      <form className="card" onSubmit={go}>
        <div className="field">
          <label htmlFor="lg">Логин</label>
          <input id="lg" className="input" value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" />
        </div>
        <div className="field">
          <label htmlFor="pw">{t('password')}</label>
          <input id="pw" className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" />
        </div>
        {err && <p className="small" style={{ color: 'var(--danger)' }}>{err}</p>}
        <button className="btn btn-primary btn-block">{t('login')}</button>
      </form>
      {cfg.environment !== 'live' && (
        <div className="card small" style={{ marginTop: 14 }}>
          <b>Демо-доступы (только локальный режим)</b>
          <div className="muted">admin / demo-admin · cashier / demo-cashier · controller / demo-controller</div>
        </div>
      )}
    </div>
  );
}

function StaffNav({ me }: { me: StaffUser }) {
  const nav = useNavigate();
  return (
    <div className="tabs">
      {(me.role === 'controller' || me.role === 'admin') && <Link className="chip" to="/staff/scan">Контроль</Link>}
      {(me.role === 'cashier' || me.role === 'admin') && <Link className="chip" to="/staff/cashier">Касса</Link>}
      {me.role === 'admin' && <Link className="chip" to="/staff/admin">Админка</Link>}
      <span className="spacer" />
      <span className="chip">{me.login} · {me.role}</span>
      <button className="chip" onClick={() => api.staffLogout().then(() => nav('/staff/login'))}>Выйти</button>
    </div>
  );
}

export function Scanner() {
  const { t } = useApp();
  const me = useStaff(['controller', 'admin']);
  const [code, setCode] = useState('');
  const [res, setRes] = useState<ScanResult | null>(null);
  const [offline, setOffline] = useState(false);
  const [cam, setCam] = useState(false);
  const [demoClock, setDC] = useState(true);
  useEffect(() => {
    getDemoClock().then(setDC);
  }, []);
  const video = useRef<HTMLVideoElement>(null);
  const lastToken = useRef<{ tok: string; at: number } | null>(null);
  const check = useCallback(async (tok: string) => {
    if (!tok.trim()) return;
    if (lastToken.current && lastToken.current.tok === tok && Date.now() - lastToken.current.at < 2500) return;
    lastToken.current = { tok, at: Date.now() };
    try {
      setOffline(false);
      setRes(await api.scan(tok));
    } catch {
      setOffline(true); // нет ответа сервера — проход не подтверждён
      setRes(null);
    }
  }, []);
  useEffect(() => {
    if (!cam) return;
    let stream: MediaStream | null = null;
    let raf = 0;
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    const Detector = (window as unknown as { BarcodeDetector?: new (o: unknown) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    const det = Detector ? new Detector({ formats: ['qr_code'] }) : null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'environment' } })
      .then((s) => {
        stream = s;
        const v = video.current!;
        v.srcObject = s;
        void v.play();
        const loop = async () => {
          if (v.readyState >= 2) {
            let val: string | null = null;
            if (det) val = (await det.detect(v).catch(() => []))[0]?.rawValue ?? null;
            else {
              canvas.width = v.videoWidth;
              canvas.height = v.videoHeight;
              g.drawImage(v, 0, 0);
              const img = g.getImageData(0, 0, canvas.width, canvas.height);
              val = jsQR(img.data, img.width, img.height)?.data ?? null;
            }
            if (val) void check(val);
          }
          raf = requestAnimationFrame(() => void loop());
        };
        void loop();
      })
      .catch(() => setCam(false));
    return () => {
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [cam, check]);
  if (!me) return null;
  const msg = res ? t(`scan_${res.code === 'admitted' ? 'admitted' : res.code === 'already_used' ? 'already' : res.code}`) : '';
  return (
    <div className="page checkout">
      <StaffNav me={me} />
      <h1>{t('scanner')}</h1>
      {api.mode === 'local' && (
        <label className="row small muted" style={{ marginBottom: 10 }}>
          <input type="checkbox" checked={demoClock} onChange={async (e) => { setDC(e.target.checked); await setDemoClock(e.target.checked); }} />
          Демо: не проверять окно допуска по времени сеанса
        </label>
      )}
      <div className="stack">
        <button className="btn" onClick={() => setCam(!cam)}>{t('scan_camera')}</button>
        {cam && <video ref={video} className="scan-video" muted playsInline />}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            lastToken.current = null;
            void check(code);
          }}
        >
          <input className="input" style={{ flex: 1 }} placeholder={t('scan_manual')} value={code} onChange={(e) => setCode(e.target.value)} data-testid="scan-input" />
          <button className="btn btn-primary" data-testid="scan-submit">{t('scan_check')}</button>
        </form>
        {offline && <div className="scan-result bad" role="alert">{t('scan_offline')}</div>}
        {res && (
          <div className={`scan-result ${res.ok ? 'ok' : 'bad'}`} role="alert" data-testid="scan-result" data-code={res.code}>
            {msg}
            {res.ticket && (
              <div className="small" style={{ fontWeight: 400, marginTop: 6 }}>
                {res.ticket.filmTitle} · {res.ticket.hallName} · {t('row_seat_long', { row: res.ticket.row, n: res.ticket.number })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SessionPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { cfg } = useApp();
  const [list, setList] = useState<SessionDef[]>([]);
  useEffect(() => {
    api.listSessions().then((l) => {
      const up = l.filter((s) => Date.parse(s.startsAt) > Date.now() - 3600e3);
      setList(up);
      if (!value && up[0]) onChange(up.find((s) => s.id.endsWith('-1945'))?.id ?? up[0].id);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Сеанс">
      {list.map((s) => (
        <option key={s.id} value={s.id}>
          {formatDate(s.startsAt, cfg.timeZone)} {formatTime(s.startsAt, cfg.timeZone)} · {s.filmId} · {s.hallId}
        </option>
      ))}
    </select>
  );
}

export function Cashier() {
  const me = useStaff(['cashier', 'admin']);
  const { money } = useApp();
  const [sid, setSid] = useState('');
  const [view, setView] = useState<SessionView | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => {
    if (sid) api.getSession(sid).then(setView);
  }, [sid]);
  useEffect(load, [load]);
  useEffect(() => (sid ? api.subscribe(sid, (e) => setView((v) => (v ? { ...v, statuses: { ...v.statuses, ...e.seats } } : v))) : undefined), [sid]);
  if (!me) return null;
  const total = view ? sel.reduce((a, s) => a + view.prices[view.hall.seats.find((x) => x.id === s)!.type], 0) : 0;
  return (
    <div className="page">
      <StaffNav me={me} />
      <h1>Касса</h1>
      <SessionPicker value={sid} onChange={(v) => { setSid(v); setSel([]); }} />
      {view && (
        <div style={{ height: 420, position: 'relative', display: 'flex', marginTop: 12 }}>
          <SeatMap hall={view.hall} statuses={view.statuses} selected={new Set(sel)} prices={view.prices} onSeat={(s) => setSel(sel.includes(s) ? sel.filter((x) => x !== s) : [...sel, s])} />
        </div>
      )}
      <div className="card row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
        <span style={{ flex: 1 }}>{sel.join(', ') || '—'} · {money(total)}</span>
        <label className="row small">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} /> Оплата получена кассиром
        </label>
        <button
          className="btn btn-primary"
          disabled={!sel.length || !confirmed}
          onClick={async () => {
            const r = await api.cashierSell(sid, sel, confirmed);
            if (isConflict(r)) setMsg(`Недоступны: ${r.unavailable.join(', ')}`);
            else {
              setMsg(`Продано: заказ ${r.id}`);
              window.open(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/order/${r.id}`, '_blank');
            }
            setSel([]);
            setConfirmed(false);
            load();
          }}
        >
          Продать
        </button>
      </div>
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}

export function Admin() {
  const me = useStaff(['admin']);
  const { money } = useApp();
  const [tab, setTab] = useState<'orders' | 'sessions' | 'hall' | 'audit'>('orders');
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [sid, setSid] = useState('');
  const [view, setView] = useState<SessionView | null>(null);
  const [blockSel, setBlockSel] = useState<string[]>([]);
  const [hall, setHall] = useState<HallGeometry | null>(null);
  const [hallMsg, setHallMsg] = useState('');
  const reload = useCallback(() => {
    api.adminOrders().then(setOrders).catch(() => undefined);
    api.adminAudit().then(setAudit).catch(() => undefined);
    if (sid) api.getSession(sid).then(setView);
  }, [sid]);
  useEffect(() => {
    if (me) reload();
  }, [me, reload]);
  useEffect(() => {
    if (tab === 'hall') api.adminHall('hall-3').then(setHall);
  }, [tab]);
  if (!me) return null;
  return (
    <div className="page">
      <StaffNav me={me} />
      <h1>Администрирование</h1>
      <div className="tabs">
        {(['orders', 'sessions', 'hall', 'audit'] as const).map((k) => (
          <button key={k} className="chip" aria-pressed={tab === k} onClick={() => setTab(k)}>
            {{ orders: 'Заказы и возвраты', sessions: 'Сеансы и блокировки', hall: 'Геометрия зала', audit: 'Журнал' }[k]}
          </button>
        ))}
      </div>
      {tab === 'orders' && (
        <table className="data">
          <thead>
            <tr><th>Заказ</th><th>Сеанс</th><th>Места</th><th>Сумма</th><th>Статус</th><th>Канал</th><th /></tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td><Link to={`/order/${o.id}`}>{o.id}</Link></td>
                <td className="tiny">{o.sessionId}</td>
                <td>{o.seats.join(', ')}</td>
                <td>{money(o.total)}</td>
                <td>{o.status}</td>
                <td>{o.channel}</td>
                <td>
                  {o.status === 'paid' && (
                    <button
                      className="btn btn-sm"
                      onClick={async () => {
                        const r = await api.adminRefund(o.id);
                        if (!r.ok) alert(`Возврат невозможен: ${r.status}`);
                        reload();
                      }}
                    >
                      Возврат
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {tab === 'sessions' && (
        <div className="stack">
          <SessionPicker value={sid} onChange={(v) => { setSid(v); setBlockSel([]); api.getSession(v).then(setView); }} />
          {view && (
            <div style={{ height: 380, position: 'relative', display: 'flex' }}>
              <SeatMap hall={view.hall} statuses={view.statuses} selected={new Set(blockSel)} prices={view.prices} allowAll onSeat={(s) => setBlockSel(blockSel.includes(s) ? blockSel.filter((x) => x !== s) : [...blockSel, s])} />
            </div>
          )}
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="btn btn-sm" disabled={!blockSel.length} onClick={async () => { await api.adminBlockSeats(sid, blockSel, true); setBlockSel([]); reload(); }}>Заблокировать</button>
            <button className="btn btn-sm" disabled={!blockSel.length} onClick={async () => { await api.adminBlockSeats(sid, blockSel, false); setBlockSel([]); reload(); }}>Разблокировать</button>
            <span className="spacer" />
            <button className="btn btn-sm" disabled={!sid} onClick={async () => { if (confirm('Отменить показ? Оплаченные заказы уйдут в возврат, билеты станут недействительны.')) { await api.adminCancelSession(sid); reload(); } }}>Отменить показ</button>
          </div>
        </div>
      )}
      {tab === 'hall' && hall && (
        <div className="stack">
          <p className="small muted">
            Версия {hall.version}. ID мест стабильны: проданные билеты привязаны к физическому креслу и не «переезжают» при редактировании. Сеансы с продажами остаются на своей версии зала.
          </p>
          <label className="row small">
            <input type="checkbox" checked={hall.calibrated} onChange={(e) => setHall({ ...hall, calibrated: e.target.checked })} /> Зал сверен с обмером и фотографиями (снимает пометку «примерный обзор»)
          </label>
          <div className="row small" style={{ flexWrap: 'wrap' }}>
            <span>Экран: ширина</span>
            <input className="input" style={{ width: 90 }} type="number" step="0.1" value={hall.screen.width} onChange={(e) => setHall({ ...hall, screen: { ...hall.screen, width: Number(e.target.value) } })} />
            <span>высота</span>
            <input className="input" style={{ width: 90 }} type="number" step="0.1" value={hall.screen.height} onChange={(e) => setHall({ ...hall, screen: { ...hall.screen, height: Number(e.target.value) } })} />
            <span>низ, м</span>
            <input className="input" style={{ width: 90 }} type="number" step="0.05" value={hall.screen.bottomY} onChange={(e) => setHall({ ...hall, screen: { ...hall.screen, bottomY: Number(e.target.value) } })} />
          </div>
          <div style={{ height: 300, position: 'relative', display: 'flex' }}>
            <SeatMap hall={hall} statuses={Object.fromEntries(hall.seats.map((s) => [s.id, s.disabled ? 'blocked' : 'free']))} selected={new Set()} prices={hall.basePrices} allowAll onSeat={(s) => setHall({ ...hall, seats: hall.seats.map((x) => (x.id === s ? { ...x, disabled: !x.disabled } : x)) })} />
          </div>
          <p className="tiny faint">Нажатие на место переключает «технически недоступно». Индивидуальные смещения кресел — в JSON ниже.</p>
          <details>
            <summary className="small">JSON геометрии</summary>
            <textarea className="input" style={{ width: '100%', height: 220, fontFamily: 'monospace', fontSize: 11 }} defaultValue={JSON.stringify(hall.seats.slice(0, 14), null, 1)} readOnly />
          </details>
          <button
            className="btn btn-primary"
            onClick={async () => {
              try {
                const h = await api.adminSaveHall(hall);
                setHall(h);
                setHallMsg(`Сохранено: версия ${h.version}`);
              } catch (e) {
                setHallMsg((e as Error).message);
              }
            }}
          >
            Сохранить новую версию
          </button>
          {hallMsg && <p className="small">{hallMsg}</p>}
        </div>
      )}
      {tab === 'audit' && (
        <table className="data">
          <thead><tr><th>Время</th><th>Кто</th><th>Действие</th><th>Детали</th></tr></thead>
          <tbody>
            {audit.map((a) => (
              <tr key={a.id}><td className="tiny">{new Date(a.at).toLocaleString('ru-RU')}</td><td>{a.actor}</td><td>{a.action}</td><td className="tiny">{a.details}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
