/**
 * Single source of truth for the RallyCasts platform take rate. The server
 * uses it for Stripe application fees; the web app for every fee label and
 * payout estimate, so copy and charges can never drift apart again.
 */
export const PLATFORM_FEE_BASIS_POINTS = 1000;

/** Human label for the platform fee, e.g. "10%". */
export const PLATFORM_FEE_PERCENT_LABEL = `${PLATFORM_FEE_BASIS_POINTS / 100}%`;

/** Platform fee on an amount in cents, rounded to the nearest cent. */
export const platformFeeCents = (amountCents: number) =>
  Math.round((amountCents * PLATFORM_FEE_BASIS_POINTS) / 10_000);

/** What the recipient keeps from an amount in cents after the platform fee. */
export const netAfterPlatformFeeCents = (amountCents: number) =>
  amountCents - platformFeeCents(amountCents);
