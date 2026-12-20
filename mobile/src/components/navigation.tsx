/** Navigation chrome in the workspace's look: a glass tab bar that content scrolls under, violet for the open tab, Inter labels. */
import { Ionicons } from "@expo/vector-icons";
import type { ColorValue } from "react-native";
import { StyleSheet } from "react-native";

import { font, type Theme } from "../lib/theme";
import { Glass } from "./glass";

type Glyph = keyof typeof Ionicons.glyphMap;

/** A tab icon: the outline glyph, filled while its tab is open. */
export function tabIcon(name: Glyph) {
  return function TabIcon({ color, focused }: { color: ColorValue; focused: boolean; size: number }) {
    const filled = name.replace(/-outline$/, "") as Glyph;
    return <Ionicons name={focused && filled in Ionicons.glyphMap ? filled : name} color={color as string} size={22} />;
  };
}

/** Tab bar options; `bottom` is the safe-area inset, so the bar keeps 54 above the home indicator (room for a 22 icon and its label). */
export function tabOptions(theme: Theme, bottom: number) {
  return {
    headerShown: false,
    tabBarActiveTintColor: theme.color.brand,
    tabBarInactiveTintColor: theme.color.textTertiary,
    tabBarLabelStyle: { fontFamily: font.medium, fontSize: 11, lineHeight: 14, letterSpacing: 0.1, marginTop: 1 },
    // The bar floats over the screen (Screen pads for it), so content passes under the glass.
    tabBarStyle: { position: "absolute", backgroundColor: "transparent", borderTopWidth: 0, elevation: 0, height: 54 + bottom },
    tabBarBackground: () => <Glass edge="top" style={StyleSheet.absoluteFill} />,
  } as const;
}

export function stackOptions(theme: Theme) {
  return {
    headerShown: true,
    headerTintColor: theme.color.brand,
    headerStyle: { backgroundColor: theme.color.canvas },
    headerTitleStyle: { color: theme.color.heading, fontFamily: font.semibold, fontSize: 16 },
    headerShadowVisible: false,
    headerBackButtonDisplayMode: "minimal",
    contentStyle: { backgroundColor: theme.color.canvas },
  } as const;
}
