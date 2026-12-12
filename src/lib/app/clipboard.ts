import { useCallback, useEffect, useRef, useState } from "react";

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

export type CopyState = "idle" | "copied" | "failed";

/**
 * A copy button's state: "copied" only when the text really reached the clipboard, "failed" when it didn't, back to
 * "idle" after a moment. `copy` never throws.
 */
export function useCopy(ms = 2000) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | null>(null);
  useEffect(() => () => (timer.current === null ? undefined : window.clearTimeout(timer.current)), []);
  const copy = useCallback(
    async (text: string) => {
      const ok = await copyText(text);
      setState(ok ? "copied" : "failed");
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setState("idle"), ms);
      return ok;
    },
    [ms],
  );
  return { state, copied: state === "copied", copy };
}

/** For a copy inside a request (useRun): the screen says the browser refused, rather than "couldn't confirm". */
export const COPY_REFUSED = "Your browser didn’t allow copying. Try again, or copy the link by hand.";
