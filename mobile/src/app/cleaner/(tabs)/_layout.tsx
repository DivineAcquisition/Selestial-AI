import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router/tabs";
import type { ColorValue } from "react-native";

import { useTheme } from "../../../lib/theme";

export default function CleanerTabs() {
  const theme = useTheme();
  const icon = (name: keyof typeof Ionicons.glyphMap) =>
    function TabIcon({ color, size }: { color: ColorValue; size: number }) {
      return <Ionicons name={name} color={color as string} size={size} />;
    };
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: theme.color.accent, tabBarInactiveTintColor: theme.color.textMuted, tabBarStyle: { backgroundColor: theme.color.surface, borderTopColor: theme.color.line } }}>
      <Tabs.Screen name="index" options={{ title: "Today", tabBarIcon: icon("sunny-outline") }} />
      <Tabs.Screen name="schedule" options={{ title: "Schedule", tabBarIcon: icon("calendar-outline") }} />
      <Tabs.Screen name="earnings" options={{ title: "Earnings", tabBarIcon: icon("wallet-outline") }} />
      <Tabs.Screen name="profile" options={{ title: "Profile", tabBarIcon: icon("person-circle-outline") }} />
    </Tabs>
  );
}
