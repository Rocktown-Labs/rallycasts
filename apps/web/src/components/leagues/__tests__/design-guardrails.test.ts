// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const srcRoot = fileURLToPath(new URL("../../..", import.meta.url));
const leaguesDir = path.join(srcRoot, "components", "leagues");
const organizerRoutesDir = path.join(
  srcRoot,
  "routes",
  "_auth",
  "u",
  "organizer"
);

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return entry === "__tests__" ? [] : walk(full);
    }
    return /\.tsx?$/u.test(entry) && !/\.test\.tsx?$/u.test(entry)
      ? [full]
      : [];
  });

const scannedFiles = () => [
  ...walk(leaguesDir),
  path.join(srcRoot, "routes", "leagues.$id.tsx"),
  path.join(srcRoot, "routes", "leagues.check-in.$token.tsx"),
  path.join(srcRoot, "routes", "leagues_.$id.matches.$matchupId.tsx"),
  path.join(srcRoot, "routes", "_auth", "u", "matches.tsx"),
  path.join(srcRoot, "lib", "game-day.ts"),
  path.join(srcRoot, "lib", "hooks", "use-game-day.ts"),
  path.join(srcRoot, "lib", "hooks", "use-league-posts.ts"),
  path.join(srcRoot, "lib", "league-wave5.ts"),
  ...readdirSync(organizerRoutesDir)
    .filter((entry) => entry.startsWith("leagues"))
    .map((entry) => path.join(organizerRoutesDir, entry)),
];

/** Spec §7.7 guardrails: flat dark surfaces and solid platform green only. */
const RULES: { name: string; pattern: RegExp }[] = [
  {
    name: "gradient / lime utility class",
    pattern:
      /(?:^|[\s"'`:])!?(?:bg|text|border|from|via|to|ring|fill|stroke)-(?:gradient|linear|radial|conic|secondary|accent|brand-yellow)/u,
  },
  { name: "gradient stop class", pattern: /(?:^|[\s"'`:])(?:from|via)-\S/u },
  { name: 'variant="secondary"', pattern: /variant=["'{]+secondary/u },
  { name: "CSS gradient", pattern: /(?:linear|radial|conic)-gradient\(/u },
  { name: "inline background image", pattern: /backgroundImage/u },
  { name: "neon lime hex", pattern: /#(?:bcdf21|c2ff33)/iu },
  { name: "user-facing units", pattern: /\bunits?\b/iu },
];

const violationsIn = (source: string) =>
  source
    .split("\n")
    .flatMap((line, index) =>
      RULES.filter((rule) => rule.pattern.test(line)).map(
        (rule) => `${index + 1}: ${rule.name}: ${line.trim()}`
      )
    );

describe("league design guardrails", () => {
  it("scans every league component and route file", () => {
    const files = scannedFiles().map((file) => path.relative(srcRoot, file));
    expect(files).toContain("routes/leagues.$id.tsx");
    expect(files).toContain("routes/_auth/u/organizer/leagues.new.tsx");
    expect(files).toContain("components/leagues/wizard/league-wizard.tsx");
    expect(files).toContain(
      "components/leagues/announcements/league-announcements.tsx"
    );
    expect(files).toContain("components/leagues/playoffs/pool-qualifiers.tsx");
    expect(files).toContain("lib/league-wave5.ts");
    expect(files.length).toBeGreaterThan(15);
  });

  it("flags the banned patterns it is meant to catch", () => {
    for (const bad of [
      'className="bg-gradient-to-r from-primary"',
      'className="bg-linear-to-b"',
      'className="text-secondary"',
      'className="bg-accent"',
      'className="border-brand-yellow"',
      '<Button variant="secondary">',
      'style={{ backgroundImage: "x" }}',
      'color: "#BCDF21"',
      "<span>12 units</span>",
    ]) {
      expect(violationsIn(bad), bad).not.toEqual([]);
    }
    expect(
      violationsIn(
        'className="bg-primary border-primary text-primary to-do maxUnits"'
      )
    ).toEqual([]);
  });

  it("finds no gradients, neon lime, secondary variants or units copy", () => {
    const report = scannedFiles().flatMap((file) =>
      violationsIn(readFileSync(file, "utf-8")).map(
        (violation) => `${path.relative(srcRoot, file)}:${violation}`
      )
    );
    expect(report).toEqual([]);
  });
});
