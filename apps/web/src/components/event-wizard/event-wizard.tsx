import { Button } from "@rallycaststv/ui/components/button";
import { Input } from "@rallycaststv/ui/components/input";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  FileText,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { PlaceSearchPicker } from "@/components/places/place-search-picker";
import type { SelectedPlace } from "@/components/places/place-search-picker";
import { apiClient } from "@/lib/api-client";
import { toLocalInputValue } from "@/lib/datetime";
import type {
  HostableMembership,
  StartPresetId,
  WizardBracketType,
  WizardEventType,
  WizardPreset,
  WizardStep,
} from "@/lib/event-wizard";
import {
  bracketTypeLabels,
  DEFAULT_CAPACITY,
  demoSeedPlayerCount,
  eventNamePlaceholder,
  eventTypeLabels,
  feeBreakdown,
  formatCents,
  hostableMemberships,
  normalizeCourtLabels,
  parseCapacity,
  parseEntryFeeCents,
  pickDefaultOrganizationId,
  publishLabel,
  startDatePresets,
  supportsUnlimitedCapacity,
} from "@/lib/event-wizard";
import { useMyOrganizations, useProfile } from "@/lib/hooks";
import { readApiJson } from "@/lib/hooks/api";

import { CapacityPicker } from "./capacity-picker";
import { CourtChips } from "./court-chips";
import { HostPicker, OFFICIAL_HOST } from "./host-picker";
import { WizardPreview } from "./wizard-preview";
import {
  FeeSection,
  PresetPill,
  SectionTitle,
  StartPicker,
  TypeAndFormatStep,
  WizardStepper,
} from "./wizard-sections";

const stepIntro: Record<WizardStep, string> = {
  1: "Pick your format first, name it, and publish in under 30 seconds.",
  2: "Name it, choose the hosting club, and set when and where it happens.",
  3: "Dial in capacity, entry fee, and courts, then publish or save a draft.",
};

const DEFAULT_COURTS = ["Court 1", "Court 2", "Center Court"];

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  month: "short",
  weekday: "short",
});

const formatStart = (startsAt: string) => {
  const date = startsAt ? new Date(startsAt) : null;
  return date && !Number.isNaN(date.getTime())
    ? dateFormatter.format(date)
    : null;
};

const resolveHostName = (
  hostValue: string,
  memberships: HostableMembership[]
) => {
  if (hostValue === OFFICIAL_HOST) {
    return "RallyCasts (official)";
  }
  return (
    memberships.find(({ organization }) => organization.id === hostValue)
      ?.organization.name ?? null
  );
};

interface DetailsInput {
  endsAt: string;
  hasHost: boolean;
  minStartsAt: string | undefined;
  name: string;
  showEndTime: boolean;
  startsAt: string;
}

/** First blocking problem on Step 2, or null. */
const detailsProblem = (input: DetailsInput): string | null => {
  if (!input.name.trim()) {
    return "Give your event a name.";
  }
  if (!input.hasHost) {
    return "Choose the organization hosting this event.";
  }
  if (!input.startsAt || Number.isNaN(new Date(input.startsAt).getTime())) {
    return "Pick when the event starts.";
  }
  if (input.minStartsAt && input.startsAt < input.minStartsAt) {
    return "Pick a start time in the future.";
  }
  if (input.showEndTime && input.endsAt && input.endsAt <= input.startsAt) {
    return "The end time must be after the start.";
  }
  return null;
};

interface LaunchInput {
  capacity: number | null;
  feeMode: "free" | "paid";
  isUnlimited: boolean;
  parsedFeeCents: number | null;
}

/** First blocking problem on Step 3, or null. */
const launchProblem = (input: LaunchInput): string | null => {
  if (!(input.isUnlimited || input.capacity !== null)) {
    return "Enter a player capacity of 2 or more.";
  }
  const feeMissing = input.parsedFeeCents === null || input.parsedFeeCents <= 0;
  if (input.feeMode === "paid" && feeMissing) {
    return "Enter an entry fee, or switch to Free.";
  }
  return null;
};

interface PayloadInput {
  bracketType: WizardBracketType;
  capacity: number | null;
  courtLabels: string[];
  endsAt: string;
  entryFeeCents: number;
  eventType: WizardEventType;
  hostValue: string;
  name: string;
  placeId: string | undefined;
  startsAt: string;
  status: "draft" | "published";
}

/** `POST /api/v1/events` body. Unlimited capacity and official host send undefined. */
const buildEventPayload = (input: PayloadInput) => ({
  bracketType: input.bracketType,
  capacity: input.capacity ?? undefined,
  courtLabels: input.courtLabels,
  endsAt: input.endsAt ? new Date(input.endsAt).toISOString() : undefined,
  entryFeeCents: input.entryFeeCents,
  eventType: input.eventType,
  googlePlaceId: input.placeId,
  name: input.name.trim(),
  organizationId:
    input.hostValue && input.hostValue !== OFFICIAL_HOST
      ? input.hostValue
      : undefined,
  startsAt: new Date(input.startsAt).toISOString(),
  status: input.status,
});

/** Enter advances Steps 1-2, except inside popovers, buttons and links. */
const ignoresEnter = (target: HTMLElement) =>
  Boolean(target.closest("[data-wizard-no-enter]")) ||
  ["A", "BUTTON", "TEXTAREA"].includes(target.tagName) ||
  target.getAttribute("aria-expanded") === "true";

export interface EventWizardProps {
  /** `?orgId` from Org Manage / org pages. */
  requestedOrgId?: string;
}

const useHostDefault = (requestedOrgId: string | undefined) => {
  const { data: myProfile, isPending: profilePending } = useProfile();
  const isPlatformAdmin = Boolean(myProfile?.isPlatformAdmin);
  const { data: orgsData, isPending: orgsPending } = useMyOrganizations();
  const memberships = useMemo(
    () => hostableMemberships(orgsData?.organizations ?? []),
    [orgsData?.organizations]
  );
  const [hostValue, setHostValue] = useState("");
  const [hostInitialized, setHostInitialized] = useState(false);

  // Smart "Hosted by" default: ?orgId when hostable, else the first club.
  useEffect(() => {
    if (hostInitialized || orgsPending || profilePending) {
      return;
    }
    const orgDefault = pickDefaultOrganizationId(memberships, requestedOrgId);
    if (orgDefault) {
      setHostValue(orgDefault);
    } else if (isPlatformAdmin) {
      setHostValue(OFFICIAL_HOST);
    }
    setHostInitialized(true);
  }, [
    hostInitialized,
    isPlatformAdmin,
    memberships,
    orgsPending,
    profilePending,
    requestedOrgId,
  ]);

  return {
    hostValue,
    isPlatformAdmin,
    memberships,
    orgsPending,
    setHostValue,
  };
};

interface WizardActionsProps {
  canSave: boolean;
  layout: "desktop" | "mobile";
  onAdvance: () => void;
  onBack: () => void;
  onSave: (status: "draft" | "published") => void;
  publishText: string;
  step: WizardStep;
}

/** Back / Save as draft / Continue-or-Publish. Mobile shows draft on Step 3 only. */
const WizardActions = ({
  canSave,
  layout,
  onAdvance,
  onBack,
  onSave,
  publishText,
  step,
}: WizardActionsProps) => {
  const showDraft = layout === "desktop" ? step > 1 : step === 3;
  const primary =
    step < 3 ? (
      <Button
        className="h-11 rounded-lg px-5"
        onClick={onAdvance}
        type="button"
      >
        {step === 1 ? "Continue to details" : "Continue to launch"}
        <kbd className="border-primary-foreground/40 hidden rounded border px-1 font-mono text-[10px] md:inline">
          Enter
        </kbd>
        <ArrowRight className="size-4" />
      </Button>
    ) : (
      <Button
        className="h-11 rounded-lg px-5"
        disabled={!canSave}
        onClick={() => onSave("published")}
        type="button"
      >
        <Plus className="size-4" /> {publishText}
      </Button>
    );
  return (
    <>
      {step > 1 ? (
        <Button
          className="h-11 rounded-lg"
          onClick={onBack}
          type="button"
          variant="outline"
        >
          <ArrowLeft className="size-4" /> Back
        </Button>
      ) : null}
      {showDraft ? (
        <Button
          className="h-11 rounded-lg"
          disabled={!canSave}
          onClick={() => onSave("draft")}
          type="button"
          variant="outline"
        >
          <FileText className="size-4" /> Save as draft
        </Button>
      ) : null}
      {layout === "desktop" && step === 1 ? (
        <span className="text-muted-foreground text-xs">
          Save a draft once it has a name (Step 2).
        </span>
      ) : null}
      <span
        className={
          layout === "desktop" ? "ml-auto" : "flex-1 [&>button]:w-full"
        }
      >
        {primary}
      </span>
    </>
  );
};

const MobileSummary = ({
  bracketType,
  capacity,
  entryFeeCents,
  eventType,
  isUnlimited,
}: {
  bracketType: WizardBracketType;
  capacity: number | null;
  entryFeeCents: number;
  eventType: WizardEventType;
  isUnlimited: boolean;
}) => {
  const parts = [eventTypeLabels[eventType]];
  if (eventType === "tournament") {
    parts.push(bracketTypeLabels[bracketType]);
  }
  parts.push(
    isUnlimited ? "No limit" : `${capacity ?? "—"} players`,
    entryFeeCents > 0 ? formatCents(entryFeeCents) : "Free"
  );
  return (
    <p className="text-muted-foreground mb-2 truncate text-xs tabular-nums">
      {parts.join(" · ")}
    </p>
  );
};

export const EventWizard = ({ requestedOrgId }: EventWizardProps) => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { hostValue, isPlatformAdmin, memberships, orgsPending, setHostValue } =
    useHostDefault(requestedOrgId);

  const [step, setStep] = useState<WizardStep>(1);
  const [furthestStep, setFurthestStep] = useState<WizardStep>(1);
  const [appliedPreset, setAppliedPreset] = useState<WizardPreset | null>(null);
  const [eventType, setEventType] = useState<WizardEventType>("tournament");
  const [bracketType, setBracketType] =
    useState<WizardBracketType>("single_elimination");
  const [name, setName] = useState("");
  const [now, setNow] = useState<Date | null>(null);
  const [startsAt, setStartsAt] = useState("");
  const [startPreset, setStartPreset] = useState<StartPresetId>("this-sat");
  const [showEndTime, setShowEndTime] = useState(false);
  const [endsAt, setEndsAt] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  const [selectedPlace, setSelectedPlace] = useState<SelectedPlace | null>(
    null
  );
  const [capacityInput, setCapacityInput] = useState(String(DEFAULT_CAPACITY));
  const [unlimited, setUnlimited] = useState(false);
  const [feeMode, setFeeMode] = useState<"free" | "paid">("free");
  const [entryFee, setEntryFee] = useState("25.00");
  const [courtLabels, setCourtLabels] = useState<string[]>(DEFAULT_COURTS);
  const [seedWithDemo, setSeedWithDemo] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  // Clock reads stay out of render (react purity lint).
  useEffect(() => {
    const current = new Date();
    setNow(current);
    setStartsAt(
      (value) =>
        value ||
        toLocalInputValue(startDatePresets(current)[0]?.date.toISOString())
    );
  }, []);

  useEffect(() => {
    if (step === 2) {
      nameRef.current?.focus();
    }
  }, [step]);

  const startPresets = useMemo(() => (now ? startDatePresets(now) : []), [now]);
  const minStartsAt = now ? toLocalInputValue(now.toISOString()) : undefined;
  const allowUnlimited = supportsUnlimitedCapacity(eventType);
  const isUnlimited = allowUnlimited && unlimited;
  const capacity = isUnlimited ? null : parseCapacity(capacityInput);
  const parsedFeeCents = parseEntryFeeCents(entryFee);
  const entryFeeCents = feeMode === "paid" ? (parsedFeeCents ?? 0) : 0;
  const fees = feeBreakdown(entryFeeCents, capacity);
  const normalizedCourts = normalizeCourtLabels(courtLabels);
  const hostName = resolveHostName(hostValue, memberships);
  const hasHost = Boolean(hostName);
  const startsLabel = formatStart(startsAt);

  const createEvent = useMutation({
    mutationFn: (status: "draft" | "published") =>
      readApiJson(
        apiClient.api.v1.events.$post({
          json: buildEventPayload({
            bracketType,
            capacity,
            courtLabels: normalizedCourts,
            endsAt: showEndTime ? endsAt : "",
            entryFeeCents,
            eventType,
            hostValue,
            name,
            placeId: selectedPlace?.placeId,
            startsAt,
            status,
          }),
        })
      ),
    onError: (error) => {
      toast.error(
        error instanceof Error ? error.message : "Could not save the event."
      );
    },
    onSuccess: async (result, status) => {
      await queryClient.invalidateQueries({ queryKey: ["events", "mine"] });
      await queryClient.invalidateQueries({
        queryKey: ["organizer-analytics"],
      });

      if (status === "draft") {
        toast.success("Draft saved. Publish it from the manage console.");
        await navigate({
          params: { id: result.event.id },
          to: "/events/$id/manage",
        });
        return;
      }

      if (seedWithDemo && isPlatformAdmin && eventType === "tournament") {
        const playerCount = demoSeedPlayerCount(capacity);
        try {
          await readApiJson(
            apiClient.api.v1.events[":id"]["seed-demo"].$post({
              json: { playerCount },
              param: { id: result.event.id },
            })
          );
          toast.success(
            `Event published and seeded with ${playerCount} demo competitors!`
          );
          await navigate({
            params: { id: result.event.id },
            to: "/events/$id/bracket",
          });
          return;
        } catch {
          toast.error("Published, but the demo bracket could not be seeded.");
          await navigate({
            params: { id: result.event.id },
            to: "/events/$id",
          });
          return;
        }
      }

      toast.success("Event published");
      await navigate({ params: { id: result.event.id }, to: "/events/$id" });
    },
  });

  const problemOnDetails = detailsProblem({
    endsAt,
    hasHost,
    minStartsAt,
    name,
    showEndTime,
    startsAt,
  });
  const problemOnLaunch = launchProblem({
    capacity,
    feeMode,
    isUnlimited,
    parsedFeeCents,
  });
  /** Problem blocking leaving `current` (Step 1 has no required fields). */
  const stepProblem = (current: WizardStep) =>
    current === 2 ? problemOnDetails : null;

  const goToStep = (target: WizardStep) => {
    for (let check = step; check < target; check += 1) {
      const problem = stepProblem(check as WizardStep);
      if (problem) {
        toast.error(problem);
        return;
      }
    }
    setStep(target);
    setFurthestStep((current) => Math.max(current, target) as WizardStep);
  };

  const save = (status: "draft" | "published") => {
    const problem = problemOnDetails ?? (step === 3 ? problemOnLaunch : null);
    if (problem) {
      toast.error(problem);
      return;
    }
    if (status === "published" && !selectedPlace) {
      toast.error("Add a venue on Step 2 to publish.");
      return;
    }
    createEvent.mutate(status);
  };

  const applyPreset = (preset: WizardPreset) => {
    setEventType(preset.eventType);
    setBracketType(preset.bracketType);
    setCapacityInput(String(preset.capacity ?? DEFAULT_CAPACITY));
    setUnlimited(false);
    setCourtLabels(preset.courtLabels);
    if (preset.entryFee === "free") {
      setFeeMode("free");
    }
    const [presetStart] = startPresets;
    if (presetStart) {
      setStartsAt(toLocalInputValue(presetStart.date.toISOString()));
      setStartPreset(presetStart.id);
    }
    setAppliedPreset(preset);
    setStep(2);
    setFurthestStep((current) => Math.max(current, 2) as WizardStep);
  };

  const chooseEventType = (value: WizardEventType) => {
    setEventType(value);
    setAppliedPreset(null);
    if (!supportsUnlimitedCapacity(value)) {
      setUnlimited(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || step === 3 || event.nativeEvent.isComposing) {
      return;
    }
    if (ignoresEnter(event.target as HTMLElement)) {
      return;
    }
    event.preventDefault();
    goToStep((step + 1) as WizardStep);
  };

  const canSave = hasHost && !createEvent.isPending;
  const ready =
    step === 3 &&
    !problemOnDetails &&
    !problemOnLaunch &&
    Boolean(selectedPlace);

  const presetPill =
    appliedPreset && step > 1 ? (
      <PresetPill onChange={() => setStep(1)} preset={appliedPreset} />
    ) : null;

  const stepTwo = (
    <div className="grid gap-6">
      {presetPill}
      <section className="grid gap-2">
        <label className="text-base font-semibold" htmlFor="wizard-name">
          Event name
        </label>
        <Input
          className="h-11 rounded-lg text-base md:text-base"
          id="wizard-name"
          maxLength={120}
          onChange={(event) => setName(event.target.value)}
          placeholder={eventNamePlaceholder(eventType, bracketType)}
          ref={nameRef}
          value={name}
        />
        <span className="text-muted-foreground text-right text-[11px] tabular-nums">
          {name.length}/120
        </span>
      </section>

      <section className="grid gap-3">
        <SectionTitle aside="Payouts go to the hosting club">
          Hosted by
        </SectionTitle>
        <HostPicker
          isPlatformAdmin={isPlatformAdmin}
          loading={orgsPending}
          memberships={memberships}
          onChange={setHostValue}
          value={hostValue}
        />
      </section>

      <StartPicker
        endsAt={endsAt}
        minStartsAt={minStartsAt}
        onEndsAtChange={setEndsAt}
        onShowEndTimeChange={setShowEndTime}
        onStartChange={(value, preset) => {
          setStartsAt(value);
          setStartPreset(preset);
        }}
        presets={startPresets}
        showEndTime={showEndTime}
        startPreset={startPreset}
        startsAt={startsAt}
      />

      <section className="grid gap-2" data-wizard-no-enter="">
        <SectionTitle aside="Optional for drafts · Required to publish">
          Where
        </SectionTitle>
        <PlaceSearchPicker
          id="wizard-location"
          label="Event location"
          onPlaceChange={setSelectedPlace}
          onQueryChange={setLocationQuery}
          query={locationQuery}
          selectedPlace={selectedPlace}
        />
      </section>
    </div>
  );

  const stepThree = (
    <div className="grid gap-6">
      {presetPill}
      <section className="grid gap-3">
        <SectionTitle aside="Any size: 4, 12, 24, 96, 256 and up">
          Player capacity
        </SectionTitle>
        <CapacityPicker
          allowUnlimited={allowUnlimited}
          bracketType={eventType === "tournament" ? bracketType : null}
          onChange={setCapacityInput}
          onUnlimitedChange={setUnlimited}
          unlimited={unlimited}
          value={capacityInput}
        />
      </section>

      <FeeSection
        entryFee={entryFee}
        feeMode={feeMode}
        fees={fees}
        onEntryFeeChange={setEntryFee}
        onFeeModeChange={setFeeMode}
        parsedFeeCents={parsedFeeCents}
      />

      <section className="grid gap-3">
        <SectionTitle>Courts</SectionTitle>
        <CourtChips labels={courtLabels} onChange={setCourtLabels} />
      </section>

      {isPlatformAdmin && eventType === "tournament" ? (
        <section className="border-border flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-3">
          <label
            className="flex cursor-pointer items-center gap-2 text-sm font-semibold"
            htmlFor="wizard-seed"
          >
            <input
              checked={seedWithDemo}
              className="accent-primary size-4 cursor-pointer"
              id="wizard-seed"
              onChange={(event) => setSeedWithDemo(event.target.checked)}
              type="checkbox"
            />
            <Sparkles className="text-primary size-4" />
            Seed demo bracket
          </label>
          <span className="text-muted-foreground text-xs tabular-nums">
            Platform admin only · {demoSeedPlayerCount(capacity)} demo players
            on publish
          </span>
        </section>
      ) : null}
    </div>
  );

  const stepContent: Record<WizardStep, ReactNode> = {
    1: (
      <TypeAndFormatStep
        bracketType={bracketType}
        capacity={capacity}
        eventType={eventType}
        onBracketType={(value) => {
          setBracketType(value);
          setAppliedPreset(null);
        }}
        onEventType={chooseEventType}
        onPreset={applyPreset}
      />
    ),
    2: stepTwo,
    3: stepThree,
  };

  const actionProps = {
    canSave,
    onAdvance: () => goToStep((step + 1) as WizardStep),
    onBack: () => setStep((step - 1) as WizardStep),
    onSave: save,
    publishText: publishLabel(eventType),
    step,
  };

  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- keyboard shortcut scope for the wizard
    <div className="mx-auto max-w-6xl pb-28 md:pb-0" onKeyDown={onKeyDown}>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-primary text-xs font-semibold tracking-[0.22em] uppercase">
            Organizer Tools
          </p>
          <h1 className="mt-1 text-3xl font-bold">Host an event</h1>
          <p className="text-muted-foreground mt-2 text-sm">
            {stepIntro[step]}
          </p>
        </div>
        <Link
          className="border-border text-muted-foreground hover:text-foreground inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm"
          to="/u/organizer/tournaments"
        >
          <X className="size-4" /> Cancel
        </Link>
      </header>

      <div className="mt-6">
        <WizardStepper
          bracketType={bracketType}
          eventType={eventType}
          furthestStep={furthestStep}
          name={name}
          onGoTo={goToStep}
          startsLabel={startsLabel}
          step={step}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="border-border bg-card rounded-xl border p-4 sm:p-6">
          <div
            className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 duration-200"
            key={step}
          >
            {stepContent[step]}
          </div>

          <div className="border-border mt-6 hidden items-center gap-2 border-t pt-6 md:flex">
            <WizardActions {...actionProps} layout="desktop" />
          </div>
        </div>

        <div className="hidden lg:block">
          <WizardPreview
            bracketType={bracketType}
            capacity={capacity}
            courtLabels={normalizedCourts}
            entryFeeCents={entryFeeCents}
            eventType={eventType}
            fees={fees}
            hostName={hostName}
            name={name}
            placeName={selectedPlace?.name ?? null}
            ready={ready}
            startsLabel={startsLabel}
            step={step}
            unlimited={isUnlimited}
          />
        </div>
      </div>

      {/* Mobile thumb-zone action bar, stacked above the 4rem MobileBottomNav */}
      <div className="border-border bg-background/95 fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 border-t px-4 pt-3 pb-3 backdrop-blur md:hidden">
        <MobileSummary
          bracketType={bracketType}
          capacity={capacity}
          entryFeeCents={entryFeeCents}
          eventType={eventType}
          isUnlimited={isUnlimited}
        />
        <div className="flex gap-2">
          <WizardActions {...actionProps} layout="mobile" />
        </div>
      </div>
    </div>
  );
};
