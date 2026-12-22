import "server-only";

import { ConvexHttpClient } from "convex/browser";

import { convexUrl } from "@/lib/app/config";

import { api } from "../../../convex/_generated/api";
import type { PublicFreePlaces } from "../../../convex/recruiterOffer";

/** The live count of Recruiter Free places. Null when it can't be read: the page then shows no number, never a guess. */
export async function loadFreePlaces(): Promise<PublicFreePlaces | null> {
  const url = convexUrl();
  if (!url) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      new ConvexHttpClient(url).query(api.recruiterOffer.freePlaces, {}),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), 4000);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
