/**
 * The app's building blocks. Every screen is made from these, so spacing, type, touch targets, accessibility labels,
 * loading, empty, offline and error states look and behave the same everywhere.
 */
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { radius, space, TOUCH, type, useTheme } from "../lib/theme";

export type IconName = keyof typeof Ionicons.glyphMap;

export function Screen({ children, refreshing, onRefresh, scroll = true, edges = ["top"] }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; scroll?: boolean; edges?: ("top" | "bottom")[] }) {
  const theme = useTheme();
  const body = scroll ? (
    <ScrollView
      contentContainerStyle={{ padding: space.xl, paddingBottom: space.xxxl * 2, gap: space.lg }}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing ?? false} onRefresh={onRefresh} tintColor={theme.color.accent} /> : undefined}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : (
    <View style={{ flex: 1, padding: space.xl, gap: space.lg }}>{children}</View>
  );
  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: theme.color.background }}>
      {body}
    </SafeAreaView>
  );
}

type Variant = keyof typeof type;
export function T({ children, variant = "body", muted, color, style, numberOfLines, accessibilityRole }: { children: ReactNode; variant?: Variant; muted?: boolean; color?: string; style?: StyleProp<TextStyle>; numberOfLines?: number; accessibilityRole?: "header" | "text" }) {
  const theme = useTheme();
  return (
    <Text numberOfLines={numberOfLines} accessibilityRole={accessibilityRole} style={[type[variant], { color: color ?? (muted ? theme.color.textMuted : theme.color.text) }, style]}>
      {children}
    </Text>
  );
}

export function Heading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <View style={styles.rowBetween}>
      <T variant="heading" accessibilityRole="header">
        {children}
      </T>
      {action}
    </View>
  );
}

export function Card({ children, style, onPress, accessibilityLabel }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; accessibilityLabel?: string }) {
  const theme = useTheme();
  const base = [styles.card, { backgroundColor: theme.color.surface, borderColor: theme.color.line }, style];
  if (!onPress) return <View style={base}>{children}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} style={({ pressed }) => [base, pressed && { opacity: 0.85 }]}>
      {children}
    </Pressable>
  );
}

export function HeroCard({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <LinearGradient colors={theme.color.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
      {children}
    </LinearGradient>
  );
}

export function Button({ title, onPress, variant = "primary", busy, disabled, icon, accessibilityHint, compact }: { title: string; onPress: () => void; variant?: "primary" | "secondary" | "danger" | "ghost"; busy?: boolean; disabled?: boolean; icon?: IconName; accessibilityHint?: string; compact?: boolean }) {
  const theme = useTheme();
  const colors = {
    primary: { bg: theme.color.accent, fg: theme.color.textOnAccent, border: theme.color.accent },
    secondary: { bg: theme.color.surface, fg: theme.color.accentStrong, border: theme.color.line },
    danger: { bg: theme.color.dangerSoft, fg: theme.color.danger, border: theme.color.dangerSoft },
    ghost: { bg: "transparent", fg: theme.color.accent, border: "transparent" },
  }[variant];
  const off = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => [styles.button, compact && styles.buttonCompact, { backgroundColor: colors.bg, borderColor: colors.border, opacity: off ? 0.5 : pressed ? 0.85 : 1 }]}
    >
      {busy ? <ActivityIndicator color={colors.fg} /> : icon ? <Ionicons name={icon} size={18} color={colors.fg} /> : null}
      <T variant="bodyStrong" color={colors.fg}>
        {title}
      </T>
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, badge }: { icon: IconName; label: string; onPress: () => void; badge?: number }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={badge ? `${label}, ${badge} unread` : label} hitSlop={8} style={({ pressed }) => [styles.iconButton, { backgroundColor: theme.color.surface, borderColor: theme.color.line, opacity: pressed ? 0.7 : 1 }]}>
      <Ionicons name={icon} size={22} color={theme.color.text} />
      {badge ? (
        <View style={[styles.badgeDot, { backgroundColor: theme.color.accent }]}>
          <Text style={[type.metaStrong, { color: theme.color.textOnAccent, fontSize: 11, lineHeight: 14 }]}>{badge > 9 ? "9+" : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

export function Row({ title, subtitle, meta, icon, onPress, right, accessibilityLabel }: { title: string; subtitle?: string | null; meta?: string | null; icon?: IconName; onPress?: () => void; right?: ReactNode; accessibilityLabel?: string }) {
  const theme = useTheme();
  const content = (
    <>
      {icon ? (
        <View style={[styles.rowIcon, { backgroundColor: theme.color.accentSoft }]}>
          <Ionicons name={icon} size={18} color={theme.color.accentStrong} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="bodyStrong" numberOfLines={2}>
          {title}
        </T>
        {subtitle ? (
          <T variant="meta" muted numberOfLines={3}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {meta ? (
        <T variant="meta" muted>
          {meta}
        </T>
      ) : null}
      {right}
      {onPress ? <Ionicons name="chevron-forward" size={18} color={theme.color.textMuted} /> : null}
    </>
  );
  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? [title, subtitle, meta].filter(Boolean).join(", ")} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      {content}
    </Pressable>
  );
}

export function Divider() {
  const theme = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.color.line }} />;
}

export type Tone = "neutral" | "accent" | "success" | "warning" | "danger";
export function Pill({ label, tone = "neutral" }: { label: string; tone?: Tone }) {
  const theme = useTheme();
  const map = {
    neutral: [theme.color.surfaceMuted, theme.color.textMuted],
    accent: [theme.color.accentSoft, theme.color.accentStrong],
    success: [theme.color.successSoft, theme.color.success],
    warning: [theme.color.warningSoft, theme.color.warning],
    danger: [theme.color.dangerSoft, theme.color.danger],
  }[tone];
  return (
    <View style={[styles.pill, { backgroundColor: map[0] }]}>
      <T variant="metaStrong" color={map[1]}>
        {label}
      </T>
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={label} style={[styles.chip, { backgroundColor: selected ? theme.color.accent : theme.color.surface, borderColor: selected ? theme.color.accent : theme.color.line }]}>
      <T variant="metaStrong" color={selected ? theme.color.textOnAccent : theme.color.text}>
        {label}
      </T>
    </Pressable>
  );
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let live = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => live && setReduced(value));
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => {
      live = false;
      sub.remove();
    };
  }, []);
  return reduced;
}

/** Shown only while the first data loads; never as a stand-in for real content. */
export function Skeleton({ lines = 3 }: { lines?: number }) {
  const theme = useTheme();
  const [pulse] = useState(() => new Animated.Value(0.5));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }), Animated.timing(pulse, { toValue: 0.5, duration: 700, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);
  return (
    <View accessible accessibilityLabel="Loading" accessibilityRole="progressbar" style={{ gap: space.md }}>
      {Array.from({ length: lines }, (_, i) => (
        <Animated.View key={i} style={{ height: i === 0 ? 120 : 56, borderRadius: radius.lg, backgroundColor: theme.color.surfaceMuted, opacity: pulse }} />
      ))}
    </View>
  );
}

export function Empty({ icon = "leaf-outline", title, body, action }: { icon?: IconName; title: string; body?: string; action?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.empty} accessible accessibilityLabel={[title, body].filter(Boolean).join(". ")}>
      <Ionicons name={icon} size={28} color={theme.color.textMuted} />
      <T variant="bodyStrong" style={{ textAlign: "center" }}>
        {title}
      </T>
      {body ? (
        <T muted style={{ textAlign: "center" }}>
          {body}
        </T>
      ) : null}
      {action}
    </View>
  );
}

export function Notice({ tone = "neutral", title, body, action }: { tone?: Tone; title: string; body?: string | null; action?: ReactNode }) {
  const theme = useTheme();
  const bg = { neutral: theme.color.surfaceMuted, accent: theme.color.accentSoft, success: theme.color.successSoft, warning: theme.color.warningSoft, danger: theme.color.dangerSoft }[tone];
  const fg = { neutral: theme.color.text, accent: theme.color.accentStrong, success: theme.color.success, warning: theme.color.warning, danger: theme.color.danger }[tone];
  return (
    <View style={[styles.notice, { backgroundColor: bg }]} accessibilityRole="alert">
      <T variant="bodyStrong" color={fg}>
        {title}
      </T>
      {body ? <T color={fg}>{body}</T> : null}
      {action}
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <Notice tone="danger" title="Something went wrong" body={message} action={onRetry ? <Button title="Try again" variant="secondary" onPress={onRetry} compact /> : undefined} />;
}

export function OfflineBanner({ waiting }: { waiting?: number }) {
  return <Notice tone="warning" title="You're offline" body={waiting ? `${waiting} ${waiting === 1 ? "change is" : "changes are"} saved on this phone and will send when you're back online.` : "What you see may be out of date. Changes that need the server will wait."} />;
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const theme = useTheme();
  return (
    <View style={{ gap: space.xs }}>
      <T variant="metaStrong" muted>
        {label}
      </T>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.color.textMuted}
        {...props}
        style={[type.body, styles.input, { color: theme.color.text, backgroundColor: theme.color.surface, borderColor: theme.color.line }, props.multiline && { minHeight: 96, textAlignVertical: "top" }]}
      />
    </View>
  );
}

export function Stat({ label, value, onPress, light }: { label: string; value: string | number; onPress?: () => void; light?: boolean }) {
  const theme = useTheme();
  const color = light ? theme.color.textOnAccent : theme.color.text;
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole={onPress ? "button" : "text"} accessibilityLabel={`${label}: ${value}`} style={({ pressed }) => [styles.stat, light && { backgroundColor: "rgba(255,255,255,0.14)" }, pressed && { opacity: 0.75 }]}>
      <Text style={[type.title, { color, fontVariant: ["tabular-nums"] }]}>{value}</Text>
      <Text style={[type.meta, { color, opacity: 0.85 }]}>{label}</Text>
    </Pressable>
  );
}

export const styles = StyleSheet.create({
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md },
  hero: { borderRadius: radius.hero, padding: space.xl, gap: space.lg },
  button: { minHeight: TOUCH, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.lg, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  buttonCompact: { alignSelf: "flex-start" },
  iconButton: { width: TOUCH, height: TOUCH, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  badgeDot: { position: "absolute", top: 4, right: 4, minWidth: 18, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  row: { minHeight: TOUCH + 8, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  rowIcon: { width: 36, height: 36, borderRadius: radius.md, alignItems: "center", justifyContent: "center" },
  pill: { borderRadius: radius.pill, paddingHorizontal: space.sm + 2, paddingVertical: 3, alignSelf: "flex-start" },
  chip: { minHeight: 36, borderRadius: radius.pill, borderWidth: 1, paddingHorizontal: space.md, justifyContent: "center" },
  empty: { alignItems: "center", gap: space.sm, paddingVertical: space.xxxl, paddingHorizontal: space.xl },
  notice: { borderRadius: radius.md, padding: space.lg, gap: space.sm },
  input: { minHeight: TOUCH, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, paddingVertical: space.sm },
  stat: { flex: 1, borderRadius: radius.md, padding: space.md, gap: 2, minHeight: TOUCH + 16 },
});
