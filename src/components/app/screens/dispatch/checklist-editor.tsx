"use client";

/**
 * Checklists by service, edited as rooms and task rows with a "Require photo" switch. No syntax to type. Saving
 * makes a new version through the same mutation as before (dispatchOps.setChecklistTemplate), naming the version
 * the editor started from so a second editor's save is never silently replaced.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { ChangeReview, SaveState } from "@/components/app/guided";
import { ArrowUp, CameraIcon, ChevronDown, ListChecks, Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { checklistDiff, move, newKey, NO_ROOM, ROOM_SUGGESTIONS, tasksFromPaste, toItems, toRooms, type Room } from "@/lib/app/checklist";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";

type Template = { templateId: string; serviceType: string; version: number; items: { label: string; section?: string; requiresPhoto: boolean }[]; by: string | null; retired: boolean };
type Editing = { serviceType: string; startedFrom: number; original: Template["items"]; rooms: Room[]; isNew: boolean };

const iconButton = "inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-30 disabled:hover:bg-transparent";

export function ChecklistTemplates({ canEdit }: { canEdit: boolean }) {
  const { companyId } = useCompany();
  const templates = useQuery(api.dispatchOps.checklistTemplates, { companyId }) as Template[] | undefined;
  const retire = useMutation(api.dispatchOps.retireChecklistTemplate);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState<Editing | null>(null);

  const open = (template: Template | null) =>
    setEditing(
      template
        ? { serviceType: template.serviceType, startedFrom: template.version, original: template.items, rooms: toRooms(template.items), isNew: false }
        : { serviceType: "", startedFrom: 0, original: [], rooms: [{ key: newKey("room"), name: "Kitchen", tasks: [{ key: newKey("task"), label: "", requiresPhoto: false }] }], isNew: true },
    );

  if (templates === undefined) return <Skeleton className="h-24 rounded-xl" />;
  if (editing) return <ChecklistEditor editing={editing} setEditing={setEditing} existing={templates} onDone={() => setEditing(null)} />;

  return (
    <div className="grid gap-3">
      {templates.length === 0 ? (
        <p className="text-sm text-muted-foreground">No service has a checklist yet, so new visits start without one.</p>
      ) : (
        <ul className="grid gap-2">
          {templates.map((template) => {
            const rooms = toRooms(template.items);
            const photos = template.items.filter((item) => item.requiresPhoto).length;
            return (
              <li key={template.templateId} className={cn("rounded-xl border border-border bg-background px-3.5 py-3", template.retired && "opacity-70")}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-strong">{template.serviceType}</p>
                    <p className="text-xs text-muted-foreground">
                      {template.items.length} {template.items.length === 1 ? "task" : "tasks"} in {rooms.length} {rooms.length === 1 ? "area" : "areas"} · {photos} {photos === 1 ? "needs a photo" : "need photos"} · version {template.version}
                      {template.retired ? " · not used for new visits" : ""}
                    </p>
                  </div>
                  {canEdit ? (
                    <div className="flex gap-2">
                      <Button variant="outline" size="xs" onClick={() => open(template)}>
                        {template.retired ? "Edit and use again" : "Edit"}
                      </Button>
                      {!template.retired ? (
                        <Button variant="ghost" size="xs" disabled={busy} onClick={() => void run(() => retire({ companyId, templateId: template.templateId as never }))}>
                          Stop using
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <details className="group mt-1.5">
                  <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded text-xs font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
                    Show tasks <ChevronDown className="size-3 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
                  </summary>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    {rooms.map((room) => (
                      <div key={room.key}>
                        <p className="text-xs font-semibold text-strong">{room.name || NO_ROOM}</p>
                        <ul className="mt-0.5 grid gap-0.5 text-xs text-muted-foreground">
                          {room.tasks.map((task) => (
                            <li key={task.key} className="flex items-center gap-1.5">
                              {task.label}
                              {task.requiresPhoto ? (
                                <span className="inline-flex items-center gap-0.5 text-brand-300">
                                  <CameraIcon className="size-3" aria-hidden /> photo
                                </span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
      {canEdit ? (
        <div>
          <Button variant="outline" size="sm" onClick={() => open(null)}>
            <Plus aria-hidden /> Add a checklist for a service
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

function ChecklistEditor({ editing, setEditing, existing, onDone }: { editing: Editing; setEditing: (next: Editing) => void; existing: Template[]; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.dispatchOps.setChecklistTemplate);
  const { busy, error, run, setError } = useRun();
  const [paste, setPaste] = useState<string | null>(null);
  const [newRoom, setNewRoom] = useState("");
  const items = toItems(editing.rooms);
  const diff = checklistDiff(editing.original, items);
  const dirty = editing.isNew ? items.length > 0 : diff.added + diff.removed + diff.photoChanged > 0 || diff.reordered;
  const setRooms = (rooms: Room[]) => setEditing({ ...editing, rooms });
  const setRoom = (index: number, room: Room) => setRooms(editing.rooms.map((before, at) => (at === index ? room : before)));
  const existingName = editing.isNew ? existing.find((t) => t.serviceType.trim().toLowerCase() === editing.serviceType.trim().toLowerCase()) : undefined;

  const addRoom = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed || editing.rooms.some((room) => room.name.trim().toLowerCase() === trimmed.toLowerCase())) return;
    setRooms([...editing.rooms, { key: newKey("room"), name: trimmed, tasks: [{ key: newKey("task"), label: "", requiresPhoto: false }] }]);
    setNewRoom("");
  };

  const submit = () =>
    run(async () => {
      if (!editing.serviceType.trim()) return setError("Name the service this checklist is for.");
      if (items.length === 0) return setError("Add at least one task. To stop using a checklist, choose Stop using instead.");
      if (existingName) return setError(`${existingName.serviceType} already has a checklist. Edit that one instead.`);
      await save({ companyId, serviceType: editing.serviceType.trim(), items, expectedVersion: editing.startedFrom });
      onDone();
    });

  return (
    <div className="grid gap-4 rounded-2xl border border-brand-500/30 bg-background p-4">
      <div className="flex flex-wrap items-center gap-2">
        <ListChecks className="size-4 text-brand-300" aria-hidden />
        <h3 className="flex-1 text-sm font-semibold text-strong">{editing.isNew ? "New checklist" : `${editing.serviceType} checklist`}</h3>
        <SaveState state={busy ? "saving" : dirty ? "unsaved" : "saved"} message={!dirty && !busy ? "No changes yet" : undefined} />
      </div>

      {editing.isNew ? (
        <Field label="Service" hint="Use the service's name as it appears on visits. Capitals and spacing don't matter.">
          <TextInput value={editing.serviceType} maxLength={80} onChange={(event) => setEditing({ ...editing, serviceType: event.target.value })} placeholder="Standard clean" />
        </Field>
      ) : null}

      <ol className="grid gap-3" aria-label="Areas">
        {editing.rooms.map((room, roomIndex) => (
          <li key={room.key} className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
              <TextInput aria-label={`Area ${roomIndex + 1} name`} value={room.name} placeholder={NO_ROOM} maxLength={80} onChange={(event) => setRoom(roomIndex, { ...room, name: event.target.value })} className="h-9 max-w-[16rem] font-medium" />
              <span className="text-xs text-muted-foreground">
                {room.tasks.filter((task) => task.label.trim()).length} tasks
              </span>
              <span className="ml-auto flex items-center">
                <button type="button" className={iconButton} disabled={roomIndex === 0} onClick={() => setRooms(move(editing.rooms, roomIndex, -1))} aria-label={`Move ${room.name || NO_ROOM} up`}>
                  <ArrowUp className="size-4" aria-hidden />
                </button>
                <button type="button" className={iconButton} disabled={roomIndex === editing.rooms.length - 1} onClick={() => setRooms(move(editing.rooms, roomIndex, 1))} aria-label={`Move ${room.name || NO_ROOM} down`}>
                  <ArrowUp className="size-4 rotate-180" aria-hidden />
                </button>
                <button type="button" className={cn(iconButton, "hover:text-destructive-foreground")} onClick={() => setRooms(editing.rooms.filter((_, at) => at !== roomIndex))} aria-label={`Remove ${room.name || NO_ROOM} and its tasks`}>
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </span>
            </div>
            <ul className="grid divide-y divide-border">
              {room.tasks.map((task, taskIndex) => {
                const setTask = (patch: Partial<typeof task>) => setRoom(roomIndex, { ...room, tasks: room.tasks.map((before, at) => (at === taskIndex ? { ...before, ...patch } : before)) });
                const switchId = `${task.key}-photo`;
                return (
                  <li key={task.key} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <TextInput aria-label={`${room.name || NO_ROOM}, task ${taskIndex + 1}`} value={task.label} maxLength={200} placeholder="Describe the task" onChange={(event) => setTask({ label: event.target.value })} className="h-9 min-w-[12rem] flex-1" />
                    <span className="flex items-center gap-2">
                      <label htmlFor={switchId} className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <CameraIcon className={cn("size-3.5", task.requiresPhoto && "text-brand-300")} aria-hidden /> Require photo
                      </label>
                      <Switch id={switchId} density="compact" checked={task.requiresPhoto} onChange={(checked) => setTask({ requiresPhoto: checked })} />
                    </span>
                    <span className="flex items-center">
                      <button type="button" className={iconButton} disabled={taskIndex === 0} onClick={() => setRoom(roomIndex, { ...room, tasks: move(room.tasks, taskIndex, -1) })} aria-label={`Move "${task.label || "this task"}" up`}>
                        <ArrowUp className="size-4" aria-hidden />
                      </button>
                      <button type="button" className={iconButton} disabled={taskIndex === room.tasks.length - 1} onClick={() => setRoom(roomIndex, { ...room, tasks: move(room.tasks, taskIndex, 1) })} aria-label={`Move "${task.label || "this task"}" down`}>
                        <ArrowUp className="size-4 rotate-180" aria-hidden />
                      </button>
                      <button type="button" className={cn(iconButton, "hover:text-destructive-foreground")} onClick={() => setRoom(roomIndex, { ...room, tasks: room.tasks.filter((_, at) => at !== taskIndex) })} aria-label={`Remove "${task.label || "this task"}"`}>
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-2 border-t border-border px-3 py-2">
              <Button size="xs" variant="ghost" onClick={() => setRoom(roomIndex, { ...room, tasks: [...room.tasks, { key: newKey("task"), label: "", requiresPhoto: false }] })}>
                <Plus aria-hidden /> Add a task
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setPaste(paste === null ? room.key : null)} aria-expanded={paste === room.key}>
                Paste several tasks
              </Button>
            </div>
            {paste === room.key ? (
              <PasteTasks
                onCancel={() => setPaste(null)}
                onAdd={(text) => {
                  const added = tasksFromPaste(text);
                  setRoom(roomIndex, { ...room, tasks: [...room.tasks.filter((task) => task.label.trim()), ...added] });
                  setPaste(null);
                }}
              />
            ) : null}
          </li>
        ))}
      </ol>

      <div className="grid gap-2">
        <p className="text-xs font-medium text-strong">Add an area</p>
        <div className="flex flex-wrap gap-1.5">
          {ROOM_SUGGESTIONS.filter((name) => !editing.rooms.some((room) => room.name.trim().toLowerCase() === name.toLowerCase())).map((name) => (
            <button key={name} type="button" onClick={() => addRoom(name)} className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-card px-3 text-xs font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
              <Plus className="size-3" aria-hidden /> {name}
            </button>
          ))}
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            addRoom(newRoom);
          }}
        >
          <TextInput aria-label="Another area" value={newRoom} maxLength={80} placeholder="Another area, like Garage" onChange={(event) => setNewRoom(event.target.value)} className="h-9 max-w-[16rem]" />
          <Button type="submit" size="sm" variant="outline" disabled={!newRoom.trim()}>
            Add
          </Button>
        </form>
      </div>

      {dirty ? (
        <ChangeReview
          changes={[
            ...(editing.isNew ? [{ label: "Checklist", after: `${diff.total} tasks, ${diff.photos} with a required photo` }] : []),
            ...(!editing.isNew && diff.added ? [{ label: "Tasks added", after: String(diff.added) }] : []),
            ...(!editing.isNew && diff.removed ? [{ label: "Tasks removed", after: String(diff.removed) }] : []),
            ...(!editing.isNew && diff.photoChanged ? [{ label: "Photo rule changed", after: `${diff.photoChanged} ${diff.photoChanged === 1 ? "task" : "tasks"}` }] : []),
            ...(!editing.isNew && diff.reordered ? [{ label: "Order", after: "Changed" }] : []),
          ]}
          affects={[editing.isNew ? "New visits for this service start with this checklist." : `Visits scheduled after you save use version ${editing.startedFrom + 1}. Visits already scheduled keep the checklist they were given.`, "Cleaners see a photo request on each task that requires one. They can't report the visit done until each of those tasks has its photo."]}
          audience="none"
        />
      ) : null}

      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" loading={busy} disabled={!dirty} onClick={() => void submit()}>
          {editing.isNew ? "Save checklist" : `Save as version ${editing.startedFrom + 1}`}
        </Button>
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function PasteTasks({ onAdd, onCancel }: { onAdd: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  return (
    <div className="grid gap-2 border-t border-border px-3 py-3">
      <Field label="One task per line" hint="Bullets and numbers are removed. Turn on Require photo for each task afterward.">
        <TextArea value={text} rows={4} onChange={(event) => setText(event.target.value)} placeholder={"Wipe counters\nClean the sink\nEmpty the bins"} />
      </Field>
      <div className="flex gap-2">
        <Button size="xs" variant="outline" disabled={!text.trim()} onClick={() => onAdd(text)}>
          Add {tasksFromPaste(text).length || ""} tasks
        </Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
