const exactNativeRoutes = new Set([
  "/account",
  "/leagues",
  "/notifications",
  "/u/casts",
  "/u/casts/new",
  "/u/challenges",
  "/u/matches",
  "/u/me",
  "/u/organizer",
  "/u/organizer/leagues",
  "/u/organizer/leagues/new",
  "/u/organizer/organizations",
  "/u/organizer/payments",
  "/u/organizer/tournaments",
  "/u/organizer/tournaments/new",
  "/u/live",
  "/u/analytics",
  "/u/caster",
  "/u/settings",
  "/u/studio",
  "/u/upload",
  "/you",
]);

const nativeDetailPatterns = [
  /^\/comments\/[^/]+$/u,
  /^\/events\/[^/]+$/u,
  /^\/events\/[^/]+\/bracket$/u,
  /^\/leagues\/check-in\/[^/]+$/u,
  /^\/leagues\/[^/]+$/u,
  /^\/leagues\/[^/]+\/matches\/[^/]+$/u,
  /^\/live\/[^/]+$/u,
  /^\/messages\/[^/]+$/u,
  /^\/players\/[^/]+$/u,
  /^\/u\/casts\/[^/]+$/u,
  /^\/u\/organizer\/leagues\/[^/]+$/u,
  /^\/u\/organizer\/leagues\/[^/]+\/(roster|schedule|check-in|matchups|standings|playoffs)$/u,
  /^\/u\/organizer\/tournaments\/[^/]+$/u,
  /^\/u\/studio\/videos\/[^/]+$/u,
  /^\/venues\/[^/]+$/u,
  /^\/videos\/[^/]+$/u,
  /^\/videos\/[^/]+\/clips$/u,
];

export const isNativeNotificationHref = (href: string): boolean => {
  const pathOnly = href.split("?")[0] ?? href;
  return (
    exactNativeRoutes.has(pathOnly) ||
    nativeDetailPatterns.some((pattern) => pattern.test(pathOnly))
  );
};
