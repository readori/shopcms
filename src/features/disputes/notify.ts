import { env } from 'cloudflare:workers';
import { getEmailProvider } from '../email';
import { getStoreSettings } from '../settings/db';
import { getConfig } from '../../config';
import { getOrder } from '../orders/db';
import { orderReference } from '../orders/number';
import { claimDisputeNotification, releaseDisputeNotification, type OrderDispute } from './db';
import { disputeOpenedEmail, disputeDashboardUrl } from './email';

/**
 * Tell the owner a dispute opened — once per dispute, only when email and a
 * recipient are configured. Never throws: the dispute is already recorded, and
 * a mail problem must not turn into a provider retry. A failed send releases
 * the claim so the next event for the same dispute tries again.
 */
export async function notifyOwnerOfDispute(dispute: OrderDispute, origin: string): Promise<void> {
  try {
    if (dispute.status !== 'open' || dispute.notified_at) return;
    const settings = await getStoreSettings(env.DB);
    const to = settings.emailNotifyTo || getConfig().email.notifyTo;
    if (!to) return;
    const emailer = await getEmailProvider(settings);
    if (!emailer) return;
    if (!(await claimDisputeNotification(env.DB, dispute.id))) return;
    try {
      const order = dispute.order_id ? await getOrder(env.DB, dispute.order_id) : null;
      await emailer.send(
        disputeOpenedEmail({
          to,
          dispute,
          orderReference: order ? orderReference(order.public_id, order.id, getConfig().orderNumber) : null,
          storeName: settings.storeName || getConfig().storeName,
          adminUrl: order?.public_id ? `${origin}/admin/orders/${order.public_id}` : null,
          dashboardUrl: disputeDashboardUrl(dispute, settings.paypalMode === 'sandbox' ? 'sandbox' : 'live'),
        }),
      );
    } catch (err) {
      await releaseDisputeNotification(env.DB, dispute.id).catch(() => {});
      throw err;
    }
  } catch (err) {
    console.error('Dispute owner notification failed:', err);
  }
}
