/**
 * The backend's generated API, as types only. `anyApi` builds function references by name at runtime; the generated
 * API is imported with `import type` from declaration files (scripts/api-types.mjs), erased before bundling, so no
 * backend module can end up in the app. scripts/check-bundle.mjs checks the exported bundles for that.
 */
import { anyApi, type SystemTableNames } from "convex/server";

import type { api as GeneratedApi } from "../../.convex-types/convex/_generated/api";
import type { Id as GeneratedId, TableNames } from "../../.convex-types/convex/_generated/dataModel";

export const api = anyApi as unknown as typeof GeneratedApi;
export type Id<T extends TableNames | SystemTableNames> = GeneratedId<T>;
