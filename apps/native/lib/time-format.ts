/**
 * Times follow the viewer's clock: "6:30 PM" on a 12-hour clock, "18:30" on
 * a 24-hour one. The phone's 24-hour setting decides, then its language.
 */

let deviceClock: boolean | undefined;

const phoneSetting = (): boolean | null => {
  try {
    // Loaded lazily so plain unit tests run without the native module.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const localization = require("expo-localization") as typeof import("expo-localization");
    return localization.getCalendars()[0]?.uses24hourClock ?? null;
  } catch {
    return null;
  }
};

export const uses24HourClock = () => {
  if (deviceClock === undefined) {
    const { hourCycle } = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
    }).resolvedOptions();
    deviceClock = phoneSetting() ?? (hourCycle === "h23" || hourCycle === "h24");
  }
  return deviceClock;
};

interface ClockOptions {
  hour24?: boolean;
  timeZone?: string;
}

const clock = ({ hour24 = uses24HourClock(), timeZone }: ClockOptions) => ({
  hour: "numeric" as const,
  hourCycle: hour24 ? ("h23" as const) : ("h12" as const),
  minute: "2-digit" as const,
  ...(timeZone ? { timeZone } : {}),
});

const toDate = (value: Date | number | string) =>
  value instanceof Date ? value : new Date(value);

/** "6:30 PM" or "18:30". */
export const formatTimeOfDay = (
  value: Date | number | string,
  options: ClockOptions = {}
) => new Intl.DateTimeFormat("en-US", clock(options)).format(toDate(value));

/** "Sat, Jan 4, 6:30 PM" or "Sat, Jan 4, 18:30". */
export const formatDateAndTime = (
  value: Date | number | string,
  options: ClockOptions & {
    month?: "long" | "short";
    weekday?: boolean;
    year?: boolean;
  } = {}
) =>
  new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: options.month ?? "short",
    ...(options.weekday === false ? {} : { weekday: "short" as const }),
    ...(options.year ? { year: "numeric" as const } : {}),
    ...clock(options),
  }).format(toDate(value));

/** A stored "HH:MM" wall-clock time ("18:30") in the viewer's style. */
export const formatClockTime = (
  value: string | null | undefined,
  options: Pick<ClockOptions, "hour24"> = {}
) => {
  const match = /^(?<hh>\d{1,2}):(?<mm>\d{2})$/u.exec(value?.trim() ?? "");
  const hours = Number(match?.groups?.hh);
  const minutes = Number(match?.groups?.mm);
  if (!match || hours > 23 || minutes > 59) {
    return null;
  }
  return formatTimeOfDay(Date.UTC(2000, 0, 1, hours, minutes), {
    ...options,
    timeZone: "UTC",
  });
};

/** One hour on a busy chart: "6 PM" or "18:00". */
export const formatHourLabel = (
  hour: number,
  { hour24 = uses24HourClock() }: Pick<ClockOptions, "hour24"> = {}
) => {
  if (hour24) {
    return `${String(hour).padStart(2, "0")}:00`;
  }
  return `${hour % 12 === 0 ? 12 : hour % 12} ${hour >= 12 ? "PM" : "AM"}`;
};
