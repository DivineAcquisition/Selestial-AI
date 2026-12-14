/**
 * Recruiter's application reminders on the builder canvas (docs/workflows/11-builder-canvas.md): the application link
 * is sent, then waits and reminders in turn, then it comes to you if they haven't finished. On the canvas each wait
 * counts from the step before it; Recruiter stores each reminder's time from the link, so the waits are added up
 * (convex/lib/recruiter/reminderRule.ts checks the result).
 */
import { REMINDER_LIMITS, reminderHoursProblem } from "../../../../convex/lib/recruiter/reminderRule";
import { waitWords } from "../../../../convex/lib/workflows/applicationReminders";
import { beforeTheEnd, chainFrom, itemOf, shapeProblems, wholeNumber, type BuilderGraph, type BuilderNode, type BuilderSpec, type PaletteItem } from "./model";

export type ApplicationShape = { hours: number[] };

export const APPLICATION_PALETTE: readonly PaletteItem[] = [
  { type: "link_sent", category: "trigger", kind: "trigger", title: "The application link is sent", description: "Their own link to your application form, by email.", min: 1, max: 1, fixed: true, defaults: {} },
  { type: "application_reminder", category: "comms", kind: "message", title: "Send an application reminder", description: "Their link again, by email; by text only if they agreed to texts.", max: REMINDER_LIMITS.reminders, defaults: {} },
  { type: "wait", category: "timing", kind: "wait", title: "Wait", description: "Hours or days, counted from the step before.", defaults: { wait: "2", unit: "days" } },
  { type: "to_you", category: "end", kind: "end", title: "Comes to you", description: "They haven’t finished after the last reminder. Recruiter never treats silence as a no.", min: 1, max: 1, fixed: true, defaults: {} },
];

const hoursOf = (node: BuilderNode): number => {
  const wait = wholeNumber(node.config.wait);
  return node.config.unit === "hours" ? wait : wait * 24;
};

const trigger = (graph: BuilderGraph) => graph.nodes.find((node) => node.type === "link_sent");

function placeOf(graph: BuilderGraph, node: BuilderNode): { number: number; fromLink: number } | null {
  const start = trigger(graph);
  if (!start) return null;
  const chain = chainFrom(graph, APPLICATION_PALETTE, start.id);
  const at = chain.findIndex((one) => one.id === node.id);
  if (at < 0) return null;
  const before = chain.slice(0, at + 1);
  const reminders = before.filter((one) => one.type === "application_reminder").length;
  const fromLink = before.filter((one) => one.type === "wait").reduce((sum, one) => sum + hoursOf(one), 0);
  return { number: node.type === "wait" ? reminders + 1 : reminders, fromLink };
}

function describe(graph: BuilderGraph, node: BuilderNode): { title: string; summary: string } {
  const place = placeOf(graph, node);
  if (node.type === "link_sent") return { title: "The application link is sent", summary: "Recruiter emails their own link to your form." };
  if (node.type === "application_reminder") return { title: place ? `Send reminder ${place.number}` : "Send an application reminder", summary: place && !Number.isNaN(place.fromLink) ? `${waitWords(place.fromLink)} after the link.` : "Their link again." };
  if (node.type === "wait") {
    const hours = hoursOf(node);
    return { title: place ? `Wait before reminder ${place.number}` : "Wait", summary: Number.isNaN(hours) ? "Choose how long" : `${waitWords(hours)} after the step before` };
  }
  if (node.type === "to_you") return { title: "Comes to you", summary: "Not finished after the last reminder: you decide what next." };
  return { title: itemOf(APPLICATION_PALETTE, node.type)?.title ?? "A step", summary: "" };
}

export function applicationToGraph(value: ApplicationShape): BuilderGraph {
  const nodes: BuilderNode[] = [{ id: "link_sent-1", type: "link_sent", config: {} }];
  const edges: BuilderGraph["edges"][number][] = [];
  let previous = "link_sent-1";
  let last = 0;
  value.hours.forEach((hours, index) => {
    const gap = hours - last;
    last = hours;
    const wait = `wait-${index + 1}`;
    const reminder = `application_reminder-${index + 1}`;
    nodes.push({ id: wait, type: "wait", config: gap % 24 === 0 ? { wait: String(gap / 24), unit: "days" } : { wait: String(gap), unit: "hours" } }, { id: reminder, type: "application_reminder", config: {} });
    edges.push({ from: previous, to: wait }, { from: wait, to: reminder });
    previous = reminder;
  });
  nodes.push({ id: "to_you-1", type: "to_you", config: {} });
  edges.push({ from: previous, to: "to_you-1" });
  return { nodes, edges };
}

export function compileApplications(graph: BuilderGraph): { value: ApplicationShape | null; problems: string[] } {
  const problems = shapeProblems(graph, APPLICATION_PALETTE, describe);
  if (problems.length) return { value: null, problems };
  const chain = chainFrom(graph, APPLICATION_PALETTE, trigger(graph)!.id);
  const hours: number[] = [];
  let total = 0;
  for (let i = 0; i < chain.length; i += 1) {
    const node = chain[i];
    if (node.type === "to_you") break;
    if (node.type === "application_reminder") {
      problems.push("Each reminder needs a Wait right before it, so Recruiter knows when it goes.");
      break;
    }
    if (node.type === "wait") {
      if (chain[i + 1]?.type !== "application_reminder") {
        problems.push("A Wait has to be followed by a reminder. Recruiter only waits before sending one.");
        break;
      }
      const gap = hoursOf(node);
      if (Number.isNaN(gap) || gap < 1) {
        problems.push(`Wait before reminder ${hours.length + 1}: a whole number of hours or days.`);
        break;
      }
      total += gap;
      hours.push(total);
      i += 1;
    }
  }
  const timing = problems.length ? null : reminderHoursProblem(hours);
  if (timing) problems.push(timing);
  return problems.length ? { value: null, problems } : { value: { hours }, problems };
}

export const APPLICATION_SPEC: BuilderSpec<ApplicationShape> = {
  label: "Application reminders",
  palette: APPLICATION_PALETTE,
  toGraph: applicationToGraph,
  compile: compileApplications,
  placement: (graph, type) => (type === "link_sent" ? null : beforeTheEnd(graph, APPLICATION_PALETTE)),
  describe,
};
