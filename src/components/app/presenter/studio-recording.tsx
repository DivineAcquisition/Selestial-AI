"use client";

/** Content Studio › Recording: presets, what to hide, the frame guide and how the capture looks. */
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { applyPreset, FRAMES, HIDEABLE, PRESET_ORDER, PRESETS, SCALES, useRecordingSettings, type FrameKey, type Hideable } from "./recording";

export function RecordingPanel() {
  const [settings, update] = useRecordingSettings();
  const toggleHide = (key: Hideable) => update({ hide: settings.hide.includes(key) ? settings.hide.filter((row) => row !== key) : [...settings.hide, key] });
  return (
    <div className="space-y-3 text-xs">
      <section>
        <h3 className="mb-1 font-semibold text-strong">Preset</h3>
        <div className="grid grid-cols-2 gap-1.5">
          {PRESET_ORDER.map((key) => (
            <button key={key} type="button" onClick={() => update(applyPreset(key))} aria-pressed={settings.preset === key} title={PRESETS[key].description} className={cn("rounded-lg border p-2 text-left hover:border-brand-500/50", settings.preset === key ? "border-brand-500 bg-brand-950 dark:bg-brand-900/30" : "border-border")}>
              <span className="block font-medium text-strong">{PRESETS[key].label}</span>
              <span className="mt-0.5 block text-2xs text-muted-foreground">{PRESETS[key].description}</span>
            </button>
          ))}
        </div>
        <p className="mt-1 text-2xs text-muted-foreground">A preset sets everything below; change any of it after.</p>
      </section>

      <section>
        <h3 className="mb-1 font-semibold text-strong">Hide while recording</h3>
        <ul className="space-y-1">
          {HIDEABLE.map((row) => (
            <li key={row.key}>
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={settings.hide.includes(row.key)} onChange={() => toggleHide(row.key)} className="mt-0.5" />
                <span>
                  <span className="text-strong">{row.label}</span>
                  {row.hint ? <span className="block text-2xs text-muted-foreground">{row.hint}</span> : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-2xs text-muted-foreground">The studio itself is always hidden while you record. Hiding the demo strip hides its way back too: use Shift+Alt+P, or the corner control that appears at the bottom left on hover.</p>
      </section>

      <section>
        <h3 className="mb-1 font-semibold text-strong">Frame guide</h3>
        <select value={settings.frame ?? ""} onChange={(event) => update({ frame: (event.target.value || null) as FrameKey | null })} className="w-full rounded border border-border bg-card px-1.5 py-1">
          <option value="">No guide</option>
          {FRAMES.map((row) => (
            <option key={row.key} value={row.key}>
              {row.label} · {row.use}
            </option>
          ))}
        </select>
        <p className="mt-1 text-2xs text-muted-foreground">Dims everything outside the output’s shape and says how many pixels that area captures at. It is a guide on screen only: crop to it in your recorder or editor.</p>
      </section>

      <section className="grid grid-cols-2 gap-2">
        <label className="space-y-0.5">
          <span className="block font-semibold text-strong">Interface size</span>
          <select value={settings.scale} onChange={(event) => update({ scale: Number(event.target.value) })} className="w-full rounded border border-border bg-card px-1.5 py-1">
            {SCALES.map((value) => (
              <option key={value} value={value}>
                {Math.round(value * 100)}%
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-0.5">
          <span className="block font-semibold text-strong">View</span>
          <select value={settings.stage} onChange={(event) => update({ stage: event.target.value as "desktop" | "mobile" })} className="w-full rounded border border-border bg-card px-1.5 py-1">
            <option value="desktop">Desktop</option>
            <option value="mobile">Phone-sized preview</option>
          </select>
        </label>
      </section>

      <section className="space-y-1">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={!settings.hide.includes("sidebar")} onChange={() => toggleHide("sidebar")} />
          <span className="text-strong">Show the navigation sidebar</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={settings.cursor} onChange={() => update({ cursor: !settings.cursor })} />
          <span className="text-strong">Emphasise the cursor</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={settings.clicks} onChange={() => update({ clicks: !settings.clicks })} />
          <span className="text-strong">Show clicks</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={settings.reducedMotion} onChange={() => update({ reducedMotion: !settings.reducedMotion })} />
          <span className="text-strong">Reduce motion (no animations or transitions)</span>
        </label>
      </section>

      <Button size="sm" variant="primary" onClick={() => update({ on: true })}>
        Start recording mode
      </Button>
      <p className="text-2xs text-muted-foreground">This prepares the screen; your own screen recorder captures it. Recording mode does not record, edit or upload video.</p>
    </div>
  );
}
