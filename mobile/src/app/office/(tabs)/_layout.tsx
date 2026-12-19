import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router/tabs";
import type { ColorValue } from "react-native";

import { useTheme } from "../../../lib/theme";

export default function OfficeTabs() {
  const theme = useTheme();
  const icon = (name: keyof typeof Ionicons.glyphMap) =>
    function TabIcon({ color, size }: { color: ColorValue; size: number }) {
      return <Ionicons name={name} color={color as string} size={size} />;
    };
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: theme.color.accent, tabBarInactiveTintColor: theme.color.textMuted, tabBarStyle: { backgroundColor: theme.color.surface, borderTopColor: theme.color.line } }}>
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: icon("home-outline") }} />
      <Tabs.Screen name="jobs" options={{ title: "Jobs", tabBarIcon: icon("calendar-outline") }} />
      <Tabs.Screen name="agents" options={{ title: "Agents", tabBarIcon: icon("sparkles-outline") }} />
      <Tabs.Screen name="inbox" options={{ title: "Inbox", tabBarIcon: icon("chatbubbles-outline") }} />
    </Tabs>
  );
}
