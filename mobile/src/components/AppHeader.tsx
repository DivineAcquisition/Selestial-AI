import { router } from "expo-router";
import { Image, Pressable, View } from "react-native";

import { useSession } from "../lib/session";
import { radius, space, TOUCH, useTheme } from "../lib/theme";
import { IconButton, T } from "./ui";
import { useNotices } from "./useNotices";

/** Brand, notifications and the account button (company and role switcher) at the top of each tab's first screen. */
export function AppHeader() {
  const theme = useTheme();
  const { active, name } = useSession();
  const { unread } = useNotices();
  const initial = (name ?? active?.company ?? "?").trim().charAt(0).toUpperCase();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }}>
      <Image source={theme.dark ? require("../../assets/images/logo-white.png") : require("../../assets/images/logo-violet.png")} style={{ width: 112, height: 28, resizeMode: "contain" }} accessibilityLabel="Selestial" />
      <View style={{ flex: 1 }} />
      <IconButton icon="notifications-outline" label="Notifications" badge={unread} onPress={() => router.push("/notifications")} />
      <Pressable
        onPress={() => router.push("/choose")}
        accessibilityRole="button"
        accessibilityLabel={`Account and company: ${active?.company ?? "none"}. Switch company or role.`}
        style={{ width: TOUCH, height: TOUCH, borderRadius: radius.pill, backgroundColor: theme.color.accentSoft, alignItems: "center", justifyContent: "center" }}
      >
        <T variant="bodyStrong" color={theme.color.accentStrong}>
          {initial}
        </T>
      </Pressable>
    </View>
  );
}

/** The company and role line under the header; tapping it switches. */
export function CompanyLine() {
  const theme = useTheme();
  const { active, contexts } = useSession();
  if (!active) return null;
  const role = active.kind === "cleaner" ? "My Work" : { owner: "Owner", manager: "Manager", office: "Office" }[active.role];
  return (
    <Pressable onPress={() => router.push("/choose")} disabled={contexts.length < 2} accessibilityRole="button" accessibilityLabel={`${active.company}, ${role}${contexts.length > 1 ? ". Switch" : ""}`} style={{ flexDirection: "row", gap: space.sm, alignItems: "center", minHeight: 32 }}>
      <T variant="metaStrong" color={theme.color.accentStrong}>
        {active.company}
      </T>
      <T variant="meta" muted>
        · {role}
        {contexts.length > 1 ? " · Switch" : ""}
      </T>
    </Pressable>
  );
}
