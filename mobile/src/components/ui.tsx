/**
 * The app's building blocks, in the Selestial workspace's look (docs/design-system). Every screen is made from these,
 * so spacing, type, touch targets, accessibility labels, loading, empty, offline and error states look and behave the
 * same everywhere.
 *
 * The rules they carry: one filled (violet) action per view, an outlined button for the usual second action, neutral
 * pressed states, lavender only for what is selected or is agent work, square soft badges (no rounded pills), white
 * cards with a quiet edge, and status said in words with colour repeating it.
 */
import { Ionicons } from "@expo/vector-icons";
import { Children, createContext, Fragment, isValidElement, useContext, useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Platform,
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
import { BottomTabBarHeightContext } from "expo-router/tabs";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { useReducedMotion } from "../lib/a11y";
import { control, radius, space, TOUCH, type, useTheme, type Theme } from "../lib/theme";
import { Glass, PulseDot, useSpotlight } from "./glass";

export type IconName = keyof typeof Ionicons.glyphMap;
export type Tone = "neutral" | "accent" | "info" | "success" | "warning" | "danger";

/** Fill and ink for each tone, as the web's soft status chips. */
function toneColors(theme: Theme, tone: Tone): { bg: string; fg: string } {
  const c = theme.color;
  return {
    neutral: { bg: c.surfaceSecondary, fg: c.textTertiary },
    accent: { bg: c.brandSoft, fg: c.brandOnSoft },
    info: { bg: c.infoSoft, fg: c.info },
    success: { bg: c.successSoft, fg: c.success },
    warning: { bg: c.warningSoft, fg: c.warning },
    danger: { bg: c.dangerSoft, fg: c.danger },
  }[tone];
}

const HIT = { top: 6, bottom: 6, left: 6, right: 6 };

// ---------- Layout ----------

/** The pinned top bar's height below the status bar: a 44 row and 8 under it. */
export const BAR_HEIGHT = 52;

/**
 * A screen on the canvas. Inside a tab it leaves room for the glass tab bar, which content scrolls under. With `bar`
 * (the app header on a tab's first screen), that row is pinned at the top on glass that appears once content scrolls
 * beneath it, as the web's sticky headers do.
 */
export function Screen({ children, refreshing, onRefresh, scroll = true, edges = ["top"], bar, backdrop }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; scroll?: boolean; edges?: ("top" | "bottom")[]; bar?: ReactNode; backdrop?: string }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const tabBar = useContext(BottomTabBarHeightContext) ?? 0;
  const [under, setUnder] = useState(false);
  const top = bar ? insets.top + BAR_HEIGHT : 0;
  // iOS insets the content so pull-to-refresh appears below the bar; Android pads it and offsets the spinner.
  const ios = Platform.OS === "ios";
  const body = scroll ? (
    <ScrollView
      contentInset={ios && top ? { top } : undefined}
      contentOffset={ios && top ? { x: 0, y: -top } : undefined}
      automaticallyAdjustContentInsets={false}
      scrollIndicatorInsets={{ top, bottom: tabBar }}
      onScroll={bar ? (event) => setUnder(event.nativeEvent.contentOffset.y + (ios ? top : 0) > 2) : undefined}
      scrollEventThrottle={bar ? 32 : undefined}
      contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: space.sm + (ios ? 0 : top), paddingBottom: tabBar + space.xxxl * (tabBar ? 1 : 2), gap: space.lg }}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing ?? false} onRefresh={onRefresh} tintColor={theme.color.brand} progressViewOffset={top} /> : undefined}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  ) : (
    <View style={{ flex: 1, paddingHorizontal: space.lg, paddingTop: space.sm + top, paddingBottom: tabBar, gap: space.lg }}>{children}</View>
  );
  return (
    <SafeAreaView edges={bar ? edges.filter((edge) => edge !== "top") : edges} style={{ flex: 1, backgroundColor: theme.color.canvas, backgroundImage: backdrop }}>
      {body}
      {bar ? (
        <Glass edge="bottom" shown={under} style={[styles.bar, { height: top, paddingTop: insets.top }]}>
          {bar}
        </Glass>
      ) : null}
    </SafeAreaView>
  );
}

type Variant = keyof typeof type;
const HEADING_VARIANTS: readonly Variant[] = ["display", "page", "section", "card", "figure"];

/** Text. Headings take the heading ink; `muted` is the secondary ink, `faint` the tertiary. */
export function T({ children, variant = "body", muted, faint, color, style, numberOfLines, accessibilityRole }: { children: ReactNode; variant?: Variant; muted?: boolean; faint?: boolean; color?: string; style?: StyleProp<TextStyle>; numberOfLines?: number; accessibilityRole?: "header" | "text" }) {
  const theme = useTheme();
  const ink = color ?? (faint ? theme.color.textTertiary : muted ? theme.color.textSecondary : HEADING_VARIANTS.includes(variant) ? theme.color.heading : theme.color.text);
  return (
    <Text numberOfLines={numberOfLines} accessibilityRole={accessibilityRole} style={[type[variant], { color: ink }, style]}>
      {children}
    </Text>
  );
}

/**
 * A screen's title block, as the web's PageHeader: an optional eyebrow (the company and role, tappable to switch),
 * the title at the page size, and a lead line in the secondary ink.
 */
export function PageHeader({ title, lead, eyebrow, onEyebrowPress, eyebrowLabel, action, size = "page" }: { title: string; lead?: string | null; eyebrow?: string | null; onEyebrowPress?: () => void; eyebrowLabel?: string; action?: ReactNode; size?: "page" | "section" }) {
  const theme = useTheme();
  return (
    <View style={styles.rowBetween}>
      <View style={{ flex: 1, gap: space.xxs }}>
        {eyebrow ? (
          <Pressable onPress={onEyebrowPress} disabled={!onEyebrowPress} accessibilityRole={onEyebrowPress ? "button" : "text"} accessibilityLabel={eyebrowLabel ?? eyebrow} hitSlop={HIT} style={{ flexDirection: "row", alignItems: "center", gap: space.xs, alignSelf: "flex-start" }}>
            <T variant="metaStrong" color={theme.color.brandLabel}>
              {eyebrow}
            </T>
            {onEyebrowPress ? <Ionicons name="chevron-down" size={12} color={theme.color.brandLabel} /> : null}
          </Pressable>
        ) : null}
        <T variant={size} accessibilityRole="header">
          {title}
        </T>
        {lead ? (
          <T variant="ui" muted>
            {lead}
          </T>
        ) : null}
      </View>
      {action}
    </View>
  );
}

/** A section heading between cards, with an optional count and action. */
export function Heading({ children, action, count }: { children: ReactNode; action?: ReactNode; count?: number }) {
  return (
    <View style={[styles.rowBetween, { marginTop: space.sm, minHeight: 28 }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.sm, flex: 1 }}>
        <T variant="section" accessibilityRole="header">
          {children}
        </T>
        {count ? <Count value={count} /> : null}
      </View>
      {action}
    </View>
  );
}

const ListContext = createContext(false);

/**
 * A card: white, a quiet edge, the smallest shadow, 14 radius. `list` lays its rows edge to edge with hairlines
 * between them; `tone="attention"` gives it a warning edge (the web's attention tile).
 */
export function Card({ children, style, onPress, accessibilityLabel, list, tone }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; accessibilityLabel?: string; list?: boolean; tone?: "attention" | "brand" }) {
  const theme = useTheme();
  const edge = tone === "attention" ? theme.color.warning : tone === "brand" ? theme.color.brand : theme.color.line;
  const base: StyleProp<ViewStyle> = [styles.card, { backgroundColor: theme.color.surface, borderColor: edge, boxShadow: theme.elevation.xs }, list && styles.cardList, style];
  const items = list ? Children.toArray(children).filter((child) => isValidElement(child)) : null;
  const content = items ? (
    <ListContext.Provider value>
      {items.map((child, index) => (
        <Fragment key={(child as { key?: string | null }).key ?? index}>
          {index > 0 ? <Divider inset /> : null}
          {child}
        </Fragment>
      ))}
    </ListContext.Provider>
  ) : (
    children
  );
  if (!onPress) return <View style={base}>{content}</View>;
  return <PressableCard style={base} onPress={onPress} accessibilityLabel={accessibilityLabel} tone={tone === "brand" ? "brand" : "neutral"}>{content}</PressableCard>;
}

/** A tappable card: where the finger lands, a soft light gathers (the web's Magic Card, for touch). */
function PressableCard({ children, style, onPress, accessibilityLabel, tone }: { children: ReactNode; style: StyleProp<ViewStyle>; onPress: () => void; accessibilityLabel?: string; tone: "neutral" | "brand" }) {
  const spot = useSpotlight(tone);
  return (
    <Pressable onPress={onPress} onPressIn={spot.onPressIn} onPressOut={spot.onPressOut} accessibilityRole="button" accessibilityLabel={accessibilityLabel} style={style}>
      {spot.layer}
      {children}
    </Pressable>
  );
}

/** An explanation inside a card (what approving authorizes, what an estimate means): a plain Soft Lavender band. */
export function Band({ children, icon }: { children: ReactNode; icon?: IconName }) {
  const theme = useTheme();
  return (
    <View style={[styles.band, { backgroundColor: theme.color.brandSubtle }]}>
      {icon ? <Ionicons name={icon} size={16} color={theme.color.brandOnSoft} style={{ marginTop: 1 }} /> : null}
      <View style={{ flex: 1, gap: space.xxs }}>{children}</View>
    </View>
  );
}

export function Divider({ inset }: { inset?: boolean }) {
  const theme = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.color.line, marginLeft: inset ? space.lg : 0 }} />;
}

/** One line of a visit or offer card: a small icon and the words beside it. */
export function Detail({ icon, children }: { icon: IconName; children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: space.sm, alignItems: "flex-start" }}>
      <Ionicons name={icon} size={16} color={theme.color.textTertiary} style={{ marginTop: 3 }} />
      <T muted style={{ flex: 1 }}>
        {children}
      </T>
    </View>
  );
}

// ---------- Figures ----------

/** The figure a panel is about: a small label (with its icon), the number, and what it covers. */
export function Figure({ label, value, detail, icon, size = "display" }: { label: string; value: string; detail?: string | null; icon?: IconName; size?: "display" | "figure" }) {
  const theme = useTheme();
  return (
    <View style={{ gap: space.xxs }} accessible accessibilityLabel={[label, value, detail].filter(Boolean).join(", ")}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs + 2 }}>
        {icon ? <Ionicons name={icon} size={14} color={theme.color.textTertiary} /> : null}
        <T variant="supportStrong" faint>
          {label}
        </T>
      </View>
      <T variant={size}>{value}</T>
      {detail ? (
        <T variant="support" faint>
          {detail}
        </T>
      ) : null}
    </View>
  );
}

/** A row of small figures split by hairlines, each one opening what it counts. */
export function Segments({ items }: { items: { label: string; value: string | number; onPress?: () => void; tone?: Tone }[] }) {
  const theme = useTheme();
  return (
    <View style={[styles.segments, { borderColor: theme.color.line, backgroundColor: theme.color.surfaceSecondary }]}>
      {items.map((item, index) => (
        <Pressable
          key={item.label}
          onPress={item.onPress}
          disabled={!item.onPress}
          accessibilityRole={item.onPress ? "button" : "text"}
          accessibilityLabel={`${item.label}: ${item.value}`}
          style={({ pressed }) => [styles.segment, index > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderColor: theme.color.line }, pressed && { backgroundColor: theme.color.pressed }]}
        >
          <T variant="section" color={item.tone && item.tone !== "neutral" ? toneColors(theme, item.tone).fg : theme.color.heading} style={{ fontVariant: ["tabular-nums"] }} numberOfLines={1}>
            {item.value}
          </T>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
            <T variant="metaStrong" faint numberOfLines={2} style={{ flexShrink: 1 }}>
              {item.label}
            </T>
            {item.onPress ? <Ionicons name="chevron-forward" size={11} color={theme.color.textTertiary} /> : null}
          </View>
        </Pressable>
      ))}
    </View>
  );
}

// ---------- Actions ----------

export type ButtonVariant = "primary" | "outline" | "secondary" | "subtle" | "ghost" | "ai" | "destructive" | "destructive-outline";

function buttonColors(theme: Theme, variant: ButtonVariant) {
  const c = theme.color;
  return {
    primary: { bg: c.brand, pressed: c.brandPressed, fg: c.textOnBrand, border: "transparent", shadow: theme.dark ? "none" : "0px 1px 2px rgba(33, 26, 53, 0.12)" },
    outline: { bg: c.surface, pressed: c.pressed, fg: c.heading, border: c.lineStrong, shadow: theme.elevation.xs },
    secondary: { bg: c.brandSoft, pressed: c.selected, fg: c.brandOnSoft, border: "transparent", shadow: "none" },
    subtle: { bg: c.surfaceSecondary, pressed: c.pressed, fg: c.heading, border: "transparent", shadow: "none" },
    ghost: { bg: "transparent", pressed: c.pressed, fg: c.heading, border: "transparent", shadow: "none" },
    ai: { bg: c.brandSubtle, pressed: c.brandSoft, fg: c.brandOnSoft, border: c.brandSoft, shadow: "none" },
    destructive: { bg: c.danger, pressed: c.dangerPressed, fg: theme.dark ? "#1b0b0d" : "#ffffff", border: "transparent", shadow: "none" },
    "destructive-outline": { bg: c.surface, pressed: c.dangerSoft, fg: c.danger, border: c.danger, shadow: "none" },
  }[variant];
}

/**
 * A button on the workspace's control scale: 44 tall (the one action a view is about, and every phone tap), or 36
 * when `compact` (inline, with hit slop to 44). Labels are 15 at medium weight; icons take the label's colour.
 */
export function Button({ title, onPress, variant = "primary", busy, disabled, icon, accessibilityHint, compact }: { title: string; onPress: () => void; variant?: ButtonVariant; busy?: boolean; disabled?: boolean; icon?: IconName; accessibilityHint?: string; compact?: boolean }) {
  const theme = useTheme();
  const colors = buttonColors(theme, variant);
  const off = disabled || busy;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      hitSlop={compact ? { top: 4, bottom: 4, left: 4, right: 4 } : undefined}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        { backgroundColor: pressed ? colors.pressed : colors.bg, borderColor: colors.border, boxShadow: pressed || off ? "none" : colors.shadow, opacity: off ? 0.55 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={colors.fg} /> : icon ? <Ionicons name={icon} size={compact ? 16 : 18} color={colors.fg} /> : null}
      <Text style={[type.button, compact && { fontSize: 14 }, { color: colors.fg }]} numberOfLines={1}>
        {title}
      </Text>
    </Pressable>
  );
}

/** A lavender count square: the web's way of saying how many are waiting. */
export function Count({ value }: { value: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.count, { backgroundColor: theme.color.brandSoft }]}>
      <Text style={[type.metaStrong, { color: theme.color.brandOnSoft }]}>{value > 99 ? "99+" : value}</Text>
    </View>
  );
}

/** An outlined square icon button (40, with hit slop to 44); a waiting count sits inside it, beside the icon. */
export function IconButton({ icon, label, onPress, count }: { icon: IconName; label: string; onPress: () => void; count?: number }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count ? `${label}, ${count} unread` : label}
      hitSlop={{ top: 2, bottom: 2, left: 2, right: 2 }}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: pressed ? theme.color.pressed : theme.color.surface, borderColor: theme.color.lineStrong, boxShadow: theme.elevation.xs, paddingHorizontal: count ? space.sm : 0, width: count ? undefined : control.md }]}
    >
      <Ionicons name={icon} size={18} color={theme.color.heading} />
      {count ? <Count value={count} /> : null}
    </Pressable>
  );
}

// ---------- Rows and people ----------

/** A round avatar with initials. `brand` for an agent or the person themselves. */
export function Avatar({ name, size = 38, tone = "neutral" }: { name: string; size?: number; tone?: "neutral" | "brand" }) {
  const theme = useTheme();
  const initials = name
    .trim()
    .split(/\s+/)
    .filter((part) => /^\p{L}/u.test(part))
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
  const ink = tone === "brand" ? theme.color.brandOnSoft : theme.color.textSecondary;
  return (
    <View style={{ width: size, height: size, borderRadius: radius.round, alignItems: "center", justifyContent: "center", backgroundColor: tone === "brand" ? theme.color.brandSoft : theme.color.surfaceTertiary }} accessibilityElementsHidden importantForAccessibility="no">
      {initials ? <Text style={[size >= 38 ? type.uiStrong : type.metaStrong, { color: ink }]}>{initials}</Text> : <Ionicons name="person" size={Math.round(size * 0.45)} color={ink} />}
    </View>
  );
}

/**
 * A row: an optional icon square (neutral, or lavender for agent work), a title, up to three lines of detail, a meta
 * on the right, and a chevron when it opens something. Inside a `list` card it runs edge to edge.
 */
export function Row({ title, subtitle, meta, icon, iconTone = "neutral", leading, onPress, right, accessibilityLabel, unread }: { title: string; subtitle?: string | null; meta?: string | null; icon?: IconName; iconTone?: Tone; leading?: ReactNode; onPress?: () => void; right?: ReactNode; accessibilityLabel?: string; unread?: boolean }) {
  const theme = useTheme();
  const inList = useContext(ListContext);
  const tint = toneColors(theme, iconTone);
  const content = (
    <>
      {leading ??
        (icon ? (
          <View style={[styles.rowIcon, { backgroundColor: iconTone === "neutral" ? theme.color.surfaceSecondary : tint.bg }]}>
            <Ionicons name={icon} size={17} color={iconTone === "neutral" ? theme.color.textSecondary : tint.fg} />
          </View>
        ) : null)}
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="bodyStrong" color={theme.color.heading} numberOfLines={2}>
          {title}
        </T>
        {subtitle ? (
          <T variant="support" muted numberOfLines={3}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {meta || unread ? (
        <View style={{ alignItems: "flex-end", gap: space.xs, alignSelf: "flex-start", paddingTop: 3 }}>
          {meta ? (
            <T variant="meta" faint>
              {meta}
            </T>
          ) : null}
          {unread ? <View style={[styles.unread, { backgroundColor: theme.color.brand }]} /> : null}
        </View>
      ) : null}
      {right}
      {onPress ? <Ionicons name="chevron-forward" size={16} color={theme.color.textDisabled} /> : null}
    </>
  );
  const frame = [styles.row, inList && styles.rowInList];
  if (!onPress) return <View style={frame}>{content}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? [title, subtitle, meta, unread ? "unread" : null].filter(Boolean).join(", ")} style={({ pressed }) => [...frame, pressed && { backgroundColor: theme.color.pressed }, pressed && !inList && { borderRadius: radius.control }]}>
      {content}
    </Pressable>
  );
}

// ---------- Status ----------

/** A square soft badge: status in words, colour repeating it. */
/** A status badge. `live` adds the working dot, for an agent that is working right now. */
export function Pill({ label, tone = "neutral", icon, live }: { label: string; tone?: Tone; icon?: IconName; live?: boolean }) {
  const theme = useTheme();
  const { bg, fg } = toneColors(theme, tone);
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {live ? <PulseDot color={fg} /> : icon ? <Ionicons name={icon} size={12} color={fg} /> : null}
      <Text style={[type.metaStrong, { color: fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}
export const Badge = Pill;

/** A filter chip: outlined, Soft Lavender with a violet edge when chosen. */
export function Chip({ label, selected, onPress, count }: { label: string; selected?: boolean; onPress: () => void; count?: number }) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={HIT}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={count ? `${label}, ${count}` : label}
      style={({ pressed }) => [styles.chip, { backgroundColor: selected ? theme.color.selected : pressed ? theme.color.pressed : theme.color.surface, borderColor: selected ? theme.color.brand : theme.color.lineStrong }]}
    >
      <Text style={[selected ? type.uiStrong : type.ui, { color: selected ? theme.color.brandOnSoft : theme.color.textSecondary }]}>{label}</Text>
      {count ? <Text style={[type.metaStrong, { color: selected ? theme.color.brandOnSoft : theme.color.textTertiary }]}>{count}</Text> : null}
    </Pressable>
  );
}

/** Shown only while the first data loads; never as a stand-in for real content. */
export function Skeleton({ lines = 3 }: { lines?: number }) {
  const theme = useTheme();
  const [pulse] = useState(() => new Animated.Value(0.6));
  const reduced = useReducedMotion();
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }), Animated.timing(pulse, { toValue: 0.6, duration: 700, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [pulse, reduced]);
  return (
    <View accessible accessibilityLabel="Loading" accessibilityRole="progressbar" style={{ gap: space.md }}>
      {Array.from({ length: lines }, (_, i) => (
        <Animated.View key={i} style={{ height: i === 0 ? 112 : 60, borderRadius: radius.card, backgroundColor: theme.color.surfaceTertiary, opacity: pulse }} />
      ))}
    </View>
  );
}

export function Empty({ icon = "leaf-outline", title, body, action }: { icon?: IconName; title: string; body?: string; action?: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={styles.empty} accessible accessibilityLabel={[title, body].filter(Boolean).join(". ")}>
      <View style={[styles.emptyIcon, { backgroundColor: theme.color.surfaceSecondary }]}>
        <Ionicons name={icon} size={20} color={theme.color.textTertiary} />
      </View>
      <T variant="bodyStrong" color={theme.color.heading} style={{ textAlign: "center" }}>
        {title}
      </T>
      {body ? (
        <T variant="support" faint style={{ textAlign: "center" }}>
          {body}
        </T>
      ) : null}
      {action}
    </View>
  );
}

const NOTICE_ICON: Record<Tone, IconName> = { neutral: "information-circle", accent: "sparkles", info: "information-circle", success: "checkmark-circle", warning: "alert-circle", danger: "alert-circle" };

/** A notice on its tone's soft fill, with the tone's icon; words in the ordinary inks so they stay readable. */
export function Notice({ tone = "neutral", title, body, action, icon }: { tone?: Tone; title: string; body?: string | null; action?: ReactNode; icon?: IconName }) {
  const theme = useTheme();
  const { bg, fg } = toneColors(theme, tone);
  return (
    <View style={[styles.notice, { backgroundColor: bg }]} accessibilityRole={tone === "danger" || tone === "warning" ? "alert" : undefined}>
      <Ionicons name={icon ?? NOTICE_ICON[tone]} size={18} color={tone === "neutral" ? theme.color.textTertiary : fg} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: space.xs }}>
        <T variant="uiStrong" color={theme.color.heading}>
          {title}
        </T>
        {body ? (
          <T variant="support" muted>
            {body}
          </T>
        ) : null}
        {action ? <View style={{ marginTop: space.xs, alignSelf: "flex-start" }}>{action}</View> : null}
      </View>
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <Notice tone="danger" title="Something went wrong" body={message} action={onRetry ? <Button title="Try again" variant="outline" onPress={onRetry} compact /> : undefined} />;
}

export function OfflineBanner({ waiting }: { waiting?: number }) {
  return <Notice tone="warning" icon="cloud-offline" title="You're offline" body={waiting ? `${waiting} ${waiting === 1 ? "change is" : "changes are"} saved on this phone and will send when you're back online.` : "What you see may be out of date. Changes that need the server will wait."} />;
}

// ---------- Fields ----------

/** A field: white, a quiet rim, violet edge and a soft halo on focus. Text is 16 so it reads at arm's length. */
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: space.xs + 2 }}>
      <T variant="supportStrong" muted>
        {label}
      </T>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.color.textTertiary}
        selectionColor={theme.color.brand}
        {...props}
        onFocus={(event) => {
          setFocused(true);
          props.onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          props.onBlur?.(event);
        }}
        style={[type.input, styles.input, { color: theme.color.heading, backgroundColor: theme.color.field, borderColor: focused ? theme.color.lineFocus : theme.color.lineStrong, boxShadow: focused ? theme.elevation.focus : "none" }, props.multiline && { minHeight: 96, textAlignVertical: "top", paddingTop: space.md }]}
      />
    </View>
  );
}

/** The message bar at the foot of a conversation: a 16pt field that grows, and a violet send square. */
export function Composer({ label, value, onChangeText, onSend, busy, disabled, placeholder, above }: { label: string; value: string; onChangeText: (text: string) => void; onSend: () => void; busy?: boolean; disabled?: boolean; placeholder?: string; above?: ReactNode }) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const off = disabled || busy;
  return (
    <Glass edge="top" style={styles.composer}>
      {above}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: space.sm }}>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder ?? label}
          placeholderTextColor={theme.color.textTertiary}
          selectionColor={theme.color.brand}
          multiline
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[type.input, styles.composerInput, { color: theme.color.heading, backgroundColor: theme.color.field, borderColor: focused ? theme.color.lineFocus : theme.color.lineStrong, boxShadow: focused ? theme.elevation.focus : "none" }]}
        />
        <Pressable
          onPress={onSend}
          disabled={off}
          accessibilityRole="button"
          accessibilityLabel="Send"
          accessibilityState={{ disabled: off, busy }}
          style={({ pressed }) => [styles.send, { backgroundColor: pressed ? theme.color.brandPressed : theme.color.brand, opacity: off ? 0.45 : 1 }]}
        >
          {busy ? <ActivityIndicator size="small" color={theme.color.textOnBrand} /> : <Ionicons name="arrow-up" size={20} color={theme.color.textOnBrand} />}
        </Pressable>
      </View>
    </Glass>
  );
}

/**
 * A list with a glass composer docked over its foot: the list scrolls under the composer, and `pad` is the room the
 * list leaves at its end so the last message clears it.
 */
export function Docked({ dock, children }: { dock: ReactNode; children: (pad: number) => ReactNode }) {
  const [height, setHeight] = useState(0);
  return (
    <View style={{ flex: 1 }}>
      {children(height + space.lg)}
      <View style={{ position: "absolute", left: 0, right: 0, bottom: 0 }} onLayout={(event) => setHeight(event.nativeEvent.layout.height)}>
        {dock}
      </View>
    </View>
  );
}

// ---------- Conversations ----------

export type BubbleKind = "mine" | "person" | "agent" | "incoming" | "note";

/**
 * A message, as the web inbox draws it: a person's reply in Deep Plum with white text; an agent's or Selestial's own
 * in Soft Lavender with the sender named above; incoming on the neutral fill; an internal note warm, with a lock.
 */
export function Bubble({ kind, sender, children, footer, side }: { kind: BubbleKind; sender?: string | null; children: ReactNode; footer?: ReactNode; side?: "left" | "right" }) {
  const theme = useTheme();
  // Outgoing texts sit on the right; in a chat with an agent, the agent answers from the left.
  const right = side ? side === "right" : kind === "mine" || kind === "person" || kind === "agent";
  const fill = { mine: theme.color.surfaceInverse, person: theme.color.surfaceInverse, agent: theme.color.brandSoft, incoming: theme.color.surfaceSecondary, note: theme.color.warningSoft }[kind];
  const ink = kind === "mine" || kind === "person" ? theme.color.textInverse : theme.color.heading;
  const align = kind === "note" ? "stretch" : right ? "flex-end" : "flex-start";
  return (
    <View style={{ alignSelf: align, maxWidth: kind === "note" ? undefined : "86%", gap: space.xs }}>
      {sender && kind !== "note" ? (
        <T variant="metaStrong" color={kind === "agent" ? theme.color.brandLabel : theme.color.textTertiary} style={{ alignSelf: right ? "flex-end" : "flex-start" }}>
          {sender}
        </T>
      ) : null}
      <View style={[styles.bubble, { backgroundColor: fill }, kind === "note" ? null : right ? { borderBottomRightRadius: 4 } : { borderBottomLeftRadius: 4 }]}>
        {kind === "note" ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs, marginBottom: space.xs }}>
            <Ionicons name="lock-closed" size={12} color={theme.color.warning} />
            <T variant="metaStrong" color={theme.color.warning}>
              Internal note{sender ? ` · ${sender}` : ""}
            </T>
          </View>
        ) : null}
        <Text style={[type.body, { color: ink }]}>{children}</Text>
      </View>
      {footer ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.sm, alignSelf: kind === "note" ? "flex-start" : right ? "flex-end" : "flex-start" }}>{footer}</View> : null}
    </View>
  );
}

export const styles = StyleSheet.create({
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  bar: { position: "absolute", top: 0, left: 0, right: 0, paddingHorizontal: space.lg, justifyContent: "center" },
  card: { borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth, padding: space.lg, gap: space.md, overflow: "hidden" },
  cardList: { paddingHorizontal: 0, paddingVertical: space.xs, gap: 0 },
  band: { flexDirection: "row", gap: space.sm, borderRadius: radius.control, paddingHorizontal: space.md, paddingVertical: space.sm + 2 },
  segments: { flexDirection: "row", borderRadius: radius.row, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  segment: { flex: 1, paddingHorizontal: space.md, paddingVertical: space.sm + 2, minHeight: TOUCH + 12 },
  button: { minHeight: control.lg, borderRadius: radius.control, borderWidth: 1, paddingHorizontal: space.lg + 2, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.sm },
  buttonCompact: { minHeight: 36, paddingHorizontal: space.md, alignSelf: "flex-start", gap: space.xs + 2 },
  count: { minWidth: 20, height: 20, borderRadius: radius.badge, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
  iconButton: { height: control.md, minWidth: control.md, borderRadius: radius.control, borderWidth: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.xs + 2 },
  row: { minHeight: TOUCH + 8, flexDirection: "row", alignItems: "center", gap: space.md, paddingVertical: space.sm },
  rowInList: { paddingHorizontal: space.lg, paddingVertical: space.md },
  rowIcon: { width: 32, height: 32, borderRadius: radius.control, alignItems: "center", justifyContent: "center" },
  unread: { width: 8, height: 8, borderRadius: 4 },
  badge: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 22, borderRadius: radius.badge, paddingHorizontal: 7, paddingVertical: 3, alignSelf: "flex-start" },
  chip: { flexDirection: "row", alignItems: "center", gap: space.xs + 2, minHeight: control.sm + 2, borderRadius: radius.control, borderWidth: 1, paddingHorizontal: space.md },
  empty: { alignItems: "center", gap: space.sm, paddingVertical: space.xxl, paddingHorizontal: space.lg },
  emptyIcon: { width: 40, height: 40, borderRadius: radius.row, alignItems: "center", justifyContent: "center", marginBottom: space.xs },
  notice: { flexDirection: "row", gap: space.sm + 2, borderRadius: radius.row, paddingHorizontal: space.md + 2, paddingVertical: space.md },
  input: { minHeight: control.lg, borderRadius: radius.control, borderWidth: 1, paddingHorizontal: space.md, paddingVertical: space.sm + 2 },
  composer: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.md, gap: space.sm },
  composerInput: { flex: 1, minHeight: control.lg, maxHeight: 132, borderRadius: radius.row, borderWidth: 1, paddingHorizontal: space.md, paddingTop: 11, paddingBottom: 11 },
  send: { width: control.lg, height: control.lg, borderRadius: radius.row, alignItems: "center", justifyContent: "center" },
  bubble: { borderRadius: radius.card, paddingHorizontal: space.md + 2, paddingVertical: space.sm + 2 },
});
