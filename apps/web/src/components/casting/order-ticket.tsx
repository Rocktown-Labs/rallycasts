import MuxPlayer from "@mux/mux-player-react/lazy";
import { cn } from "@rallycaststv/ui/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Clock,
  MapPin,
  MessageSquare,
  Phone,
  Scissors,
  Star,
  Video,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { formatCountdown, formatMoney, isInsideVenue } from "@/lib/active-mode";
import { apiClient } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import {
  cancelTerms,
  castingOrdersApi,
  formatCourt,
  formatOrderLength,
  formatOrderWhen,
  isAsapOrder,
  isNotAvailableError,
  orderCode,
  orderModeLabel,
  orderPayoutCents,
  orderStatusTone,
  orderTimeline,
  PRESENCE_CHECKED_STATUSES,
} from "@/lib/casting-orders";
import type {
  CastingOrder,
  CastingOrderStatus,
  CasterHubOffer,
} from "@/lib/casting-orders";
import { readApiJson } from "@/lib/hooks/api";
import { useActiveMode } from "@/lib/hooks/use-active-mode";
import {
  useCasterHub,
  useCastingOrder,
  useCastingOrderActions,
  usePayCastingJob,
} from "@/lib/hooks/use-casting-jobs";
import { useVenue } from "@/lib/hooks/use-venues";
import { startVideoUpload } from "@/lib/video-upload-manager";

import { PostSheet } from "./post-sheet";

const formatSeconds = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
};

const statusPillClass = (status: CastingOrderStatus) => {
  const tone = orderStatusTone(status);
  if (tone === "done") {
    return "bg-primary/15 text-primary";
  }
  if (tone === "muted") {
    return "bg-muted text-muted-foreground";
  }
  return "bg-primary text-primary-foreground";
};

const StatusPill = ({ status }: { status: CastingOrderStatus }) => (
  <span
    className={cn(
      "rounded-full px-2.5 py-1 text-[11px] font-semibold",
      statusPillClass(status)
    )}
  >
    {status === "accepted" ? "Caster assigned" : statusLabel(status)}
  </span>
);

const statusLabel = (status: CastingOrderStatus) => {
  switch (status) {
    case "accepted": {
      return "Caster assigned";
    }
    case "arrived": {
      return "Arrived";
    }
    case "cancelled": {
      return "Cancelled";
    }
    case "completed": {
      return "Delivered";
    }
    case "declined": {
      return "Declined";
    }
    case "draft": {
      return "Draft";
    }
    case "en_route": {
      return "On the way";
    }
    case "failed": {
      return "Failed";
    }
    case "offered":
    case "requested": {
      return "Finding caster";
    }
    case "recording": {
      return "Recording";
    }
    case "uploading": {
      return "Uploading";
    }
    default: {
      return status;
    }
  }
};

const Dialog = ({
  children,
  title,
  titleId,
}: {
  children: ReactNode;
  title: string;
  titleId: string;
}) => (
  <div
    aria-labelledby={titleId}
    aria-modal="true"
    className="fixed inset-0 z-50 grid place-items-end bg-black/60 p-0 sm:place-items-center sm:p-4"
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Fixed overlay dialog; native dialog needs showModal for focus trapping.
    role="dialog"
  >
    <div className="bg-card border-border max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-t-2xl border p-5 sm:rounded-xl">
      <h2 className="text-lg font-bold" id={titleId}>
        {title}
      </h2>
      {children}
    </div>
  </div>
);

const OrderTimeline = ({ order }: { order: CastingOrder }) => {
  const steps = orderTimeline(order);
  return (
    <ol
      aria-label="Order progress"
      className="border-border bg-card grid grid-cols-4 gap-x-2 gap-y-3 rounded-xl border p-4 sm:grid-cols-8"
      data-testid="order-timeline"
    >
      {steps.map((step) => (
        <li
          className="flex flex-col items-center gap-1.5 text-center"
          key={step.key}
        >
          <span
            className={cn(
              "flex size-6 items-center justify-center rounded-full border text-[10px] font-bold",
              step.state === "done" &&
                "border-primary bg-primary text-primary-foreground",
              step.state === "current" &&
                "border-primary bg-primary/10 text-primary",
              step.state === "todo" && "border-border text-muted-foreground"
            )}
          >
            {step.state === "done" ? <Check className="size-3.5" /> : null}
          </span>
          <span
            className={cn(
              "text-[10px] leading-tight",
              step.state === "todo" ? "text-muted-foreground" : "font-semibold"
            )}
          >
            {step.label}
          </span>
        </li>
      ))}
    </ol>
  );
};

const MeetupCodeCard = ({ code }: { code: string }) => (
  <section
    className="border-primary/40 bg-primary/5 rounded-xl border p-4"
    data-testid="meetup-code"
  >
    <p className="text-primary text-xs font-semibold uppercase">Meet-up code</p>
    <div className="mt-2 flex gap-2">
      {code.split("").map((digit, index) => (
        <span
          // oxlint-disable-next-line no-array-index-key -- one box per digit
          key={`${digit}-${index}`}
          className="border-border bg-card flex size-12 items-center justify-center rounded-lg border text-2xl font-bold tabular-nums"
        >
          {digit}
        </span>
      ))}
    </div>
    <p className="text-muted-foreground mt-2 text-xs">
      Show this to your caster. They enter it at the court to start recording.
    </p>
  </section>
);

const PresencePrompt = ({
  busy,
  deadlineAt,
  onCancel,
  onStillHere,
  venueName,
}: {
  busy: boolean;
  deadlineAt: string;
  onCancel: () => void;
  onStillHere: () => void;
  venueName: string;
}) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const remaining = Math.max(0, Date.parse(deadlineAt) - now);
  return (
    <Dialog title={`Still at ${venueName}?`} titleId="presence-title">
      <p className="text-muted-foreground mt-2 text-sm">
        Your caster is on the way. Confirm you&apos;re still at the park or
        cancel the order.
      </p>
      <p className="mt-3 text-center text-3xl font-bold tabular-nums">
        {formatCountdown(remaining)}
      </p>
      <p className="text-muted-foreground mt-1 text-center text-xs">
        If you don&apos;t answer, the order cancels automatically.
      </p>
      <div className="mt-4 grid gap-2">
        <button
          className="bg-primary text-primary-foreground hover:bg-primary/90 h-11 rounded-lg text-sm font-semibold disabled:opacity-60"
          disabled={busy}
          onClick={onStillHere}
          type="button"
        >
          I&apos;m still here
        </button>
        <button
          className="border-border bg-background hover:bg-muted h-11 rounded-lg border text-sm font-semibold disabled:opacity-60"
          disabled={busy}
          onClick={onCancel}
          type="button"
        >
          Cancel order
        </button>
      </div>
    </Dialog>
  );
};

const CancelDialog = ({
  busy,
  onClose,
  onConfirm,
  order,
}: {
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  order: CastingOrder;
}) => {
  const terms = cancelTerms(order);
  return (
    <Dialog title="Cancel this order?" titleId="cancel-title">
      <p className="text-muted-foreground mt-2 text-sm">{terms.warning}</p>
      <p className="mt-2 text-sm font-semibold">{terms.summary}</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          className="border-border bg-background hover:bg-muted h-11 rounded-lg border text-sm font-semibold"
          onClick={onClose}
          type="button"
        >
          Keep order
        </button>
        <button
          className="bg-primary text-primary-foreground hover:bg-primary/90 h-11 rounded-lg text-sm font-semibold disabled:opacity-60"
          disabled={busy}
          onClick={onConfirm}
          type="button"
        >
          {busy ? "Cancelling…" : "Cancel order"}
        </button>
      </div>
    </Dialog>
  );
};

const TipDialog = ({
  busy,
  onClose,
  onConfirm,
  order,
}: {
  busy: boolean;
  onClose: () => void;
  onConfirm: (addCents: number) => void;
  order: CastingOrder;
}) => {
  const [amount, setAmount] = useState(500);
  return (
    <Dialog title="Raise the tip" titleId="tip-title">
      <p className="text-muted-foreground mt-2 text-sm">
        Current tip {formatMoney(order.tipCents ?? 0)}. 100% of your tip goes to
        your caster.
      </p>
      <div className="mt-4 grid grid-cols-3 gap-2">
        {[500, 1000, 2000].map((cents) => (
          <button
            aria-pressed={amount === cents}
            className={cn(
              "h-11 rounded-lg border text-sm font-semibold",
              amount === cents
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background hover:bg-muted"
            )}
            key={cents}
            onClick={() => setAmount(cents)}
            type="button"
          >
            +{formatMoney(cents)}
          </button>
        ))}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          className="border-border bg-background hover:bg-muted h-11 rounded-lg border text-sm font-semibold"
          onClick={onClose}
          type="button"
        >
          Not now
        </button>
        <button
          className="bg-primary text-primary-foreground hover:bg-primary/90 h-11 rounded-lg text-sm font-semibold disabled:opacity-60"
          disabled={busy}
          onClick={() => onConfirm(amount)}
          type="button"
        >
          {busy ? "Adding…" : `Add ${formatMoney(amount)}`}
        </button>
      </div>
    </Dialog>
  );
};

const RateDialog = ({
  busy,
  onClose,
  onConfirm,
}: {
  busy: boolean;
  onClose: () => void;
  onConfirm: (rating: number) => void;
}) => {
  const [rating, setRating] = useState(5);
  return (
    <Dialog title="Rate your caster" titleId="rate-title">
      <p className="text-muted-foreground mt-2 text-sm">
        How did the recording go?
      </p>
      <div className="mt-3 flex justify-center gap-2">
        {[1, 2, 3, 4, 5].map((value) => (
          <button
            aria-label={`${value} star${value === 1 ? "" : "s"}`}
            aria-pressed={rating >= value}
            className="p-1"
            key={value}
            onClick={() => setRating(value)}
            type="button"
          >
            <Star
              className={cn(
                "size-7",
                rating >= value
                  ? "fill-primary text-primary"
                  : "text-muted-foreground"
              )}
            />
          </button>
        ))}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          className="border-border bg-background hover:bg-muted h-11 rounded-lg border text-sm font-semibold"
          onClick={onClose}
          type="button"
        >
          Later
        </button>
        <button
          className="bg-primary text-primary-foreground hover:bg-primary/90 h-11 rounded-lg text-sm font-semibold disabled:opacity-60"
          disabled={busy}
          onClick={() => onConfirm(rating)}
          type="button"
        >
          {busy ? "Sending…" : "Submit rating"}
        </button>
      </div>
    </Dialog>
  );
};

const playbackMessage = (rawVideoId: string | null, isLoading: boolean) => {
  if (!rawVideoId) {
    return "Your raw video will appear here once your caster finishes uploading.";
  }
  return isLoading
    ? "Preparing your raw footage…"
    : "Raw footage is still processing. Check back shortly.";
};

const RawVideoPanel = ({
  defaultTitle,
  order,
}: {
  defaultTitle: string;
  order: CastingOrder;
}) => {
  const rawVideoId = order.rawVideoId ?? null;
  const [postOpen, setPostOpen] = useState(false);
  const playback = useQuery({
    enabled: Boolean(rawVideoId),
    queryFn: () =>
      readApiJson(
        apiClient.api.v1.videos[":id"].playback.$get({
          param: { id: rawVideoId ?? "" },
        })
      ),
    queryKey: ["video-playback", rawVideoId],
  });
  const suggestions = useQuery({
    enabled: Boolean(rawVideoId),
    queryFn: () => castingOrdersApi.suggestedClips(rawVideoId ?? ""),
    queryKey: ["casting-order", order.id, "suggestions", rawVideoId],
  });
  const suggested = suggestions.data ?? [];
  const playbackUrl = playback.data?.playbackUrl;

  return (
    <>
      <section className="space-y-3" data-testid="delivered-video">
        <div className="border-border overflow-hidden rounded-xl border bg-black">
          {playbackUrl ? (
            <MuxPlayer
              accentColor="hsl(var(--primary))"
              metadata={{ video_id: rawVideoId ?? undefined }}
              src={playbackUrl}
              style={{ aspectRatio: "16 / 9", width: "100%" }}
            />
          ) : (
            <div className="grid aspect-video place-items-center p-6 text-center text-sm text-white/70">
              {playbackMessage(rawVideoId, playback.isLoading)}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            className="border-border bg-card hover:bg-muted inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold disabled:opacity-50"
            disabled={!rawVideoId}
            onClick={() => setPostOpen(true)}
            type="button"
          >
            <Video className="size-4" />
            Post as is
          </button>
          <Link
            className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-11 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold"
            params={{ id: order.id }}
            to="/u/casts/$id/clip"
          >
            <Scissors className="size-4" />
            Edit and clip
          </Link>
        </div>

        {suggested.length > 0 ? (
          <div data-testid="suggested-clips">
            <p className="text-muted-foreground text-xs font-semibold uppercase">
              Recommended clips
            </p>
            <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
              {suggested.map((clip) => (
                <Link
                  className="border-border bg-card hover:border-primary/50 w-44 shrink-0 rounded-lg border p-3"
                  key={clip.id}
                  params={{ id: order.id }}
                  search={{
                    end: Math.round(clip.endSeconds),
                    start: Math.round(clip.startSeconds),
                  }}
                  to="/u/casts/$id/clip"
                >
                  <p className="truncate text-sm font-semibold">
                    {clip.label || "Rally"}
                  </p>
                  <p className="text-muted-foreground mt-0.5 text-[11px] tabular-nums">
                    {formatSeconds(clip.startSeconds)} –{" "}
                    {formatSeconds(clip.endSeconds)}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <PostSheet
        defaultTitle={defaultTitle}
        onClose={() => setPostOpen(false)}
        open={postOpen}
        rawVideoId={rawVideoId}
      />
    </>
  );
};

const currentPosition = () =>
  // oxlint-disable-next-line promise/avoid-new -- Geolocation uses callbacks; wrap once in a promise.
  new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Location is not available on this device."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      () =>
        reject(
          new Error("Turn on location so we can confirm you're at the park.")
        ),
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  });

// oxlint-disable-next-line complexity -- Requester ticket branches on the full order lifecycle and dialogs.
const RequesterTicket = ({
  order,
  venueName,
}: {
  order: CastingOrder;
  venueName: string;
}) => {
  const actions = useCastingOrderActions();
  const payOrder = usePayCastingJob();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [tipOpen, setTipOpen] = useState(false);
  const [rateOpen, setRateOpen] = useState(false);
  const [dialogBusy, setDialogBusy] = useState(false);

  const terms = cancelTerms(order);
  const closed =
    order.status === "cancelled" ||
    order.status === "declined" ||
    order.status === "failed";
  const extensionPending =
    Boolean(order.extensionRequestedHours) &&
    order.status === "recording" &&
    !closed;
  const laterBooking = !isAsapOrder(order);
  const unpaid =
    order.paymentStatus !== "paid" &&
    (order.priceCents ?? 0) > 0 &&
    !closed &&
    order.status !== "completed";

  const showPresence =
    Boolean(order.presenceDeadlineAt) &&
    PRESENCE_CHECKED_STATUSES.has(order.status);

  const run = async (label: string, task: () => Promise<unknown>) => {
    setDialogBusy(true);
    try {
      await task();
      toast.success(label);
    } catch (error) {
      if (isNotAvailableError(error)) {
        toast.message("This feature is rolling out soon.");
      } else {
        toast.error(
          error instanceof Error ? error.message : "Something went wrong."
        );
      }
    } finally {
      setDialogBusy(false);
    }
  };

  const stillHere = () =>
    void run("Thanks — we'll let your caster know.", () =>
      actions.presence.mutateAsync({ id: order.id, inside: true })
    );

  const payNow = () =>
    void run("Opening secure checkout…", async () => {
      const result = await payOrder.mutateAsync(order.id);
      if (result.url) {
        window.location.assign(result.url);
      }
    });

  const cancelOrder = () =>
    void run("Order cancelled.", async () => {
      await actions.status.mutateAsync({ id: order.id, status: "cancelled" });
      setCancelOpen(false);
    });

  const hereNow = () =>
    void run("We'll let casters know you're at the park.", async () => {
      const position = await currentPosition();
      await actions.arrive.mutateAsync({
        id: order.id,
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      });
    });

  const raiseTip = (addCents: number) =>
    void run("Tip added. Thank you!", async () => {
      await actions.raiseTip.mutateAsync({ id: order.id, tipCents: addCents });
      setTipOpen(false);
    });

  const submitRate = (rating: number) =>
    void run("Thanks for rating your caster.", async () => {
      await actions.rate.mutateAsync({ id: order.id, rating });
      setRateOpen(false);
    });

  const respondExtension = (approve: boolean) =>
    void run(
      approve ? "Extra hour approved." : "Extra hour declined.",
      async () => {
        const result = await actions.respondExtension.mutateAsync({
          approve,
          id: order.id,
        });
        if (result?.checkoutUrl) {
          window.location.assign(result.checkoutUrl);
        }
      }
    );

  return (
    <>
      {showPresence && order.presenceDeadlineAt ? (
        <PresencePrompt
          busy={dialogBusy}
          deadlineAt={order.presenceDeadlineAt}
          onCancel={cancelOrder}
          onStillHere={stillHere}
          venueName={venueName}
        />
      ) : null}

      <div className="space-y-4">
        {order.meetupCode && !closed && order.status !== "completed" ? (
          <MeetupCodeCard code={order.meetupCode} />
        ) : null}

        {extensionPending ? (
          <section
            className="border-primary/40 bg-primary/5 rounded-xl border p-4"
            data-testid="extension-request"
          >
            <p className="font-semibold">
              Your caster asked for +{order.extensionRequestedHours} hour
              {order.extensionRequestedHours === 1 ? "" : "s"}
            </p>
            <p className="text-muted-foreground mt-1 text-sm">
              Approve to keep recording for{" "}
              {formatMoney(2500 * (order.extensionRequestedHours ?? 1))} more.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                className="border-border bg-background hover:bg-muted h-10 rounded-lg border text-sm font-semibold disabled:opacity-60"
                disabled={dialogBusy}
                onClick={() => respondExtension(false)}
                type="button"
              >
                Decline
              </button>
              <button
                className="bg-primary text-primary-foreground hover:bg-primary/90 h-10 rounded-lg text-sm font-semibold disabled:opacity-60"
                disabled={dialogBusy}
                onClick={() => respondExtension(true)}
                type="button"
              >
                Approve
              </button>
            </div>
          </section>
        ) : null}

        {order.casterUserId ? (
          <section className="border-border bg-card flex items-center gap-3 rounded-xl border p-4">
            <span className="bg-primary/15 text-primary flex size-10 shrink-0 items-center justify-center rounded-full font-bold">
              {(order.casterName ?? "C").charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">
                {order.casterName ?? "Your caster"}
              </p>
              <p className="text-muted-foreground text-xs">
                {statusLabel(order.status)} · {formatOrderLength(order)} ·{" "}
                {orderModeLabel(order)}
              </p>
            </div>
            <Link
              aria-label="Message your caster"
              className="border-border bg-background hover:bg-muted flex size-10 items-center justify-center rounded-lg border"
              to="/u/messages"
            >
              <MessageSquare className="size-4" />
            </Link>
            <button
              aria-label="Call your caster"
              className="border-border bg-background hover:bg-muted flex size-10 items-center justify-center rounded-lg border"
              onClick={() =>
                toast.message(
                  "Calling opens once your caster shares their number."
                )
              }
              type="button"
            >
              <Phone className="size-4" />
            </button>
          </section>
        ) : null}

        {laterBooking &&
        ["requested", "offered", "accepted", "en_route"].includes(
          order.status
        ) ? (
          <button
            className="border-primary text-primary hover:bg-primary/10 h-11 w-full rounded-lg border text-sm font-semibold disabled:opacity-60"
            disabled={dialogBusy}
            onClick={hereNow}
            type="button"
          >
            I&apos;m here
          </button>
        ) : null}

        {unpaid ? (
          <button
            className="bg-primary text-primary-foreground hover:bg-primary/90 h-11 w-full rounded-lg text-sm font-semibold disabled:opacity-60"
            disabled={dialogBusy}
            onClick={payNow}
            type="button"
          >
            Pay {formatMoney(order.priceCents ?? 0)}
          </button>
        ) : null}

        {order.status === "requested" || order.status === "offered" ? (
          <p className="text-muted-foreground text-center text-xs">
            {unpaid
              ? "Complete payment so we can send your request to casters nearby."
              : "We're finding a caster nearby. You'll get a notification when one accepts."}
          </p>
        ) : null}

        {order.status === "completed" ? (
          <RawVideoPanel
            defaultTitle={`${venueName} · ${formatCourt(order)}`}
            order={order}
          />
        ) : null}

        {["accepted", "en_route", "arrived", "recording", "uploading"].includes(
          order.status
        ) ? (
          <div className="grid grid-cols-2 gap-2">
            <button
              className="border-border bg-card hover:bg-muted h-10 rounded-lg border text-sm font-semibold disabled:opacity-60"
              disabled={dialogBusy}
              onClick={() => setTipOpen(true)}
              type="button"
            >
              Raise tip
            </button>
            {terms.canCancel ? (
              <button
                className="border-border bg-card hover:bg-muted h-10 rounded-lg border text-sm font-semibold disabled:opacity-60"
                disabled={dialogBusy}
                onClick={() => setCancelOpen(true)}
                type="button"
              >
                Cancel order
              </button>
            ) : (
              <span className="border-border text-muted-foreground flex h-10 items-center justify-center rounded-lg border text-xs">
                Recording started
              </span>
            )}
          </div>
        ) : null}

        {order.status === "completed" ? (
          <div
            className="grid grid-cols-2 gap-2"
            data-testid="delivered-actions"
          >
            <button
              className="border-border bg-card hover:bg-muted h-10 rounded-lg border text-sm font-semibold"
              onClick={() => setTipOpen(true)}
              type="button"
            >
              Add a tip
            </button>
            <button
              className="border-border bg-card hover:bg-muted h-10 rounded-lg border text-sm font-semibold"
              onClick={() => setRateOpen(true)}
              type="button"
            >
              Rate caster
            </button>
          </div>
        ) : null}

        {terms.canCancel && !closed ? (
          <p className="text-muted-foreground text-center text-[11px]">
            {terms.summary}
          </p>
        ) : null}
      </div>

      {cancelOpen ? (
        <CancelDialog
          busy={dialogBusy}
          onClose={() => setCancelOpen(false)}
          onConfirm={cancelOrder}
          order={order}
        />
      ) : null}
      {tipOpen ? (
        <TipDialog
          busy={dialogBusy}
          onClose={() => setTipOpen(false)}
          onConfirm={raiseTip}
          order={order}
        />
      ) : null}
      {rateOpen ? (
        <RateDialog
          busy={dialogBusy}
          onClose={() => setRateOpen(false)}
          onConfirm={submitRate}
        />
      ) : null}
    </>
  );
};

const OfferCountdown = ({ expiresAt }: { expiresAt: string }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const remaining = Math.max(0, Date.parse(expiresAt) - now);
  if (remaining <= 0) {
    return <span className="text-muted-foreground text-xs">Offer expired</span>;
  }
  return (
    <span className="text-primary text-xs font-semibold tabular-nums">
      {formatCountdown(remaining)} to respond
    </span>
  );
};

const RecordCheck = ({
  done,
  label,
  sub,
}: {
  done: boolean;
  label: string;
  sub?: string;
}) => (
  <li className="flex items-start gap-2.5">
    <span
      className={cn(
        "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border",
        done
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border text-muted-foreground"
      )}
    >
      {done ? <Check className="size-3" /> : null}
    </span>
    <span className="min-w-0">
      <span
        className={cn("block text-sm font-medium", done && "text-foreground")}
      >
        {label}
      </span>
      {sub ? (
        <span className="text-muted-foreground block text-xs">{sub}</span>
      ) : null}
    </span>
  </li>
);

const CasterRecordingView = ({
  busy,
  onFinish,
  onRequestExtension,
  order,
}: {
  busy: boolean;
  onFinish: () => void;
  onRequestExtension: () => void;
  order: CastingOrder;
}) => {
  // oxlint-disable-next-line react/hook-use-state -- Start time is read once when the recording view mounts.
  const [startedAt] = useState(() =>
    Date.parse(order.updatedAt ?? new Date().toISOString())
  );
  const [now, setNow] = useState(() => Date.now());
  const [paused, setPaused] = useState(false);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [pausedTotal, setPausedTotal] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsedMs = Math.max(
    0,
    now - startedAt - pausedTotal - (paused && pausedAt ? now - pausedAt : 0)
  );
  const endsAt = order.endsAt
    ? Date.parse(order.endsAt)
    : startedAt + 3_600_000;

  return (
    <section
      className="border-border bg-card rounded-xl border p-5"
      data-testid="recording-view"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-primary flex items-center gap-2 text-xs font-semibold uppercase">
          <span className="bg-primary size-2 animate-pulse rounded-full" />
          Recording
        </p>
        <span className="text-muted-foreground text-xs">
          {formatCourt(order)}
        </span>
      </div>
      <p className="mt-3 text-center text-5xl font-bold tabular-nums">
        {formatSeconds(elapsedMs / 1000)}
      </p>
      <p className="text-muted-foreground mt-1 text-center text-xs">
        {formatCountdown(Math.max(0, endsAt - now))} left in this booking
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="border-border rounded-lg border p-3 text-center">
          <p className="text-muted-foreground text-[11px] uppercase">
            You earn
          </p>
          <p className="mt-1 text-xl font-bold tabular-nums">
            {formatMoney(orderPayoutCents(order))}
          </p>
        </div>
        <div className="border-border rounded-lg border p-3 text-center">
          <p className="text-muted-foreground text-[11px] uppercase">Status</p>
          <p className="mt-1 text-sm font-semibold">
            {paused ? "Paused" : "Recording"}
          </p>
        </div>
      </div>
      <p className="text-muted-foreground mt-3 text-center text-[11px]">
        Raw footage only. Your player gets it after upload and clips it.
      </p>
      <div className="mt-4 grid gap-2">
        <button
          className="border-border bg-background hover:bg-muted h-11 rounded-lg border text-sm font-semibold disabled:opacity-60"
          disabled={busy}
          onClick={onRequestExtension}
          type="button"
        >
          +1 hour · ask player
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button
            className="border-border bg-background hover:bg-muted h-11 rounded-lg border text-sm font-semibold"
            onClick={() => {
              if (paused && pausedAt) {
                setPausedTotal((total) => total + (Date.now() - pausedAt));
                setPausedAt(null);
                setPaused(false);
              } else {
                setPausedAt(Date.now());
                setPaused(true);
              }
            }}
            type="button"
          >
            {paused ? "Resume" : "Pause"}
          </button>
          <button
            className="bg-primary text-primary-foreground hover:bg-primary/90 h-11 rounded-lg text-sm font-semibold disabled:opacity-60"
            disabled={busy}
            onClick={onFinish}
            type="button"
          >
            Finish & upload
          </button>
        </div>
      </div>
    </section>
  );
};

const startUnlockHint = (atPark: boolean, courtConfirmed: boolean) => {
  if (!atPark) {
    return "Start recording unlocks when GPS shows you at the park.";
  }
  if (!courtConfirmed) {
    return "Confirm you're at the court.";
  }
  return "Enter the player's code to unlock recording.";
};

// oxlint-disable-next-line complexity -- Meet-up checklist branches on GPS, court and code confirmation.
const CasterMeetingCard = ({
  atPark,
  busy,
  onConfirmMeetup,
  onStartRecording,
  order,
  venueName,
}: {
  atPark: boolean;
  busy: boolean;
  onConfirmMeetup: (code: string) => Promise<boolean>;
  onStartRecording: () => void;
  order: CastingOrder;
  venueName: string;
}) => {
  const [courtConfirmed, setCourtConfirmed] = useState(false);
  const [code, setCode] = useState("");
  const met = Boolean(order.metAt);
  const canStart = atPark && courtConfirmed && (order.meetupCode ? met : true);

  return (
    <section
      className="border-border bg-card space-y-4 rounded-xl border p-4"
      data-testid="meetup-check"
    >
      <div>
        <p className="text-muted-foreground text-xs font-semibold uppercase">
          Before you record
        </p>
        <ul className="mt-3 space-y-3">
          <RecordCheck
            done={atPark}
            label={atPark ? `You're at ${venueName}` : `Head to ${venueName}`}
            sub={
              atPark
                ? "GPS confirmed you're inside the park"
                : "We need your location at the park to start"
            }
          />
          <li>
            <div className="flex items-center justify-between gap-2">
              <RecordCheck
                done={courtConfirmed}
                label={
                  courtConfirmed
                    ? `${formatCourt(order)} confirmed`
                    : `Confirm ${formatCourt(order)}`
                }
                sub="Make sure you're at the right court"
              />
              {courtConfirmed ? null : (
                <button
                  className="border-border bg-background hover:bg-muted h-8 shrink-0 rounded-lg border px-2.5 text-xs font-semibold"
                  onClick={() => setCourtConfirmed(true)}
                  type="button"
                >
                  I&apos;m here
                </button>
              )}
            </div>
          </li>
          <RecordCheck
            done={met}
            label={
              met ? "Meet-up confirmed" : "Enter the player's 4-digit code"
            }
            sub={met ? "Recording is unlocked" : "It's on the player's ticket"}
          />
        </ul>
      </div>

      {met ? null : (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.length !== 4) {
              return;
            }
            void (async () => {
              const ok = await onConfirmMeetup(code);
              if (ok) {
                setCode("");
              }
            })();
          }}
        >
          <input
            aria-label="4-digit meet-up code"
            className="border-border bg-background focus-visible:border-primary h-12 w-32 rounded-lg border text-center text-xl font-bold tracking-[0.4em] tabular-nums outline-none"
            inputMode="numeric"
            maxLength={4}
            onChange={(event) =>
              setCode(event.target.value.replaceAll(/\D/gu, "").slice(0, 4))
            }
            placeholder="0000"
            value={code}
          />
          <button
            className="bg-primary text-primary-foreground hover:bg-primary/90 h-12 flex-1 rounded-lg text-sm font-semibold disabled:opacity-50"
            disabled={code.length !== 4 || busy}
            type="submit"
          >
            {busy ? "Checking…" : "Confirm meet-up"}
          </button>
        </form>
      )}

      <button
        className="bg-primary text-primary-foreground hover:bg-primary/90 h-12 w-full rounded-lg text-sm font-semibold disabled:opacity-50"
        disabled={!canStart || busy}
        onClick={onStartRecording}
        type="button"
      >
        Start recording
      </button>
      {canStart ? null : (
        <p className="text-muted-foreground text-center text-[11px]">
          {startUnlockHint(atPark, courtConfirmed)}
        </p>
      )}
    </section>
  );
};

// oxlint-disable-next-line complexity -- Caster ticket renders offer, meet-up, recording and upload states.
const CasterTicket = ({
  atPark,
  hubOffer,
  order,
  venueName,
}: {
  atPark: boolean;
  hubOffer: CasterHubOffer | null;
  order: CastingOrder;
  venueName: string;
}) => {
  const actions = useCastingOrderActions();
  const [busy, setBusy] = useState(false);
  // oxlint-disable-next-line react/hook-use-state -- Offer expiry is checked against the mount time.
  const [now] = useState(() => Date.now());
  const offerExpired =
    Boolean(hubOffer?.expiresAt) &&
    Date.parse(hubOffer?.expiresAt ?? "") <= now;

  const run = async (label: string, task: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await task();
      toast.success(label);
    } catch (error) {
      if (isNotAvailableError(error)) {
        toast.message("This feature is rolling out soon.");
      } else {
        toast.error(
          error instanceof Error ? error.message : "Something went wrong."
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const respondOffer = (status: "accepted" | "declined") => {
    if (!hubOffer) {
      return;
    }
    void run(
      status === "accepted" ? "Order accepted." : "Offer declined.",
      () =>
        actions.respondOffer.mutateAsync({
          id: order.id,
          offerId: hubOffer.offerId,
          status,
        })
    );
  };

  const confirmMeetup = async (code: string) => {
    setBusy(true);
    try {
      await actions.meetup.mutateAsync({ code, id: order.id });
      toast.success("Meet-up confirmed. Recording unlocked.");
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "That code doesn't match."
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const setStatus = (status: CastingOrderStatus, label?: string) =>
    void run(label ?? `Order marked ${status}.`, () =>
      actions.status.mutateAsync({ id: order.id, status })
    );

  const deliverRawVideo = async (file: File) => {
    setBusy(true);
    try {
      const created = await readApiJson(
        apiClient.api.v1.upload.mux.$post({
          json: {
            mediaType: "video",
            title: `Raw footage ${orderCode(order)}`,
            visibility: "private",
          },
        })
      );
      startVideoUpload({
        file,
        uploadUrl: created.uploadUrl,
        videoId: created.video.id,
      });
      await actions.deliver.mutateAsync({
        id: order.id,
        videoId: created.video.id,
      });
      await actions.status.mutateAsync({
        id: order.id,
        status: "completed",
      });
      toast.success("Raw footage delivered to the player.");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Could not start the upload. Try again."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <section
        className="border-border bg-card rounded-xl border p-4"
        data-testid="caster-order-card"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-muted-foreground font-mono text-xs font-semibold">
              {orderCode(order)}
            </p>
            <p className="mt-1 truncate font-semibold">{venueName}</p>
            <p className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs">
              <MapPin className="size-3.5 shrink-0" />
              {formatCourt(order)}
              {hubOffer?.distanceMiles
                ? ` · ${hubOffer.distanceMiles.toFixed(1)} mi away`
                : ""}
            </p>
          </div>
          <StatusPill status={order.status} />
        </div>
        <dl className="border-border mt-4 grid grid-cols-2 gap-3 border-t pt-4 text-sm">
          <div>
            <dt className="text-muted-foreground text-[11px] uppercase">
              When
            </dt>
            <dd className="mt-0.5 font-medium">{formatOrderWhen(order)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-[11px] uppercase">
              Length
            </dt>
            <dd className="mt-0.5 font-medium">{formatOrderLength(order)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-[11px] uppercase">
              What
            </dt>
            <dd className="mt-0.5 font-medium">{orderModeLabel(order)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-[11px] uppercase">
              You earn
            </dt>
            <dd className="mt-0.5 font-bold tabular-nums">
              {formatMoney(
                hubOffer?.job.payoutCents ?? orderPayoutCents(order)
              )}
            </dd>
          </div>
        </dl>
        <p className="text-muted-foreground mt-3 text-[11px]">
          90% of the base price plus 100% of the tip.
        </p>

        {hubOffer && order.status !== "accepted" ? (
          <div className="border-border mt-4 border-t pt-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold">New order nearby</p>
              {hubOffer.expiresAt ? (
                <OfferCountdown expiresAt={hubOffer.expiresAt} />
              ) : null}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                className="border-border bg-background hover:bg-muted h-11 rounded-lg border text-sm font-semibold disabled:opacity-50"
                disabled={busy || offerExpired}
                onClick={() => respondOffer("declined")}
                type="button"
              >
                Decline
              </button>
              <button
                className="bg-primary text-primary-foreground hover:bg-primary/90 h-11 rounded-lg text-sm font-semibold disabled:opacity-50"
                disabled={busy || offerExpired}
                onClick={() => respondOffer("accepted")}
                type="button"
              >
                Accept
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {order.status === "accepted" || order.status === "arrived" ? (
        <CasterMeetingCard
          atPark={atPark}
          busy={busy}
          onConfirmMeetup={confirmMeetup}
          onStartRecording={() =>
            void run("Recording started.", async () => {
              if (order.status === "accepted") {
                await actions.status.mutateAsync({
                  id: order.id,
                  status: "arrived",
                });
              }
              await actions.status.mutateAsync({
                id: order.id,
                status: "recording",
              });
            })
          }
          order={order}
          venueName={venueName}
        />
      ) : null}

      {order.status === "recording" ? (
        <CasterRecordingView
          busy={busy}
          onFinish={() => setStatus("uploading", "Upload started.")}
          onRequestExtension={() =>
            void run("Asked the player to approve +1 hour.", () =>
              actions.requestExtension.mutateAsync({
                hours: 1,
                id: order.id,
              })
            )
          }
          order={order}
        />
      ) : null}

      {order.status === "uploading" ? (
        <section
          className="border-border bg-card rounded-xl border p-4"
          data-testid="caster-upload"
        >
          <p className="font-semibold">Upload your raw footage</p>
          <p className="text-muted-foreground mt-1 text-sm">
            Choose the file you just recorded. It uploads in the background and
            goes straight to the player to clip.
          </p>
          <label className="bg-primary text-primary-foreground hover:bg-primary/90 mt-3 inline-flex h-11 w-full cursor-pointer items-center justify-center rounded-lg text-sm font-semibold focus-within:ring-2 focus-within:ring-white/40">
            {busy ? "Starting upload…" : "Choose video & deliver"}
            <input
              accept="video/*"
              aria-label="Choose raw footage to upload"
              className="sr-only"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) {
                  void deliverRawVideo(file);
                }
              }}
              type="file"
            />
          </label>
          <p className="text-muted-foreground mt-2 text-[11px]">
            If the upload fails, the order stays here so you can try again.
          </p>
        </section>
      ) : null}

      {order.status === "cancelled" ||
      order.status === "declined" ||
      order.status === "failed" ? (
        <p className="border-border bg-card text-muted-foreground rounded-xl border p-4 text-sm">
          This order is closed.
        </p>
      ) : null}

      {order.status === "completed" ? (
        <p className="border-border bg-card rounded-xl border p-4 text-sm">
          Delivered. Thanks for casting — your payout is on the way.
        </p>
      ) : null}
    </div>
  );
};

// oxlint-disable-next-line complexity -- Ticket page handles session, presence sync, caster hub offers and role routing.
export function OrderTicketPage({ id }: { id: string }) {
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const orderQuery = useCastingOrder(id);
  const order = orderQuery.data;
  const mode = useActiveMode();
  const here = isInsideVenue(mode.data) ? mode.data : null;
  const venueQuery = useVenue(order?.venueId ?? "");
  const venueName =
    (venueQuery.data as { venue?: { name?: string | null } } | undefined)?.venue
      ?.name ?? "the park";
  const isRequester = Boolean(
    order && session?.user && order.requesterUserId === session.user.id
  );
  const hub = useCasterHub(Boolean(session?.user && order && !isRequester));
  const actions = useCastingOrderActions();
  const reportPresence = actions.presence.mutate;
  const presenceKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!(order && isRequester && mode.data)) {
      return;
    }
    if (!PRESENCE_CHECKED_STATUSES.has(order.status)) {
      return;
    }
    const shouldTrack =
      isAsapOrder(order) ||
      Boolean(order.presenceDeadlineAt) ||
      order.status === "arrived" ||
      order.status === "recording";
    if (!shouldTrack) {
      return;
    }
    const inside = Boolean(
      isInsideVenue(mode.data) &&
      (!order.venueId || mode.data.venue.id === order.venueId)
    );
    const key = `${order.id}:${inside}`;
    if (presenceKeyRef.current === key) {
      return;
    }
    presenceKeyRef.current = key;
    reportPresence({ id: order.id, inside });
  }, [isRequester, mode.data, order, reportPresence]);

  if (sessionPending || orderQuery.isLoading || !session?.user) {
    return (
      <main className="mx-auto max-w-2xl">
        <div className="border-border bg-card h-40 animate-pulse rounded-xl border" />
      </main>
    );
  }

  if (orderQuery.isError || !order) {
    return (
      <main className="mx-auto max-w-2xl space-y-4">
        <Link
          className="text-muted-foreground inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
          to="/u/casts/all"
        >
          <ArrowLeft className="size-4" />
          Casting orders
        </Link>
        <div className="border-border bg-card rounded-xl border p-5">
          <p className="font-semibold">Couldn&apos;t load this order</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {orderQuery.error instanceof Error
              ? orderQuery.error.message
              : "It may have been removed."}
          </p>
          <button
            className="bg-primary text-primary-foreground mt-3 h-9 rounded-lg px-3 text-sm font-semibold"
            onClick={() => void orderQuery.refetch()}
            type="button"
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  const atPark = Boolean(
    here && (!order.venueId || here.venue.id === order.venueId)
  );
  const hubOffer =
    hub.data?.offers?.find((offer) => offer.job.id === order.id) ?? null;
  const closed =
    order.status === "cancelled" ||
    order.status === "declined" ||
    order.status === "failed";
  const headerAmount = isRequester
    ? (order.priceCents ?? 0)
    : orderPayoutCents(order);
  let closedTitle = "Order failed";
  if (order.status === "cancelled") {
    closedTitle = "Order cancelled";
  } else if (order.status === "declined") {
    closedTitle = "Offer declined";
  }
  let closedBody = "Start a new request any time.";
  if (order.status === "cancelled") {
    closedBody = order.refundedCents
      ? `${formatMoney(order.refundedCents)} was refunded to you.`
      : "Any charge was refunded according to the cancellation terms.";
  }

  return (
    <main className="mx-auto max-w-2xl space-y-4">
      <Link
        className="text-muted-foreground inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
        to="/u/casts/all"
      >
        <ArrowLeft className="size-4" />
        Casting orders
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-primary text-xs font-semibold tracking-wide uppercase">
            {isRequester ? "Your order" : "Caster order"}
          </p>
          <h1 className="mt-1 flex items-center gap-3 text-2xl font-bold md:text-3xl">
            <span className="font-mono tracking-wide">{orderCode(order)}</span>
            <StatusPill status={order.status} />
          </h1>
          <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="size-3.5" />
              {venueName} · {formatCourt(order)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="size-3.5" />
              {formatOrderWhen(order)} · {formatOrderLength(order)} ·{" "}
              {orderModeLabel(order)}
            </span>
          </p>
        </div>
        <div className="text-right">
          <p className="text-muted-foreground text-[11px] uppercase">
            {isRequester ? "Total" : "Payout"}
          </p>
          <p className="text-2xl font-bold tabular-nums">
            {formatMoney(headerAmount)}
          </p>
        </div>
      </header>

      {closed ? null : <OrderTimeline order={order} />}

      {closed ? (
        <section className="border-border bg-card rounded-xl border p-4">
          <p className="font-semibold">{closedTitle}</p>
          <p className="text-muted-foreground mt-1 text-sm">{closedBody}</p>
          {isRequester ? (
            <Link
              className="bg-primary text-primary-foreground hover:bg-primary/90 mt-3 inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold"
              to="/u/casts/new"
            >
              New request
              <ChevronRight className="size-4" />
            </Link>
          ) : null}
        </section>
      ) : null}
      {!closed && isRequester ? (
        <RequesterTicket order={order} venueName={venueName} />
      ) : null}
      {!closed && !isRequester ? (
        <CasterTicket
          atPark={atPark}
          hubOffer={hubOffer}
          order={order}
          venueName={venueName}
        />
      ) : null}
    </main>
  );
}
