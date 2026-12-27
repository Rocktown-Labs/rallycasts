import { Button } from "@rallycaststv/ui/components/button";
import { Megaphone, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import {
  useCreateLeaguePost,
  useDeleteLeaguePost,
  useLeaguePosts,
  useUpdateLeaguePost,
} from "@/lib/hooks/use-league-posts";
import type { LeaguePostView } from "@/lib/hooks/use-league-posts";
import { LeagueApiError } from "@/lib/hooks/use-leagues";
import { ANNOUNCEMENT_MAX_LENGTH } from "@/lib/league-wave5";

import { LeaguePill } from "../league-badges";
import {
  OpsCard,
  OpsEmpty,
  OpsError,
  OpsLoading,
  PlayerAvatar,
  toastOpsError,
} from "../ops-ui";

/**
 * League announcements (spec Appendix A.6). Managers post, edit and delete
 * their announcements; automatic posts (playoff seeding, recaps) can only be
 * deleted. Players see a read-only feed that hides itself when empty.
 */

const textareaClass =
  "border-input bg-background focus-visible:border-primary min-h-24 w-full rounded-lg border px-3 py-2 text-sm outline-none";

const postedAt = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("en-US", {
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        month: "short",
      });
};

const authorName = (post: LeaguePostView) =>
  post.system ? "RallyCasts" : (post.authorDisplayName ?? "Organizer");

const LengthCounter = ({ value }: { value: string }) => {
  const over = value.trim().length > ANNOUNCEMENT_MAX_LENGTH;
  return (
    <span
      className={
        over ? "text-destructive text-xs" : "text-muted-foreground text-xs"
      }
    >
      {value.trim().length}/{ANNOUNCEMENT_MAX_LENGTH}
    </span>
  );
};

const isPostable = (value: string) => {
  const { length } = value.trim();
  return length > 0 && length <= ANNOUNCEMENT_MAX_LENGTH;
};

const PostComposer = ({ leagueId }: { leagueId: string }) => {
  const [draft, setDraft] = useState("");
  const create = useCreateLeaguePost(leagueId);
  const submit = () =>
    create.mutate(draft, {
      onError: toastOpsError,
      onSuccess: () => {
        setDraft("");
        toast.success("Announcement posted");
      },
    });
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label className="sr-only" htmlFor={`announce-${leagueId}`}>
        New announcement
      </label>
      <textarea
        className={textareaClass}
        id={`announce-${leagueId}`}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="Rain delay, court change, playoff news…"
        value={draft}
      />
      <div className="flex items-center justify-between gap-3">
        <LengthCounter value={draft} />
        <Button
          disabled={!isPostable(draft) || create.isPending}
          size="sm"
          type="submit"
        >
          <Megaphone className="size-4" />
          {create.isPending ? "Posting…" : "Post announcement"}
        </Button>
      </div>
    </form>
  );
};

const PostEditor = ({
  leagueId,
  onDone,
  post,
}: {
  leagueId: string;
  onDone: () => void;
  post: LeaguePostView;
}) => {
  const [draft, setDraft] = useState(post.bodyCopy);
  const update = useUpdateLeaguePost(leagueId);
  const save = () =>
    update.mutate(
      { bodyCopy: draft, postId: post.id },
      {
        onError: toastOpsError,
        onSuccess: () => {
          toast.success("Announcement updated");
          onDone();
        },
      }
    );
  return (
    <div className="space-y-2">
      <label className="sr-only" htmlFor={`edit-${post.id}`}>
        Edit announcement
      </label>
      <textarea
        className={textareaClass}
        id={`edit-${post.id}`}
        onChange={(event) => setDraft(event.target.value)}
        value={draft}
      />
      <div className="flex items-center justify-between gap-3">
        <LengthCounter value={draft} />
        <div className="flex gap-2">
          <Button onClick={onDone} size="sm" type="button" variant="ghost">
            Cancel
          </Button>
          <Button
            disabled={!isPostable(draft) || update.isPending}
            onClick={save}
            size="sm"
            type="button"
          >
            {update.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    </div>
  );
};

const DeleteConfirm = ({
  leagueId,
  onCancel,
  postId,
}: {
  leagueId: string;
  onCancel: () => void;
  postId: string;
}) => {
  const remove = useDeleteLeaguePost(leagueId);
  return (
    <div
      className="border-destructive/40 bg-destructive/10 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
      role="alert"
    >
      <span>Delete this post for everyone?</span>
      <div className="flex gap-2">
        <Button onClick={onCancel} size="sm" type="button" variant="ghost">
          Keep
        </Button>
        <Button
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(postId, {
              onError: toastOpsError,
              onSuccess: () => toast.success("Post deleted"),
            })
          }
          size="sm"
          type="button"
          variant="destructive"
        >
          {remove.isPending ? "Deleting…" : "Delete"}
        </Button>
      </div>
    </div>
  );
};

type PostMode = "delete" | "edit" | "view";

const PostManageActions = ({
  editable,
  onMode,
}: {
  editable: boolean;
  onMode: (mode: PostMode) => void;
}) => (
  <div className="flex gap-1">
    {editable ? (
      <Button
        aria-label="Edit announcement"
        onClick={() => onMode("edit")}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <Pencil className="size-4" />
      </Button>
    ) : null}
    <Button
      aria-label="Delete post"
      onClick={() => onMode("delete")}
      size="icon-sm"
      type="button"
      variant="ghost"
    >
      <Trash2 className="size-4" />
    </Button>
  </div>
);

const PostHeader = ({ post }: { post: LeaguePostView }) => (
  <div className="flex min-w-0 items-center gap-2">
    <PlayerAvatar
      image={post.system ? null : post.authorImage}
      name={authorName(post)}
    />
    <div className="min-w-0">
      <p className="truncate text-sm font-semibold">{authorName(post)}</p>
      <p className="text-muted-foreground text-xs">
        {postedAt(post.createdAt)}
      </p>
    </div>
    {post.system ? <LeaguePill>Auto</LeaguePill> : null}
  </div>
);

export const PostItem = ({
  leagueId,
  manage,
  post,
}: {
  leagueId: string;
  manage: boolean;
  post: LeaguePostView;
}) => {
  const [mode, setMode] = useState<PostMode>("view");
  const editable = post.postType === "announcement" && !post.system;
  return (
    <li className="border-border space-y-2 rounded-lg border p-3">
      <div className="flex items-start justify-between gap-2">
        <PostHeader post={post} />
        {manage && mode === "view" ? (
          <PostManageActions editable={editable} onMode={setMode} />
        ) : null}
      </div>
      {mode === "edit" ? (
        <PostEditor
          leagueId={leagueId}
          onDone={() => setMode("view")}
          post={post}
        />
      ) : (
        <p className="text-sm whitespace-pre-wrap">{post.bodyCopy}</p>
      )}
      {mode === "delete" ? (
        <DeleteConfirm
          leagueId={leagueId}
          onCancel={() => setMode("view")}
          postId={post.id}
        />
      ) : null}
    </li>
  );
};

const usePostList = (leagueId: string, code?: string) => {
  const query = useLeaguePosts(leagueId, code);
  const posts = query.data?.pages.flatMap((page) => page.posts) ?? [];
  return { posts, query };
};

const LoadMore = ({ query }: { query: ReturnType<typeof useLeaguePosts> }) =>
  query.hasNextPage ? (
    <Button
      disabled={query.isFetchingNextPage}
      onClick={() => query.fetchNextPage()}
      size="sm"
      type="button"
      variant="outline"
    >
      {query.isFetchingNextPage ? "Loading…" : "Load older posts"}
    </Button>
  ) : null;

/** Organizer card: composer plus the full feed with edit and delete. */
export const ManageLeagueAnnouncements = ({
  leagueId,
}: {
  leagueId: string;
}) => {
  const { posts, query } = usePostList(leagueId);
  return (
    <OpsCard
      description="Players see these on the league page, newest first."
      title="Announcements"
    >
      <PostComposer leagueId={leagueId} />
      {query.isPending ? <OpsLoading rows={2} /> : null}
      {query.isError ? (
        <OpsError error={query.error} onRetry={() => query.refetch()} />
      ) : null}
      {query.isSuccess && posts.length === 0 ? (
        <OpsEmpty>No announcements yet.</OpsEmpty>
      ) : null}
      {posts.length > 0 ? (
        <ul className="space-y-2">
          {posts.map((post) => (
            <PostItem key={post.id} leagueId={leagueId} manage post={post} />
          ))}
        </ul>
      ) : null}
      <LoadMore query={query} />
    </OpsCard>
  );
};

const isHiddenFeedError = (error: unknown) =>
  error instanceof LeagueApiError && error.status < 500;

/** Read-only feed for players and visitors. Renders nothing when empty. */
export const LeagueAnnouncementsFeed = ({
  code,
  leagueId,
}: {
  code?: string;
  leagueId: string;
}) => {
  const { posts, query } = usePostList(leagueId, code);
  if (query.isError && isHiddenFeedError(query.error)) {
    return null;
  }
  if (query.isSuccess && posts.length === 0) {
    return null;
  }
  return (
    <OpsCard title="Announcements">
      {query.isPending ? <OpsLoading rows={1} /> : null}
      {query.isError ? (
        <OpsError error={query.error} onRetry={() => query.refetch()} />
      ) : null}
      {posts.length > 0 ? (
        <ul className="space-y-2">
          {posts.map((post) => (
            <PostItem
              key={post.id}
              leagueId={leagueId}
              manage={false}
              post={post}
            />
          ))}
        </ul>
      ) : null}
      <LoadMore query={query} />
    </OpsCard>
  );
};
