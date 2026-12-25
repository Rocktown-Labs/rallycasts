import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { useState } from "react";
import { toast } from "sonner";

import type {
  CreateDivisionInput,
  LeagueDivision,
} from "@/lib/hooks/use-league-operations";
import {
  useCreateDivision,
  useDeleteDivision,
  useLeagueDivisions,
  useUpdateDivision,
} from "@/lib/hooks/use-league-operations";
import type { ManagedLeagueDetail } from "@/lib/hooks/use-leagues";
import {
  isInvalidRating,
  leagueOpsErrorMessage,
  parseRating,
} from "@/lib/league-ops";

import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  toastOpsError,
} from "../ops-ui";
import { WizardField } from "../wizard/field";

type League = ManagedLeagueDetail["league"];

/** Validates the new-division form into a POST body or an error string. */
export const buildDivisionBody = (form: {
  name: string;
  skillMax: string;
  skillMin: string;
  sortOrder: number;
}): CreateDivisionInput | string => {
  const name = form.name.trim();
  if (!name) {
    return "Give the division a name.";
  }
  const skillMin = parseRating(form.skillMin);
  const skillMax = parseRating(form.skillMax);
  if (isInvalidRating(skillMin) || isInvalidRating(skillMax)) {
    return "Skill levels must be numbers from 0 to 8.";
  }
  if (skillMin !== null && skillMax !== null && skillMin > skillMax) {
    return "The lowest skill level can't be above the highest.";
  }
  return { name, skillMax, skillMin, sortOrder: form.sortOrder };
};

const skillRange = (division: LeagueDivision) => {
  if (division.skillMin !== null && division.skillMax !== null) {
    return `Skill ${division.skillMin}–${division.skillMax}`;
  }
  if (division.skillMin !== null) {
    return `Skill ${division.skillMin}+`;
  }
  if (division.skillMax !== null) {
    return `Skill up to ${division.skillMax}`;
  }
  return "Any skill level";
};

const DivisionRow = ({
  division,
  leagueId,
}: {
  division: LeagueDivision;
  leagueId: string;
}) => {
  const [name, setName] = useState(division.name);
  const [confirm, setConfirm] = useState(false);
  const update = useUpdateDivision(leagueId);
  const remove = useDeleteDivision(leagueId);
  const onError = toastOpsError;
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <Input
        aria-label="Division name"
        className="h-8 max-w-56 font-semibold"
        maxLength={60}
        onBlur={() => {
          const trimmed = name.trim();
          if (!trimmed || trimmed === division.name) {
            setName(division.name);
            return;
          }
          update.mutate(
            { divisionId: division.id, json: { name: trimmed } },
            { onError }
          );
        }}
        onChange={(event) => setName(event.target.value)}
        value={name}
      />
      <span className="text-muted-foreground flex-1 text-sm">
        {skillRange(division)}
        {division.maxUnits ? ` · Up to ${division.maxUnits}` : ""}
      </span>
      {confirm ? (
        <>
          <Button
            disabled={remove.isPending}
            onClick={() => remove.mutate(division.id, { onError })}
            size="sm"
            variant="destructive"
          >
            Delete division
          </Button>
          <Button onClick={() => setConfirm(false)} size="sm" variant="ghost">
            Keep
          </Button>
        </>
      ) : (
        <Button onClick={() => setConfirm(true)} size="sm" variant="ghost">
          Delete
        </Button>
      )}
    </li>
  );
};

const NewDivisionForm = ({
  leagueId,
  nextSortOrder,
  onDone,
}: {
  leagueId: string;
  nextSortOrder: number;
  onDone: () => void;
}) => {
  const [form, setForm] = useState({ name: "", skillMax: "", skillMin: "" });
  const [formError, setFormError] = useState<string | null>(null);
  const create = useCreateDivision(leagueId);
  const set = (patch: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setFormError(null);
  };
  return (
    <form
      className="border-border space-y-4 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const body = buildDivisionBody({ ...form, sortOrder: nextSortOrder });
        if (typeof body === "string") {
          setFormError(body);
          return;
        }
        create.mutate(body, {
          onError: (error) => setFormError(leagueOpsErrorMessage(error)),
          onSuccess: () => {
            toast.success("Division added");
            onDone();
          },
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <WizardField htmlFor="division-name" label="Name">
          <Input
            id="division-name"
            maxLength={60}
            onChange={(event) => set({ name: event.target.value })}
            placeholder="Intermediate"
            value={form.name}
          />
        </WizardField>
        <WizardField
          hint="Optional"
          htmlFor="division-min"
          label="Lowest skill"
        >
          <Input
            id="division-min"
            inputMode="decimal"
            onChange={(event) => set({ skillMin: event.target.value })}
            placeholder="3.0"
            value={form.skillMin}
          />
        </WizardField>
        <WizardField
          hint="Optional"
          htmlFor="division-max"
          label="Highest skill"
        >
          <Input
            id="division-max"
            inputMode="decimal"
            onChange={(event) => set({ skillMax: event.target.value })}
            placeholder="3.5"
            value={form.skillMax}
          />
        </WizardField>
      </div>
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
          Add division
        </Button>
      </div>
    </form>
  );
};

export const DivisionsPanel = ({ league }: { league: League }) => {
  const [creating, setCreating] = useState(false);
  const divisions = useLeagueDivisions(league.id);
  const rows = divisions.data?.divisions ?? [];
  let nextSortOrder = 0;
  for (const row of rows) {
    nextSortOrder = Math.max(nextSortOrder, row.sortOrder + 1);
  }

  return (
    <OpsCard
      action={
        creating ? null : (
          <Button onClick={() => setCreating(true)} variant="outline">
            New division
          </Button>
        )
      }
      description="Split players by level so each group has its own standings."
      title="Divisions"
    >
      {creating ? (
        <NewDivisionForm
          leagueId={league.id}
          nextSortOrder={nextSortOrder}
          onDone={() => setCreating(false)}
        />
      ) : null}
      {divisions.isPending ? <OpsLoading rows={1} /> : null}
      {divisions.error ? (
        <OpsError error={divisions.error} onRetry={() => divisions.refetch()} />
      ) : null}
      {divisions.data && rows.length === 0 ? (
        <OpsEmpty>
          No divisions — everyone competes in {league.divisionLabel || "Open"}.
        </OpsEmpty>
      ) : null}
      {rows.length > 0 ? (
        <ul className="divide-border divide-y">
          {rows.map((division) => (
            <DivisionRow
              division={division}
              key={division.id}
              leagueId={league.id}
            />
          ))}
        </ul>
      ) : null}
    </OpsCard>
  );
};
