/**
 * Glass and light: the app's versions of the Magic UI pieces the web app uses (src/components/ui/magic-card.tsx,
 * border-beam.tsx, blur-fade.tsx) and of its glass surfaces (the `backdrop-blur` bars and `.auth-glass` panels in
 * src/app/globals.css), drawn natively. Magic UI itself is a web library (DOM, CSS masks, motion/react), so nothing here
 * imports it.
 *
 * The rules the web keeps, kept here too:
 * - Glass is for chrome that content passes under (the tab bar, the top bar, the composer) and for panels on the aura.
 * - A light runs round a card only while a request is really under way (BorderBeam), and a dot pulses only while an
 *   agent is really working. Nothing moves for decoration.
 * - Reduce Motion stops every loop; Reduce Transparency turns glass into a solid surface.
 *
 * On iOS 26 the system's Liquid Glass is used (expo-glass-effect, already in the native build). Elsewhere there is no
 * live blur without another native module, so the glass is a near-opaque tint with an edge, a light catch and a sheen.
 */
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";

import { useReducedMotion, useReducedTransparency } from "../lib/a11y";
import { font, motion, radius, space, type, useTheme } from "../lib/theme";

/** True on iOS 26 and later, where the system draws real Liquid Glass. Checked once: it can't change while running. */
export const LIQUID_GLASS = Platform.OS === "ios" && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/** The web's dark aura (src/components/app/billing/paywall-art.tsx AURA_DARK), as React Native gradients. */
export const AURA =
  "radial-gradient(38% 55% at 56% 32%, rgba(76, 52, 214, 0.95) 0%, rgba(52, 34, 160, 0.6) 45%, transparent 78%), " +
  "radial-gradient(22% 60% at 104% 22%, #d6c9ff 0%, rgba(168, 140, 255, 0.75) 40%, transparent 85%), " +
  "radial-gradient(30% 40% at 100% 100%, rgba(110, 72, 240, 0.55) 0%, transparent 80%), " +
  "linear-gradient(90deg, #06051a 0%, #0c0a2a 45%, #120e3a 100%)";

/** The sign-in page's two soft lavender glows behind its card (globals.css `.auth-page`). */
export const AUTH_GLOW = {
  light: "radial-gradient(90% 45% at 105% -5%, rgba(156, 125, 255, 0.3) 0%, transparent 62%), radial-gradient(80% 40% at -10% 105%, rgba(201, 184, 255, 0.28) 0%, transparent 62%)",
  dark: "radial-gradient(90% 45% at 105% -5%, rgba(104, 56, 239, 0.22) 0%, transparent 62%), radial-gradient(80% 40% at -10% 105%, rgba(104, 56, 239, 0.14) 0%, transparent 62%)",
};

/** The beam: clear for half its width, then lavender into violet at the leading edge. */
export const BEAM_GRADIENT = "linear-gradient(90deg, transparent 0%, transparent 52%, rgba(179, 158, 255, 0.85) 78%, #6838ef 100%)";
/** The spotlight under a finger: a soft circle of `color` fading to nothing at its edge. */
export const spotlightGradient = (color: string) => `radial-gradient(circle closest-side, ${color} 0%, transparent 100%)`;

type Edge = "top" | "bottom" | "all" | "none";

/**
 * A glass surface. `shown` fades the glass in and out (a top bar shows it only once content scrolls under it) while
 * the children stay put. `edge` says where the hairline goes: a bottom bar has it on top, a top bar underneath.
 */
export function Glass({ children, style, edge = "all", shown = true, rounded }: { children?: ReactNode; style?: StyleProp<ViewStyle>; edge?: Edge; shown?: boolean; rounded?: number }) {
  const theme = useTheme();
  const solid = useReducedTransparency();
  const reduced = useReducedMotion();
  const [fade] = useState(() => new Animated.Value(shown ? 1 : 0));
  useEffect(() => {
    Animated.timing(fade, { toValue: shown ? 1 : 0, duration: reduced ? 0 : motion.base, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [fade, shown, reduced]);

  const line = { borderColor: theme.glass.edge, borderTopWidth: edge === "top" || edge === "all" ? StyleSheet.hairlineWidth : 0, borderBottomWidth: edge === "bottom" || edge === "all" ? StyleSheet.hairlineWidth : 0, borderLeftWidth: edge === "all" ? StyleSheet.hairlineWidth : 0, borderRightWidth: edge === "all" ? StyleSheet.hairlineWidth : 0 };
  const corner = rounded ? { borderRadius: rounded } : null;
  const layer = solid ? (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, corner, line, { backgroundColor: theme.color.surface, opacity: fade }]} />
  ) : LIQUID_GLASS ? (
    <GlassView pointerEvents="none" glassEffectStyle={{ style: shown ? "regular" : "none", animate: !reduced }} colorScheme={theme.dark ? "dark" : "light"} style={[StyleSheet.absoluteFill, corner]} />
  ) : (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, corner, line, { backgroundColor: theme.glass.fill, backgroundImage: theme.glass.sheen, boxShadow: theme.glass.highlight, opacity: fade }]} />
  );
  return (
    <View style={[corner, style]}>
      {layer}
      {children}
    </View>
  );
}

/** The dark aura, clipped to its box. Words on it are white; panels on it are GlassPanel. */
export function Aura({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.aura, { backgroundImage: AURA }, style]}>{children}</View>;
}

/** A panel on the aura (`.auth-glass`): a breath of white, a pale edge and a light catch along the top. */
export function GlassPanel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.glassPanel, style]}>{children}</View>;
}

/** The button on the aura (the web's AURA_BUTTON): white, with the aura's deep violet for its words. */
export function AuraButton({ title, onPress, accessibilityHint }: { title: string; onPress: () => void; accessibilityHint?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityHint={accessibilityHint} hitSlop={4} style={({ pressed }) => [styles.auraButton, { backgroundColor: pressed ? "#f3efff" : "#ffffff" }]}>
      <Text style={[type.button, { fontFamily: font.semibold, color: "#2a1c78" }]}>{title}</Text>
    </Pressable>
  );
}

/** Words on the aura, at the web's opacities: 100 for titles, 65 for leads, 55 for eyebrows. */
export const onAura = { title: "#ffffff", lead: "rgba(255, 255, 255, 0.68)", eyebrow: "rgba(255, 255, 255, 0.58)", line: "rgba(255, 255, 255, 0.15)" } as const;

/**
 * Magic Card, for touch: where a finger lands on a card, a soft light gathers under it and fades when it lifts.
 * Returns the handlers for the card's Pressable and the layer to draw inside it (the card clips it).
 */
export function useSpotlight(tone: "neutral" | "brand" = "neutral") {
  const theme = useTheme();
  const [glow] = useState(() => new Animated.Value(0));
  const [at, setAt] = useState({ x: 0, y: 0 });
  const color = tone === "brand" ? (theme.dark ? "rgba(142, 109, 246, 0.3)" : "rgba(104, 56, 239, 0.16)") : theme.dark ? "rgba(255, 255, 255, 0.07)" : "rgba(33, 26, 53, 0.06)";
  const to = (value: number, duration: number) => Animated.timing(glow, { toValue: value, duration, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  return {
    onPressIn: (event: GestureResponderEvent) => {
      setAt({ x: event.nativeEvent.locationX, y: event.nativeEvent.locationY });
      to(1, motion.instant);
    },
    onPressOut: () => to(0, motion.slow),
    layer: <Animated.View pointerEvents="none" style={[styles.spot, { left: at.x - SPOT / 2, top: at.y - SPOT / 2, backgroundImage: spotlightGradient(color), opacity: glow }]} />,
  };
}
const SPOT = 280;

/**
 * Border Beam: a violet light that runs round a card's edge, shown only while `active` (a request under way). The
 * card is drawn inside a 1.5-wide frame; the light is a gradient turning behind it, so only the frame shows it.
 */
export function BorderBeam({ active, children, rounded = radius.card, style }: { active: boolean; children: ReactNode; rounded?: number; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const [turn] = useState(() => new Animated.Value(0));
  const [size, setSize] = useState(0);
  const loop = useRef<Animated.CompositeAnimation | null>(null);
  useEffect(() => {
    loop.current?.stop();
    if (!active || reduced) return;
    turn.setValue(0);
    loop.current = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 4000, easing: Easing.linear, useNativeDriver: true }));
    loop.current.start();
    return () => loop.current?.stop();
  }, [active, reduced, turn]);
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize(Math.ceil(Math.hypot(width, height)));
  };
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <View onLayout={onLayout} style={[{ borderRadius: rounded + BEAM, padding: BEAM, overflow: "hidden" }, style]}>
      {active && size > 0 ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
          <Animated.View
            style={{
              width: size,
              height: size,
              // With Reduce Motion the light holds still on the top-right corner; the card still says it's working in words.
              transform: [{ rotate: reduced ? "45deg" : rotate }],
              backgroundImage: BEAM_GRADIENT,
            }}
          />
        </View>
      ) : null}
      {children}
    </View>
  );
}
const BEAM = 1.5;

/** Blur Fade's entrance, without the blur: the view rises 8 and fades in once, or simply appears with Reduce Motion. */
export function Rise({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: StyleProp<ViewStyle> }) {
  const reduced = useReducedMotion();
  const [shown] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(shown, { toValue: 1, duration: reduced ? 0 : motion.slower, delay: reduced ? 0 : delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [shown, reduced, delay]);
  const translateY = shown.interpolate({ inputRange: [0, 1], outputRange: [8, 0] });
  return <Animated.View style={[style, { opacity: shown, transform: [{ translateY }] }]}>{children}</Animated.View>;
}

/** The working dot (`.auth-dot`): a small dot in the current colour with a ring that swells and fades while work runs. */
export function PulseDot({ color, live = true, size = 6 }: { color: string; live?: boolean; size?: number }) {
  const reduced = useReducedMotion();
  const [ring] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!live || reduced) return;
    const loop = Animated.loop(Animated.timing(ring, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => {
      loop.stop();
      ring.setValue(0);
    };
  }, [live, reduced, ring]);
  const scale = ring.interpolate({ inputRange: [0, 1], outputRange: [1, 2.2] });
  const opacity = ring.interpolate({ inputRange: [0, 1], outputRange: [live && !reduced ? 0.55 : 0, 0] });
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: size, backgroundColor: color, opacity, transform: [{ scale }] }]} />
      <View style={[StyleSheet.absoluteFill, { borderRadius: size, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  aura: { borderRadius: radius.card, overflow: "hidden", padding: space.lg, gap: space.md },
  glassPanel: {
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: "rgba(233, 228, 255, 0.14)",
    backgroundColor: "rgba(255, 255, 255, 0.045)",
    boxShadow: "inset 0px 1px 0px rgba(255, 255, 255, 0.07)",
    padding: space.md,
    gap: space.xs,
  },
  auraButton: { minHeight: 40, borderRadius: radius.control, paddingHorizontal: space.lg, alignItems: "center", justifyContent: "center", alignSelf: "flex-start", boxShadow: "0px 1px 2px rgba(6, 5, 26, 0.25)" },
  spot: { position: "absolute", width: SPOT, height: SPOT },
});
