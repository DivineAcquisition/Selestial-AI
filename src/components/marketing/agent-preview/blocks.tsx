/** The lines a preview's cards are made of: a message out, an answer in, a fact, a thing done, and a thing left to the owner. */
import { Building2, CameraIcon, Check, Clock, FileText, Globe, Hand, Home, Lock, Mail, MapPin, Phone, Search, Users, type LucideIcon } from "@/components/icons";
import type { Block, IconId } from "@/lib/marketing/agent-previews";
import { cn } from "@/lib/utils";

import { Person } from "./art";

const ICONS: Record<Exclude<IconId, "car">, LucideIcon> = { pin: MapPin, clock: Clock, file: FileText, mail: Mail, phone: Phone, home: Home, building: Building2, check: Check, camera: CameraIcon, search: Search, users: Users, globe: Globe, hand: Hand, lock: Lock };

export function PreviewIcon({ id, className }: { id: IconId; className?: string }) {
  if (id !== "car") {
    const Icon = ICONS[id];
    return <Icon className={className} aria-hidden />;
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M4 16v-4l2-5h12l2 5v4M4 12h16M4 16h16v2.5h-3V16M4 16v2.5h3V16" fill="currentColor" fillOpacity=".18" />
    </svg>
  );
}

export function Blocks({ blocks, className }: { blocks: readonly Block[]; className?: string }) {
  return (
    <div className={cn("grid gap-2.5 text-[#1d1533]", className)}>
      {blocks.map((block) => {
        switch (block.kind) {
          case "send":
            return (
              <p key={block.words} className="ms-auto w-fit max-w-[92%] rounded-[1.35rem] rounded-br-md bg-[#1d1533] px-4 py-3 text-base leading-[1.35] text-white">
                {block.words}
              </p>
            );
          case "reply":
            return (
              <div key={block.words} className="flex items-end gap-2">
                <Person name={block.from} className="size-9 text-xs" />
                <p className="w-fit rounded-[1.35rem] rounded-bl-md bg-white px-4 py-3 text-base leading-[1.35] font-medium shadow-[0_0_0_1.5px_#e7e0f6]">
                  <span className="sr-only">{block.from}: </span>
                  {block.words}
                </p>
              </div>
            );
          case "fact":
            return (
              <div key={block.title} className="flex items-center gap-3 rounded-[1.25rem] bg-[#f3eeff] p-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white text-[#5126c7]">
                  <PreviewIcon id={block.icon} className="size-5" />
                </span>
                <p className="min-w-0 text-base leading-tight font-semibold tracking-[-0.01em]">
                  {block.title}
                  {block.note ? <span className="mt-0.5 block text-[14.5px] leading-snug font-normal tracking-normal text-[#554d6d]">{block.note}</span> : null}
                </p>
              </div>
            );
          case "done":
          case "yours": {
            const yours = block.kind === "yours";
            const Icon = yours ? Hand : Check;
            return (
              <p key={block.words} className={cn("flex items-center gap-3 rounded-[1.25rem] p-3 text-lg leading-tight font-semibold tracking-[-0.02em]", yours ? "bg-[#fff0c9] text-[#5a3800]" : "bg-[#d8f6e8] text-[#0b4a37]")}>
                <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", yours ? "bg-[#ffc861]" : "bg-[#12805f] text-white")}>
                  <Icon className="size-5" aria-hidden />
                </span>
                {block.words}
              </p>
            );
          }
        }
      })}
    </div>
  );
}
