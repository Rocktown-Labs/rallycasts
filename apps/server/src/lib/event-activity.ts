export const LEAGUE_START_BLOCKED_TITLE = "League start blocked";

export type LeagueActivityMessage =
  | {
      leagueId: string;
      matchupIds: string[];
      reason?: "not_enough_players";
      sessionId: string;
      sessionNumber: number;
      type: "league.week.ready";
      weekNumber: number;
    }
  | {
      leagueId: string;
      matchupId: string;
      stage: 2 | 3;
      type: "league.matchup.reminder";
    }
  | {
      leagueId: string;
      type: "league.start.blocked";
    }
  | {
      leagueId: string;
      type: "league.season.completed";
    };

export type EventActivityMessage =
  | LeagueActivityMessage
  | {
      eventId: string;
      type: "event.registration.updated";
      userId: string;
    }
  | {
      eventId: string;
      matchId: string;
      type: "event.match.assigned";
    }
  | {
      deliverAt?: string;
      eventId: string;
      type: "event.reminder" | "event.started";
    }
  | {
      eventId: string;
      matchId: string;
      type: "event.score.confirmed" | "event.score.disputed";
    }
  | {
      eventId: string;
      matchId: string;
      submissionId: string;
      submittedByUserId: string;
      type: "event.score.submitted";
    };

const MAX_DELAY_SECONDS = 43_200;

export const getDelaySeconds = (deliverAt?: string) => {
  if (!deliverAt) {
    return;
  }

  const delaySeconds = Math.floor(
    (new Date(deliverAt).getTime() - Date.now()) / 1000
  );

  if (delaySeconds <= 0) {
    return;
  }

  return Math.min(delaySeconds, MAX_DELAY_SECONDS);
};

export const enqueueEventActivity = (
  queue: Queue<EventActivityMessage> | undefined,
  message: EventActivityMessage
) => {
  if (!queue) {
    return Promise.resolve();
  }

  let deliverAt: string | undefined;
  if ("deliverAt" in message) {
    ({ deliverAt } = message);
  }
  const delaySeconds = getDelaySeconds(deliverAt);

  return queue.send(message, delaySeconds ? { delaySeconds } : undefined);
};
