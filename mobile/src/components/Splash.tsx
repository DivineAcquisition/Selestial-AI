import { ActivityIndicator, View } from "react-native";

import { useTheme } from "../lib/theme";
import { T } from "./ui";

export function Splash({ words }: { words?: string }) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, backgroundColor: theme.color.canvas }} accessibilityLabel={words ?? "Loading"}>
      <ActivityIndicator color={theme.color.brand} />
      {words ? <T muted>{words}</T> : null}
    </View>
  );
}
