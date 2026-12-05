"use client";

/**
 * Checklists by service, edited as rooms and task rows with a "Require photo" switch. Nobody types syntax.
 *
 * Two kinds of checklist reach a new visit (convex/lib/dispatch/templates.ts `currentTemplate`):
 * - a service's own list, which follows the service's published "What's included" (edited in Services);
 * - a list saved by name here, which customizes services of that name, or covers a service type with no service.
 * Between the two, the one saved last is used. This screen says which one new visits use, lets a manager customize a
 * service's list for Dispatch on purpose, and restore the service's list again (retiring the customization).
 *
 * Saving makes a new version for visits created afterwards; visits already scheduled keep theirs. A save made from an
 * out-of-date copy is refused by the server (`expectedVersion`), so one person never replaces another's change.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { ChangeReview, DraftState, RestoreShared, SourceTag } from "@/components/app/guided";
import { ArrowUp, CameraIcon, ChevronDown, Plus, Trash2 } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields";
import { Switch } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { addRoom, addTask, checklistChanges, checklistProblems, checklistSummary, itemsFromRooms, moveRoom, moveTask, removeRoom, removeTask, roomsFromItems, summaryWords, updateRoom, updateTask, type ChecklistItem, type ChecklistRoom } from "@/lib/app/checklist";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";

type Template = FunctionReturnType<typeof api.dispatchOps.checklistTemplates>[number];

/** The same normalizing the server uses to match a name (convex/lib/dispatch/templates.ts `serviceKey`). */
const nameKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

type Editing = {
  /** What the list started as, for the review of changes. */
  before: ChecklistItem[];
  rooms: ChecklistRoom[];
  serviceType: string;
  /** The name can be typed only for a brand-new checklist. */
  nameLocked: boolean;
  /** The version being edited under this name, or 0 when none exists. Sent so a stale save is refused. */
  expectedVersion: number;
  /** Set when this customizes a service's own list: that service's name. */
  customizing: string | null;
};

export function Checklists({ canEdit }: { canEdit: boolean }) {
  const { companyId } = useCompany();
  const templates = useQuery(api.dispatchOps.checklistTemplates, { companyId });
  const retire = useMutation(api.dispatchOps.retireChecklistTemplate);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [restoring, setRestoring] = useState<Template | null>(null);

  const byName = useMemo(() => {
    const map = new Map<string, Template>();
    for (const row of templates ?? []) if (row.source === "custom") map.set(row.nameKey, row);
    return map;
  }, [templates]);

  if (templates === undefined) return <Skeleton className="h-24 rounded-xl" />;

  const active = templates.filter((row) => !row.retired);
  const stopped = templates.filter((row) => row.retired);

  const startEdit = (row: Template) => {
    const own = byName.get(row.nameKey);
    setRestoring(null);
    setEditing({
      before: row.items,
      rooms: roomsFromItems(row.items),
      serviceType: row.serviceType,
      nameLocked: true,
      // Customizing or editing both save under the name. A retired list under the name still counts as its version.
      expectedVersion: row.source === "custom" ? row.version : (own?.version ?? 0),
      customizing: row.source === "service" ? row.serviceType : null,
    });
  };

  return (
    <div className="@container grid gap-3">
      <div>
        <p className="text-sm font-medium text-strong">Checklists by service</p>
        <p className="text-xs leading-relaxed text-muted-foreground">A new visit starts with its service&rsquo;s checklist. Changes apply to visits created afterwards; visits already scheduled keep theirs.</p>
      </div>

      {active.length === 0 && !editing ? <p className="text-sm text-muted-foreground">No checklist yet, so new visits start without one. Publishing a service&rsquo;s included tasks in Services creates one, or add one here.</p> : null}

      <ul className="grid gap-2">
        {active.map((row) => (
          <ChecklistRow key={row.templateId} row={row} canEdit={canEdit} busy={busy} customized={row.source === "service" && byName.get(row.nameKey)?.retired === false} onEdit={() => startEdit(row)} onStop={() => void run(() => retire({ companyId, templateId: row.templateId }))} onRestore={() => setRestoring(row)} />
        ))}
      </ul>

      {restoring ? (
        <div className="grid gap-3 rounded-xl border border-brand-500/30 bg-card p-3">
          <ChangeReview
            title="Use the service's checklist again"
            facts={{
              changes: [`New "${restoring.serviceType}" visits booked from the service use the service's own included tasks instead of this customized list.`],
              affects: ["Visits already scheduled keep the checklist they were given.", "The customized list is kept under Not used for new visits, so it can be used again."],
              communication: "No one is notified. Cleaners see the change on their next new visit.",
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  await retire({ companyId, templateId: restoring.templateId });
                  setRestoring(null);
                })
              }
            >
              Use the service&rsquo;s checklist
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setRestoring(null)}>
              Keep the customized list
            </Button>
          </div>
        </div>
      ) : null}

      {editing ? (
        <Editor editing={editing} setEditing={setEditing} onDone={() => setEditing(null)} existing={byName} />
      ) : canEdit ? (
        <div>
          <Button variant="outline" size="sm" onClick={() => setEditing({ before: [], rooms: addRoom([], ""), serviceType: "", nameLocked: false, expectedVersion: 0, customizing: null })}>
            <Plus aria-hidden />
            Add a checklist
          </Button>
        </div>
      ) : null}

      {stopped.length > 0 ? (
        <Disclosure variant="plain" title={`Not used for new visits · ${stopped.length}`} summary="Kept for reference. Use one again by editing it.">
          <ul className="grid gap-2">
            {stopped.map((row) => (
              <ChecklistRow key={row.templateId} row={row} canEdit={canEdit} busy={busy} onEdit={() => startEdit(row)} />
            ))}
          </ul>
        </Disclosure>
      ) : null}
      {!editing ? <FormError message={error} /> : null}
    </div>
  );
}

function sourceLine(row: Template): { tag: React.ReactNode; status: string | null; restorable: boolean } {
  if (row.source === "service") {
    return {
      tag: <SourceTag source={{ kind: "service", label: "From the service's included tasks" }} />,
      status: row.customizedBy ? "Not used for new visits right now: a list customized in Dispatch is newer." : row.retired ? null : "Used for new visits booked from this service.",
      restorable: false,
    };
  }
  if (row.customizes > 0) {
    return {
      tag: <SourceTag source={{ kind: "custom", label: "Customized in Dispatch" }} />,
      status: row.retired
        ? "The service's own list is used instead."
        : row.customizing > 0
          ? "Used instead of the service's own list for new visits."
          : "The service published newer tasks, so visits booked from it use the service's list. This list still applies to visits of this name that were not booked from a service.",
      restorable: !row.retired && row.customizing > 0,
    };
  }
  return { tag: null, status: row.retired ? null : "Used for new visits of this service type.", restorable: false };
}

function ChecklistRow({ row, canEdit, busy, customized = false, onEdit, onStop, onRestore }: { row: Template; canEdit: boolean; busy: boolean; customized?: boolean; onEdit: () => void; onStop?: () => void; onRestore?: () => void }) {
  const [open, setOpen] = useState(false);
  const { tag, status, restorable } = sourceLine(row);
  const rooms = roomsFromItems(row.items);
  return (
    <li className={cn("rounded-xl border border-border bg-background px-3 py-2.5 text-sm", row.retired && "opacity-75")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid min-w-0 gap-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-strong">{row.serviceType}</span>
            {tag}
          </p>
          <p className="text-xs text-muted-foreground">
            {summaryWords(checklistSummary(row.items))} · version {row.version}
            {row.by ? ` · saved by ${row.by}` : ""}
          </p>
          {status ? <p className="text-xs text-muted-foreground">{status}</p> : null}
          {restorable && canEdit && onRestore ? (
            <div>
              <RestoreShared label="Use the service's checklist again" onRestore={onRestore} disabled={busy} />
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronDown className={cn("transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
            {open ? "Hide tasks" : "Show tasks"}
          </Button>
          {row.source === "service" ? (
            <>
              <Button variant="outline" size="xs" render={<Link href="/app/services" />}>
                Edit in Services
              </Button>
              {/* A service already customized here is changed by editing that customized list, never by a second one. */}
              {canEdit && !row.retired && !customized ? (
                <Button variant="outline" size="xs" onClick={onEdit}>
                  Customize for Dispatch
                </Button>
              ) : null}
            </>
          ) : canEdit ? (
            <>
              <Button variant="outline" size="xs" onClick={onEdit}>
                {row.retired ? "Use again, edited" : "Edit"}
              </Button>
              {!row.retired && onStop ? (
                <Button variant="ghost" size="xs" disabled={busy} onClick={onStop}>
                  Stop using
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      {open ? <RoomsPreview rooms={rooms} /> : null}
    </li>
  );
}

/** The checklist as a cleaner reads it on their job page: rooms in order, photo tasks marked in words. */
function RoomsPreview({ rooms }: { rooms: ChecklistRoom[] }) {
  return (
    <div className="mt-2 grid gap-2 border-t border-border pt-2 @md:grid-cols-2">
      {rooms.map((room) => (
        <div key={room.id}>
          <p className="text-xs font-semibold text-strong">{room.name || "General"}</p>
          <ul className="mt-0.5 grid gap-0.5 text-xs text-muted-foreground">
            {room.tasks.map((task) => (
              <li key={task.id} className="flex items-center gap-1.5">
                <span aria-hidden className="size-1 rounded-full bg-muted-foreground/60" />
                {task.label}
                {task.requiresPhoto ? (
                  <span className="inline-flex items-center gap-0.5 font-medium text-strong">
                    <CameraIcon className="size-3" aria-hidden /> photo
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Editor({ editing, setEditing, onDone, existing }: { editing: Editing; setEditing: (next: Editing) => void; onDone: () => void; existing: Map<string, Template> }) {
  const { companyId } = useCompany();
  const save = useMutation(api.dispatchOps.setChecklistTemplate);
  const { busy, error, run } = useRun();
  const [tried, setTried] = useState(false);
  const rooms = editing.rooms;
  const set = (next: ChecklistRoom[]) => setEditing({ ...editing, rooms: next });
  const items = itemsFromRooms(rooms);
  const problems = [...(editing.serviceType.trim() ? [] : ["Name the service this checklist is for."]), ...checklistProblems(rooms)];
  const changes = checklistChanges(editing.before, items);
  const clash = !editing.nameLocked ? existing.get(nameKey(editing.serviceType)) : undefined;
  const stale = error?.startsWith("Someone saved this checklist") ?? false;
  const nextVersion = editing.expectedVersion + 1;

  return (
    <form
      className="grid gap-4 rounded-xl border border-brand-500/30 bg-card p-3.5"
      aria-label={editing.customizing ? `Customize the ${editing.customizing} checklist` : editing.nameLocked ? `Edit the ${editing.serviceType} checklist` : "New checklist"}
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (problems.length > 0) return;
        void run(async () => {
          await save({ companyId, serviceType: editing.serviceType.trim(), items, expectedVersion: editing.expectedVersion });
          onDone();
        });
      }}
    >
      <div className="grid gap-1">
        <p className="text-sm font-semibold text-strong">{editing.customizing ? `Customize “${editing.customizing}” for Dispatch` : editing.nameLocked ? `Edit “${editing.serviceType}”` : "New checklist"}</p>
        {editing.customizing ? <p className="text-xs text-muted-foreground">Starts from the service&rsquo;s included tasks. Saving makes Dispatch use this list for new visits instead; you can go back to the service&rsquo;s list at any time.</p> : null}
      </div>

      {!editing.nameLocked ? (
        <Field label="Service" hint="Matched to a visit's service name, ignoring capitals and spacing." error={clash ? `A checklist named “${clash.serviceType}” already exists. Edit that one instead.` : null}>
          <TextInput value={editing.serviceType} onChange={(event) => setEditing({ ...editing, serviceType: event.target.value })} maxLength={80} placeholder="Deep clean" required />
        </Field>
      ) : null}

      <ol className="grid gap-3" aria-label="Rooms">
        {rooms.map((room, roomIndex) => (
          <li key={room.id} className="grid gap-2 rounded-xl border border-border bg-background p-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium text-muted-foreground">
                Room or area
                <TextInput value={room.name} maxLength={80} placeholder={roomIndex === 0 ? "Kitchen (optional)" : "Bathroom"} onChange={(event) => set(updateRoom(rooms, room.id, { name: event.target.value }))} />
              </label>
              <div className="flex gap-1">
                <IconButton label={`Move ${room.name || "this room"} up`} disabled={roomIndex === 0} onClick={() => set(moveRoom(rooms, room.id, -1))}>
                  <ArrowUp className="size-4" aria-hidden />
                </IconButton>
                <IconButton label={`Move ${room.name || "this room"} down`} disabled={roomIndex === rooms.length - 1} onClick={() => set(moveRoom(rooms, room.id, 1))}>
                  <ArrowUp className="size-4 rotate-180" aria-hidden />
                </IconButton>
                <IconButton label={`Remove ${room.name || "this room"} and its tasks`} onClick={() => set(removeRoom(rooms, room.id))}>
                  <Trash2 className="size-4" aria-hidden />
                </IconButton>
              </div>
            </div>
            <ul className="grid gap-1.5" aria-label={`Tasks in ${room.name || "this room"}`}>
              {room.tasks.map((task, taskIndex) => {
                const photoId = `${room.id}-${task.id}-photo`;
                return (
                  <li key={task.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 @lg:grid-cols-[minmax(0,1fr)_auto_auto]">
                    <TextInput aria-label={`Task ${taskIndex + 1}${room.name ? ` in ${room.name}` : ""}`} value={task.label} maxLength={200} placeholder="Wipe counters" onChange={(event) => set(updateTask(rooms, room.id, task.id, { label: event.target.value }))} />
                    <span className="flex items-center gap-2 text-xs text-strong">
                      <Switch density="compact" checked={task.requiresPhoto} labelledBy={photoId} onChange={(checked) => set(updateTask(rooms, room.id, task.id, { requiresPhoto: checked }))} />
                      <span id={photoId} className="inline-flex items-center gap-1">
                        <CameraIcon className="size-3.5 text-muted-foreground" aria-hidden />
                        Require photo
                        <span className="sr-only"> for {task.label || `task ${taskIndex + 1}`}</span>
                      </span>
                    </span>
                    <span className="col-span-2 flex justify-end gap-1 @lg:col-span-1">
                      <IconButton label={`Move ${task.label || "task"} up`} disabled={taskIndex === 0} onClick={() => set(moveTask(rooms, room.id, task.id, -1))}>
                        <ArrowUp className="size-4" aria-hidden />
                      </IconButton>
                      <IconButton label={`Move ${task.label || "task"} down`} disabled={taskIndex === room.tasks.length - 1} onClick={() => set(moveTask(rooms, room.id, task.id, 1))}>
                        <ArrowUp className="size-4 rotate-180" aria-hidden />
                      </IconButton>
                      <IconButton label={`Remove ${task.label || "task"}`} onClick={() => set(removeTask(rooms, room.id, task.id))}>
                        <Trash2 className="size-4" aria-hidden />
                      </IconButton>
                    </span>
                  </li>
                );
              })}
            </ul>
            <div>
              <Button size="xs" variant="ghost" onClick={() => set(addTask(rooms, room.id))}>
                <Plus aria-hidden />
                Add a task{room.name ? ` to ${room.name}` : ""}
              </Button>
            </div>
          </li>
        ))}
      </ol>
      <div>
        <Button size="sm" variant="outline" onClick={() => set(addRoom(rooms))}>
          <Plus aria-hidden />
          Add a room
        </Button>
      </div>

      <ChangeReview
        facts={{
          changes: editing.before.length === 0 ? [`New checklist: ${summaryWords(checklistSummary(items))}`] : changes.length ? changes : [],
          affects: [`Saved as version ${nextVersion}. Visits created from now on use it; visits already scheduled keep their checklist.`, ...(editing.customizing ? [`Dispatch uses it instead of “${editing.customizing}”'s own included tasks until you restore them.`] : [])],
          communication: "No one is notified. Cleaners see it on their next new visit.",
        }}
      />

      {tried && problems.length > 0 ? (
        <ul className="grid gap-1 text-sm text-warning-foreground" role="alert">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" size="sm" loading={busy} disabled={Boolean(clash) || stale || (editing.before.length > 0 && changes.length === 0)}>
          Save as version {nextVersion}
        </Button>
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
        {stale ? <DraftState state="stale" words="Someone else saved a newer version. Cancel, then open the checklist again to see it." /> : tried && problems.length > 0 ? <DraftState state="invalid" /> : editing.before.length > 0 && changes.length === 0 ? <span className="text-xs text-muted-foreground">No changes yet.</span> : <DraftState state="unsaved" />}
      </div>
    </form>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-40">
      {children}
    </button>
  );
}
