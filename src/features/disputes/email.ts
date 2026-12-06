import type { EmailMessage } from '../email/provider';
import { emailShell, emailButton, emailLabel, escapeHtml, PALETTE } from '../email/layout';
import { formatPrice } from '../../config';
import type { OrderDispute } from './db';

/** Where the merchant answers a dispute: always the provider's own dashboard. */
export function disputeDashboardUrl(
  d: Pick<OrderDispute, 'provider' | 'provider_payment_id' | 'provider_dispute_id'>,
  paypalMode: 'sandbox' | 'live' = 'live',
): string | null {
  if (d.provider === 'stripe') {
    return d.provider_payment_id
      ? `https://dashboard.stripe.com/payments/${encodeURIComponent(d.provider_payment_id)}`
      : 'https://dashboard.stripe.com/disputes';
  }
  if (d.provider === 'paypal') {
    const host = paypalMode === 'sandbox' ? 'www.sandbox.paypal.com' : 'www.paypal.com';
    return d.provider_dispute_id.startsWith('reversal:')
      ? `https://${host}/resolutioncenter`
      : `https://${host}/resolutioncenter/view/${encodeURIComponent(d.provider_dispute_id)}`;
  }
  return null;
}

/** "fraudulent" / "MERCHANDISE_OR_SERVICE_NOT_RECEIVED" -> "Fraudulent" / "Merchandise or service not received". */
export function humanizeDisputeReason(reason: string | null): string {
  if (!reason) return 'Not given';
  const t = reason.replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Owner alert: a buyer opened a dispute. Pure, so it is unit-tested. */
export function disputeOpenedEmail(args: {
  to: string;
  dispute: OrderDispute;
  orderReference: string | null;
  storeName: string;
  adminUrl: string | null;
  dashboardUrl: string | null;
}): EmailMessage {
  const { dispute: d, storeName } = args;
  const amount =
    d.amount_cents !== null && d.currency ? formatPrice(d.amount_cents, d.currency) : 'Unknown amount';
  const provider = d.provider === 'paypal' ? 'PayPal' : d.provider === 'stripe' ? 'Stripe' : d.provider;
  const due = d.evidence_due_by ? d.evidence_due_by.slice(0, 10) : null;
  const ref = args.orderReference ? `order #${args.orderReference}` : 'an order we could not match yet';

  const lines = [
    `A customer opened a dispute on ${provider} for ${ref}.`,
    ``,
    `Amount: ${amount}`,
    `Reason: ${humanizeDisputeReason(d.reason)}`,
    ...(due ? [`Respond by: ${due}`] : []),
    ``,
    `Disputes are answered in the ${provider} dashboard, not in the shop.`,
    ...(args.dashboardUrl ? [`Respond: ${args.dashboardUrl}`] : []),
    ...(args.adminUrl ? [`Order in admin: ${args.adminUrl}`] : []),
  ];

  const row = (k: string, v: string) =>
    `<tr><td style="padding:4px 0;font-size:14px;color:${PALETTE.muted};">${escapeHtml(k)}</td>` +
    `<td align="right" style="padding:4px 0;font-size:14px;">${escapeHtml(v)}</td></tr>`;

  const html = emailShell({
    storeName,
    heading: 'A customer opened a dispute',
    subheading: escapeHtml(`${provider} · ${ref}`),
    body:
      emailLabel('Dispute') +
      `<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;">` +
      row('Amount', amount) +
      row('Reason', humanizeDisputeReason(d.reason)) +
      (due ? row('Respond by', due) : '') +
      `</table>` +
      `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:${PALETTE.muted};">Disputes are answered in the ${escapeHtml(provider)} dashboard. Missing the deadline loses the dispute automatically.</p>` +
      (args.dashboardUrl ? emailButton(args.dashboardUrl, `Respond in ${provider}`) : '') +
      (args.adminUrl
        ? `<p style="margin:0;font-size:13px;"><a href="${escapeHtml(args.adminUrl)}" style="color:${PALETTE.brand};">View the order in admin</a></p>`
        : ''),
  });

  return {
    to: args.to,
    subject: `Dispute opened: ${ref} (${amount})`,
    html,
    text: lines.join('\n'),
    idempotencyKey: `dispute-opened/${d.provider}/${d.provider_dispute_id}`,
  };
}
