CREATE TABLE venues (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  type VARCHAR(40) NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  base_rent DECIMAL(10, 2) NOT NULL DEFAULT 0,
  manager VARCHAR(80) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE performances (
  id VARCHAR(64) PRIMARY KEY,
  venue_id VARCHAR(64) NOT NULL,
  title VARCHAR(160) NOT NULL,
  category VARCHAR(40) NOT NULL,
  organizer VARCHAR(120) NOT NULL,
  contact_name VARCHAR(80) NOT NULL,
  contact_phone VARCHAR(40) NOT NULL,
  start_at TIMESTAMP NOT NULL,
  end_at TIMESTAMP NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'planned',
  settlement_status VARCHAR(32) NOT NULL DEFAULT 'open',
  notes TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_performances_venue FOREIGN KEY (venue_id) REFERENCES venues(id),
  CONSTRAINT chk_performance_time CHECK (end_at > start_at)
);

CREATE INDEX idx_performances_venue_time ON performances (venue_id, start_at, end_at);
CREATE INDEX idx_performances_status ON performances (status);

CREATE TABLE ticket_types (
  id VARCHAR(64) PRIMARY KEY,
  performance_id VARCHAR(64) NOT NULL,
  name VARCHAR(80) NOT NULL,
  price DECIMAL(10, 2) NOT NULL CHECK (price >= 0),
  total_quantity INTEGER NOT NULL CHECK (total_quantity >= 0),
  sold_quantity INTEGER NOT NULL DEFAULT 0 CHECK (sold_quantity >= 0),
  checked_in_quantity INTEGER NOT NULL DEFAULT 0 CHECK (checked_in_quantity >= 0),
  CONSTRAINT fk_ticket_types_performance FOREIGN KEY (performance_id) REFERENCES performances(id),
  CONSTRAINT chk_ticket_stock CHECK (sold_quantity <= total_quantity),
  CONSTRAINT chk_ticket_checkin CHECK (checked_in_quantity <= sold_quantity)
);

CREATE INDEX idx_ticket_types_performance ON ticket_types (performance_id);

CREATE TABLE channels (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  fee_type VARCHAR(16) NOT NULL CHECK (fee_type IN ('rate', 'fixed')),
  fee_value DECIMAL(10, 4) NOT NULL DEFAULT 0,
  note TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE ticket_orders (
  id VARCHAR(64) PRIMARY KEY,
  performance_id VARCHAR(64) NOT NULL,
  ticket_type_id VARCHAR(64) NOT NULL,
  buyer_name VARCHAR(80) NOT NULL,
  buyer_phone VARCHAR(40) NOT NULL,
  channel_id VARCHAR(64) NOT NULL,
  channel_fee_type VARCHAR(16) NOT NULL CHECK (channel_fee_type IN ('rate', 'fixed')),
  channel_fee_value DECIMAL(10, 4) NOT NULL DEFAULT 0,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  checked_in_quantity INTEGER NOT NULL DEFAULT 0 CHECK (checked_in_quantity >= 0),
  amount DECIMAL(10, 2) NOT NULL CHECK (amount >= 0),
  status VARCHAR(32) NOT NULL DEFAULT 'paid',
  check_code VARCHAR(40) NOT NULL UNIQUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_orders_performance FOREIGN KEY (performance_id) REFERENCES performances(id),
  CONSTRAINT fk_orders_ticket_type FOREIGN KEY (ticket_type_id) REFERENCES ticket_types(id),
  CONSTRAINT fk_orders_channel FOREIGN KEY (channel_id) REFERENCES channels(id),
  CONSTRAINT chk_order_checkin CHECK (checked_in_quantity <= quantity)
);

CREATE INDEX idx_orders_performance ON ticket_orders (performance_id);
CREATE INDEX idx_orders_phone ON ticket_orders (buyer_phone);
CREATE INDEX idx_orders_channel ON ticket_orders (channel_id);

CREATE TABLE checkins (
  id VARCHAR(64) PRIMARY KEY,
  order_id VARCHAR(64) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  checked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  operator VARCHAR(80) NOT NULL,
  CONSTRAINT fk_checkins_order FOREIGN KEY (order_id) REFERENCES ticket_orders(id)
);

CREATE TABLE settlements (
  id VARCHAR(64) PRIMARY KEY,
  performance_id VARCHAR(64) NOT NULL UNIQUE,
  gross_revenue DECIMAL(10, 2) NOT NULL DEFAULT 0,
  venue_fee DECIMAL(10, 2) NOT NULL DEFAULT 0,
  service_fee DECIMAL(10, 2) NOT NULL DEFAULT 0,
  total_channel_fee DECIMAL(10, 2) NOT NULL DEFAULT 0,
  channel_breakdown JSON,
  payout_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
  status VARCHAR(32) NOT NULL DEFAULT 'settled',
  note TEXT,
  settled_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_settlements_performance FOREIGN KEY (performance_id) REFERENCES performances(id)
);

INSERT INTO venues (id, name, type, capacity, base_rent, manager) VALUES
  ('ven-blackbox', '黑盒剧场', '剧场', 120, 1800.00, '周启明'),
  ('ven-livehall', '小厅 Livehouse', '演出厅', 220, 2600.00, '唐若琳'),
  ('ven-gallery', '白墙展厅', '展览空间', 80, 1200.00, '梁知行');

INSERT INTO channels (id, name, fee_type, fee_value, note) VALUES
  ('cha-onsite', '现场', 'rate', 0, '线下现场售票，无渠道手续费'),
  ('cha-miniapp', '小程序', 'rate', 0.02, '自有小程序渠道，手续费 2%'),
  ('cha-partner', '合作方', 'rate', 0.08, '第三方合作渠道，手续费 8%'),
  ('cha-phone', '电话预留', 'fixed', 2, '电话预留渠道，每单固定 2 元');
