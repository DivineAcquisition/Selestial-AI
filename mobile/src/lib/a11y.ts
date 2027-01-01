/** The person's accessibility settings that change how the app draws: less motion, and less transparency. */
import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

function useSetting(read: "isReduceMotionEnabled" | "isReduceTransparencyEnabled", event: "reduceMotionChanged" | "reduceTransparencyChanged"): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    // Not every platform has every setting (the web has no Reduce Transparency); a missing one reads as off.
    const check = AccessibilityInfo[read] as (() => Promise<boolean>) | undefined;
    void check?.call(AccessibilityInfo).then((value) => live && setOn(value));
    const sub = AccessibilityInfo.addEventListener(event, setOn);
    return () => {
      live = false;
      sub.remove();
    };
  }, [read, event]);
  return on;
}

/** Reduce Motion (iOS) / Remove animations (Android): loops stop and entrances appear without moving. */
export function useReducedMotion(): boolean {
  return useSetting("isReduceMotionEnabled", "reduceMotionChanged");
}

/** Reduce Transparency (iOS): glass becomes a solid surface. Android has no such setting, so this stays false there. */
export function useReducedTransparency(): boolean {
  return useSetting("isReduceTransparencyEnabled", "reduceTransparencyChanged");
}
