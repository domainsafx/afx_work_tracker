export const APP_TIMEZONE = "Asia/Kolkata";

export interface ISTDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: string;
  dateKey: string; // YYYY-MM-DD in IST
}

const istPartsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: APP_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
  weekday: "short",
});

/**
 * Extracts calendar and clock components in Asia/Kolkata (IST) for any Date or ISO timestamp.
 */
export function getISTDateParts(input: Date | string | number = new Date()): ISTDateParts {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date passed to getISTDateParts: ${String(input)}`);
  }

  const parts = istPartsFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }

  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  // Intl hour12:false can emit "24" at midnight in some ICU builds
  const rawHour = Number(map.hour);
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const weekday = map.weekday ?? "";

  const dateKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  return { year, month, day, hour, minute, second, weekday, dateKey };
}

/**
 * Converts any UTC Date or timestamp string to its YYYY-MM-DD calendar date in IST.
 */
export function getISTDateKey(input: Date | string | number = new Date()): string {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }
  return getISTDateParts(input).dateKey;
}

/**
 * Returns today's YYYY-MM-DD calendar date in Asia/Kolkata (IST).
 */
export function getISTTodayDateKey(now: Date = new Date()): string {
  return getISTDateKey(now);
}

/**
 * Adds or subtracts whole calendar days from a YYYY-MM-DD date key safely.
 */
export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(utc.getUTCFullYear()).padStart(4, "0");
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns yesterday's YYYY-MM-DD calendar date in Asia/Kolkata (IST).
 */
export function getISTYesterdayDateKey(now: Date = new Date()): string {
  return addDaysToDateKey(getISTTodayDateKey(now), -1);
}

/**
 * Converts a YYYY-MM-DD date key (or Date via IST conversion) into a canonical
 * UTC midnight Date representing that business calendar date, compatible with
 * existing WorkLog/Holiday/LeaveRequest MongoDB indexes (`{ employee: 1, date: 1 }`).
 */
export function parseDateKeyToCanonicalDate(input: Date | string = new Date()): Date {
  const dateKey = getISTDateKey(input);
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0));
}

/**
 * Returns canonical date range [start, endExclusive) for querying calendar-date fields.
 */
export function getCanonicalDateBounds(input: Date | string = new Date()) {
  const start = parseDateKeyToCanonicalDate(input);
  const endExclusive = new Date(start.getTime());
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  return { dateKey: getISTDateKey(input), start, endExclusive };
}

/**
 * Converts an IST calendar date (YYYY-MM-DD or Date) into exact UTC start/end
 * boundaries for querying real-world UTC timestamps (`loginAt`, `submittedAt`, `createdAt`).
 * IST is UTC+05:30 (330 minutes), so 00:00:00.000 IST = 18:30:00.000Z of the prior UTC day.
 */
export function getISTDayBoundsInUTC(input: Date | string = new Date()) {
  const dateKey = getISTDateKey(input);
  const [y, m, d] = dateKey.split("-").map(Number);
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const startUtc = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS);
  const endUtcExclusive = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
  const endUtcInclusive = new Date(endUtcExclusive.getTime() - 1);
  return {
    dateKey,
    startUtc,
    endUtcInclusive,
    endUtcExclusive,
  };
}

/**
 * Checks whether a given IST calendar date (YYYY-MM-DD) has completely closed
 * as of `now`. Automatic leave marking must only run when true.
 */
export function isISTDayClosed(dateKey: string, now: Date = new Date()): boolean {
  const { endUtcExclusive } = getISTDayBoundsInUTC(dateKey);
  return now.getTime() >= endUtcExclusive.getTime();
}

/**
 * Checks whether the given YYYY-MM-DD calendar date falls on a Sunday (company non-working day).
 */
export function isSundayDateKey(dateKey: string): boolean {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 0;
}

/**
 * Formats any UTC timestamp or canonical date in Asia/Kolkata (IST) for display.
 */
export function formatISTDate(
  date: Date | string,
  options?: Intl.DateTimeFormatOptions
): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: APP_TIMEZONE,
    ...options,
  }).format(new Date(date));
}

/**
 * Formats any UTC timestamp in Asia/Kolkata (IST) with date and clock time.
 */
export function formatISTDateTime(
  date: Date | string,
  options?: Intl.DateTimeFormatOptions
): string {
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: APP_TIMEZONE,
    ...options,
  }).format(new Date(date));
}

/**
 * Formats clock time in IST (e.g., "07:45 PM IST").
 */
export function formatISTTime(date: Date | string): string {
  return `${new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: APP_TIMEZONE,
  }).format(new Date(date))} IST`;
}

/**
 * Formats a YYYY-MM-DD date key nicely without timezone shift (e.g. "Friday, 5 December 2026").
 */
export function formatDateKeyLong(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: APP_TIMEZONE,
  }).format(new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0)));
}
