import { Stack } from "expo-router";
import { useColorScheme } from "nativewind";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingSpinner } from "../../components/LoadingSpinner";
import { useAuthGuard } from "../../lib/useAuthGuard";

export default function MainLayout() {
  const { isAllowed } = useAuthGuard();
  const { colorScheme } = useColorScheme();
  const primaryColor = colorScheme === "dark" ? "#f8fafc" : "#0f172a";

  if (!isAllowed) {
    return (
      <SafeAreaView className="flex-1 items-center justify-center bg-slate-100 dark:bg-slate-900">
        <LoadingSpinner size="lg" color={primaryColor} variant="dots" />
      </SafeAreaView>
    );
  }

  return <Stack screenOptions={{ headerShown: false }} />;
}
