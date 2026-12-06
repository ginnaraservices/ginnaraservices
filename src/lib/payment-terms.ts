import { CHARGE_BEFORE_HOURS, PAY_CUTOFF_HOURS } from "./policy";

/** The exact wording the customer agrees to at checkout (also saved with the payment and the booking) */
export const consentText = (repeat: boolean) =>
  repeat
    ? `I pay for my first cleaning now and authorise Ginnara Services to save my card with Stripe and charge it automatically ${CHARGE_BEFORE_HOURS} hours before each later cleaning of this plan, for that cleaning's price. If a payment can't be taken by ${PAY_CUTOFF_HOURS} hours before a cleaning, that cleaning is cancelled. I can cancel the plan or change my card at any time in my account.`
    : `I pay for this cleaning now and authorise Ginnara Services to save my card with Stripe for future bookings and for any cancellation fee under the cancellation policy.`;
