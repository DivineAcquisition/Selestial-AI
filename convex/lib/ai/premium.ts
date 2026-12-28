/** Whether the premium routes are switched on and have a key. Kept apart from the adapter, so the registry can ask without loading it. */
type Env = Record<string, string | undefined>;
const on = (value: string | undefined) => value?.trim().toLowerCase() === "on";

/** One switch per kind, both off by default. Turning either off stops new requests; what was already sent is still followed. */
export const higgsfieldSwitch = (kind: "image" | "video", env: Env = process.env): boolean => on(kind === "image" ? env.HIGGSFIELD_IMAGE : env.HIGGSFIELD_VIDEO);
export const higgsfieldConfigured = (env: Env = process.env): boolean => Boolean(env.HF_API_KEY_ID?.trim() && env.HF_API_KEY_SECRET?.trim());
