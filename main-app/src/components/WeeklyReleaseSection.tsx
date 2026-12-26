import { Feather, Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import {
  loadWeeklyScheduleCache,
  normalizeTitle,
  syncWeeklySchedules,
} from "../lib/anilist";
import {
  ActiveShowRef,
  buildWeeklyReleaseGroups,
  WeeklyScheduleCacheEntry,
} from "../lib/weeklySchedule";
import { refreshWidgetsFromData } from "../lib/widgetSync";
import { LoadingSpinner } from "./LoadingSpinner";

interface WeeklyReleaseSectionProps {
  activeShows: ActiveShowRef[];
  refreshNonce: number;
  dayKey: string;
  isDark: boolean;
  primaryColor: string;
  iconMuted: string;
}

export function WeeklyReleaseSection({
  activeShows,
  refreshNonce,
  dayKey,
  primaryColor,
  iconMuted,
}: WeeklyReleaseSectionProps) {
  const router = useRouter();
  const [scheduleCache, setScheduleCache] = useState<
    Record<string, WeeklyScheduleCacheEntry>
  >({});
  const [isHydrated, setIsHydrated] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const lastRefreshNonceRef = useRef(refreshNonce);
  const activeShowsRef = useRef(activeShows);

  useEffect(() => {
    activeShowsRef.current = activeShows;
  }, [activeShows]);

  // Hydrate cached schedules immediately for instant offline-first render
  useEffect(() => {
    let cancelled = false;
    loadWeeklyScheduleCache().then((cached) => {
      if (cancelled) return;
      setScheduleCache(cached);
      setIsHydrated(true);
      if (activeShowsRef.current.length > 0) {
        refreshWidgetsFromData(activeShowsRef.current, cached);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reactively sync when activeShows, local calendar day, or pull-to-refresh changes
  useEffect(() => {
    let cancelled = false;
    const forceRefresh = refreshNonce !== lastRefreshNonceRef.current;
    lastRefreshNonceRef.current = refreshNonce;

    setNowMs(Date.now());

    if (!activeShows || activeShows.length === 0) {
      setIsSyncing(false);
      setIsOffline(false);
      return;
    }

    setIsSyncing(true);
    syncWeeklySchedules(activeShows, { forceRefresh })
      .then((res) => {
        if (cancelled) return;
        setScheduleCache(res.cache);
        setIsOffline(res.isOffline);
        setNowMs(Date.now());
        refreshWidgetsFromData(activeShows, res.cache);
      })
      .catch(() => {
        // Keep previously hydrated cache on unexpected errors
      })
      .finally(() => {
        if (!cancelled) {
          setIsSyncing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeShows, dayKey, refreshNonce]);

  const dayGroups = buildWeeklyReleaseGroups(
    activeShows,
    scheduleCache,
    normalizeTitle,
    nowMs,
  );
  const totalCount = dayGroups.reduce((sum, group) => sum + group.items.length, 0);

  return (
    <View className="mt-1">
      {/* Section Header */}
      <View className="flex-row items-center justify-between mb-3 px-1">
        <View className="flex-row items-center">
          <Feather name="calendar" size={16} color={iconMuted} />
          <Text className="text-sm font-bold text-slate-900 dark:text-white ml-2">
            Weekly Release
          </Text>
        </View>

        {isSyncing ? (
          <LoadingSpinner size="sm" color={iconMuted} variant="ring" />
        ) : totalCount > 0 ? (
          <View className="bg-slate-200/80 dark:bg-slate-700 px-2.5 py-0.5 rounded-full">
            <Text className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
              {totalCount} Airing
            </Text>
          </View>
        ) : null}
      </View>

      {/* State 1: Initial loading with no cached items yet */}
      {dayGroups.length === 0 &&
      activeShows.length > 0 &&
      (!isHydrated || isSyncing) ? (
        <View className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm px-3 py-6 items-center justify-center">
          <LoadingSpinner size="md" color={primaryColor} variant="dots" />
          <Text className="text-xs font-medium text-slate-500 dark:text-slate-400 mt-3">
            Checking airing schedules...
          </Text>
        </View>
      ) : dayGroups.length === 0 && isOffline && activeShows.length > 0 ? (
        /* State 2: Offline with no cached items */
        <View className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm px-3 py-5 flex-row items-center justify-center">
          <Ionicons name="cloud-offline-outline" size={18} color={iconMuted} />
          <Text className="text-xs font-medium text-slate-500 dark:text-slate-400 ml-2">
            Offline — connect to load weekly release times.
          </Text>
        </View>
      ) : dayGroups.length === 0 ? (
        /* State 3: Empty (0 airing shows in Currently Watching) */
        <View className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm px-3 py-5 items-center">
          <Text className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            No airing shows in Currently Watching
          </Text>
          <Text className="text-xs text-slate-500 dark:text-slate-400 mt-1 text-center">
            Ongoing series you track will appear here automatically.
          </Text>
        </View>
      ) : (
        /* State 4: Populated Day Cards (empty days hidden) */
        <View>
          {dayGroups.map((group) => (
            <View
              key={group.dayOfWeek}
              className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm overflow-hidden mb-3"
            >
              <View className="px-3 py-3 border-b border-slate-400/20 dark:border-slate-500/20 flex-row items-center justify-between">
                {group.isToday ? (
                  <View className="bg-slate-900 dark:bg-white px-2.5 py-0.5 rounded-full">
                    <Text className="text-xs font-bold text-white dark:text-slate-900">
                      {group.headerLabel}
                    </Text>
                  </View>
                ) : (
                  <Text className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {group.headerLabel}
                  </Text>
                )}

                <Text className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                  {group.items.length}{" "}
                  {group.items.length === 1 ? "show" : "shows"}
                </Text>
              </View>

              {group.items.map((item, idx) => (
                <TouchableOpacity
                  key={item.showId}
                  activeOpacity={0.7}
                  onPress={() =>
                    router.push({
                      pathname: "/title/[id]",
                      params: { id: item.showId, title: item.showName },
                    })
                  }
                  className={`px-3 py-3 flex-row items-center justify-between ${
                    idx > 0
                      ? "border-t border-slate-400/20 dark:border-slate-500/20"
                      : ""
                  }`}
                >
                  <View className="flex-1 pr-3">
                    <Text
                      className="text-sm font-semibold text-slate-900 dark:text-white"
                      numberOfLines={2}
                    >
                      {item.showName}
                    </Text>
                    <Text
                      className={`text-xs font-medium mt-0.5 ${
                        item.isAiredToday
                          ? "text-emerald-600 dark:text-emerald-400"
                          : item.isSeasonEnded
                            ? "text-slate-400 dark:text-slate-500"
                            : "text-slate-500 dark:text-slate-400"
                      }`}
                    >
                      {item.episodeLabel}
                    </Text>
                  </View>

                  <View className="flex-row items-center gap-x-1.5">
                    <Text className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      {item.timeLabel}
                    </Text>
                    <Feather
                      name="chevron-right"
                      size={14}
                      color={iconMuted}
                    />
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          ))}

          {isOffline && (
            <Text className="text-[11px] text-slate-400 dark:text-slate-500 text-center mt-1">
              Offline · Showing cached schedule
            </Text>
          )}
        </View>
      )}
    </View>
  );
}
