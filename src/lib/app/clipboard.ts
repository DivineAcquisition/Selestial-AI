/**
 * Copies text and says whether it worked, so a button never shows "Copied" when nothing was copied (the clipboard
 * is refused outside a secure page, in some embedded browsers, and when the tab is not focused). Falls back to the
 * older selection copy before giving up.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection copy.
  }
  if (typeof document === "undefined") return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

/** What a copy button says for a moment after it is pressed. */
export function copiedLabel(state: "idle" | "copied" | "failed", idle: string): string {
  return state === "copied" ? "Copied" : state === "failed" ? "Couldn’t copy" : idle;
}
