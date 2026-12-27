import { Button, buttonVariants } from "@rallycaststv/ui/components/button";
import { Checkbox } from "@rallycaststv/ui/components/checkbox";
import { Input } from "@rallycaststv/ui/components/input";
import { cn } from "@rallycaststv/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import { Trophy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  parseCourtLabels,
  parseQualifiers,
  previewSeeds,
  QUALIFIER_PRESETS,
} from "@/lib/game-day";
import type {
  PlayoffResponse,
  QualifierMode,
  StandingRow,
} from "@/lib/hooks/use-game-day";
import {
  usePlayoff,
  useQualifiersPreview,
  useSeedPlayoffs,
  useStandings,
  useVenueSearch,
} from "@/lib/hooks/use-game-day";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";
import {
  DEFAULT_SESSION_TIME,
  formatSessionWhen,
  isLeagueApiCode,
  leagueOpsErrorMessage,
  zonedDateKey,
  zonedDateTimeToIso,
  zonedTimeKey,
} from "@/lib/league-ops";

import { LeaguePill } from "../league-badges";
import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  PlayerAvatar,
} from "../ops-ui";
import { selectClassName, WizardField } from "../wizard/field";
import {
  PerPoolPicker,
  poolPreviewSummary,
  PoolQualifierPreview,
  QualifierModeToggle,
  supportsPoolQualifiers,
} from "./pool-qualifiers";

const PLAYOFF_STATUS_LABELS: Record<string, string> = {
  cancelled: "Cancelled",
  completed: "Completed",
  draft: "Draft",
  published: "Published",
};

type League = ManagedLeagueDetail["league"];
type Playoff = NonNullable<PlayoffResponse["playoff"]>;

/** Per-pool seeding state and the server preview it drives (A.5). */
const usePoolSeeding = (
  league: League,
  filter: { divisionId: string | null; includeIneligible: boolean },
  ready: boolean
) => {
  const available = supportsPoolQualifiers(league);
  const [mode, setMode] = useState<QualifierMode>("overall");
  const [perPool, setPerPool] = useState(2);
  const active = available && mode === "pool_top_n";
  const preview = useQualifiersPreview(
    league.id,
    { ...filter, perPool, qualifierMode: "pool_top_n" },
    active && ready
  );
  const total = preview.data?.totalQualifiers ?? 0;
  return {
    active,
    available,
    // The server needs a bracket of at least two.
    blocked: active && !(preview.isSuccess && total >= 2),
    handleModeChange: setMode,
    handlePerPoolChange: setPerPool,
    mode,
    perPool,
    preview,
  };
};

const seededToast = (data: {
  announcementPostId?: string | null;
  seeded: readonly unknown[];
}) =>
  toast.success(
    `Bracket seeded · ${data.seeded.length} in the field${
      data.announcementPostId ? " · Players were told" : ""
    }`
  );

const presetClass =
  "rounded-md border px-3 py-1.5 text-sm font-semibold tabular-nums";

export const SeedList = ({ seeds }: { seeds: readonly StandingRow[] }) =>
  seeds.length === 0 ? (
    <OpsEmpty>
      No one qualifies yet. Standings fill in after scored matches.
    </OpsEmpty>
  ) : (
    <ol className="divide-border divide-y text-sm" aria-label="Seeded field">
      {seeds.map((row, index) => (
        <li className="flex items-center gap-3 py-2" key={row.id}>
          <span className="text-primary w-8 font-bold tabular-nums">
            #{index + 1}
          </span>
          <PlayerAvatar image={row.image} name={row.displayName} />
          <span className="flex-1 truncate font-medium">{row.displayName}</span>
          <span className="text-muted-foreground text-xs tabular-nums">
            Rank {row.rank} · {row.matchesWon}-{row.matchesLost}
          </span>
          {row.eligible ? null : <LeaguePill>Not eligible</LeaguePill>}
        </li>
      ))}
    </ol>
  );

export const PlayoffSummaryCard = ({
  onReseed,
  playoff,
  timeZone,
}: {
  onReseed?: () => void;
  playoff: Playoff;
  timeZone: string | null;
}) => {
  const draft = playoff.event.status === "draft";
  return (
    <OpsCard
      description={
        playoff.event.startsAt
          ? `Starts ${formatSessionWhen(String(playoff.event.startsAt), timeZone)}`
          : undefined
      }
      title={playoff.event.name}
    >
      <div className="flex flex-wrap items-center gap-2">
        <LeaguePill tone={draft ? "neutral" : "primary"}>
          {PLAYOFF_STATUS_LABELS[playoff.event.status] ?? playoff.event.status}
        </LeaguePill>
        {playoff.seededAt ? (
          <span className="text-muted-foreground text-xs">
            Seeded {formatSessionWhen(playoff.seededAt, timeZone)}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        <Link
          className={buttonVariants({ size: "sm" })}
          params={{ id: playoff.eventId }}
          to="/events/$id/bracket"
        >
          View bracket
        </Link>
        <Link
          className={buttonVariants({ size: "sm", variant: "outline" })}
          params={{ id: playoff.eventId }}
          to="/events/$id/manage"
        >
          Manage event
        </Link>
        {draft && onReseed ? (
          <Button onClick={onReseed} size="sm" variant="ghost">
            Re-seed draft
          </Button>
        ) : null}
      </div>
    </OpsCard>
  );
};

const VenuePicker = ({
  onChange,
  value,
}: {
  onChange: (venue: { id: string; name: string } | null) => void;
  value: { id: string; name: string } | null;
}) => {
  const [query, setQuery] = useState("");
  const venues = useVenueSearch(query);
  if (value) {
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="font-medium">{value.name}</span>
        <Button onClick={() => onChange(null)} size="sm" variant="ghost">
          Change
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <Input
        id="playoff-venue"
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search venues (uses the league venue if blank)"
        value={query}
      />
      {venues.data && venues.data.length > 0 ? (
        <ul className="border-border divide-border max-h-48 divide-y overflow-y-auto rounded-md border text-sm">
          {venues.data.map((venue) => (
            <li key={venue.id}>
              <button
                className="hover:bg-muted w-full px-3 py-2 text-left"
                onClick={() => onChange({ id: venue.id, name: venue.name })}
                type="button"
              >
                {venue.name}
                {venue.city ? (
                  <span className="text-muted-foreground">
                    {" "}
                    · {venue.city}
                    {venue.state ? `, ${venue.state}` : ""}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};

const seededFieldDescription = (
  needsDivision: boolean,
  pool: ReturnType<typeof usePoolSeeding>,
  preview: ReturnType<typeof previewSeeds>
) => {
  if (needsDivision) {
    return "Waiting for a division";
  }
  return pool.active
    ? poolPreviewSummary(pool.preview.data)
    : `${preview.seeds.length} of ${preview.poolSize} who can qualify`;
};

// oxlint-disable-next-line complexity -- One form with a field per seeding option; each adds a single default or guard.
const SeedForm = ({
  existingStartsAt,
  league,
  replaceExisting,
}: {
  /** A re-seed keeps the current bracket's start unless the organizer edits it. */
  existingStartsAt?: string | null;
  league: League;
  replaceExisting: boolean;
}) => {
  const navigate = useNavigate();
  const standings = useStandings(league.id, { includeIneligible: true });
  const seed = useSeedPlayoffs(league.id);
  const divisions = standings.data?.divisions ?? [];
  const [divisionId, setDivisionId] = useState<string>("");
  const [preset, setPreset] = useState<number | "custom">(4);
  const [custom, setCustom] = useState("12");
  const [includeIneligible, setIncludeIneligible] = useState(false);
  const [date, setDate] = useState(() =>
    zonedDateKey(
      existingStartsAt ?? new Date(Date.now() + 7 * 86_400_000).toISOString(),
      league.timeZone
    )
  );
  const [time, setTime] = useState(() =>
    existingStartsAt
      ? zonedTimeKey(existingStartsAt, league.timeZone)
      : (league.startTime ?? DEFAULT_SESSION_TIME)
  );
  const [venue, setVenue] = useState<{ id: string; name: string } | null>(null);
  const [courts, setCourts] = useState(league.courtLabels.join(", "));
  const [publish, setPublish] = useState(false);

  const qualifiers = preset === "custom" ? parseQualifiers(custom) : preset;
  // Same gate as the server: more than one division among the standings.
  const divisionIds = new Set(
    (standings.data?.standings ?? []).map((row) => row.divisionId)
  );
  const divisionRequired = divisionIds.size > 1;
  const scopedDivision = divisionId || null;
  const needsDivision = divisionRequired && !divisionId;
  // No mixed-division preview: wait until a division is picked.
  const preview = previewSeeds(
    needsDivision ? [] : (standings.data?.standings ?? []),
    {
      divisionId: scopedDivision,
      includeIneligible,
      qualifiers: qualifiers ?? 0,
    }
  );
  const pool = usePoolSeeding(
    league,
    { divisionId: scopedDivision, includeIneligible },
    !needsDivision
  );
  const startAt = zonedDateTimeToIso(date, time, league.timeZone);
  const short =
    !pool.active &&
    !needsDivision &&
    qualifiers !== null &&
    preview.poolSize < qualifiers;
  const blocked =
    (!pool.active && qualifiers === null) ||
    pool.blocked ||
    !startAt ||
    needsDivision ||
    short ||
    seed.isPending;

  const submit = () => {
    if (blocked || !startAt) {
      return;
    }
    const courtLabels = parseCourtLabels(courts);
    seed.mutate(
      {
        ...(courtLabels.length > 0 ? { courtLabels } : {}),
        ...(scopedDivision ? { divisionId: scopedDivision } : {}),
        includeIneligible,
        publish,
        ...(pool.active
          ? { perPool: pool.perPool, qualifierMode: "pool_top_n" as const }
          : { qualifiers: qualifiers ?? undefined }),
        replaceExisting,
        startAt,
        ...(venue ? { venueId: venue.id } : {}),
      },
      {
        onSuccess: (data) => {
          seededToast(data);
          navigate({
            params: { id: data.event.id },
            to: "/events/$id/bracket",
          });
        },
      }
    );
  };

  if (standings.isPending) {
    return <OpsLoading rows={4} />;
  }
  if (standings.error) {
    return (
      <OpsError error={standings.error} onRetry={() => standings.refetch()} />
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <OpsCard
        description="Seeds come straight from the standings. One click builds the bracket event."
        title={replaceExisting ? "Re-seed the draft bracket" : "Seed playoffs"}
      >
        {divisionRequired || divisions.length > 1 ? (
          <WizardField
            error={needsDivision ? "Pick a division to seed." : undefined}
            htmlFor="playoff-division"
            label="Division"
          >
            <select
              className={selectClassName}
              id="playoff-division"
              onChange={(event) => setDivisionId(event.target.value)}
              value={divisionId}
            >
              <option value="">Choose a division</option>
              {divisions.map((division) => (
                <option key={division.id} value={division.id}>
                  {division.name}
                </option>
              ))}
            </select>
          </WizardField>
        ) : null}
        {pool.available ? (
          <QualifierModeToggle
            onChange={pool.handleModeChange}
            value={pool.mode}
          />
        ) : null}
        {pool.active ? (
          <PerPoolPicker
            onChange={pool.handlePerPoolChange}
            value={pool.perPool}
          />
        ) : (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Qualifiers</legend>
            <div className="flex flex-wrap gap-2">
              {QUALIFIER_PRESETS.map((value) => (
                <button
                  aria-pressed={preset === value}
                  className={cn(
                    presetClass,
                    preset === value
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border"
                  )}
                  key={value}
                  onClick={() => setPreset(value)}
                  type="button"
                >
                  {value}
                </button>
              ))}
              <button
                aria-pressed={preset === "custom"}
                className={cn(
                  presetClass,
                  preset === "custom"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border"
                )}
                onClick={() => setPreset("custom")}
                type="button"
              >
                Custom
              </button>
              {preset === "custom" ? (
                <Input
                  aria-label="Custom qualifiers"
                  className="h-9 w-24"
                  inputMode="numeric"
                  onChange={(event) => setCustom(event.target.value)}
                  value={custom}
                />
              ) : null}
            </div>
            {qualifiers === null ? (
              <p className="text-destructive text-xs" role="alert">
                Pick 2 to 64 qualifiers.
              </p>
            ) : null}
            {short ? (
              <p className="text-destructive text-xs" role="alert">
                Only {preview.poolSize} can qualify. Lower the number
                {preview.ineligibleCount > 0 && !includeIneligible
                  ? " or include ineligible players"
                  : ""}
                .
              </p>
            ) : null}
          </fieldset>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <WizardField
            error={startAt ? undefined : "Pick a valid date and time."}
            htmlFor="playoff-date"
            label="Date"
          >
            <Input
              id="playoff-date"
              onChange={(event) => setDate(event.target.value)}
              type="date"
              value={date}
            />
          </WizardField>
          <WizardField
            hint={
              league.timeZone ? `League time (${league.timeZone})` : undefined
            }
            htmlFor="playoff-time"
            label="Start time"
          >
            <Input
              id="playoff-time"
              onChange={(event) => setTime(event.target.value)}
              type="time"
              value={time}
            />
          </WizardField>
        </div>
        <WizardField htmlFor="playoff-venue" label="Venue">
          <VenuePicker onChange={setVenue} value={venue} />
        </WizardField>
        <WizardField
          hint="Comma separated, e.g. Court 1, Court 2"
          htmlFor="playoff-courts"
          label="Courts"
        >
          <Input
            id="playoff-courts"
            onChange={(event) => setCourts(event.target.value)}
            value={courts}
          />
        </WizardField>
        <label
          className="flex items-center gap-2 text-sm"
          htmlFor="playoff-include-ineligible"
        >
          <Checkbox
            checked={includeIneligible}
            id="playoff-include-ineligible"
            onCheckedChange={(checked) =>
              setIncludeIneligible(checked === true)
            }
          />
          Include ineligible ({preview.ineligibleCount} below the participation
          minimum)
        </label>
        <label
          className="flex items-center gap-2 text-sm"
          htmlFor="playoff-publish"
        >
          <Checkbox
            checked={publish}
            id="playoff-publish"
            onCheckedChange={(checked) => setPublish(checked === true)}
          />
          Publish the bracket now (needs a venue)
        </label>
        {seed.error ? (
          <p className="text-destructive text-sm" role="alert">
            {isLeagueApiCode(seed.error, "VENUE_REQUIRED")
              ? "Pick a venue to publish, or leave the bracket as a draft."
              : leagueOpsErrorMessage(seed.error)}
          </p>
        ) : null}
        <Button disabled={blocked} onClick={submit}>
          <Trophy aria-hidden className="size-4" />
          {seed.isPending ? "Seeding…" : "Seed Playoff Bracket"}
        </Button>
      </OpsCard>
      <OpsCard
        description={seededFieldDescription(needsDivision, pool, preview)}
        title="Seeded field"
      >
        {needsDivision ? (
          <p className="text-muted-foreground text-sm">
            Pick a division to see who gets seeded.
          </p>
        ) : null}
        {!needsDivision && pool.active ? (
          <PoolQualifierPreview
            error={pool.preview.error}
            isPending={pool.preview.isPending}
            onRetry={() => pool.preview.refetch()}
            preview={pool.preview.data}
          />
        ) : null}
        {needsDivision || pool.active ? null : (
          <SeedList seeds={preview.seeds} />
        )}
      </OpsCard>
    </div>
  );
};

/** 1-click playoffs from standings (spec §7.8, 2A-12). */
export const PlayoffsPanel = ({ league }: { league: League }) => {
  const playoff = usePlayoff(league.id);
  const [reseeding, setReseeding] = useState(false);

  if (playoff.isPending) {
    return <OpsLoading rows={3} />;
  }
  if (!playoff.data) {
    return <OpsError error={playoff.error} onRetry={() => playoff.refetch()} />;
  }
  const existing = playoff.data.playoff;
  const seedable = league.status === "active" || league.status === "playoffs";

  return (
    <div className="space-y-6">
      {existing ? (
        <PlayoffSummaryCard
          onReseed={seedable ? () => setReseeding(true) : undefined}
          playoff={existing}
          timeZone={league.timeZone}
        />
      ) : null}
      {!seedable && !existing ? (
        <OpsCard title="Playoffs">
          <OpsEmpty>
            Playoffs open once the season is active. Start the season from the
            schedule first.
          </OpsEmpty>
        </OpsCard>
      ) : null}
      {seedable && (!existing || reseeding) ? (
        <SeedForm
          existingStartsAt={
            existing?.event.startsAt ? String(existing.event.startsAt) : null
          }
          league={league}
          replaceExisting={Boolean(existing)}
        />
      ) : null}
    </div>
  );
};
