import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { cn } from "@rallycaststv/ui/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

import type {
  AddRosterInput,
  LeagueDivision,
} from "@/lib/hooks/use-league-operations";
import { useAddRosterMember } from "@/lib/hooks/use-league-operations";
import {
  isInvalidRating,
  leagueOpsErrorMessage,
  normalizeUsername,
  parseRating,
} from "@/lib/league-ops";

import { WizardField, selectClassName } from "../wizard/field";

export type AddMode = "pair" | "player";

interface AddForm {
  divisionId: string;
  partner: string;
  rating: string;
  squadLine: "STARTER" | "SUB";
  username: string;
}

const EMPTY_FORM: AddForm = {
  divisionId: "",
  partner: "",
  rating: "",
  squadLine: "STARTER",
  username: "",
};

/** Builds the POST /roster body, or an error string for the form. */
export const buildAddRosterBody = (
  mode: AddMode,
  form: AddForm
): AddRosterInput | string => {
  const username = normalizeUsername(form.username);
  if (!username) {
    return "Enter the player's username.";
  }
  const rating = parseRating(form.rating);
  if (isInvalidRating(rating)) {
    return "Rating must be a number from 0 to 8.";
  }
  const body: AddRosterInput = {
    divisionId: form.divisionId || null,
    rating,
    username,
  };
  if (mode === "pair") {
    const partnerUsername = normalizeUsername(form.partner);
    if (!partnerUsername) {
      return "Enter the partner's username.";
    }
    if (partnerUsername.toLowerCase() === username.toLowerCase()) {
      return "A player can't partner with themselves.";
    }
    return { ...body, partnerUsername };
  }
  return form.squadLine === "SUB" ? { ...body, squadLine: "SUB" } : body;
};

const ModeToggle = ({
  mode,
  onChange,
}: {
  mode: AddMode;
  onChange: (mode: AddMode) => void;
}) => (
  <fieldset className="border-border inline-flex rounded-lg border p-0.5">
    <legend className="sr-only">What to add</legend>
    {(
      [
        ["player", "One player"],
        ["pair", "A pair"],
      ] as const
    ).map(([value, label]) => (
      <button
        aria-pressed={mode === value}
        className={cn(
          "rounded-md px-3 py-1 text-sm font-semibold",
          mode === value
            ? "bg-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground"
        )}
        key={value}
        onClick={() => onChange(value)}
        type="button"
      >
        {label}
      </button>
    ))}
  </fieldset>
);

export const AddPlayerForm = ({
  allowPairs,
  allowSubs,
  divisions,
  leagueId,
  onDone,
}: {
  allowPairs: boolean;
  allowSubs: boolean;
  divisions: LeagueDivision[];
  leagueId: string;
  onDone?: () => void;
}) => {
  const [mode, setMode] = useState<AddMode>("player");
  const [form, setForm] = useState<AddForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const add = useAddRosterMember(leagueId);
  const set = (patch: Partial<AddForm>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setFormError(null);
  };

  const submit = () => {
    const body = buildAddRosterBody(mode, form);
    if (typeof body === "string") {
      setFormError(body);
      return;
    }
    add.mutate(body, {
      onError: (error) => setFormError(leagueOpsErrorMessage(error)),
      onSuccess: () => {
        toast.success(mode === "pair" ? "Pair added" : "Player added");
        setForm(EMPTY_FORM);
        onDone?.();
      },
    });
  };

  return (
    <form
      className="border-border space-y-4 rounded-lg border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {allowPairs ? <ModeToggle mode={mode} onChange={setMode} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <WizardField
          hint="Their RallyCasts username, with or without @."
          htmlFor="add-username"
          label={mode === "pair" ? "Player 1 username" : "Username"}
        >
          <Input
            autoComplete="off"
            id="add-username"
            onChange={(event) => set({ username: event.target.value })}
            placeholder="@username"
            value={form.username}
          />
        </WizardField>
        {mode === "pair" ? (
          <WizardField htmlFor="add-partner" label="Player 2 username">
            <Input
              autoComplete="off"
              id="add-partner"
              onChange={(event) => set({ partner: event.target.value })}
              placeholder="@partner"
              value={form.partner}
            />
          </WizardField>
        ) : null}
        <WizardField
          hint="Optional, 0 to 8."
          htmlFor="add-rating"
          label="Rating"
        >
          <Input
            id="add-rating"
            inputMode="decimal"
            onChange={(event) => set({ rating: event.target.value })}
            placeholder="3.5"
            value={form.rating}
          />
        </WizardField>
        {divisions.length > 0 ? (
          <WizardField htmlFor="add-division" label="Division">
            <select
              className={selectClassName}
              id="add-division"
              onChange={(event) => set({ divisionId: event.target.value })}
              value={form.divisionId}
            >
              <option value="">No division</option>
              {divisions.map((division) => (
                <option key={division.id} value={division.id}>
                  {division.name}
                </option>
              ))}
            </select>
          </WizardField>
        ) : null}
        {mode === "player" && allowSubs ? (
          <WizardField htmlFor="add-squad" label="Plays as">
            <select
              className={selectClassName}
              id="add-squad"
              onChange={(event) =>
                set({ squadLine: event.target.value as AddForm["squadLine"] })
              }
              value={form.squadLine}
            >
              <option value="STARTER">Regular player</option>
              <option value="SUB">Sub (fills in when someone is out)</option>
            </select>
          </WizardField>
        ) : null}
      </div>
      {formError ? (
        <p className="text-destructive text-sm" role="alert">
          {formError}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {onDone ? (
          <Button onClick={onDone} type="button" variant="ghost">
            Cancel
          </Button>
        ) : null}
        <Button disabled={add.isPending} type="submit">
          {mode === "pair" ? "Add pair" : "Add player"}
        </Button>
      </div>
    </form>
  );
};
