import { Button } from "@rallycaststv/ui/components/button";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Clock, QrCode, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef } from "react";

import type { PlayerCheckInDetail } from "@/lib/hooks/use-league-operations";
import {
  usePlayerCheckIn,
  useSubmitPlayerCheckIn,
} from "@/lib/hooks/use-league-operations";
import { LeagueApiError, usePublicLeague } from "@/lib/hooks/use-leagues";
import {
  formatSessionWhen,
  isLeagueApiCode,
  leagueOpsErrorMessage,
} from "@/lib/league-ops";
import { readContainerType, readScoreRules } from "@/lib/league-wave5";

import { MiniStandings, YourMatchCard } from "../game-day/your-match-card";

export const INVALID_LINK_COPY =
  "This check-in link is invalid or has expired. Ask your organizer for the current QR code.";
export const NOT_ON_ROSTER_COPY =
  "Your account isn't on this league's roster yet — talk to the organizer or use the join link.";

const OPEN_STATUSES = new Set(["active", "check_in", "scheduled"]);

const Frame = ({
  children,
  icon,
  title,
}: {
  children?: ReactNode;
  icon: ReactNode;
  title: string;
}) => (
  <main className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center px-4 py-10">
    <section className="border-border bg-card space-y-4 rounded-lg border p-6 text-center">
      <div className="flex justify-center">{icon}</div>
      <h1 className="text-xl font-bold">{title}</h1>
      {children}
    </section>
  </main>
);

const iconClass = "size-10";

const PlayerMiniStandings = ({
  containerType,
  leagueId,
}: {
  containerType: "ladder" | "league" | undefined;
  leagueId: string;
}) => {
  // Wave 5 check-in payloads carry the container type (A.2); only older
  // servers need the public read, which fails on private leagues.
  const league = usePublicLeague(containerType ? "" : leagueId);
  const type = containerType ?? league.data?.league.containerType;
  return <MiniStandings isLadder={type === "ladder"} leagueId={leagueId} />;
};

/** Session times always read in the league's zone, wherever the phone is. */
const SessionLine = ({ detail }: { detail: PlayerCheckInDetail }) => {
  const { timeZone } = detail.league;
  return (
    <p className="text-muted-foreground text-sm">
      <span className="text-foreground font-semibold">
        {detail.league.name}
      </span>
      {" · "}
      {detail.session.title ?? `Session ${detail.session.sessionNumber}`}
      {" · "}
      {formatSessionWhen(detail.session.scheduledAt, timeZone)}
    </p>
  );
};

const CheckedIn = ({
  checkIn,
  currentRound,
  detail,
}: {
  checkIn: NonNullable<PlayerCheckInDetail["viewer"]["checkIn"]>;
  currentRound: number;
  detail: PlayerCheckInDetail;
}) => {
  const waiting =
    checkIn.late && checkIn.availableFromRound > Math.max(currentRound, 0);
  return (
    <Frame
      icon={
        <CheckCircle2 aria-hidden className={`${iconClass} text-primary`} />
      }
      title="You're checked in"
    >
      <SessionLine detail={detail} />
      {checkIn.status === "sitting_out" ? (
        <p className="text-sm">
          You&apos;re marked as sitting out. Tell the organizer if you want to
          play.
        </p>
      ) : null}
      {waiting ? (
        <p className="border-primary rounded-lg border px-3 py-2 text-sm">
          Late arrival — you&apos;ll join Round {checkIn.availableFromRound}.
          The organizer can mark you &apos;Play now&apos;.
        </p>
      ) : null}
      <p className="text-muted-foreground text-sm">
        {detail.session.checkedInCount} checked in so far.
      </p>
      {detail.session.status === "active" ? (
        <>
          <YourMatchCard
            leagueId={detail.league.id}
            rules={readScoreRules(detail.league)}
            sessionId={detail.session.id}
          />
          <PlayerMiniStandings
            containerType={readContainerType(detail.league)}
            leagueId={detail.league.id}
          />
        </>
      ) : null}
    </Frame>
  );
};

const ErrorState = ({ error }: { error: unknown }) => {
  const invalid =
    error instanceof LeagueApiError &&
    (error.status === 404 || error.status === 410);
  return (
    <Frame
      icon={
        <TriangleAlert
          aria-hidden
          className={`${iconClass} text-muted-foreground`}
        />
      }
      title={invalid ? "Check-in link not valid" : "We couldn't open check-in"}
    >
      <p className="text-muted-foreground text-sm">
        {invalid ? INVALID_LINK_COPY : leagueOpsErrorMessage(error)}
      </p>
    </Frame>
  );
};

const SignInPrompt = ({
  detail,
  token,
}: {
  detail: PlayerCheckInDetail;
  token: string;
}) => (
  <Frame
    icon={<QrCode aria-hidden className={`${iconClass} text-primary`} />}
    title="Sign in to check in"
  >
    <SessionLine detail={detail} />
    <Link
      className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 w-full items-center justify-center rounded-lg text-sm font-semibold"
      search={{ mode: "signin", redirect: `/leagues/check-in/${token}` }}
      to="/login"
    >
      Sign in to check in
    </Link>
  </Frame>
);

const NotOnRoster = ({ detail }: { detail: PlayerCheckInDetail }) => (
  <Frame
    icon={
      <TriangleAlert
        aria-hidden
        className={`${iconClass} text-muted-foreground`}
      />
    }
    title="You're not on the roster"
  >
    <SessionLine detail={detail} />
    <p className="text-muted-foreground text-sm">{NOT_ON_ROSTER_COPY}</p>
    <Link
      className="border-primary text-primary inline-flex h-10 w-full items-center justify-center rounded-lg border text-sm font-semibold"
      params={{ id: detail.league.id }}
      to="/leagues/$id"
    >
      Open the league page
    </Link>
  </Frame>
);

const useAutoCheckIn = (
  token: string,
  detail: PlayerCheckInDetail | undefined,
  submit: () => void
) => {
  // Keyed by token: the route stays mounted when only $token changes.
  const attempted = useRef<string | null>(null);
  const eligible =
    detail?.viewer.authenticated === true &&
    detail.viewer.rosterStatus === "active" &&
    detail.viewer.checkIn === null &&
    OPEN_STATUSES.has(detail.session.status);
  useEffect(() => {
    if (eligible && attempted.current !== token) {
      attempted.current = token;
      submit();
    }
  }, [eligible, submit, token]);
};

export const PlayerCheckInPage = ({
  source = "qr",
  token,
}: {
  source?: "link" | "qr";
  token: string;
}) => {
  const detail = usePlayerCheckIn(token);
  const submit = useSubmitPlayerCheckIn(token);
  const { mutate } = submit;
  const { data } = detail;
  const checkInNow = useCallback(() => mutate(source), [mutate, source]);
  useAutoCheckIn(token, data, checkInNow);
  const timeZone = data?.league.timeZone;

  if (detail.isPending) {
    return (
      <Frame
        icon={
          <Clock aria-hidden className={`${iconClass} text-muted-foreground`} />
        }
        title="Checking you in…"
      />
    );
  }
  if (detail.error || !data) {
    return <ErrorState error={detail.error} />;
  }
  if (!data.viewer.authenticated) {
    return <SignInPrompt detail={data} token={token} />;
  }
  if (
    data.viewer.rosterStatus !== "active" ||
    isLeagueApiCode(submit.error, "NOT_ON_ROSTER")
  ) {
    return <NotOnRoster detail={data} />;
  }
  if (data.viewer.checkIn && data.viewer.checkIn.status !== "withdrawn") {
    return (
      <CheckedIn
        checkIn={data.viewer.checkIn}
        currentRound={data.session.currentRound}
        detail={data}
      />
    );
  }
  if (!OPEN_STATUSES.has(data.session.status)) {
    return (
      <Frame
        icon={
          <TriangleAlert
            aria-hidden
            className={`${iconClass} text-muted-foreground`}
          />
        }
        title="This session is closed"
      >
        <SessionLine detail={data} />
      </Frame>
    );
  }
  if (isLeagueApiCode(submit.error, "CHECK_IN_NOT_OPEN") && data.opensAt) {
    return (
      <Frame
        icon={<Clock aria-hidden className={`${iconClass} text-primary`} />}
        title="Check-in isn't open yet"
      >
        <SessionLine detail={data} />
        <p className="text-muted-foreground text-sm">
          It opens {formatSessionWhen(data.opensAt, timeZone)}. Scan again then.
        </p>
      </Frame>
    );
  }
  return (
    <Frame
      icon={<QrCode aria-hidden className={`${iconClass} text-primary`} />}
      title={submit.isPending ? "Checking you in…" : "Check in"}
    >
      <SessionLine detail={data} />
      {submit.error ? (
        <p className="text-destructive text-sm" role="alert">
          {leagueOpsErrorMessage(submit.error)}
        </p>
      ) : null}
      <Button
        className="h-10 w-full"
        disabled={submit.isPending}
        onClick={checkInNow}
      >
        Check me in
      </Button>
    </Frame>
  );
};
