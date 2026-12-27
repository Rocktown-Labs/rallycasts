export interface LeagueCalendarInput {
  league: {
    id: string;
    name: string;
    locationLabel: string;
    timeZone: string | null;
    roundsPerNight: number;
    roundDurationMinutes: number;
  };
  sessions: {
    id: string;
    weekNumber: number;
    sessionNumber: number;
    title: string | null;
    scheduledAt: Date;
    status: string;
  }[];
  now: Date;
  origin: string;
  inviteCode?: string | null;
}

const escapeIcsText = (value: string): string =>
  value
    .replaceAll("\\", "\\\\")
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .replaceAll("\n", "\\n")
    .replaceAll(";", "\\;")
    .replaceAll(",", "\\,");

const foldIcsLine = (line: string): string => {
  const encoder = new TextEncoder();
  const folded: string[] = [];
  let current = "";
  let octets = 0;

  for (const character of line) {
    const characterOctets = encoder.encode(character).byteLength;
    if (octets + characterOctets > 75) {
      folded.push(current);
      current = ` ${character}`;
      octets = 1 + characterOctets;
    } else {
      current += character;
      octets += characterOctets;
    }
  }
  folded.push(current);
  return folded.join("\r\n");
};

const formatIcsUtc = (date: Date): string =>
  date
    .toISOString()
    .replaceAll("-", "")
    .replaceAll(":", "")
    .replace(/\.\d{3}/u, "");

const truncateCodePoints = (value: string, maxLength: number): string =>
  [...value].slice(0, maxLength).join("");

export const buildLeagueCalendarIcs = (args: LeagueCalendarInput): string => {
  const { league, now, origin } = args;
  const timeZone = league.timeZone ?? "UTC";
  const webOrigin = origin.replace(/\/+$/u, "");
  const leagueUrl = `${webOrigin}/leagues/${encodeURIComponent(league.id)}${
    args.inviteCode ? `?code=${encodeURIComponent(args.inviteCode)}` : ""
  }`;
  const durationMinutes = Math.max(
    60,
    league.roundsPerNight * league.roundDurationMinutes
  );
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//RallyCasts//Leagues//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(league.name)}`,
    `X-WR-TIMEZONE:${escapeIcsText(timeZone)}`,
  ];

  for (const session of args.sessions) {
    if (session.status === "cancelled") {
      continue;
    }
    const sessionLabel = `Week ${session.weekNumber} · Session ${session.sessionNumber}`;
    const title = session.title?.trim();
    const summary = truncateCodePoints(
      `${league.name} — ${sessionLabel}${title ? ` · ${title}` : ""}`,
      200
    );
    const endsAt = new Date(
      session.scheduledAt.getTime() + durationMinutes * 60_000
    );
    lines.push(
      "BEGIN:VEVENT",
      `UID:${session.id}@rallycasts.com`,
      `DTSTAMP:${formatIcsUtc(now)}`,
      `DTSTART:${formatIcsUtc(session.scheduledAt)}`,
      `DTEND:${formatIcsUtc(endsAt)}`,
      `SUMMARY:${escapeIcsText(summary)}`,
      `DESCRIPTION:${escapeIcsText(`${sessionLabel} (${timeZone}). ${leagueUrl}`)}`,
      `LOCATION:${escapeIcsText(league.locationLabel)}`,
      "STATUS:CONFIRMED",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
};
