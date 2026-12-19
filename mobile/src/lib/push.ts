/**
 * Push notifications: the device's registration with the backend and what happens when one is opened. The backend
 * decides who hears about what (convex/lib/mobile/push.ts) and checks access again before every send. Opening a
 * notification only navigates (pushRoutes.ts); it never performs an action.
 */
import type { ConvexReactClient } from "convex/react";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { api, type Id } from "./convex";
import { CONFIG } from "./env";
import { installationId } from "./secure";
import { log } from "./telemetry";

let configured = false;

export function configureNotifications() {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
  if (Platform.OS === "android") {
    void Notifications.setNotificationChannelAsync("default", { name: "Updates", importance: Notifications.AndroidImportance.DEFAULT });
    void Notifications.setNotificationChannelAsync("urgent", { name: "Urgent", importance: Notifications.AndroidImportance.HIGH, sound: "default" });
  }
}

export type PushPermission = "granted" | "denied" | "undetermined";

export async function permission(): Promise<PushPermission> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === "granted" ? "granted" : status === "denied" ? "denied" : "undetermined";
}

/** Asks the operating system for permission. Only called from a button the person taps. */
export async function askPermission(): Promise<PushPermission> {
  const { status } = await Notifications.requestPermissionsAsync();
  return status === "granted" ? "granted" : status === "denied" ? "denied" : "undetermined";
}

function projectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;
}

/**
 * Registers this phone for the open context. Without permission or without an EAS project (no push credentials yet),
 * the row records that and the person still has the in-app notification center.
 */
export async function registerThisDevice(client: ConvexReactClient, context: { kind: "office" | "cleaner"; companyId: string }): Promise<{ push: boolean; reason: string | null }> {
  const status = await permission();
  let expoToken: string | undefined;
  let reason: string | null = null;
  if (status === "granted") {
    const id = projectId();
    if (!id) reason = "This build has no push project yet, so notifications appear in the app only.";
    else {
      try {
        expoToken = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
      } catch (error) {
        reason = "This phone couldn't get a notification address. Notifications appear in the app only.";
        log.warn("push token", error);
      }
    }
  } else reason = status === "denied" ? "Notifications are off in Settings." : null;
  const result = await client.mutation(api.mobile.registerDevice, {
    companyId: context.companyId as Id<"companies">,
    context: context.kind,
    installationId: await installationId(),
    expoToken,
    platform: Platform.OS === "android" ? "android" : "ios",
    appEnv: CONFIG.appEnv,
    permission: status,
  });
  return { push: result.push, reason };
}

export async function unregisterThisDevice(client: ConvexReactClient, reason: "signed_out" | "switched" | "disabled"): Promise<void> {
  await client.mutation(api.mobile.unregisterDevice, { installationId: await installationId(), reason });
}
