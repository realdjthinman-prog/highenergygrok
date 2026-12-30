// Central site trust, support, and policy constants shared by the frontend and API.
export const SITE_ORIGIN = 'https://highenergy.app'
export const SUPPORT_EMAIL = 'support@highenergy.app'
export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`
export const REFUND_POLICY_PATH = '/refunds'
export const SUPPORT_PATH = '/support'

export const SECURE_CHECKOUT_LINE = 'Secure checkout by Stripe. Card details never touch High Energy.'
export const REFUND_POLICY_SUMMARY = 'All paid ticket sales are final unless the event is canceled or moved. Reservations cost nothing to cancel.'

// Stripe Checkout custom_text payload shown above the Pay button on Stripe's hosted page.
export function stripeCheckoutCustomText(siteOrigin = SITE_ORIGIN) {
  const o = String(siteOrigin || SITE_ORIGIN).replace(/\/+$/, '')
  return {
    submit: {
      message: `All sales are final unless the event is canceled or moved. [Refund policy](${o}${REFUND_POLICY_PATH}) · Need help? ${SUPPORT_EMAIL}`,
    },
  }
}
