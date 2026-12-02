import { formatWhen } from "@/components/staff/ui";

export const SYNC_WORDS: Record<string, { label: string; variant: "outline" | "info" | "success" | "warning" | "error" }> = {
  queued: { label: "GHL sync queued", variant: "outline" },
  working: { label: "Syncing to GHL", variant: "info" },
  completed: { label: "Synced", variant: "success" },
  needs_attention: { label: "GHL needs attention", variant: "warning" },
  failed: { label: "GHL sync failed", variant: "error" },
};

export const SCHEDULING_WORDS: Record<string, string> = { none: "No appointment", booked: "Booked", rescheduled: "Rescheduled", cancelled: "Cancelled", no_show: "No-show", completed: "Call held" };

export function when(at: number | null, zone?: string | null) {
  if (at === null) return "—";
  try {
    return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", ...(zone ? { timeZone: zone, timeZoneName: "short" } : {}) }).format(new Date(at));
  } catch {
    return formatWhen(at);
  }
}

