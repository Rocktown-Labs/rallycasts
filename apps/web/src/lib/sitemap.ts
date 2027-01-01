import { PRODUCTION_ORIGIN as SITE_URL } from "./hooks/use-site-origin";

const XML_ESCAPES: Record<string, string> = {
  '"': "&quot;",
  "&": "&amp;",
  "'": "&apos;",
  "<": "&lt;",
  ">": "&gt;",
};

const escapeXml = (value: string) =>
  value.replaceAll(/["&'<>]/gu, (char) => XML_ESCAPES[char] ?? char);

// Public pages that render real content. /videos and /venues are left out
// because they show the not-found page.
export const SITEMAP_PATHS = [
  "/",
  "/events",
  "/events/hosts",
  "/casters",
  "/live",
  "/trending",
  "/players",
  "/shop",
] as const;

export const buildSitemapXml = (paths: readonly string[] = SITEMAP_PATHS) => {
  const urls = paths
    .map(
      (path) =>
        `  <url>\n    <loc>${escapeXml(`${SITE_URL}${path}`)}</loc>\n  </url>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
};
