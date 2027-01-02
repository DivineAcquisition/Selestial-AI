import { Stack } from "expo-router";

import { useSession } from "../../lib/session";
import { useTheme } from "../../lib/theme";
import { stackOptions } from "../../components/navigation";

export { RouteError as ErrorBoundary } from "../../components/RouteError";

/** The Owner, Manager and Office experience. Keyed by company, so switching companies starts it fresh. */
export default function OfficeLayout() {
  const { active } = useSession();
  const theme = useTheme();
  return (
    <Stack key={active?.companyId ?? "none"} screenOptions={stackOptions(theme)}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="job/[jobId]" options={{ title: "Visit" }} />
      <Stack.Screen name="approval/[approvalId]" options={{ title: "Decision" }} />
      <Stack.Screen name="chat" options={{ title: "Ask Selestial" }} />
      <Stack.Screen name="thread/[conversationId]" options={{ title: "Conversation" }} />
    </Stack>
  );
}
