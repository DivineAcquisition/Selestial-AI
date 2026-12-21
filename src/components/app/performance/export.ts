/**
 * The scoped CSV export: the records behind one measure, exactly as the evidence drawer lists them, with what they are
 * (measure, definition version, period, comparison, filters, time zone, when exported) written above the rows.
 * Access is checked by the server when the rows are read, at export time. A cell a spreadsheet would run as a formula
 * (starting =, +, -, @, a tab or a return) is written as text.
 */
export type ExportRow = { date: string; title: string; detail: string; amountCents: number | null; reason: string | null };

export function neutralize(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function cell(value: string | number | null): string {
  if (value === null) return "";
  const text = typeof value === "number" ? String(value) : neutralize(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function recordsCsv(meta: [string, string][], rows: ExportRow[]): string {
  const lines = meta.map(([key, value]) => [cell(key), cell(value)].join(","));
  lines.push("");
  lines.push(["Date", "Record", "Detail", "Amount (USD)", "Excluded because"].join(","));
  for (const row of rows) lines.push([cell(row.date), cell(row.title), cell(row.detail), row.amountCents === null ? "" : (row.amountCents / 100).toFixed(2), cell(row.reason)].join(","));
  return `${lines.join("\r\n")}\r\n`;
}

export function download(text: string, name: string) {
  const blob = new Blob(["\ufeff", text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
