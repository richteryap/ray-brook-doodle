import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { clearAniListCache, syncWeeklySchedules } from "./anilist";
import { clearCachedProfileKeys, isNetworkError, supabase } from "./supabase";
import type { ActiveShowRef } from "./weeklySchedule";
import {
  clearWidgets,
  refreshWidgetsFromCache,
  refreshWidgetsFromData,
} from "./widgetSync";

export const WIDGET_REFRESH_TASK = "RAYBROOK_WIDGET_REFRESH_TASK";

function safeParseArray<T>(raw: string | null): T[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

if (Platform.OS === "android") {
  try {
    TaskManager.defineTask(WIDGET_REFRESH_TASK, async () => {
      try {
        const [sessionRes, cachedUsername, netState] = await Promise.all([
          supabase.auth.getSession(),
          AsyncStorage.getItem("cached_username"),
          NetInfo.fetch(),
        ]);
        const session = sessionRes.data?.session;
        const isOnline =
          Boolean(netState.isConnected) &&
          netState.isInternetReachable !== false;

        if (!session?.user) {
          if (isOnline && !isNetworkError(sessionRes.error)) {
            clearWidgets();
            await Promise.allSettled([
              AsyncStorage.multiRemove([
                "local_active_shows",
                "local_library_shows",
                "local_logs",
                "last_synced",
                "@pending_sync_actions",
              ]),
              clearAniListCache(),
              clearCachedProfileKeys(),
            ]);
            await unregisterWidgetBackgroundTask();
            return BackgroundTask.BackgroundTaskResult.Success;
          }
          if (!cachedUsername) {
            clearWidgets();
            return BackgroundTask.BackgroundTaskResult.Success;
          }
        }

        const [rawShows, rawPending] = await Promise.all([
          AsyncStorage.getItem("local_active_shows"),
          AsyncStorage.getItem("@pending_sync_actions"),
        ]);
        const localShows = safeParseArray<ActiveShowRef>(rawShows);
        const pendingActions = safeParseArray<unknown>(rawPending);

        if (isOnline && session?.user && pendingActions.length === 0) {
          const { data, error } = await supabase
            .from("active_shows")
            .select("*")
            .eq("user_id", session.user.id)
            .eq("is_archived", false)
            .order("updated_at", { ascending: false });

          if (!error && Array.isArray(data)) {
            await AsyncStorage.setItem(
              "local_active_shows",
              JSON.stringify(data),
            );
            const res = await syncWeeklySchedules(data);
            refreshWidgetsFromData(data, res.cache);
            return BackgroundTask.BackgroundTaskResult.Success;
          }
        }

        await refreshWidgetsFromCache(localShows);
        return BackgroundTask.BackgroundTaskResult.Success;
      } catch {
        return BackgroundTask.BackgroundTaskResult.Failed;
      }
    });
  } catch {
    // TaskManager unavailable in unsupported runtimes (e.g. Expo Go)
  }
}

export async function registerWidgetBackgroundTask(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    const status = await BackgroundTask.getStatusAsync();
    if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
    const isRegistered =
      await TaskManager.isTaskRegisteredAsync(WIDGET_REFRESH_TASK);
    if (isRegistered) return;
    await BackgroundTask.registerTaskAsync(WIDGET_REFRESH_TASK, {
      minimumInterval: 60,
    });
  } catch {
    // Ignore registration errors in Expo Go or restricted environments
  }
}

export async function unregisterWidgetBackgroundTask(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    const isRegistered =
      await TaskManager.isTaskRegisteredAsync(WIDGET_REFRESH_TASK);
    if (!isRegistered) return;
    await BackgroundTask.unregisterTaskAsync(WIDGET_REFRESH_TASK);
  } catch {
    // Ignore unregister errors in Expo Go or restricted environments
  }
}
