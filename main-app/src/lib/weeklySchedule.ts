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

export interface WatchlistSchedule {
  dayGroups: WeeklyDayGroup[];
  unscheduledShows: ActiveShowRef[];
}

export interface WidgetRowItem {
  id: string;
  title: string; // ALWAYS verbatim show.show_name (Zero Display Renaming)
  subtitle: string;
  tone: "default" | "aired" | "muted";
}

export interface CalendarWidgetSection {
  key: string;
  title: string;
  countLabel: string;
  isToday: boolean;
  rows: WidgetRowItem[];
  moreCount: number;
}

export interface CompactWidgetProps {
  headerTitle: string;
  badgeLabel: string;
  rows: WidgetRowItem[];
  moreCount: number;
  emptyMessage: string;
}

export interface CalendarWidgetProps {
  headerTitle: string;
  subtitleLabel: string;
  sections: CalendarWidgetSection[];
  emptyMessage: string;
}

export const EMPTY_COMPACT_SNAPSHOT: CompactWidgetProps = {
  headerTitle: "Watching",
  badgeLabel: "0 Active",
  rows: [],
  moreCount: 0,
  emptyMessage: "No active series",
};

export const EMPTY_CALENDAR_SNAPSHOT: CalendarWidgetProps = {
  headerTitle: "Ray Brook",
  subtitleLabel: "4-Day & Active",
  sections: [],
  emptyMessage: "No active series",
};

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

const MAX_COMPACT_ROWS = 3;
const MAX_OTHER_ACTIVE_ROWS = 15;
const WIDGET_WINDOW_DAYS = 4;

function toPositiveNumber(value: number | string | null | undefined): number {
  const num = typeof value === "number" ? value : value != null ? Number(value) : NaN;
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function parseUpdatedAtMs(value?: string): number {
  if (!value) return -Infinity;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : -Infinity;
}

function sortByUpdatedAtDesc(shows: ActiveShowRef[]): ActiveShowRef[] {
  return [...shows].sort((a, b) => {
    const aMs = parseUpdatedAtMs(a.updated_at);
    const bMs = parseUpdatedAtMs(b.updated_at);
    if (aMs === bMs) return 0;
    if (aMs === -Infinity) return 1;
    if (bMs === -Infinity) return -1;
    return bMs - aMs;
  });
}

/**
 * Derives day-grouped weekly release rows and unscheduled active shows
 * from activeShows + local schedule cache.
 */
export function deriveWatchlistSchedule(
  shows: ActiveShowRef[],
  cache: Record<string, WeeklyScheduleCacheEntry>,
  normalizeKey: (title: string) => string,
  nowMs: number = Date.now(),
): WatchlistSchedule {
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
  const unscheduledShows: ActiveShowRef[] = [];
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();

  for (const show of shows) {
    if (!show?.id || !show.show_name) continue;
    const normKey = normalizeKey(show.show_name);
    if (!normKey || seenIds.has(show.id) || seenKeys.has(normKey)) continue;
    seenIds.add(show.id);
    seenKeys.add(normKey);

    const entry = cache[normKey];
    if (!entry) {
      unscheduledShows.push(show);
      continue;
    }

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

        const totalEps =
          toPositiveNumber(entry.totalEpisodes) ||
          toPositiveNumber(show.total_episodes) ||
          null;
        if (totalEps !== null && ep !== null && ep > totalEps) {
          rolledPastTotal = true;
        }
      }

      if (rolledPastTotal) {
        const slotSeconds = entry.lastAiringAt ?? entry.nextAiringAt;
        const slotDate = new Date(slotSeconds * 1000);
        const offset = (slotDate.getDay() - todayDay + 7) % 7;
        const timeMinutes = slotDate.getHours() * 60 + slotDate.getMinutes();

        buckets[offset].push({
          showId: show.id,
          showName: show.show_name,
          episodeLabel: "Season Ended",
          timeLabel: formatReleaseTime(slotDate),
          timeMinutes,
          isAiredToday: false,
          isSeasonEnded: true,
          isEstimatedOffline: true,
        });
        continue;
      }

      const airDate = new Date(effectiveAiringAt * 1000);
      const airMidnightMs = new Date(
        airDate.getFullYear(),
        airDate.getMonth(),
        airDate.getDate(),
      ).getTime();
      const daysUntil = Math.round((airMidnightMs - todayMidnightMs) / ONE_DAY_MS);
      const offset = (airDate.getDay() - todayDay + 7) % 7;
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

      buckets[offset].push({
        showId: show.id,
        showName: show.show_name,
        episodeLabel,
        timeLabel: formatReleaseTime(airDate),
        timeMinutes,
        isAiredToday,
        isSeasonEnded: false,
        isEstimatedOffline,
      });
      continue;
    }

    if (
      entry.wasAiring === true &&
      (entry.status === "FINISHED" || entry.nextAiringAt === null) &&
      entry.lastAiringAt !== null
    ) {
      const slotDate = new Date(entry.lastAiringAt * 1000);
      const offset = (slotDate.getDay() - todayDay + 7) % 7;
      const timeMinutes = slotDate.getHours() * 60 + slotDate.getMinutes();

      buckets[offset].push({
        showId: show.id,
        showName: show.show_name,
        episodeLabel: "Season Ended",
        timeLabel: formatReleaseTime(slotDate),
        timeMinutes,
        isAiredToday: false,
        isSeasonEnded: true,
        isEstimatedOffline: false,
      });
      continue;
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

  return {
    dayGroups,
    unscheduledShows: sortByUpdatedAtDesc(unscheduledShows),
  };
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

/**
 * Builds JSON-serializable snapshots for the 2×2 Compact and 4×4 Calendar Android widgets.
 */
export function buildWidgetSnapshots(
  shows: ActiveShowRef[],
  cache: Record<string, WeeklyScheduleCacheEntry>,
  normalizeKey: (title: string) => string,
  nowMs: number = Date.now(),
): { compact: CompactWidgetProps; calendar: CalendarWidgetProps } {
  const { dayGroups, unscheduledShows } = deriveWatchlistSchedule(
    shows,
    cache,
    normalizeKey,
    nowMs,
  );

  const showsById = new Map<string, ActiveShowRef>();
  for (const show of shows) {
    if (show?.id && show.show_name && !showsById.has(show.id)) {
      showsById.set(show.id, show);
    }
  }

  const seasonEndedShows: ActiveShowRef[] = [];
  for (const group of dayGroups) {
    for (const item of group.items) {
      if (item.isSeasonEnded) {
        const ref = showsById.get(item.showId);
        if (ref) seasonEndedShows.push(ref);
      }
    }
  }

  const seenOtherIds = new Set<string>();
  const seenOtherKeys = new Set<string>();
  const otherActiveUnsorted: ActiveShowRef[] = [];
  for (const show of [...unscheduledShows, ...seasonEndedShows]) {
    if (!show?.id || !show.show_name) continue;
    const normKey = normalizeKey(show.show_name);
    if (!normKey || seenOtherIds.has(show.id) || seenOtherKeys.has(normKey)) continue;
    seenOtherIds.add(show.id);
    seenOtherKeys.add(normKey);
    otherActiveUnsorted.push(show);
  }
  const otherActiveShows = sortByUpdatedAtDesc(otherActiveUnsorted);

  const otherActiveRows: WidgetRowItem[] = otherActiveShows.map((show) => {
    const ep =
      typeof show.latest_episode === "number" && Number.isFinite(show.latest_episode)
        ? show.latest_episode
        : 0;
    const total =
      toPositiveNumber(show.total_episodes) ||
      toPositiveNumber(cache[normalizeKey(show.show_name)]?.totalEpisodes);
    const subtitle =
      ep > 0 && total > 0 ? `Ep ${ep} / ${total}` : ep > 0 ? `Ep ${ep}` : "Watching";
    return {
      id: show.id,
      title: show.show_name,
      subtitle,
      tone: "muted",
    };
  });

  const airingGroups4Day: {
    offset: number;
    dayOfWeek: number;
    headerLabel: string;
    items: WeeklyReleaseItem[];
    rows: WidgetRowItem[];
  }[] = [];

  for (const group of dayGroups) {
    if (group.offset < 0 || group.offset >= WIDGET_WINDOW_DAYS) continue;
    const airingItems = group.items.filter((item) => !item.isSeasonEnded);
    if (airingItems.length === 0) continue;
    airingGroups4Day.push({
      offset: group.offset,
      dayOfWeek: group.dayOfWeek,
      headerLabel: group.headerLabel,
      items: airingItems,
      rows: airingItems.map((item) => ({
        id: item.showId,
        title: item.showName,
        subtitle: `${item.episodeLabel} · ${item.timeLabel}`,
        tone: item.isAiredToday ? "aired" : "default",
      })),
    });
  }

  const todayGroup = airingGroups4Day.find((g) => g.offset === 0);
  const upcomingGroups = airingGroups4Day.filter((g) => g.offset > 0);

  // 4×4 Calendar Widget
  let calendar: CalendarWidgetProps = EMPTY_CALENDAR_SNAPSHOT;
  if (airingGroups4Day.length > 0 || otherActiveRows.length > 0) {
    const sections: CalendarWidgetSection[] = [];
    if (todayGroup) {
      sections.push({
        key: "day-0",
        title: todayGroup.headerLabel,
        countLabel: String(todayGroup.rows.length),
        isToday: true,
        rows: todayGroup.rows,
        moreCount: 0,
      });
    }
    if (otherActiveRows.length > 0) {
      sections.push({
        key: "other-active",
        title: "Other Active",
        countLabel: String(otherActiveRows.length),
        isToday: false,
        rows: otherActiveRows.slice(0, MAX_OTHER_ACTIVE_ROWS),
        moreCount: Math.max(0, otherActiveRows.length - MAX_OTHER_ACTIVE_ROWS),
      });
    }
    for (const group of upcomingGroups) {
      sections.push({
        key: `day-${group.offset}`,
        title: group.headerLabel,
        countLabel: String(group.rows.length),
        isToday: false,
        rows: group.rows,
        moreCount: 0,
      });
    }

    const totalAiring = airingGroups4Day.reduce((sum, g) => sum + g.rows.length, 0);
    const totalSeries = totalAiring + otherActiveRows.length;
    calendar = {
      headerTitle: "Ray Brook",
      subtitleLabel: `4-Day & Active · ${totalSeries} series`,
      sections,
      emptyMessage: EMPTY_CALENDAR_SNAPSHOT.emptyMessage,
    };
  }

  // 2×2 Compact Widget
  const todayRows = todayGroup?.rows ?? [];
  const upcomingCompactRows: WidgetRowItem[] = upcomingGroups.flatMap((group) =>
    group.items.map((item) => ({
      id: item.showId,
      title: item.showName,
      subtitle: `${SHORT_WEEKDAYS[group.dayOfWeek]} · ${item.episodeLabel} · ${item.timeLabel}`,
      tone: item.isAiredToday ? "aired" : "default",
    })),
  );

  const compactPool = [...todayRows, ...otherActiveRows, ...upcomingCompactRows];
  let compact: CompactWidgetProps = EMPTY_COMPACT_SNAPSHOT;
  if (compactPool.length > 0) {
    let headerTitle: string;
    let badgeLabel: string;
    if (todayGroup && todayRows.length > 0) {
      headerTitle = todayGroup.headerLabel;
      badgeLabel = `${todayRows.length} Today`;
    } else if (otherActiveRows.length > 0) {
      headerTitle = "Watching";
      badgeLabel = `${otherActiveRows.length} Active`;
    } else {
      headerTitle = "Up Next";
      badgeLabel = `${upcomingCompactRows.length} Soon`;
    }

    compact = {
      headerTitle,
      badgeLabel,
      rows: compactPool.slice(0, MAX_COMPACT_ROWS),
      moreCount: Math.max(0, compactPool.length - MAX_COMPACT_ROWS),
      emptyMessage: EMPTY_COMPACT_SNAPSHOT.emptyMessage,
    };
  }

  return { compact, calendar };
}
