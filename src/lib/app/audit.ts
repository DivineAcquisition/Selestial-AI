import { neutralize } from "@/components/app/performance/export";

/** One line of the audit log as the page shows it (convex/auditLog.ts list). */
export type AuditLine = { id: string; at: number; who: string; via: "app" | "chat" | "support"; area: string; what: string };

const VIA: Record<AuditLine["via"], string> = { app: "Selestial", chat: "Company Chat", support: "Support session" };
const cell = (value: string) => {
  const text = neutralize(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The log as a file: the company's time and the exact moment, and nothing a spreadsheet would run as a formula. */
export function auditCsv(lines: readonly AuditLine[], timezone: string): string {
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, dateStyle: "short", timeStyle: "medium" });
  const rows = lines.map((line) => [local.format(new Date(line.at)), new Date(line.at).toISOString(), line.who, line.what, line.area, VIA[line.via]]);
  return `${[[`Time (${timezone})`, "Time (UTC)", "Who", "What they did", "Part of the business", "Where"], ...rows].map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
