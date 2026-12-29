/**
 * A made-up town drawn on a canvas, with the small part of Google's Maps API the app's own map uses (src/lib/app/maps.ts).
 * So the pins, clusters, shared-address chooser and "bring the selected visit into view" here are the app's own code
 * (live/map.tsx) over invented streets. No map service is called.
 */
import type { BoundsLiteral, GMap, LatLngLiteral, MapsApi, MapsStatus, OverlayViewBase, Point } from "../../../../src/lib/app/maps";
import { worldPixel } from "../../../../src/components/app/screens/dispatch/live/logic";

export type * from "../../../../src/lib/app/maps";

const TILE = 256;
function latLngAt(pixel: Point, zoom: number): LatLngLiteral {
  const scale = TILE * 2 ** zoom;
  const n = Math.PI - (2 * Math.PI * pixel.y) / scale;
  return { lng: (pixel.x / scale) * 360 - 180, lat: (180 / Math.PI) * Math.atan(Math.sinh(n)) };
}

/** Kept clear on the right when something floats over the map, so a selected pin is never left under it. */
export const cover = { right: 0, bottom: 0 };

type Road = { points: LatLngLiteral[]; size: 1 | 2 | 3; name?: string };
const CENTER = { lat: 30.0, lng: -97.008 };
const roads: Road[] = [];
{
  // A steady generator, so the town is the same every time it is drawn.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const bend = (from: LatLngLiteral, to: LatLngLiteral, amount: number): LatLngLiteral[] =>
    Array.from({ length: 13 }, (_, i) => {
      const t = i / 12;
      const wave = Math.sin(t * Math.PI * 2 + from.lat * 90) * amount;
      return { lat: from.lat + (to.lat - from.lat) * t + wave, lng: from.lng + (to.lng - from.lng) * t + wave * 0.6 };
    });
  const names = ["Juniper Ave", "Cooper Mill Rd", "Quillback Ln", "Pemberton St", "Harbor Bend", "Alder Pl", "Lantern Sq"];
  for (let i = -16; i <= 16; i += 1) {
    const lat = CENTER.lat + i * 0.0088 + (rand() - 0.5) * 0.002;
    roads.push({ points: bend({ lat, lng: CENTER.lng - 0.24 }, { lat: lat + (rand() - 0.5) * 0.006, lng: CENTER.lng + 0.24 }, 0.0011), size: i % 4 === 0 ? 2 : 1, name: names[(i + 21) % names.length] });
  }
  for (let i = -23; i <= 23; i += 1) {
    const lng = CENTER.lng + i * 0.0102 + (rand() - 0.5) * 0.002;
    roads.push({ points: bend({ lat: CENTER.lat - 0.15, lng }, { lat: CENTER.lat + 0.15, lng: lng + (rand() - 0.5) * 0.008 }, 0.0009), size: i % 5 === 0 ? 2 : 1 });
  }
  roads.push({ points: bend({ lat: CENTER.lat - 0.06, lng: CENTER.lng - 0.24 }, { lat: CENTER.lat + 0.075, lng: CENTER.lng + 0.24 }, 0.004), size: 3 });
}
const river: LatLngLiteral[] = Array.from({ length: 72 }, (_, i) => ({ lng: CENTER.lng - 0.26 + i * 0.0072, lat: CENTER.lat - 0.0365 + Math.sin(i / 3.1) * 0.0065 + i * 0.0009 }));
const parks = [
  { lat: 30.0118, lng: -97.0262, w: 0.0135, h: 0.0062, name: "Fern Park" },
  { lat: 29.9905, lng: -96.9862, w: 0.0112, h: 0.0072, name: "Millrace Green" },
  { lat: 29.9752, lng: -97.0165, w: 0.0165, h: 0.0051, name: "" },
];

class TownMap implements GMap {
  center: LatLngLiteral = CENTER;
  zoom = 13;
  overlays = new Set<TownOverlay>();
  listeners = new Map<string, Set<() => void>>();
  /** Where the person left the map, when it was moved only to show a pin. */
  left: LatLngLiteral | null = null;
  canvas = document.createElement("canvas");
  pane = document.createElement("div");
  constructor(
    readonly element: HTMLElement,
    options: Record<string, unknown> = {},
  ) {
    this.zoom = Number(options.zoom ?? 13);
    element.style.overflow = "hidden";
    element.style.touchAction = "none";
    Object.assign(this.canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", cursor: "grab" });
    Object.assign(this.pane.style, { position: "absolute", left: "0", top: "0" });
    element.append(this.canvas, this.pane);
    const buttons = document.createElement("div");
    Object.assign(buttons.style, { position: "absolute", left: "10px", bottom: "10px", display: "grid", gap: "4px", zIndex: "5" });
    for (const [label, by] of [["Zoom in", 1], ["Zoom out", -1]] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.ariaLabel = label;
      button.textContent = by > 0 ? "+" : "−";
      button.className = "grid size-8 place-items-center rounded-lg border border-border bg-card text-base font-medium text-strong shadow-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500";
      button.onclick = () => this.setZoom(this.zoom + by);
      buttons.append(button);
    }
    element.append(buttons);
    new ResizeObserver(() => this.draw()).observe(element);
    new MutationObserver(() => this.draw()).observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    let from: { x: number; y: number; center: Point } | null = null;
    this.canvas.addEventListener("pointerdown", (event) => {
      from = { x: event.clientX, y: event.clientY, center: worldPixel(this.center, this.zoom) };
      this.canvas.setPointerCapture(event.pointerId);
      this.canvas.style.cursor = "grabbing";
    });
    this.canvas.addEventListener("pointermove", (event) => {
      if (!from) return;
      this.left = null;
      this.center = latLngAt({ x: from.center.x - (event.clientX - from.x), y: from.center.y - (event.clientY - from.y) }, this.zoom);
      this.draw();
    });
    for (const end of ["pointerup", "pointercancel"]) this.canvas.addEventListener(end, () => ((from = null), (this.canvas.style.cursor = "grab")));
    let turned = 0;
    this.canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        turned += event.deltaY;
        if (Math.abs(turned) < 90) return;
        this.setZoom(this.zoom + (turned < 0 ? 1 : -1));
        turned = 0;
      },
      { passive: false },
    );
    // Read by the review's checks, to prove a selection leaves the map where the person put it.
    (window as Window & { __town?: TownMap }).__town = this;
  }
  size() {
    return { w: this.element.clientWidth, h: this.element.clientHeight };
  }
  toPane(point: LatLngLiteral): Point {
    const { w, h } = this.size();
    const c = worldPixel(this.center, this.zoom);
    const p = worldPixel(point, this.zoom);
    return { x: p.x - c.x + w / 2, y: p.y - c.y + h / 2 };
  }
  fitBounds(box: BoundsLiteral, padding = 0) {
    const pad = typeof padding === "number" ? padding : 0;
    const { w, h } = this.size();
    let zoom = 17;
    for (; zoom > 3; zoom -= 1) {
      const a = worldPixel({ lat: box.north, lng: box.west }, zoom);
      const b = worldPixel({ lat: box.south, lng: box.east }, zoom);
      if (b.x - a.x <= w - cover.right - pad * 2 && b.y - a.y <= h - cover.bottom - pad * 2) break;
    }
    const middle = worldPixel({ lat: (box.north + box.south) / 2, lng: (box.east + box.west) / 2 }, zoom);
    this.center = latLngAt({ x: middle.x + cover.right / 2, y: middle.y + cover.bottom / 2 }, zoom);
    this.setZoom(zoom);
    this.draw();
  }
  getZoom() {
    return this.zoom;
  }
  setZoom(zoom: number) {
    const next = Math.min(18, Math.max(10, zoom));
    if (next !== this.zoom) {
      this.left = null;
      this.zoom = next;
      for (const listener of this.listeners.get("zoom_changed") ?? []) listener();
    }
    this.draw();
  }
  /** Only as far as it takes to bring the point into the clear part of the map, never a jump to the middle. */
  panTo(point: LatLngLiteral) {
    const { w, h } = this.size();
    const edge = 64;
    const at = this.toPane(point);
    const x = Math.min(Math.max(at.x, edge), Math.max(edge, w - cover.right - edge));
    const y = Math.min(Math.max(at.y, edge), Math.max(edge, h - cover.bottom - edge));
    const c = worldPixel(this.center, this.zoom);
    this.left ??= this.center;
    this.center = latLngAt({ x: c.x + (at.x - x), y: c.y + (at.y - y) }, this.zoom);
    this.draw();
  }
  /** Back to where the person had it, once the panel that made it move has gone. A map they moved since is left alone. */
  putBack() {
    if (this.left) this.center = this.left;
    this.left = null;
    this.draw();
  }
  setCenter(point: LatLngLiteral) {
    this.panTo(point);
  }
  getBounds() {
    const { w, h } = this.size();
    return {
      contains: (point: LatLngLiteral) => {
        const at = this.toPane(point);
        return at.x >= 24 && at.y >= 24 && at.x <= w - cover.right - 24 && at.y <= h - cover.bottom - 24;
      },
    };
  }
  addListener(event: string, handler: () => void) {
    const set = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, set.add(handler));
    return { remove: () => set.delete(handler) };
  }
  draw() {
    const { w, h } = this.size();
    if (!w || !h) return;
    const ratio = window.devicePixelRatio || 1;
    this.canvas.width = w * ratio;
    this.canvas.height = h * ratio;
    const g = this.canvas.getContext("2d")!;
    g.scale(ratio, ratio);
    const dark = document.documentElement.classList.contains("dark");
    const ink = dark ? { land: "#1a1826", road: "#2c2a3d", main: "#38354d", way: "#4a4567", water: "#17283a", park: "#1a2b26", text: "#8f89a6" } : { land: "#f1f0f5", road: "#ffffff", main: "#ffffff", way: "#ffe9b8", water: "#bcdcf0", park: "#cfe8d3", text: "#7b7791" };
    g.fillStyle = ink.land;
    g.fillRect(0, 0, w, h);
    g.fillStyle = ink.park;
    for (const park of parks) {
      const a = this.toPane({ lat: park.lat + park.h / 2, lng: park.lng - park.w / 2 });
      const b = this.toPane({ lat: park.lat - park.h / 2, lng: park.lng + park.w / 2 });
      g.beginPath();
      g.roundRect(a.x, a.y, b.x - a.x, b.y - a.y, 12);
      g.fill();
    }
    const line = (points: LatLngLiteral[], width: number, color: string) => {
      g.beginPath();
      points.forEach((point, i) => {
        const at = this.toPane(point);
        if (i) g.lineTo(at.x, at.y);
        else g.moveTo(at.x, at.y);
      });
      Object.assign(g, { lineWidth: width, strokeStyle: color, lineJoin: "round", lineCap: "round" });
      g.stroke();
    };
    const grow = 2 ** (this.zoom - 13);
    line(river, 22 * grow, ink.water);
    for (const size of [1, 2, 3] as const) {
      const width = Math.max(1.5, [3, 6, 9][size - 1]! * Math.min(3, grow));
      for (const road of roads.filter((r) => r.size === size)) {
        if (!dark) line(road.points, width + 1.5, "#dcd9e6");
        line(road.points, width, size === 3 ? ink.way : size === 2 ? ink.main : ink.road);
      }
    }
    g.fillStyle = ink.text;
    g.font = "500 11px 'Inter Variable', sans-serif";
    g.textAlign = "center";
    const said = (words: string, point: LatLngLiteral) => {
      const at = this.toPane(point);
      if (at.x > 40 && at.x < w - 40 && at.y > 12 && at.y < h - 8) g.fillText(words, at.x, at.y);
    };
    for (const park of parks) if (park.name) said(park.name, park);
    roads.filter((r) => r.name).forEach((road, i) => said(road.name!, { ...road.points[4 + (i % 5)]!, lat: road.points[4 + (i % 5)]!.lat + 0.0006 / grow }));
    for (const overlay of this.overlays) overlay.draw();
  }
}

export const putMapBack = () => (window as Window & { __town?: TownMap }).__town?.putBack();

class TownOverlay implements OverlayViewBase {
  map: TownMap | null = null;
  static preventMapHitsAndGesturesFrom(element: HTMLElement) {
    element.addEventListener("pointerdown", (event) => event.stopPropagation());
  }
  getPanes() {
    return this.map ? { overlayMouseTarget: this.map.pane } : null;
  }
  getProjection() {
    return { fromLatLngToDivPixel: (point: unknown) => this.map?.toPane(point as LatLngLiteral) ?? null };
  }
  setMap(map: GMap | null) {
    if (this.map && !map) {
      this.map.overlays.delete(this);
      this.onRemove();
    }
    this.map = map as TownMap | null;
    if (!this.map) return;
    this.map.overlays.add(this);
    this.onAdd();
    this.draw();
  }
  onAdd() {}
  onRemove() {}
  draw() {}
}

const town = {
  Map: TownMap,
  OverlayView: TownOverlay,
  Circle: class {
    setMap() {}
  },
  LatLng: class {
    constructor(
      readonly lat: number,
      readonly lng: number,
    ) {}
  },
} as unknown as MapsApi;

export const loadMaps = () => Promise.resolve(town);
export const mapsAuthFailed = () => false;
export const onAuthFailure = () => () => undefined;
export const unavailableOf = () => "load_failed" as const;
export const UNAVAILABLE_WORDS: Record<Extract<MapsStatus, { state: "unavailable" }>["why"], string> = { no_key: "", load_failed: "", auth_failed: "" };
export const UNAVAILABLE_FIX = UNAVAILABLE_WORDS;
