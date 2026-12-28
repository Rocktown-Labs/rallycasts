/**
 * The native settings form, mirroring the web settings page at /u/settings:
 * public profile, home court, rating and community roles. Only changed
 * fields are sent to PATCH /api/v1/profile/me.
 */

export type SkillLevel = "advanced" | "beginner" | "intermediate" | "pro";

export const SKILL_LEVELS: { label: string; value: SkillLevel }[] = [
  { label: "Beginner", value: "beginner" },
  { label: "Intermediate", value: "intermediate" },
  { label: "Advanced", value: "advanced" },
  { label: "Pro", value: "pro" },
];

export interface ProfileForm {
  bio: string;
  emailNotificationsEnabled: boolean;
  homeCity: string;
  homeCourtName: string;
  homeState: string;
  isCaster: boolean;
  isOrganizer: boolean;
  isPlayer: boolean;
  name: string;
  skillLevel: SkillLevel;
  username: string;
}

export interface ProfileSource {
  bio?: string | null;
  emailNotificationsEnabled?: boolean | null;
  homeCity?: string | null;
  homeCourtName?: string | null;
  homeState?: string | null;
  isCaster?: boolean | null;
  isOrganizer?: boolean | null;
  isPlayer?: boolean | null;
  name?: string | null;
  skillLevel?: string | null;
  username?: string | null;
}

const isSkillLevel = (value: unknown): value is SkillLevel =>
  SKILL_LEVELS.some((level) => level.value === value);

export const profileFormFrom = (profile?: ProfileSource | null): ProfileForm => ({
  bio: profile?.bio ?? "",
  emailNotificationsEnabled: profile?.emailNotificationsEnabled !== false,
  homeCity: profile?.homeCity ?? "",
  homeCourtName: profile?.homeCourtName ?? "",
  homeState: profile?.homeState ?? "",
  isCaster: profile?.isCaster === true,
  isOrganizer: profile?.isOrganizer === true,
  isPlayer: profile?.isPlayer !== false,
  name: profile?.name ?? "",
  skillLevel: isSkillLevel(profile?.skillLevel)
    ? profile.skillLevel
    : "intermediate",
  username: profile?.username ?? "",
});

const USERNAME_PATTERN = /^[a-zA-Z0-9_]+$/u;

/** Same rules as the server: 3 to 30 letters, numbers or underscores. */
export const usernameError = (username: string): string | null => {
  const value = username.trim();
  if (value.length < 3) {
    return "Use at least 3 characters.";
  }
  if (value.length > 30) {
    return "Use 30 characters or fewer.";
  }
  if (!USERNAME_PATTERN.test(value)) {
    return "Use letters, numbers and underscores only.";
  }
  return null;
};

export const profileFormError = (form: ProfileForm): string | null => {
  if (!form.name.trim()) {
    return "Add your name.";
  }
  if (form.bio.length > 1000) {
    return "Keep your bio under 1,000 characters.";
  }
  return usernameError(form.username);
};

export type ProfilePatch = Partial<ProfileForm>;

/** Only the fields that changed, trimmed, so a save never wipes other data. */
export const profilePatch = (
  form: ProfileForm,
  original: ProfileForm
): ProfilePatch => {
  const patch: Record<string, boolean | string> = {};
  for (const key of Object.keys(form) as (keyof ProfileForm)[]) {
    const next = form[key];
    const value = typeof next === "string" ? next.trim() : next;
    const before = original[key];
    if (value !== (typeof before === "string" ? before.trim() : before)) {
      patch[key] = value;
    }
  }
  return patch as ProfilePatch;
};
