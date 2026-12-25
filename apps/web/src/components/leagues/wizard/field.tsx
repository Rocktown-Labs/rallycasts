import { Label } from "@rallycaststv/ui/components/label";
import type { ReactNode } from "react";

export const WizardField = ({
  children,
  error,
  hint,
  htmlFor,
  label,
}: {
  children: ReactNode;
  error?: string;
  hint?: string;
  htmlFor: string;
  label: string;
}) => (
  <div className="space-y-1.5">
    <Label htmlFor={htmlFor}>{label}</Label>
    {children}
    {error ? (
      <p className="text-destructive text-xs" role="alert">
        {error}
      </p>
    ) : null}
    {hint && !error ? (
      <p className="text-muted-foreground text-xs">{hint}</p>
    ) : null}
  </div>
);

export const WizardSection = ({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) => (
  <section className="border-border bg-card space-y-4 rounded-lg border p-5">
    <h3 className="text-sm font-bold">{title}</h3>
    {children}
  </section>
);

export const selectClassName =
  "border-input bg-background h-9 w-full rounded-lg border px-3 text-sm";
