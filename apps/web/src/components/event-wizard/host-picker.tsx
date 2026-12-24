import { Link } from "@tanstack/react-router";
import { Building2, Check, ShieldCheck } from "lucide-react";

import type { HostableMembership } from "@/lib/event-wizard";
import { hostableMemberships, payoutStatusLabel } from "@/lib/event-wizard";

/** Host value for official RallyCasts events (platform admins only). */
export const OFFICIAL_HOST = "rallycasts-official";

interface HostPickerProps {
  isPlatformAdmin: boolean;
  loading: boolean;
  memberships: HostableMembership[];
  onChange: (value: string) => void;
  value: string;
}

const roleLabel = (role: string) => (role === "owner" ? "Owner" : "Admin");

/**
 * "Hosted by" club cards. Every event belongs to an organization, so there is
 * no personal option; users without a club they can host for see a gate.
 */
export const HostPicker = ({
  isPlatformAdmin,
  loading,
  memberships,
  onChange,
  value,
}: HostPickerProps) => {
  if (loading) {
    return (
      <div className="border-border bg-muted/10 text-muted-foreground h-[72px] animate-pulse rounded-lg border" />
    );
  }

  const hostable = hostableMemberships(memberships);
  if (hostable.length === 0 && !isPlatformAdmin) {
    return (
      <div
        className="border-primary/40 bg-primary/10 grid gap-3 rounded-lg border p-4"
        role="alert"
      >
        <div className="flex items-start gap-3">
          <Building2 className="text-primary mt-0.5 size-5 shrink-0" />
          <div>
            <p className="text-sm font-semibold">
              You need an organization to host events
            </p>
            <p className="text-muted-foreground mt-1 text-sm">
              Events on RallyCasts are hosted by a club. Create your
              organization (or ask a club owner to make you an admin), then come
              back to publish.
            </p>
          </div>
        </div>
        <Link
          className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex h-10 w-fit items-center rounded-lg px-4 text-sm font-semibold"
          to="/u/organizer/organizations"
        >
          Create an organization
        </Link>
      </div>
    );
  }

  return (
    <fieldset
      aria-label="Hosted by"
      className="grid min-w-0 gap-2 sm:grid-cols-2"
    >
      {hostable.map(({ organization, role }) => {
        const active = value === organization.id;
        const payout = payoutStatusLabel(organization.stripeOnboardingStatus);
        const place = [organization.city, organization.state]
          .filter(Boolean)
          .join(", ");
        return (
          <HostCard
            active={active}
            detail={`${roleLabel(role)}${place ? ` · ${place}` : ""}`}
            key={organization.id}
            name={organization.name}
            onSelect={() => onChange(organization.id)}
            status={payout.label}
            statusReady={payout.ready}
          />
        );
      })}
      {isPlatformAdmin ? (
        <HostCard
          active={value === OFFICIAL_HOST}
          detail="Platform admin · official event"
          icon="official"
          name="RallyCasts (official)"
          onSelect={() => onChange(OFFICIAL_HOST)}
        />
      ) : null}
    </fieldset>
  );
};

const HostCard = ({
  active,
  detail,
  icon = "club",
  name,
  onSelect,
  status,
  statusReady = false,
}: {
  active: boolean;
  detail: string;
  icon?: "club" | "official";
  name: string;
  onSelect: () => void;
  status?: string;
  statusReady?: boolean;
}) => {
  const Icon = icon === "official" ? ShieldCheck : Building2;
  return (
    <button
      aria-pressed={active}
      className={`flex min-h-[72px] cursor-pointer items-start gap-3 rounded-lg border p-3 text-left transition-colors active:scale-[0.99] ${
        active
          ? "border-primary bg-primary/10"
          : "border-border bg-muted/10 hover:border-primary/40"
      }`}
      onClick={onSelect}
      type="button"
    >
      <span
        className={`flex size-9 shrink-0 items-center justify-center rounded-lg border ${
          active
            ? "border-primary bg-primary text-primary-foreground"
            : "border-border text-muted-foreground"
        }`}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{name}</span>
        <span className="text-muted-foreground block truncate text-xs">
          {detail}
        </span>
        {status ? (
          <span
            className={`mt-1 block text-[11px] ${statusReady ? "text-primary" : "text-muted-foreground"}`}
          >
            {status}
          </span>
        ) : null}
      </span>
      {active ? <Check className="text-primary size-4 shrink-0" /> : null}
    </button>
  );
};
