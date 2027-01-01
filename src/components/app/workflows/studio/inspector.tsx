"use client";

/**
 * The settings of what is selected (docs/workflows/16-workspace-build.md, "The editor"): one step, or, with nothing
 * selected, what starts the workflow and the rules for the whole of it. The panel beside the canvas and the sheet on
 * a phone are the same. Anything that can be drawn on the canvas can also be done here, so nothing needs dragging.
 */
import Link from "next/link";
import { useId, useState } from "react";

import { Lock } from "@/components/icons";
import { Field, TextArea, TextInput } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { CentsField, StoredNumberField } from "@/components/ui/fields";
import { CheckboxRow, ChoiceChips, RadioGroup, Select, SwitchRow } from "@/components/ui/selection";
import { MessageDesigner, type AiWriting, type MessageFacts } from "@/components/app/workflows/message-designer";
import { recordOf, TRIGGER } from "@/lib/app/studio/canvas";
import { cn } from "@/lib/utils";

import { ACTIONS, actionFits, actionOf, AGENT_LABELS, RECORD_TYPES, stopsOf, TRIGGERS, triggerOf, type RecordKind } from "../../../../../convex/lib/workflows/custom/catalog";
import { inputsProblem, type Problem } from "../../../../../convex/lib/workflows/custom/check";
import { stepWords, windowWords } from "../../../../../convex/lib/workflows/custom/describe";
import type { Edit } from "../../../../../convex/lib/workflows/custom/edit";
import { exitsOf, LIMITS, stepById, type Definition, type Step, type StepOf } from "../../../../../convex/lib/workflows/custom/types";
import { designProblem, MESSAGE_SPECS } from "../../../../../convex/lib/workflows/messageDesign";
import type { Availability } from "../../../../../convex/workflowStudio";
import { GroupField, TimeField, WaitField } from "./fields";

export type InspectorProps = {
  definition: Definition;
  selected: string | null;
  /** Makes the change, or says why it can't be made. */
  edit: (edits: Edit[]) => void;
  /** This person may change the draft. */
  canEdit: boolean;
  canLock: boolean;
  locked: readonly string[];
  /** Locked for this person. */
  holds: readonly string[];
  onLock: (stepId: string, locked: boolean) => void;
  onRemove: (stepId: string) => void;
  onSelect: (id: string | null) => void;
  problems: readonly Problem[];
  availability: readonly Availability[];
  company: string;
  ai: Partial<Record<string, AiWriting>>;
};

/** A text field that shows exactly what is typed while it is being typed in, and the draft's own words otherwise. */
export function LiveText({ value, onValue, multiline, ...rest }: { value: string; onValue: (text: string) => void; multiline?: boolean; rows?: number; maxLength?: number; placeholder?: string; disabled?: boolean; id?: string; className?: string; "aria-label"?: string }) {
  const [text, setText] = useState<string | null>(null);
  const props = { ...rest, value: text ?? value, onBlur: () => setText(null), onChange: (event: { target: { value: string } }) => (setText(event.target.value), onValue(event.target.value)) };
  return multiline ? <TextArea {...props} /> : <TextInput {...props} />;
}

function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: readonly { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-4 border-b border-border px-4">
      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={value === tab.id}
          tabIndex={value === tab.id ? 0 : -1}
          onClick={() => onChange(tab.id)}
          onKeyDown={(event) => {
            const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
            if (!by) return;
            const next = (index + by + tabs.length) % tabs.length;
            onChange(tabs[next].id);
            (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
          }}
          className={cn("-mb-px cursor-pointer border-b-2 py-2.5 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500", value === tab.id ? "border-brand-500 text-strong" : "border-transparent text-muted-foreground hover:text-strong")}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

const Body = ({ children }: { children: React.ReactNode }) => <div className="grid content-start gap-5 p-4">{children}</div>;
const Heading = ({ eyebrow, title, detail }: { eyebrow: string; title: string; detail?: string }) => (
  <header className="grid gap-0.5 px-4 pt-4 pb-3 pe-12">
    <p className="text-xs text-muted-foreground">{eyebrow}</p>
    <h2 tabIndex={-1} data-inspector-title className="text-base leading-6 font-semibold break-words text-strong outline-none">
      {title}
    </h2>
    {detail ? <p className="text-xs leading-relaxed text-muted-foreground">{detail}</p> : null}
  </header>
);

export function Inspector(props: InspectorProps) {
  const { definition: def, selected } = props;
  const step = stepById(def, selected);
  if (!step) return <WorkflowRules {...props} />;
  const record = recordOf(def);
  if (!record) return <WorkflowRules {...props} />;
  return <StepSettings key={step.id} {...props} step={step} record={record} />;
}

// ── One step ─────────────────────────────────────────────────────────────────

const FAILURE = [
  { value: "person", label: "Hand the record to a person", description: "The workflow waits until someone decides." },
  { value: "continue", label: "Carry on to the next step", description: "Skips this one." },
  { value: "stop", label: "Stop the workflow", description: "For this record only." },
] as const;

function Problems({ problems, stepId }: { problems: readonly Problem[]; stepId: string | null }) {
  const mine = problems.filter((row) => row.stepId === stepId);
  if (!mine.length) return null;
  return (
    <ul className="grid gap-1.5" aria-label="To fix">
      {mine.map((row) => (
        <li key={row.words} className={cn("rounded-lg border px-3 py-2 text-xs", row.level === "error" ? "border-destructive/40 bg-destructive/5 text-destructive-foreground" : "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 text-strong")}>
          {row.words}
        </li>
      ))}
    </ul>
  );
}

function StepSettings({ step, record, ...props }: InspectorProps & { step: Step; record: RecordKind }) {
  const { definition: def, edit, availability, problems } = props;
  const words = stepWords(step, record);
  const action = step.kind === "action" ? actionOf(step.action) : undefined;
  const message = action?.message;
  const held = props.holds.includes(step.id);
  const canEdit = props.canEdit && !held;
  const tabs = step.kind === "action" ? (message ? ([{ id: "setup", label: "Message" }, { id: "rules", label: "Rules" }, { id: "preview", label: "Preview" }] as const) : ([{ id: "setup", label: "Setup" }, { id: "rules", label: "Rules" }] as const)) : null;
  const [tab, setTab] = useState<"setup" | "rules" | "preview">("setup");
  const state = action ? availability.find((row) => row.key === action.key) : undefined;
  const set = (change: Omit<Extract<Edit, { op: "edit_step" }>, "op" | "stepId">) => edit([{ op: "edit_step", stepId: step.id, ...change }]);

  return (
    <div data-testid="step-settings">
      <Heading eyebrow={words.owner} title={words.title} detail={action?.detail} />
      {tabs ? <Tabs label="Step settings" tabs={tabs} value={tab} onChange={setTab} /> : null}
      <Body>
        {held ? (
          <p className="flex gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-strong">
            <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" /> Locked. Someone who can publish has to unlock it before it can change. You can still move it and what comes before and after it.
          </p>
        ) : null}
        <Problems problems={problems} stepId={step.id} />
        {state && state.state !== "ready" && state.why ? (
          <p className={cn("rounded-lg border px-3 py-2 text-xs text-strong", state.state === "asks" ? "border-info/40 bg-info/5" : "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15")}>
            {state.why}{" "}
            {state.href ? (
              <Link href={state.href} className="font-medium text-brand-300 underline-offset-2 hover:underline">
                {state.state === "connection" ? "Open Connections" : state.href.includes("billing") ? "See plans" : "Open its settings"}
              </Link>
            ) : null}
          </p>
        ) : null}
        {tab === "setup" ? (
          <>
            {step.kind === "action" && action ? <ActionSetup step={step} def={def} record={record} disabled={!canEdit} set={set} {...props} /> : step.kind !== "action" ? <BlockSetup step={step} record={record} disabled={!canEdit} set={set} /> : null}
            <GoesTo step={step} def={def} record={record} edit={edit} disabled={!props.canEdit} />
            <Field label="Name on the canvas" hint="Optional. Only your team sees it.">
              <LiveText value={step.title ?? ""} maxLength={LIMITS.title} placeholder={stepWords({ ...step, title: undefined }, record).title} disabled={!canEdit} onValue={(title) => set({ title: title || null })} />
            </Field>
          </>
        ) : null}
        {tab === "rules" && step.kind === "action" ? <ActionRules step={step} def={def} record={record} disabled={!canEdit} set={set} onSelect={props.onSelect} /> : null}
        {tab === "preview" && step.kind === "action" && message ? <Designer part="preview" step={step} def={def} record={record} disabled set={set} {...props} /> : null}
        {props.canEdit ? (
          <div className="grid gap-3 border-t border-border pt-4">
            {props.canLock ? (
              <SwitchRow
                title="Lock this step"
                description="Only people who can publish may change what it does. AI can't change it for anyone else."
                checked={props.locked.includes(step.id)}
                onChange={(on) => props.onLock(step.id, on)}
                effect="immediate"
              />
            ) : null}
            <div>
              <Button size="sm" variant="destructive-outline" disabled={held} onClick={() => props.onRemove(step.id)}>
                Take this step out
              </Button>
            </div>
          </div>
        ) : null}
      </Body>
    </div>
  );
}

type SetStep = (change: Omit<Extract<Edit, { op: "edit_step" }>, "op" | "stepId">) => void;

function BlockSetup({ step, record, disabled, set }: { step: Exclude<Step, { kind: "action" }>; record: RecordKind; disabled: boolean; set: SetStep }) {
  switch (step.kind) {
    case "wait":
      return <WaitField label="How long" hint="The record is read again afterwards. If a reason to stop came up, nothing more goes." wait={step.wait} disabled={disabled} onChange={(wait) => set({ wait })} />;
    case "wait_for":
      return (
        <>
          <GroupField label="Goes on when" group={step.until} record={record} disabled={disabled} onChange={(when) => set({ when })} />
          <WaitField label="For at most" hint="Then it takes the other way on." wait={step.within} disabled={disabled} onChange={(wait) => set({ wait })} />
        </>
      );
    case "check":
      return <GroupField label="Is this true?" hint="When a detail isn't on record, it takes “Not known”, never “No”." group={step.when} record={record} disabled={disabled} onChange={(when) => set({ when })} />;
    case "choose":
      return <Paths step={step} record={record} disabled={disabled} set={set} />;
    case "ask":
      return (
        <>
          <Field label="The question" hint="An Owner or Manager answers yes or no in Approvals.">
            <LiveText multiline rows={3} maxLength={LIMITS.text} value={step.question} disabled={disabled} onValue={(question) => set({ question })} />
          </Field>
          <WaitField label="Waits for an answer for" wait={step.within} disabled={disabled} onChange={(wait) => set({ wait })} />
        </>
      );
    case "end":
      return (
        <>
          <Field label="How it ends">
            <RadioGroup
              value={step.outcome}
              density="compact"
              disabled={disabled}
              onValueChange={(outcome) => set({ outcome })}
              options={[
                { value: "done", label: "Finished", description: "The workflow is done with this record." },
                { value: "person", label: "Hand to a person", description: "It appears under Needs attention for your team." },
              ]}
            />
          </Field>
          {step.outcome === "person" ? (
            <Field label="Note for them" hint="Optional. What to look at first.">
              <LiveText multiline rows={2} maxLength={LIMITS.text} value={step.note ?? ""} disabled={disabled} onValue={(note) => set({ note: note || null })} />
            </Field>
          ) : null}
        </>
      );
  }
}

function Paths({ step, record, disabled, set }: { step: StepOf<"choose">; record: RecordKind; disabled: boolean; set: SetStep }) {
  const bare = step.options.map(({ id, label, when }) => ({ id, label, when }));
  const put = (options: typeof bare) => set({ options });
  const fresh = () => {
    for (let i = 1; ; i += 1) if (!bare.some((one) => one.id === `path_${i}`)) return `path_${i}`;
  };
  return (
    <div className="grid gap-4">
      <p className="text-xs text-muted-foreground">Read from the top. The first path that is true is taken, and “Otherwise” when none is.</p>
      {bare.map((option, index) => (
        <section key={option.id} aria-label={`Path ${index + 1}`} className="grid gap-3 rounded-xl border border-border p-3">
          <Field label={`Path ${index + 1}`}>
            <LiveText value={option.label} maxLength={LIMITS.title} disabled={disabled} onValue={(label) => put(bare.map((one, at) => (at === index ? { ...one, label } : one)))} />
          </Field>
          <GroupField label="Taken when" group={option.when} record={record} disabled={disabled} onChange={(when) => put(bare.map((one, at) => (at === index ? { ...one, when } : one)))} />
          {!disabled ? (
            <div className="flex flex-wrap gap-1.5">
              <Button size="xs" variant="ghost" disabled={index === 0} onClick={() => put(bare.map((one, at) => (at === index - 1 ? bare[index] : at === index ? bare[index - 1] : one)))}>
                Move up
              </Button>
              <Button size="xs" variant="ghost" disabled={bare.length < 2} onClick={() => put(bare.filter((_, at) => at !== index))}>
                Remove path
              </Button>
            </div>
          ) : null}
        </section>
      ))}
      {!disabled && bare.length < LIMITS.options ? (
        <div>
          <Button size="sm" variant="outline" onClick={() => put([...bare, { id: fresh(), label: `Path ${bare.length + 1}`, when: { match: "all", conditions: [] } }])}>
            Add a path
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Where each way out leads. The same as drawing a line, without dragging. */
function GoesTo({ step, def, record, edit, disabled }: { step: Step; def: Definition; record: RecordKind; edit: InspectorProps["edit"]; disabled: boolean }) {
  const exits = exitsOf(step);
  if (!exits.length) return null;
  const options = def.steps.filter((one) => one.id !== step.id).map((one) => ({ value: one.id, label: stepWords(one, record).title, description: stepWords(one, record).detail.slice(0, 70) }));
  return (
    <fieldset className="grid gap-2.5">
      <legend className="mb-1.5 text-sm font-medium text-strong">{exits.length > 1 ? "Then" : "What comes next"}</legend>
      {exits.map((exit) => (
        <div key={exit.key} className={cn("grid items-center gap-2", exit.label && "grid-cols-[6.5rem_minmax(0,1fr)]")}>
          {exit.label ? <span className="truncate text-xs text-muted-foreground">{exit.label}</span> : null}
          <Select aria-label={exit.label ? `When ${exit.label.toLowerCase()}, go to` : "Next step"} density="compact" searchable="auto" value={stepById(def, exit.to) ? exit.to : null} emptyLabel="Nothing yet" options={options} disabled={disabled} onValueChange={(to) => edit([{ op: "connect", from: step.id, exit: exit.key, to }])} />
        </div>
      ))}
    </fieldset>
  );
}

type ActionProps = { step: StepOf<"action">; def: Definition; record: RecordKind; disabled: boolean; set: SetStep };

function ActionSetup({ step, def, record, disabled, set, ...props }: ActionProps & InspectorProps) {
  const action = actionOf(step.action)!;
  const usable = ACTIONS.filter((one) => one.status === "supported" && actionFits(one, record).ok);
  const problem = inputsProblem(action, step.inputs);
  return (
    <>
      <Field label="What it does">
        <Select value={step.action} searchable="auto" disabled={disabled} options={usable.map((one) => ({ value: one.key, label: one.label, description: one.agent ? AGENT_LABELS[one.agent] : undefined }))} onValueChange={(key) => key && set({ action: key })} />
      </Field>
      {action.inputs.map((input) => {
        const value = step.inputs?.[input.key];
        const unanswered = input.required && (value === undefined || value === "");
        return (
          <Field key={input.key} label={input.label} hint={input.hint} required={input.required} error={!unanswered && problem?.includes(`“${input.label}”`) ? problem : null}>
            {input.type === "choice" ? (
              <Select value={typeof value === "string" ? value : (input.absent ?? null)} options={input.choices} disabled={disabled} onValueChange={(next) => set({ inputs: { [input.key]: next } })} />
            ) : input.type === "number" ? (
              <StoredNumberField number={typeof value === "number" ? value : null} min={input.min} max={input.max} suffix={input.unit} disabled={disabled} onNumber={(next) => set({ inputs: { [input.key]: next } })} />
            ) : (
              <LiveText multiline={input.max > 200} rows={3} maxLength={input.max} value={typeof value === "string" ? value : ""} disabled={disabled} onValue={(next) => set({ inputs: { [input.key]: next || null } })} />
            )}
          </Field>
        );
      })}
      {action.message ? <Designer part="wording" step={step} def={def} record={record} disabled={disabled} set={set} {...props} /> : null}
    </>
  );
}

/** What this message is, for its wording and its preview. */
function factsOf(step: StepOf<"action">, def: Definition, record: RecordKind): MessageFacts {
  const action = actionOf(step.action)!;
  const channels = action.message!.channels;
  const chosen = step.inputs?.channel === "email" ? "email" : step.inputs?.channel === "sms" ? "sms" : channels.length > 1 ? "either" : channels[0];
  return {
    channel: chosen,
    sender: `Your company, by ${action.agent ? AGENT_LABELS[action.agent] : "Selestial"}`,
    recipient: action.message!.to,
    purpose: action.label,
    timing: "When a record reaches this step",
    window: windowWords(def.settings.window),
    permission: step.control === "approval" ? "You approve each one" : step.control === "manual" ? "A person sends it" : "Selestial sends it, within the agent's own permissions",
    replies: "Ends the workflow for them when “They replied” is a reason to stop",
    stops: stopsOf(record, "always").map((fact) => fact.stopWords ?? fact.label),
    cost: "At your usual message rate.",
  };
}

function Designer({ part, step, def, record, disabled, set, company, ai }: ActionProps & InspectorProps & { part: "wording" | "preview" }) {
  const action = actionOf(step.action)!;
  const spec = MESSAGE_SPECS[action.message!.kind];
  const design = step.message ?? { mode: "standard" as const };
  return (
    <MessageDesigner
      part={part}
      spec={spec}
      design={design}
      disabled={disabled}
      facts={factsOf(step, def, record)}
      ai={(action.agent && ai[action.agent]) || { ready: false, credits: null, why: "AI writing isn't set up for this agent yet." }}
      company={company}
      problem={designProblem(design, spec)}
      onChange={(message) => set({ message })}
    />
  );
}

function ActionRules({ step, def, record, disabled, set, onSelect }: ActionProps & { onSelect: (id: string | null) => void }) {
  const action = actionOf(step.action)!;
  const amount = RECORD_TYPES[record].amount;
  const outside = Boolean(action.message);
  return (
    <>
      <Field label="Who decides">
        <RadioGroup
          value={step.control}
          density="compact"
          disabled={disabled}
          onValueChange={(control) => set({ control })}
          options={[
            { value: "automatic", label: `${action.agent ? AGENT_LABELS[action.agent] : "Selestial"} does it`, description: "Only as far as the agent's own permissions allow. If they say ask first, it asks." },
            { value: "approval", label: "Ask me first, every time", description: "You see exactly what will go, and approve or decline it." },
            { value: "manual", label: "A person does it", description: "Selestial opens a task and waits until it is done." },
          ]}
        />
      </Field>
      {step.control === "automatic" && amount ? (
        <div className="grid gap-2">
          <SwitchRow title="Ask me first above an amount" description="Asks when the record's amount is more than this, whatever else is set." checked={Boolean(step.approvalOver)} disabled={disabled} onChange={(on) => set({ approvalOverCents: on ? 200_000 : null })} />
          {step.approvalOver ? (
            <Field label="Ask above (US dollars)" hint="Exactly this amount goes without asking. A cent more asks.">
              <CentsField cents={step.approvalOver.amountCents} min={0} disabled={disabled} onCents={(cents) => cents !== null && set({ approvalOverCents: cents })} />
            </Field>
          ) : null}
        </div>
      ) : null}
      <Field label="If it can't be done">
        <RadioGroup value={step.onFailure} density="compact" disabled={disabled} onValueChange={(onFailure) => set({ onFailure })} options={FAILURE} />
      </Field>
      <section className="grid gap-2 rounded-xl bg-muted/60 p-3 text-xs">
        <h3 className="font-medium text-strong">Always, for this step</h3>
        <ul className="grid list-disc gap-1 ps-4 text-muted-foreground">
          {outside ? <li>Goes only {windowWords(def.settings.window).toLowerCase().startsWith("the agent") ? "in the agent's own sending hours" : `from ${windowWords(def.settings.window)}, and never outside the agent's own hours`}.</li> : null}
          {outside ? <li>Counts toward the most messages one {RECORD_TYPES[record].label.toLowerCase()} gets: {def.settings.maxMessages}.</li> : null}
          <li>The record, permissions and reasons to stop are checked again at the moment it goes, and after an approval.</li>
          <li>{action.retry === "outbox" ? "Never sent twice. If delivery is uncertain, a person decides." : "Tried again by itself after a passing failure, without doing it twice."}</li>
          {action.replaces ? <li>Takes the place of {action.replaces} for records in this workflow.</li> : null}
        </ul>
        <div>
          <Button size="xs" variant="outline" onClick={() => onSelect(null)}>
            Change the workflow’s rules
          </Button>
        </div>
      </section>
    </>
  );
}

// ── The whole workflow ───────────────────────────────────────────────────────

const DAYS = [
  { value: "1", label: "Mon" },
  { value: "2", label: "Tue" },
  { value: "3", label: "Wed" },
  { value: "4", label: "Thu" },
  { value: "5", label: "Fri" },
  { value: "6", label: "Sat" },
  { value: "0", label: "Sun" },
];

function WorkflowRules({ definition: def, selected, edit, canEdit, problems }: InspectorProps) {
  const id = useId();
  const trigger = triggerOf(def.trigger.key);
  const record = trigger?.record ?? null;
  const { settings } = def;
  const disabled = !canEdit;
  const [tab, setTab] = useState<"start" | "rules">(selected === TRIGGER || !trigger ? "start" : "rules");
  // Opening the trigger from the canvas shows what starts it, wherever this panel was left.
  const [was, setWas] = useState(selected);
  if (was !== selected) {
    setWas(selected);
    if (selected === TRIGGER) setTab("start");
  }
  const type = record ? RECORD_TYPES[record] : null;
  return (
    <div data-testid="workflow-rules">
      <Heading eyebrow="The whole workflow" title={tab === "start" ? "What starts it" : "Rules for every step"} />
      <Tabs label="Workflow settings" tabs={[{ id: "start", label: "Starts when" }, { id: "rules", label: "Rules" }]} value={tab} onChange={setTab} />
      <Body>
        <Problems problems={problems} stepId={null} />
        {tab === "start" ? (
          <>
            <Field label="Starts when" hint={trigger?.detail}>
              <Select value={def.trigger.key || null} placeholder="Choose what starts it" disabled={disabled} searchable="auto" options={TRIGGERS.map((row) => ({ value: row.key, label: row.label, description: `For ${RECORD_TYPES[row.record].plural}` }))} onValueChange={(key) => key && edit([{ op: "set_trigger", key }])} />
            </Field>
            {trigger && record ? (
              <>
                <GroupField label="Only for" hint="Checked once, when it would start." optional={`Every ${type!.label.toLowerCase()}.`} group={def.trigger.only ?? { match: "all", conditions: [] }} record={record} disabled={disabled} onChange={(only) => edit([{ op: "set_trigger", key: def.trigger.key, only: only.conditions.length ? only : null }])} />
                <SwitchRow title="Start again for the same one" description={`Off: a ${type!.label.toLowerCase()} goes through once, however often this happens.`} checked={settings.again} disabled={disabled} onChange={(again) => edit([{ op: "settings", again }])} />
                <p className="text-xs text-muted-foreground">It starts for new ones from the moment you publish. {type!.plural.charAt(0).toUpperCase() + type!.plural.slice(1)} from before are left as they are.</p>
              </>
            ) : null}
          </>
        ) : record ? (
          <>
            <fieldset className="grid gap-2.5" disabled={disabled}>
              <legend className="mb-1.5 text-sm font-medium text-strong">Stops at once when</legend>
              {stopsOf(record, "offered").map((fact) => (
                <CheckboxRow key={fact.key} title={fact.stopWords ?? fact.label} checked={settings.stopWhen.includes(fact.key)} disabled={disabled} onCheckedChange={(on) => edit([{ op: "settings", stopWhen: on ? [...settings.stopWhen, fact.key] : settings.stopWhen.filter((key) => key !== fact.key) }])} />
              ))}
              <p className="text-xs text-muted-foreground">Always, whatever is ticked: {stopsOf(record, "always").map((fact) => (fact.stopWords ?? fact.label).toLowerCase()).join("; ")}.</p>
            </fieldset>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Most messages" hint={`To one ${type!.label.toLowerCase()}`}>
                <StoredNumberField number={settings.maxMessages} min={0} max={LIMITS.messages} disabled={disabled} onNumber={(maxMessages) => maxMessages !== null && edit([{ op: "settings", maxMessages }])} />
              </Field>
              <Field label="Ends after" hint="Then a person looks">
                <StoredNumberField number={settings.endAfterDays} min={1} max={LIMITS.lifeDays} suffix="days" disabled={disabled} onNumber={(endAfterDays) => endAfterDays !== null && edit([{ op: "settings", endAfterDays }])} />
              </Field>
            </div>
            <div className="grid gap-3">
              <SwitchRow
                title="Narrower sending hours"
                description="On your company's clock. Never wider than the agent's own hours."
                checked={Boolean(settings.window)}
                disabled={disabled}
                onChange={(on) => edit([{ op: "settings", window: on ? { fromMinute: 540, untilMinute: 1020, days: [1, 2, 3, 4, 5] } : null }])}
              />
              {settings.window ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <TimeField label="From" minute={settings.window.fromMinute} disabled={disabled} onChange={(fromMinute) => edit([{ op: "settings", window: { ...settings.window!, fromMinute } }])} />
                    <TimeField label="Until" minute={settings.window.untilMinute} disabled={disabled} onChange={(untilMinute) => edit([{ op: "settings", window: { ...settings.window!, untilMinute } }])} />
                  </div>
                  <div className="grid gap-1.5">
                    <p id={`${id}-days`} className="text-sm font-medium text-strong">
                      Days
                    </p>
                    <ChoiceChips aria-labelledby={`${id}-days`} density="compact" options={DAYS} value={settings.window.days.map(String)} disabled={disabled} onValueChange={(days) => edit([{ op: "settings", window: { ...settings.window!, days: days.map(Number) } }])} />
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Messages follow each agent’s own sending hours.</p>
              )}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Choose what starts the workflow first. The reasons to stop depend on it.</p>
        )}
      </Body>
    </div>
  );
}
