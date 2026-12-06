import type { D1Database } from '@cloudflare/workers-types';
import type {
  PaymentProvider,
  CreateCheckoutParams,
  CheckoutResult,
  WebhookResult,
} from './provider';
import { WECHATPAY_CHECKOUT_TTL_SECONDS } from './provider';
import { createPendingPayment, getPendingByHash, pendingToPaidOrder } from './lightning/pending';
import { isMobileUserAgent } from './device';
import { h5RedirectUrl } from './wechatpay/sign';
import type { WechatPayClient } from './wechatpay/client';
import {
  checkoutTotals,
  expiryIso,
  orderLabel,
  payPageUrl,
  pendingFromParams,
} from './redirectRails';

/**
 * WeChat Pay APIv3 (direct) adapter — CNY only, no JSAPI. Desktop: Native order →
 * `code_url` → QR on /pay/<token>. Mobile browsers: H5 redirect when the merchant
 * has H5 payment approved, otherwise the same QR page. The order is recorded only
 * after a query by merchant order number returns SUCCESS for the right amount; the
 * verified, decrypted notification just triggers that query.
 */
export function createWechatPayProvider(
  db: D1Database,
  client: WechatPayClient,
  opts: { mchid: string; storeName: string; h5Enabled: boolean },
): PaymentProvider {
  async function confirmPayment(outTradeNo: string): Promise<WebhookResult> {
    const pending = await getPendingByHash(db, outTradeNo);
    if (!pending || pending.backend !== 'wechatpay' || pending.currency.toUpperCase() !== 'CNY') {
      return { type: 'wechatpay.unknown' };
    }
    const verdict = await client.queryTransaction(outTradeNo, pending.amount_total_cents);
    if (verdict.status === 'mismatch') {
      console.error(
        JSON.stringify({ event: 'payment_mismatch', rail: 'wechatpay', publicId: pending.public_id }),
      );
      return { type: 'wechatpay.mismatch' };
    }
    if (verdict.status !== 'paid') return { type: 'wechatpay.unpaid' };
    return {
      type: 'wechatpay.paid',
      settlePendingPaymentId: outTradeNo,
      order: { ...pendingToPaidOrder(pending), providerPaymentId: verdict.transactionId },
    };
  }

  return {
    async createCheckout(params: CreateCheckoutParams): Promise<CheckoutResult> {
      const t = checkoutTotals(params);
      if (t.currency !== 'CNY') throw new Error('WeChat Pay direct only supports CNY.');
      const expiresAt = new Date(Date.now() + WECHATPAY_CHECKOUT_TTL_SECONDS * 1000);
      const order = {
        description: orderLabel(opts.storeName, t.publicId),
        outTradeNo: t.publicId,
        notifyUrl: `${t.origin}/api/webhook/wechatpay`,
        amountFen: t.totalCents,
        expiresAt,
      };
      const payPage = payPageUrl(params, t.publicId);

      // H5 needs the buyer's IP; without it (or without the approval) fall back to the QR page.
      // H5 cannot run inside WeChat's own browser (that needs JSAPI), so a buyer who
      // opened the shop there gets the QR page, where long-press recognises the code.
      const inWeChat = /MicroMessenger/i.test(params.userAgent ?? '');
      if (opts.h5Enabled && !inWeChat && isMobileUserAgent(params.userAgent) && params.clientIp) {
        const h5Url = await client.createH5({ ...order, payerClientIp: params.clientIp });
        await createPendingPayment(
          db,
          pendingFromParams(params, t, {
            paymentHash: t.publicId,
            backend: 'wechatpay',
            expiresAt: expiresAt.toISOString(),
          }),
        );
        // WeChat sends the buyer back to the pay page, which re-queries and forwards
        // them to the order page once the payment shows as SUCCESS.
        return { url: h5RedirectUrl(h5Url, payPage) };
      }

      const codeUrl = await client.createNative(order);
      await createPendingPayment(
        db,
        pendingFromParams(params, t, {
          paymentHash: t.publicId,
          backend: 'wechatpay',
          expiresAt: expiresAt.toISOString(),
          payUrl: codeUrl,
        }),
      );
      return { url: payPage };
    },

    async verifyWebhook(payload: string, headers: Headers): Promise<WebhookResult> {
      const opened = await client.openNotification(payload, headers);
      if (opened.kind === 'invalid') throw new Error('WeChat Pay notification is not valid.');
      if (opened.kind === 'ignored') return { type: 'wechatpay.ignored' };
      const outTradeNo = opened.transaction.out_trade_no;
      if (typeof outTradeNo !== 'string' || opened.transaction.mchid !== opts.mchid) {
        return { type: 'wechatpay.unknown' };
      }
      // Authentic and decrypted — and still only a nudge: WeChat is asked for the truth.
      // The event is TRANSACTION.SUCCESS, so a query that does not say SUCCESS (or fails)
      // must not be acknowledged: WeChat would stop retrying and the sale could be lost.
      let confirmed: WebhookResult;
      try {
        confirmed = await confirmPayment(outTradeNo);
      } catch {
        return { type: 'wechatpay.retry', retry: true };
      }
      if (confirmed.order || confirmed.type === 'wechatpay.mismatch' || confirmed.type === 'wechatpay.unknown') {
        return confirmed;
      }
      return { ...confirmed, retry: true };
    },

    confirmPayment,

    /** `providerSessionId` is the out_trade_no. Full refund of what WeChat says was paid. */
    async refund(providerSessionId: string): Promise<void> {
      const r = await client.queryRaw(providerSessionId);
      if (!r.verified) throw new Error('WeChat Pay response signature could not be verified');
      const total = (r.json?.amount as { total?: unknown } | undefined)?.total;
      if (r.status !== 200 || typeof total !== 'number' || total <= 0) {
        throw new Error('WeChat Pay could not find this order');
      }
      await client.refund({
        outTradeNo: providerSessionId,
        outRefundNo: `rf_${providerSessionId}`,
        totalFen: total,
        refundFen: total,
      });
    },
  };
}
