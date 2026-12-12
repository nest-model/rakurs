// Локальный «сервер» в браузере для статического хостинга (GitHub Pages) и офлайн-демо.
// Повторяет правила серверной версии: атомарные удержания на 10 минут, idempotent-уведомления,
// атомарное погашение билетов. Синхронизация вкладок одного браузера — Web Locks + BroadcastChannel.
// Ограничение: другой браузер/устройство не видит эти продажи — для этого нужен сервер (папка server).
import {
  CONTROL_SOLD,
  DEFAULT_CONFIG,
  DEMO_FILMS,
  DEMO_HALLS,
  HallGeometry,
  InventoryEvent,
  OrderView,
  PublicConfig,
  ScanResult,
  SeatStatus,
  SessionDef,
  SessionView,
  TicketView,
  demoSoldFor,
  generateSchedule,
  isControlSession,
} from '@shared';
import type { AdminOrderRow, Api, AuditEntry, DemoPayOutcome, StaffUser } from './types';

const KEY = 'rakurs.db.v4';
const OWNER_KEY = 'rakurs.owner';
const STAFF_KEY = 'rakurs.staff.session';
const DEMO_SECRET = 'local-demo-signing-key'; // только для симулятора; боевые ключи — только на сервере

interface InvSeat {
  s: SeatStatus;
  order?: string;
  ticket?: string;
}
interface Inventory {
  version: number;
  hallVersion: number;
  seats: Record<string, InvSeat>;
}
interface LOrder {
  id: string;
  sessionId: string;
  ownerId: string;
  accessToken: string;
  status: OrderView['status'];
  seatIds: string[];
  prices: Record<string, number>;
  total: number;
  email?: string;
  holdExpiresAt?: string;
  createdAt: string;
  channel: AdminOrderRow['channel'];
  paymentId?: string;
  reviewNote?: string;
}
interface LTicket {
  id: string;
  orderId: string;
  sessionId: string;
  seatId: string;
  token: string;
  status: TicketView['status'];
  usedAt?: string;
}
interface LPayment {
  id: string;
  orderId: string;
  provider: 'demo';
  amount: number;
  currency: string;
  status: 'created' | 'pending' | 'succeeded' | 'failed' | 'refund_pending' | 'refunded';
  /** Состояние у «провайдера» (симулятор), для сверки статусным запросом. */
  providerState: 'created' | 'success' | 'failed';
  providerDueAt?: string;
  expiresAt: string;
  processed: string[]; // id обработанных уведомлений
  lastResponse?: string;
  refundDueAt?: string;
}
interface Mail {
  id: string;
  orderId: string;
  to: string;
  subject: string;
  text: string;
  at: string;
}
interface DB {
  schema: 3;
  sessions: SessionDef[];
  halls: Record<string, HallGeometry[]>; // версии зала
  inventory: Record<string, Inventory>;
  orders: Record<string, LOrder>;
  tickets: Record<string, LTicket>;
  payments: Record<string, LPayment>;
  audit: AuditEntry[];
  outbox: Mail[];
  canceled: string[];
  demoClock: boolean; // демо: считать, что допуск на сеанс открыт
}

const nowIso = () => new Date().toISOString();

function rid(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (const b of a) s += alphabet[b & 31];
  return s;
}

function owner() {
  // вкладка может представлять другого покупателя (автотесты конкуренции): sessionStorage важнее
  const tabOwner = sessionStorage.getItem(OWNER_KEY);
  if (tabOwner) return tabOwner;
  let o = localStorage.getItem(OWNER_KEY);
  if (!o) {
    o = rid(12);
    localStorage.setItem(OWNER_KEY, o);
  }
  return o;
}

async function hmac(data: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(DEMO_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Хранилище — IndexedDB: транзакции согласованы между вкладками (localStorage синхронизируется асинхронно
// и под одновременной нагрузкой давал две брони на одно место).
let idbPromise: Promise<IDBDatabase> | null = null;
function idb(): Promise<IDBDatabase> {
  if (!idbPromise)
    idbPromise = new Promise((res, rej) => {
      const r = indexedDB.open('rakurs-demo', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  return idbPromise;
}
async function load(): Promise<DB | null> {
  const d = await idb();
  return new Promise((res, rej) => {
    const q = d.transaction('kv', 'readonly').objectStore('kv').get(KEY);
    q.onsuccess = () => res((q.result as DB | undefined) ?? null);
    q.onerror = () => rej(q.error);
  });
}
async function save(db: DB): Promise<void> {
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction('kv', 'readwrite');
    t.objectStore('kv').put(db, KEY);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}

function fresh(): DB {
  const halls: Record<string, HallGeometry[]> = {};
  for (const h of DEMO_HALLS()) halls[h.hallId] = [h];
  return {
    schema: 3,
    sessions: generateSchedule(new Date()),
    halls,
    inventory: {},
    orders: {},
    tickets: {},
    payments: {},
    audit: [],
    outbox: [],
    canceled: [],
    demoClock: true,
  };
}

/** Дополняем расписание будущими днями, сохраняя существующие сеансы. */
function extendSchedule(db: DB) {
  const known = new Set(db.sessions.map((s) => s.id));
  for (const s of generateSchedule(new Date())) if (!known.has(s.id)) db.sessions.push(s);
  db.sessions.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('rakurs-inventory') : null;
const localListeners = new Set<(e: InventoryEvent) => void>();

function emit(e: InventoryEvent) {
  for (const l of localListeners) l(e);
  channel?.postMessage(e);
}

async function withLock<T>(fn: (db: DB) => T | Promise<T>): Promise<T> {
  const run = async () => {
    const db = (await load()) ?? fresh();
    const events: InventoryEvent[] = [];
    (db as DB & { __events?: InventoryEvent[] }).__events = events;
    sweep(db);
    const result = await fn(db);
    delete (db as DB & { __events?: InventoryEvent[] }).__events;
    await save(db); // запись завершена до снятия блокировки
    for (const e of events) emit(e);
    return result;
  };
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request('rakurs-db', run) as Promise<T>;
  return run();
}

function pushEvent(db: DB, sessionId: string, seats: Record<string, SeatStatus>) {
  const inv = db.inventory[sessionId];
  inv.version++;
  (db as DB & { __events?: InventoryEvent[] }).__events?.push({ sessionId, version: inv.version, seats });
}

function audit(db: DB, actor: string, action: string, details: string) {
  db.audit.unshift({ id: rid(8), at: nowIso(), actor, action, details });
  db.audit = db.audit.slice(0, 500);
}

function hallFor(db: DB, s: SessionDef, version?: number) {
  const versions = db.halls[s.hallId];
  return version ? versions.find((h) => h.version === version) ?? versions[versions.length - 1] : versions[versions.length - 1];
}

function inv(db: DB, sessionId: string): Inventory {
  let i = db.inventory[sessionId];
  if (i) return i;
  const s = db.sessions.find((x) => x.id === sessionId);
  if (!s) throw new Error('session_not_found');
  const hall = hallFor(db, s);
  i = { version: 1, hallVersion: hall.version, seats: {} };
  for (const seat of hall.seats) i.seats[seat.id] = { s: seat.disabled ? 'blocked' : 'free' };
  db.inventory[sessionId] = i;
  // Демо-продажи создаются через модель заказов, а не прямой записью статуса.
  const sold = isControlSession(s) ? CONTROL_SOLD : demoSoldFor(s, hall.seats.map((x) => x.id));
  const prices = priceTable(db, s);
  for (const id of sold) {
    const seat = hall.seats.find((x) => x.id === id)!;
    const orderId = `D-${s.id}-${id}`;
    const ticketId = rid(10);
    db.orders[orderId] = {
      id: orderId,
      sessionId,
      ownerId: 'demo-seed',
      accessToken: rid(16),
      status: 'paid',
      seatIds: [id],
      prices: { [id]: prices[seat.type] },
      total: prices[seat.type],
      createdAt: nowIso(),
      channel: 'demo-seed',
    };
    db.tickets[ticketId] = { id: ticketId, orderId, sessionId, seatId: id, token: `RKSD.${rid(20)}`, status: 'valid' };
    i.seats[id] = { s: 'sold', order: orderId, ticket: ticketId };
  }
  return i;
}

function priceTable(db: DB, s: SessionDef) {
  const h = hallFor(db, s);
  return { standard: s.priceOverrides?.standard ?? h.basePrices.standard, recliner: s.priceOverrides?.recliner ?? h.basePrices.recliner };
}

/** Обработка просроченных удержаний и отложенных событий симулятора (при обращении + по таймеру). */
function sweep(db: DB) {
  const now = Date.now();
  for (const o of Object.values(db.orders)) {
    if ((o.status === 'held' || o.status === 'pending_payment') && o.holdExpiresAt && Date.parse(o.holdExpiresAt) <= now) {
      // если по платежу есть подтверждённый успех у провайдера — сначала сверка
      const p = o.paymentId ? db.payments[o.paymentId] : undefined;
      if (p && p.providerState === 'success' && p.status !== 'succeeded') continue;
      releaseOrderSeats(db, o);
      o.status = 'expired';
      audit(db, 'system', 'hold_expired', `${o.id} ${o.seatIds.join(',')}`);
    }
  }
  for (const p of Object.values(db.payments)) {
    if (p.providerDueAt && Date.parse(p.providerDueAt) <= now && p.providerState === 'created') {
      p.providerState = 'success';
      p.providerDueAt = undefined;
    }
    if (p.status === 'refund_pending' && p.refundDueAt && Date.parse(p.refundDueAt) <= now) {
      p.status = 'refunded';
      const o = db.orders[p.orderId];
      if (o && o.status === 'refund_pending') o.status = 'refunded';
      audit(db, 'provider', 'refund_confirmed', p.id);
    }
  }
}

function releaseOrderSeats(db: DB, o: LOrder) {
  const i = db.inventory[o.sessionId];
  if (!i) return;
  const changed: Record<string, SeatStatus> = {};
  for (const id of o.seatIds) {
    const st = i.seats[id];
    if (st && st.order === o.id && st.s === 'held') {
      i.seats[id] = { s: 'free' };
      changed[id] = 'free';
    }
  }
  if (Object.keys(changed).length) pushEvent(db, o.sessionId, changed);
}

function sessionStarted(s: SessionDef) {
  return Date.parse(s.startsAt) <= Date.now();
}

function orderView(db: DB, o: LOrder, withSecret: boolean): OrderView {
  const s = db.sessions.find((x) => x.id === o.sessionId)!;
  const film = DEMO_FILMS.find((f) => f.id === s.filmId)!;
  const hall = hallFor(db, s, db.inventory[s.id]?.hallVersion);
  const p = o.paymentId ? db.payments[o.paymentId] : undefined;
  return {
    id: o.id,
    sessionId: o.sessionId,
    status: o.status,
    items: o.seatIds.map((id) => {
      const seat = hall.seats.find((x) => x.id === id)!;
      return { seatId: id, row: seat.row, number: seat.number, type: seat.type, price: o.prices[id] };
    }),
    total: o.total,
    currency: DEFAULT_CONFIG.currency,
    email: o.email,
    holdExpiresAt: o.holdExpiresAt,
    serverTime: nowIso(),
    tickets: Object.values(db.tickets)
      .filter((t) => t.orderId === o.id)
      .map((t) => {
        const seat = hall.seats.find((x) => x.id === t.seatId)!;
        return { id: t.id, seatId: t.seatId, row: seat.row, number: seat.number, token: t.token, status: t.status, usedAt: t.usedAt, demo: true };
      })
      .sort((a, b) => a.row.localeCompare(b.row) || a.number - b.number),
    film,
    session: s,
    hallName: hall.name,
    payment: p ? { id: p.id, provider: p.provider, status: p.status } : undefined,
    demo: true,
    accessToken: withSecret ? o.accessToken : undefined,
  };
}

function canAccess(o: LOrder) {
  if (o.ownerId === owner()) return true;
  const links = JSON.parse(localStorage.getItem('rakurs.orderLinks') || '{}') as Record<string, string>;
  return links[o.id] === o.accessToken;
}

function issueTickets(db: DB, o: LOrder) {
  const i = inv(db, o.sessionId);
  const changed: Record<string, SeatStatus> = {};
  for (const id of o.seatIds) {
    const t: LTicket = { id: rid(10), orderId: o.id, sessionId: o.sessionId, seatId: id, token: `RKSD.${rid(20)}`, status: 'valid' };
    db.tickets[t.id] = t;
    i.seats[id] = { s: 'sold', order: o.id, ticket: t.id };
    changed[id] = 'sold';
  }
  o.status = 'paid';
  o.holdExpiresAt = undefined;
  pushEvent(db, o.sessionId, changed);
  queueMail(db, o);
}

function queueMail(db: DB, o: LOrder) {
  if (!o.email) return;
  const s = db.sessions.find((x) => x.id === o.sessionId)!;
  const film = DEMO_FILMS.find((f) => f.id === s.filmId)!;
  db.outbox.unshift({
    id: rid(8),
    orderId: o.id,
    to: o.email,
    subject: `[ДЕМО] Билеты: ${film.title.ru}`,
    text: `Заказ ${o.id}. Места: ${o.seatIds.join(', ')}. Это демонстрационные билеты, деньги не списывались.`,
    at: nowIso(),
  });
}

/** Обработка уведомления провайдера (симулятор): подпись, заказ, сумма, валюта, идемпотентность. */
async function processNotification(db: DB, n: { id: string; paymentId: string; orderId: string; amount: number; currency: string; result: 'success' | 'failed' }, sig: string) {
  const expected = await hmac(`${n.id};${n.paymentId};${n.orderId};${n.amount};${n.currency};${n.result}`);
  if (sig !== expected) {
    audit(db, 'provider', 'notify_bad_signature', n.paymentId);
    return 'error';
  }
  const p = db.payments[n.paymentId];
  if (!p || p.orderId !== n.orderId || p.amount !== n.amount || p.currency !== n.currency) {
    audit(db, 'provider', 'notify_mismatch', n.paymentId);
    return 'error';
  }
  if (p.processed.includes(n.id) && p.lastResponse) return p.lastResponse; // повтор: тот же ответ, без дублей
  p.processed.push(n.id);
  const o = db.orders[p.orderId];
  let resp = 'ok';
  if (n.result === 'failed') {
    p.status = 'failed';
    if (o.status === 'pending_payment') o.status = 'held';
    audit(db, 'provider', 'payment_failed', p.id);
  } else if (p.status === 'succeeded' || o.status === 'paid') {
    resp = 'ok';
  } else {
    p.status = 'succeeded';
    const i = inv(db, o.sessionId);
    const stillMine = o.seatIds.every((id) => i.seats[id]?.s === 'held' && i.seats[id]?.order === o.id);
    const free = o.seatIds.every((id) => i.seats[id]?.s === 'free');
    if (stillMine || free) {
      issueTickets(db, o);
      audit(db, 'provider', 'payment_succeeded', `${p.id} → ${o.id}`);
    } else {
      // поздний платёж, места уже недоступны: второй билет не выпускаем
      o.status = 'refund_pending';
      o.reviewNote = 'late_payment_seats_unavailable';
      p.status = 'refund_pending';
      p.refundDueAt = new Date(Date.now() + 6000).toISOString();
      resp = 'rejected';
      audit(db, 'provider', 'late_payment_refund', `${p.id} ${o.id}`);
    }
  }
  p.lastResponse = resp;
  return resp;
}

export function createLocalApi(): Api {
  // фоновая обработка (аналог воркера): просрочки, отложенные статусы
  if (typeof window !== 'undefined') {
    setInterval(() => {
      void withLock(() => undefined);
    }, 5000);
  }
  const staff = (): StaffUser | null => {
    try {
      return JSON.parse(sessionStorage.getItem(STAFF_KEY) || 'null');
    } catch {
      return null;
    }
  };
  const requireRole = (...roles: StaffUser['role'][]) => {
    const u = staff();
    if (!u || !roles.includes(u.role)) throw new Error('forbidden');
    return u;
  };

  const api: Api = {
    mode: 'local',
    async getConfig(): Promise<PublicConfig> {
      return {
        ...DEFAULT_CONFIG,
        environment: 'local',
        paymentProviders: [
          { id: 'demo', label: 'pay_demo', enabled: true },
          { id: 'freedompay', label: 'pay_freedom', enabled: false, reason: 'нужен сервер и ключи магазина' },
        ],
      };
    },
    async listFilms() {
      return DEMO_FILMS;
    },
    async listSessions() {
      return withLock((db) => {
        extendSchedule(db);
        return db.sessions.filter((s) => !db.canceled.includes(s.id));
      });
    },
    async getSession(id) {
      return withLock((db): SessionView => {
        const s = db.sessions.find((x) => x.id === id);
        if (!s) throw new Error('session_not_found');
        const i = inv(db, id);
        const statuses: Record<string, SeatStatus> = {};
        for (const [k, v] of Object.entries(i.seats)) statuses[k] = db.canceled.includes(id) ? 'blocked' : v.s;
        return {
          session: s,
          film: DEMO_FILMS.find((f) => f.id === s.filmId)!,
          hall: hallFor(db, s, i.hallVersion),
          prices: priceTable(db, s),
          statuses,
          version: i.version,
          serverTime: nowIso(),
          mode: 'local',
        };
      });
    },
    subscribe(sessionId, cb, onState) {
      const h = (e: InventoryEvent) => e.sessionId === sessionId && cb(e);
      localListeners.add(h);
      const ch = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('rakurs-inventory') : null;
      if (ch) ch.onmessage = (m) => h(m.data as InventoryEvent);
      onState?.(ch ? 'live' : 'polling');
      return () => {
        localListeners.delete(h);
        ch?.close();
      };
    },
    async createHold(sessionId, seatIds) {
      return withLock((db) => {
        const s = db.sessions.find((x) => x.id === sessionId);
        if (!s || db.canceled.includes(sessionId) || sessionStarted(s)) return { error: 'seats_unavailable' as const, unavailable: seatIds };
        const ids = [...new Set(seatIds)].sort(); // стабильный порядок
        if (ids.length === 0 || ids.length > 10) throw new Error('bad_request');
        const i = inv(db, sessionId);
        const me = owner();
        // повторное нажатие: уже есть мой активный заказ на ровно эти места — возвращаем его
        const existing = Object.values(db.orders).find(
          (o) => o.ownerId === me && o.sessionId === sessionId && (o.status === 'held' || o.status === 'pending_payment') && o.seatIds.slice().sort().join() === ids.join(),
        );
        if (existing) return { order: orderView(db, existing, true) };
        const unavailable = ids.filter((id) => i.seats[id]?.s !== 'free');
        if (unavailable.length) return { error: 'seats_unavailable' as const, unavailable };
        // у покупателя одна активная бронь на сеанс: старую снимаем
        for (const o of Object.values(db.orders)) {
          if (o.ownerId === me && o.sessionId === sessionId && o.status === 'held') {
            releaseOrderSeats(db, o);
            o.status = 'cancelled';
          }
        }
        const prices = priceTable(db, s);
        const hall = hallFor(db, s, i.hallVersion);
        const order: LOrder = {
          id: `R-${rid(8)}`,
          sessionId,
          ownerId: me,
          accessToken: rid(24),
          status: 'held',
          seatIds: ids,
          prices: Object.fromEntries(ids.map((id) => [id, prices[hall.seats.find((x) => x.id === id)!.type]])),
          total: 0,
          holdExpiresAt: new Date(Date.now() + DEFAULT_CONFIG.holdMinutes * 60000).toISOString(),
          createdAt: nowIso(),
          channel: 'web',
        };
        order.total = Object.values(order.prices).reduce((a, b) => a + b, 0);
        db.orders[order.id] = order;
        const changed: Record<string, SeatStatus> = {};
        for (const id of ids) {
          i.seats[id] = { s: 'held', order: order.id };
          changed[id] = 'held';
        }
        pushEvent(db, sessionId, changed);
        audit(db, 'web', 'hold_created', `${order.id} ${ids.join(',')}`);
        return { order: orderView(db, order, true) };
      });
    },
    async getOrder(id) {
      return withLock((db) => {
        const o = db.orders[id];
        if (!o || !canAccess(o)) throw new Error('not_found');
        return orderView(db, o, o.ownerId === owner());
      });
    },
    async findActiveOrder(sessionId) {
      return withLock((db) => {
        const me = owner();
        const o = Object.values(db.orders).find((x) => x.ownerId === me && (x.status === 'held' || x.status === 'pending_payment') && (!sessionId || x.sessionId === sessionId));
        return o ? orderView(db, o, true) : null;
      });
    },
    async releaseHold(orderId) {
      await withLock((db) => {
        const o = db.orders[orderId];
        if (!o || o.ownerId !== owner()) throw new Error('not_found');
        if (o.status !== 'held') return;
        releaseOrderSeats(db, o);
        o.status = 'cancelled';
        audit(db, 'web', 'hold_released', o.id);
      });
    },
    async setEmail(orderId, email) {
      return withLock((db) => {
        const o = db.orders[orderId];
        if (!o || o.ownerId !== owner()) throw new Error('not_found');
        if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/.test(email)) throw new Error('email_invalid');
        o.email = email.trim().toLowerCase();
        return orderView(db, o, true);
      });
    },
    async startPayment(orderId, provider) {
      return withLock((db) => {
        const o = db.orders[orderId];
        if (!o || o.ownerId !== owner()) throw new Error('not_found');
        if (provider !== 'demo') throw new Error('provider_disabled');
        if (o.status !== 'held' && o.status !== 'pending_payment') throw new Error('order_not_payable');
        if (!o.email) throw new Error('email_required');
        // повторное нажатие не создаёт дубль
        const cur = o.paymentId ? db.payments[o.paymentId] : undefined;
        if (cur && (cur.status === 'created' || cur.status === 'pending')) return { redirectUrl: `/pay/demo/${cur.id}` };
        const p: LPayment = {
          id: `P-${rid(8)}`,
          orderId,
          provider: 'demo',
          amount: o.total,
          currency: DEFAULT_CONFIG.currency,
          status: 'created',
          providerState: 'created',
          expiresAt: o.holdExpiresAt!, // срок платежа = срок резерва
          processed: [],
        };
        db.payments[p.id] = p;
        o.paymentId = p.id;
        o.status = 'pending_payment';
        audit(db, 'web', 'payment_created', `${p.id} ${o.id}`);
        return { redirectUrl: `/pay/demo/${p.id}` };
      });
    },
    async demoPaymentAction(attemptId, outcome: DemoPayOutcome) {
      const prep = await withLock((db) => {
        const p = db.payments[attemptId];
        if (!p) throw new Error('not_found');
        const o = db.orders[p.orderId];
        if (outcome === 'late_success') {
          // симуляция: резерв истёк, место перекупили, затем пришёл успешный платёж
          releaseOrderSeats(db, o);
          o.status = 'expired';
          const i = inv(db, o.sessionId);
          const victim = o.seatIds[0];
          const fakeOrder = `D-late-${rid(5)}`;
          db.orders[fakeOrder] = { ...o, id: fakeOrder, ownerId: 'other-buyer', status: 'paid', seatIds: [victim], channel: 'web', paymentId: undefined };
          const t = { id: rid(10), orderId: fakeOrder, sessionId: o.sessionId, seatId: victim, token: `RKSD.${rid(20)}`, status: 'valid' as const };
          db.tickets[t.id] = t;
          i.seats[victim] = { s: 'sold', order: fakeOrder, ticket: t.id };
          pushEvent(db, o.sessionId, { [victim]: 'sold' });
        }
        if (outcome === 'success' || outcome === 'duplicate_notify' || outcome === 'late_success') p.providerState = 'success';
        if (outcome === 'decline') p.providerState = 'failed';
        if (outcome === 'delay') {
          p.status = 'pending';
          p.providerDueAt = new Date(Date.now() + 8000).toISOString();
        }
        return { p: { ...p }, orderId: o.id };
      });
      const notify = async (result: 'success' | 'failed', forge = false) => {
        const n = { id: `N-${attemptId}-${result}`, paymentId: attemptId, orderId: prep.orderId, amount: prep.p.amount, currency: prep.p.currency, result };
        const sig = forge ? 'deadbeef' : await hmac(`${n.id};${n.paymentId};${n.orderId};${n.amount};${n.currency};${n.result}`);
        return withLock((db) => processNotification(db, n, sig));
      };
      if (outcome === 'success' || outcome === 'late_success') await notify('success');
      if (outcome === 'decline') await notify('failed');
      if (outcome === 'duplicate_notify') {
        await notify('success');
        await notify('success');
      }
      if (outcome === 'bad_signature') await notify('success', true);
      return { orderId: prep.orderId };
    },
    /** Возврат браузера: сам переход не подтверждает оплату — делаем сверку статусным запросом. */
    async confirmReturn(orderId) {
      const st = await withLock((db) => {
        const o = db.orders[orderId];
        if (!o || !canAccess(o)) throw new Error('not_found');
        const p = o.paymentId ? db.payments[o.paymentId] : undefined;
        return p && p.providerState === 'success' && p.status !== 'succeeded' && p.status !== 'refund_pending' && p.status !== 'refunded' ? { ...p } : null;
      });
      if (st) {
        const n = { id: `S-${st.id}`, paymentId: st.id, orderId, amount: st.amount, currency: st.currency, result: 'success' as const };
        const sig = await hmac(`${n.id};${n.paymentId};${n.orderId};${n.amount};${n.currency};${n.result}`);
        await withLock((db) => processNotification(db, n, sig));
      }
      return api.getOrder(orderId);
    },
    async myOrders() {
      return withLock((db) => {
        const me = owner();
        return Object.values(db.orders)
          .filter((o) => o.ownerId === me && ['paid', 'refund_pending', 'refunded', 'needs_review', 'held', 'pending_payment'].includes(o.status))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((o) => orderView(db, o, true));
      });
    },
    async sendTicketsEmail(orderId) {
      return withLock((db) => {
        const o = db.orders[orderId];
        if (!o || !canAccess(o) || o.status !== 'paid') throw new Error('not_found');
        queueMail(db, o);
        return { ok: true, previewUrl: '/mail' };
      });
    },
    async staffLogin(login, password) {
      const users: Record<string, StaffUser & { pass: string }> = {
        admin: { id: 'u1', login: 'admin', role: 'admin', pass: 'demo-admin' },
        cashier: { id: 'u2', login: 'cashier', role: 'cashier', pass: 'demo-cashier' },
        controller: { id: 'u3', login: 'controller', role: 'controller', pass: 'demo-controller' },
      };
      const u = users[login];
      await new Promise((r) => setTimeout(r, 300));
      if (!u || u.pass !== password) throw new Error('bad_credentials');
      const { pass: _p, ...pub } = u;
      sessionStorage.setItem(STAFF_KEY, JSON.stringify(pub));
      return pub;
    },
    async staffMe() {
      return staff();
    },
    async staffLogout() {
      sessionStorage.removeItem(STAFF_KEY);
    },
    async scan(token, sessionId) {
      const u = staff();
      if (!u || (u.role !== 'controller' && u.role !== 'admin')) return { ok: false, code: 'forbidden' };
      const clean = token.trim().replace(/^.*?(RKS[DL]\.[A-Z0-9]+).*$/s, '$1');
      return withLock((db): ScanResult => {
        // атомарно: внутри одной блокировки — погашение и возврат не могут оба завершиться успешно
        const t = Object.values(db.tickets).find((x) => x.token === clean);
        if (!t) {
          audit(db, u.login, 'scan_not_found', clean.slice(0, 8) + '…');
          return { ok: false, code: 'not_found' };
        }
        const s = db.sessions.find((x) => x.id === t.sessionId)!;
        const film = DEMO_FILMS.find((f) => f.id === s.filmId)!;
        const hall = hallFor(db, s, db.inventory[s.id]?.hallVersion);
        const seat = hall.seats.find((x) => x.id === t.seatId)!;
        const info = { row: seat.row, number: seat.number, filmTitle: film.title.ru, startsAt: s.startsAt, hallName: hall.name, usedAt: t.usedAt };
        const o = db.orders[t.orderId];
        if (sessionId && sessionId !== t.sessionId) return { ok: false, code: 'wrong_session', ticket: info };
        if (t.status === 'refunded' || t.status === 'cancelled') return { ok: false, code: 'refunded', ticket: info };
        if (o.status !== 'paid') return { ok: false, code: 'not_paid', ticket: info };
        if (t.status === 'used') return { ok: false, code: 'already_used', ticket: info };
        const start = Date.parse(s.startsAt);
        const now = Date.now();
        if (!db.demoClock) {
          if (now < start - DEFAULT_CONFIG.admissionOpensMin * 60000) return { ok: false, code: 'too_early', ticket: info };
          if (now > start + DEFAULT_CONFIG.admissionClosesMin * 60000) return { ok: false, code: 'too_late', ticket: info };
        }
        t.status = 'used';
        t.usedAt = nowIso();
        audit(db, u.login, 'ticket_redeemed', `${t.id} ${t.seatId}`);
        return { ok: true, code: 'admitted', ticket: { ...info, usedAt: t.usedAt } };
      });
    },
    async cashierSell(sessionId, seatIds, paymentConfirmed) {
      const u = requireRole('cashier', 'admin');
      if (!paymentConfirmed) throw new Error('payment_not_confirmed');
      return withLock((db) => {
        const s = db.sessions.find((x) => x.id === sessionId)!;
        const i = inv(db, sessionId);
        const ids = [...new Set(seatIds)].sort();
        const unavailable = ids.filter((id) => i.seats[id]?.s !== 'free');
        if (unavailable.length) return { error: 'seats_unavailable' as const, unavailable };
        const prices = priceTable(db, s);
        const hall = hallFor(db, s, i.hallVersion);
        const o: LOrder = {
          id: `K-${rid(8)}`,
          sessionId,
          ownerId: `cashier:${u.login}`,
          accessToken: rid(24),
          status: 'held',
          seatIds: ids,
          prices: Object.fromEntries(ids.map((id) => [id, prices[hall.seats.find((x) => x.id === id)!.type]])),
          total: 0,
          createdAt: nowIso(),
          channel: 'cashier',
        };
        o.total = Object.values(o.prices).reduce((a, b) => a + b, 0);
        db.orders[o.id] = o;
        issueTickets(db, o);
        audit(db, u.login, 'cashier_sale', `${o.id} ${ids.join(',')} оплата подтверждена кассиром`);
        return orderView(db, o, true);
      });
    },
    async adminOrders() {
      requireRole('admin', 'cashier');
      return withLock((db) =>
        Object.values(db.orders)
          .filter((o) => o.channel !== 'demo-seed')
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((o) => ({ id: o.id, sessionId: o.sessionId, status: o.status, total: o.total, seats: o.seatIds, createdAt: o.createdAt, channel: o.channel })),
      );
    },
    async adminRefund(orderId) {
      const u = requireRole('admin');
      return withLock((db) => {
        const o = db.orders[orderId];
        if (!o || o.status !== 'paid') return { ok: false, status: o?.status ?? 'not_found' };
        const tickets = Object.values(db.tickets).filter((t) => t.orderId === o.id);
        if (tickets.some((t) => t.status === 'used')) return { ok: false, status: 'ticket_used' };
        for (const t of tickets) t.status = 'refunded';
        const s = db.sessions.find((x) => x.id === o.sessionId)!;
        const p = o.paymentId ? db.payments[o.paymentId] : undefined;
        if (p) {
          // демо-провайдер подтверждает возврат сразу; у внешнего — статус refund_pending до подтверждения
          p.status = 'refunded';
        }
        o.status = 'refunded';
        // место возвращается в продажу только по правилам сеанса: до начала и после подтверждённого возврата
        if (!sessionStarted(s)) {
          const i = inv(db, o.sessionId);
          const changed: Record<string, SeatStatus> = {};
          for (const id of o.seatIds) {
            i.seats[id] = { s: 'free' };
            changed[id] = 'free';
          }
          pushEvent(db, o.sessionId, changed);
        }
        audit(db, u.login, 'refund', o.id);
        return { ok: true, status: 'refunded' };
      });
    },
    async adminBlockSeats(sessionId, seatIds, blocked) {
      const u = requireRole('admin');
      await withLock((db) => {
        const i = inv(db, sessionId);
        const changed: Record<string, SeatStatus> = {};
        for (const id of seatIds) {
          const cur = i.seats[id];
          if (blocked && cur?.s === 'free') {
            i.seats[id] = { s: 'blocked' };
            changed[id] = 'blocked';
          } else if (!blocked && cur?.s === 'blocked') {
            i.seats[id] = { s: 'free' };
            changed[id] = 'free';
          }
        }
        if (Object.keys(changed).length) pushEvent(db, sessionId, changed);
        audit(db, u.login, blocked ? 'seats_blocked' : 'seats_unblocked', `${sessionId} ${Object.keys(changed).join(',')}`);
      });
    },
    async adminCancelSession(sessionId) {
      const u = requireRole('admin');
      await withLock((db) => {
        if (!db.canceled.includes(sessionId)) db.canceled.push(sessionId);
        for (const o of Object.values(db.orders)) {
          if (o.sessionId !== sessionId) continue;
          if (o.status === 'paid') {
            o.status = 'refunded';
            for (const t of Object.values(db.tickets)) if (t.orderId === o.id) t.status = 'cancelled';
          } else if (o.status === 'held' || o.status === 'pending_payment') {
            releaseOrderSeats(db, o);
            o.status = 'cancelled';
          }
        }
        audit(db, u.login, 'session_cancelled', sessionId);
      });
    },
    async adminAudit() {
      requireRole('admin');
      return withLock((db) => db.audit.slice(0, 200));
    },
    async adminHall(hallId) {
      return withLock((db) => db.halls[hallId][db.halls[hallId].length - 1]);
    },
    async adminSaveHall(hall) {
      const u = requireRole('admin');
      return withLock((db) => {
        const versions = db.halls[hall.hallId];
        const prev = versions[versions.length - 1];
        // ID мест стабильны: удаление/переименование мест запрещено, чтобы проданные билеты не «переехали»
        const prevIds = new Set(prev.seats.map((s) => s.id));
        const newIds = new Set(hall.seats.map((s) => s.id));
        for (const id of prevIds) if (!newIds.has(id)) throw new Error(`seat_removed:${id}`);
        const next = { ...hall, version: prev.version + 1 };
        versions.push(next);
        audit(db, u.login, 'hall_version', `${hall.hallId} v${next.version}`);
        return next;
      });
    },
    async demoSimulatePurchase(sessionId, seatIds) {
      await withLock((db) => {
        const s = db.sessions.find((x) => x.id === sessionId)!;
        const i = inv(db, sessionId);
        const ids = seatIds.filter((id) => i.seats[id]?.s === 'free');
        if (!ids.length) return;
        const prices = priceTable(db, s);
        const hall = hallFor(db, s, i.hallVersion);
        const o: LOrder = {
          id: `X-${rid(8)}`,
          sessionId,
          ownerId: 'other-buyer',
          accessToken: rid(24),
          status: 'held',
          seatIds: ids,
          prices: Object.fromEntries(ids.map((id) => [id, prices[hall.seats.find((x) => x.id === id)!.type]])),
          total: 0,
          createdAt: nowIso(),
          channel: 'web',
        };
        o.total = Object.values(o.prices).reduce((a, b) => a + b, 0);
        db.orders[o.id] = o;
        issueTickets(db, o);
      });
    },
    async demoUnsell(sessionId, seatIds) {
      await withLock((db) => {
        const i = inv(db, sessionId);
        const changed: Record<string, SeatStatus> = {};
        for (const id of seatIds) {
          const st = i.seats[id];
          if (st?.s === 'sold' && st.ticket) db.tickets[st.ticket].status = 'refunded';
          i.seats[id] = { s: 'free' };
          changed[id] = 'free';
        }
        pushEvent(db, sessionId, changed);
      });
    },
    async resetDemo() {
      await withLock(async () => undefined);
      const d = await idb();
      d.transaction('kv', 'readwrite').objectStore('kv').delete(KEY);
    },
  };
  return api;
}

/** Локальный «почтовый ящик» (аналог Mailpit для статической версии). */
export async function localOutbox(): Promise<Mail[]> {
  return (await load())?.outbox ?? [];
}

export function setDemoClock(on: boolean) {
  return withLock((db) => {
    db.demoClock = on;
  });
}
export async function getDemoClock() {
  return (await load())?.demoClock ?? true;
}
