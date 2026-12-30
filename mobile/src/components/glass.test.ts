/**
 * React Native drops a background gradient it can't parse without a warning, so a typo in one of the glass or aura
 * gradients would just draw nothing. These check every gradient string the app uses parses into the expected layers.
 */
import { themes } from "../lib/theme";
import { AURA, AUTH_GLOW, BEAM_GRADIENT, spotlightGradient } from "./glass";

// Jest hoists this above the imports: the glass module asks the native side whether Liquid Glass exists.
jest.mock("expo-glass-effect", () => ({ GlassView: () => null, isLiquidGlassAvailable: () => false, isGlassEffectAPIAvailable: () => false }));

// React Native's own parser for `backgroundImage`, the one the native views use. It is internal, so it has no types.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const parse = require("react-native/Libraries/StyleSheet/processBackgroundImage").default as (css: string) => { type: string }[];

function layers(css: string) {
  return parse(css);
}

test("the aura is three radial glows over a linear base", () => {
  expect(layers(AURA).map((layer) => layer.type)).toEqual(["radial-gradient", "radial-gradient", "radial-gradient", "linear-gradient"]);
});

test("the sign-in glows parse in both themes", () => {
  expect(layers(AUTH_GLOW.light)).toHaveLength(2);
  expect(layers(AUTH_GLOW.dark)).toHaveLength(2);
});

test("the glass sheen parses in both themes", () => {
  expect(layers(themes.light.glass.sheen)).toHaveLength(1);
  expect(layers(themes.dark.glass.sheen)).toHaveLength(1);
});

test("the spotlight and beam gradients parse", () => {
  expect(layers(spotlightGradient("rgba(104, 56, 239, 0.16)"))).toHaveLength(1);
  expect(layers(BEAM_GRADIENT)).toHaveLength(1);
});
