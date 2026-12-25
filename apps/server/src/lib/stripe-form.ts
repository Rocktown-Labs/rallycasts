/**
 * Shared Stripe form-encoded POST helper. Lives outside the Stripe router so
 * league checkout/refund modules can use it without a circular import.
 */
export const STRIPE_API_VERSION = "2026-07-29.dahlia";
export const STRIPE_REQUEST_TIMEOUT_MS = 10_000;

export const getStripeRecord = (
  value: unknown,
  key: string
): Record<string, unknown> | null => {
  if (!value || typeof value !== "object") {
    return null;
  }
  const property = (value as Record<string, unknown>)[key];
  return property && typeof property === "object"
    ? (property as Record<string, unknown>)
    : null;
};

export const getStripeString = (value: unknown, key: string): string | null => {
  if (!value || typeof value !== "object") {
    return null;
  }
  const property = (value as Record<string, unknown>)[key];
  return typeof property === "string" ? property : null;
};

export const getStripeNumber = (value: unknown, key: string): number | null => {
  if (!value || typeof value !== "object") {
    return null;
  }
  const property = (value as Record<string, unknown>)[key];
  return typeof property === "number" ? property : null;
};

export const stripeForm = async <T>(
  path: string,
  secret: string,
  values: Record<string, string>,
  idempotencyKey?: string
): Promise<T> => {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    STRIPE_REQUEST_TIMEOUT_MS
  );
  try {
    const response = await fetch(`https://api.stripe.com${path}`, {
      body: new URLSearchParams(values),
      headers: {
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Stripe-Version": STRIPE_API_VERSION,
      },
      method: "POST",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Stripe request failed (${response.status})`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
};
