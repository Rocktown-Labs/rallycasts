import { describe, expect, it } from "vitest";

import { buildSitemapXml, SITEMAP_PATHS } from "./sitemap";

describe("buildSitemapXml", () => {
  it("lists every public path as an absolute HTTPS URL", () => {
    const xml = buildSitemapXml();

    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    for (const path of SITEMAP_PATHS) {
      expect(xml).toContain(`<loc>https://rallycasts.com${path}</loc>`);
    }
  });

  it("leaves out pages that render the not-found screen", () => {
    const xml = buildSitemapXml();

    expect(xml).not.toContain("/videos");
    expect(xml).not.toContain("/venues");
  });

  it("escapes XML characters in URLs", () => {
    expect(buildSitemapXml(["/events?a=1&b=2"])).toContain(
      "<loc>https://rallycasts.com/events?a=1&amp;b=2</loc>"
    );
  });
});
