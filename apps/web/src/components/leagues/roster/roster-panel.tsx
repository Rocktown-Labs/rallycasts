import { Button } from "@rallycaststv/ui/components/button";
import { Checkbox } from "@rallycaststv/ui/components/checkbox";
import { Input } from "@rallycaststv/ui/components/input";
import { Label } from "@rallycaststv/ui/components/label";
import { cn } from "@rallycaststv/ui/lib/utils";
import { Download, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import type {
  LeagueDivision,
  RosterMember,
} from "@/lib/hooks/use-league-operations";
import {
  useDownloadRosterCsv,
  useLeagueDivisions,
  useLeagueRoster,
  useRemoveRosterMember,
  useUpdateRosterMember,
} from "@/lib/hooks/use-league-operations";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";
import { leagueCapacityCopy } from "@/lib/league-labels";
import { isInvalidRating, parseRating } from "@/lib/league-ops";

import { LeaguePill } from "../league-badges";
import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  OpsStat,
  PlayerAvatar,
  toastOpsError,
} from "../ops-ui";
import { selectClassName } from "../wizard/field";
import { AddPlayerForm } from "./add-player-form";
import { DivisionsPanel } from "./divisions-panel";
import { TeamsPanel } from "./teams-panel";

type League = ManagedLeagueDetail["league"];

export const leagueUsesTeams = (league: {
  matchupType?: string | null;
  sessionFormat?: string | null;
}) => league.matchupType !== "singles";

const MemberRating = ({
  leagueId,
  member,
}: {
  leagueId: string;
  member: RosterMember;
}) => {
  const [value, setValue] = useState(
    member.rating === null ? "" : String(member.rating)
  );
  const update = useUpdateRosterMember(leagueId);
  const save = () => {
    const rating = parseRating(value);
    if (isInvalidRating(rating)) {
      toast.error("Rating must be a number from 0 to 8.");
      setValue(member.rating === null ? "" : String(member.rating));
      return;
    }
    if (rating === member.rating) {
      return;
    }
    update.mutate(
      { json: { rating }, memberId: member.id },
      { onError: toastOpsError }
    );
  };
  return (
    <Input
      aria-label={`Rating for ${member.displayName}`}
      className="h-8 w-16 text-center tabular-nums"
      inputMode="decimal"
      onBlur={save}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        }
      }}
      placeholder="—"
      value={value}
    />
  );
};

/**
 * Shows the division being saved while the write (and its refetch) is in
 * flight, so the choice doesn't snap back to the old value.
 */
const DivisionSelect = ({
  divisions,
  leagueId,
  member,
}: {
  divisions: LeagueDivision[];
  leagueId: string;
  member: RosterMember;
}) => {
  const update = useUpdateRosterMember(leagueId);
  const pending = update.isPending
    ? update.variables?.json.divisionId
    : undefined;
  const value = pending === undefined ? member.divisionId : pending;
  return (
    <select
      aria-label={`Division for ${member.displayName}`}
      className={cn(selectClassName, "h-8 w-36")}
      disabled={update.isPending}
      onChange={(event) =>
        update.mutate(
          {
            json: { divisionId: event.target.value || null },
            memberId: member.id,
          },
          { onError: toastOpsError }
        )
      }
      value={value ?? ""}
    >
      <option value="">No division</option>
      {divisions.map((division) => (
        <option key={division.id} value={division.id}>
          {division.name}
        </option>
      ))}
    </select>
  );
};

const MemberRow = ({
  divisions,
  leagueId,
  member,
}: {
  divisions: LeagueDivision[];
  leagueId: string;
  member: RosterMember;
}) => {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const update = useUpdateRosterMember(leagueId);
  const remove = useRemoveRosterMember(leagueId);
  const onError = toastOpsError;

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <PlayerAvatar image={member.image} name={member.displayName} />
      <div className="min-w-32 flex-1">
        <p className="truncate text-sm font-semibold">{member.displayName}</p>
        <p className="text-muted-foreground truncate text-xs">
          {member.username ? `@${member.username}` : "No username"}
          {member.teamName ? ` · ${member.teamName}` : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {member.isSub ? <LeaguePill>Sub</LeaguePill> : null}
        {member.active ? null : <LeaguePill>Inactive</LeaguePill>}
        {member.paymentStatus === "pending" ? (
          <LeaguePill>Payment pending</LeaguePill>
        ) : null}
        {member.paymentStatus === "paid" ? (
          <LeaguePill tone="primary">Paid</LeaguePill>
        ) : null}
      </div>
      {divisions.length > 0 ? (
        <DivisionSelect
          divisions={divisions}
          leagueId={leagueId}
          member={member}
        />
      ) : null}
      <MemberRating
        key={String(member.rating)}
        leagueId={leagueId}
        member={member}
      />
      {member.active ? (
        <div className="flex items-center gap-1">
          {confirmRemove ? (
            <>
              <Button
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(member.id, {
                    onError,
                    onSuccess: (body) =>
                      toast.success(
                        body.deleted
                          ? `${member.displayName} removed`
                          : `${member.displayName} marked inactive (they have match history)`
                      ),
                  })
                }
                size="sm"
                variant="destructive"
              >
                Confirm remove
              </Button>
              <Button
                onClick={() => setConfirmRemove(false)}
                size="sm"
                variant="ghost"
              >
                Keep
              </Button>
            </>
          ) : (
            <Button
              aria-label={`Remove ${member.displayName}`}
              onClick={() => setConfirmRemove(true)}
              size="sm"
              variant="ghost"
            >
              Remove
            </Button>
          )}
        </div>
      ) : (
        <Button
          disabled={update.isPending}
          onClick={() =>
            update.mutate(
              { json: { active: true }, memberId: member.id },
              { onError }
            )
          }
          size="sm"
          variant="outline"
        >
          Reactivate
        </Button>
      )}
    </li>
  );
};

const RosterCounts = ({
  counts,
  usesTeams,
}: {
  counts?: { activeMembers: number; activeTeams: number; subs: number };
  usesTeams: boolean;
}) => (
  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
    <OpsStat
      label="Active players"
      tone="primary"
      value={counts?.activeMembers ?? "–"}
    />
    {usesTeams ? (
      <OpsStat label="Teams" value={counts?.activeTeams ?? "–"} />
    ) : null}
    <OpsStat label="Subs" value={counts?.subs ?? "–"} />
  </div>
);

const ExportRosterButton = ({
  includeInactive,
  leagueId,
}: {
  includeInactive: boolean;
  leagueId: string;
}) => {
  const download = useDownloadRosterCsv(leagueId);
  return (
    <Button
      disabled={download.isPending}
      onClick={() =>
        download.mutate(includeInactive, { onError: toastOpsError })
      }
      variant="outline"
    >
      <Download aria-hidden className="size-4" />
      {download.isPending ? "Exporting…" : "Export CSV"}
    </Button>
  );
};

const RosterList = ({ league }: { league: League }) => {
  const [includeInactive, setIncludeInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const roster = useLeagueRoster(league.id, includeInactive);
  const divisions = useLeagueDivisions(league.id);
  const divisionRows = divisions.data?.divisions ?? [];
  const usesTeams = leagueUsesTeams(league);
  const copy = leagueCapacityCopy(league);
  const counts = roster.data?.counts;
  const members = roster.data?.members ?? [];

  return (
    <OpsCard
      action={
        adding ? null : (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setAdding(true)}>
              <UserPlus aria-hidden className="size-4" /> Add players
            </Button>
            <ExportRosterButton
              includeInactive={includeInactive}
              leagueId={league.id}
            />
          </div>
        )
      }
      description={
        league.maxUnits
          ? `Up to ${league.maxUnits} ${copy.plural}. Players added here skip the join link.`
          : "Players added here skip the join link."
      }
      title="Roster"
    >
      <RosterCounts counts={counts} usesTeams={usesTeams} />
      {adding ? (
        <AddPlayerForm
          allowPairs={usesTeams}
          divisions={divisionRows}
          leagueId={league.id}
          onDone={() => setAdding(false)}
        />
      ) : null}
      <div className="flex items-center gap-2">
        <Checkbox
          checked={includeInactive}
          id="roster-include-inactive"
          onCheckedChange={(checked) => setIncludeInactive(checked === true)}
        />
        <Label htmlFor="roster-include-inactive">Show inactive players</Label>
      </div>
      {roster.isPending ? <OpsLoading /> : null}
      {roster.error ? (
        <OpsError error={roster.error} onRetry={() => roster.refetch()} />
      ) : null}
      {roster.data && members.length === 0 ? (
        <OpsEmpty>
          No players yet. Share the join link or add players by username.
        </OpsEmpty>
      ) : null}
      {members.length > 0 ? (
        <ul className="divide-border divide-y" aria-label="Roster">
          {members.map((member) => (
            <MemberRow
              divisions={divisionRows}
              key={member.id}
              leagueId={league.id}
              member={member}
            />
          ))}
        </ul>
      ) : null}
    </OpsCard>
  );
};

export const RosterPanel = ({ league }: { league: League }) => (
  <div className="space-y-6">
    <RosterList league={league} />
    {leagueUsesTeams(league) ? <TeamsPanel league={league} /> : null}
    <DivisionsPanel league={league} />
  </div>
);
