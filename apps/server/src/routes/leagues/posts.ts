import { zValidator } from "@hono/zod-validator";
import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import { leaguePost } from "@rallycaststv/db/schema/leagues";
import { and, count, desc, eq, ne } from "drizzle-orm";
import { Hono } from "hono";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";

import { createId } from "../../lib/ids";
import { getLeagueManager } from "../../lib/league/access";
import type { AppEnv } from "../../lib/types";
import { optionalAuth, requireAuth } from "../../middleware/auth";
import { errorBody } from "./route-helpers";
import { resolvePublicLeagueAccess, validationHook } from "./shared";
import type { Db, LeagueRecord } from "./shared";

const postTypeSchema = z.enum([
  "announcement",
  "discussion",
  "video_auto_post",
  "draft_recap",
]);

const listPostsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(500).default(0),
  type: postTypeSchema.optional(),
});

const createPostSchema = z.object({
  bodyCopy: z.string().trim().min(1).max(2000),
  postType: postTypeSchema.optional(),
});

const updatePostSchema = z.object({
  bodyCopy: z.string().trim().min(1).max(2000),
});

type LeaguePostRecord = typeof leaguePost.$inferSelect;

interface LeaguePostViewRow {
  authorDisplayName: string | null;
  authorImage: string | null;
  authorUsername: string | null;
  post: LeaguePostRecord;
}

const toLeaguePostView = (row: LeaguePostViewRow) => {
  const { createdAt } = row.post;
  if (!createdAt) {
    throw new Error("Persisted league post is missing created_at");
  }
  return {
    authorDisplayName: row.authorDisplayName,
    authorImage: row.authorImage,
    authorUserId: row.post.authorUserId ?? null,
    authorUsername: row.authorUsername,
    bodyCopy: row.post.bodyCopy,
    createdAt: createdAt.toISOString(),
    id: row.post.id,
    leagueId: row.post.leagueId,
    matchupId: row.post.matchupId ?? null,
    postType: row.post.postType,
    system:
      row.post.postType === "video_auto_post" ||
      row.post.postType === "draft_recap",
    videoPlaybackUrl: row.post.videoPlaybackUrl ?? null,
  };
};

const loadPostView = async (db: Db, leagueId: string, postId: string) => {
  const [row] = await db
    .select({
      authorDisplayName: user.name,
      authorImage: user.image,
      authorUsername: user.username,
      post: leaguePost,
    })
    .from(leaguePost)
    .leftJoin(user, eq(leaguePost.authorUserId, user.id))
    .where(and(eq(leaguePost.id, postId), eq(leaguePost.leagueId, leagueId)))
    .limit(1);
  return row ? toLeaguePostView(row) : null;
};

const loadReadableLeague = async (
  db: Db,
  leagueId: string,
  viewerId: string | undefined,
  code: string | undefined
): Promise<{ league: LeagueRecord; manager: boolean } | null> => {
  const access = await resolvePublicLeagueAccess(db, leagueId, viewerId, code);
  if (access.ok) {
    return { league: access.league, manager: access.manager };
  }
  if (viewerId) {
    const manager = await getLeagueManager(db, leagueId, viewerId);
    if (manager.ok) {
      return { league: manager.league, manager: true };
    }
  }
  return null;
};

const leagueNotFound = () => errorBody("LEAGUE_NOT_FOUND", "League not found");

const postNotFound = () =>
  errorBody("LEAGUE_POST_NOT_FOUND", "League post not found");

export const postsRouter = new Hono<AppEnv>()
  .get(
    "/:id/posts",
    optionalAuth,
    zValidator("query", listPostsQuerySchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const leagueId = c.req.param("id");
      const viewerId = c.var.authSession?.user?.id;
      const access = await loadReadableLeague(
        db,
        leagueId,
        viewerId,
        c.req.query("code")
      );
      if (!access) {
        return c.json(leagueNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const query = c.req.valid("query");
      const filters = [eq(leaguePost.leagueId, access.league.id)];
      if (!access.manager) {
        filters.push(ne(leaguePost.postType, "draft_recap"));
      }
      if (query.type) {
        filters.push(eq(leaguePost.postType, query.type));
      }
      const where = and(...filters);
      const [rows, counts] = await Promise.all([
        db
          .select({
            authorDisplayName: user.name,
            authorImage: user.image,
            authorUsername: user.username,
            post: leaguePost,
          })
          .from(leaguePost)
          .leftJoin(user, eq(leaguePost.authorUserId, user.id))
          .where(where)
          .orderBy(desc(leaguePost.createdAt), desc(leaguePost.id))
          .limit(query.limit)
          .offset(query.offset),
        db.select({ total: count() }).from(leaguePost).where(where),
      ]);
      const total = Number(counts[0]?.total ?? 0);
      const nextOffset =
        query.offset + rows.length < total ? query.offset + rows.length : null;
      return c.json(
        { nextOffset, posts: rows.map(toLeaguePostView) },
        HttpStatusCodes.OK
      );
    }
  )
  .post(
    "/:id/posts",
    requireAuth,
    zValidator("json", createPostSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(
          { code: access.code, message: access.message },
          access.status
        );
      }
      const input = c.req.valid("json");
      if (input.postType && input.postType !== "announcement") {
        return c.json(
          errorBody(
            "POST_TYPE_NOT_ALLOWED",
            "Only announcement posts can be created by managers"
          ),
          HttpStatusCodes.BAD_REQUEST
        );
      }
      const id = createId();
      await db.insert(leaguePost).values({
        authorUserId: c.var.authSession.user.id,
        bodyCopy: input.bodyCopy,
        createdAt: new Date(),
        id,
        leagueId: access.league.id,
        matchupId: null,
        postType: "announcement",
        videoPlaybackUrl: null,
      });
      const post = await loadPostView(db, access.league.id, id);
      if (!post) {
        throw new Error("League announcement insert did not persist");
      }
      return c.json({ post }, HttpStatusCodes.CREATED);
    }
  )
  .patch(
    "/:id/posts/:postId",
    requireAuth,
    zValidator("json", updatePostSchema, validationHook),
    async (c) => {
      const db = createDb(c.env.DB);
      const access = await getLeagueManager(
        db,
        c.req.param("id"),
        c.var.authSession.user.id
      );
      if (!access.ok) {
        return c.json(
          { code: access.code, message: access.message },
          access.status
        );
      }
      const postId = c.req.param("postId");
      const existing = await loadPostView(db, access.league.id, postId);
      if (!existing) {
        return c.json(postNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      if (existing.postType !== "announcement") {
        return c.json(
          errorBody("POST_NOT_EDITABLE", "System posts cannot be edited"),
          HttpStatusCodes.CONFLICT
        );
      }
      const input = c.req.valid("json");
      const updated = await db
        .update(leaguePost)
        .set({ bodyCopy: input.bodyCopy })
        .where(
          and(
            eq(leaguePost.id, postId),
            eq(leaguePost.leagueId, access.league.id),
            eq(leaguePost.postType, "announcement")
          )
        )
        .returning({ id: leaguePost.id });
      if (updated.length === 0) {
        return c.json(postNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      const post = await loadPostView(db, access.league.id, postId);
      if (!post) {
        return c.json(postNotFound(), HttpStatusCodes.NOT_FOUND);
      }
      return c.json({ post }, HttpStatusCodes.OK);
    }
  )
  .delete("/:id/posts/:postId", requireAuth, async (c) => {
    const db = createDb(c.env.DB);
    const access = await getLeagueManager(
      db,
      c.req.param("id"),
      c.var.authSession.user.id
    );
    if (!access.ok) {
      return c.json(
        { code: access.code, message: access.message },
        access.status
      );
    }
    const postId = c.req.param("postId");
    const deleted = await db
      .delete(leaguePost)
      .where(
        and(
          eq(leaguePost.id, postId),
          eq(leaguePost.leagueId, access.league.id)
        )
      )
      .returning({ id: leaguePost.id });
    if (deleted.length === 0) {
      return c.json(postNotFound(), HttpStatusCodes.NOT_FOUND);
    }
    return c.json({ deleted: true, id: postId }, HttpStatusCodes.OK);
  });
