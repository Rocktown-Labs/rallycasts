import { cn } from "@rallycaststv/ui/lib/utils";

import type {
  QualifierMode,
  QualifiersPreview,
} from "@/lib/hooks/use-game-day";
import { PER_POOL_OPTIONS } from "@/lib/league-wave5";

import { LeaguePill } from "../league-badges";
import { OpsEmpty, OpsError, OpsLoading } from "../ops-ui";

/**
 * Pool play playoffs (spec Appendix A.5): seed the top N from each pool of
 * the latest completed pool night instead of the overall standings.
 */

const toggleClass =
  "rounded-md border px-3 py-1.5 text-sm font-semibold tabular-nums";

const pressedClass = (pressed: boolean) =>
  pressed
    ? "border-primary bg-primary text-primary-foreground"
    : "border-border";

/** Only pool play leagues seed per pool; ladders and other formats can't. */
export const supportsPoolQualifiers = (league: {
  containerType: string;
  sessionFormat: string | null;
}) => league.containerType === "league" && league.sessionFormat === "pool_play";

const MODE_OPTIONS: { label: string; value: QualifierMode }[] = [
  { label: "Overall top N", value: "overall" },
  { label: "Top N per pool", value: "pool_top_n" },
];

export const QualifierModeToggle = ({
  onChange,
  value,
}: {
  onChange: (mode: QualifierMode) => void;
  value: QualifierMode;
}) => (
  <fieldset className="space-y-2">
    <legend className="text-sm font-medium">Who qualifies</legend>
    <div className="flex flex-wrap gap-2">
      {MODE_OPTIONS.map((option) => (
        <button
          aria-pressed={value === option.value}
          className={cn(toggleClass, pressedClass(value === option.value))}
          key={option.value}
          onClick={() => onChange(option.value)}
          type="button"
        >
          {option.label}
        </button>
      ))}
    </div>
  </fieldset>
);

export const PerPoolPicker = ({
  onChange,
  value,
}: {
  onChange: (perPool: number) => void;
  value: number;
}) => (
  <fieldset className="space-y-2">
    <legend className="text-sm font-medium">Qualifiers per pool</legend>
    <div className="flex flex-wrap gap-2">
      {PER_POOL_OPTIONS.map((option) => (
        <button
          aria-pressed={value === option}
          className={cn(toggleClass, pressedClass(value === option))}
          key={option}
          onClick={() => onChange(option)}
          type="button"
        >
          Top {option}
        </button>
      ))}
    </div>
  </fieldset>
);

const formatPct = (winPct: number) => `${Math.round(winPct * 100)}%`;

const PoolTable = ({ pool }: { pool: QualifiersPreview["pools"][number] }) => (
  <div className="space-y-1">
    <h3 className="text-sm font-bold">Pool {pool.poolLabel}</h3>
    <ol className="divide-border divide-y text-sm">
      {pool.rows.map((row) => (
        <li
          className={cn(
            "flex items-center gap-2 py-1.5",
            row.qualifying ? "font-semibold" : "text-muted-foreground"
          )}
          key={row.subjectId}
        >
          <span className="w-6 tabular-nums">{row.rankInPool}</span>
          <span className="flex-1 truncate">{row.displayName}</span>
          <span className="text-xs tabular-nums">
            {row.wins}-{row.losses} · {formatPct(row.winPct)}
          </span>
          {row.qualifying ? <LeaguePill tone="primary">In</LeaguePill> : null}
          {row.eligible ? null : <LeaguePill>Not eligible</LeaguePill>}
        </li>
      ))}
    </ol>
  </div>
);

export const poolPreviewSummary = (preview: QualifiersPreview | undefined) => {
  if (!preview?.session) {
    return "Waiting for a completed pool night";
  }
  const pools = preview.pools.length;
  return `${preview.totalQualifiers} qualify from ${pools} ${
    pools === 1 ? "pool" : "pools"
  } · Week ${preview.session.weekNumber}`;
};

export const PoolQualifierPreview = ({
  error,
  isPending,
  onRetry,
  preview,
}: {
  error: unknown;
  isPending: boolean;
  onRetry: () => void;
  preview: QualifiersPreview | undefined;
}) => {
  if (isPending) {
    return <OpsLoading rows={3} />;
  }
  if (error) {
    return <OpsError error={error} onRetry={onRetry} />;
  }
  if (!preview?.session || preview.pools.length === 0) {
    return (
      <OpsEmpty>
        Finish a pool play night first. Playoffs seed from the latest completed
        pools.
      </OpsEmpty>
    );
  }
  return (
    <div className="space-y-4" aria-label="Pool qualifiers">
      {preview.pools.map((pool) => (
        <PoolTable key={pool.poolLabel} pool={pool} />
      ))}
    </div>
  );
};
