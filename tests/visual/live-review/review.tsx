/**
 * The page around the options: pick one, or see all three beside each other, at the width you choose. It holds what is
 * selected, so switching option, width or role never loses the job. Only the review has this bar; the app would not.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { visits } from "./data";
import { FIRST, type Design, type Shared } from "./store";

const DESIGNS: { id: Design; name: string; say: string }[] = [
  { id: "a", name: "Booking sheet", say: "Read one booking, whole" },
  { id: "b", name: "Dispatch workspace", say: "Move through many jobs" },
  { id: "c", name: "Live timeline", say: "Follow one job as it happens" },
];
const DEVICES = { desktop: { label: "Desktop", w: 1440, h: 900 }, laptop: { label: "Laptop", w: 1280, h: 800 }, tablet: { label: "Tablet", w: 820, h: 1180 }, phone: { label: "Phone", w: 390, h: 844 } } as const;
type Device = keyof typeof DEVICES;
const EXAMPLES: [string, string][] = [
  ["job-okafor", "Deep clean, one cleaner late"],
  ["job-brandt", "A place nobody has accepted"],
  ["job-raman", "On time and under way"],
  ["job-halcyon", "Crew reported an issue"],
  ["job-ferreira", "Submitted, waiting for Quality"],
  ["job-castellano", "Completed"],
  ["job-birch-1", "Shared address, turnover"],
  ["job-birch-2", "Shared address, common areas"],
];

/** The page as it arrived, which is also what each frame is made from: the file needs no server and no second file. */
const source = document.documentElement.outerHTML;

export function Review() {
  const [design, setDesign] = useState<Design | "all">("a");
  const [device, setDevice] = useState<Device>("desktop");
  const [shared, setShared] = useState<Shared>(FIRST);
  const latest = useRef(shared);
  const frames = useRef(new Map<Design, HTMLIFrameElement>());

  const update = useCallback((next: Partial<Shared>, from: Design | null = null) => {
    latest.current = { ...latest.current, ...next, ...(next.selected ? { last: next.selected } : {}) };
    setShared(latest.current);
    for (const [id, frame] of frames.current) if (id !== from) frame.contentWindow?.postMessage({ review: "receive", next }, "*");
  }, []);
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      if (event.data?.review === "change") update(event.data.next as Partial<Shared>, event.data.design as Design);
      if (event.data?.review === "ready") (event.source as Window).postMessage({ review: "receive", next: latest.current }, "*");
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [update]);
  useEffect(() => void document.documentElement.classList.toggle("dark", shared.dark), [shared.dark]);

  const shown = design === "all" ? DESIGNS : DESIGNS.filter((d) => d.id === design);
  const names = useMemo(() => new Map(visits(shared.scenario).map((v) => [v.jobId as string, v.customer])), [shared.scenario]);
  return (
    <div data-app-text data-operator className="flex h-dvh flex-col bg-surface-canvas text-foreground">
      <header className="z-10 grid gap-2 border-b border-line bg-card px-3 py-2.5 shadow-(--elevation-sm) sm:px-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h1 className="text-sm font-semibold text-strong">
            Live Jobs detail <span className="font-normal text-muted-foreground">· made-up jobs, nothing is sent</span>
          </h1>
          <Choice label="Option" value={design} onChange={setDesign} options={[...DESIGNS.map((d) => ({ id: d.id, label: `${d.id.toUpperCase()} · ${d.name}`, short: d.id.toUpperCase() })), { id: "all" as const, label: "Side by side", short: "All" }]} />
          <Choice label="Screen" value={device} onChange={setDevice} options={(Object.keys(DEVICES) as Device[]).map((id) => ({ id, label: DEVICES[id].label }))} />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
          <label className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            Example
            <select value={shared.selected ?? ""} onChange={(event) => update({ selected: event.target.value || null })} className="h-8 max-w-[16rem] min-w-0 rounded-lg border border-field bg-(--field-bg) px-2 text-xs text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
              <option value="">Nothing open</option>
              {EXAMPLES.map(([id, words]) => (
                <option key={id} value={id}>
                  {words} ({names.get(id)})
                </option>
              ))}
              {shared.selected && !EXAMPLES.some(([id]) => id === shared.selected) ? <option value={shared.selected}>{names.get(shared.selected)}</option> : null}
            </select>
          </label>
          {shared.selected ? (
            <Button variant="outline" size="xs" onClick={() => update({ selected: null, expanded: false })}>
              Close the job
            </Button>
          ) : (
            <Button variant="outline" size="xs" onClick={() => update({ selected: shared.last })}>
              Reopen the job
            </Button>
          )}
          <Button variant={shared.scenario.updated ? "outline" : "primary"} size="xs" onClick={() => update({ scenario: { ...shared.scenario, updated: !shared.scenario.updated } })}>
            {shared.scenario.updated ? "Back to 10:12 AM" : "Simulate update: Jordan checks in"}
          </Button>
          <Choice label="Signed in as" value={shared.role} onChange={(role) => update({ role })} options={[{ id: "owner", label: "Owner" }, { id: "manager", label: "Manager" }, { id: "office", label: "Office" }]} />
          <label className="flex items-center gap-1.5 text-strong">
            <input type="checkbox" checked={shared.dark} onChange={(event) => update({ dark: event.target.checked })} className="accent-brand-500" /> Dark theme
          </label>
        </div>
      </header>
      <main className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-3 sm:p-4">
        {shown.map((d) => (
          <section key={d.id} aria-label={`${d.id.toUpperCase()}, ${d.name}`} className={cn("flex min-w-0 flex-1 flex-col gap-2", design === "all" && "min-w-[17rem]")}>
            {design === "all" ? (
              <button type="button" onClick={() => setDesign(d.id)} className="text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                <span className="block text-sm font-semibold text-strong">
                  {d.id.toUpperCase()} · {d.name}
                </span>
                <span className="block text-xs text-muted-foreground">{d.say}</span>
              </button>
            ) : null}
            <Stage design={d.id} device={device} initial={latest} keep={frames} />
          </section>
        ))}
      </main>
    </div>
  );
}

/** One option in a frame of its own at the chosen screen's real size, scaled to fit, so its layout is the one that screen gets. */
function Stage({ design, device, initial, keep }: { design: Design; device: Device; initial: React.RefObject<Shared>; keep: React.RefObject<Map<Design, HTMLIFrameElement>> }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const { w, h } = DEVICES[device];
  useLayoutEffect(() => {
    const element = box.current!;
    const fit = () => setScale(Math.min(1, element.clientWidth / w, element.clientHeight / h));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [w, h]);
  const [html] = useState(() => source.replace("<head>", () => `<head><script>window.__frame=${JSON.stringify({ design, ...initial.current }).replace(/</g, "\\u003c")}</script>`));
  return (
    <div ref={box} className="min-h-0 flex-1 overflow-hidden">
      <div className="mx-auto overflow-hidden rounded-xl border border-line-strong bg-card shadow-(--elevation-lg)" style={{ width: w * scale, height: h * scale }}>
        <iframe
          ref={(element) => {
            const all = keep.current;
            if (element) all.set(design, element);
            else all.delete(design);
          }}
          title={`Option ${design.toUpperCase()}`}
          srcDoc={html}
          style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: "0 0", border: 0 }}
        />
      </div>
    </div>
  );
}

function Choice<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: { id: T; label: string; short?: string }[] }) {
  return (
    <div role="group" aria-label={label} className={cn(trayGroup, "max-w-full overflow-x-auto")}>
      {options.map((option) => (
        <button key={option.id} type="button" aria-pressed={value === option.id} onClick={() => onChange(option.id)} className={cn("shrink-0 rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-2.5 py-1 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", value === option.id ? trayOn : "text-muted-foreground hover:text-strong")}>
          {option.short ? (
            <>
              <span className="sm:hidden">{option.short}</span>
              <span className="max-sm:hidden">{option.label}</span>
            </>
          ) : (
            option.label
          )}
        </button>
      ))}
    </div>
  );
}
