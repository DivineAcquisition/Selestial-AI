/**
 * Optimization levers beyond the billing simulator's own (lib/billing/simulatorAssumptions.ts LEVERS), as changes to the
 * simulator's cost assumptions. Each is SIMULATED under ASSUMED shapes, sits behind a flag that is off, and needs its
 * quality evaluation (docs/economics/08-quality-evals.md) to pass before anyone turns it on. A lever is never a result.
 */
import { allLevers, type Adjust } from "../billing/simulator";
import { TASK_COSTS, type CallShape } from "../billing/simulatorAssumptions";
import type { Task } from "../billing/rateCards";
import type { TaskCostAssumption } from "../billing/simulatorAssumptions";

export type PlatformLever = { id: string; label: string; flag: string; how: string; adjust: () => Adjust };

const chat = TASK_COSTS.chat_response_standard!.legacy![0];
const lean: CallShape = { ...chat, inputTokens: Math.round(chat.inputTokens * 0.75), cacheShare: 0.6 };

/** Standard chat on the economical model first, moving up to balanced on an objective signal (assumed 25% of answers). */
const economicalChat: TaskCostAssumption = {
  legacy: null,
  mix: [
    { share: 0.75, calls: [{ ...lean, tier: "economical" }] },
    { share: 0.25, calls: [{ ...lean, tier: "economical" }, lean] },
  ],
  note: "Lever: economical first; 25% move up to balanced, paying for both calls.",
};

const agent = TASK_COSTS.agent_run!.mix!;
/** Agent runs at level 2 (routine sweeps and follow-ups) on the economical model, as level 1 already is. Levels 3 and 4 unchanged. */
const economicalAgentLevel2: TaskCostAssumption = {
  legacy: null,
  mix: agent.map((row, index) => (index === 1 ? { share: row.share, calls: row.calls.map((call) => ({ ...call, tier: "economical" as const })) } : row)),
  note: "Lever: level 2 on the economical model.",
};

export const PLATFORM_LEVERS: readonly PlatformLever[] = [
  { id: "economical_chat", label: "Economical-first Company Chat", flag: "AI_ROUTING=chat_response_standard (policy change; not built)", how: "Standard answers start on the economical model and move up on an objective signal; assumed 25% move up.", adjust: () => ({ costs: { chat_response_standard: economicalChat } }) },
  { id: "agent_level2_economical", label: "Routine agent runs on the economical model", flag: "AGENT_LEVEL2_ECONOMICAL=on (built, off)", how: "Level-2 runs (routine sweeps and standard follow-ups) use the economical model, as level 1 does.", adjust: () => ({ costs: { agent_run: economicalAgentLevel2 } }) },
  { id: "sweep_precheck", label: "Skip daily sweeps with nothing to do", flag: "AGENT_SWEEP_PRECHECK=on (built, off)", how: "The daily Sales and Retention sweeps check the records first and start no model run when nothing waits; assumed to remove 5% of runs.", adjust: () => ({ agentRunsFactor: 0.95 }) },
];

/** Combine adjustments: later costs win per task, volume changes chain, run factors multiply. */
export function combine(...parts: Adjust[]): Adjust {
  const costs: Partial<Record<Task, TaskCostAssumption>> = Object.assign({}, ...parts.map((part) => part.costs ?? {}));
  const factor = parts.reduce((value, part) => value * (part.agentRunsFactor ?? 1), 1);
  return { costs, volumes: (task, units) => parts.reduce((value, part) => (part.volumes ? part.volumes(task, value) : value), units), agentRunsFactor: factor };
}

/** The billing simulator's levers plus these: the cost Selestial could reach with every flag on and every evaluation passed. */
export function optimizedAdjust(): Adjust {
  return combine(allLevers(), ...PLATFORM_LEVERS.map((lever) => lever.adjust()));
}
