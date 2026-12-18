import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../../convex/_generated/api";

export type RevenueData = FunctionReturnType<typeof api.performance.revenue>;
export type CashData = FunctionReturnType<typeof api.performance.cash>;
export type SalesData = FunctionReturnType<typeof api.performance.sales>;
export type RetentionData = FunctionReturnType<typeof api.performance.retention>;
export type CapacityData = FunctionReturnType<typeof api.performance.capacity>;
export type AttentionData = FunctionReturnType<typeof api.performance.attention>;
export type TeamData = FunctionReturnType<typeof api.performance.team>;
export type MarketingData = FunctionReturnType<typeof api.performance.marketing>;
export type QualityData = FunctionReturnType<typeof api.performance.quality>;
export type AgentsData = FunctionReturnType<typeof api.performance.agents>;
export type ViewData = FunctionReturnType<typeof api.performance.view>;
export type GoalsData = FunctionReturnType<typeof api.performance.goals>;
export type RecordsData = FunctionReturnType<typeof api.performance.records>;

/** Every section the dashboard reads. undefined while loading. */
export type Sections = {
  revenue?: RevenueData;
  cash?: CashData;
  sales?: SalesData;
  retention?: RetentionData;
  capacity?: CapacityData;
  attention?: AttentionData;
};
