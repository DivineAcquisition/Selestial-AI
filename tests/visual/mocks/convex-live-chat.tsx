/** "convex/react" for tests/visual/live-chat.mjs: an Owner's live chat identity, and nothing loaded for anything else. */
const IDENTITY = { key: "k".repeat(64), person: "company_visual:member_visual", name: "Dana Reyes", email: "dana@harborclean.test", company: "Harbor Clean Co." };
const skip = async () => undefined;
export const useQuery = () => undefined;
export const useQueries = (asked: Record<string, unknown>) => ("identity" in asked ? { identity: IDENTITY } : {});
export const usePaginatedQuery = () => ({ results: [], status: "Exhausted", loadMore: skip, isLoading: false });
export const useMutation = () => skip;
export const useAction = () => skip;
export const useConvex = () => ({ query: skip, mutation: skip });
export const useConvexAuth = () => ({ isAuthenticated: true, isLoading: false });
export const useConvexConnectionState = () => ({ isWebSocketConnected: true, hasEverConnected: true });
