/** How a workflow's state reads everywhere: the hub, the editor and what each control means before it is used. Pure. */
export type WorkflowState = "draft" | "live" | "paused" | "held" | "stopped" | "deleted";
export type Counts = { active: number; held: number; needsPerson: number; more: boolean };
type Tone = "success" | "warning" | "outline" | "info";

export function stateLook(state: WorkflowState, unpublished: boolean): { label: string; tone: Tone; more: string | null } {
  const more = unpublished && state !== "draft" ? "Unpublished changes" : null;
  switch (state) {
    case "live":
      return { label: "Live", tone: "success", more };
    case "paused":
      return { label: "Paused", tone: "warning", more };
    case "held":
      return { label: "On hold", tone: "warning", more };
    case "stopped":
    case "deleted":
      return { label: "Stopped", tone: "outline", more };
    default:
      return { label: "Draft", tone: "info", more: null };
  }
}

export type ControlKind = "pause" | "hold" | "stop" | "resume" | "delete";
const FROM: Record<ControlKind, readonly WorkflowState[]> = {
  pause: ["live"],
  hold: ["live", "paused"],
  stop: ["live", "paused", "held"],
  resume: ["paused", "held", "stopped"],
  delete: ["draft", "live", "paused", "held", "stopped"],
};
export const mayControl = (state: WorkflowState, kind: ControlKind) => FROM[kind].includes(state);
export const insideOf = (runs: Counts) => runs.active + runs.held + runs.needsPerson;

/** Each control in words, with what happens to the records already inside. */
export function controlWords(kind: ControlKind, name: string, runs: Counts, state: WorkflowState): { action: string; title: string; body: string; confirm: string; keep: string; danger: boolean } {
  const n = insideOf(runs);
  const inside = n ? `${n}${runs.more ? " or more" : ""} ${n === 1 ? "record is" : "records are"} inside now` : "No record is inside now";
  const they = n === 1 ? "It" : "They";
  switch (kind) {
    case "pause":
      return { action: "Use Playbook for new work", title: `Use the Playbook for new work instead of “${name}”?`, body: `New records follow your agents' Playbooks. ${inside}.${n ? ` ${they} will finish this workflow, messages included. To stop those too, choose Hold or Stop.` : ""}`, confirm: "Use Playbook for new work", keep: "Keep it live", danger: false };
    case "hold":
      return { action: "Hold everything", title: `Put “${name}” on hold?`, body: `Nothing more goes out until someone resumes it. ${inside}${n ? `, and ${n === 1 ? "stays" : "stay"} where ${n === 1 ? "it is" : "they are"}` : ""}. New records follow your Playbooks.`, confirm: "Hold everything", keep: "Keep it running", danger: false };
    case "stop":
      return { action: "Stop and end active runs", title: `Stop “${name}”?`, body: `${inside}.${n ? ` ${they} will end where ${n === 1 ? "it is" : "they are"} and won't start again.` : ""} New records follow your Playbooks. What was already sent can't be taken back.`, confirm: n ? `Stop and end ${n === 1 ? "1 run" : `${n}${runs.more ? "+" : ""} runs`}` : "Stop it", keep: "Keep it running", danger: true };
    case "resume":
      return { action: "Resume", title: `Resume “${name}”?`, body: `${state === "held" && n ? `${inside}. ${they} will go on from where ${n === 1 ? "it" : "they"} stood, after everything is checked again. ` : ""}New records go through it from now. Records that came in meanwhile are left as they are.`, confirm: "Resume", keep: state === "held" ? "Keep it on hold" : "Leave it off", danger: false };
    case "delete":
      return { action: "Delete", title: `Delete “${name}”?`, body: `${state === "draft" ? "The draft is removed from your list." : `${inside}.${n ? ` ${they} will end.` : ""} New records follow your Playbooks. Its history is kept.`}`, confirm: "Delete workflow", keep: "Keep it", danger: true };
  }
}
