"use client";

/**
 * The Live Jobs map: one marker per property (several visits at one place share it), clusters where markers
 * would overlap, a preview on hover or focus, and the layers a person turns on. It shows where properties
 * are, never where anyone is: there is no tracking, and a check-in position is not drawn here.
 *
 * Markers are HTML buttons in an OverlayView (no map ID is needed), so each has a shape, a label for screen
 * readers and a keyboard focus. Background updates redraw markers in place; the view is only fitted when the
 * day changes or a person asks, so an update never moves the map or drops the selection. A visit that opens over the map
 * brings its own pin out from under the panel, no further than that takes, and closing it puts the map back.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { loadMaps, mapsAuthFailed, onAuthFailure, unavailableOf, type GMap, type MapsApi, type MapsStatus, type OverlayViewBase } from "@/lib/app/maps";
import { cn } from "@/lib/utils";

import { boundsOf, broughtIn, cluster, metersOf, QUALITY_LOOK, SHAPE_WORDS, shapeOf, stacks, worstShape, markerLabel, type Shape, type Stack, type Tone, type VisitLike } from "./logic";

export type Layers = { visits: boolean; attention: boolean; coverage: boolean; teams: boolean; quality: boolean };
export const DEFAULT_LAYERS: Layers = { visits: true, attention: true, coverage: false, teams: false, quality: true };

export type MapVisit = VisitLike & {
  customer: string | null;
  arrivalEndsAt: number;
  field: VisitLike["field"] & { street: string | null; next: { words: string; owner: string } | null };
};

export type CoverageLayer = { method: string; radii: { id: string; label: string; lat: number; lng: number; miles: number }[]; zipCount: number; words: string };

/** Loads the map once and reports when it is unavailable, including a key Google refuses later. */
export function useMaps(): MapsStatus {
  const [status, setStatus] = useState<MapsStatus>(() => (mapsAuthFailed() ? { state: "unavailable", why: "auth_failed" } : { state: "loading" }));
  useEffect(() => {
    let live = true;
    const stop = onAuthFailure(() => live && setStatus({ state: "unavailable", why: "auth_failed" }));
    loadMaps().then(
      (maps) => live && !mapsAuthFailed() && setStatus({ state: "ready", maps }),
      (error) => live && setStatus({ state: "unavailable", why: unavailableOf(error) }),
    );
    return () => {
      live = false;
      stop();
    };
  }, []);
  return status;
}

/** A media query as state, read from the browser without an effect. `server` is the value before hydration. */
export function useMediaQuery(query: string, server: boolean): boolean {
  return useSyncExternalStore(
    (change) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", change);
      return () => list?.removeEventListener("change", change);
    },
    () => window.matchMedia?.(query).matches ?? server,
    () => server,
  );
}

const useReducedMotion = () => useMediaQuery("(prefers-reduced-motion: reduce)", false);

const TONE_FILL: Record<Tone, string> = { neutral: "#64748b", info: "#2563eb", success: "#15803d", warning: "#b45309", danger: "#b91c1c" };

/** The marker's shape, drawn so it reads without colour. */
export function ShapeIcon({ shape, size = 26, selected }: { shape: Shape; size?: number; selected?: boolean }) {
  const stroke = selected ? "#1b0e45" : "#5126c7";
  const common = { width: size, height: size, viewBox: "0 0 26 26", "aria-hidden": true } as const;
  switch (shape) {
    case "diamond":
      return (
        <svg {...common}>
          <path d="M13 1.5 24.5 13 13 24.5 1.5 13Z" fill="#d97706" stroke="#78350f" strokeWidth="1.5" />
          <path d="M13 7v7.5" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="13" cy="18.3" r="1.4" fill="#fff" />
        </svg>
      );
    case "dashed":
      return (
        <svg {...common}>
          <circle cx="13" cy="13" r="10" fill="#fff" stroke={stroke} strokeWidth="2.5" strokeDasharray="4 3" />
        </svg>
      );
    case "ring":
      return (
        <svg {...common}>
          <circle cx="13" cy="13" r="10" fill="#fff" stroke={stroke} strokeWidth="3" />
          <circle cx="13" cy="13" r="3" fill={stroke} />
        </svg>
      );
    case "dot":
      return (
        <svg {...common}>
          <circle cx="13" cy="13" r="10.5" fill="#6838ef" stroke="#fff" strokeWidth="2" />
          <path d="M10.5 8.5v9l7-4.5Z" fill="#fff" />
        </svg>
      );
    case "square":
      return (
        <svg {...common}>
          <rect x="3" y="3" width="20" height="20" rx="3" fill="#fff" stroke={stroke} strokeWidth="2.5" />
          <path d="m8 13.5 3.2 3.2L18 9.8" fill="none" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "filled_square":
      return (
        <svg {...common}>
          <rect x="3" y="3" width="20" height="20" rx="3" fill="#15803d" stroke="#fff" strokeWidth="2" />
          <path d="m8 13.5 3.2 3.2L18 9.8" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "cross":
      return (
        <svg {...common}>
          <circle cx="13" cy="13" r="10" fill="#f1f5f9" stroke="#64748b" strokeWidth="2" />
          <path d="m9 9 8 8m0-8-8 8" stroke="#64748b" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
  }
}

/** The legend: every shape with its words, and the Quality badge. Shown under the map. */
export function Legend({ quality }: { quality: boolean }) {
  return (
    <ul aria-label="Map legend" className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      {(Object.keys(SHAPE_WORDS) as Shape[]).map((shape) => (
        <li key={shape} className="inline-flex items-center gap-1.5">
          <ShapeIcon shape={shape} size={16} />
          {SHAPE_WORDS[shape]}
        </li>
      ))}
      {quality ? (
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-grid size-4 place-items-center rounded-full bg-[#b91c1c] text-[9px] font-bold text-white">×</span>
          Quality badge (× not reviewed, ! decision, ? evidence, ✓ reviewed)
        </li>
      ) : null}
    </ul>
  );
}

type Props = {
  maps: MapsApi;
  visits: MapVisit[];
  selected: string | null;
  onSelect: (jobId: string) => void;
  /** How much of the window's right side the open visit covers, in pixels. Null where it covers the map whichever way it is moved. */
  covered: number | null;
  layers: Layers;
  coverage: CoverageLayer;
  teamOf: (visit: MapVisit) => { name: string; color: string } | null;
  clockOf: (at: number) => string;
  /** The map is fitted again only when this changes (the day), or when a person chooses "Fit visits". */
  fitKey: string;
  /** Where a person left the map, so coming back to it from the board or the list finds it there. */
  camera: React.RefObject<Camera | null>;
  className?: string;
  children?: ReactNode;
};

type LatLng = { lat: number; lng: number };
export type Camera = { day: string; center: LatLng; zoom: number };
const US_CENTER = { lat: 39.5, lng: -98.35 };

export function VisitMap({ maps, visits, selected, onSelect, covered, layers, coverage, teamOf, clockOf, fitKey, camera, className, children }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<GMap | null>(null);
  const overlay = useRef<OverlayViewBase | null>(null);
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const [frame, setFrame] = useState(0);
  const [zoom, setZoom] = useState(11);
  const [room, setRoom] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const [openStack, setOpenStack] = useState<string | null>(null);
  const fitted = useRef<string | null>(null);
  /** The middle of the map as it last came to rest, and where a person had it before a visit's pin was brought into view. */
  const rest = useRef<LatLng | null>(null);
  const before = useRef<LatLng | null>(null);
  const reduce = useReducedMotion();

  const shown = useMemo(() => visits.filter((v) => layers.visits || (layers.attention && v.field.attention.length > 0)), [visits, layers.visits, layers.attention]);
  const points = useMemo(() => shown.flatMap((v) => (v.field.point ? [v.field.point] : [])), [shown]);

  // The map and its marker layer, made once.
  useEffect(() => {
    if (!element.current) return;
    const kept = camera.current;
    const created = new maps.Map(element.current, {
      center: kept?.center ?? US_CENTER,
      zoom: kept?.zoom ?? 4,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: false,
      clickableIcons: false,
      gestureHandling: "greedy",
      styles: [{ featureType: "poi", stylers: [{ visibility: "off" }] }],
    });
    class Markers extends maps.OverlayView {
      div = document.createElement("div");
      onAdd() {
        this.div.style.position = "absolute";
        this.div.style.left = "0";
        this.div.style.top = "0";
        maps.OverlayView.preventMapHitsAndGesturesFrom(this.div);
        this.getPanes()?.overlayMouseTarget.appendChild(this.div);
        setPane(this.div);
      }
      draw() {
        setFrame((n) => n + 1);
      }
      onRemove() {
        this.div.remove();
        setPane(null);
      }
    }
    const layer = new Markers();
    layer.setMap(created);
    overlay.current = layer;
    if (kept) {
      fitted.current = kept.day;
      setZoom(Math.round(kept.zoom));
    }
    const box = element.current;
    let size = { w: box.clientWidth, h: box.clientHeight };
    const middle = () => {
      const at = created.getCenter();
      return at ? { lat: at.lat(), lng: at.lng() } : null;
    };
    const moved = () => void (before.current = null);
    const listeners = [
      created.addListener("zoom_changed", () => {
        moved();
        setZoom(Math.round(created.getZoom() ?? 11));
      }),
      created.addListener("dragstart", moved),
      created.addListener("idle", () => {
        rest.current = middle();
        if (rest.current && fitted.current) camera.current = { day: fitted.current, center: rest.current, zoom: created.getZoom() ?? 11 };
      }),
    ];
    // The list beside it can be hidden, and the window resized. Its middle stays its middle.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
      if (box.clientWidth === size.w && box.clientHeight === size.h) return;
      size = { w: box.clientWidth, h: box.clientHeight };
      if (rest.current) created.setCenter(rest.current);
      setRoom((n) => n + 1);
    });
    observer?.observe(box);
    setMap(created);
    return () => {
      listeners.forEach((listener) => listener.remove());
      observer?.disconnect();
      layer.setMap(null);
      overlay.current = null;
      setMap(null);
    };
  }, [maps, camera]);

  const fit = (box = boundsOf(points)) => {
    if (!map || !box) return;
    before.current = null;
    map.fitBounds(box, 56);
  };

  // Fit once per day; later updates leave the view where the person put it.
  useEffect(() => {
    if (!map || fitted.current === fitKey || points.length === 0) return;
    fitted.current = fitKey;
    const box = boundsOf(points);
    if (box) map.fitBounds(box, 56);
  }, [map, fitKey, points]);

  // A visit that is opened is brought into the part of the map that shows, without changing the zoom and only as far as it
  // takes: when it is chosen, and when the map changes size. Never on an update.
  const pins = useRef(visits);
  useEffect(() => void (pins.current = visits), [visits]);
  useEffect(() => {
    if (!map) return;
    const go = (to: LatLng) => {
      // Where it is going is where it stays if the map is resized on the way.
      rest.current = to;
      if (reduce) map.setCenter(to);
      else map.panTo(to);
    };
    if (!selected) {
      if (before.current) go(before.current);
      before.current = null;
      return;
    }
    const point = pins.current.find((v) => v.jobId === selected)?.field.point;
    const middle = map.getCenter();
    const scale = map.getZoom();
    const box = element.current;
    if (covered === null || !point || !middle || scale === undefined || !box) return;
    const at = { lat: middle.lat(), lng: middle.lng() };
    const to = broughtIn(point, at, scale, { w: box.clientWidth, h: box.clientHeight, right: Math.max(0, box.getBoundingClientRect().right - (window.innerWidth - covered)) });
    if (!to) return;
    before.current ??= at;
    go(to);
  }, [map, selected, room, reduce, covered]);

  // Coverage circles, as configured. Straight-line radii; ZIP lists are described, not drawn.
  useEffect(() => {
    if (!map || !layers.coverage) return;
    const circles = coverage.radii.map(
      (r) =>
        new maps.Circle({ map, center: { lat: r.lat, lng: r.lng }, radius: metersOf(r.miles), strokeColor: "#5126c7", strokeOpacity: 0.7, strokeWeight: 1.5, fillColor: "#6838ef", fillOpacity: 0.06, clickable: false }),
    );
    return () => circles.forEach((c) => c.setMap(null));
  }, [map, maps, layers.coverage, coverage.radii]);

  const clusters = useMemo(() => cluster(stacks(shown), zoom), [shown, zoom]);
  const projection = pane && overlay.current ? overlay.current.getProjection() : null;
  void frame;

  const place = (point: { lat: number; lng: number }) => (projection ? projection.fromLatLngToDivPixel(new maps.LatLng(point.lat, point.lng)) : null);

  const markers = clusters.map((c) => {
    const at = place(c.point);
    if (!at) return null;
    if (c.stacks.length > 1) {
      const attention = c.stacks.reduce((n, s) => n + s.visits.filter((v) => v.field.attention.length > 0).length, 0);
      return (
        <button
          key={c.key}
          type="button"
          style={{ left: at.x, top: at.y }}
          className="absolute grid size-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-white bg-[#5126c7] text-sm font-semibold text-white shadow-md focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
          aria-label={`${c.count} visits in this area${attention ? `, ${attention} need attention` : ""}. Zoom in.`}
          onClick={() => fit(boundsOf(c.stacks.map((s) => s.point), 0.0005))}
        >
          {c.count}
          {attention ? <span aria-hidden className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-sm bg-[#d97706] text-2xs font-bold text-white">!</span> : null}
        </button>
      );
    }
    return renderMarker(c.key, c.stacks[0]!, at);
  });

  // Render functions, not components: a component made inside a render would remount and lose focus.
  function renderMarker(reactKey: string, stack: Stack<MapVisit>, at: { x: number; y: number }) {
    const many = stack.visits.length > 1;
    const first = stack.visits[0]!;
    const isSelected = stack.visits.some((v) => v.jobId === selected);
    const shape = many ? worstShape(stack.visits) : shapeOf(first);
    const quality = layers.quality ? QUALITY_LOOK[(many ? stack.visits.find((v) => QUALITY_LOOK[v.field.dims.quality.state].tone === "danger") ?? first : first).field.dims.quality.state] : null;
    const team = layers.teams ? teamOf(first) : null;
    const halo = layers.attention && stack.visits.some((v) => v.field.attention.length > 0);
    const key = stack.propertyId;
    return (
      <div
        key={reactKey}
        className="absolute"
        style={{ left: at.x, top: at.y, zIndex: openStack === key ? 40 : isSelected ? 30 : hover === key ? 20 : halo ? 10 : 1 }}
        onKeyDown={(event) => {
          // The chooser is on top of everything here, so Escape puts it away first.
          if (event.key !== "Escape" || openStack !== key) return;
          event.preventDefault();
          event.stopPropagation();
          setOpenStack(null);
          event.currentTarget.querySelector<HTMLElement>("[data-pins]")?.focus();
        }}
      >
        <button
          type="button"
          data-pins={stack.visits.map((v) => v.jobId).join(" ")}
          aria-label={markerLabel(stack.visits, clockOf)}
          aria-pressed={isSelected}
          aria-expanded={many ? openStack === key : undefined}
          onMouseEnter={() => setHover(key)}
          onMouseLeave={() => setHover((h) => (h === key ? null : h))}
          onFocus={() => setHover(key)}
          onBlur={() => setHover((h) => (h === key ? null : h))}
          onClick={() => (many ? setOpenStack((o) => (o === key ? null : key)) : onSelect(first.jobId))}
          className={cn(
            "relative -translate-x-1/2 -translate-y-1/2 rounded-full p-0.5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
            isSelected && "bg-brand-50 shadow-[0_0_0_7px_rgb(104_56_239/0.22)] ring-3 ring-brand-950",
            halo && !isSelected && "ring-2 ring-[#d97706]/60",
            "motion-safe:transition-transform motion-safe:hover:scale-110",
          )}
        >
          <ShapeIcon shape={shape} selected={isSelected} />
          {many ? <span aria-hidden className="absolute -bottom-1 -left-1 grid h-4 min-w-4 place-items-center rounded-full bg-[#1b0e45] px-1 text-2xs font-semibold text-white">{stack.visits.length}</span> : null}
          {quality && quality.short !== "–" ? (
            <span aria-hidden className="absolute -top-1 -right-1 grid size-4 place-items-center rounded-full border border-white text-[9px] font-bold text-white" style={{ background: TONE_FILL[quality.tone] }}>
              {quality.short}
            </span>
          ) : null}
        </button>
        {team ? (
          <span aria-hidden className="absolute top-3.5 left-1/2 -translate-x-1/2 rounded px-1 text-2xs font-semibold whitespace-nowrap text-white shadow" style={{ background: team.color }}>
            {team.name}
          </span>
        ) : null}
        {hover === key && openStack !== key ? preview(stack.visits) : null}
        {openStack === key ? (
          <div role="dialog" aria-label="Visits at this property" className="absolute top-5 left-1/2 z-40 w-64 -translate-x-1/2 rounded-xl border border-border bg-card p-2 text-left shadow-lg">
            <p className="px-1.5 pb-1 text-xs font-medium text-muted-foreground">{first.field.street ?? "This property"} · {stack.visits.length} visits</p>
            <ul className="grid gap-1">
              {stack.visits.map((v) => (
                <li key={v.jobId}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(v.jobId);
                      setOpenStack(null);
                    }}
                    className={cn("flex w-full items-center gap-2 rounded-lg px-1.5 py-1 text-left text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500", v.jobId === selected && "bg-brand-950")}
                  >
                    <ShapeIcon shape={shapeOf(v)} size={16} />
                    <span className="min-w-0 flex-1 truncate">
                      {clockOf(v.startsAt)} · {v.serviceType}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    );
  }

  /** What a glance needs. No access codes, private notes or pay: those are in the drawer, by permission. */
  function preview(here: MapVisit[]) {
    const v = here[0]!;
    return (
      <div role="tooltip" className="pointer-events-none absolute bottom-5 left-1/2 z-40 w-60 -translate-x-1/2 rounded-xl border border-border bg-card p-2.5 text-left text-xs shadow-lg">
        <p className="font-medium text-strong">{v.customer ?? "Customer"}</p>
        <p className="text-muted-foreground">
          {v.serviceType} · {clockOf(v.startsAt)}
          {v.arrivalEndsAt > v.startsAt ? `–${clockOf(v.arrivalEndsAt)}` : ""}
        </p>
        <p className="mt-1">{SHAPE_WORDS[shapeOf(v)]} · Quality: {QUALITY_LOOK[v.field.dims.quality.state].label}</p>
        {v.field.attention[0] ? <p className="mt-1 font-medium text-warning-foreground">{v.field.attention[0].words}</p> : null}
        {v.field.next ? <p className="mt-1 text-muted-foreground">Next: {v.field.next.words}</p> : null}
        {here.length > 1 ? <p className="mt-1 text-muted-foreground">+{here.length - 1} more at this property. Choose to see them.</p> : null}
      </div>
    );
  }

  return (
    // Focusing a pin near the edge would scroll this box under the map. It has nowhere to scroll to.
    <div className={cn("relative overflow-hidden", className)} onScroll={(event) => event.currentTarget.scrollTo(0, 0)}>
      <div ref={element} className="absolute inset-0" role="region" aria-label="Map of the day's visits. Every visit is also in the list." />
      {pane ? createPortal(<>{markers}</>, pane) : null}
      <div className="pointer-events-none absolute top-2 right-2 flex flex-col items-end gap-2">
        <button
          type="button"
          onClick={() => fit()}
          disabled={points.length === 0}
          className="pointer-events-auto rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-strong shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50"
        >
          Fit visits
        </button>
        {children}
      </div>
    </div>
  );
}
