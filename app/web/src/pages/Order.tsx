import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { type OrderView, formatDate, formatTime } from '@shared';
import { api, type DemoPayOutcome } from '../api';
import { localOutbox } from '../api/local';
import { useApp } from '../lib/app';

function useOrder(id: string, poll = 0) {
  const [order, setOrder] = useState<OrderView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [offset, setOffset] = useState(0); // смещение часов клиента относительно сервера
  const load = useCallback(async () => {
    try {
      const o = await api.getOrder(id);
      setOffset(Date.parse(o.serverTime) - Date.now());
      setOrder(o);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    void load();
    if (!poll) return;
    const h = setInterval(load, poll);
    return () => clearInterval(h);
  }, [load, poll]);
  return { order, err, reload: load, offset, setOrder };
}

export function Checkout() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { t, lang, cfg, money } = useApp();
  const { order, err, reload, offset, setOrder } = useOrder(id, 5000);
  const [email, setEmail] = useState('');
  const [emailErr, setEmailErr] = useState(false);
  const [provider, setProvider] = useState<'demo' | 'freedompay'>('demo');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const h = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(h);
  }, []);
  useEffect(() => {
    if (order?.email && !email) setEmail(order.email);
  }, [order, email]);
  useEffect(() => {
    if (order?.status === 'paid') nav(`/order/${order.id}`, { replace: true });
  }, [order, nav]);

  if (err) return <div className="page checkout"><p className="empty">{t('error')}: {err}</p></div>;
  if (!order) return <div className="page checkout"><div className="skeleton" style={{ height: 320, marginTop: 20 }} /></div>;

  // обратный отсчёт по времени сервера; обновление страницы таймер не продлевает
  const left = order.holdExpiresAt ? Math.max(0, Date.parse(order.holdExpiresAt) - (now + offset)) : 0;
  const mm = Math.floor(left / 60000);
  const ss = Math.floor((left % 60000) / 1000);
  const expired = order.status === 'expired' || order.status === 'cancelled' || (order.holdExpiresAt && left <= 0);
  const providers = cfg.paymentProviders.length ? cfg.paymentProviders : [{ id: 'demo', label: 'pay_demo', enabled: true }];

  const pay = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const o = await api.setEmail(order.id, email);
      setOrder(o);
      const r = await api.startPayment(order.id, provider);
      if (/^https?:/.test(r.redirectUrl)) window.location.assign(r.redirectUrl);
      else nav(r.redirectUrl);
    } catch (e) {
      const m = (e as Error).message;
      if (m === 'email_invalid' || m === 'email_required') setEmailErr(true);
      else alert(`${t('error')}: ${m}`);
      void reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page checkout">
      <h1>{t('hold_title')}</h1>
      {expired ? (
        <div className="card stack">
          <p>{t('hold_expired')}</p>
          <Link className="btn btn-primary" to={`/session/${order.sessionId}`}>
            {t('choose_seat')}
          </Link>
        </div>
      ) : (
        <>
          <span className={`timer ${left < 120000 ? 'low' : ''}`} role="timer" aria-live="off" data-testid="hold-timer">
            {t('hold_left', { time: `${mm}:${String(ss).padStart(2, '0')}` })}
          </span>
          <div className="card" style={{ marginTop: 16 }}>
            <div className="line">
              <b>{order.film.title[lang]}</b>
              <span className="muted">{order.film.age}</span>
            </div>
            <div className="line small">
              <span>{formatDate(order.session.startsAt, cfg.timeZone, lang === 'kk' ? 'kk-KZ' : 'ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}, {formatTime(order.session.startsAt, cfg.timeZone)}</span>
              <span>{order.hallName}</span>
            </div>
            <div className="line small muted">{cfg.address}</div>
            {order.items.map((i) => (
              <div className="line small" key={i.seatId}>
                <span>
                  {t('row_seat_long', { row: i.row, n: i.number })} · {i.type === 'recliner' ? t('type_recliner') : t('type_standard')}
                </span>
                <span>{money(i.price)}</span>
              </div>
            ))}
            <div className="line">
              <b>{t('order_total')}</b>
              <b data-testid="order-total">{money(order.total)}</b>
            </div>
          </div>
          <p className="tiny muted">{t(cfg.refundPolicy)}</p>
          <div className="field" style={{ marginTop: 14 }}>
            <label htmlFor="email">{t('email_for_tickets')}</label>
            <input
              id="email"
              className="input"
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              aria-invalid={emailErr}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailErr(false);
              }}
            />
            {emailErr && <span className="tiny" style={{ color: 'var(--danger)' }}>{t('email_invalid')}</span>}
          </div>
          <div className="field">
            <label>{t('pay_method')}</label>
            {providers.map((p) => (
              <label key={p.id} className="radio" aria-disabled={!p.enabled}>
                <input type="radio" name="prov" disabled={!p.enabled} checked={provider === p.id} onChange={() => setProvider(p.id as 'demo' | 'freedompay')} />
                <span>
                  {t(p.label)}
                  {!p.enabled && p.reason && <span className="tiny faint"> — {t('pay_disabled', { reason: p.reason })}</span>}
                </span>
              </label>
            ))}
          </div>
          <button className="btn btn-primary btn-block" onClick={pay} disabled={busy || !email} data-testid="pay-btn">
            {t('pay', { sum: money(order.total) })}
          </button>
          <div className="row" style={{ marginTop: 10 }}>
            <Link className="btn btn-ghost btn-sm" to={`/session/${order.sessionId}`}>
              {t('back')}
            </Link>
            <span className="spacer" />
            <button
              className="btn btn-ghost btn-sm"
              onClick={async () => {
                await api.releaseHold(order.id);
                nav(`/session/${order.sessionId}`);
              }}
            >
              {t('release_hold')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Серверный симулятор платёжной страницы. Только local/sandbox. */
export function DemoPay() {
  const { attemptId = '' } = useParams();
  const nav = useNavigate();
  const { t, cfg } = useApp();
  const [busy, setBusy] = useState(false);
  if (cfg.environment === 'live') return <div className="page"><p className="empty">404</p></div>;
  const act = async (o: DemoPayOutcome) => {
    setBusy(true);
    try {
      const r = await api.demoPaymentAction(attemptId, o);
      // возврат браузера на success URL — сам по себе оплату не подтверждает
      nav(`/order/${r.orderId}?return=1`, { replace: true });
    } catch (e) {
      alert((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="page checkout">
      <div className="card demo-pay stack" style={{ marginTop: 20 }}>
        <span className="badge demo">Демо · деньги не списываются</span>
        <h1 style={{ margin: 0 }}>Тестовая платёжная страница</h1>
        <p className="small muted">Симулятор провайдера. Проходит через те же правила заказа, что и внешний провайдер: подпись уведомления, сумма, валюта, идемпотентность. Платёж {attemptId}.</p>
        <button className="btn btn-accent" disabled={busy} onClick={() => act('success')} data-testid="demo-success">Успешная оплата</button>
        <button className="btn" disabled={busy} onClick={() => act('decline')} data-testid="demo-decline">Отказ банка</button>
        <button className="btn" disabled={busy} onClick={() => act('delay')}>Задержка уведомления (8 с)</button>
        <button className="btn" disabled={busy} onClick={() => act('duplicate_notify')}>Успех + повтор уведомления</button>
        <button className="btn" disabled={busy} onClick={() => act('bad_signature')}>Поддельное уведомление (неверная подпись)</button>
        <button className="btn" disabled={busy} onClick={() => act('late_success')}>Поздний платёж: место уже перекупили</button>
        <span className="tiny faint">{t('demo_note')}</span>
      </div>
    </div>
  );
}

export function OrderPage() {
  const { id = '' } = useParams();
  const [sp] = useSearchParams();
  const { t, lang, cfg, money } = useApp();
  const [checked, setChecked] = useState(false);
  const { order, err, reload, setOrder } = useOrder(id, 3000);
  const [mailNote, setMailNote] = useState<string | null>(null);
  useEffect(() => {
    // страница проверки после возврата: сверяем статус серверным запросом
    if (sp.get('return') && !checked) {
      setChecked(true);
      api.confirmReturn(id).then(setOrder).catch(() => undefined);
    }
  }, [sp, checked, id, setOrder]);
  if (err) return <div className="page checkout"><p className="empty">{t('error')}: {err}</p></div>;
  if (!order) return <div className="page checkout"><p className="empty">{t('checking_payment')}</p></div>;
  const pending = order.status === 'pending_payment' || order.status === 'held';
  return (
    <div className="page checkout">
      <h1>{order.status === 'paid' ? t('your_tickets') : t('checking_payment')}</h1>
      {order.status === 'paid' && (
        <p className="row">
          <span className="badge ok">{t('paid')}</span>
          {order.demo && <span className="badge demo">{t('demo_ticket')} · деньги не списывались</span>}
        </p>
      )}
      {pending && (
        <div className="card stack" data-testid="order-pending">
          <p>{order.payment?.status === 'failed' ? t('payment_failed') : t('payment_pending')}</p>
          {order.payment?.status === 'failed' && (
            <Link className="btn btn-primary" to={`/checkout/${order.id}`}>
              {t('retry')}
            </Link>
          )}
          <button className="btn btn-ghost btn-sm" onClick={() => api.confirmReturn(order.id).then(setOrder)}>
            {t('checking_payment')}
          </button>
        </div>
      )}
      {(order.status === 'refund_pending' || order.status === 'needs_review') && (
        <div className="card" data-testid="order-review">
          <p>{t('payment_review')}</p>
          <span className="badge">статус возврата: ожидает подтверждения</span>
        </div>
      )}
      {order.status === 'refunded' && <div className="card"><p>Возврат подтверждён платёжной системой.</p></div>}
      {(order.status === 'expired' || order.status === 'cancelled') && (
        <div className="card">
          <p>{t('hold_expired')}</p>
        </div>
      )}
      {order.status === 'paid' && (
        <>
          <div className="stack" style={{ marginTop: 12 }}>
            {order.tickets.map((tk) => (
              <TicketCard key={tk.id} order={order} ticketId={tk.id} />
            ))}
          </div>
          <div className="row" style={{ marginTop: 16, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={() => import('../components/ticketPdf').then((m) => m.ticketsPdf(order, cfg, lang))} data-testid="pdf-btn">
              {t('download_pdf')}
            </button>
            <button
              className="btn"
              onClick={async () => {
                const r = await api.sendTicketsEmail(order.id);
                setMailNote(r.previewUrl ?? null);
                void reload();
              }}
            >
              {t('email_sent').split(' ')[0]} email
            </button>
            {mailNote && (
              <Link className="small" to={mailNote.startsWith('/') ? mailNote : '/mail'}>
                {t('email_sent')} →
              </Link>
            )}
          </div>
          <p className="tiny muted" style={{ marginTop: 12 }}>
            {order.email} · {money(order.total)} · {cfg.address}
          </p>
        </>
      )}
    </div>
  );
}

function TicketCard({ order, ticketId }: { order: OrderView; ticketId: string }) {
  const { t, lang, cfg } = useApp();
  const tk = order.tickets.find((x) => x.id === ticketId)!;
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(tk.token, { margin: 1, width: 320, errorCorrectionLevel: 'M' }).then(setSrc);
  }, [tk.token]);
  return (
    <div className="ticket" data-testid="ticket">
      <div>
        <div className="row">
          <span className="kicker">{t('ticket')}</span>
          {tk.demo && <span className="badge demo">{t('demo_ticket')}</span>}
          {tk.status === 'used' && <span className="badge">{t('ticket_used')}</span>}
          {tk.status === 'refunded' && <span className="badge">{t('ticket_refunded')}</span>}
        </div>
        <h3 style={{ margin: '6px 0 2px' }}>{order.film.title[lang]}</h3>
        <div className="small">{t('row_seat_long', { row: tk.row, n: tk.number })}</div>
        <div className="small muted">
          {formatDate(order.session.startsAt, cfg.timeZone)}, {formatTime(order.session.startsAt, cfg.timeZone)} · {order.hallName}
        </div>
        <div className="tiny faint">{cfg.address}</div>
        <div className="tiny faint" style={{ marginTop: 6, fontFamily: 'monospace' }} data-testid="ticket-code">
          {tk.token}
        </div>
      </div>
      <div className="qr">{src && <img src={src} alt={`QR ${tk.row}${tk.number}`} />}</div>
    </div>
  );
}

export function MyTickets() {
  const { t, lang, cfg, money } = useApp();
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  useEffect(() => {
    api.myOrders().then(setOrders).catch(() => setOrders([]));
  }, []);
  return (
    <div className="page checkout">
      <h1>{t('nav_tickets')}</h1>
      {!orders && <div className="skeleton" style={{ height: 120 }} />}
      {orders?.length === 0 && <p className="empty">{t('no_tickets')}</p>}
      <div className="stack">
        {orders?.map((o) => (
          <Link key={o.id} to={o.status === 'held' || o.status === 'pending_payment' ? `/checkout/${o.id}` : `/order/${o.id}`} className="card" style={{ textDecoration: 'none' }}>
            <div className="row">
              <b style={{ flex: 1 }}>{o.film.title[lang]}</b>
              <span className="badge">{o.status}</span>
            </div>
            <div className="small muted">
              {formatDate(o.session.startsAt, cfg.timeZone)} {formatTime(o.session.startsAt, cfg.timeZone)} · {o.items.map((i) => `${i.row}${i.number}`).join(', ')} · {money(o.total)}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

/** Локальный почтовый ящик (статическая версия). В серверном режиме письма — в Mailpit: http://localhost:8025 */
export function MailBox() {
  const [mails, setMails] = useState<Awaited<ReturnType<typeof localOutbox>>>([]);
  useEffect(() => {
    localOutbox().then(setMails);
  }, []);
  const ref = { current: mails };
  return (
    <div className="page checkout">
      <h1>Почта (демо)</h1>
      <p className="small muted">В серверной версии письма уходят по SMTP в Mailpit (http://localhost:8025).</p>
      {ref.current.length === 0 && <p className="empty">Писем нет</p>}
      <div className="stack">
        {ref.current.map((m) => (
          <div key={m.id} className="card">
            <div className="small muted">
              {new Date(m.at).toLocaleString('ru-RU')} → {m.to}
            </div>
            <b>{m.subject}</b>
            <p className="small">{m.text}</p>
            <Link className="small" to={`/order/${m.orderId}`}>
              Открыть заказ →
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}
