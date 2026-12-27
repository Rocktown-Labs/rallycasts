const ROSTER_HEADER = [
  "display_name",
  "username",
  "team_name",
  "division_name",
  "active",
  "squad_line",
  "is_sub",
  "payment_status",
  "rating",
  "created_at",
] as const;

const FORMULA_PREFIX = /^\s*[=+\-@]/u;
const LEADING_TAB_OR_CR = /^[\t\r]/u;

export const csvCell = (
  value: string | number | boolean | null | undefined
): string => {
  if (value === null || value === undefined) {
    return "";
  }
  let text = String(value);
  if (
    typeof value === "string" &&
    (FORMULA_PREFIX.test(text) || LEADING_TAB_OR_CR.test(text))
  ) {
    text = `'${text}`;
  }
  return /[,"\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export interface LeagueRosterCsvRow {
  displayName: string;
  username: string | null;
  teamName: string | null;
  divisionName: string | null;
  active: boolean;
  squadLine: string;
  isSub: boolean;
  paymentStatus: string;
  rating: number | null;
  createdAt: Date | null;
}

export const buildLeagueRosterCsv = (rows: LeagueRosterCsvRow[]): string => {
  const records = [
    ROSTER_HEADER.map(csvCell).join(","),
    ...rows.map((row) =>
      [
        row.displayName,
        row.username,
        row.teamName,
        row.divisionName,
        row.active,
        row.squadLine,
        row.isSub,
        row.paymentStatus,
        row.rating,
        row.createdAt?.toISOString() ?? null,
      ]
        .map(csvCell)
        .join(",")
    ),
  ];
  return `${records.join("\r\n")}\r\n`;
};
