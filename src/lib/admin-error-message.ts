import { m } from '@/paraglide/messages.js';

const messages = new Map([
  ['Unauthorized', m['admin.error.session']],
  ['Forbidden', m['admin.error.forbidden']],
  ['Insufficient balance', m['admin.error.balance']],
  ['User not found', m['admin.error.user_missing']],
  ['Order not found', m['admin.error.order_missing']],
  ['Post not found', m['admin.error.post_missing']],
  ['Guest post not found', m['admin.error.guest_post_missing']],
  ['Ticket not found', m['admin.error.ticket_missing']],
  ['Tell the author why', m['admin.error.review_note']],
  [
    'The payment provider declined the refund',
    m['admin.error.refund_declined'],
  ],
  [
    'The payment provider is still processing the refund',
    m['admin.payments.refund_pending'],
  ],
  [
    'plausible_src must be a same-site path (e.g. /js/script.js) or an https URL.',
    m['admin.error.plausible_url'],
  ],
  ['Order status changed; reload and retry', m['admin.error.order_changed']],
  [
    'A refund for this order is already in progress',
    m['admin.error.refund_in_progress'],
  ],
  ['Refund outcome needs verification', m['admin.error.refund_pending']],
  [
    'Subscription cancellation needs verification',
    m['admin.error.subscription_cancel_pending'],
  ],
]);

export function adminErrorMessage(
  error: unknown,
  fallback = m['admin.error.action']()
) {
  const message = error instanceof Error ? error.message : error;
  if (typeof message !== 'string') return fallback;

  const knownMessage = messages.get(message);
  if (knownMessage) return knownMessage();
  const plausibleHost =
    /^The Plausible script host ([\w.:[\]-]+) is not allowed\./.exec(
      message
    )?.[1];
  if (plausibleHost)
    return m['admin.error.plausible_host']({ host: plausibleHost });
  const requestId = /^Operation outcome unknown;.*Request ID: ([\w-]+)$/.exec(
    message
  )?.[1];
  if (requestId) return m['admin.error.unknown_outcome']({ id: requestId });
  const field = /^Invalid format for ([\w.-]+)$/.exec(message)?.[1];
  if (field) return m['admin.error.invalid_config']({ field });
  const missingConfig = /^Missing config: ([\w., -]+)$/.exec(message)?.[1];
  if (missingConfig)
    return m['admin.error.config_missing']({ field: missingConfig });
  if (
    message.startsWith(
      'Refund was issued at the provider but saving it failed:'
    )
  ) {
    return m['admin.error.refund_pending']();
  }
  if (message.startsWith('Only paid orders can be refunded')) {
    return m['admin.error.refund_requires_paid']();
  }
  if (/^(?:[\w.]+: )?Invalid input/.test(message)) {
    return m['admin.error.validation']();
  }
  if (error instanceof TypeError) return m['admin.error.network']();
  return fallback;
}
