import { env } from "@rallycaststv/env/web";
import { Link } from "@tanstack/react-router";
import {
  Building2,
  Calendar,
  CalendarPlus,
  MapPin,
  SearchX,
  Users,
} from "lucide-react";

import { parkMapUrl } from "@/lib/game-day";
import type { PublicLeagueDetail } from "@/lib/hooks/use-leagues";
import { LeagueApiError, usePublicLeague } from "@/lib/hooks/use-leagues";
import { useSiteOrigin } from "@/lib/hooks/use-site-origin";
import {
  findLeaguePreset,
  formatEntryFee,
  formatLeagueCapacity,
  formatLeagueRhythm,
  leagueJoinUrl,
} from "@/lib/league-labels";
import { formatSessionWhen } from "@/lib/league-ops";
import { leagueCalendarUrl, leagueLinkCode } from "@/lib/league-wave5";

import { LeagueAnnouncementsFeed } from "../announcements/league-announcements";
import {
  isOfficialOrganization,
  LeagueFormatBadge,
  LeagueStatusBadge,
  OfficialBadge,
} from "../league-badges";
import { ParkWeekView } from "../park/park-week-view";
import { ShareLeagueButton } from "../share-league-button";
import type { CheckoutReturn } from "./join-league-panel";
import { JoinLeaguePanel } from "./join-league-panel";

export const LeagueNotFound = () => (
  <div className="mx-auto max-w-lg px-4 py-20 text-center">
    <SearchX aria-hidden className="text-muted-foreground mx-auto size-10" />
    <h1 className="mt-4 text-2xl font-bold">League not found</h1>
    <p className="text-muted-foreground mt-2 text-sm">
      This league may be invite only, or the link is out of date. Ask the
      organizer for a fresh invite link.
    </p>
    <Link
      className="text-primary mt-6 inline-block text-sm font-semibold"
      search={{}}
      to="/events"
    >
      Browse leagues and events
    </Link>
  </div>
);

const StandingsPreview = ({ detail }: { detail: PublicLeagueDetail }) => {
  const isLadder = detail.league.containerType === "ladder";
  const rows = detail.standings.slice(0, 8);
  return (
    <section className="border-border bg-card rounded-lg border p-5">
      <h2 className="text-base font-bold">
        {isLadder ? "Ladder" : "Standings"}
      </h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground mt-2 text-sm">
          Standings show up after the first night of play.
        </p>
      ) : (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-muted-foreground text-left text-xs">
              <th className="py-1.5 pr-2 font-semibold">
                {isLadder ? "Step" : "#"}
              </th>
              <th className="py-1.5 pr-2 font-semibold">Name</th>
              <th className="py-1.5 text-right font-semibold">W–L</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr className="border-border border-t" key={row.id}>
                <td className="py-2 pr-2 font-semibold tabular-nums">
                  {isLadder ? (row.ladderStep ?? "–") : row.rank}
                </td>
                <td className="py-2 pr-2">{row.displayName}</td>
                <td className="py-2 text-right tabular-nums">
                  {row.matchesWon}–{row.matchesLost}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
};

const UpcomingSessions = ({ detail }: { detail: PublicLeagueDetail }) => (
  <section className="border-border bg-card rounded-lg border p-5">
    <h2 className="text-base font-bold">
      {detail.league.operationMode === "autonomous"
        ? "Upcoming weeks"
        : "Upcoming nights"}
    </h2>
    {detail.upcomingSessions.length === 0 ? (
      <p className="text-muted-foreground mt-2 text-sm">
        The organizer hasn&apos;t posted the schedule yet.
      </p>
    ) : (
      <ul className="mt-3 space-y-2">
        {detail.upcomingSessions.map((session) => (
          <li
            className="border-border flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
            key={session.id}
          >
            <span className="font-semibold">
              {session.title || `Night ${session.sessionNumber}`}
            </span>
            <span className="text-muted-foreground text-xs">
              {formatSessionWhen(session.scheduledAt, detail.league.timeZone)}
            </span>
          </li>
        ))}
      </ul>
    )}
  </section>
);

export const PublicLeagueView = ({
  checkout,
  code,
  detail,
}: {
  checkout?: CheckoutReturn;
  code?: string;
  detail: PublicLeagueDetail;
}) => {
  const { league, organization } = detail;
  const origin = useSiteOrigin();
  const preset = findLeaguePreset(league.sessionFormat);
  const shareUrl = leagueJoinUrl(origin, {
    id: league.id,
    joinCode: detail.joinCode,
    visibility: league.visibility,
  });
  // A code for every link out of this page (match detail, calendar, posts):
  // the one the visitor arrived with, else the invite code managers see.
  const linkCode = leagueLinkCode(league.visibility, code, detail.joinCode);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      <header className="border-border bg-card space-y-4 rounded-lg border p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-1.5">
          <LeagueFormatBadge
            containerType={league.containerType}
            sessionFormat={league.sessionFormat}
          />
          <LeagueStatusBadge status={league.status} />
          {isOfficialOrganization(organization) ? <OfficialBadge /> : null}
        </div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              {league.name}
            </h1>
            {organization ? (
              <Link
                className="text-muted-foreground hover:text-primary inline-flex items-center gap-1.5 text-sm font-medium"
                params={{ slug: organization.slug }}
                to="/events/hosts/$slug"
              >
                <Building2 aria-hidden className="size-4" />
                {organization.name}
              </Link>
            ) : null}
          </div>
          {shareUrl ? (
            <ShareLeagueButton
              label={league.visibility === "public" ? "Share" : "Copy invite"}
              title={league.name}
              url={shareUrl}
            />
          ) : null}
        </div>
        <ul className="text-muted-foreground grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <li className="flex items-center gap-1.5">
            <Calendar aria-hidden className="size-4" />
            {formatLeagueRhythm(league)}
          </li>
          <li className="flex items-center gap-1.5">
            <MapPin aria-hidden className="size-4" />
            {league.locationLabel.trim() ? (
              <a
                className="hover:text-primary underline-offset-2 hover:underline"
                href={parkMapUrl(league.locationLabel)}
                rel="noopener noreferrer"
                target="_blank"
              >
                {league.locationLabel}
              </a>
            ) : (
              "Location to be announced"
            )}
          </li>
          <li className="flex items-center gap-1.5">
            <Users aria-hidden className="size-4" />
            {formatLeagueCapacity(league)}
          </li>
          <li className="text-primary font-semibold">
            {formatEntryFee(league.entryFeeCents)}
          </li>
        </ul>
        <a
          className="text-primary inline-flex items-center gap-1.5 text-sm font-semibold"
          href={leagueCalendarUrl(env.VITE_SERVER_URL, league.id, linkCode)}
        >
          <CalendarPlus aria-hidden className="size-4" />
          Add to calendar
        </a>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <LeagueAnnouncementsFeed code={linkCode} leagueId={league.id} />
          {league.description ? (
            <section className="border-border bg-card rounded-lg border p-5">
              <h2 className="text-base font-bold">About</h2>
              <p className="text-muted-foreground mt-2 text-sm whitespace-pre-line">
                {league.description}
              </p>
            </section>
          ) : null}
          {preset ? (
            <section className="border-border bg-card rounded-lg border p-5">
              <h2 className="text-base font-bold">How it works</h2>
              <p className="mt-2 text-sm">{preset.summary}</p>
              <ul className="text-muted-foreground mt-3 list-disc space-y-1 pl-5 text-sm">
                {preset.howItWorks.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </section>
          ) : null}
          {league.operationMode === "autonomous" ? (
            <ParkWeekView code={linkCode} detail={detail} />
          ) : null}
          <StandingsPreview detail={detail} />
          <UpcomingSessions detail={detail} />
        </div>
        <aside className="space-y-4 lg:sticky lg:top-(--header-height) lg:self-start">
          <JoinLeaguePanel
            checkout={checkout}
            detail={detail}
            key={league.id}
          />
        </aside>
      </div>
    </div>
  );
};

export const PublicLeaguePage = ({
  checkout,
  code,
  id,
}: {
  checkout?: CheckoutReturn;
  code?: string;
  id: string;
}) => {
  const { data, error, isPending, refetch } = usePublicLeague(id, code);

  if (isPending) {
    return (
      <div
        className="mx-auto max-w-6xl space-y-4 px-4 py-6"
        data-testid="league-loading"
      >
        <div className="bg-muted h-44 animate-pulse rounded-lg" />
        <div className="bg-muted h-64 animate-pulse rounded-lg" />
      </div>
    );
  }

  if (error instanceof LeagueApiError && error.status === 404) {
    return <LeagueNotFound />;
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <h1 className="text-xl font-bold">We couldn&apos;t load this league</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          Check your connection and try again.
        </p>
        <button
          className="text-primary mt-4 text-sm font-semibold"
          onClick={() => refetch()}
          type="button"
        >
          Try again
        </button>
      </div>
    );
  }

  return <PublicLeagueView checkout={checkout} code={code} detail={data} />;
};
