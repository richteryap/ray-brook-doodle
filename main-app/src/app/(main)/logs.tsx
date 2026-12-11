import { Feather, Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useColorScheme } from "nativewind";
import { useEffect, useState } from "react";
import {
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SpinningSyncIcon } from "../../components/LoadingSpinner";
import { useSync } from "../../lib/SyncContext";
import { normalizeTitle } from "../../lib/anilist";

interface MediaItem {
  id: string;
  title: string;
  currentEpisode: number;
  lastWatched: string;
  rawDate: string;
}

export default function LogsScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";
  const primaryColor = isDark ? "#f8fafc" : "#0f172a";
  const iconMuted = isDark ? "#94a3b8" : "#64748b";
  const { logs, syncStatus, syncWithCloud } = useSync();
  const [items, setItems] = useState<MediaItem[]>([]);
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);

  const handleRefresh = async () => {
    setIsPullRefreshing(true);
    try {
      await syncWithCloud();
    } finally {
      setIsPullRefreshing(false);
    }
  };
  const [sortOrder, setSortOrder] = useState<"Newest First" | "Oldest First">(
    "Newest First",
  );
  
  const [visibleCount, setVisibleCount] = useState(20);
  const [searchQuery, setSearchQuery] = useState("");

  const isLoadingEmpty = syncStatus === "syncing" && items.length === 0;

  useEffect(() => {
    setVisibleCount(20);
  }, [searchQuery]);

  const toggleSort = () => {
    setSortOrder((prev) =>
      prev === "Newest First" ? "Oldest First" : "Newest First",
    );
    setVisibleCount(20);
  };

  useEffect(() => {
    if (logs) {
      const formatted: MediaItem[] = logs.map((row: any) => ({
        id: row.id,
        title: row.show_name,
        currentEpisode: row.episode,
        rawDate: row.created_at,
        lastWatched: new Date(row.created_at).toLocaleString("en-US", {
          month: "2-digit",
          day: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }),
      }));
      setItems(formatted);
    }
  }, [logs]);

  const filteredItems = items.filter((item) =>
    normalizeTitle(item.title).includes(normalizeTitle(searchQuery))
  );

  const sortedItems = [...filteredItems].sort((a, b) => {
    const timeA = new Date(a.rawDate).getTime();
    const timeB = new Date(b.rawDate).getTime();
    return sortOrder === "Newest First" ? timeB - timeA : timeA - timeB;
  });

  const visibleItems = sortedItems.slice(0, visibleCount);

  return (
    <SafeAreaView className="flex-1 bg-slate-50 dark:bg-slate-900">
      <View className="flex-row items-center justify-between bg-white dark:bg-slate-800 px-4 py-4 border-b border-slate-200 dark:border-slate-700 shadow-sm">
        <View className="flex-row items-center">
          <Feather
            name="list"
            size={24}
            color="#3B82F6"
          />
          <Text className="text-slate-900 dark:text-white ml-2.5 text-lg font-bold">
            Logs
          </Text>
        </View>

        <TouchableOpacity
          activeOpacity={0.7}
          onPress={syncWithCloud}
          disabled={syncStatus === "syncing"}
          className="w-8 h-8 items-center justify-center rounded-full bg-slate-50 dark:bg-slate-700 border border-slate-200 dark:border-slate-600"
        >
          {syncStatus === "syncing" && (
            <SpinningSyncIcon size={14} color={iconMuted} />
          )}
          {syncStatus === "synced" && (
            <Ionicons
              name="cloud-done-outline"
              size={16}
              color={primaryColor}
            />
          )}
          {syncStatus === "offline" && (
            <Ionicons name="cloud-offline-outline" size={16} color="#ef4444" />
          )}
          {syncStatus === "outdated" && (
            <Ionicons name="cloud-download-outline" size={16} color="#f59e0b" />
          )}
        </TouchableOpacity>
      </View>
      <ScrollView
        className="flex-1 px-4"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 32 }}
        refreshControl={
          <RefreshControl
            refreshing={isPullRefreshing}
            onRefresh={handleRefresh}
            tintColor={primaryColor}
            colors={[primaryColor]}
            progressBackgroundColor={isDark ? "#1e293b" : "#ffffff"}
          />
        }
      >
        <View className="pt-4 pb-4">
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => router.push("/dashboard")}
            className="flex-row items-center mb-4"
          >
            <Ionicons name="arrow-back" size={18} color={primaryColor} />
            <Text className="ml-1 text-sm font-semibold text-slate-900 dark:text-white">
              Back
            </Text>
          </TouchableOpacity>

          <View className="flex-row items-center bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 mb-4 shadow-sm">
            <Feather name="search" size={16} color={iconMuted} />
            <TextInput
              className="flex-1 ml-2 text-sm text-slate-900 dark:text-white"
              placeholder="Search logs..."
              placeholderTextColor={iconMuted}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery("")}>
                <Feather name="x" size={16} color={iconMuted} />
              </TouchableOpacity>
            )}
          </View>

          <View className="flex-row items-center justify-between">
            <View className="flex-row items-center">
              <Text className="text-sm font-medium text-slate-500 dark:text-slate-400">
                Sort By:{" "}
              </Text>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={toggleSort}
                className="flex-row items-center bg-slate-100 dark:bg-slate-700 px-2 py-1 rounded"
              >
                <Text className="text-sm font-bold text-slate-900 dark:text-white">
                  {sortOrder}
                </Text>
                <Feather
                  name={sortOrder === "Newest First" ? "arrow-down" : "arrow-up"}
                  size={14}
                  color={primaryColor}
                  className="ml-1"
                />
              </TouchableOpacity>
            </View>
          </View>

          <View className="flex-row items-center mt-3 px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80">
            <Feather name="info" size={13} color={iconMuted} />
            <Text className="ml-1.5 text-xs text-slate-500 dark:text-slate-400 flex-1">
              Showing your 100 most recent logs. Older watch history is still safely saved.
            </Text>
          </View>
        </View>

        <View className="gap-y-1">
          {isLoadingEmpty ? (
            [1, 2, 3, 4, 5, 6].map((key) => (
              <View key={key} className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden opacity-60">
                <View className="flex-row items-center justify-between py-3 px-3 border-b border-slate-100 dark:border-slate-700/50">
                  <View className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-2/3" />
                  <View className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-700" />
                </View>
                <View className="py-3 px-3 bg-slate-50/30 dark:bg-slate-800">
                  <View className="h-3 bg-slate-200 dark:bg-slate-700 rounded w-1/2" />
                </View>
              </View>
            ))
          ) : sortedItems.length === 0 ? (
            <View className="items-center justify-center pt-16 pb-8 px-4">
              <View className="w-20 h-20 rounded-full bg-slate-200/50 dark:bg-slate-800 items-center justify-center mb-4 border border-slate-200 dark:border-slate-700">
                <Feather name={searchQuery ? "search" : "clipboard"} size={32} color={iconMuted} />
              </View>
              <Text className="text-lg font-bold text-slate-700 dark:text-slate-300 mb-2 text-center">
                {searchQuery ? "No results found" : "No Watch Logs"}
              </Text>
              <Text className="text-sm text-slate-500 dark:text-slate-400 text-center">
                {searchQuery
                  ? `We couldn't find any logs matching "${searchQuery}".`
                  : "Your chronological history of watched episodes will appear here."}
              </Text>
            </View>
          ) : (
            visibleItems.map((item) => (
              <View
                key={item.id}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm overflow-hidden"
              >
                <View className="flex-row items-center justify-between py-2 px-3 border-b border-slate-200 dark:border-slate-700">
                  <View className="flex-1 pr-4">
                    <Text
                      className="text-sm font-bold text-slate-900 dark:text-white"
                      numberOfLines={2}
                    >
                      {item.title}
                    </Text>
                  </View>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => router.push({ pathname: "/title/[id]", params: { id: item.id, title: item.title } })}
                    className="w-8 h-8 rounded-full bg-slate-100/70 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-600 items-center justify-center"
                  >
                    <Feather
                      name="arrow-up-right"
                      size={16}
                      color={primaryColor}
                    />
                  </TouchableOpacity>
                </View>

                <View className="flex-row">
                  <View className="flex-1 py-2 px-3 justify-center bg-slate-50/50 dark:bg-slate-800">
                    <Text className="text-sm text-slate-500 dark:text-slate-400">
                      <Text className="font-bold text-slate-900 dark:text-white">
                        Episode {item.currentEpisode}
                      </Text>
                      {" @ "}
                      <Text className="text-md font-bold text-slate-800 dark:text-slate-300">
                        {item.lastWatched}
                      </Text>
                    </Text>
                  </View>
                </View>
              </View>
            ))
          )}
        </View>

        {sortedItems.length > 0 && (
          <View className="mt-6 mb-2 items-center">
            <Text className="text-xs text-slate-500 dark:text-slate-400 mb-3">
              Showing {visibleItems.length} of {sortedItems.length} logs
            </Text>
            
            {visibleCount < sortedItems.length && (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => setVisibleCount((prev) => prev + 20)}
                className="px-6 py-3 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex-row items-center"
              >
                <Feather name="chevron-down" size={16} color={primaryColor} />
                <Text className="ml-2 text-sm font-bold text-slate-900 dark:text-white">
                  Load More
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}