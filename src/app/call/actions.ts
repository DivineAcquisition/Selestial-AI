"use server";

/**
 * The landing page's one question to the backend: which calendar a new booking session uses. Public information,
 * the same for every visitor (convex/acquisitionPublic.ts). On any failure the page falls back to its pinned or
 * default calendar rather than showing nothing.
 */
import { ConvexHttpClient } from "convex/browser";

import { serverBackendUrl } from "@/lib/app/server-backend";

import { api } from "../../../convex/_generated/api";
import type { CalendarProvider } from "../../../convex/lib/prospects/calendar";

export async function calendarChoice(): Promise<{ provider: CalendarProvider; switchAt: number | null } | null> {
  const url = serverBackendUrl();
  if (!url) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const client = new ConvexHttpClient(url);
    return await Promise.race([client.query(api.acquisitionPublic.calendar, {}), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), 4000)))]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
