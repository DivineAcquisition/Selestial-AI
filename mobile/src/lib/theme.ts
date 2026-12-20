/**
 * Design tokens for the app, light and dark, taken from the Selestial workspace's design system
 * (docs/design-system/01-foundations.md, implemented for the web in src/app/globals.css). Screens use these through
 * useTheme(); no screen hardcodes a color, size or spacing value.
 *
 * The same rules as the web: calm by default (one filled action per view, neutral pressed states), lavender only for
 * what is selected or is agent work, status said in words first with colour repeating it, and roles rather than raw
 * colours.
 */
import { useColorScheme, type TextStyle } from "react-native";

/** Inter, the workspace's typeface. Loaded once in the root layout (see FONTS); weights map to the nearest file. */
export const font = {
  regular: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
} as const;

type Roles = {
  /** Page background behind cards. */
  canvas: string;
  /** Cards, panels, bars. */
  surface: string;
  /** Neutral fills: subtle buttons, incoming bubbles, neutral badges, skeletons. */
  surfaceSecondary: string;
  surfaceTertiary: string;
  /** Deep Plum: a person's own reply. */
  surfaceInverse: string;
  /** Fields. */
  field: string;

  heading: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  textDisabled: string;
  textInverse: string;
  textOnBrand: string;

  lineSubtle: string;
  line: string;
  lineStrong: string;
  lineField: string;
  lineFocus: string;

  pressed: string;
  selected: string;

  brand: string;
  brandPressed: string;
  /** Text and icons on brand-soft fills (counts, the ai button, agent badges). */
  brandOnSoft: string;
  brandSoft: string;
  brandSubtle: string;
  /** Eyebrows and section labels. */
  brandLabel: string;

  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  danger: string;
  dangerSoft: string;
  dangerPressed: string;
  info: string;
  infoSoft: string;
};

export type Theme = {
  dark: boolean;
  color: Roles;
  /** Box shadows by step; `none` where the theme draws edges instead (dark panels). */
  elevation: { xs: string; sm: string; md: string; lg: string; focus: string };
  /**
   * Glass where the platform has no live blur (Android, iOS before 26): a near-opaque tint, a hairline edge, a light
   * catch along the top and a soft sheen, as the web's `bg-background/95 backdrop-blur` bars. On iOS 26 the system's
   * own Liquid Glass is drawn instead.
   */
  glass: { fill: string; edge: string; highlight: string; sheen: string };
};

const light: Theme = {
  dark: false,
  color: {
    canvas: "#f8f9fc",
    surface: "#ffffff",
    surfaceSecondary: "#f4f5f7",
    surfaceTertiary: "#eceef2",
    surfaceInverse: "#211a35",
    field: "#ffffff",

    heading: "#171520",
    text: "#211a35",
    textSecondary: "#505766",
    textTertiary: "#626b7a",
    textDisabled: "#949baa",
    textInverse: "#ffffff",
    textOnBrand: "#ffffff",

    lineSubtle: "#eceef2",
    line: "#dfe2e8",
    lineStrong: "#c8cdd7",
    lineField: "#898f9e",
    lineFocus: "#6838ef",

    pressed: "#e9ebf0",
    selected: "#eee8ff",

    brand: "#6838ef",
    brandPressed: "#5126c7",
    brandOnSoft: "#5126c7",
    brandSoft: "#eee8ff",
    brandSubtle: "#f6f3ff",
    brandLabel: "#5126c7",

    success: "#087653",
    successSoft: "#e7f5ef",
    warning: "#995800",
    warningSoft: "#fdf3e3",
    danger: "#c52b36",
    dangerSoft: "#fdecec",
    dangerPressed: "#951f28",
    info: "#245cbe",
    infoSoft: "#eaf1fc",
  },
  elevation: {
    xs: "0px 1px 2px rgba(16, 24, 40, 0.04)",
    sm: "0px 1px 2px rgba(16, 24, 40, 0.04), 0px 2px 4px rgba(16, 24, 40, 0.03)",
    md: "0px 2px 4px rgba(16, 24, 40, 0.04), 0px 6px 12px rgba(16, 24, 40, 0.06)",
    lg: "0px 4px 8px rgba(16, 24, 40, 0.05), 0px 12px 28px rgba(16, 24, 40, 0.09)",
    focus: "0px 0px 0px 3px rgba(104, 56, 239, 0.16)",
  },
  glass: {
    fill: "rgba(255, 255, 255, 0.94)",
    edge: "rgba(23, 21, 32, 0.09)",
    highlight: "inset 0px 1px 0px rgba(255, 255, 255, 0.9)",
    sheen: "linear-gradient(180deg, rgba(255, 255, 255, 0.5) 0%, rgba(255, 255, 255, 0) 70%)",
  },
};

const dark: Theme = {
  dark: true,
  color: {
    canvas: "#07070b",
    surface: "#0b0a11",
    surfaceSecondary: "#100f18",
    surfaceTertiary: "#16151f",
    surfaceInverse: "#f6f4ff",
    field: "#100f18",

    heading: "#ffffff",
    text: "#e4e4ea",
    textSecondary: "#a8a8b2",
    textTertiary: "#9a9aa3",
    textDisabled: "#5f5e6b",
    textInverse: "#211a35",
    textOnBrand: "#ffffff",

    lineSubtle: "rgba(255, 255, 255, 0.06)",
    line: "rgba(255, 255, 255, 0.10)",
    lineStrong: "rgba(255, 255, 255, 0.16)",
    lineField: "#6b6a78",
    lineFocus: "#8e6df6",

    pressed: "rgba(255, 255, 255, 0.07)",
    selected: "rgba(104, 56, 239, 0.2)",

    brand: "#6838ef",
    brandPressed: "#5126c7",
    brandOnSoft: "#cfc2ff",
    brandSoft: "rgba(104, 56, 239, 0.2)",
    brandSubtle: "rgba(104, 56, 239, 0.1)",
    brandLabel: "#b39eff",

    success: "#52d6a4",
    successSoft: "rgba(82, 214, 164, 0.12)",
    warning: "#f0b45c",
    warningSoft: "rgba(240, 180, 92, 0.12)",
    danger: "#f87171",
    dangerSoft: "rgba(248, 113, 113, 0.12)",
    dangerPressed: "#951f28",
    info: "#7aa7ff",
    infoSoft: "rgba(122, 167, 255, 0.12)",
  },
  elevation: {
    xs: "none",
    sm: "0px 1px 2px rgba(0, 0, 0, 0.32), 0px 2px 4px rgba(0, 0, 0, 0.2)",
    md: "0px 2px 4px rgba(0, 0, 0, 0.32), 0px 6px 12px rgba(0, 0, 0, 0.3)",
    lg: "0px 4px 8px rgba(0, 0, 0, 0.36), 0px 12px 28px rgba(0, 0, 0, 0.42)",
    focus: "0px 0px 0px 3px rgba(142, 109, 246, 0.32)",
  },
  glass: {
    fill: "rgba(11, 10, 17, 0.92)",
    edge: "rgba(255, 255, 255, 0.09)",
    highlight: "inset 0px 1px 0px rgba(255, 255, 255, 0.05)",
    sheen: "linear-gradient(180deg, rgba(255, 255, 255, 0.04) 0%, rgba(255, 255, 255, 0) 70%)",
  },
};

/** 4-point rhythm; page gutter 16 on a phone (the web's 24 is its desk comfort). */
export const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;
/** Buttons, fields, chips 8; badges 6; cards and rows 11; panels and dialogs 14. Avatars are round. */
export const radius = { badge: 6, control: 8, row: 11, card: 14, round: 999 } as const;
/** Control heights from the workspace's scale (32 / 40 / 44). Every touch target reaches 44 with hit slop. */
export const control = { sm: 32, md: 40, lg: 44 } as const;
export const TOUCH = 44;
/** Durations and easings from the workspace (ms). */
export const motion = { instant: 80, fast: 120, base: 180, slow: 260, slower: 320 } as const;

const tabular = { fontVariant: ["tabular-nums"] as TextStyle["fontVariant"] };

/**
 * The workspace's type scale. Sizes scale with Dynamic Type / font scale (allowFontScaling stays on). Inter's
 * variable weights (440-650) map to the nearest static file: 440-480 Regular, 520-550 Medium, 600-650 SemiBold.
 */
export const type = {
  /** 30/38: the one figure a panel is about. */
  display: { fontFamily: font.semibold, fontSize: 30, lineHeight: 38, letterSpacing: -0.9, ...tabular },
  /** 26/34: a screen's title. */
  page: { fontFamily: font.semibold, fontSize: 26, lineHeight: 34, letterSpacing: -0.52 },
  /** 18/26: section headings and a card's title. */
  section: { fontFamily: font.semibold, fontSize: 18, lineHeight: 26, letterSpacing: -0.27 },
  /** 16/24: a row's or card's own name. */
  card: { fontFamily: font.semibold, fontSize: 16, lineHeight: 24, letterSpacing: -0.16 },
  /** 24/30: a figure in a tile. */
  figure: { fontFamily: font.semibold, fontSize: 24, lineHeight: 30, letterSpacing: -0.5, ...tabular },
  body: { fontFamily: font.regular, fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontFamily: font.medium, fontSize: 15, lineHeight: 22 },
  ui: { fontFamily: font.regular, fontSize: 14, lineHeight: 20 },
  uiStrong: { fontFamily: font.medium, fontSize: 14, lineHeight: 20 },
  button: { fontFamily: font.medium, fontSize: 15, lineHeight: 20 },
  support: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  supportStrong: { fontFamily: font.medium, fontSize: 13, lineHeight: 18 },
  meta: { fontFamily: font.regular, fontSize: 12, lineHeight: 16, letterSpacing: 0.06, ...tabular },
  metaStrong: { fontFamily: font.medium, fontSize: 12, lineHeight: 16, letterSpacing: 0.06, ...tabular },
  /** Fields and the composer: 16 on a phone. */
  input: { fontFamily: font.regular, fontSize: 16, lineHeight: 22 },
} satisfies Record<string, TextStyle>;

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

export const themes = { light, dark };
