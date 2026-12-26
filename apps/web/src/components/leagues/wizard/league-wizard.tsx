import { Button } from "@rallycaststv/ui/components/button";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Building2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { useCreateLeague } from "@/lib/hooks/use-leagues";
import { useMyOrganizations } from "@/lib/hooks/use-organizations";
import type { LeaguePresetCopy } from "@/lib/league-labels";

import type { ManagedClub } from "./step-club-format";
import { StepClubFormat } from "./step-club-format";
import { StepOperations } from "./step-operations";
import { StepPlayCapacity } from "./step-play-capacity";
import type { LeagueWizardState, WizardPatch } from "./wizard-state";
import {
  applyPreset,
  buildCreatePayload,
  initialWizardState,
  operationsErrors,
  stepTwoErrors,
} from "./wizard-state";
import { WizardSummary } from "./wizard-summary";

type WizardStep = 1 | 2 | 3;

const STEP_TITLES: Record<WizardStep, string> = {
  1: "Club & format",
  2: "Where, when & size",
  3: "Visibility & courts",
};

const stepTone = (item: WizardStep, step: WizardStep) => {
  if (item === step) {
    return "border-primary bg-primary text-primary-foreground";
  }
  return item < step
    ? "border-primary text-primary"
    : "border-border text-muted-foreground";
};

const StepIndicator = ({ step }: { step: WizardStep }) => (
  <ol aria-label="Progress" className="flex flex-wrap gap-2 text-xs">
    {([1, 2, 3] as const).map((item) => (
      <li
        aria-current={item === step ? "step" : undefined}
        className={`rounded-md border px-2.5 py-1 font-semibold ${stepTone(item, step)}`}
        key={item}
      >
        {item}. {STEP_TITLES[item]}
      </li>
    ))}
  </ol>
);

export const NoClubGate = () => (
  <div className="border-border bg-card mx-auto max-w-lg space-y-3 rounded-lg border p-8 text-center">
    <Building2 aria-hidden className="text-muted-foreground mx-auto size-10" />
    <h1 className="text-xl font-bold">Leagues are hosted by a club</h1>
    <p className="text-muted-foreground text-sm">
      Create a club (or ask a club owner to make you an admin) and you can host
      leagues and ladders from it.
    </p>
    <Link
      className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-9 items-center rounded-lg px-4 text-sm font-semibold"
      to="/u/organizer/organizations"
    >
      Set up a club
    </Link>
  </div>
);

const LeagueWizardForm = ({
  clubs,
  initialOrgId,
}: {
  clubs: ManagedClub[];
  initialOrgId: string;
}) => {
  const navigate = useNavigate();
  const createLeague = useCreateLeague();
  const [step, setStep] = useState<WizardStep>(1);
  const [state, setState] = useState<LeagueWizardState>(() =>
    initialWizardState(initialOrgId)
  );
  const [showErrors, setShowErrors] = useState(false);
  const errors = useMemo(() => stepTwoErrors(state), [state]);
  const hasStepTwoErrors = Object.keys(errors).length > 0;

  const patch = (next: WizardPatch) =>
    setState((current) => ({ ...current, ...next }));

  const pickPreset = (preset: LeaguePresetCopy) => {
    setState((current) => applyPreset(current, preset));
    setStep(2);
  };

  const submit = () => {
    const payload = buildCreatePayload(state);
    if (!payload) {
      if (!state.preset) {
        setStep(1);
      } else if (!state.organizationId) {
        toast.error("Pick the club that hosts this league.");
        setStep(1);
      } else if (hasStepTwoErrors) {
        setShowErrors(true);
        setStep(2);
      } else {
        const [firstOpsError] = Object.values(operationsErrors(state));
        if (firstOpsError) {
          toast.error(firstOpsError);
        }
      }
      // Step 3 fields show their own errors inline.
      return;
    }
    createLeague.mutate(payload, {
      onError: (error) => toast.error(error.message),
      onSuccess: (result) => {
        toast.success("League created");
        navigate({
          params: { id: result.league.id },
          to: "/u/organizer/leagues/$id",
        });
      },
    });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="space-y-3">
        {step === 1 ? (
          <Link
            className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-sm font-medium"
            to="/u/organizer/leagues"
          >
            <ArrowLeft aria-hidden className="size-4" /> All leagues
          </Link>
        ) : (
          <button
            className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-sm font-medium"
            onClick={() => setStep(step === 3 ? 2 : 1)}
            type="button"
          >
            <ArrowLeft aria-hidden className="size-4" />
            {step === 2 ? "Change format" : "Back"}
          </button>
        )}
        <h1 className="text-2xl font-bold">New league or ladder</h1>
        <StepIndicator step={step} />
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {step === 1 ? (
            <StepClubFormat
              clubs={clubs}
              onPickPreset={pickPreset}
              onSelectClub={(organizationId) => patch({ organizationId })}
              organizationId={state.organizationId}
              selectedPreset={state.preset}
            />
          ) : null}
          {step === 2 ? (
            <>
              {state.preset ? (
                <p className="text-muted-foreground text-sm">
                  Format:{" "}
                  <span className="text-foreground font-semibold">
                    {state.preset.name}
                  </span>
                </p>
              ) : null}
              <StepPlayCapacity
                errors={errors}
                onChange={patch}
                showErrors={showErrors}
                state={state}
              />
              <div className="flex justify-end">
                <Button
                  onClick={() => {
                    if (hasStepTwoErrors) {
                      setShowErrors(true);
                      return;
                    }
                    setStep(3);
                  }}
                  type="button"
                >
                  Continue
                </Button>
              </div>
            </>
          ) : null}
          {step === 3 ? (
            <>
              <StepOperations onChange={patch} state={state} />
              <div className="flex justify-end">
                <Button
                  disabled={createLeague.isPending}
                  onClick={submit}
                  type="button"
                >
                  {createLeague.isPending ? "Creating…" : "Create league"}
                </Button>
              </div>
            </>
          ) : null}
        </div>
        <div className="lg:sticky lg:top-(--header-height) lg:self-start">
          <WizardSummary clubs={clubs} state={state} />
        </div>
      </div>
    </div>
  );
};

/**
 * Org-required league wizard (spec 2A-08). Only clubs where the user is
 * owner or admin can host; with none, a gate points to club setup.
 */
export const LeagueWizard = ({
  requestedOrgId,
}: {
  requestedOrgId?: string;
}) => {
  const organizationsQuery = useMyOrganizations();
  const clubs = useMemo<ManagedClub[]>(
    () =>
      (organizationsQuery.data?.organizations ?? [])
        .filter(
          (membership) =>
            membership.role === "owner" || membership.role === "admin"
        )
        .map((membership) => ({
          id: membership.organization.id,
          name: membership.organization.name,
        })),
    [organizationsQuery.data]
  );

  if (organizationsQuery.isPending) {
    return (
      <div
        className="bg-muted mx-auto h-64 max-w-6xl animate-pulse rounded-lg"
        data-testid="wizard-loading"
      />
    );
  }

  if (organizationsQuery.isError) {
    return (
      <div className="border-border bg-card mx-auto max-w-lg rounded-lg border p-8 text-center">
        <h1 className="text-lg font-bold">We couldn&apos;t load your clubs</h1>
        <Button
          className="mt-4"
          onClick={() => organizationsQuery.refetch()}
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
  }

  if (clubs.length === 0) {
    return <NoClubGate />;
  }

  const initialOrgId =
    clubs.find((club) => club.id === requestedOrgId)?.id ?? clubs[0]?.id ?? "";

  return (
    <LeagueWizardForm
      clubs={clubs}
      initialOrgId={initialOrgId}
      key={initialOrgId}
    />
  );
};
