import type { D1Database } from '@cloudflare/workers-types';
import type {
  PaymentProvider,
  CreateCheckoutParams,
  CheckoutResult,
  WebhookResult,
} from './provider';
import { ALIPAY_CHECKOUT_TTL_SECONDS } from './provider';
import { createPendingPayment, getPendingByHash, pendingToPaidOrder } from './lightning/pending';
import { isMobileUserAgent } from './device';
import { decimalStringToMinor } from './money';
import { parseNotifyBody } from './alipay/sign';
import type { AlipayClient } from './alipay/client';
import {
  checkoutTotals,
  orderLabel,
  pendingFromParams,
} from './redirectRails';

/**
 * Alipay Open Platform (direct) adapter — CNY only. Desktop buyers are sent to
 * `alipay.trade.page.pay`, mobile ones to `alipay.trade.wap.pay`. The order is
 * recorded only after `alipay.trade.query` confirms TRADE_SUCCESS/TRADE_FINISHED
 * for the right order and amount; the signed async notification is just a nudge
 * to ask. The merchant order number (`out_trade_no`) is the pending row's public id.
 */
export function createAlipayProvider(
  db: D1Database,
  client: AlipayClient,
  opts: { appId: string; storeName: string },
): PaymentProvider {
  async function confirmPayment(outTradeNo: string): Promise<WebhookResult> {
    const pending = await getPendingByHash(db, outTradeNo);
    if (!pending || pending.backend !== 'alipay' || pending.currency.toUpperCase() !== 'CNY') {
      return { type: 'alipay.unknown' };
    }
    const verdict = await client.queryTrade(outTradeNo, pending.amount_total_cents);
    if (verdict.status === 'mismatch') {
      console.error(
        JSON.stringify({ event: 'payment_mismatch', rail: 'alipay', publicId: pending.public_id }),
      );
      return { type: 'alipay.mismatch' };
    }
    if (verdict.status === 'error') return { type: 'alipay.error' };
    if (verdict.status !== 'paid') return { type: 'alipay.unpaid' };
    return {
      type: 'alipay.paid',
      settlePendingPaymentId: outTradeNo,
      order: { ...pendingToPaidOrder(pending), providerPaymentId: verdict.tradeNo },
    };
  }

  return {
    async createCheckout(params: CreateCheckoutParams): Promise<CheckoutResult> {
      const t = checkoutTotals(params);
      if (t.currency !== 'CNY') throw new Error('Alipay direct only supports CNY.');
      // One absolute deadline, used for Alipay's `time_expire` AND the pending row, so
      // the buyer cannot pay after the stock hold has lapsed.
      const expiresAt = new Date(Date.now() + ALIPAY_CHECKOUT_TTL_SECONDS * 1000);
      const url = await client.buildPayUrl({
        outTradeNo: t.publicId,
        amountMinor: t.totalCents,
        subject: orderLabel(opts.storeName, t.publicId),
        mobile: isMobileUserAgent(params.userAgent),
        expireAt: expiresAt,
        notifyUrl: `${t.origin}/api/webhook/alipay`,
        // The order page. It re-queries Alipay on load (throttled) and settles through the
        // same idempotent path as the notify, so the buyer is confirmed even if the notify
        // is late; nothing in the return query string is trusted.
        returnUrl: params.successUrl,
        quitUrl: params.cancelUrl,
      });
      await createPendingPayment(
        db,
        pendingFromParams(params, t, {
          paymentHash: t.publicId,
          backend: 'alipay',
          expiresAt: expiresAt.toISOString(),
        }),
      );
      return { url };
    },

    async verifyWebhook(payload: string): Promise<WebhookResult> {
      const params = parseNotifyBody(payload);
      if (!(await client.verifyNotify(params))) throw new Error('Alipay signature is not valid.');
      if (params.app_id !== opts.appId) throw new Error('Alipay notification is for another app.');
      const outTradeNo = params.out_trade_no;
      if (!outTradeNo) throw new Error('Alipay notification has no order number.');
      // Authentic. A non-final status needs no query; a final one is re-checked below.
      if (params.trade_status !== 'TRADE_SUCCESS' && params.trade_status !== 'TRADE_FINISHED') {
        return { type: 'alipay.ignored' };
      }
      let confirmed: WebhookResult;
      try {
        confirmed = await confirmPayment(outTradeNo);
      } catch {
        // The notify is authentic and says paid, but we could not ask Alipay (outage,
        // timeout, unverifiable reply). Never acknowledge: Alipay would stop retrying.
        return { type: 'alipay.retry', retry: true };
      }
      // paid / mismatch (logged) / unknown (no pending row) are final answers. Anything
      // else (unpaid, trade not found yet, query error) contradicts a FINAL notify:
      // ask for a redelivery instead of acknowledging.
      if (confirmed.order || confirmed.type === 'alipay.mismatch' || confirmed.type === 'alipay.unknown') {
        return confirmed;
      }
      return { ...confirmed, retry: true };
    },

    confirmPayment,

    /** `providerSessionId` is the out_trade_no. Full refund of what Alipay says was paid. */
    async refund(providerSessionId: string): Promise<void> {
      const parsed = await client.queryRaw(providerSessionId);
      if (!parsed.verified || String(parsed.body.code) !== '10000') {
        throw new Error('Alipay could not find this trade');
      }
      const total = decimalStringToMinor(parsed.body.total_amount, 'CNY');
      if (total == null || total <= 0) throw new Error('Alipay returned an unusable amount');
      await client.refund(providerSessionId, total, `rf_${providerSessionId}`);
    },
  };
}
