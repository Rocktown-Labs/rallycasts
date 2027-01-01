/**
 * Casting orders (wave 1): the short order id on the ticket, the meet-up
 * code the requester shows the caster, suggested tips, and the
 * "still at the park?" window.
 */

/** No 0/O or 1/I, so codes read cleanly off a phone. */
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

const randomIndexes = (length: number, size: number) =>
  Array.from(crypto.getRandomValues(new Uint32Array(length)), (n) => n % size);

/** A short order id like RC-4F7K. */
export const makeOrderCode = () =>
  `RC-${randomIndexes(4, CODE_ALPHABET.length)
    .map((i) => CODE_ALPHABET[i])
    .join("")}`;

/** A 4-digit meet-up code, 1000 to 9999. */
export const makeMeetupCode = () =>
  String(1000 + (randomIndexes(1, 9000)[0] ?? 0));

/** Suggested tip shares of the order total, the middle one preselected. */
export const TIP_SHARES = [15, 20, 25] as const;
export const DEFAULT_TIP_SHARE = 20;

/** Tips rounded to the nearest 50 cents. */
export const suggestedTipsCents = (totalCents: number) =>
  TIP_SHARES.map((share) => ({
    cents: Math.round((totalCents * share) / 100 / 50) * 50,
    share,
  }));

/** Largest tip accepted with a request, a guard against typos. */
export const MAX_TIP_CENTS = 50_000;

/** How long a requester who left the park has to say they're still there. */
export const PRESENCE_GRACE_MS = 5 * 60 * 1000;

/** Statuses where leaving the park can still cancel the order. */
export const PRESENCE_CHECKED_STATUSES = new Set([
  "requested",
  "offered",
  "accepted",
  "arrived",
]);

/** True when the presence window ran out and the order should cancel. */
export const presenceExpired = (
  job: { presenceDeadlineAt: Date | null; status: string },
  now = new Date()
) =>
  Boolean(
    job.presenceDeadlineAt &&
    PRESENCE_CHECKED_STATUSES.has(job.status) &&
    job.presenceDeadlineAt.getTime() <= now.getTime()
  );

/** The meet-up code is for the requester's eyes only. */
export const redactForViewer = <
  T extends { meetupCode?: null | string; requesterUserId: string },
>(
  job: T,
  viewerId: string
): T => (job.requesterUserId === viewerId ? job : { ...job, meetupCode: null });

/**
 * Insert a new order, drawing a fresh code if one is already taken
 * (the code column is unique; 4 characters gives about a million codes).
 */
export const insertWithOrderCode = async <T extends { code: string }>(
  order: T,
  insert: (order: T) => Promise<unknown>,
  attempts = 4
): Promise<T> => {
  // Retries run one after another on purpose: each needs the previous failure.
  try {
    await insert(order);
    return order;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (attempts <= 1 || !message.includes("casting_job.code")) {
      throw error;
    }
    return insertWithOrderCode(
      { ...order, code: makeOrderCode() },
      insert,
      attempts - 1
    );
  }
};
