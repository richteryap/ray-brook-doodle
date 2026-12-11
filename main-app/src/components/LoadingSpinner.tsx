import { Feather } from "@expo/vector-icons";
import { useEffect, useState } from "react";
import { Animated, Easing, Platform, View } from "react-native";

const USE_NATIVE_DRIVER = Platform.OS !== "web";

const DOT_SIZES = { sm: 5, md: 8, lg: 10 } as const;
const DOT_GAPS = { sm: 4, md: 6, lg: 8 } as const;
const RING_SIZES = { sm: 16, md: 24, lg: 32 } as const;

interface LoadingSpinnerProps {
  size?: "sm" | "md" | "lg";
  color: string;
  variant?: "dots" | "ring";
}

export function LoadingSpinner({
  size = "md",
  color,
  variant = "dots",
}: LoadingSpinnerProps) {
  const dots = useState(() =>
    [0, 1, 2].map(() => new Animated.Value(0)),
  )[0];
  const spin = useState(() => new Animated.Value(0))[0];

  useEffect(() => {
    if (variant === "ring") {
      spin.setValue(0);
      const anim = Animated.loop(
        Animated.timing(spin, {
          toValue: 1,
          duration: 750,
          easing: Easing.linear,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      );
      anim.start();
      return () => anim.stop();
    }

    dots.forEach((dot) => dot.setValue(0));
    const anim = Animated.loop(
      Animated.stagger(
        140,
        dots.map((dot) =>
          Animated.sequence([
            Animated.timing(dot, {
              toValue: 1,
              duration: 280,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(dot, {
              toValue: 0,
              duration: 280,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
        ),
      ),
    );
    anim.start();
    return () => anim.stop();
  }, [variant, dots, spin]);

  if (variant === "ring") {
    const dim = RING_SIZES[size];
    const rotate = spin.interpolate({
      inputRange: [0, 1],
      outputRange: ["0deg", "360deg"],
    });

    return (
      <Animated.View
        style={{
          width: dim,
          height: dim,
          borderRadius: dim / 2,
          borderWidth: 2,
          borderColor: "transparent",
          borderTopColor: color,
          borderRightColor: color,
          transform: [{ rotate }],
        }}
      />
    );
  }

  const dotSize = DOT_SIZES[size];
  const gap = DOT_GAPS[size];

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap }}>
      {dots.map((dot, idx) => (
        <Animated.View
          key={idx}
          style={{
            width: dotSize,
            height: dotSize,
            borderRadius: dotSize / 2,
            backgroundColor: color,
            opacity: dot.interpolate({
              inputRange: [0, 1],
              outputRange: [0.3, 1],
            }),
            transform: [
              {
                scale: dot.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0.75, 1.15],
                }),
              },
            ],
          }}
        />
      ))}
    </View>
  );
}

interface SpinningSyncIconProps {
  size?: number;
  color: string;
}

export function SpinningSyncIcon({
  size = 14,
  color,
}: SpinningSyncIconProps) {
  const spin = useState(() => new Animated.Value(0))[0];

  useEffect(() => {
    spin.setValue(0);
    const anim = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    );
    anim.start();
    return () => anim.stop();
  }, [spin]);

  const rotate = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Feather name="refresh-cw" size={size} color={color} />
    </Animated.View>
  );
}
