import { Tabs } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { tabIcon as icon, tabOptions } from "../../../components/navigation";
import { useTheme } from "../../../lib/theme";

export default function OfficeTabs() {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  return (
    <Tabs screenOptions={tabOptions(theme, bottom)}>
      <Tabs.Screen name="index" options={{ title: "Home", tabBarIcon: icon("home-outline") }} />
      <Tabs.Screen name="jobs" options={{ title: "Jobs", tabBarIcon: icon("calendar-outline") }} />
      <Tabs.Screen name="agents" options={{ title: "Agents", tabBarIcon: icon("sparkles-outline") }} />
      <Tabs.Screen name="inbox" options={{ title: "Inbox", tabBarIcon: icon("chatbubbles-outline") }} />
    </Tabs>
  );
}
