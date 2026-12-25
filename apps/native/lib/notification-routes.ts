const exactNativeRoutes = new Set([
  "/account",
  "/casters",
  "/notifications",
  "/u/me",
  "/u/organizer",
  "/u/organizer/leagues",
  "/u/organizer/leagues/new",
  "/u/organizer/organizations",
  "/u/organizer/payments",
  "/u/organizer/tournaments",
  "/u/organizer/tournaments/new",
  "/you",
]);

const nativeDetailPatterns = [
  /^\/comments\/[^/]+$/u,
  /^\/events\/[^/]+$/u,
  /^\/events\/[^/]+\/bracket$/u,
  /^\/leagues\/check-in\/[^/]+$/u,
  /^\/leagues\/[^/]+$/u,
  /^\/live\/[^/]+$/u,
  /^\/messages\/[^/]+$/u,
  /^\/players\/[^/]+$/u,
  /^\/u\/organizer\/leagues\/[^/]+$/u,
  /^\/u\/organizer\/leagues\/[^/]+\/(roster|schedule|check-in)$/u,
  /^\/u\/organizer\/tournaments\/[^/]+$/u,
  /^\/venues\/[^/]+$/u,
  /^\/videos\/[^/]+$/u,
];

export const isNativeNotificationHref = (href: string): boolean => {
  const pathOnly = href.split("?")[0] ?? href;
  return (
    exactNativeRoutes.has(pathOnly) ||
    nativeDetailPatterns.some((pattern) => pattern.test(pathOnly))
  );
};
