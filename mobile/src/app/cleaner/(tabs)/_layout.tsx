import { Tabs } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { tabIcon as icon, tabOptions } from "../../../components/navigation";
import { useTheme } from "../../../lib/theme";

export default function CleanerTabs() {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  return (
    <Tabs screenOptions={tabOptions(theme, bottom)}>
      <Tabs.Screen name="index" options={{ title: "Today", tabBarIcon: icon("sunny-outline") }} />
      <Tabs.Screen name="schedule" options={{ title: "Schedule", tabBarIcon: icon("calendar-outline") }} />
      <Tabs.Screen name="earnings" options={{ title: "Earnings", tabBarIcon: icon("wallet-outline") }} />
      <Tabs.Screen name="profile" options={{ title: "Profile", tabBarIcon: icon("person-circle-outline") }} />
    </Tabs>
  );
}
