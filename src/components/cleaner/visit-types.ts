import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";

/** One visit as the server gives it to the cleaner on it, by a task link or in My Work. */
export type Detail = NonNullable<FunctionReturnType<typeof api.links.job>["detail"]>;
export type VisitData = { company: string; cleanerFirstName: string; state: string; detail: Detail | null; focus?: { purpose: "job" | "checklist" | "photos"; photoKind: "before" | "after" | null; allowed: string[] } };
