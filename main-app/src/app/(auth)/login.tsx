import { Feather } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { ComponentRef, useEffect, useRef, useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { formatAuthError, supabase } from "../../lib/supabase";
import * as Linking from 'expo-linking';

function decodeParam(raw: string): string {
  const plusNormalized = raw.replace(/\+/g, " ");
  try {
    return decodeURIComponent(plusNormalized);
  } catch {
    return plusNormalized;
  }
}

function parseUrlParams(rawUrl: string): {
  queryParams: URLSearchParams;
  hashParams: URLSearchParams;
  hasHash: boolean;
} {
  const hashIndex = rawUrl.indexOf("#");
  const withoutHash = hashIndex !== -1 ? rawUrl.slice(0, hashIndex) : rawUrl;
  const queryIndex = withoutHash.indexOf("?");
  const queryStr = queryIndex !== -1 ? withoutHash.slice(queryIndex + 1) : "";
  const hashStr = hashIndex !== -1 ? rawUrl.slice(hashIndex + 1) : "";

  return {
    queryParams: new URLSearchParams(queryStr),
    hashParams: new URLSearchParams(hashStr),
    hasHash: hashIndex !== -1,
  };
}

function extractRecoveryError(
  queryParams: URLSearchParams,
  hashParams: URLSearchParams,
): string | null {
  const raw =
    hashParams.get("error_description") ||
    queryParams.get("error_description") ||
    hashParams.get("error") ||
    queryParams.get("error");
  return raw ? decodeParam(raw) : null;
}

function extractHashRecoveryTokens(hashParams: URLSearchParams, hasHash: boolean) {
  if (!hasHash) return null;
  const type = hashParams.get("type");
  const access_token = hashParams.get("access_token");
  const refresh_token = hashParams.get("refresh_token");

  if (type === "recovery" && access_token && refresh_token) {
    return { access_token, refresh_token };
  }
  return null;
}

export default function LoginScreen() {
  const router = useRouter();
  const colorScheme = useColorScheme();
  const isDark = colorScheme === "dark";
  const primaryColor = isDark ? "#f8fafc" : "#0f172a";
  const iconMuted = isDark ? "#94a3b8" : "#64748b";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isResettingPassword, setIsResettingPassword] = useState(false);
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [authError, setAuthError] = useState("");
  const [popupVisible, setPopupVisible] = useState(false);
  const [popupConfig, setPopupConfig] = useState({
    title: "",
    description: "",
  });
  const [onPopupClose, setOnPopupClose] = useState<(() => void) | null>(null);

  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const confirmPasswordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const isRecoveryRef = useRef(false);
  const lastHandledUrlRef = useRef<string | null>(null);

  const linkingUrl = Linking.useLinkingURL();

  useEffect(() => {
    async function handleIncomingUrl(urlStr: string | null) {
      if (!urlStr || lastHandledUrlRef.current === urlStr) return;
      lastHandledUrlRef.current = urlStr;

      const { queryParams, hashParams, hasHash } = parseUrlParams(urlStr);

      // 1. Surface link error params from query or hash.
      const linkError = extractRecoveryError(queryParams, hashParams);
      if (linkError) {
        isRecoveryRef.current = false;
        setIsResettingPassword(false);
        setAuthError(formatAuthError(linkError));
        return;
      }

      // 2. PKCE single-use authorization code flow (?code=...).
      const code = queryParams.get("code");
      if (code) {
        isRecoveryRef.current = true;
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (error || !data?.session) {
          isRecoveryRef.current = false;
          setIsResettingPassword(false);
          setAuthError(
            formatAuthError(
              error ||
                "Invalid or expired password reset link. Please request a new one.",
            ),
          );
          return;
        }
        setIsResettingPassword(true);
        setAuthError("");
        return;
      }

      // 3. Legacy implicit recovery fallback strictly from # hash fragment (never ? query params).
      const tokens = extractHashRecoveryTokens(hashParams, hasHash);
      if (tokens) {
        isRecoveryRef.current = true;
        const { data, error } = await supabase.auth.setSession(tokens);
        if (error || !data?.session) {
          isRecoveryRef.current = false;
          setIsResettingPassword(false);
          setAuthError(formatAuthError(error || "Invalid or expired recovery link."));
          return;
        }
        setIsResettingPassword(true);
        setAuthError("");
      }
    }

    if (linkingUrl) {
      handleIncomingUrl(linkingUrl);
    } else if (Platform.OS === "web" && typeof window !== "undefined" && window.location?.href) {
      handleIncomingUrl(window.location.href);
    }
  }, [linkingUrl]);

  useEffect(() => {
    const { data: authListener } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (event === "PASSWORD_RECOVERY") {
          isRecoveryRef.current = true;
          setIsResettingPassword(true);
          setAuthError("");
        } else if (event === "SIGNED_IN") {
          setTimeout(() => {
            if (!isRecoveryRef.current && session) {
              router.replace("/dashboard");
            }
          }, 500);
        }
      },
    );

    return () => {
      authListener.subscription.unsubscribe();
    };
  }, []);

  const showPopup = (
    title: string,
    description: string,
    onClose?: () => void,
  ) => {
    setPopupConfig({ title, description });
    setOnPopupClose(() => onClose || null);
    setPopupVisible(true);
  };

  const handleCloseModal = () => {
    setPopupVisible(false);
    if (onPopupClose) onPopupClose();
  };

  const handleLogin = async () => {
    setHasSubmitted(true);
    setAuthError("");

    if (!email || !password) return;

    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    setLoading(false);

    if (error) {
      setAuthError(formatAuthError(error));
    } else {
      router.replace("/dashboard");
    }
  };

  const handleForgotPassword = async () => {
    setAuthError("");

    if (!email) {
      setAuthError(
        "Please enter your email address above to reset your password.",
      );
      return;
    }

    setLoading(true);

    const redirectUrl = Linking.createURL('/login');

    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: redirectUrl,
    });

    setLoading(false);

    if (error) {
      setAuthError(formatAuthError(error));
    } else {
      showPopup(
        "Check your inbox",
        "We sent a password reset link to your email address.",
      );
    }
  };

  const handleSetNewPassword = async () => {
    setHasSubmitted(true);
    setAuthError("");

    if (!password || !confirmPassword) return;

    if (password !== confirmPassword) {
      setAuthError("Passwords do not match.");
      return;
    }

    const passwordRegex =
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^a-zA-Z0-9]).{8,}$/;
    if (!passwordRegex.test(password)) {
      setAuthError(
        "Password must be at least 8 characters long and include an uppercase letter, a lowercase letter, a number, and a special character.",
      );
      return;
    }

    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password });
    setLoading(false);

    if (error) {
      setAuthError(formatAuthError(error));
    } else {
      isRecoveryRef.current = false;
      showPopup(
        "Password Updated",
        "Your new password has been saved securely.",
        () => {
          router.replace("/dashboard");
        },
      );
    }
  };

  return (
    <SafeAreaView className="flex-1 w-full h-full bg-slate-100 dark:bg-slate-900">
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        className="flex-1 w-full h-full justify-center items-center p-5 bg-slate-100 dark:bg-slate-900"
      >
        <View className="w-full max-w-sm bg-white dark:bg-slate-800 p-7 rounded-[32px] shadow-sm">
          {authError ? (
            <View className="bg-red-50 dark:bg-red-500/10 p-3 rounded-xl mb-6 flex-row items-center">
              <Feather name="alert-circle" size={16} color="#ef4444" />
              <Text className="ml-2 text-sm text-red-600 dark:text-red-400 flex-1">
                {authError}
              </Text>
            </View>
          ) : null}

          {isResettingPassword ? (
            <>
              <View className="items-center mb-8">
                <Text className="text-3xl font-bold text-slate-900 dark:text-white mb-2">
                  New Password
                </Text>
                <Text className="text-sm text-slate-500 dark:text-slate-400 text-center">
                  Create a new secure password.
                </Text>
              </View>

              <View className="mb-6">
                <Text className="text-sm font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  New Password{" "}
                  {hasSubmitted && !password && (
                    <Text className="text-red-500"> *</Text>
                  )}
                </Text>
                <View
                  className={`flex-row items-center border-b ${hasSubmitted && !password ? "border-red-500" : "border-slate-300 dark:border-slate-600"}`}
                >
                  <TextInput
                    value={password}
                    onChangeText={(text) => {
                      setPassword(text);
                      setAuthError("");
                    }}
                    secureTextEntry={!showPassword}
                    returnKeyType="next"
                    onSubmitEditing={() => confirmPasswordRef.current?.focus()}
                    blurOnSubmit={false}
                    className="flex-1 text-base text-slate-900 dark:text-white py-2 outline-none bg-transparent"
                    placeholder="Create a password"
                    placeholderTextColor={isDark ? "#64748b" : "#94a3b8"}
                  />
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => setShowPassword(!showPassword)}
                    className="p-2"
                  >
                    <Feather
                      name={showPassword ? "eye" : "eye-off"}
                      size={18}
                      color={iconMuted}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <View className="mb-8">
                <Text className="text-sm font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Confirm Password{" "}
                  {hasSubmitted && !confirmPassword && (
                    <Text className="text-red-500"> *</Text>
                  )}
                </Text>
                <View
                  className={`flex-row items-center border-b ${hasSubmitted && !confirmPassword ? "border-red-500" : "border-slate-300 dark:border-slate-600"}`}
                >
                  <TextInput
                    ref={confirmPasswordRef}
                    value={confirmPassword}
                    onChangeText={(text) => {
                      setConfirmPassword(text);
                      setAuthError("");
                    }}
                    secureTextEntry={!showConfirmPassword}
                    returnKeyType="done"
                    onSubmitEditing={handleSetNewPassword}
                    className="flex-1 text-base text-slate-900 dark:text-white py-2 outline-none bg-transparent"
                    placeholder="Retype your password"
                    placeholderTextColor={isDark ? "#64748b" : "#94a3b8"}
                  />
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="p-2"
                  >
                    <Feather
                      name={showConfirmPassword ? "eye" : "eye-off"}
                      size={18}
                      color={iconMuted}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleSetNewPassword}
                disabled={loading}
                className={`w-full py-4 rounded-full items-center justify-center shadow-sm ${loading ? "bg-slate-400 dark:bg-slate-700" : "bg-slate-900 dark:bg-white"}`}
              >
                <Text className={`${loading ? "text-slate-200" : "text-white dark:text-slate-900"} text-base font-bold`}>
                  {loading ? "Updating..." : "Save Password"}
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View className="items-center mb-8">
                <View className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 items-center justify-center overflow-hidden mb-4">
                  <Image
                    source={require("../../../assets/images/logo.png")}
                    className="w-10 h-10 object-contain"
                  />
                </View>
                <Text className="text-3xl font-bold text-slate-900 dark:text-white">
                  Login
                </Text>
              </View>

              <View className="mb-6">
                <Text className="text-sm font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Email{" "}
                  {hasSubmitted && !email && (
                    <Text className="text-red-500"> *</Text>
                  )}
                </Text>
                <TextInput
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    setAuthError("");
                  }}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  returnKeyType="next"
                  onSubmitEditing={() => passwordRef.current?.focus()}
                  blurOnSubmit={false}
                  className={`text-base text-slate-900 dark:text-white py-2 border-b outline-none bg-transparent ${hasSubmitted && !email ? "border-red-500" : "border-slate-300 dark:border-slate-600"}`}
                  placeholder="Enter your email"
                  placeholderTextColor={isDark ? "#64748b" : "#94a3b8"}
                />
              </View>

              <View className="mb-6">
                <Text className="text-sm font-semibold text-slate-500 dark:text-slate-400 mb-1">
                  Password{" "}
                  {hasSubmitted && !password && (
                    <Text className="text-red-500"> *</Text>
                  )}
                </Text>
                <View
                  className={`flex-row items-center border-b ${hasSubmitted && !password ? "border-red-500" : "border-slate-300 dark:border-slate-600"}`}
                >
                  <TextInput
                    ref={passwordRef}
                    value={password}
                    onChangeText={(text) => {
                      setPassword(text);
                      setAuthError("");
                    }}
                    secureTextEntry={!showPassword}
                    returnKeyType="done"
                    onSubmitEditing={handleLogin}
                    className="flex-1 text-base text-slate-900 dark:text-white py-2 outline-none bg-transparent"
                    placeholder="Enter your password"
                    placeholderTextColor={isDark ? "#64748b" : "#94a3b8"}
                  />
                  <TouchableOpacity
                    activeOpacity={0.7}
                    onPress={() => setShowPassword(!showPassword)}
                    className="p-2"
                  >
                    <Feather
                      name={showPassword ? "eye" : "eye-off"}
                      size={18}
                      color={iconMuted}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <View className="flex-row justify-end mb-8">
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={handleForgotPassword}
                >
                  <Text className="text-sm font-bold text-slate-900 dark:text-white">
                    Forgot Password?
                  </Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleLogin}
                disabled={loading}
                className={`w-full py-4 rounded-full items-center justify-center shadow-sm ${loading ? "bg-slate-400 dark:bg-slate-700" : "bg-slate-900 dark:bg-white"}`}
              >
                <Text className={`${loading ? "text-slate-200" : "text-white dark:text-slate-900"} text-base font-bold`}>
                  {loading ? "Logging in..." : "Log in"}
                </Text>
              </TouchableOpacity>

              <View className="flex-row justify-center mt-6">
                <Text className="text-sm text-slate-500 dark:text-slate-400">
                  Don't have an account?{" "}
                </Text>
                <TouchableOpacity onPress={() => router.push("/register")}>
                  <Text className="text-sm font-bold text-slate-900 dark:text-white">
                    Register
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>

      <Modal
        animationType="fade"
        transparent={true}
        visible={popupVisible}
        onRequestClose={handleCloseModal}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          className="flex-1 w-full h-full justify-center items-center bg-black/50 p-5"
        >
          <View className="w-full max-w-sm bg-white dark:bg-slate-800 rounded-3xl p-6 shadow-sm items-center">
            <View className="w-16 h-16 rounded-full bg-slate-100 dark:bg-slate-700 items-center justify-center mb-4">
              <Feather name="mail" size={24} color={primaryColor} />
            </View>
            <Text className="text-xl font-bold text-slate-900 dark:text-white mb-2 text-center">
              {popupConfig.title}
            </Text>
            <Text className="text-sm text-slate-500 dark:text-slate-400 mb-6 text-center">
              {popupConfig.description}
            </Text>
            <TouchableOpacity
              onPress={handleCloseModal}
              className="w-full py-4 rounded-xl bg-slate-900 dark:bg-white items-center"
            >
              <Text className="text-white dark:text-slate-900 font-bold text-base">Got it</Text>
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}
