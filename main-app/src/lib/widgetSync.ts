import { Platform } from "react-native";
import CalendarWidget from "../widgets/CalendarWidget";
import CompactWidget from "../widgets/CompactWidget";
import { loadWeeklyScheduleCache, normalizeTitle } from "./anilist";
import {
  ActiveShowRef,
  buildWidgetSnapshots,
  CalendarWidgetProps,
  CompactWidgetProps,
  EMPTY_CALENDAR_SNAPSHOT,
  EMPTY_COMPACT_SNAPSHOT,
  WeeklyScheduleCacheEntry,
} from "./weeklySchedule";

function pushSnapshots(
  compact: CompactWidgetProps,
  calendar: CalendarWidgetProps,
): void {
  if (Platform.OS !== "android") return;
  try {
    CompactWidget.updateSnapshot(compact);
    CalendarWidget.updateSnapshot(calendar);
  } catch {
    // Widget native module unavailable (e.g. Expo Go or unsupported runtime)
  }
}

export function refreshWidgetsFromData(
  shows: ActiveShowRef[],
  cache: Record<string, WeeklyScheduleCacheEntry>,
  nowMs?: number,
): void {
  if (Platform.OS !== "android") return;
  try {
    const { compact, calendar } = buildWidgetSnapshots(
      shows,
      cache,
      normalizeTitle,
      nowMs,
    );
    pushSnapshots(compact, calendar);
  } catch {
    // Never break foreground app rendering if widget sync fails
  }
}

export async function refreshWidgetsFromCache(
  shows: ActiveShowRef[],
  nowMs?: number,
): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    const cache = await loadWeeklyScheduleCache();
    refreshWidgetsFromData(shows, cache, nowMs);
  } catch {
    // Preserve last rendered widget snapshot on cache read errors
  }
}

export function clearWidgets(): void {
  pushSnapshots(EMPTY_COMPACT_SNAPSHOT, EMPTY_CALENDAR_SNAPSHOT);
}
