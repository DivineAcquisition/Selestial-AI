/** Only the framework's numeric digest is shared with support. No route, user data or exception text. */
export function failureReference(error: unknown): string | null {
  try {
    if (typeof error !== "object" || error === null) return null;
    const digest = Object.getOwnPropertyDescriptor(error, "digest")?.value;
    return typeof digest === "string" && /^\d{1,10}$/.test(digest) ? `S-${digest}` : null;
  } catch {
    return null;
  }
}
