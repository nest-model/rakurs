import type {
  Film,
  HallGeometry,
  HoldConflict,
  InventoryEvent,
  OrderView,
  PublicConfig,
  ScanResult,
  SessionDef,
  SessionView,
} from '@shared';

export type DemoPayOutcome = 'success' | 'decline' | 'delay' | 'duplicate_notify' | 'bad_signature' | 'late_success';

export interface StaffUser {
  id: string;
  login: string;
  role: 'admin' | 'cashier' | 'controller';
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: string;
  action: string;
  details: string;
}

export interface AdminOrderRow {
  id: string;
  sessionId: string;
  status: string;
  total: number;
  seats: string[];
  createdAt: string;
  channel: 'web' | 'cashier' | 'demo-seed';
}

export interface Api {
  mode: 'local' | 'server';
  getConfig(): Promise<PublicConfig>;
  listFilms(): Promise<Film[]>;
  listSessions(): Promise<SessionDef[]>;
  getSession(id: string): Promise<SessionView>;
  /** Подписка на публичные события инвентаря. Возвращает отписку. */
  subscribe(sessionId: string, cb: (e: InventoryEvent) => void, onState?: (s: 'live' | 'polling' | 'offline') => void): () => void;
  createHold(sessionId: string, seatIds: string[]): Promise<{ order: OrderView } | HoldConflict>;
  getOrder(id: string): Promise<OrderView>;
  findActiveOrder(sessionId?: string): Promise<OrderView | null>;
  releaseHold(orderId: string): Promise<void>;
  setEmail(orderId: string, email: string): Promise<OrderView>;
  startPayment(orderId: string, provider: 'demo' | 'freedompay'): Promise<{ redirectUrl: string }>;
  demoPaymentAction(attemptId: string, outcome: DemoPayOutcome): Promise<{ orderId: string }>;
  confirmReturn(orderId: string): Promise<OrderView>;
  myOrders(): Promise<OrderView[]>;
  sendTicketsEmail(orderId: string): Promise<{ ok: boolean; previewUrl?: string }>;
  // сотрудники
  staffLogin(login: string, password: string): Promise<StaffUser>;
  staffMe(): Promise<StaffUser | null>;
  staffLogout(): Promise<void>;
  scan(token: string, sessionId?: string): Promise<ScanResult>;
  cashierSell(sessionId: string, seatIds: string[], paymentConfirmed: boolean): Promise<OrderView | HoldConflict>;
  adminOrders(): Promise<AdminOrderRow[]>;
  adminRefund(orderId: string): Promise<{ ok: boolean; status: string }>;
  adminBlockSeats(sessionId: string, seatIds: string[], blocked: boolean): Promise<void>;
  adminCancelSession(sessionId: string): Promise<void>;
  adminAudit(): Promise<AuditEntry[]>;
  adminHall(hallId: string): Promise<HallGeometry>;
  adminSaveHall(hall: HallGeometry): Promise<HallGeometry>;
  // демо-инструменты (только local/sandbox)
  demoSimulatePurchase?(sessionId: string, seatIds: string[]): Promise<void>;
  demoUnsell?(sessionId: string, seatIds: string[]): Promise<void>;
  resetDemo?(): Promise<void>;
}

export function isConflict(x: unknown): x is HoldConflict {
  return !!x && typeof x === 'object' && (x as HoldConflict).error === 'seats_unavailable';
}
