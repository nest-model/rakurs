import type { InventoryEvent } from '@shared';
import type { Api } from './types';

/** Клиент серверной версии: fetch + SSE с восстановлением и опросом при недоступности канала. */
export function createHttpApi(base: string): Api {
  const url = (p: string) => `${base.replace(/\/$/, '')}${p}`;
  async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await fetch(url(path), {
      method,
      credentials: 'include',
      headers: body ? { 'content-type': 'application/json', 'x-requested-with': 'rakurs' } : { 'x-requested-with': 'rakurs' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    const data = text ? JSON.parse(text) : null;
    if (r.status === 409 && data?.error === 'seats_unavailable') return data as T;
    if (!r.ok) throw new Error(data?.error || `http_${r.status}`);
    return data as T;
  }
  const api: Api = {
    mode: 'server',
    getConfig: () => req('GET', '/api/config'),
    listFilms: () => req('GET', '/api/films'),
    listSessions: () => req('GET', '/api/sessions'),
    getSession: (id) => req('GET', `/api/sessions/${encodeURIComponent(id)}`),
    subscribe(sessionId, cb, onState) {
      let es: EventSource | null = null;
      let poll: ReturnType<typeof setInterval> | null = null;
      let lastVersion = 0;
      let closed = false;
      const startPolling = () => {
        if (poll) return;
        onState?.('polling');
        poll = setInterval(async () => {
          try {
            const v = await api.getSession(sessionId);
            if (v.version !== lastVersion) {
              lastVersion = v.version;
              cb({ sessionId, version: v.version, seats: v.statuses });
            }
          } catch {
            onState?.('offline');
          }
        }, 4000);
      };
      const connect = () => {
        if (closed) return;
        if (typeof EventSource === 'undefined') return startPolling();
        es = new EventSource(url(`/api/sessions/${encodeURIComponent(sessionId)}/events`), { withCredentials: true });
        es.onopen = () => {
          if (poll) clearInterval(poll);
          poll = null;
          onState?.('live');
        };
        es.addEventListener('snapshot', (m) => {
          const e = JSON.parse((m as MessageEvent).data) as InventoryEvent;
          lastVersion = e.version;
          cb(e);
        });
        es.addEventListener('inventory', (m) => {
          const e = JSON.parse((m as MessageEvent).data) as InventoryEvent;
          lastVersion = Math.max(lastVersion, e.version);
          cb(e);
        });
        es.onerror = () => {
          es?.close();
          startPolling();
          setTimeout(connect, 5000); // переподключение; при открытии сервер шлёт актуальный snapshot
        };
      };
      connect();
      return () => {
        closed = true;
        es?.close();
        if (poll) clearInterval(poll);
      };
    },
    createHold: (sessionId, seatIds) => req('POST', '/api/holds', { sessionId, seatIds }),
    getOrder: (id) => req('GET', `/api/orders/${encodeURIComponent(id)}`),
    findActiveOrder: (sessionId) => req('GET', `/api/orders/active${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''}`),
    releaseHold: (id) => req('POST', `/api/orders/${encodeURIComponent(id)}/release`),
    setEmail: (id, email) => req('POST', `/api/orders/${encodeURIComponent(id)}/email`, { email }),
    startPayment: (id, provider) => req('POST', `/api/orders/${encodeURIComponent(id)}/pay`, { provider }),
    demoPaymentAction: (attemptId, outcome) => req('POST', `/api/demo-pay/${encodeURIComponent(attemptId)}`, { outcome }),
    confirmReturn: (id) => req('POST', `/api/orders/${encodeURIComponent(id)}/check`),
    myOrders: () => req('GET', '/api/my/orders'),
    sendTicketsEmail: (id) => req('POST', `/api/orders/${encodeURIComponent(id)}/email-tickets`),
    staffLogin: (login, password) => req('POST', '/api/staff/login', { login, password }),
    staffMe: () => req('GET', '/api/staff/me'),
    staffLogout: () => req('POST', '/api/staff/logout'),
    scan: (token, sessionId) => req('POST', '/api/staff/scan', { token, sessionId }),
    cashierSell: (sessionId, seatIds, paymentConfirmed) => req('POST', '/api/staff/cashier/sell', { sessionId, seatIds, paymentConfirmed }),
    adminOrders: () => req('GET', '/api/admin/orders'),
    adminRefund: (id) => req('POST', `/api/admin/orders/${encodeURIComponent(id)}/refund`),
    adminBlockSeats: (sessionId, seatIds, blocked) => req('POST', `/api/admin/sessions/${encodeURIComponent(sessionId)}/block`, { seatIds, blocked }),
    adminCancelSession: (sessionId) => req('POST', `/api/admin/sessions/${encodeURIComponent(sessionId)}/cancel`),
    adminAudit: () => req('GET', '/api/admin/audit'),
    adminHall: (hallId) => req('GET', `/api/admin/halls/${encodeURIComponent(hallId)}`),
    adminSaveHall: (hall) => req('POST', `/api/admin/halls/${encodeURIComponent(hall.hallId)}`, hall),
    demoSimulatePurchase: (sessionId, seatIds) => req('POST', '/api/demo/simulate-purchase', { sessionId, seatIds }),
    demoUnsell: (sessionId, seatIds) => req('POST', '/api/demo/unsell', { sessionId, seatIds }),
  };
  return api;
}
