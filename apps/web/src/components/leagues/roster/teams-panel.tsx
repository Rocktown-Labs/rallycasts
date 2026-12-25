import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import type {
  LeagueTeam,
  RosterMember,
} from "@/lib/hooks/use-league-operations";
import {
  useAddSub,
  useAddTeamMember,
  useCreateTeam,
  useDeleteTeam,
  useLeagueRoster,
  useRemoveSub,
  useRemoveTeamMember,
  useUpdateTeam,
} from "@/lib/hooks/use-league-operations";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";
import { leagueOpsErrorMessage, normalizeUsername } from "@/lib/league-ops";

import { LeaguePill } from "../league-badges";
import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  toastOpsError,
} from "../ops-ui";
import { WizardField, selectClassName } from "../wizard/field";

type League = ManagedLeagueDetail["league"];

/** Two starters fill a doubles team; extra people join as subs. */
/** Mirrors MAX_DOUBLES_STARTERS in apps/server/src/lib/league/roster.ts. */
export const TEAM_STARTER_LIMIT = 2;

export const isTeamFull = (team: Pick<LeagueTeam, "starters">) =>
  team.starters.length >= TEAM_STARTER_LIMIT;

const UsernameAdder = ({
  disabled,
  disabledHint,
  label,
  onAdd,
  pending,
}: {
  disabled?: boolean;
  disabledHint?: string;
  label: string;
  onAdd: (username: string, reset: () => void) => void;
  pending: boolean;
}) => {
  const [value, setValue] = useState("");
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const username = normalizeUsername(value);
        if (username) {
          onAdd(username, () => setValue(""));
        }
      }}
    >
      <Input
        aria-label={label}
        className="h-8"
        disabled={disabled}
        onChange={(event) => setValue(event.target.value)}
        placeholder={disabled ? disabledHint : "@username"}
        value={value}
      />
      <Button
        disabled={disabled || pending || !normalizeUsername(value)}
        size="sm"
        type="submit"
        variant="outline"
      >
        {label}
      </Button>
    </form>
  );
};

const TeamCard = ({
  leagueId,
  team,
}: {
  leagueId: string;
  team: LeagueTeam;
}) => {
  const [name, setName] = useState(team.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const update = useUpdateTeam(leagueId);
  const remove = useDeleteTeam(leagueId);
  const addMember = useAddTeamMember(leagueId);
  const removeMember = useRemoveTeamMember(leagueId);
  const addSub = useAddSub(leagueId);
  const removeSub = useRemoveSub(leagueId);
  const onError = toastOpsError;
  const full = isTeamFull(team);

  const rename = () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === team.name) {
      setName(team.name);
      return;
    }
    update.mutate(
      { json: { name: trimmed }, teamId: team.id },
      { onError, onSuccess: () => toast.success("Team renamed") }
    );
  };

  return (
    <li
      className="border-border bg-background space-y-3 rounded-lg border p-4"
      data-testid={`team-${team.id}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Team name"
          className="h-8 max-w-64 font-semibold"
          onBlur={rename}
          onChange={(event) => setName(event.target.value)}
          value={name}
        />
        {team.active ? null : <LeaguePill>Inactive</LeaguePill>}
        {full ? <LeaguePill tone="primary">Full</LeaguePill> : null}
        <div className="ml-auto flex items-center gap-1">
          {team.active ? null : (
            <Button
              onClick={() =>
                update.mutate(
                  { json: { active: true }, teamId: team.id },
                  { onError }
                )
              }
              size="sm"
              variant="outline"
            >
              Reactivate
            </Button>
          )}
          {confirmDelete ? (
            <>
              <Button
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(team.id, {
                    onError,
                    onSuccess: (body) =>
                      toast.success(
                        body.deleted
                          ? "Team deleted"
                          : "Team has match history, so it was made inactive"
                      ),
                  })
                }
                size="sm"
                variant="destructive"
              >
                Confirm
              </Button>
              <Button
                onClick={() => setConfirmDelete(false)}
                size="sm"
                variant="ghost"
              >
                Keep
              </Button>
            </>
          ) : (
            team.active && (
              <Button
                onClick={() => setConfirmDelete(true)}
                size="sm"
                variant="ghost"
              >
                Remove team
              </Button>
            )
          )}
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs font-semibold uppercase">
            Players ({team.starters.length}/{TEAM_STARTER_LIMIT})
          </p>
          <ul className="space-y-1">
            {team.starters.map((starter) => (
              <li
                className="flex items-center justify-between gap-2 text-sm"
                key={starter.userId}
              >
                <span className="truncate">
                  {starter.displayName}
                  {starter.userId === team.captainUserId ? (
                    <span className="text-muted-foreground"> · Captain</span>
                  ) : null}
                </span>
                <Button
                  aria-label={`Remove ${starter.displayName} from ${team.name}`}
                  onClick={() =>
                    removeMember.mutate(
                      { teamId: team.id, userId: starter.userId },
                      { onError }
                    )
                  }
                  size="icon-xs"
                  variant="ghost"
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
          <UsernameAdder
            disabled={full || !team.active}
            disabledHint={full ? "Team is full" : "Team is inactive"}
            label="Add player"
            onAdd={(username, reset) =>
              addMember.mutate(
                { json: { username }, teamId: team.id },
                { onError, onSuccess: reset }
              )
            }
            pending={addMember.isPending}
          />
        </div>
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs font-semibold uppercase">
            Subs ({team.subs.length})
          </p>
          {team.subs.length === 0 ? (
            <p className="text-muted-foreground text-sm">No subs yet.</p>
          ) : (
            <ul className="space-y-1">
              {team.subs.map((sub) => (
                <li
                  className="flex items-center justify-between gap-2 text-sm"
                  key={sub.userId}
                >
                  <span className="truncate">{sub.displayName}</span>
                  <Button
                    aria-label={`Remove sub ${sub.displayName}`}
                    onClick={() =>
                      removeSub.mutate(
                        { teamId: team.id, userId: sub.userId },
                        { onError }
                      )
                    }
                    size="icon-xs"
                    variant="ghost"
                  >
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <UsernameAdder
            disabled={!team.active}
            disabledHint="Team is inactive"
            label="Add sub"
            onAdd={(username, reset) =>
              addSub.mutate(
                { json: { username }, teamId: team.id },
                { onError, onSuccess: reset }
              )
            }
            pending={addSub.isPending}
          />
        </div>
      </div>
    </li>
  );
};

const CreateTeamForm = ({
  freeAgents,
  leagueId,
  onDone,
}: {
  freeAgents: RosterMember[];
  leagueId: string;
  onDone: () => void;
}) => {
  const [name, setName] = useState("");
  const [captain, setCaptain] = useState("");
  const [partner, setPartner] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const create = useCreateTeam(leagueId);

  const submit = () => {
    if (!name.trim()) {
      setFormError("Give the team a name.");
      return;
    }
    if (!captain) {
      setFormError("Pick a captain from the roster.");
      return;
    }
    create.mutate(
      {
        captainUserId: captain,
        name: name.trim(),
        ...(partner ? { partnerUserId: partner } : {}),
      },
      {
        onError: (error) => setFormError(leagueOpsErrorMessage(error)),
        onSuccess: () => {
          toast.success("Team created");
          onDone();
        },
      }
    );
  };

  return (
    <form
      className="border-border space-y-4 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <WizardField htmlFor="team-name" label="Team name">
          <Input
            id="team-name"
            maxLength={80}
            onChange={(event) => {
              setName(event.target.value);
              setFormError(null);
            }}
            value={name}
          />
        </WizardField>
        <WizardField htmlFor="team-captain" label="Captain">
          <select
            className={selectClassName}
            id="team-captain"
            onChange={(event) => {
              const nextCaptain = event.target.value;
              setCaptain(nextCaptain);
              if (partner === nextCaptain) {
                setPartner("");
              }
              setFormError(null);
            }}
            value={captain}
          >
            <option value="">Pick a player</option>
            {freeAgents.map((member) => (
              <option key={member.userId} value={member.userId}>
                {member.displayName}
              </option>
            ))}
          </select>
        </WizardField>
        <WizardField htmlFor="team-partner" label="Partner (optional)">
          <select
            className={selectClassName}
            id="team-partner"
            onChange={(event) => setPartner(event.target.value)}
            value={partner}
          >
            <option value="">Add later</option>
            {freeAgents
              .filter((member) => member.userId !== captain)
              .map((member) => (
                <option key={member.userId} value={member.userId}>
                  {member.displayName}
                </option>
              ))}
          </select>
        </WizardField>
      </div>
      {freeAgents.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Everyone on the roster is already on a team. Add players first.
        </p>
      ) : null}
      {formError ? (
        <p className="text-destructive text-sm" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onDone} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={create.isPending} type="submit">
          Create team
        </Button>
      </div>
    </form>
  );
};

export const TeamsPanel = ({ league }: { league: League }) => {
  const [creating, setCreating] = useState(false);
  const roster = useLeagueRoster(league.id, true);
  const teams = roster.data?.teams ?? [];
  const freeAgents = (roster.data?.members ?? []).filter(
    (member) =>
      member.active &&
      !member.isSub &&
      !teams.some((team) => team.active && team.id === member.teamId)
  );

  return (
    <OpsCard
      action={
        creating ? null : (
          <Button onClick={() => setCreating(true)} variant="outline">
            New team
          </Button>
        )
      }
      description="Teams keep the same two players all season. Subs fill in when a player is out."
      title="Teams"
    >
      {creating ? (
        <CreateTeamForm
          freeAgents={freeAgents}
          leagueId={league.id}
          onDone={() => setCreating(false)}
        />
      ) : null}
      {roster.isPending ? <OpsLoading rows={2} /> : null}
      {roster.error ? (
        <OpsError error={roster.error} onRetry={() => roster.refetch()} />
      ) : null}
      {roster.data && teams.length === 0 ? (
        <OpsEmpty>
          No teams yet. Add a pair on the roster or create a team here.
        </OpsEmpty>
      ) : null}
      {teams.length > 0 ? (
        <ul className="grid gap-3 lg:grid-cols-2">
          {teams.map((team) => (
            <TeamCard key={team.id} leagueId={league.id} team={team} />
          ))}
        </ul>
      ) : null}
    </OpsCard>
  );
};
