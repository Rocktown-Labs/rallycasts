import { env } from "@rallycaststv/env/native";

import { ApiError } from "@/lib/api";
import { fetchWithSessionCookies } from "@/lib/api-client";
import type {
  QualifiersPreviewResponse,
  QualifierPreviewInput,
} from "@/lib/league-wave5";

/**
 * Raw fetches for Wave 5 endpoints. They are not in the typed `AppType`
 * client until the server PR lands, so they use explicit types and the
 * session-cookie fetch.
 */

export const leagueApiBase = (): string =>
  env.EXPO_PUBLIC_SERVER_URL.replace(/\/+$/, "");

export const buildCalendarUrl = (
  leagueId: string,
  joinCode?: string | null
): string => {
  const url = new URL(
    `${leagueApiBase()}/api/v1/leagues/${encodeURIComponent(leagueId)}/calendar.ics`
  );
  if (joinCode) {
    url.searchParams.set("code", joinCode);
  }
  return url.toString();
};

export const buildRosterCsvUrl = (leagueId: string): string =>
  `${leagueApiBase()}/api/v1/leagues/${encodeURIComponent(leagueId)}/roster.csv`;

const readError = async (response: Response, fallback: string) => {
  let message = fallback;
  let code: string | undefined;
  try {
    const body = (await response.json()) as { code?: string; message?: string };
    if (typeof body?.message === "string" && body.message.trim()) {
      message = body.message;
    }
    if (typeof body?.code === "string") {
      code = body.code;
    }
  } catch {
    // Non-JSON error bodies keep the fallback message.
  }
  return new ApiError(message, response.status, code);
};

export const fetchRosterCsv = async (leagueId: string): Promise<string> => {
  const response = await fetchWithSessionCookies(buildRosterCsvUrl(leagueId), {
    headers: { accept: "text/csv" },
  });
  if (!response.ok) {
    throw await readError(response, "Could not export the roster.");
  }
  return response.text();
};

export const fetchQualifiersPreview = async (
  leagueId: string,
  input: QualifierPreviewInput
): Promise<QualifiersPreviewResponse> => {
  const url = new URL(
    `${leagueApiBase()}/api/v1/leagues/${encodeURIComponent(leagueId)}/playoffs/qualifiers-preview`
  );
  url.searchParams.set("divisionId", input.divisionId);
  url.searchParams.set("qualifierMode", input.qualifierMode);
  url.searchParams.set("perPool", String(input.perPool));
  url.searchParams.set(
    "includeIneligible",
    input.includeIneligible ? "true" : "false"
  );
  const response = await fetchWithSessionCookies(url.toString());
  if (!response.ok) {
    throw await readError(response, "Could not load the qualifier preview.");
  }
  return (await response.json()) as QualifiersPreviewResponse;
};

