export type WeeklyScheduleStatus =
  | "RELEASING"
  | "FINISHED"
  | "HIATUS"
  | "NOT_YET_RELEASED"
  | "CANCELLED"
  | "NOT_FOUND";

export interface WeeklyScheduleCacheEntry {
  anilistId: number | null;
  status: WeeklyScheduleStatus;
  totalEpisodes: number | null;
  nextEpisode: number | null;
  nextAiringAt: number | null; // Unix seconds
  lastAiringAt: number | null; // Unix seconds (timezone-agnostic slot fallback)
  wasAiring: boolean;
  checkedAt: number; // Unix ms
}

export interface ActiveShowRef {
  id: string;
  show_name: string;
  latest_episode?: number;
  total_episodes?: number | string | null;
  updated_at?: string;
}

export interface WeeklyReleaseItem {
  showId: string;
  showName: string; // ALWAYS verbatim activeShows.show_name (Zero Display Renaming)
  episodeLabel: string;
  timeLabel: string;
  timeMinutes: number; // 0..1439 (local)
  isAiredToday: boolean;
  isSeasonEnded: boolean;
  isEstimatedOffline: boolean;
}

export interface WeeklyDayGroup {
  dayOfWeek: number; // 0 (Sun)..6 (Sat)
  offset: number; // 0 (Today)..6
  headerLabel: string; // "Today · Thu", "Tomorrow · Fri", "Saturday", ...
  isToday: boolean;
  items: WeeklyReleaseItem[];
}

export interface ShowScheduleInfo {
  nextEpisodeLabel: string;
  releaseTimeLabel: string;
  dayLabel: string | null;
  isAiredToday: boolean;
  isSeasonEnded: boolean;
  isEstimatedOffline: boolean;
  status: WeeklyScheduleStatus | null;
}

export interface WatchlistScheduleResult<T extends ActiveShowRef> {
  dayGroups: WeeklyDayGroup[];
  unscheduledShows: T[];
  scheduleByShowId: Record<string, ShowScheduleInfo>;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
const WEEK_SECONDS = 7 * 24 * 60 * 60;
const POST_AIRING_BUFFER_SECONDS = 300; // 5 minutes

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FULL_WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function parseTotalEpisodes(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === "string" ? parseInt(value, 10) : value;
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Determines whether a cached schedule entry needs to be fetched or refreshed.
 * Finished/cancelled shows are permanently cached and never re-queried.
 */
export function needsScheduleFetch(
  entry: WeeklyScheduleCacheEntry | undefined,
  nowMs: number,
  forceRefresh = false,
): boolean {
  if (!entry) return true;
  if (entry.status === "FINISHED" || entry.status === "CANCELLED") {
    return false;
  }
  if (forceRefresh) return true;

  if (entry.status === "RELEASING") {
    if (entry.nextAiringAt !== null) {
      return Math.floor(nowMs / 1000) >= entry.nextAiringAt + POST_AIRING_BUFFER_SECONDS;
    }
    return nowMs - entry.checkedAt >= ONE_DAY_MS;
  }

  // HIATUS, NOT_YET_RELEASED, NOT_FOUND
  return nowMs - entry.checkedAt >= SEVEN_DAYS_MS;
}

/**
 * Deterministic 12-hour local time formatter (e.g. "10:00 PM", "9:05 AM").
 */
export function formatReleaseTime(date: Date): string {
  const hours24 = date.getHours();
  const minutes = date.getMinutes();
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  const minsStr = minutes < 10 ? `0${minutes}` : `${minutes}`;
  return `${hours12}:${minsStr} ${period}`;
}

/**
 * Returns local calendar date key ("YYYY-MM-DD") for midnight rollover detection.
 */
export function getLocalDayKey(nowMs: number): string {
  const d = new Date(nowMs);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getHeaderLabel(dayOfWeek: number, offset: number): string {
  if (offset === 0) return `Today · ${SHORT_WEEKDAYS[dayOfWeek]}`;
  if (offset === 1) return `Tomorrow · ${SHORT_WEEKDAYS[dayOfWeek]}`;
  return FULL_WEEKDAYS[dayOfWeek];
}

function resolveScheduledItem(
  show: ActiveShowRef,
  entry: WeeklyScheduleCacheEntry,
  todayDay: number,
  todayMidnightMs: number,
  nowSeconds: number,
  nowMinutes: number,
): { offset: number; dayOfWeek: number; item: WeeklyReleaseItem } | null {
  if (entry.status === "RELEASING" && entry.nextAiringAt !== null) {
    let effectiveAiringAt = entry.nextAiringAt;
    let ep = entry.nextEpisode;
    let isEstimatedOffline = false;
    let rolledPastTotal = false;

    if (nowSeconds >= entry.nextAiringAt) {
      const weeksPassed =
        Math.floor((nowSeconds - entry.nextAiringAt) / WEEK_SECONDS) + 1;
      effectiveAiringAt = entry.nextAiringAt + weeksPassed * WEEK_SECONDS;
      if (ep !== null) {
        ep = ep + weeksPassed;
      }
      isEstimatedOffline = true;

      const totalEps = entry.totalEpisodes ?? parseTotalEpisodes(show.total_episodes);
      if (totalEps !== null && totalEps > 0 && ep !== null && ep > totalEps) {
        rolledPastTotal = true;
      }
    }

    if (rolledPastTotal) {
      const slotSeconds = entry.lastAiringAt ?? entry.nextAiringAt;
      const slotDate = new Date(slotSeconds * 1000);
      const dayOfWeek = slotDate.getDay();
      const offset = (dayOfWeek - todayDay + 7) % 7;
      const timeMinutes = slotDate.getHours() * 60 + slotDate.getMinutes();

      return {
        offset,
        dayOfWeek,
        item: {
          showId: show.id,
          showName: show.show_name,
          episodeLabel: "—",
          timeLabel: "Season Ended",
          timeMinutes,
          isAiredToday: false,
          isSeasonEnded: true,
          isEstimatedOffline: true,
        },
      };
    }

    const airDate = new Date(effectiveAiringAt * 1000);
    const airMidnightMs = new Date(
      airDate.getFullYear(),
      airDate.getMonth(),
      airDate.getDate(),
    ).getTime();
    const daysUntil = Math.round((airMidnightMs - todayMidnightMs) / ONE_DAY_MS);
    const dayOfWeek = airDate.getDay();
    const offset = (dayOfWeek - todayDay + 7) % 7;
    const timeMinutes = airDate.getHours() * 60 + airDate.getMinutes();

    let isAiredToday = false;
    let episodeLabel = ep !== null ? `Ep ${ep}` : "Upcoming";

    if (
      offset === 0 &&
      daysUntil === 7 &&
      ep !== null &&
      ep > 1 &&
      timeMinutes <= nowMinutes
    ) {
      isAiredToday = true;
      episodeLabel = `Ep ${ep - 1} · Aired`;
    } else if (daysUntil >= 7 && ep !== null) {
      episodeLabel = `Ep ${ep} · ${MONTHS[airDate.getMonth()]} ${airDate.getDate()}`;
    }

    return {
      offset,
      dayOfWeek,
      item: {
        showId: show.id,
        showName: show.show_name,
        episodeLabel,
        timeLabel: formatReleaseTime(airDate),
        timeMinutes,
        isAiredToday,
        isSeasonEnded: false,
        isEstimatedOffline,
      },
    };
  }

  if (
    entry.wasAiring === true &&
    (entry.status === "FINISHED" || entry.nextAiringAt === null) &&
    entry.lastAiringAt !== null
  ) {
    const slotDate = new Date(entry.lastAiringAt * 1000);
    const dayOfWeek = slotDate.getDay();
    const offset = (dayOfWeek - todayDay + 7) % 7;
    const timeMinutes = slotDate.getHours() * 60 + slotDate.getMinutes();

    return {
      offset,
      dayOfWeek,
      item: {
        showId: show.id,
        showName: show.show_name,
        episodeLabel: "—",
        timeLabel: "Season Ended",
        timeMinutes,
        isAiredToday: false,
        isSeasonEnded: true,
        isEstimatedOffline: false,
      },
    };
  }

  return null;
}

/**
 * Derives full watchlist schedule data:
 * - dayGroups: Today (offset 0) through +6 days, empty days hidden, sorted chronologically
 * - unscheduledShows: remaining active shows (binge, finished, hiatus, unmatched, uncached)
 * - scheduleByShowId: unified Next Episode & Release Time lookup for both Weekly and All Shows views
 */
export function deriveWatchlistSchedule<T extends ActiveShowRef>(
  shows: T[],
  cache: Record<string, WeeklyScheduleCacheEntry>,
  normalizeKey: (title: string) => string,
  nowMs: number = Date.now(),
): WatchlistScheduleResult<T> {
  const nowDate = new Date(nowMs);
  const nowSeconds = Math.floor(nowMs / 1000);
  const todayDay = nowDate.getDay();
  const todayMidnightMs = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
  ).getTime();
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();

  const buckets: WeeklyReleaseItem[][] = [[], [], [], [], [], [], []];
  const scheduledIds = new Set<string>();
  const seenKeys = new Set<string>();
  const unscheduledShows: T[] = [];
  const scheduleByShowId: Record<string, ShowScheduleInfo> = {};

  for (const show of shows) {
    if (!show?.id || !show.show_name) continue;
    const normKey = normalizeKey(show.show_name);
    const entry = normKey ? cache[normKey] : undefined;

    const resolved = entry
      ? resolveScheduledItem(
          show,
          entry,
          todayDay,
          todayMidnightMs,
          nowSeconds,
          nowMinutes,
        )
      : null;

    if (resolved && entry) {
      scheduleByShowId[show.id] = {
        nextEpisodeLabel: resolved.item.episodeLabel,
        releaseTimeLabel: resolved.item.timeLabel,
        dayLabel: getHeaderLabel(resolved.dayOfWeek, resolved.offset),
        isAiredToday: resolved.item.isAiredToday,
        isSeasonEnded: resolved.item.isSeasonEnded,
        isEstimatedOffline: resolved.item.isEstimatedOffline,
        status: entry.status,
      };

      if (!scheduledIds.has(show.id) && normKey && !seenKeys.has(normKey)) {
        scheduledIds.add(show.id);
        seenKeys.add(normKey);
        buckets[resolved.offset].push(resolved.item);
        continue;
      }
    } else {
      const isFinished = entry?.status === "FINISHED";
      scheduleByShowId[show.id] = {
        nextEpisodeLabel: "—",
        releaseTimeLabel: isFinished ? "Season Ended" : "—",
        dayLabel: null,
        isAiredToday: false,
        isSeasonEnded: isFinished,
        isEstimatedOffline: false,
        status: entry?.status ?? null,
      };
    }

    unscheduledShows.push(show);
  }

  const dayGroups: WeeklyDayGroup[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const items = buckets[offset];
    if (items.length === 0) continue;

    items.sort(
      (a, b) => a.timeMinutes - b.timeMinutes || a.showName.localeCompare(b.showName),
    );

    const dayOfWeek = (todayDay + offset) % 7;
    dayGroups.push({
      dayOfWeek,
      offset,
      headerLabel: getHeaderLabel(dayOfWeek, offset),
      isToday: offset === 0,
      items,
    });
  }

  unscheduledShows.sort((a, b) => {
    const timeA = a.updated_at ? new Date(a.updated_at).getTime() : 0;
    const timeB = b.updated_at ? new Date(b.updated_at).getTime() : 0;
    return timeB - timeA;
  });

  return { dayGroups, unscheduledShows, scheduleByShowId };
}

/**
 * Derives day-grouped weekly release rows from activeShows + local schedule cache.
 * Groups start from Today (offset 0) through +6 days, hiding empty days.
 */
export function buildWeeklyReleaseGroups(
  shows: ActiveShowRef[],
  cache: Record<string, WeeklyScheduleCacheEntry>,
  normalizeKey: (title: string) => string,
  nowMs: number = Date.now(),
): WeeklyDayGroup[] {
  return deriveWatchlistSchedule(shows, cache, normalizeKey, nowMs).dayGroups;
}
