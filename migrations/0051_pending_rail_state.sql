-- 0051: per-row state for the redirect rails (PayPal, Alipay, WeChat Pay). Additive.
--
-- last_checked_at: when we last asked the provider about this row on a page load.
--   Settle-on-load is claimed with a conditional UPDATE so the 4 s page poll
--   cannot turn into one provider query per tick (and two tabs cannot both ask).
-- capture_attempts: how many PayPal captures were DECLINED for this row. It is
--   part of the PayPal-Request-Id, so a retry after the buyer picks another
--   funding source is a new request instead of a replay of the decline.
ALTER TABLE pending_payments ADD COLUMN last_checked_at TEXT;
ALTER TABLE pending_payments ADD COLUMN capture_attempts INTEGER NOT NULL DEFAULT 0;
