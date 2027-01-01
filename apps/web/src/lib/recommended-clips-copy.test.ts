import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Clip suggestions are "Recommended clips" on web and mobile, never "AI".
const SCREENS = [
  "../components/studio/ai-suggested-clips-card.tsx",
  "../components/casting/order-ticket.tsx",
  "../routes/_auth/u/studio/videos.$id_.clips.tsx",
  "../routes/_auth/u/casts/$id_.clip.tsx",
];

const BANNED = [
  "AI Suggested Clips",
  "Find rallies with AI",
  "AI rallies",
  "Let AI",
  "Suggested rallies",
  "Suggested clips",
];

describe("recommended clips copy", () => {
  it.each(SCREENS)("%s has no AI clip labels", (path) => {
    const source = readFileSync(
      fileURLToPath(new URL(path, import.meta.url)),
      "utf-8"
    );
    for (const phrase of BANNED) {
      expect(source).not.toContain(phrase);
    }
    expect(source).toContain("Recommended clips");
  });
});
