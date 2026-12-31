import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import { useRouter } from "expo-router";
import { useColorScheme } from "nativewind";
import { useEffect } from "react";
import { Image, View } from "react-native";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { hasOfflineAuth, supabase } from "../lib/supabase";
import { useSync } from "../lib/SyncContext";

const AUTH_CHECK_TIMEOUT_MS = 3000;

export default function Index() {
  const router = useRouter();
  const { clearData } = useSync();
  const { colorScheme } = useColorScheme();
  const isDark = colorScheme === "dark";

  useEffect(() => {
    let isMounted = true;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    async function checkAuth() {
      let cachedUsername: string | null = null;
      try {
        const [storedUsername, net] = await Promise.all([
          AsyncStorage.getItem("cached_username"),
          NetInfo.fetch(),
        ]);
        cachedUsername = storedUsername;

        if (!isMounted) return;

        const isOffline =
          !net.isConnected || net.isInternetReachable === false;
        if (isOffline) {
          router.replace(cachedUsername ? "/dashboard" : "/login");
          return;
        }

        const sessionPromise = supabase.auth
          .getSession()
          .then((res) => ({ timedOut: false as const, res }));

        const outcome = cachedUsername
          ? await Promise.race([
              sessionPromise,
              new Promise<{ timedOut: true }>((resolve) => {
                timeoutId = setTimeout(
                  () => resolve({ timedOut: true }),
                  AUTH_CHECK_TIMEOUT_MS
                );
              }),
            ])
          : await sessionPromise;

        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }

        if (!isMounted) return;

        if (outcome.timedOut) {
          router.replace("/dashboard");
          return;
        }

        const {
          data: { session },
          error,
        } = outcome.res;

        if (session?.user || (await hasOfflineAuth(error))) {
          router.replace("/dashboard");
        } else {
          await clearData();
          if (isMounted) router.replace("/login");
        }
      } catch (err) {
        if (!isMounted) return;
        if (await hasOfflineAuth(err)) {
          router.replace("/dashboard");
        } else {
          await clearData();
          if (isMounted) router.replace("/login");
        }
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
      }
    }

    checkAuth();

    return () => {
      isMounted = false;
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };
  }, [router, clearData]);

  return (
    <View className="flex-1 items-center justify-center bg-slate-100 dark:bg-slate-900">
      <View className="w-16 h-16 rounded-2xl bg-white dark:bg-slate-800 items-center justify-center overflow-hidden mb-4 shadow-sm">
        <Image
          source={require("../../assets/images/logo.png")}
          className="w-10 h-10 object-contain"
        />
      </View>
      <LoadingSpinner size="md" color={isDark ? "#f8fafc" : "#0f172a"} variant="dots" />
    </View>
  );
}
