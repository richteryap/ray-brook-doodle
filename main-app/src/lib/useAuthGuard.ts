import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { hasOfflineAuth, supabase } from "./supabase";
import { useSync } from "./SyncContext";

export function useAuthGuard(): { isAllowed: boolean } {
  const router = useRouter();
  const { clearData } = useSync();
  const [isAllowed, setIsAllowed] = useState(false);

  useEffect(() => {
    let isMounted = true;

    async function verifyAccess() {
      const [cachedUsername, net] = await Promise.all([
        AsyncStorage.getItem("cached_username"),
        NetInfo.fetch(),
      ]);

      if (!isMounted) return;

      if (cachedUsername) {
        // Preserve instant offline cold start and zero-spinner intra-app navigation.
        setIsAllowed(true);
        if (!net.isConnected || net.isInternetReachable === false) {
          return;
        }
      }

      const {
        data: { session },
        error,
      } = await supabase.auth.getSession();

      if (!isMounted) return;

      if (session?.user || (await hasOfflineAuth(error))) {
        setIsAllowed(true);
      } else {
        setIsAllowed(false);
        await clearData();
        if (isMounted) {
          router.replace("/login");
        }
      }
    }

    verifyAccess();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT" && isMounted) {
        setIsAllowed(false);
        router.replace("/login");
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [clearData, router]);

  return { isAllowed };
}
