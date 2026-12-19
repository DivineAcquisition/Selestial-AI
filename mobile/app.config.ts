/**
 * Selestial Mobile app identity, per build environment. Only development and an internal preview exist here: there is
 * no production identifier, store listing or release channel in this repository (mobile/README.md, "Builds").
 *
 * APP_ENV is read at build time (EAS profile env, or your shell for `expo start`). Each environment gets its own name,
 * bundle identifier, URL scheme and icon badge, so a development build and a preview build can sit on one phone and a
 * deep link can never open the wrong one. Only EXPO_PUBLIC_* values reach the app bundle, and none of them is a secret.
 */
import type { ConfigContext, ExpoConfig } from "expo/config";

type AppEnv = "development" | "preview";

const ENVIRONMENTS: Record<AppEnv, { name: string; id: string; scheme: string }> = {
  development: { name: "Selestial Dev", id: "io.selestial.mobile.dev", scheme: "selestial-dev" },
  preview: { name: "Selestial Preview", id: "io.selestial.mobile.preview", scheme: "selestial-preview" },
};

function appEnv(): AppEnv {
  const value = (process.env.APP_ENV ?? process.env.EXPO_PUBLIC_APP_ENV ?? "development").trim();
  if (value === "development" || value === "preview") return value;
  throw new Error(`APP_ENV must be "development" or "preview" (got "${value}"). This repository has no production mobile build.`);
}

const DEV_EAS_PROJECT_ID = "a1afd9e3-5f5f-4d46-89b4-805b9010b481";

const VIOLET = "#6838EF";
const DEEP_VIOLET = "#5126C7";

export default ({ config }: ConfigContext): ExpoConfig => {
  const env = appEnv();
  const identity = ENVIRONMENTS[env];
  // The development EAS project (@selestial/selestial-mobile). A project id is an identifier, not a secret; it lets EAS
  // builds run and push tokens be issued. EAS_PROJECT_ID overrides it for a different project.
  const projectId = process.env.EAS_PROJECT_ID?.trim() || DEV_EAS_PROJECT_ID;
  return {
    ...config,
    name: identity.name,
    owner: "selestial",
    slug: "selestial-mobile",
    version: "0.1.0",
    platforms: ["ios", "android"],
    orientation: "portrait",
    icon: "./assets/images/icon.png",
    scheme: identity.scheme,
    userInterfaceStyle: "automatic",
    backgroundColor: "#FFFFFF",
    ios: {
      bundleIdentifier: identity.id,
      supportsTablet: false,
      config: { usesNonExemptEncryption: false },
      infoPlist: {
        // Opening a visit's directions hands off to the maps app the cleaner chooses.
        LSApplicationQueriesSchemes: ["comgooglemaps", "waze"],
      },
    },
    android: {
      package: identity.id,
      adaptiveIcon: {
        backgroundColor: VIOLET,
        foregroundImage: "./assets/images/android-icon-foreground.png",
        monochromeImage: "./assets/images/android-icon-monochrome.png",
      },
      predictiveBackGestureEnabled: false,
      // Only what the visit flow uses: photos (picker/camera), a location fix at check-in, notifications.
      permissions: ["android.permission.CAMERA", "android.permission.ACCESS_COARSE_LOCATION", "android.permission.ACCESS_FINE_LOCATION", "android.permission.POST_NOTIFICATIONS"],
      blockedPermissions: ["android.permission.ACCESS_BACKGROUND_LOCATION", "android.permission.RECORD_AUDIO", "android.permission.READ_CONTACTS"],
    },
    plugins: [
      "expo-router",
      ["expo-splash-screen", { backgroundColor: "#FFFFFF", image: "./assets/images/splash-icon.png", imageWidth: 96, dark: { backgroundColor: "#0E0B1A", image: "./assets/images/splash-icon.png" } }],
      "@clerk/expo",
      "expo-secure-store",
      "expo-sqlite",
      ["expo-notifications", { color: VIOLET, defaultChannel: "default" }],
      ["expo-location", { locationWhenInUsePermission: "Selestial records where you check in and out of a visit, only when you tap it.", locationAlwaysAndWhenInUsePermission: false, locationAlwaysPermission: false, isIosBackgroundLocationEnabled: false, isAndroidBackgroundLocationEnabled: false }],
      ["expo-image-picker", { photosPermission: "Selestial attaches the photos you choose to your visit.", cameraPermission: "Selestial takes visit photos when you tap Add photo.", microphonePermission: false }],
    ],
    experiments: { typedRoutes: true, reactCompiler: true },
    extra: {
      appEnv: env,
      brand: { violet: VIOLET, deepViolet: DEEP_VIOLET },
      ...(projectId ? { eas: { projectId } } : {}),
    },
  };
};
