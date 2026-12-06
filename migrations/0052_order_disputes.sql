-- 0052: provider disputes / chargebacks (Stripe, PayPal). Additive.
--
-- One row per provider dispute, upserted from verified webhook events in a
-- single statement. `event_at` (epoch seconds, the provider's own time) makes
-- the write monotonic: an older event never overwrites a newer status.
-- `funds_withdrawn` carries its own clock (`funds_event_at`) because Stripe
-- reports money movement as separate events that can arrive in any order.
--
-- order_id is NULL for a dispute we could not correlate yet; the row is kept
-- (and the event acked) and linked later, like refund_sync_events.unmatched.
CREATE TABLE IF NOT EXISTS order_disputes (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  provider            TEXT    NOT NULL,
  provider_dispute_id TEXT    NOT NULL,
  order_id            INTEGER REFERENCES orders(id),
  -- Stripe PaymentIntent / PayPal capture id: what the order is resolved by.
  provider_payment_id TEXT,
  provider_charge_id  TEXT,
  status              TEXT    NOT NULL DEFAULT 'open'
                      CHECK (status IN ('open', 'won', 'lost', 'closed')),
  reason              TEXT,
  amount_cents        INTEGER,
  currency            TEXT,
  evidence_due_by     TEXT,
  funds_withdrawn     INTEGER NOT NULL DEFAULT 0,
  funds_event_at      INTEGER NOT NULL DEFAULT 0,
  -- How much of this dispute has been folded into the order's refunded total.
  reconciled_cents    INTEGER NOT NULL DEFAULT 0,
  event_at            INTEGER NOT NULL DEFAULT 0,
  last_event_id       TEXT,
  last_event_type     TEXT,
  -- Set when the owner "dispute opened" email was claimed (sent once).
  notified_at         TEXT,
  created_at          TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider, provider_dispute_id)
);

CREATE INDEX IF NOT EXISTS order_disputes_order ON order_disputes (order_id);
CREATE INDEX IF NOT EXISTS order_disputes_payment ON order_disputes (provider_payment_id);
