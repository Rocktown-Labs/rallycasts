import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { Label } from "@rallycaststv/ui/components/label";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Lock, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { checkoutReturnUrl } from "@/lib/game-day";
import { useLeagueCheckout, useLeaveLeague } from "@/lib/hooks/use-game-day";
import type { PublicLeagueDetail } from "@/lib/hooks/use-leagues";
import { LeagueApiError, useJoinLeague } from "@/lib/hooks/use-leagues";
import { formatEntryFee, leagueCapacityCopy } from "@/lib/league-labels";
import { leagueOpsErrorMessage } from "@/lib/league-ops";
import { readPaymentStatus } from "@/lib/league-wave5";

import { LeaguePill } from "../league-badges";

type JoinMode = "partner" | "solo";

/** `?checkout=` flag Stripe sends players back with. */
export type CheckoutReturn = "cancel" | "success";

/** League states where the server accepts an entry-fee checkout. */
const CHECKOUT_STATUSES = new Set(["active", "drafting", "recruiting"]);

const isHandsOff = (detail: PublicLeagueDetail) =>
  detail.league.operationMode === "autonomous";

/** Starts Stripe checkout for the viewer's entry and leaves the page. */
const useStartCheckout = (leagueId: string) => {
  const checkout = useLeagueCheckout(leagueId);
  const handleStart = () =>
    checkout.mutate(checkoutReturnUrl(window.location.href), {
      onError: (error) => toast.error(leagueOpsErrorMessage(error)),
      onSuccess: ({ checkoutUrl }) => {
        window.location.assign(checkoutUrl);
      },
    });
  return { handleStart, isPending: checkout.isPending };
};

const PayEntryButton = ({
  checkout,
  prominent,
}: {
  checkout: ReturnType<typeof useStartCheckout>;
  prominent: boolean;
}) => (
  <div className="space-y-1">
    <Button
      className={prominent ? "h-10 w-full" : "w-full"}
      disabled={checkout.isPending}
      onClick={checkout.handleStart}
      size={prominent ? "default" : "sm"}
      type="button"
      variant={prominent ? "default" : "outline"}
    >
      {checkout.isPending ? "Opening checkout…" : "Pay entry fee"}
    </Button>
    {prominent ? null : (
      <p className="text-muted-foreground text-center text-xs">
        Already paid? You can skip this.
      </p>
    )}
  </div>
);

const LeaveLeagueButton = ({
  leagueId,
  onLeft,
}: {
  leagueId: string;
  onLeft: () => void;
}) => {
  const leave = useLeaveLeague(leagueId);
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <Button
        className="w-full"
        onClick={() => setConfirming(true)}
        size="sm"
        type="button"
        variant="ghost"
      >
        Leave league
      </Button>
    );
  }
  return (
    <div className="space-y-2" aria-label="Leave league">
      <p className="text-muted-foreground text-xs">
        You&apos;ll lose your spot. Paid entries are refunded.
      </p>
      <div className="flex gap-2">
        <Button
          disabled={leave.isPending}
          onClick={() =>
            leave.mutate(undefined, {
              onError: (error) => toast.error(leagueOpsErrorMessage(error)),
              onSuccess: (result) => {
                const { refunded } = result as { refunded?: boolean };
                toast.success(
                  refunded ? "You left. Your entry is refunded." : "You left"
                );
                onLeft();
              },
            })
          }
          size="sm"
          type="button"
          variant="destructive"
        >
          {leave.isPending ? "Leaving…" : "Yes, leave"}
        </Button>
        <Button
          onClick={() => setConfirming(false)}
          size="sm"
          type="button"
          variant="outline"
        >
          Stay
        </Button>
      </div>
    </div>
  );
};

const PARTNER_FORMATS = new Set(["fixed_shuffle", "pool_play"]);

export const joinErrorMessage = (error: unknown, partner?: string) => {
  if (!(error instanceof LeagueApiError)) {
    return "Something went wrong. Try again in a moment.";
  }
  if (error.status === 401) {
    return "Sign in to join this league.";
  }
  switch (error.code) {
    case "CAPACITY_REACHED": {
      return "This league just filled up.";
    }
    case "USER_NOT_FOUND": {
      return partner
        ? `We couldn't find a player with the username @${partner}.`
        : "We couldn't find that player.";
    }
    case "ALREADY_ON_ROSTER": {
      return partner
        ? `@${partner} is already on this roster.`
        : "That player is already on this roster.";
    }
    case "LEAGUE_LOCKED": {
      return "This league isn't taking new players right now.";
    }
    case "LEAGUE_NOT_FOUND": {
      return "This invite link no longer works. Ask the organizer for a new one.";
    }
    default: {
      return error.message;
    }
  }
};

interface ClosedState {
  body: string;
  title: string;
}

const closedState = (detail: PublicLeagueDetail): ClosedState | null => {
  const { league } = detail;
  const capacity = leagueCapacityCopy(league);
  if (league.status === "completed" || league.status === "cancelled") {
    return {
      body: "This season has ended. Follow the club for the next one.",
      title: "Season closed",
    };
  }
  if (league.maxUnits && league.currentUnits >= league.maxUnits) {
    return {
      body: `All ${league.maxUnits} ${capacity.singular} spots are taken. Check back if a spot opens up.`,
      title: "League is full",
    };
  }
  if (league.status === "drafting") {
    return {
      body: "The organizer is still setting this league up.",
      title: "Not open yet",
    };
  }
  if (!detail.joinCode) {
    return {
      body: "This league is invite only. Ask the organizer for the invite link.",
      title: "Invite only",
    };
  }
  return detail.canJoin
    ? null
    : {
        body: "This league isn't taking new players right now.",
        title: "Joining is closed",
      };
};

const returnPath = (detail: PublicLeagueDetail) => {
  const base = `/leagues/${encodeURIComponent(detail.league.id)}`;
  return detail.joinCode
    ? `${base}?code=${encodeURIComponent(detail.joinCode)}`
    : base;
};

const rosterCopy = (
  detail: PublicLeagueDetail,
  pendingFee: boolean,
  checkout: CheckoutReturn | undefined
) => {
  const fee = formatEntryFee(detail.league.entryFeeCents).replace(" entry", "");
  if (checkout === "success") {
    return "Payment received. You're all set.";
  }
  if (detail.league.entryFeeCents <= 0) {
    return isHandsOff(detail)
      ? "Your weekly matches show up here and in My matches."
      : "We'll show your matches here once the next session is set.";
  }
  if (isHandsOff(detail) && (pendingFee || checkout === "cancel")) {
    return `Your spot is saved. Pay the ${fee} entry fee to lock it in.`;
  }
  if (pendingFee) {
    return `Your spot is saved. Pay the ${fee} entry fee with the organizer before your first night.`;
  }
  return isHandsOff(detail)
    ? "Your weekly matches show up here and in My matches."
    : "We'll show your matches here once the next session is set.";
};

/**
 * What the roster view offers for the entry fee. Wave 5 servers report the
 * viewer's payment status (A.3); older ones leave it out, so Pay stays
 * available and the server answers ALREADY_PAID if it is done.
 */
export const rosterPayment = (
  detail: PublicLeagueDetail,
  checkout: CheckoutReturn | undefined,
  pendingFee: boolean
) => {
  const { league, viewer } = detail;
  const status = readPaymentStatus(viewer);
  const settled = status === "paid" || status === "free";
  const canPay =
    isHandsOff(detail) &&
    league.entryFeeCents > 0 &&
    CHECKOUT_STATUSES.has(league.status) &&
    checkout !== "success" &&
    !settled;
  return {
    canPay,
    paid: status === "paid",
    payDue: pendingFee || checkout === "cancel" || status === "pending",
  };
};

export const JoinLeaguePanel = ({
  checkout,
  detail,
}: {
  checkout?: CheckoutReturn;
  detail: PublicLeagueDetail;
}) => {
  const { league, viewer } = detail;
  const [joined, setJoined] = useState<null | { pendingFee: boolean }>(null);
  // Hides the roster view right away after leaving, before the refetch lands.
  const [left, setLeft] = useState(false);
  const pendingFee = joined?.pendingFee === true;
  // Lives here, not in the join form: the form unmounts as soon as the join
  // lands, and the redirect must still run when checkout answers.
  const startCheckout = useStartCheckout(league.id);

  if (!left && (viewer.onRoster || joined)) {
    const { canPay, paid, payDue } = rosterPayment(
      detail,
      checkout,
      pendingFee
    );
    return (
      <PanelFrame>
        <div className="flex items-start gap-3">
          <CheckCircle2 aria-hidden className="text-primary size-6 shrink-0" />
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold">You&apos;re on the roster</h2>
              {paid && league.entryFeeCents > 0 ? (
                <LeaguePill tone="primary">Paid</LeaguePill>
              ) : null}
            </div>
            <p className="text-muted-foreground text-sm">
              {rosterCopy(detail, pendingFee, checkout)}
            </p>
          </div>
        </div>
        {canPay ? (
          <PayEntryButton checkout={startCheckout} prominent={payDue} />
        ) : null}
        {isHandsOff(detail) ? (
          <Link
            className="text-primary block text-center text-sm font-semibold"
            to="/u/matches"
          >
            My matches
          </Link>
        ) : null}
        {isHandsOff(detail) && league.status === "recruiting" ? (
          <LeaveLeagueButton
            leagueId={league.id}
            onLeft={() => {
              setJoined(null);
              setLeft(true);
            }}
          />
        ) : null}
      </PanelFrame>
    );
  }

  const fee = formatEntryFee(league.entryFeeCents);

  const closed = closedState(detail);
  if (closed) {
    return (
      <PanelFrame>
        <div className="flex items-start gap-3">
          <Lock aria-hidden className="text-muted-foreground size-5 shrink-0" />
          <div className="space-y-1">
            <h2 className="text-base font-bold">{closed.title}</h2>
            <p className="text-muted-foreground text-sm">{closed.body}</p>
          </div>
        </div>
      </PanelFrame>
    );
  }

  if (!viewer.authenticated) {
    return (
      <PanelFrame>
        <h2 className="text-base font-bold">Join this league</h2>
        <p className="text-muted-foreground text-sm">
          Sign in or create a free account to grab a spot. {fee}.
        </p>
        <Link
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 w-full items-center justify-center rounded-lg text-sm font-semibold"
          search={{ mode: "signin", redirect: returnPath(detail) }}
          to="/login"
        >
          Sign in to join
        </Link>
      </PanelFrame>
    );
  }

  return (
    <JoinLeagueForm
      checkout={startCheckout}
      detail={detail}
      onJoined={(result) => {
        setLeft(false);
        setJoined(result);
      }}
    />
  );
};

const JoinLeagueForm = ({
  checkout,
  detail,
  onJoined,
}: {
  checkout: ReturnType<typeof useStartCheckout>;
  detail: PublicLeagueDetail;
  onJoined: (result: { pendingFee: boolean }) => void;
}) => {
  const { league } = detail;
  const join = useJoinLeague(detail.joinCode);
  const canPartner =
    league.matchupType === "doubles" &&
    PARTNER_FORMATS.has(league.sessionFormat ?? "");
  const [mode, setMode] = useState<JoinMode>(canPartner ? "partner" : "solo");
  const [partner, setPartner] = useState("");
  const [divisionId, setDivisionId] = useState(
    detail.divisions.length === 1 ? (detail.divisions[0]?.id ?? "") : ""
  );
  const fee = formatEntryFee(league.entryFeeCents);
  const partnerName = partner.trim().replace(/^@/u, "");
  const needsDivision = detail.divisions.length > 1 && !divisionId;
  const needsPartner = mode === "partner" && partnerName.length === 0;
  const errorText = join.error
    ? joinErrorMessage(join.error, partnerName)
    : null;

  return (
    <PanelFrame>
      <div className="space-y-1">
        <h2 className="text-base font-bold">Join this league</h2>
        <p className="text-muted-foreground text-sm">{fee}</p>
      </div>

      {canPartner ? (
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="sr-only">How are you joining?</legend>
          {(
            [
              { icon: Users, id: "partner", label: "With a partner" },
              { icon: UserPlus, id: "solo", label: "Solo" },
            ] as const
          ).map((option) => (
            <button
              aria-pressed={mode === option.id}
              className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
                mode === option.id
                  ? "border-primary text-primary"
                  : "border-border text-muted-foreground hover:border-primary"
              }`}
              key={option.id}
              onClick={() => setMode(option.id)}
              type="button"
            >
              <option.icon aria-hidden className="size-4" />
              {option.label}
            </button>
          ))}
        </fieldset>
      ) : null}

      {mode === "partner" && canPartner ? (
        <div className="space-y-1.5">
          <Label htmlFor="league-partner">Partner&apos;s username</Label>
          <Input
            autoComplete="off"
            id="league-partner"
            onChange={(event) => setPartner(event.target.value)}
            placeholder="@username"
            value={partner}
          />
          <p className="text-muted-foreground text-xs">
            You&apos;ll both be added as a team. Solo players get paired by the
            organizer.
          </p>
        </div>
      ) : null}

      {detail.divisions.length > 1 ? (
        <div className="space-y-1.5">
          <Label htmlFor="league-division">Division</Label>
          <select
            className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
            id="league-division"
            onChange={(event) => setDivisionId(event.target.value)}
            value={divisionId}
          >
            <option value="">Choose a division</option>
            {detail.divisions.map((division) => (
              <option key={division.id} value={division.id}>
                {division.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {errorText ? (
        <p
          className="border-destructive/40 text-destructive rounded-lg border px-3 py-2 text-sm"
          role="alert"
        >
          {errorText}
        </p>
      ) : null}

      <Button
        className="h-10 w-full"
        disabled={
          join.isPending || checkout.isPending || needsDivision || needsPartner
        }
        onClick={() =>
          join.mutate(
            {
              divisionId: divisionId || undefined,
              partnerUsername: mode === "partner" ? partnerName : undefined,
            },
            {
              onSuccess: (result) => {
                const { checkoutRequired, member } = result as {
                  checkoutRequired?: boolean;
                  member?: { paymentStatus?: string };
                };
                if (checkoutRequired && isHandsOff(detail)) {
                  checkout.handleStart();
                }
                onJoined({ pendingFee: member?.paymentStatus === "pending" });
              },
            }
          )
        }
        type="button"
      >
        {join.isPending ? "Joining…" : "Join league"}
      </Button>
    </PanelFrame>
  );
};

const PanelFrame = ({ children }: { children: React.ReactNode }) => (
  <section
    aria-label="Join"
    className="border-border bg-card space-y-4 rounded-lg border p-5"
  >
    {children}
  </section>
);
