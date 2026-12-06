-- 0050: where the buyer pays. Additive.
--
-- WeChat Pay Native orders are paid by scanning a `weixin://` code_url that the
-- /pay/<token> page renders as a QR code. The URL has to survive from order
-- creation to the (possibly much later) page view and every reload, and it is
-- not an invoice (bolt11) — so it gets its own nullable column. Null for every
-- other rail.
ALTER TABLE pending_payments ADD COLUMN pay_url TEXT;
