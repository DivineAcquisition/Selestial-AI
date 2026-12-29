/**
 * The Maps JavaScript API for Live Jobs, with the same browser key address search uses
 * (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY, src/lib/app/address.ts). One provider: Google already serves address
 * search, so the map does not bring a second one.
 *
 * The key needs the Maps JavaScript API enabled next to the Places API (New), restricted to Selestial's own
 * sites. Without a key, or when Google refuses it (`gm_authFailure`) or the script cannot load, the map says
 * so and Live Jobs carries on with the list: a map outage blocks nothing.
 *
 * Nothing from Google is stored. The map draws property points Selestial already holds (lib/field/geo.ts).
 */
import { mapsKey } from "./address";

// The small part of google.maps Live Jobs uses, typed here rather than adding a types package.
export type LatLngLiteral = { lat: number; lng: number };
export type BoundsLiteral = { north: number; south: number; east: number; west: number };
export type Listener = { remove: () => void };
export type Point = { x: number; y: number };

export interface GMap {
  fitBounds(bounds: BoundsLiteral, padding?: number | { top: number; right: number; bottom: number; left: number }): void;
  getZoom(): number | undefined;
  setZoom(zoom: number): void;
  panTo(point: LatLngLiteral): void;
  setCenter(point: LatLngLiteral): void;
  getCenter(): { lat(): number; lng(): number } | undefined;
  getBounds(): { contains(point: LatLngLiteral): boolean } | null | undefined;
  addListener(event: string, handler: () => void): Listener;
}

export interface Projection {
  fromLatLngToDivPixel(point: unknown): Point | null;
}

export interface OverlayViewBase {
  getPanes(): { overlayMouseTarget: HTMLElement } | null;
  getProjection(): Projection;
  setMap(map: GMap | null): void;
}

export interface MapsApi {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => GMap;
  OverlayView: (new () => OverlayViewBase) & { preventMapHitsAndGesturesFrom(element: HTMLElement): void };
  Circle: new (options: Record<string, unknown>) => { setMap(map: GMap | null): void };
  LatLng: new (lat: number, lng: number) => unknown;
}

export type MapsUnavailable = "no_key" | "load_failed" | "auth_failed";
export type MapsStatus = { state: "loading" } | { state: "ready"; maps: MapsApi } | { state: "unavailable"; why: MapsUnavailable };

export const UNAVAILABLE_WORDS: Record<MapsUnavailable, string> = {
  no_key: "The map is not set up on this site (no Google Maps browser key).",
  load_failed: "The map could not load. Check the connection or a content blocker.",
  auth_failed: "Google refused the map key. The Maps JavaScript API may not be enabled for it, or the site is not allowed.",
};

export const UNAVAILABLE_FIX: Record<MapsUnavailable, string> = {
  no_key: "Set NEXT_PUBLIC_GOOGLE_MAPS_API_KEY and redeploy.",
  load_failed: "Reload the page to try again.",
  auth_failed: "In Google Cloud, enable the Maps JavaScript API for the browser key and allow this site.",
};

type Win = Window & { google?: { maps?: MapsApi & { importLibrary?: (name: string) => Promise<unknown> } }; gm_authFailure?: () => void; __selestialMaps?: () => void };

let loading: Promise<MapsApi> | null = null;
let authFailed = false;
const listeners = new Set<() => void>();

/** Google calls `gm_authFailure` whenever it refuses the key, which can be after the script loaded. */
export function onAuthFailure(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function mapsAuthFailed(): boolean {
  return authFailed;
}

/** Loads the Maps JavaScript API once per page. Rejects with the reason when it cannot. */
export function loadMaps(): Promise<MapsApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("load_failed"));
  const key = mapsKey();
  if (!key) return Promise.reject(new Error("no_key"));
  if (authFailed) return Promise.reject(new Error("auth_failed"));
  if (loading) return loading;
  const win = window as Win;
  win.gm_authFailure = () => {
    authFailed = true;
    for (const listener of listeners) listener();
  };
  loading = new Promise<MapsApi>((resolve, reject) => {
    const done = async () => {
      try {
        await win.google?.maps?.importLibrary?.("maps");
        if (!win.google?.maps?.Map) throw new Error("load_failed");
        resolve(win.google.maps);
      } catch {
        loading = null;
        reject(new Error("load_failed"));
      }
    };
    if (win.google?.maps?.Map) {
      void done();
      return;
    }
    win.__selestialMaps = () => void done();
    const script = document.createElement("script");
    const params = new URLSearchParams({ key, v: "weekly", loading: "async", callback: "__selestialMaps" });
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    // The key is restricted to Selestial's sites, so Google needs the origin; never the path.
    script.referrerPolicy = "origin";
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error("load_failed"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export function unavailableOf(error: unknown): MapsUnavailable {
  const message = error instanceof Error ? error.message : "";
  return message === "no_key" || message === "auth_failed" ? message : "load_failed";
}
