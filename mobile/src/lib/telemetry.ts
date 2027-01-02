/**
 * The app's only log. There is no third-party analytics or crash service in this build; this writes to the device log
 * in development and nothing in preview. Everything passes through `redact` first, so a portal token, push token,
 * session token, email or phone number never reaches a log line even in development.
 */
import { CONFIG } from "./env";

const PATTERNS: [RegExp, string][] = [
  // Portal and connect links carry their token after /c/portal/ or in #t=.
  [/(\/c\/[a-z]+\/)[A-Za-z0-9_.-]+/gi, "$1[token]"],
  [/([#?&]t=)[^&\s#]+/gi, "$1[token]"],
  [/(Expo(?:nent)?PushToken\[)[^\]]+\]/g, "$1…]"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[jwt]"],
  [/\b(sk|pk|rk)_(test|live)_[A-Za-z0-9]{8,}\b/g, "[key]"],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]"],
  [/\+?\d[\d\s().-]{8,}\d/g, "[phone]"],
];

export function redact(value: unknown): string {
  let text: string;
  if (value instanceof Error) text = `${value.name}: ${value.message}`;
  else if (typeof value === "string") text = value;
  else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

const enabled = __DEV__ && CONFIG.appEnv === "development";

export const log = {
  info(event: string, detail?: unknown) {
    if (enabled) console.info(`[selestial] ${event}`, detail === undefined ? "" : redact(detail));
  },
  warn(event: string, detail?: unknown) {
    if (enabled) console.warn(`[selestial] ${event}`, detail === undefined ? "" : redact(detail));
  },
};
