"use client";

import { useEffect, useState } from "react";

import { AreaHeader, AreaIndex, plural, ScopeNote } from "@/components/checklists/areas";
import { CameraIcon, Check, RotateCcw } from "@/components/icons";
import { CopyButton, PrintButton } from "@/components/resources/actions";
import { quietTool, solidTool, toolButton } from "@/components/resources/styles";
import { RoomHouse, type RoomProgress } from "@/components/resources/art";
import { trackResourceUsed } from "@/lib/resources/analytics";
import type { Checklist, ChecklistId, Task } from "@/lib/resources/checklists";
import { cn } from "@/lib/utils";

type LastLook = { label: string; done: string }[];
type Room = Checklist["rooms"][number];

/** The heading of one area, so a link can open the list at it. */
const areaId = (list: string, index: number) => `${list}-area-${index + 1}`;
const lastRoom = (list: Checklist, lastLook: LastLook): Room => ({ name: "Before you leave", tasks: lastLook.map((item, index) => ({ id: `${list.id}-last-${index}`, label: item.label, done: item.done, photo: false })) });

/** Which room of the drawing each part of a list lights. */
const LIGHTS: Record<string, (keyof RoomProgress)[]> = {
  Kitchen: ["kitchen"],
  Bathrooms: ["bath"],
  "Living areas": ["living", "bedroom"],
  "Whole home": ["living", "bedroom"],
  Bedrooms: ["bedroom"],
  "Guest-ready check": ["living"],
  "Work areas": ["living"],
  Restrooms: ["bath"],
  "Break room": ["kitchen"],
  "Sales floor": ["living"],
  "Fitting rooms": ["bedroom"],
  Lobby: ["living"],
  "Hallways and stairs": ["bedroom"],
  "Shared restrooms": ["bath"],
  "Before you leave": ["door"],
};

export function checklistText(list: Checklist, lastLook: LastLook): string {
  return [
    `${list.name} clean checklist`,
    "",
    ...[...list.rooms, lastRoom(list, lastLook)].flatMap((room) => [room.name, ...room.tasks.map((task) => `[ ] ${task.label}${task.photo ? " (take a photo)" : ""}. Done when: ${task.done}`), ""]),
    `Not included unless agreed: ${list.notIncluded.join("; ")}.`,
  ].join("\n");
}

function Row({ task, on, onChange }: { task: Task; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <li className="break-inside-avoid">
      <label className="group flex min-h-11 cursor-pointer items-start gap-3 rounded-xl bg-[#eef7ff] px-3 py-2.5 hover:bg-[#e0f1ff] print:min-h-0 print:gap-2 print:bg-white print:px-0 print:py-0.5">
        <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} className="peer sr-only" />
        <span aria-hidden className={cn("mt-px flex size-6 shrink-0 items-center justify-center rounded-[7px] ring-2 peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#0b62a8] print:size-3.5 print:rounded-none print:border print:border-black print:bg-white print:ring-0", on ? "bg-[#0b62a8] ring-[#0b62a8]" : "bg-white ring-[#0c3a5c]/35")}>
          {on ? <Check className="size-4 text-white print:hidden" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn("block text-[15px] leading-snug font-semibold text-strong print:text-[12px] print:leading-tight", on && "text-muted-foreground line-through decoration-1 print:text-strong print:no-underline")}>
            {task.label}
            {task.photo ? (
              <span className="ms-2 inline-flex items-center gap-1 align-middle text-xs font-semibold text-[#0b62a8]">
                <CameraIcon className="size-3.5" aria-hidden />
                Photo
              </span>
            ) : null}
          </span>
          <span className="block text-sm leading-snug text-muted-foreground print:text-[10px] print:leading-tight print:text-black">{task.done}</span>
        </span>
      </label>
    </li>
  );
}

const ID = "cleaning-checklists";

export function ChecklistTool({ lists, lastLook }: { lists: Checklist[]; lastLook: LastLook }) {
  const [chosen, setChosen] = useState<ChecklistId>("standard");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  // A link can open one list: /resources/cleaning-checklists#deep.
  useEffect(() => {
    const read = () => {
      const id = window.location.hash.slice(1);
      // One of its areas opens the list it is on.
      const list = lists.find((row) => row.id === id || id.startsWith(`${row.id}-area-`));
      if (list) setChosen(list.id);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [lists]);

  const list = lists.find((row) => row.id === chosen)!;
  const rooms = [...list.rooms, lastRoom(list, lastLook)];
  const progress: RoomProgress = { kitchen: 0, bath: 0, living: 0, bedroom: 0, door: 0 };
  for (const room of rooms) for (const light of LIGHTS[room.name] ?? []) progress[light] = Math.max(progress[light], room.tasks.filter((task) => ticked.has(task.id)).length / room.tasks.length);
  const all = rooms.flatMap((room) => room.tasks);
  const done = all.filter((task) => ticked.has(task.id)).length;

  const countOf = (room: Room) => room.tasks.filter((task) => ticked.has(task.id)).length;

  const tick = (id: string, on: boolean) => {
    trackResourceUsed(ID);
    setTicked((before) => {
      const next = new Set(before);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-7 print:block">
      <div className="min-w-0">
        <fieldset className="print:hidden">
          <legend className="sr-only">Which clean is it?</legend>
          <div className="grid gap-3">
            {[...new Set(lists.map((row) => row.group))].map((group) => (
              <div key={group} role="group" aria-label={group}>
                <p className="mb-1.5 px-1 text-sm font-semibold text-[#0b4a7c]">{group}</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {lists.filter((row) => row.group === group).map((row) => (
                    <label key={row.id} className="relative cursor-pointer">
                      <input type="radio" name="checklist" value={row.id} checked={row.id === chosen} onChange={() => setChosen(row.id)} className="peer sr-only" />
                      <span className="flex min-h-12 items-center justify-center rounded-xl bg-white px-2 text-center text-[15px] font-semibold text-strong ring-1 ring-[#0c3a5c]/20 peer-checked:bg-[#06263f] peer-checked:text-white peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#0b62a8] hover:bg-[#e7f5ff] peer-checked:hover:bg-[#06263f]">{row.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </fieldset>
        {/* Every list is in the page's HTML; only the chosen one shows. */}
        {lists.map((row) => (
          <section key={row.id} id={row.id} hidden={row.id !== chosen} aria-label={`${row.name} clean checklist`} data-checklist={row.id} className="mt-5 scroll-mt-28 rounded-3xl bg-white p-4 ring-1 ring-[#0c3a5c]/12 sm:p-7 print:mt-0 print:p-0 print:ring-0">
            <h2 className="px-2 font-heading text-2xl font-semibold tracking-tight text-strong sm:text-[1.75rem] print:px-0 print:text-xl">{row.name} clean checklist</h2>
            <p className="mt-1 px-2 text-[15px] text-muted-foreground print:px-0 print:text-xs">{row.when}</p>
            <p className="mt-3 hidden gap-6 text-xs print:flex">
              <span>Address: ______________________</span>
              <span>Date: ____________</span>
              <span>Cleaner: ________________</span>
            </p>
            {[...row.rooms, lastRoom(row, lastLook)].map((room, index) => (
              <div key={room.name} className="@container mt-4 overflow-hidden rounded-2xl ring-1 ring-[#0c3a5c]/12 print:mt-2 print:rounded-none print:ring-0">
                <AreaHeader id={areaId(row.id, index)} name={room.name} over={`Area ${index + 1}`} count={`${countOf(room)} of ${room.tasks.length}`} countLabel={`${countOf(room)} of ${plural(room.tasks.length, "task")} ticked`} look="site" className="scroll-mt-28 print:hidden" />
                {/* On paper an area is a plain heading, so a list stays on a page. */}
                <p aria-hidden className="hidden font-heading text-sm font-semibold tracking-tight text-black print:block">
                  {room.name}
                </p>
                <ul className="grid gap-2 p-3 @2xl:grid-cols-2 print:block print:p-0">
                  {room.tasks.map((task) => (
                    <Row key={task.id} task={task} on={ticked.has(task.id)} onChange={(on) => tick(task.id, on)} />
                  ))}
                </ul>
              </div>
            ))}
            <p className="mt-6 rounded-2xl bg-[#eef7ff] px-4 py-3 text-[15px] leading-relaxed text-strong print:mt-3 print:bg-white print:p-0 print:text-xs">
              <strong className="font-semibold">Not included unless you agree it:</strong> {row.notIncluded.map((item, index) => (index ? item.charAt(0).toLowerCase() + item.slice(1) : item)).join("; ")}.
            </p>
            <div className="mt-4 print:hidden">
              <ScopeNote tone="available" title="Available add-ons" items={row.addOns} look="site" />
            </div>
          </section>
        ))}
        {/* On a phone the house is under the list, so the count follows the thumb. */}
        <p aria-hidden className="sticky bottom-3 z-10 mt-4 flex items-center gap-4 rounded-2xl bg-[#06263f] px-5 py-3 text-white shadow-lg lg:hidden print:hidden">
          <span className="font-heading text-lg font-semibold whitespace-nowrap tabular-nums">
            {done} of {all.length}
          </span>
          <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/20">
            <span className="block h-full rounded-full bg-[#ffd24a] motion-safe:transition-[width] motion-safe:duration-300" style={{ width: `${(done / all.length) * 100}%` }} />
          </span>
        </p>
      </div>
      <aside className="grid gap-4 rounded-3xl bg-gradient-to-br from-[#93e0ff] to-[#8cc4ff] p-5 text-[#06263f] sm:p-6 lg:sticky lg:top-24 print:hidden" aria-label="Your progress">
        <RoomHouse progress={progress} />
        <p role="status" className="font-heading text-2xl leading-tight font-semibold tracking-tight">
          {done === 0 ? "Tick a task to turn the lights on" : done === all.length ? "All done. Lock up." : `${done} of ${all.length} done`}
        </p>
        <div className="flex flex-wrap gap-2">
          <PrintButton resource={ID} label="Print this list" className={solidTool} />
          <CopyButton resource={ID} text={() => checklistText(list, lastLook)} label="Copy" className={quietTool} />
          {done > 0 ? (
            <button type="button" onClick={() => setTicked(new Set())} className={cn(toolButton, "px-2 text-[#06263f] hover:underline")}>
              <RotateCcw aria-hidden />
              Clear
            </button>
          ) : null}
        </div>
        <p className="text-[13px] leading-snug">Ticks stay on this page and clear when you close it.</p>
        <AreaIndex look="site" className="-mx-2 hidden border-t border-[#06263f]/15 pt-3 lg:block" areas={rooms.map((room, index) => ({ id: areaId(list.id, index), name: room.name, count: `${countOf(room)}/${room.tasks.length}` }))} />
      </aside>
    </div>
  );
}
