-- Ракурс: базовая схема. Деньги — bigint в минимальных единицах (тиын). Время — timestamptz (UTC).
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE cinemas (
  id text PRIMARY KEY,
  config jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff_users (
  id text PRIMARY KEY,
  cinema_id text NOT NULL REFERENCES cinemas(id),
  login text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','cashier','controller')),
  demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE staff_sessions (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE films (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  duration_min int NOT NULL CHECK (duration_min > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE halls (
  id text PRIMARY KEY,
  cinema_id text NOT NULL REFERENCES cinemas(id),
  name text NOT NULL
);

-- Версии схемы зала. ID мест стабильны между версиями.
CREATE TABLE hall_versions (
  hall_id text NOT NULL REFERENCES halls(id),
  version int NOT NULL,
  geometry jsonb NOT NULL,
  calibrated boolean NOT NULL DEFAULT false,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (hall_id, version)
);

CREATE TABLE sessions (
  id text PRIMARY KEY,
  film_id text NOT NULL REFERENCES films(id),
  hall_id text NOT NULL REFERENCES halls(id),
  hall_version int NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  cleaning_min int NOT NULL DEFAULT 20,
  blocked_until timestamptz NOT NULL, -- ends_at + уборка; вычисляет приложение
  price_standard bigint NOT NULL CHECK (price_standard >= 0),
  price_recliner bigint NOT NULL CHECK (price_recliner >= 0),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled')),
  inventory_version bigint NOT NULL DEFAULT 1,
  demo boolean NOT NULL DEFAULT false,
  FOREIGN KEY (hall_id, hall_version) REFERENCES hall_versions(hall_id, version),
  CHECK (ends_at > starts_at),
  CHECK (blocked_until >= ends_at),
  -- сеансы в одном зале не накладываются с учётом уборки
  EXCLUDE USING gist (hall_id WITH =, tstzrange(starts_at, blocked_until) WITH &&) WHERE (status = 'scheduled')
);
CREATE INDEX sessions_starts_idx ON sessions (starts_at);

-- Инвентарь сеанса: уникальная запись на пару сеанс + кресло.
CREATE TABLE session_seats (
  session_id text NOT NULL REFERENCES sessions(id),
  seat_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('free','held','sold','blocked')),
  order_id text,
  ticket_id text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, seat_id)
);

CREATE TABLE orders (
  id text PRIMARY KEY,
  session_id text NOT NULL REFERENCES sessions(id),
  owner_hash text NOT NULL,
  access_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('held','pending_payment','paid','expired','cancelled','refund_pending','refunded','needs_review')),
  email text,
  total bigint NOT NULL CHECK (total >= 0),
  currency text NOT NULL,
  hold_expires_at timestamptz,
  channel text NOT NULL CHECK (channel IN ('web','cashier','demo-seed')),
  demo boolean NOT NULL DEFAULT false,
  review_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX orders_owner_idx ON orders (owner_hash);
CREATE INDEX orders_hold_idx ON orders (hold_expires_at) WHERE status IN ('held','pending_payment');

-- Временный резерв — это позиции заказа в статусе held; цена фиксируется на время брони.
CREATE TABLE order_items (
  order_id text NOT NULL REFERENCES orders(id),
  seat_id text NOT NULL,
  seat_type text NOT NULL,
  price bigint NOT NULL CHECK (price >= 0),
  PRIMARY KEY (order_id, seat_id)
);

CREATE TABLE payment_attempts (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  provider text NOT NULL,
  environment text NOT NULL CHECK (environment IN ('local','sandbox','live')),
  provider_payment_id text,
  amount bigint NOT NULL,
  currency text NOT NULL,
  status text NOT NULL CHECK (status IN ('created','pending','succeeded','failed','rejected','refund_pending','refunded','unknown')),
  redirect_url text,
  expires_at timestamptz NOT NULL,
  provider_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  reconcile_attempts int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- не более одной активной попытки на заказ: повторное нажатие не создаёт дубль
CREATE UNIQUE INDEX payment_one_active ON payment_attempts (order_id) WHERE status IN ('created','pending');

CREATE TABLE payment_notifications (
  id bigserial PRIMARY KEY,
  provider text NOT NULL,
  dedup_key text NOT NULL,
  attempt_id text REFERENCES payment_attempts(id),
  verified boolean NOT NULL,
  payload jsonb NOT NULL,
  response text,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, dedup_key)
);

CREATE TABLE tickets (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  session_id text NOT NULL REFERENCES sessions(id),
  seat_id text NOT NULL,
  token text NOT NULL UNIQUE, -- непрогнозируемый, без персональных данных
  status text NOT NULL CHECK (status IN ('valid','used','refunded','cancelled')),
  demo boolean NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- одно действующее место на билет: второй действующий билет на кресло невозможен
CREATE UNIQUE INDEX tickets_one_valid_per_seat ON tickets (session_id, seat_id) WHERE status IN ('valid','used');

-- Проход: ровно один на билет.
CREATE TABLE ticket_passes (
  ticket_id text PRIMARY KEY REFERENCES tickets(id),
  scanned_by text NOT NULL,
  scanned_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refunds (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  attempt_id text REFERENCES payment_attempts(id),
  amount bigint NOT NULL,
  status text NOT NULL CHECK (status IN ('requested','confirmed','failed','manual_review')),
  reason text NOT NULL,
  provider_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);

-- Уведомления (письма) отправляются после фиксации транзакции, с повторами.
CREATE TABLE outbox (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  order_id text REFERENCES orders(id),
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);
