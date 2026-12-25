import { Building2, Check } from "lucide-react";

import type { LeaguePresetCopy } from "@/lib/league-labels";
import { LEAGUE_PRESETS } from "@/lib/league-labels";

export interface ManagedClub {
  id: string;
  name: string;
}

export const StepClubFormat = ({
  clubs,
  onPickPreset,
  onSelectClub,
  organizationId,
  selectedPreset,
}: {
  clubs: ManagedClub[];
  onPickPreset: (preset: LeaguePresetCopy) => void;
  onSelectClub: (id: string) => void;
  organizationId: string;
  selectedPreset: LeaguePresetCopy | null;
}) => (
  <div className="space-y-6">
    <section className="space-y-3">
      <h2 className="text-lg font-bold">Which club is hosting?</h2>
      <div className="flex flex-wrap gap-2">
        {clubs.map((club) => {
          const active = club.id === organizationId;
          return (
            <button
              aria-pressed={active}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${
                active
                  ? "border-primary text-primary"
                  : "border-border hover:border-primary"
              }`}
              key={club.id}
              onClick={() => onSelectClub(club.id)}
              type="button"
            >
              <Building2 aria-hidden className="size-4" />
              {club.name}
            </button>
          );
        })}
      </div>
    </section>

    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold">Pick a format</h2>
        <p className="text-muted-foreground text-sm">
          You can fine-tune everything on the next steps.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {LEAGUE_PRESETS.map((preset) => {
          const active = selectedPreset?.sessionFormat === preset.sessionFormat;
          return (
            <button
              aria-pressed={active}
              className={`border-border bg-card hover:border-primary flex flex-col gap-2 rounded-lg border p-4 text-left transition-colors ${
                active ? "border-primary" : ""
              }`}
              key={preset.sessionFormat}
              onClick={() => onPickPreset(preset)}
              type="button"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-base font-bold">{preset.name}</span>
                <span className="border-border bg-muted text-foreground rounded-md border px-2 py-0.5 text-[11px] font-semibold">
                  {preset.tag}
                </span>
              </span>
              <span className="text-sm">{preset.summary}</span>
              <ul className="text-muted-foreground space-y-1 text-xs">
                {preset.howItWorks.map((line) => (
                  <li className="flex gap-1.5" key={line}>
                    <Check
                      aria-hidden
                      className="text-primary mt-0.5 size-3.5 shrink-0"
                    />
                    {line}
                  </li>
                ))}
              </ul>
            </button>
          );
        })}
      </div>
    </section>
  </div>
);
