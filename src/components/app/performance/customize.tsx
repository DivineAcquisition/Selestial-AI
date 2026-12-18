"use client";

/**
 * Customize: each person's own arrangement of the dashboard. Up to four headline measures in the order they
 * choose (moved with buttons, so a keyboard or a finger works the same as a pointer), how the main chart draws,
 * what the breakdown splits by, which panels show, where Home opens, and named views to come back to.
 *
 * It is saved for this person in this company only. The server checks every measure against the person's access
 * when it saves and again whenever it reads, so a saved view never shows a figure the person may no longer see.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { ArrowDown, ArrowUp, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckboxRow, SegmentedControl, SwitchRow } from "@/components/ui/selection";
import { focusRing } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { MAX_HEADLINES } from "../../../../convex/lib/metrics/contract";
import { PRESET_LABELS } from "../../../../convex/lib/metrics/periods";
import type { Scope } from "./scope";
import type { ViewData } from "./types";

type Saved = ViewData["saved"][number];

export function CustomizeDialog({ open, onClose, view, scope, onApply }: { open: boolean; onClose: () => void; view: ViewData | undefined; scope: Scope; onApply: (saved: Saved) => void }) {
  return (
    <Modal open={open} onClose={onClose} title="Customize Performance" description="Only your own view changes. Everyone else keeps theirs.">
      {view ? <CustomizeForm view={view} scope={scope} onClose={onClose} onApply={onApply} /> : <p className="type-support text-muted-foreground">Loading your view…</p>}
    </Modal>
  );
}

function CustomizeForm({ view, scope, onClose, onApply }: { view: ViewData; scope: Scope; onClose: () => void; onApply: (saved: Saved) => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.performance.saveView);
  const reset = useMutation(api.performance.resetView);
  const { busy, error, run } = useRun();
  const [headlines, setHeadlines] = useState<string[]>(view.headlines);
  const [chart, setChart] = useState(view.chart);
  const [breakdownBy, setBreakdownBy] = useState(view.breakdownBy);
  const [panels, setPanels] = useState(view.panels);
  const [landing, setLanding] = useState(view.landing);
  const [saved, setSaved] = useState<Saved[]>(view.saved);
  const [name, setName] = useState("");
  const [announce, setAnnounce] = useState("");
  const labelOf = (id: string) => view.choices.find((c) => c.id === id)?.label ?? id;

  const move = (index: number, by: -1 | 1) => {
    const next = [...headlines];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    setHeadlines(next);
    setAnnounce(`${labelOf(item!)} moved to position ${index + by + 1} of ${next.length}.`);
  };
  const toggle = (id: string, on: boolean) => setHeadlines((list) => (on ? (list.includes(id) || list.length >= MAX_HEADLINES ? list : [...list, id]) : list.filter((x) => x !== id)));
  const addSaved = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const entry: Saved = { name: trimmed.slice(0, 60), preset: scope.preset, comparison: scope.comparison, ...(scope.preset === "custom" && scope.from && scope.to ? { from: scope.from, to: scope.to } : {}), filters: scope.filters, headlines };
    setSaved((list) => [...list.filter((s) => s.name !== entry.name), entry].slice(-12));
    setName("");
  };
  const submit = () =>
    run(async () => {
      await save({ companyId, landing, headlines, chart, breakdownBy, panels, saved });
      onClose();
    });
  const restore = () =>
    run(async () => {
      await reset({ companyId });
      onClose();
    });

  return (
    <div className="grid gap-6">
      <fieldset className="grid gap-2">
        <legend className="mb-1 type-ui font-semibold text-strong">Headline measures</legend>
        <p className="type-meta text-muted-foreground">
          Choose up to {MAX_HEADLINES}. {headlines.length} chosen.
        </p>
        <ol className="grid gap-1" aria-label="Headline order">
          {headlines.map((id, index) => (
            <li key={id} className="flex items-center gap-2 rounded-lg border border-line bg-surface-secondary/50 px-3 py-1.5">
              <span className="w-5 type-meta tabular-nums text-muted-foreground">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate type-support font-medium text-strong">{labelOf(id)}</span>
              <Button variant="ghost" size="sm" iconOnly aria-label={`Move ${labelOf(id)} up`} disabled={index === 0} onClick={() => move(index, -1)}>
                <ArrowUp aria-hidden />
              </Button>
              <Button variant="ghost" size="sm" iconOnly aria-label={`Move ${labelOf(id)} down`} disabled={index === headlines.length - 1} onClick={() => move(index, 1)}>
                <ArrowDown aria-hidden />
              </Button>
            </li>
          ))}
        </ol>
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {view.choices.map((choice) => (
            <CheckboxRow key={choice.id} density="compact" checked={headlines.includes(choice.id)} disabled={!headlines.includes(choice.id) && headlines.length >= MAX_HEADLINES} onCheckedChange={(on) => toggle(choice.id, on)} title={choice.label} />
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <SegmentedControl
          label="Main chart"
          value={chart}
          onChange={setChart}
          options={[
            { id: "cumulative", label: "Cumulative" },
            { id: "daily", label: "Daily" },
          ]}
        />
        <SegmentedControl
          label="Breakdown by"
          value={breakdownBy}
          onChange={setBreakdownBy}
          options={[
            { id: "service", label: "Service" },
            { id: "segment", label: "Segment" },
            { id: "area", label: "Area" },
          ]}
        />
      </div>

      <fieldset className="grid gap-1">
        <legend className="mb-1 type-ui font-semibold text-strong">Panels</legend>
        <SwitchRow density="compact" title="Needs attention" description="Up to three exceptions found in your records, each with one link." checked={panels.attention} onChange={(on) => setPanels({ ...panels, attention: on })} />
        <SwitchRow density="compact" title="Breakdown" description="The selected measure, ranked by service, segment or area." checked={panels.breakdown} onChange={(on) => setPanels({ ...panels, breakdown: on })} />
        <SwitchRow density="compact" title="Team capacity" description="The next seven days: committed, open and available hours." checked={panels.capacity} onChange={(on) => setPanels({ ...panels, capacity: on })} />
      </fieldset>

      <SegmentedControl
        label="Home opens on"
        value={landing}
        onChange={setLanding}
        options={[
          { id: "today", label: "Today" },
          { id: "performance", label: "Performance" },
        ]}
      />

      <fieldset className="grid gap-2">
        <legend className="mb-1 type-ui font-semibold text-strong">Saved views</legend>
        {saved.length === 0 ? <p className="type-meta text-muted-foreground">None yet. A saved view keeps the period, comparison, filters and headlines.</p> : null}
        <ul className="grid gap-1">
          {saved.map((one) => (
            <li key={one.name} className="flex items-center gap-2 rounded-lg border border-line px-3 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="truncate type-support font-medium text-strong">{one.name}</p>
                <p className="truncate type-meta text-muted-foreground">
                  {one.preset === "custom" && one.from && one.to ? `${one.from} to ${one.to}` : PRESET_LABELS[one.preset]}
                  {Object.values(one.filters).filter(Boolean).length ? ` · ${Object.values(one.filters).filter(Boolean).join(", ")}` : ""}
                </p>
              </div>
              <button
                type="button"
                className={cn("min-h-8 rounded-md px-2 type-meta font-medium text-brand-300 underline-offset-4 hover:underline", focusRing)}
                onClick={() => {
                  onApply(one);
                  onClose();
                }}
              >
                Open
              </button>
              <Button variant="ghost" size="sm" iconOnly aria-label={`Delete saved view ${one.name}`} onClick={() => setSaved((list) => list.filter((s) => s.name !== one.name))}>
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex gap-2">
          <Input aria-label="Name for the current view" placeholder="Name the current view" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => (event.key === "Enter" ? (event.preventDefault(), addSaved()) : undefined)} />
          <Button variant="outline" size="sm" disabled={!name.trim() || saved.length >= 12} onClick={addSaved}>
            Add
          </Button>
        </div>
      </fieldset>

      <FormError message={error} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" disabled={busy || view.isDefault} onClick={() => void restore()}>
          Restore defaults
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" disabled={busy || headlines.length === 0} onClick={() => void submit()}>
            {busy ? "Saving…" : "Save view"}
          </Button>
        </div>
      </div>
    </div>
  );
}
