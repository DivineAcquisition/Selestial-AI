import { router } from "expo-router";
import type { ReactNode } from "react";
import { Image, Pressable, View } from "react-native";

import { useSession } from "../lib/session";
import { radius, space, useTheme } from "../lib/theme";
import { Avatar, IconButton, PageHeader, Screen } from "./ui";
import { useNotices } from "./useNotices";

/** Brand, notifications and the account button (company and role switcher) at the top of each tab's first screen. */
export function AppHeader() {
  const theme = useTheme();
  const { active, name } = useSession();
  const { unread } = useNotices();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 44 }}>
      <Image source={theme.dark ? require("../../assets/images/logo-white.png") : require("../../assets/images/logo-violet.png")} style={{ width: 104, height: 26, resizeMode: "contain" }} accessibilityLabel="Selestial" />
      <View style={{ flex: 1 }} />
      <IconButton icon="notifications-outline" label="Notifications" count={unread} onPress={() => router.push("/notifications")} />
      <Pressable onPress={() => router.push("/choose")} accessibilityRole="button" accessibilityLabel={`Account and company: ${active?.company ?? "none"}. Switch company or role.`} hitSlop={4} style={({ pressed }) => ({ borderRadius: radius.round, opacity: pressed ? 0.7 : 1 })}>
        <Avatar name={name ?? active?.company ?? "?"} size={36} tone="brand" />
      </Pressable>
    </View>
  );
}

/** Words for the open company and role, shown as a screen's eyebrow; tapping it switches when there is more than one. */
export function useCompanyLine(): { eyebrow: string | null; onPress?: () => void; label: string } {
  const { active, contexts } = useSession();
  if (!active) return { eyebrow: null, label: "" };
  const role = active.kind === "cleaner" ? "My Work" : { owner: "Owner", manager: "Manager", office: "Office" }[active.role];
  const eyebrow = `${active.company} · ${role}`;
  const many = contexts.length > 1;
  return { eyebrow, onPress: many ? () => router.push("/choose") : undefined, label: `${eyebrow}${many ? ". Switch company or role" : ""}` };
}

/** A tab's first screen: the app header pinned on glass at the top, content scrolling under it and the tab bar. */
export function TabScreen({ children, refreshing, onRefresh }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  return (
    <Screen bar={<AppHeader />} refreshing={refreshing} onRefresh={onRefresh}>
      {children}
    </Screen>
  );
}

/** The top of a tab's content: the screen's title with the company and role above it. */
export function TabHeader({ title, lead, action }: { title: string; lead?: string | null; action?: ReactNode }) {
  const company = useCompanyLine();
  return <PageHeader title={title} lead={lead} eyebrow={company.eyebrow} onEyebrowPress={company.onPress} eyebrowLabel={company.label} action={action} />;
}
