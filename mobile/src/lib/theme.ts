/**
 * Design tokens for the app (light and dark). Screens use these through useTheme(); no screen hardcodes a color, size
 * or spacing value. Brand: white surfaces, cloud background, ink text, violet actions.
 */
import { useColorScheme } from "react-native";

export const palette = {
  white: "#FFFFFF",
  cloud: "#F8F9FC",
  ink: "#14111F",
  violet: "#6838EF",
  deepViolet: "#5126C7",
  lavender: "#EEE8FF",
  night: "#0E0B1A",
  nightRaised: "#1A1628",
  nightLine: "#2C2640",
};

export type Theme = {
  dark: boolean;
  color: {
    background: string;
    surface: string;
    surfaceMuted: string;
    text: string;
    textMuted: string;
    textOnAccent: string;
    accent: string;
    accentStrong: string;
    accentSoft: string;
    line: string;
    success: string;
    successSoft: string;
    warning: string;
    warningSoft: string;
    danger: string;
    dangerSoft: string;
    gradient: [string, string];
  };
};

const light: Theme = {
  dark: false,
  color: {
    background: palette.cloud,
    surface: palette.white,
    surfaceMuted: "#F1F2F7",
    text: palette.ink,
    textMuted: "#5E5A6E",
    textOnAccent: palette.white,
    accent: palette.violet,
    accentStrong: palette.deepViolet,
    accentSoft: palette.lavender,
    line: "#E4E5EE",
    success: "#1B7F4B",
    successSoft: "#E3F5EB",
    warning: "#8A5A00",
    warningSoft: "#FFF3D6",
    danger: "#B42318",
    dangerSoft: "#FDE8E6",
    gradient: [palette.violet, palette.deepViolet],
  },
};

const dark: Theme = {
  dark: true,
  color: {
    background: palette.night,
    surface: palette.nightRaised,
    surfaceMuted: "#231E34",
    text: "#F4F2FA",
    textMuted: "#A9A3BC",
    textOnAccent: palette.white,
    accent: "#8B66FF",
    accentStrong: palette.violet,
    accentSoft: "#2A2147",
    line: palette.nightLine,
    success: "#5BD19A",
    successSoft: "#173226",
    warning: "#F2C25B",
    warningSoft: "#3A2E12",
    danger: "#FF8A80",
    dangerSoft: "#3D1C1A",
    gradient: [palette.violet, palette.deepViolet],
  },
};

/** 8-point rhythm; gutters 20. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, hero: 20, pill: 999 } as const;
/** Minimum touch target: 44pt (iOS) / 48dp (Android); 48 covers both. */
export const TOUCH = 48;

/** Type scale. Sizes scale with Dynamic Type / font scale (allowFontScaling stays on). */
export const type = {
  display: { fontSize: 30, lineHeight: 36, fontWeight: "700" as const, letterSpacing: -0.4 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: "700" as const },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: "600" as const },
  body: { fontSize: 16, lineHeight: 22, fontWeight: "400" as const },
  bodyStrong: { fontSize: 16, lineHeight: 22, fontWeight: "600" as const },
  meta: { fontSize: 13, lineHeight: 18, fontWeight: "400" as const },
  metaStrong: { fontSize: 13, lineHeight: 18, fontWeight: "600" as const },
  money: { fontSize: 34, lineHeight: 40, fontWeight: "700" as const, fontVariant: ["tabular-nums" as const] },
};

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

export const themes = { light, dark };
