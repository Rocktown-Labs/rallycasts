import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { Label } from "@rallycaststv/ui/components/label";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Lock, UserPlus, Users } from "lucide-react";
import { useState } from "react";

import type { PublicLeagueDetail } from "@/lib/hooks/use-leagues";
import { LeagueApiError, useJoinLeague } from "@/lib/hooks/use-leagues";
import { formatEntryFee, leagueCapacityCopy } from "@/lib/league-labels";

type JoinMode = "partner" | "solo";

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

export const JoinLeaguePanel = ({ detail }: { detail: PublicLeagueDetail }) => {
  const { league, viewer } = detail;
  const [joined, setJoined] = useState<null | { pendingFee: boolean }>(null);

  const fee = formatEntryFee(league.entryFeeCents);

  if (viewer.onRoster || joined) {
    return (
      <PanelFrame>
        <div className="flex items-start gap-3">
          <CheckCircle2 aria-hidden className="text-primary size-6 shrink-0" />
          <div className="space-y-1">
            <h2 className="text-base font-bold">You&apos;re on the roster</h2>
            <p className="text-muted-foreground text-sm">
              {joined?.pendingFee
                ? `Your spot is saved. Pay the ${fee.replace(" entry", "")} entry fee with the organizer before your first night.`
                : "We'll show your matches here once the next session is set."}
            </p>
          </div>
        </div>
      </PanelFrame>
    );
  }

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

  return <JoinLeagueForm detail={detail} onJoined={setJoined} />;
};

const JoinLeagueForm = ({
  detail,
  onJoined,
}: {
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
        disabled={join.isPending || needsDivision || needsPartner}
        onClick={() =>
          join.mutate(
            {
              divisionId: divisionId || undefined,
              partnerUsername: mode === "partner" ? partnerName : undefined,
            },
            {
              onSuccess: (result) => {
                const { member } = result as {
                  member?: { paymentStatus?: string };
                };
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
