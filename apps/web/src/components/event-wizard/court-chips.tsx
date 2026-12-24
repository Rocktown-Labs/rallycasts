import { Minus, Plus, X } from "lucide-react";
import { useState } from "react";

import {
  MAX_COURT_LABEL_LENGTH,
  MAX_COURTS,
  nextCourtLabel,
  resizeCourtLabels,
} from "@/lib/event-wizard";

interface CourtChipsProps {
  labels: string[];
  onChange: (labels: string[]) => void;
}

/**
 * Court stepper plus inline-editable chips. Click a chip to rename it,
 * Enter saves, Escape cancels, `x` removes. Serializes to `courtLabels`.
 */
export const CourtChips = ({ labels, onChange }: CourtChipsProps) => {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState("");

  const startEdit = (index: number) => {
    setEditingIndex(index);
    setDraft(labels[index] ?? "");
  };
  const trimmedDraft = draft.trim();
  const duplicate =
    editingIndex !== null &&
    labels.some(
      (label, index) =>
        index !== editingIndex &&
        label.trim().toLowerCase() === trimmedDraft.toLowerCase()
    );
  const atMax = labels.length >= MAX_COURTS;
  /** Saves a non-blank, unique name; blank or duplicate names revert. */
  const commitEdit = () => {
    if (editingIndex === null) {
      return;
    }
    const trimmed = trimmedDraft;
    if (trimmed && !duplicate) {
      onChange(
        labels.map((label, index) => (index === editingIndex ? trimmed : label))
      );
    }
    setEditingIndex(null);
  };
  const remove = (index: number) => {
    onChange(labels.filter((_, labelIndex) => labelIndex !== index));
    setEditingIndex(null);
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          aria-live="polite"
          className={`text-xs ${duplicate ? "text-destructive" : "text-muted-foreground"}`}
        >
          {duplicate
            ? "That court name is already used."
            : `Click a court to rename it. Up to ${MAX_COURTS} courts.`}
        </p>
        <div className="border-border bg-card flex items-center rounded-lg border">
          <button
            aria-label="Remove a court"
            className="hover:bg-muted/30 flex size-10 cursor-pointer items-center justify-center rounded-l-lg disabled:cursor-not-allowed disabled:opacity-40"
            disabled={labels.length === 0}
            onClick={() =>
              onChange(resizeCourtLabels(labels, labels.length - 1))
            }
            type="button"
          >
            <Minus className="size-4" />
          </button>
          <span
            aria-live="polite"
            className="border-border text-primary min-w-24 border-x px-3 text-center text-sm font-semibold tabular-nums"
          >
            {labels.length} {labels.length === 1 ? "court" : "courts"}
          </span>
          <button
            aria-label="Add a court"
            className="hover:bg-muted/30 flex size-10 cursor-pointer items-center justify-center rounded-r-lg disabled:cursor-not-allowed disabled:opacity-40"
            disabled={atMax}
            onClick={() =>
              onChange(resizeCourtLabels(labels, labels.length + 1))
            }
            type="button"
          >
            <Plus className="size-4" />
          </button>
        </div>
      </div>

      <ul aria-label="Courts" className="flex flex-wrap gap-2">
        {labels.map((label, index) => (
          <li
            className="border-border bg-muted/10 flex h-10 items-center gap-1 rounded-lg border pr-1 pl-3"
            key={`${index}-${label}`}
          >
            <span
              aria-hidden="true"
              className="bg-primary size-1.5 rounded-full"
            />
            {editingIndex === index ? (
              <input
                aria-invalid={duplicate}
                aria-label={`Rename ${label}`}
                autoFocus
                className="w-32 bg-transparent px-1 text-base outline-none md:text-sm"
                maxLength={MAX_COURT_LABEL_LENGTH}
                onBlur={commitEdit}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.stopPropagation();
                    if (!duplicate) {
                      commitEdit();
                    }
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setEditingIndex(null);
                  }
                }}
                value={draft}
              />
            ) : (
              <button
                className="cursor-text px-1 text-sm font-medium"
                onClick={() => startEdit(index)}
                type="button"
              >
                {label}
              </button>
            )}
            <button
              aria-label={`Remove ${label}`}
              className="text-muted-foreground hover:text-foreground flex size-7 cursor-pointer items-center justify-center rounded-md"
              onClick={() => remove(index)}
              onMouseDown={(event) => event.preventDefault()}
              type="button"
            >
              <X className="size-3.5" />
            </button>
          </li>
        ))}
        <li>
          <button
            className="border-border text-muted-foreground hover:border-primary/50 hover:text-foreground flex h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-dashed px-3 text-sm disabled:cursor-not-allowed disabled:opacity-40"
            disabled={atMax}
            onClick={() => onChange([...labels, nextCourtLabel(labels)])}
            type="button"
          >
            <Plus className="size-4" /> Add court
          </button>
        </li>
      </ul>
    </div>
  );
};
