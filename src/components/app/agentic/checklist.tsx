"use client";

/**
 * A cleaning checklist as rooms and tasks. Each task is a row with its own "Require photo" switch, so
 * nobody types syntax. It edits the same stored shape as before (`{ label, section?, requiresPhoto }[]`),
 * and a pasted list (one task per line, `Room: task [photo]` included) becomes rows.
 */
import { useId, useState } from "react";

import { ArrowDown, ArrowUp, CameraIcon, Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/selection";
import { CHECKLIST_LIMITS, checklistFromText, groupChecklist, newAreaId, type ChecklistSection } from "@/lib/app/agentic";
import { cn } from "@/lib/utils";

const input = "h-9 w-full min-w-0 rounded-lg border border-field bg-background px-2.5 text-sm text-strong outline-none placeholder:text-placeholder focus:border-brand-500/60 focus-visible:outline-2 focus-visible:outline-brand-500/40 disabled:opacity-60";

function AreaSwitch({ label, hint, checked, disabled, name, onChange }: { label: string; hint: string; checked: boolean; disabled?: boolean; name: string; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start justify-between gap-3 py-1 text-sm">
      <span className="min-w-0">
        <span className="block font-medium text-strong">{label}</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={checked} disabled={disabled} density="compact" label={`${label}: ${name.trim() || "this room"}`} onChange={onChange} />
    </label>
  );
}

export function ChecklistEditor({ sections, onChange, disabled, roomSuggestions = ["Kitchen", "Bathrooms", "Bedrooms", "Living areas", "Whole home"] }: { sections: ChecklistSection[]; onChange: (next: ChecklistSection[]) => void; disabled?: boolean; roomSuggestions?: readonly string[] }) {
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const base = useId();
  const setSection = (index: number, next: ChecklistSection) => onChange(sections.map((row, at) => (at === index ? next : row)));
  const move = (index: number, by: -1 | 1) => {
    const target = index + by;
    if (target < 0 || target >= sections.length) return;
    const next = [...sections];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  const unused = roomSuggestions.filter((name) => !sections.some((row) => row.name.trim().toLowerCase() === name.toLowerCase()));

  return (
    <div className="grid gap-3">
      {sections.length === 0 ? <p className="text-sm text-muted-foreground">No rooms yet. Add a room, then the tasks a cleaner does there.</p> : null}
      {sections.map((section, index) => {
        const roomId = `${base}-room-${index}`;
        return (
          <fieldset key={section.id ?? index} aria-labelledby={roomId} className="grid gap-2 rounded-xl border border-border bg-background p-3">
            <legend className="sr-only" id={roomId}>
              {section.name.trim() || "General"}
            </legend>
            <div className="flex flex-wrap items-center gap-2">
              <label className="min-w-0 flex-1">
                <span className="sr-only">Room name</span>
                <input className={cn(input, "font-semibold")} value={section.name} disabled={disabled} maxLength={CHECKLIST_LIMITS.section} placeholder="Room, for example Kitchen" onChange={(event) => setSection(index, { ...section, name: event.target.value })} />
              </label>
              {!disabled ? (
                <span className="flex items-center gap-0.5">
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${section.name || "this room"} up`} disabled={index === 0} onClick={() => move(index, -1)}>
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move ${section.name || "this room"} down`} disabled={index === sections.length - 1} onClick={() => move(index, 1)}>
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${section.name || "this room"} and its tasks`} onClick={() => onChange(sections.filter((_, at) => at !== index))}>
                    <Trash2 aria-hidden />
                  </Button>
                </span>
              ) : null}
            </div>
            <ul className="grid gap-1.5">
              {section.items.map((item, at) => {
                const setItem = (changes: Partial<typeof item>) => setSection(index, { ...section, items: section.items.map((row, k) => (k === at ? { ...row, ...changes } : row)) });
                return (
                  <li key={at} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <label className="min-w-0 flex-1 basis-full sm:basis-auto">
                      <span className="sr-only">Task {at + 1} in {section.name || "this room"}</span>
                      <input className={input} value={item.label} disabled={disabled} maxLength={CHECKLIST_LIMITS.label} placeholder="What the cleaner does" onChange={(event) => setItem({ label: event.target.value })} />
                    </label>
                    <label className={cn("inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-xs font-medium", item.requiresPhoto ? "border-brand-500/40 bg-brand-500/5 text-strong" : "border-border text-muted-foreground")}>
                      <CameraIcon aria-hidden className="size-3.5" />
                      Require photo
                      <Switch checked={item.requiresPhoto} disabled={disabled} density="compact" label={`Require a photo for ${item.label || `task ${at + 1}`}`} onChange={(checked) => setItem({ requiresPhoto: checked })} />
                    </label>
                    {!disabled ? (
                      <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove ${item.label || `task ${at + 1}`}`} onClick={() => setSection(index, { ...section, items: section.items.filter((_, k) => k !== at) })}>
                        <Trash2 aria-hidden />
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {section.photos || section.confirm || !disabled ? (
              <div className="grid gap-1.5 border-t border-border pt-2.5">
                <AreaSwitch
                  label="Before and after photos of this room"
                  hint="The crew adds both for this room. Photos of another room don’t count for it."
                  checked={Boolean(section.photos || section.confirm)}
                  disabled={disabled || section.confirm}
                  name={section.name}
                  onChange={(photos) => setSection(index, { ...section, id: section.id ?? newAreaId(), photos })}
                />
                <AreaSwitch
                  label="The crew lead confirms this area"
                  hint="Complete, partial or not done. Complete needs both photos; the others need a note. For large or commercial sites."
                  checked={Boolean(section.confirm)}
                  disabled={disabled}
                  name={section.name}
                  onChange={(confirm) => setSection(index, { ...section, id: section.id ?? newAreaId(), confirm, photos: confirm || section.photos })}
                />
              </div>
            ) : null}
            {!disabled ? (
              <div>
                <Button type="button" size="xs" variant="ghost" onClick={() => setSection(index, { ...section, items: [...section.items, { label: "", requiresPhoto: false }] })}>
                  <Plus aria-hidden /> Add a task
                </Button>
              </div>
            ) : null}
          </fieldset>
        );
      })}
      {!disabled ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button type="button" size="xs" variant="outline" onClick={() => onChange([...sections, { id: newAreaId(), name: "", items: [{ label: "", requiresPhoto: false }] }])}>
            <Plus aria-hidden /> Add a room
          </Button>
          {unused.slice(0, 4).map((name) => (
            <Button key={name} type="button" size="xs" variant="ghost" onClick={() => onChange([...sections, { id: newAreaId(), name, items: [{ label: "", requiresPhoto: false }] }])}>
              + {name}
            </Button>
          ))}
          <Button type="button" size="xs" variant="ghost" aria-expanded={pasting} onClick={() => setPasting((on) => !on)}>
            Paste a list
          </Button>
        </div>
      ) : null}
      {pasting && !disabled ? (
        <div className="grid gap-2 rounded-xl border border-dashed border-border p-3">
          <label className="grid gap-1 text-xs text-muted-foreground">
            One task per line. Start a line with a room and a colon to put it in that room.
            <textarea rows={5} className={cn(input, "h-auto py-2")} value={pasted} onChange={(event) => setPasted(event.target.value)} placeholder={"Kitchen: Wipe counters\nKitchen: Clean the oven front\nBathrooms: Scrub the shower"} />
          </label>
          <div className="flex gap-2">
            <Button
              type="button"
              size="xs"
              variant="primary"
              disabled={!pasted.trim()}
              onClick={() => {
                const added = groupChecklist(checklistFromText(pasted));
                const merged = [...sections.map((row) => ({ ...row, items: [...row.items] }))];
                for (const room of added) {
                  const existing = merged.find((row) => row.name.trim().toLowerCase() === room.name.toLowerCase());
                  if (existing) existing.items.push(...room.items);
                  else merged.push(room);
                }
                onChange(merged);
                setPasted("");
                setPasting(false);
              }}
            >
              Add these tasks
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setPasting(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
