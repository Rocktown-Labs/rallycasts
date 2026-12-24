import type { createDb } from "@rallycaststv/db";
import {
  organization,
  organizationMember,
} from "@rallycaststv/db/schema/domain";
import { league } from "@rallycaststv/db/schema/leagues";
import { and, eq } from "drizzle-orm";

type Db = ReturnType<typeof createDb>;

export type AccessErrorCode =
  | "LEAGUE_NOT_FOUND"
  | "ORGANIZATION_NOT_FOUND"
  | "ORG_MANAGER_REQUIRED";

export interface AccessFailure {
  code: AccessErrorCode;
  message: string;
  ok: false;
  status: 403 | 404;
}

export type LeagueManagerResult =
  | {
      league: typeof league.$inferSelect;
      ok: true;
      role: "owner" | "admin";
    }
  | AccessFailure;

export type OrgManagerResult =
  | {
      ok: true;
      organization: typeof organization.$inferSelect;
      role: "owner" | "admin";
    }
  | AccessFailure;

/**
 * Resolves the organization role that can manage leagues (owner or admin).
 * Editors are never managers. Returns null for non-members and editors.
 */
export const getOrgManagerRole = async (
  db: Db,
  organizationId: string,
  userId: string
): Promise<"owner" | "admin" | null> => {
  const [membership] = await db
    .select({ role: organizationMember.role })
    .from(organizationMember)
    .where(
      and(
        eq(organizationMember.organizationId, organizationId),
        eq(organizationMember.userId, userId)
      )
    )
    .limit(1);
  if (!membership || membership.role === "editor") {
    return null;
  }
  return membership.role;
};

/**
 * Manager guard for every `/:id` league route. Leagues are organization-owned:
 * rows without an organization (or missing rows) are non-manageable and return
 * 404 LEAGUE_NOT_FOUND. There is no legacy claim/host fallback.
 */
export const getLeagueManager = async (
  db: Db,
  leagueId: string,
  userId: string
): Promise<LeagueManagerResult> => {
  const [record] = await db
    .select()
    .from(league)
    .where(eq(league.id, leagueId))
    .limit(1);
  if (!record || !record.organizationId) {
    return {
      code: "LEAGUE_NOT_FOUND",
      message: "League not found",
      ok: false,
      status: 404,
    };
  }
  const role = await getOrgManagerRole(db, record.organizationId, userId);
  if (!role) {
    return {
      code: "ORG_MANAGER_REQUIRED",
      message: "Organization owner or admin role required",
      ok: false,
      status: 403,
    };
  }
  return {
    league: record,
    ok: true,
    role,
  };
};

/**
 * Create/org-scoped guard: the organization must exist and the caller must be
 * its owner or admin.
 */
export const assertOrgManager = async (
  db: Db,
  organizationId: string,
  userId: string
): Promise<OrgManagerResult> => {
  const [record] = await db
    .select()
    .from(organization)
    .where(eq(organization.id, organizationId))
    .limit(1);
  if (!record) {
    return {
      code: "ORGANIZATION_NOT_FOUND",
      message: "Organization not found",
      ok: false,
      status: 404,
    };
  }
  const role = await getOrgManagerRole(db, organizationId, userId);
  if (!role) {
    return {
      code: "ORG_MANAGER_REQUIRED",
      message: "Organization owner or admin role required",
      ok: false,
      status: 403,
    };
  }
  return { ok: true, organization: record, role };
};
