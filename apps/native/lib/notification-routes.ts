const exactNativeRoutes = new Set([
  "/account",
  "/casters",
  "/notifications",
  "/u/me",
  "/u/organizer",
  "/u/organizer/leagues",
  "/u/organizer/leagues/new",
  "/you",
]);

const nativeDetailPatterns = [
  /^\/comments\/[^/]+$/u,
  /^\/events\/[^/]+$/u,
  /^\/leagues\/[^/]+$/u,
  /^\/live\/[^/]+$/u,
  /^\/messages\/[^/]+$/u,
  /^\/players\/[^/]+$/u,
  /^\/u\/organizer\/leagues\/[^/]+$/u,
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
