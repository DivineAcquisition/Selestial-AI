/**
 * The words to show for a failed call. The backend sends a message meant for a person as ConvexError data
 * ({ message, code }); anything else is shown as a generic line, never as a stack or a raw server error.
 */
export function messageOf(error: unknown, fallback = "That didn't work. Try again."): string {
  const data = (error as { data?: unknown } | null)?.data;
  if (data && typeof data === "object" && typeof (data as { message?: unknown }).message === "string") return (data as { message: string }).message;
  if (typeof data === "string" && data.length < 300) return data;
  const message = error instanceof Error ? error.message : "";
  if (/network|fetch|offline|connection|timed? ?out/i.test(message)) return "No connection. Try again when you're back online.";
  return fallback;
}

export function codeOf(error: unknown): string | null {
  const data = (error as { data?: unknown } | null)?.data;
  return data && typeof data === "object" && typeof (data as { code?: unknown }).code === "string" ? (data as { code: string }).code : null;
}

/**
 * A refusal that means this sign-in can no longer open the company or role (removed, disconnected, company closing).
 * Only meaningful for the context-level reads (a "Not found." for one visit is just that visit).
 */
export function isAccessLost(error: unknown): boolean {
  const code = codeOf(error);
  return code === "not_found" || code === "not_allowed" || code === "gone";
}
