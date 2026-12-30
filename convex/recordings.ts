/**
 * How long a recording is, measured from the file itself. A transcription is billed by the length of the recording, so
 * nothing is sent until the length is known (lib/aiBudget/bounds.ts), and the length a browser says is never taken for it.
 * In a file of its own: the media reader is large, and nothing else in the backend needs it.
 */
import { v } from "convex/values";
import { ALL_FORMATS, Input, UrlSource } from "mediabunny";

import { internalAction } from "./_generated/server";
// The backend's one network rule, which every function file loads.
import "./lib/presenter/identity";

/** Seconds, or null when the file can't be read as sound or its length can't be told. */
export const measure = internalAction({
  args: { url: v.string() },
  handler: async (_ctx, args): Promise<number | null> => {
    const input = new Input({ source: new UrlSource(args.url), formats: ALL_FORMATS });
    try {
      const seconds = await input.computeDuration();
      return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
    } catch {
      return null;
    } finally {
      input.dispose();
    }
  },
});
