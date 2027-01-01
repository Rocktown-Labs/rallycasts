import { env } from "@rallycaststv/env/web";

import {
  CASTER_HOURLY_CENTS,
  CASTER_MAX_HOURS,
  casterPrice,
  formatMoney,
  TOURNAMENT_BLOCK_CENTS,
  TOURNAMENT_BLOCK_HOURS,
  TOURNAMENT_MAX_BLOCKS,
} from "./active-mode";
import type { CasterPackage } from "./active-mode";
import { formatDateAndTime } from "./time-format";

/**
 * Casting orders (wave 1): the on-demand request wizard, order tickets and
 * the caster side. All money math and status copy lives here so the wizard,
 * ticket list, ticket detail and caster views agree, and tests can call the
 * pure helpers directly.
 */

export const TIP_SHARES = [15, 20, 25] as const;
export const DEFAULT_TIP_SHARE = 20;
export const MAX_TIP_CENTS = 50_000;
/** A caster who is already on the way keeps this much of the charge. */
export const TRIP_FEE_CENTS = 1000;
/** How long the requester has to confirm they're still at the park. */
export const PRESENCE_GRACE_MS = 5 * 60 * 1000;
export const LATER_DAYS_AHEAD = 14;
export const OPEN_HOUR = 6;
export const CLOSE_HOUR = 23;
export const PLATFORM_SHARE = 0.1;

/* ---------- Order types ---------- */

export type CastingOrderStatus =
  | "accepted"
  | "arrived"
  | "cancelled"
  | "completed"
  | "declined"
  | "draft"
  | "en_route"
  | "failed"
  | "offered"
  | "recording"
  | "requested"
  | "uploading";

export type CastingMode = "live" | "record";

export interface SuggestedClip {
  endSeconds: number;
  id: string;
  label: string;
  score?: number | null;
  source?: string | null;
  startSeconds: number;
}

export interface CastingOrder {
  applicationFeeCents?: number | null;
  cancellationFeeCents?: number | null;
  cancelPreview?: {
    cancellable: boolean;
    currency: string;
    feeCents: number;
    paidCents: number;
    refundCents: number;
    tripFeeApplies: boolean;
  } | null;
  cancelledBy?: "caster" | "presence" | "requester" | null;
  casterName?: string | null;
  casterUserId?: string | null;
  chargedCents?: number | null;
  code?: string | null;
  courtLabel?: string | null;
  createdAt?: string | null;
  currency?: string | null;
  dispatchedAt?: string | null;
  endsAt?: string | null;
  enRouteAt?: string | null;
  extensionChargedCents?: number | null;
  extensionRequestedAt?: string | null;
  extensionRequestedHours?: number | null;
  holdForArrival?: boolean | null;
  id: string;
  meetupCode?: string | null;
  metAt?: string | null;
  mode?: CastingMode | null;
  notes?: string | null;
  package?: CasterPackage | null;
  paidOutAt?: string | null;
  paymentStatus?: "paid" | "refunded" | "unpaid" | null;
  payoutCents?: number | null;
  presenceDeadlineAt?: string | null;
  priceCents?: number | null;
  rawVideoId?: string | null;
  refundedCents?: number | null;
  requestedHours: number;
  requesterUserId: string;
  startsAt: string;
  status: CastingOrderStatus;
  tipCents?: number | null;
  updatedAt?: string | null;
  venueId?: string | null;
}

export interface CasterHubOffer {
  distanceMiles?: number | null;
  expiresAt?: string | null;
  job: CastingOrder & { payoutCents: number };
  offerId: string;
}

export interface CasterHub {
  caster: {
    displayName?: string | null;
    hourlyRateCents: number;
    payoutsReady: boolean;
    serviceRadiusMiles: number;
    status: "active" | "paused" | "pending" | "suspended";
  } | null;
  earnings?: {
    completedJobs: number;
    paidOutCents: number;
    pendingCents: number;
    upcomingJobs: number;
  };
  jobs?: (CastingOrder & { payoutCents: number })[];
  offers?: CasterHubOffer[];
}

/* ---------- Pricing & tips ---------- */

/** Tips rounded to the nearest 50 cents, same as the server. */
export const suggestedTipCents = (baseCents: number, sharePct: number) =>
  Math.round((baseCents * sharePct) / 100 / 50) * 50;

export const tipOptions = (baseCents: number) =>
  TIP_SHARES.map((share) => ({
    cents: suggestedTipCents(baseCents, share),
    share,
  }));

export const isValidTipCents = (cents: number) =>
  Number.isInteger(cents) && cents >= 0 && cents <= MAX_TIP_CENTS;

export interface LengthSelection {
  count: number;
  package: CasterPackage;
}

export const minLengthCount = (_pkg: CasterPackage) => 1;

export const maxLengthCount = (pkg: CasterPackage) =>
  pkg === "tournament" ? TOURNAMENT_MAX_BLOCKS : CASTER_MAX_HOURS;

export const clampLengthCount = (pkg: CasterPackage, count: number) =>
  Math.min(
    maxLengthCount(pkg),
    Math.max(minLengthCount(pkg), Math.round(count))
  );

export const adjustLength = (
  selection: LengthSelection,
  delta: number
): LengthSelection => ({
  count: clampLengthCount(selection.package, selection.count + delta),
  package: selection.package,
});

export const lengthHours = (selection: LengthSelection) =>
  selection.package === "tournament"
    ? selection.count * TOURNAMENT_BLOCK_HOURS
    : selection.count;

export const lengthPriceCents = (selection: LengthSelection) =>
  casterPrice(selection.package, lengthHours(selection)).priceCents;

export const lengthTitle = (selection: LengthSelection) => {
  if (selection.package === "tournament") {
    return selection.count === 1
      ? `${TOURNAMENT_BLOCK_HOURS}-hour block`
      : `${selection.count} blocks · ${lengthHours(selection)} hours`;
  }
  return `${selection.count} hour${selection.count === 1 ? "" : "s"}`;
};

export const lengthSub = (selection: LengthSelection) => {
  const price = formatMoney(lengthPriceCents(selection));
  if (selection.package === "tournament") {
    return selection.count === 1
      ? `${formatMoney(TOURNAMENT_BLOCK_CENTS)} · add more blocks for long days`
      : `${formatMoney(TOURNAMENT_BLOCK_CENTS)} a block · ${price}`;
  }
  return `${formatMoney(CASTER_HOURLY_CENTS)} an hour · ${price}`;
};

/* ---------- Later day & time ---------- */

const pad = (value: number) => String(value).padStart(2, "0");

/** Local "YYYY-MM-DD", the value a native date input expects. */
export const toDateInputValue = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Local "HH:MM", the value a native time input expects. */
export const toTimeInputValue = (date: Date) =>
  `${pad(date.getHours())}:${pad(date.getMinutes())}`;

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

export const addDays = (date: Date, days: number) => {
  const next = startOfDay(date);
  next.setDate(next.getDate() + days);
  return next;
};

export const laterDayChips = (now: Date = new Date()) => {
  const today = startOfDay(now);
  return [
    { date: toDateInputValue(today), key: "today", label: "Today" },
    {
      date: toDateInputValue(addDays(today, 1)),
      key: "tomorrow",
      label: "Tomorrow",
    },
    {
      date: toDateInputValue(addDays(today, 2)),
      key: "next",
      label: new Intl.DateTimeFormat("en-US", {
        day: "numeric",
        weekday: "short",
      }).format(addDays(today, 2)),
    },
  ];
};

/** The first bookable "Later" slot: the next hour, or 9:00 tomorrow. */
export const defaultLaterSlot = (
  now: Date = new Date()
): { date: string; time: string } => {
  const next = new Date(now.getTime() + 60 * 60_000);
  next.setMinutes(0, 0, 0);
  if (next.getHours() < OPEN_HOUR) {
    next.setHours(OPEN_HOUR);
  }
  if (next.getHours() >= CLOSE_HOUR) {
    const tomorrow = addDays(now, 1);
    tomorrow.setHours(OPEN_HOUR + 3, 0, 0, 0);
    return {
      date: toDateInputValue(tomorrow),
      time: toTimeInputValue(tomorrow),
    };
  }
  return { date: toDateInputValue(next), time: toTimeInputValue(next) };
};

/** Parse a local date + time pair, returning null for impossible values. */
export const parseLocalDateTime = (date: string, time: string): Date | null => {
  const dateParts = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u.exec(
    date
  );
  const timeParts = /^(?<hour>\d{2}):(?<minute>\d{2})$/u.exec(time);
  if (!dateParts || !timeParts) {
    return null;
  }
  const [year, month, day] = dateParts.slice(1).map(Number);
  const [hour, minute] = timeParts.slice(1).map(Number);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59
  ) {
    return null;
  }
  const parsed = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
};

/** Returns a plain-language error, or null when the slot is bookable. */
export const validateLaterSlot = (
  date: string,
  time: string,
  now: Date = new Date()
): string | null => {
  if (!date || !time) {
    return "Pick a day and time.";
  }
  const start = parseLocalDateTime(date, time);
  if (!start) {
    return "Pick a valid day and time.";
  }
  if (start.getTime() <= now.getTime()) {
    return "Pick a time in the future.";
  }
  const latest = addDays(now, LATER_DAYS_AHEAD);
  latest.setHours(23, 59, 59, 999);
  if (start.getTime() > latest.getTime()) {
    return `Pick a day in the next ${LATER_DAYS_AHEAD} days.`;
  }
  const hour = start.getHours();
  if (hour < OPEN_HOUR || hour >= CLOSE_HOUR) {
    return `Book between ${OPEN_HOUR} AM and ${CLOSE_HOUR - 12} PM.`;
  }
  return null;
};

/* ---------- Order helpers ---------- */

export const PRESENCE_CHECKED_STATUSES = new Set<CastingOrderStatus>([
  "arrived",
  "accepted",
  "en_route",
  "offered",
  "requested",
]);
export const ON_THE_WAY_STATUSES = new Set<CastingOrderStatus>([
  "accepted",
  "arrived",
  "en_route",
]);
export const CANCELLABLE_STATUSES = new Set<CastingOrderStatus>([
  "accepted",
  "arrived",
  "draft",
  "en_route",
  "offered",
  "requested",
]);
export const ACTIVE_STATUSES = new Set<CastingOrderStatus>([
  "accepted",
  "arrived",
  "en_route",
  "offered",
  "recording",
  "requested",
  "uploading",
]);

export const orderCode = (order: Pick<CastingOrder, "code" | "id">) =>
  order.code && order.code.length > 0
    ? order.code
    : `RC-${order.id.slice(0, 4).toUpperCase()}`;

export const orderBaseCents = (
  order: Pick<CastingOrder, "priceCents" | "tipCents">
) => Math.max(0, (order.priceCents ?? 0) - (order.tipCents ?? 0));

/** Caster keeps 90% of the price plus 100% of the tip. */
export const orderPayoutCents = (
  order: Pick<CastingOrder, "priceCents" | "tipCents" | "payoutCents">
) => {
  if (typeof order.payoutCents === "number") {
    return order.payoutCents;
  }
  const tip = order.tipCents ?? 0;
  const base = orderBaseCents(order);
  return tip + Math.round(base * (1 - PLATFORM_SHARE));
};

export const orderModeLabel = (order: Pick<CastingOrder, "mode">) =>
  order.mode === "live" ? "Live stream" : "Record it";

export const orderModeShort = (order: Pick<CastingOrder, "mode">) =>
  order.mode === "live" ? "Live" : "Record";

export const formatCourt = (order: Pick<CastingOrder, "courtLabel">) => {
  const label = order.courtLabel?.trim();
  if (!label || /^(?:not\s*sure|unsure|tbd)$/iu.test(label)) {
    return "Court not sure";
  }
  return /^court\b/iu.test(label) ? label : `Court ${label}`;
};

export const formatOrderLength = (
  order: Pick<CastingOrder, "package" | "requestedHours">
) => {
  if (order.package === "tournament") {
    const blocks = Math.max(
      1,
      Math.round(order.requestedHours / TOURNAMENT_BLOCK_HOURS)
    );
    return blocks === 1
      ? "4-hour block"
      : `${blocks} blocks · ${order.requestedHours} hrs`;
  }
  return `${order.requestedHours} hr${order.requestedHours === 1 ? "" : "s"}`;
};

/** Orders booked for right now start within 10 minutes of being placed. */
export const isAsapOrder = (
  order: Pick<CastingOrder, "createdAt" | "startsAt">
) => {
  const starts = Date.parse(order.startsAt);
  const created = order.createdAt ? Date.parse(order.createdAt) : starts;
  return Number.isFinite(created) && starts - created <= 10 * 60_000;
};

/** "ASAP" for orders booked for right now, else a short date and time. */
export const formatOrderWhen = (
  order: Pick<CastingOrder, "createdAt" | "startsAt">
) => {
  if (isAsapOrder(order)) {
    return "ASAP";
  }
  return formatDateAndTime(order.startsAt, { weekday: true });
};

export const ORDER_STATUS_LABEL: Record<CastingOrderStatus, string> = {
  accepted: "Caster assigned",
  arrived: "Caster arrived",
  cancelled: "Cancelled",
  completed: "Delivered",
  declined: "Declined",
  draft: "Draft",
  en_route: "On the way",
  failed: "Failed",
  offered: "Finding a caster",
  recording: "Recording",
  requested: "Finding a caster",
  uploading: "Uploading",
};

export const orderStatusTone = (status: CastingOrderStatus) => {
  if (status === "completed") {
    return "done" as const;
  }
  if (status === "cancelled" || status === "declined" || status === "failed") {
    return "muted" as const;
  }
  return "active" as const;
};

export interface TicketStep {
  key: string;
  label: string;
  state: "current" | "done" | "todo";
}

const TIMELINE: { key: string; label: string }[] = [
  { key: "paid", label: "Paid" },
  { key: "finding", label: "Finding caster" },
  { key: "assigned", label: "Caster assigned" },
  { key: "en_route", label: "On the way" },
  { key: "arrived", label: "Arrived" },
  { key: "recording", label: "Recording" },
  { key: "uploading", label: "Uploading" },
  { key: "delivered", label: "Delivered" },
];

const statusStepIndex = (order: CastingOrder): number => {
  switch (order.status) {
    case "draft": {
      return 0;
    }
    case "requested":
    case "offered": {
      return order.paymentStatus === "paid" || (order.priceCents ?? 0) === 0
        ? 1
        : 0;
    }
    case "accepted": {
      return 2;
    }
    case "en_route": {
      return 3;
    }
    case "arrived": {
      return 4;
    }
    case "recording": {
      return 5;
    }
    case "uploading": {
      return 6;
    }
    case "completed": {
      return 7;
    }
    default: {
      return -1;
    }
  }
};

/** Paid → Finding caster → Caster assigned → On the way → Arrived → Recording → Uploading → Delivered. */
const timelineState = (index: number, current: number) => {
  if (index < current) {
    return "done" as const;
  }
  return index === current ? ("current" as const) : ("todo" as const);
};

export const orderTimeline = (order: CastingOrder): TicketStep[] => {
  if (order.status === "completed") {
    return TIMELINE.map((step) => ({ ...step, state: "done" as const }));
  }
  const current = statusStepIndex(order);
  if (current < 0) {
    return TIMELINE.map((step, index) => ({
      ...step,
      state:
        index === 0 &&
        (order.paymentStatus === "paid" || (order.priceCents ?? 0) === 0)
          ? ("done" as const)
          : ("todo" as const),
    }));
  }
  return TIMELINE.map((step, index) => ({
    ...step,
    state: timelineState(index, current),
  }));
};

export interface CancelTerms {
  canCancel: boolean;
  feeCents: number;
  refundCents: number;
  summary: string;
  warning: string;
}

/** Cancellation refund rules (spec §10). */
export const cancelTerms = (order: CastingOrder): CancelTerms => {
  if (!CANCELLABLE_STATUSES.has(order.status)) {
    const recordingStarted = ["completed", "recording", "uploading"].includes(
      order.status
    );
    return {
      canCancel: false,
      feeCents: 0,
      refundCents: 0,
      summary: "This order can't be cancelled.",
      warning: recordingStarted
        ? "Recording has started, so leaving the park or cancelling does nothing."
        : "This order is already closed.",
    };
  }
  const preview = order.cancelPreview;
  if (preview?.cancellable) {
    const { feeCents, refundCents } = preview;
    if (feeCents > 0) {
      return {
        canCancel: true,
        feeCents,
        refundCents,
        summary: `You'll get ${formatMoney(refundCents)} back. ${formatMoney(feeCents)} goes to your caster for the trip.`,
        warning: `Your caster is already on the way. Cancelling now keeps a ${formatMoney(feeCents)} trip fee; the rest is refunded.`,
      };
    }
    return {
      canCancel: true,
      feeCents: 0,
      refundCents,
      summary: "Full refund",
      warning:
        refundCents > 0
          ? `No trip fee applies, so you'll get ${formatMoney(refundCents)} back.`
          : "No caster has accepted yet, so you'll get a full refund.",
    };
  }
  const price = order.priceCents ?? 0;
  const paid = order.paymentStatus === "paid" || price === 0;
  if (ON_THE_WAY_STATUSES.has(order.status)) {
    const feeCents = paid ? Math.min(TRIP_FEE_CENTS, price) : 0;
    const refundCents = paid ? Math.max(0, price - feeCents) : 0;
    return {
      canCancel: true,
      feeCents,
      refundCents,
      summary: `You'll get ${formatMoney(refundCents)} back. ${formatMoney(feeCents)} goes to your caster for the trip.`,
      warning: `Your caster is already on the way. Cancelling now keeps a ${formatMoney(feeCents)} trip fee; the rest is refunded.`,
    };
  }
  return {
    canCancel: true,
    feeCents: 0,
    refundCents: paid ? price : 0,
    summary: "Full refund",
    warning: "No caster has accepted yet, so you'll get a full refund.",
  };
};

/* ---------- API adapter ---------- */

const apiBase = () => `${env.VITE_SERVER_URL.replace(/\/+$/u, "")}/api/v1`;

export class CastingApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "CastingApiError";
    this.status = status;
  }
}

export const isNotAvailableError = (error: unknown) =>
  error instanceof CastingApiError &&
  (error.status === 404 || error.status === 405 || error.status === 501);

interface RequestOptions {
  body?: unknown;
  method?: "DELETE" | "GET" | "PATCH" | "POST";
}

async function castingRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { body, method = "GET" } = options;
  const response = await fetch(`${apiBase()}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "include",
    headers:
      body === undefined ? undefined : { "content-type": "application/json" },
    method,
  });
  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const record = (parsed ?? {}) as {
      error?: string;
      message?: string;
    };
    throw new CastingApiError(
      record.message ?? record.error ?? `Request failed (${response.status})`,
      response.status
    );
  }
  return parsed as T;
}

export interface CreateCastingOrderInput {
  challengeId?: string;
  courtLabel?: string;
  currency?: string;
  endsAt?: string;
  mode?: CastingMode;
  notes?: string;
  package: CasterPackage;
  priceCents: number;
  requestedHours: number;
  startsAt: string;
  venueId?: string;
}

export const castingOrdersApi = {
  arrive: async (id: string, lat: number, lng: number) => {
    try {
      return await castingRequest<{
        dispatchedAt?: string | null;
        presenceDeadlineAt: string | null;
        status: CastingOrderStatus;
      }>(`/casting-jobs/${encodeURIComponent(id)}/arrive`, {
        body: { lat, lng },
        method: "POST",
      });
    } catch (error) {
      if (isNotAvailableError(error)) {
        return castingRequest<{
          presenceDeadlineAt: string | null;
          status: CastingOrderStatus;
        }>(`/casting-jobs/${encodeURIComponent(id)}/presence`, {
          body: { inside: true },
          method: "POST",
        });
      }
      throw error;
    }
  },
  create: (body: CreateCastingOrderInput) =>
    castingRequest<{ job: CastingOrder }>("/casting-jobs", {
      body,
      method: "POST",
    }),
  deliver: (id: string, videoId: string) =>
    castingRequest<{
      id: string;
      rawVideoId: string;
      visibility: "private";
    }>(`/casting-jobs/${encodeURIComponent(id)}/deliver`, {
      body: { videoId },
      method: "POST",
    }),
  get: (id: string) =>
    castingRequest<{ job: CastingOrder }>(
      `/casting-jobs/${encodeURIComponent(id)}`
    ),
  hub: () => castingRequest<CasterHub>("/casting-jobs/caster/hub"),
  list: () => castingRequest<{ jobs: CastingOrder[] }>("/casting-jobs"),
  meetup: (id: string, code: string) =>
    castingRequest<{ metAt: string; status: CastingOrderStatus }>(
      `/casting-jobs/${encodeURIComponent(id)}/meetup`,
      { body: { code }, method: "POST" }
    ),
  pay: (id: string) =>
    castingRequest<{ alreadyPaid?: boolean; url?: string }>(
      `/stripe/casting-jobs/${encodeURIComponent(id)}/pay`,
      { method: "POST" }
    ),
  presence: (id: string, inside: boolean) =>
    castingRequest<{
      presenceDeadlineAt: string | null;
      status: CastingOrderStatus;
    }>(`/casting-jobs/${encodeURIComponent(id)}/presence`, {
      body: { inside },
      method: "POST",
    }),
  publishVideo: (
    videoId: string,
    body: {
      clipIds?: string[];
      includeFullMatch?: boolean;
      mode: "as_is" | "selected";
      taggedUserIds?: string[];
      title: string;
      visibility?: "friends" | "private" | "public";
    }
  ) =>
    castingRequest<{ clips: unknown[]; video: unknown }>(
      `/videos/${encodeURIComponent(videoId)}/publish`,
      { body, method: "POST" }
    ),
  raiseTip: (id: string, tipCents: number) =>
    castingRequest<unknown>(`/casting-jobs/${encodeURIComponent(id)}/tip`, {
      body: { tipCents },
      method: "POST",
    }),
  rate: (id: string, rating: number) =>
    castingRequest<unknown>(`/casting-jobs/${encodeURIComponent(id)}/rate`, {
      body: { rating },
      method: "POST",
    }),
  redispatch: (id: string) =>
    castingRequest<{ id: string; status: string }>(
      `/casting-jobs/${encodeURIComponent(id)}/redispatch`,
      { method: "POST" }
    ),
  requestExtension: (id: string, hours = 1) =>
    castingRequest<unknown>(
      `/casting-jobs/${encodeURIComponent(id)}/extension`,
      { body: { hours }, method: "POST" }
    ),
  respondExtension: (id: string, approve: boolean) =>
    castingRequest<{ approved?: boolean; checkoutUrl?: null | string }>(
      `/casting-jobs/${encodeURIComponent(id)}/extension/respond`,
      { body: { approve }, method: "POST" }
    ),
  respondOffer: (
    id: string,
    offerId: string,
    status: "accepted" | "declined"
  ) =>
    castingRequest<{ id: string; status: string }>(
      `/casting-jobs/${encodeURIComponent(id)}/offers/${encodeURIComponent(offerId)}/respond`,
      { body: { status }, method: "POST" }
    ),
  setStatus: (id: string, status: CastingOrderStatus) =>
    castingRequest<{ id: string; status: CastingOrderStatus }>(
      `/casting-jobs/${encodeURIComponent(id)}/status`,
      { body: { status }, method: "PATCH" }
    ),
  suggestedClips: async (videoId: string): Promise<SuggestedClip[]> => {
    try {
      const data = await castingRequest<
        | SuggestedClip[]
        | { clips?: SuggestedClip[]; suggestions?: SuggestedClip[] }
      >(`/videos/${encodeURIComponent(videoId)}/suggested-clips`);
      if (Array.isArray(data)) {
        return data;
      }
      return data.suggestions ?? data.clips ?? [];
    } catch (error) {
      if (isNotAvailableError(error)) {
        return [];
      }
      throw error;
    }
  },
};

export const VENUE_SEARCH_PATH = "/venues";

export const venueSearchQuery = (query: string) =>
  castingRequest<{
    venues: {
      city?: string | null;
      id: string;
      name: string;
      state?: string | null;
    }[];
  }>(`${VENUE_SEARCH_PATH}?q=${encodeURIComponent(query.trim())}`);
