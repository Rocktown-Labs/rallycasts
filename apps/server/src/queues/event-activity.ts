import { createDb } from "@rallycaststv/db";
import { user } from "@rallycaststv/db/schema/auth";
import {
  event,
  eventMatch,
  eventRegistration,
  eventScoreSubmission,
  notification,
  organizationMember,
  userProfile,
} from "@rallycaststv/db/schema/domain";
import {
  league,
  leagueRosterMember,
  leagueSessionMatchup,
  leagueSessionMatchupPlayer,
} from "@rallycaststv/db/schema/leagues";
import { and, eq, inArray, ne } from "drizzle-orm";

import {
  hasEmailTransport,
  isDeliverableEmail,
  sendTransactionalEmail,
} from "../lib/email";
import type { EventActivityMessage } from "../lib/event-activity";
import {
  enqueueEventActivity,
  getDelaySeconds,
  LEAGUE_START_BLOCKED_TITLE,
} from "../lib/event-activity";
import {
  buildLeagueUnsubscribeHeaders,
  renderLeagueEmailHtml,
  renderLeagueEmailText,
  resolveLeagueWebOrigin,
} from "../lib/league-email";
import {
  REMINDER_DUE_SOON_MS,
  REMINDER_OVERDUE_MS,
} from "../lib/league/autonomous";
import { minimumEntrants } from "../lib/league/presets";
import { resolveTimeZone } from "../lib/league/time-zone";
import { createNotification } from "../lib/notifications";
import type { CreateNotificationInput } from "../lib/notifications";
import { sendTournamentNotification } from "../lib/tournament-notifications";

export { EventCoordinator } from "../durable-objects/event-coordinator";

export interface Env {
  CORS_ORIGIN?: string;
  DB: D1Database;
  EMAIL?: SendEmail;
  EVENT_ACTIVITY_QUEUE?: Queue<EventActivityMessage>;
  EXPO_ACCESS_TOKEN?: string;
  RESEND_API_KEY?: string;
  USER_NOTIFICATIONS?: DurableObjectNamespace;
}

type Db = ReturnType<typeof createDb>;
type LeagueRecord = typeof league.$inferSelect;
type MatchupRecord = typeof leagueSessionMatchup.$inferSelect;

const ID_CHUNK = 80;
const HOUR_MS = 60 * 60 * 1000;

const chunk = <T>(rows: readonly T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
};

const getEventParticipants = (
  db: Db,
  eventId: string,
  options: { skipCheckedIn?: boolean } = {}
) =>
  db
    .select({ userId: eventRegistration.userId })
    .from(eventRegistration)
    .where(
      and(
        eq(eventRegistration.eventId, eventId),
        ne(eventRegistration.status, "cancelled"),
        ne(eventRegistration.status, "waitlisted"),
        options.skipCheckedIn
          ? ne(eventRegistration.status, "checked_in")
          : undefined
      )
    );

const notifyParticipants = async (
  db: Db,
  env: Env,
  eventId: string,
  input: {
    actorUserId?: string;
    body?: string;
    entityId?: string;
    entityType: "event";
    href: string;
    title: string;
    type: "event";
  },
  options: { skipCheckedIn?: boolean } = {}
) => {
  const participants = await getEventParticipants(db, eventId, options);

  for (const participant of participants) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- notification fan-out / queue acking; sequential by design
    await createNotification(
      db,
      {
        ...input,
        userId: participant.userId,
      },
      env
    );
  }
};

interface LeagueContact {
  email: string;
  emailNotificationsEnabled: boolean;
  name: string;
}

const loadLeagueContacts = async (
  db: Db,
  userIds: string[]
): Promise<Map<string, LeagueContact>> => {
  const result = new Map<string, LeagueContact>();
  const unique = [...new Set(userIds)];
  for (const ids of chunk(unique, ID_CHUNK)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- D1 bind-size chunks
    const [users, profiles] = await Promise.all([
      db
        .select({ email: user.email, id: user.id, name: user.name })
        .from(user)
        .where(inArray(user.id, ids)),
      db
        .select({
          emailNotificationsEnabled: userProfile.emailNotificationsEnabled,
          userId: userProfile.userId,
        })
        .from(userProfile)
        .where(inArray(userProfile.userId, ids)),
    ]);
    const profileByUser = new Map(
      profiles.map((profile) => [
        profile.userId,
        profile.emailNotificationsEnabled,
      ])
    );
    for (const row of users) {
      result.set(row.id, {
        email: row.email,
        emailNotificationsEnabled: profileByUser.get(row.id) !== false,
        name: row.name,
      });
    }
  }
  return result;
};

interface MatchupPlayerRow {
  side: "a" | "b";
  slot: number;
  userId: string;
}

const loadMatchupPlayers = async (
  db: Db,
  matchupIds: string[]
): Promise<Map<string, MatchupPlayerRow[]>> => {
  const result = new Map<string, MatchupPlayerRow[]>();
  for (const ids of chunk(matchupIds, ID_CHUNK)) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- D1 bind-size chunks
    const rows = await db
      .select({
        matchupId: leagueSessionMatchupPlayer.matchupId,
        side: leagueSessionMatchupPlayer.side,
        slot: leagueSessionMatchupPlayer.slot,
        userId: leagueSessionMatchupPlayer.userId,
      })
      .from(leagueSessionMatchupPlayer)
      .where(inArray(leagueSessionMatchupPlayer.matchupId, ids));
    for (const row of rows) {
      const list = result.get(row.matchupId) ?? [];
      list.push({ side: row.side, slot: row.slot, userId: row.userId });
      result.set(row.matchupId, list);
    }
  }
  for (const rows of result.values()) {
    rows.sort((left, right) => left.slot - right.slot);
  }
  return result;
};

const formatDueDay = (dueAt: Date | null, timeZone: string | null): string => {
  if (!dueAt) {
    return "the due date";
  }
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: resolveTimeZone(timeZone),
    weekday: "short",
  }).format(dueAt);
};

const sideLabel = (
  matchup: MatchupRecord,
  side: "a" | "b",
  players: MatchupPlayerRow[],
  contacts: Map<string, LeagueContact>
): string => {
  const explicit = side === "a" ? matchup.sideALabel : matchup.sideBLabel;
  if (explicit && explicit.trim().length > 0) {
    return explicit.trim();
  }
  const names = players
    .filter((player) => player.side === side)
    .map((player) => contacts.get(player.userId)?.name ?? "Opponent");
  return names.length > 0 ? names.join(" & ") : "Opponent";
};

const sendLeagueEmail = async (
  env: Env,
  args: {
    ctaLabel: string;
    ctaUrl: string;
    idempotencyKey: string;
    name: string;
    body: string;
    title: string;
    to: string;
  }
) => {
  if (!hasEmailTransport(env)) {
    return;
  }
  const webOrigin = resolveLeagueWebOrigin(env);
  try {
    const html = renderLeagueEmailHtml({
      body: args.body,
      ctaLabel: args.ctaLabel,
      ctaUrl: args.ctaUrl,
      recipientName: args.name,
      title: args.title,
      webOrigin,
    });
    await sendTransactionalEmail(env, {
      headers: buildLeagueUnsubscribeHeaders(webOrigin),
      html,
      idempotencyKey: args.idempotencyKey,
      subject: args.title,
      text: renderLeagueEmailText({
        body: args.body,
        ctaLabel: args.ctaLabel,
        ctaUrl: args.ctaUrl,
        recipientName: args.name,
        title: args.title,
        webOrigin,
      }),
      to: [args.to],
    });
  } catch (error) {
    console.error("Failed to send league reminder email:", error);
  }
};

const canEmailContact = (env: Env, contact: LeagueContact | undefined) =>
  Boolean(
    contact &&
    hasEmailTransport(env) &&
    contact.email &&
    contact.emailNotificationsEnabled &&
    isDeliverableEmail(contact.email)
  );

const loadActiveRosterUserIds = async (
  db: Db,
  leagueId: string,
  paidOnly: boolean
): Promise<string[]> => {
  const rows = await db
    .select({ userId: leagueRosterMember.userId })
    .from(leagueRosterMember)
    .where(
      paidOnly
        ? and(
            eq(leagueRosterMember.leagueId, leagueId),
            eq(leagueRosterMember.active, true),
            inArray(leagueRosterMember.paymentStatus, ["free", "paid"])
          )
        : and(
            eq(leagueRosterMember.leagueId, leagueId),
            eq(leagueRosterMember.active, true)
          )
    );
  return [...new Set(rows.map((row) => row.userId))];
};

const loadLeagueForActivity = async (
  db: Db,
  leagueId: string
): Promise<LeagueRecord | null> => {
  const [record] = await db
    .select()
    .from(league)
    .where(eq(league.id, leagueId))
    .limit(1);
  return record ?? null;
};

const loadExistingNotificationIds = async (
  db: Db,
  ids: string[]
): Promise<Set<string>> => {
  const existing = new Set<string>();
  const chunks = await Promise.all(
    chunk(ids, ID_CHUNK).map((batch) =>
      db
        .select({ id: notification.id })
        .from(notification)
        .where(inArray(notification.id, batch))
    )
  );
  for (const row of chunks.flat()) {
    existing.add(row.id);
  }
  return existing;
};

const createLeagueNotificationOnce = async (
  db: Db,
  env: Env,
  existingIds: Set<string>,
  input: CreateNotificationInput & { id: string }
): Promise<boolean> => {
  if (existingIds.has(input.id)) {
    return false;
  }
  await createNotification(db, input, env);
  existingIds.add(input.id);
  return true;
};

const handleLeagueWeekReady = async (
  db: Db,
  env: Env,
  message: Extract<EventActivityMessage, { type: "league.week.ready" }>
) => {
  const record = await loadLeagueForActivity(db, message.leagueId);
  if (!record) {
    return;
  }
  const leagueHref = `/leagues/${record.id}`;

  if (message.reason === "not_enough_players") {
    const userIds = await loadActiveRosterUserIds(db, record.id, false);
    const existingIds = await loadExistingNotificationIds(
      db,
      userIds.map(
        (userId) =>
          `league-week-skipped:${record.id}:${message.weekNumber}:${userId}`
      )
    );
    for (const userId of userIds) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- notification fan-out; sequential by design
      await createLeagueNotificationOnce(db, env, existingIds, {
        body: `Week ${message.weekNumber} was skipped because not enough players signed up. The season moves on to the next week.`,
        entityId: record.id,
        entityType: "league",
        href: leagueHref,
        id: `league-week-skipped:${record.id}:${message.weekNumber}:${userId}`,
        title: "Not enough players this week",
        type: "league",
        userId,
      });
    }
    return;
  }

  const matchupRows = await db
    .select()
    .from(leagueSessionMatchup)
    .where(
      and(
        eq(leagueSessionMatchup.leagueId, record.id),
        eq(leagueSessionMatchup.sessionId, message.sessionId)
      )
    );
  const wantedIds = new Set(message.matchupIds);
  const matchups = matchupRows.filter(
    (matchup) =>
      wantedIds.has(matchup.id) &&
      (matchup.status === "scheduled" || matchup.status === "in_progress")
  );
  if (matchups.length === 0) {
    return;
  }

  const playersByMatchup = await loadMatchupPlayers(
    db,
    matchups.map((matchup) => matchup.id)
  );
  const allUserIds: string[] = [];
  for (const players of playersByMatchup.values()) {
    allUserIds.push(...players.map((player) => player.userId));
  }
  const contacts = await loadLeagueContacts(db, allUserIds);
  const webOrigin = resolveLeagueWebOrigin(env);
  const existingIds = await loadExistingNotificationIds(
    db,
    [...playersByMatchup].flatMap(([matchupId, players]) =>
      players.map((player) => `league-week-ready:${matchupId}:${player.userId}`)
    )
  );

  for (const matchup of matchups) {
    const players = playersByMatchup.get(matchup.id) ?? [];
    const opponentForSide = {
      a: sideLabel(matchup, "b", players, contacts),
      b: sideLabel(matchup, "a", players, contacts),
    };
    const dueDay = formatDueDay(matchup.dueAt, record.timeZone);
    const title = `Your week ${message.weekNumber} match is ready`;
    const href = leagueHref;
    const notified = new Set<string>();
    for (const player of players) {
      if (notified.has(player.userId)) {
        continue;
      }
      notified.add(player.userId);
      const body = `${opponentForSide[player.side]}. Pick a time and play by ${dueDay}.`;
      const contact = contacts.get(player.userId);
      const notificationId = `league-week-ready:${matchup.id}:${player.userId}`;
      // oxlint-disable-next-line eslint/no-await-in-loop -- notification fan-out; sequential by design
      const created = await createLeagueNotificationOnce(db, env, existingIds, {
        body,
        entityId: record.id,
        entityType: "league",
        href,
        id: notificationId,
        title,
        type: "league",
        userId: player.userId,
      });
      if (created && canEmailContact(env, contact)) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- email fan-out; sequential by design
        await sendLeagueEmail(env, {
          body,
          ctaLabel: "View match",
          ctaUrl: `${webOrigin}${href}`,
          idempotencyKey: `league-week-ready/${matchup.id}/${player.userId}`,
          name: contact?.name ?? "Player",
          title,
          to: contact?.email ?? "",
        });
      }
    }
  }
};

const formatHours = (hours: number): string => {
  const rounded = Math.max(1, Math.round(hours));
  return `${rounded} ${rounded === 1 ? "hour" : "hours"}`;
};

const formatDueSoonTitle = (hours: number): string => {
  if (hours >= 24) {
    const days = Math.max(1, Math.round(hours / 24));
    return `Match due in ${days} ${days === 1 ? "day" : "days"}`;
  }
  return `Match due in ${formatHours(hours)}`;
};

const buildReminderCopy = (
  matchup: MatchupRecord,
  stage: 2 | 3,
  timeZone: string | null
): { body: string; title: string } => {
  const dueDay = formatDueDay(matchup.dueAt, timeZone);
  const hoursLeft = matchup.dueAt
    ? (matchup.dueAt.getTime() - Date.now()) / HOUR_MS
    : null;
  if (stage === 3) {
    return {
      body: `Post a score in the next ${formatHours(
        hoursLeft ?? REMINDER_OVERDUE_MS / HOUR_MS
      )} or the match won't count.`,
      title: "Last call for your match",
    };
  }
  return {
    body: `Play and post your score by ${dueDay}.`,
    title: formatDueSoonTitle(hoursLeft ?? REMINDER_DUE_SOON_MS / HOUR_MS),
  };
};

const handleLeagueMatchupReminder = async (
  db: Db,
  env: Env,
  message: Extract<EventActivityMessage, { type: "league.matchup.reminder" }>
) => {
  const record = await loadLeagueForActivity(db, message.leagueId);
  if (!record) {
    return;
  }
  const [matchup] = await db
    .select()
    .from(leagueSessionMatchup)
    .where(
      and(
        eq(leagueSessionMatchup.id, message.matchupId),
        eq(leagueSessionMatchup.leagueId, record.id)
      )
    )
    .limit(1);
  if (
    !matchup ||
    (matchup.status !== "scheduled" && matchup.status !== "in_progress")
  ) {
    return;
  }
  const playersByMatchup = await loadMatchupPlayers(db, [matchup.id]);
  const players = playersByMatchup.get(matchup.id) ?? [];
  if (players.length === 0) {
    return;
  }
  const contacts = await loadLeagueContacts(
    db,
    players.map((player) => player.userId)
  );
  const href = `/leagues/${record.id}`;
  const isLastCall = message.stage === 3;
  const { body, title } = buildReminderCopy(
    matchup,
    message.stage,
    record.timeZone
  );
  const webOrigin = resolveLeagueWebOrigin(env);
  const existingIds = await loadExistingNotificationIds(
    db,
    players.map(
      (player) =>
        `league-reminder:${matchup.id}:${message.stage}:${player.userId}`
    )
  );
  const notified = new Set<string>();
  for (const player of players) {
    if (notified.has(player.userId)) {
      continue;
    }
    notified.add(player.userId);
    const contact = contacts.get(player.userId);
    const notificationId = `league-reminder:${matchup.id}:${message.stage}:${player.userId}`;
    // oxlint-disable-next-line eslint/no-await-in-loop -- notification fan-out; sequential by design
    const created = await createLeagueNotificationOnce(db, env, existingIds, {
      body,
      entityId: record.id,
      entityType: "league",
      href,
      id: notificationId,
      title,
      type: "league",
      userId: player.userId,
    });
    if (created && isLastCall && canEmailContact(env, contact)) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- email fan-out; sequential by design
      await sendLeagueEmail(env, {
        body,
        ctaLabel: "Post your score",
        ctaUrl: `${webOrigin}${href}`,
        idempotencyKey: `league-reminder-stage-3/${matchup.id}/${player.userId}`,
        name: contact?.name ?? "Player",
        title,
        to: contact?.email ?? "",
      });
    }
  }
};

const handleLeagueStartBlocked = async (
  db: Db,
  env: Env,
  message: Extract<EventActivityMessage, { type: "league.start.blocked" }>
) => {
  const record = await loadLeagueForActivity(db, message.leagueId);
  if (!record) {
    return;
  }
  const admins = record.organizationId
    ? await db
        .select({ userId: organizationMember.userId })
        .from(organizationMember)
        .where(
          and(
            eq(organizationMember.organizationId, record.organizationId),
            ne(organizationMember.role, "editor")
          )
        )
    : [];
  const recipients = new Set(admins.map((admin) => admin.userId));
  if (record.hostUserId) {
    recipients.add(record.hostUserId);
  }
  if (recipients.size === 0) {
    return;
  }
  const minimum = minimumEntrants(record.matchupType);
  const body = `${record.name} is ready to start but still needs at least ${minimum} players. Share the join link to fill the roster.`;
  const existingIds = await loadExistingNotificationIds(
    db,
    [...recipients].map(
      (userId) => `league-start-blocked:${record.id}:${userId}`
    )
  );
  for (const userId of recipients) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- notification fan-out; sequential by design
    await createLeagueNotificationOnce(db, env, existingIds, {
      body,
      entityId: record.id,
      entityType: "league",
      href: `/leagues/${record.id}`,
      id: `league-start-blocked:${record.id}:${userId}`,
      title: LEAGUE_START_BLOCKED_TITLE,
      type: "league",
      userId,
    });
  }
};

const handleLeagueSeasonCompleted = async (
  db: Db,
  env: Env,
  message: Extract<EventActivityMessage, { type: "league.season.completed" }>
) => {
  const record = await loadLeagueForActivity(db, message.leagueId);
  if (!record) {
    return;
  }
  const userIds = await loadActiveRosterUserIds(db, record.id, true);
  const existingIds = await loadExistingNotificationIds(
    db,
    userIds.map((userId) => `league-season-completed:${record.id}:${userId}`)
  );
  for (const userId of userIds) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- notification fan-out; sequential by design
    await createLeagueNotificationOnce(db, env, existingIds, {
      body: `${record.name} wrapped up. Check the final standings and celebrate the winners.`,
      entityId: record.id,
      entityType: "league",
      href: `/leagues/${record.id}`,
      id: `league-season-completed:${record.id}:${userId}`,
      title: "Season complete",
      type: "league",
      userId,
    });
  }
};

type ScoreMessage = Extract<
  EventActivityMessage,
  {
    type:
      | "event.score.confirmed"
      | "event.score.disputed"
      | "event.score.submitted";
  }
>;

/** Creates each notification unless a redelivered message already did. */
const sendOnce = async (
  db: Db,
  env: Env,
  inputs: (CreateNotificationInput & { id: string })[]
) => {
  const existingIds = await loadExistingNotificationIds(
    db,
    inputs.map((input) => input.id)
  );
  for (const input of inputs) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- two or three notes per score
    await createLeagueNotificationOnce(db, env, existingIds, input);
  }
};

const scoreLine = (match: {
  playerOneScore: number | null;
  playerTwoScore: number | null;
}) =>
  match.playerOneScore === null || match.playerTwoScore === null
    ? ""
    : ` ${match.playerOneScore}-${match.playerTwoScore}`;

/** The score from one player's side, theirs first, like Active Mode shows it. */
const scoreLineFor = (
  score: { playerOneScore: number | null; playerTwoScore: number | null },
  match: { playerTwoUserId: string | null },
  userId: string
) =>
  match.playerTwoUserId === userId
    ? scoreLine({
        playerOneScore: score.playerTwoScore,
        playerTwoScore: score.playerOneScore,
      })
    : scoreLine(score);

/**
 * Score notifications reach the players on court, not just the organizer:
 * the opponent is asked to confirm, both players hear the final, and a
 * mismatch tells everyone the organizer will settle it.
 */
const handleScoreActivity = async (
  db: Db,
  env: Env,
  record: typeof event.$inferSelect,
  message: ScoreMessage
) => {
  const [match] = await db
    .select()
    .from(eventMatch)
    .where(eq(eventMatch.id, message.matchId))
    .limit(1);
  if (!match) {
    return;
  }
  const players = [match.playerOneUserId, match.playerTwoUserId].filter(
    (id): id is string => Boolean(id)
  );
  const href = `/events/${record.id}`;
  const base = {
    entityId: match.id,
    entityType: "event" as const,
    type: "event" as const,
  };

  if (message.type === "event.score.submitted") {
    const [submission] = await db
      .select()
      .from(eventScoreSubmission)
      .where(eq(eventScoreSubmission.id, message.submissionId))
      .limit(1);
    if (!submission || submission.status !== "pending") {
      return;
    }
    const [sender] = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, message.submittedByUserId))
      .limit(1);
    const recipients = players.filter((id) => id !== message.submittedByUserId);
    await sendOnce(
      db,
      env,
      recipients.map((userId) => ({
        ...base,
        actorUserId: message.submittedByUserId,
        body: `${sender?.name ?? "Your opponent"} reported you ${submission.winnerUserId === userId ? "won" : "lost"}${scoreLineFor(submission, match, userId)} in round ${match.round}. Confirm it or send the right score.`,
        href,
        id: `event-score-submitted:${submission.id}:${userId}`,
        title: "Confirm your score",
        userId,
      }))
    );
    return;
  }

  const confirmed = message.type === "event.score.confirmed";
  const playerNotes = players.map((userId) => ({
    ...base,
    body: confirmed
      ? `${match.winnerUserId === userId ? "You won" : "Final"}${scoreLineFor(match, match, userId)} in round ${match.round} of ${record.name}. Check Active Mode for what's next.`
      : `The scores for round ${match.round} don't match. The organizer will sort it out.`,
    href,
    id: `event-score-${confirmed ? "confirmed" : "disputed"}:${match.id}:${userId}`,
    title: confirmed ? "Score confirmed" : "Scores don't match",
    userId,
  }));
  const organizerNote = players.includes(record.organizerUserId)
    ? []
    : [
        {
          ...base,
          body: confirmed
            ? `Round ${match.round}${match.courtLabel ? ` on ${match.courtLabel}` : ""} is final${scoreLine(match)}.`
            : `Round ${match.round}${match.courtLabel ? ` on ${match.courtLabel}` : ""} has a score dispute to review.`,
          href: `/events/${record.id}/matches`,
          id: `event-score-${confirmed ? "confirmed" : "disputed"}:${match.id}:${record.organizerUserId}`,
          title: confirmed ? "Score confirmed" : "Score dispute",
          userId: record.organizerUserId,
        },
      ];
  await sendOnce(db, env, [...playerNotes, ...organizerNote]);
};

// oxlint-disable-next-line complexity -- One branch per message type.
const processEventActivity = async (
  message: EventActivityMessage,
  env: Env
) => {
  const db = createDb(env.DB);

  if (message.type === "league.week.ready") {
    await handleLeagueWeekReady(db, env, message);
    return;
  }
  if (message.type === "league.matchup.reminder") {
    await handleLeagueMatchupReminder(db, env, message);
    return;
  }
  if (message.type === "league.start.blocked") {
    await handleLeagueStartBlocked(db, env, message);
    return;
  }
  if (message.type === "league.season.completed") {
    await handleLeagueSeasonCompleted(db, env, message);
    return;
  }

  const [record] = await db
    .select()
    .from(event)
    .where(eq(event.id, message.eventId))
    .limit(1);

  if (!record) {
    return;
  }

  if (message.type === "event.registration.updated") {
    const [player] = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, message.userId))
      .limit(1);

    await createNotification(
      db,
      {
        actorUserId: message.userId,
        body: `${player?.name ?? "A player"} joined or updated registration.`,
        entityId: message.eventId,
        entityType: "event",
        href: `/events/${message.eventId}`,
        title: "Registration updated",
        type: "event",
        userId: record.organizerUserId,
      },
      env
    );
    return;
  }

  if (message.type === "event.reminder" || message.type === "event.started") {
    // Queue delays cap at 12 hours, so a far-off reminder arrives early.
    // Send it back until its time, and drop it if the event moved or ended.
    if (message.deliverAt && getDelaySeconds(message.deliverAt)) {
      await enqueueEventActivity(env.EVENT_ACTIVITY_QUEUE, message);
      return;
    }
    if (record.status !== "published") {
      return;
    }
    const expectedAt =
      record.startsAt.getTime() -
      (message.type === "event.reminder" ? record.checkInMinutes * 60_000 : 0);
    if (
      message.deliverAt &&
      Math.abs(Date.parse(message.deliverAt) - expectedAt) > 5 * 60_000
    ) {
      // The event was rescheduled; the newer message covers it.
      return;
    }
  }

  if (message.type === "event.reminder") {
    if (Date.now() >= record.startsAt.getTime()) {
      // Moved to start already; "Event starting" covers it.
      return;
    }
    await notifyParticipants(
      db,
      env,
      message.eventId,
      {
        body: `Check-in is open for ${record.name}. Open Active Mode at the courts to check in and see your court.`,
        entityId: message.eventId,
        entityType: "event",
        href: `/events/${message.eventId}`,
        title: "Check-in is open",
        type: "event",
      },
      // Players who already checked in don't need the nudge.
      { skipCheckedIn: true }
    );
    return;
  }

  if (message.type === "event.started") {
    await notifyParticipants(db, env, message.eventId, {
      body: `${record.name} is starting now.`,
      entityId: message.eventId,
      entityType: "event",
      href: `/events/${message.eventId}`,
      title: "Event starting",
      type: "event",
    });
    return;
  }

  if (message.type === "event.match.assigned") {
    await sendTournamentNotification({
      db,
      env,
      eventId: message.eventId,
      matchId: message.matchId,
      type: "match_ready",
    });
    return;
  }

  if (
    message.type === "event.score.confirmed" ||
    message.type === "event.score.disputed" ||
    message.type === "event.score.submitted"
  ) {
    await handleScoreActivity(db, env, record, message);
  }
};

export default {
  async queue(
    batch: MessageBatch<EventActivityMessage>,
    env: Env
  ): Promise<void> {
    for (const message of batch.messages) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- notification fan-out / queue acking; sequential by design
        await processEventActivity(message.body, env);
        message.ack();
      } catch (error) {
        console.error({
          attempts: message.attempts,
          error: error instanceof Error ? error.message : "unknown error",
          event: "queue_message_failed",
          messageId: message.id,
          queue: batch.queue,
          worker: "event-activity",
        });
        message.retry();
      }
    }
  },
};
