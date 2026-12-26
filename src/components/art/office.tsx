/** The office software that comes with every plan, as small drawings in the same single line as the rest (threads.tsx). */
import type { OfficeIconName } from "@/lib/pricing/included";

const PATH: Record<OfficeIconName, string> = {
  book: "M5 9h22v18H5zM5 14h22M11 5v6M21 5v6M12 20l3 3 6-6",
  paid: "M4 9h24v15H4zM4 14h24M9 20h5",
  clients: "M4 27V14l9-8 9 8v13M10 27v-7h6v7M22 18l6 5v4H4",
  crew: "M16 15a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM6 27c0-6 4-9 10-9s10 3 10 9",
  talk: "M5 7h22v15H15l-6 5v-5H5zM11 13h10M11 17h6",
  ask: "M14 24a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM21 21l6 6M10 15h8M14 11v8",
  tools: "M11 4v7M21 4v7M8 11h16v4a8 8 0 0 1-16 0zM16 23v5",
  safe: "M16 4l10 4v8c0 6-4 10-10 12C10 26 6 22 6 16V8zM12 16l3 3 5-6",
  help: "M5 17c0-7 5-11 11-11s11 4 11 11M5 17v5h5v-7H5M27 17v5h-5v-7h5M27 22c0 4-4 5-8 5",
  studio: "M5 6h22v16H5zM5 18l6-6 6 6 4-4 6 5M12 27h8",
};

export function OfficeIcon({ name, className }: { name: OfficeIconName; className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden focusable="false" className={className} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATH[name]} />
    </svg>
  );
}
