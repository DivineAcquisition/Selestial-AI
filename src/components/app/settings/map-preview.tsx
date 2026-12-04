"use client";

/**
 * A small map of one coverage circle: OpenStreetMap tiles around the center, with the circle drawn over
 * them at its true size. Only the company's own center is sent to the tile server (as tile numbers),
 * never a client's address. Tiles that fail to load leave the circle and its scale on a plain background.
 */
import { useState } from "react";

const TILE = 256;
const WIDTH = 280;
const HEIGHT = 210;

/** Web Mercator pixel position of a point at a zoom level. */
export function worldPixel(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = TILE * 2 ** zoom;
  const sin = Math.min(0.9999, Math.max(-0.9999, Math.sin((lat * Math.PI) / 180)));
  return { x: ((lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
}

/** Pixels the circle's radius covers at a zoom level. */
export function radiusPixels(lat: number, miles: number, zoom: number): number {
  const metersPerPixel = (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;
  return (miles * 1609.344) / metersPerPixel;
}

/** The closest zoom at which the whole circle fits in the preview with a margin. */
export function fitZoom(lat: number, miles: number): number {
  for (let zoom = 15; zoom >= 3; zoom -= 1) if (radiusPixels(lat, miles, zoom) <= Math.min(WIDTH, HEIGHT) / 2 - 14) return zoom;
  return 3;
}

export function MapPreview({ lat, lng, miles, label }: { lat: number; lng: number; miles: number; label: string }) {
  const [failed, setFailed] = useState(false);
  const zoom = fitZoom(lat, Math.max(0.5, miles));
  const center = worldPixel(lat, lng, zoom);
  const left = center.x - WIDTH / 2;
  const top = center.y - HEIGHT / 2;
  const count = 2 ** zoom;
  const tiles: { key: string; src: string; x: number; y: number }[] = [];
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + WIDTH) / TILE); tx += 1) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + HEIGHT) / TILE); ty += 1) {
      if (ty < 0 || ty >= count) continue;
      const wrapped = ((tx % count) + count) % count;
      tiles.push({ key: `${tx}-${ty}`, src: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`, x: tx * TILE - left, y: ty * TILE - top });
    }
  }
  const r = radiusPixels(lat, Math.max(0.5, miles), zoom);
  return (
    <figure className="grid gap-1">
      <div className="relative overflow-hidden rounded-xl border border-border bg-muted" style={{ width: "100%", maxWidth: WIDTH, aspectRatio: `${WIDTH} / ${HEIGHT}` }}>
        <div className="absolute inset-0" style={{ width: WIDTH, height: HEIGHT, transformOrigin: "0 0" }}>
          {!failed
            ? tiles.map((tile) => (
                // eslint-disable-next-line @next/next/no-img-element -- third-party map tiles, not optimizable images
                <img key={tile.key} src={tile.src} alt="" width={TILE} height={TILE} draggable={false} referrerPolicy="origin" loading="lazy" onError={() => setFailed(true)} className="absolute max-w-none select-none" style={{ left: tile.x, top: tile.y }} />
              ))
            : null}
          <svg width={WIDTH} height={HEIGHT} className="absolute inset-0" role="img" aria-label={`${label}: a circle of ${miles} miles around the center`}>
            <circle cx={WIDTH / 2} cy={HEIGHT / 2} r={r} className="fill-brand-500/15 stroke-brand-600" strokeWidth={2} />
            <circle cx={WIDTH / 2} cy={HEIGHT / 2} r={4} className="fill-brand-600 stroke-white" strokeWidth={1.5} />
          </svg>
        </div>
        <span className="absolute right-1 bottom-0.5 rounded bg-card/85 px-1 text-[10px] text-muted-foreground">
          © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer noopener" className="underline">OpenStreetMap</a> contributors
        </span>
      </div>
      <figcaption className="text-xs text-muted-foreground">
        {miles} mi straight-line from the center{failed ? ". The map couldn't load; the circle is still drawn to scale." : "."}
      </figcaption>
    </figure>
  );
}
