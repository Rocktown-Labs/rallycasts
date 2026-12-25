// @ts-expect-error -- bun:test types are provided at runtime by Bun
import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { isNativeNotificationHref } from "../lib/notification-routes";

const NATIVE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (/\.(?:ts|tsx|css)$/u.test(entry)) {
      results.push(fullPath);
    }
  }
  return results;
}

const ALL_NATIVE_UI_FILES = [
  resolve(NATIVE_ROOT, "global.css"),
  ...collectSourceFiles(resolve(NATIVE_ROOT, "app")),
  ...collectSourceFiles(resolve(NATIVE_ROOT, "components")),
  ...collectSourceFiles(resolve(NATIVE_ROOT, "lib")),
];

describe("mobile global design guardrails", () => {
  it("forbids neon lime (#bcdf21 / brand-yellow) and gradients across all native screens, cards, and styles", () => {
    for (const filePath of ALL_NATIVE_UI_FILES) {
      const content = readFileSync(filePath, "utf8");
      expect(content).not.toMatch(/#bcdf21/iu);
      expect(content).not.toMatch(/brand-yellow/u);
      expect(content).not.toMatch(/bg-gradient-/u);
      expect(content).not.toMatch(/bg-linear-/u);
    }
  });

  it("never displays user-facing 'units' strings across all native screens and components", () => {
    for (const filePath of ALL_NATIVE_UI_FILES) {
      const content = readFileSync(filePath, "utf8");
      expect(content).not.toMatch(/(?<![a-zA-Z])units(?![a-zA-Z])/iu);
    }
  });

  it("routes all organizer and bracket notification links natively", () => {
    expect(isNativeNotificationHref("/events/evt-1/bracket")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/tournaments")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/tournaments/new")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/tournaments/evt-1")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/organizations")).toBe(true);
    expect(isNativeNotificationHref("/u/organizer/payments")).toBe(true);
  });
});
