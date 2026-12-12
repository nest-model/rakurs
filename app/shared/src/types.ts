import type { CinemaConfig, Film, SessionDef } from './catalog';
import type { HallGeometry } from './geometry';

/** Публичные статусы мест сеанса. Тип кресла и статус продажи — разные вещи. */
export type SeatStatus = 'free' | 'held' | 'sold' | 'blocked';

export interface SessionView {
  session: SessionDef;
  film: Film;
  hall: HallGeometry;
  prices: { standard: number; recliner: number };
  statuses: Record<string, SeatStatus>;
  version: number;
  serverTime: string;
  mode: 'local' | 'server';
}

/** Публичное событие: только сеанс, версия, места и публичные статусы. */
export interface InventoryEvent {
  sessionId: string;
  version: number;
  seats: Record<string, SeatStatus>;
}

export type OrderStatus = 'held' | 'pending_payment' | 'paid' | 'expired' | 'cancelled' | 'refund_pending' | 'refunded' | 'needs_review';

export interface OrderItemView {
  seatId: string;
  row: string;
  number: number;
  type: 'standard' | 'recliner';
  price: number;
}

export interface TicketView {
  id: string;
  seatId: string;
  row: string;
  number: number;
  token: string; // непрогнозируемый QR-токен без персональных данных
  status: 'valid' | 'used' | 'refunded' | 'cancelled';
  usedAt?: string;
  demo: boolean;
}

export interface OrderView {
  id: string;
  sessionId: string;
  status: OrderStatus;
  items: OrderItemView[];
  total: number;
  currency: string;
  email?: string;
  holdExpiresAt?: string;
  serverTime: string;
  tickets: TicketView[];
  film: Film;
  session: SessionDef;
  hallName: string;
  payment?: { id: string; provider: string; status: string; redirectUrl?: string };
  demo: boolean;
  accessToken?: string; // секрет гостевого доступа (только у владельца)
}

export interface HoldConflict {
  error: 'seats_unavailable';
  unavailable: string[];
}

export interface ScanResult {
  ok: boolean;
  code:
    | 'admitted'
    | 'already_used'
    | 'refunded'
    | 'not_found'
    | 'wrong_session'
    | 'too_early'
    | 'too_late'
    | 'not_paid'
    | 'forbidden'
    | 'wrong_environment';
  ticket?: { row: string; number: number; filmTitle: string; startsAt: string; hallName: string; usedAt?: string };
}

export interface PublicConfig extends CinemaConfig {
  environment: 'local' | 'sandbox' | 'live';
  paymentProviders: { id: string; label: string; enabled: boolean; reason?: string }[];
}
