"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, messageOf, TextInput, useRun } from "@/components/app/form";
import { clientKey, Said } from "@/components/app/settings/business-email";
import { Frame, inScheme } from "@/components/app/settings/email-previews";
import { Guard } from "@/components/app/settings/guard";
import { SaveBar, useSavedDraft, useUnsavedWarning } from "@/components/app/settings/save-bar";
import { Panel } from "@/components/app/shell";
import { DesktopIcon, DeviceMobileIcon, Eye, MoonIcon, PenLine, RotateCcw, SendIcon, SunIcon, Upload } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { SegmentedControl, Select, SelectionCards } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { choicesFrom, DEFAULT_DRAFT, draftFrom, draftProblems, isDefault, previewBrand, type BrandingDraft } from "@/lib/app/email-branding";
import { InputNotice } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { colorProblem, LAYOUT_WORDS, type Layout } from "../../../../convex/lib/email/branding";
import { safeAccent } from "../../../../convex/lib/email/kit";
import { companyLetter } from "../../../../convex/lib/email/templates/company";

export type BrandingView = (typeof api.emailBranding.get)["_returnType"];

const link = "font-medium text-strong underline underline-offset-2";
const optionLabel = (Icon: typeof SunIcon, words: string) => (
  <span className="inline-flex items-center gap-1.5">
    <Icon className="size-3.5" />
    {words}
  </span>
);

function ColorField({ label, value, fallback, hint, reset, onChange }: { label: string; value: string; fallback: string; hint: string; reset: string; onChange: (value: string) => void }) {
  return (
    <Field label={label} hint={value ? undefined : hint} error={value ? colorProblem(value, `The ${label.toLowerCase()}`) : null}>
      <span className="flex items-center gap-2">
        <input type="color" aria-label={`${label} picker`} value={/^#[0-9a-f]{6}$/i.test(value) ? value : fallback} onChange={(event) => onChange(event.target.value.toUpperCase())} className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-border disabled:cursor-not-allowed" />
        <TextInput aria-label={`${label} code`} value={value} placeholder={fallback} maxLength={7} onChange={(event) => onChange(event.target.value.trim())} className="max-w-36" />
        {value ? (
          <button type="button" onClick={() => onChange("")} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            {reset}
          </button>
        ) : null}
      </span>
    </Field>
  );
}

// ── Preview and test ────────────────────────────────────────────────────────────────────────────

function Preview({ view, draft, uploadedLogo }: { view: BrandingView; draft: BrandingDraft; uploadedLogo: string | null }) {
  const [sampleId, setSampleId] = useState(view.samples[0].id);
  const [size, setSize] = useState<"desktop" | "mobile">("desktop");
  const [scheme, setScheme] = useState<"light" | "dark">("light");
  const sample = view.samples.find((row) => row.id === sampleId) ?? view.samples[0];
  const brand = view.brands[sample.to];
  const html = useMemo(
    () => companyLetter({ brand: previewBrand(brand, draft, uploadedLogo), text: sample.text, reason: sample.reason, action: sample.action, signature: view.signature, unsubscribeUrl: sample.unsubscribeUrl, attribution: sample.attribution }).html,
    [brand, draft, uploadedLogo, sample, view.signature],
  );
  return (
    <div className="grid gap-3">
      <Field label="Email">
        <Select value={sampleId} onValueChange={(value) => value && setSampleId(value)} options={view.samples.map((row) => ({ value: row.id, label: row.label }))} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <SegmentedControl label="Size" hideLabel density="compact" value={size} onChange={setSize} options={[{ id: "desktop", label: optionLabel(DesktopIcon, "Desktop") }, { id: "mobile", label: optionLabel(DeviceMobileIcon, "Phone") }]} />
        <SegmentedControl label="Mail app theme" hideLabel density="compact" value={scheme} onChange={setScheme} options={[{ id: "light", label: optionLabel(SunIcon, "Light") }, { id: "dark", label: optionLabel(MoonIcon, "Dark") }]} />
      </div>
      <dl className="grid gap-0.5 text-xs">
        {[
          ["From", view.from[sample.to] ?? "Set once business email is ready"],
          ["Subject", sample.subject],
        ].map(([name, value]) => (
          <div key={name} className="flex gap-2">
            <dt className="w-14 shrink-0 text-muted-foreground">{name}</dt>
            <dd className="min-w-0 break-words text-strong">{value}</dd>
          </div>
        ))}
      </dl>
      <Frame html={inScheme(html, scheme)} width={size} title={`Sample email: ${sample.label}`} />
      <p className="text-xs text-muted-foreground">A sample with made-up names. Your mailing address, why the person got it and the way to stop marketing email always stay in the footer.</p>
    </div>
  );
}

function TestEmail({ view, dirty }: { view: BrandingView; dirty: boolean }) {
  const { companyId } = useCompany();
  const send = useMutation(api.managedEmail.sendTest);
  const { busy, error, run } = useRun();
  const [said, setSaid] = useState<string | null>(null);
  if (!view.canEdit) return null;
  if (!view.test.ok)
    return (
      <p className="text-xs text-muted-foreground">
        {view.test.off ? "Set up business email to send yourself a test." : view.test.words}{" "}
        <Link href="/app/settings/messaging#email" className={link}>
          Open Business email
        </Link>
      </p>
    );
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          loading={busy}
          disabled={busy || dirty}
          onClick={() =>
            void run(async () => {
              const sent = await send({ companyId, clientKey: clientKey(), show: "branding" });
              setSaid(sent.problem ?? `Test sent to ${sent.to}.`);
            })
          }
        >
          <SendIcon aria-hidden /> Send a test to myself
        </Button>
        <span className="text-xs text-muted-foreground">{dirty ? "Save first. A test uses what is saved." : "Free, and it goes only to you."}</span>
      </div>
      <Said error={error} said={said} />
    </div>
  );
}

// ── The form ────────────────────────────────────────────────────────────────────────────────────

const MAX_LOGO = 2 * 1024 * 1024;

export function EmailBrandingForm({ view }: { view: BrandingView }) {
  const { companyId } = useCompany();
  const save = useMutation(api.emailBranding.save);
  const uploadUrl = useMutation(api.emailBranding.uploadUrl);
  const checkLogo = useMutation(api.emailBranding.checkLogo);
  const saved = useMemo(() => draftFrom(view.saved), [view.saved]);
  const { value, dirty, stale, change, reset } = useSavedDraft<BrandingDraft>(saved);
  const draft = value ?? saved;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [upload, setUpload] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [shown, setShown] = useState<"edit" | "preview">("edit");
  const leaving = useUnsavedWarning(dirty, undefined, "your email branding");

  // An uploaded logo is held for a few seconds while the file check runs, then this answers with its address by itself.
  const file = useQuery(api.emailBranding.logo, draft.logo ? { companyId, storageId: draft.logo } : "skip");
  const checking = draft.logoSource === "custom" && draft.logo !== null && (file === undefined || file.gate === "checking");
  const refused = draft.logoSource === "custom" && file !== undefined && (file.gate === "refused" || file.gate === "unfinished");
  const problems = [...draftProblems(draft), ...(checking && file ? ["Your logo is still being checked. This takes a few seconds."] : []), ...(refused ? ["That logo wasn't accepted. Upload another one."] : [])];

  const can = view.canEdit;
  const own = view.brands.customer;
  const accent = safeAccent(draft.accent && !colorProblem(draft.accent, "") ? draft.accent : own.accent);
  const set = (patch: Partial<BrandingDraft>) => {
    setNotice(null);
    setError(null);
    change((current) => ({ ...current, ...patch }));
  };

  async function onSave() {
    setSaving(true);
    setError(null);
    try {
      await save({ companyId, baseRevision: view.revision, choices: choicesFrom(draft) });
      reset();
      setNotice("Saved. New emails use this.");
    } catch (problem) {
      setError(messageOf(problem));
    } finally {
      setSaving(false);
    }
  }

  async function onFile(picked: File) {
    if (!/^image\/(png|jpe?g|webp)$/.test(picked.type)) return setUpload({ busy: false, error: "Use a PNG, JPEG or WebP image." });
    if (picked.size > MAX_LOGO) return setUpload({ busy: false, error: "Use an image under 2 MB." });
    setUpload({ busy: true, error: null });
    try {
      const answer = await fetch(await uploadUrl({ companyId }), { method: "POST", headers: { "Content-Type": picked.type }, body: picked });
      if (!answer.ok) throw new InputNotice("The logo didn't upload. Try again.");
      const { storageId } = (await answer.json()) as { storageId: Id<"_storage"> };
      await checkLogo({ companyId, storageId });
      set({ logoSource: "custom", logo: storageId });
      setUpload({ busy: false, error: null });
    } catch (problem) {
      setUpload({ busy: false, error: messageOf(problem) });
    }
  }

  return (
    <div className="grid gap-5">
      {leaving}
      <div className="@3xl:hidden">
        <SegmentedControl label="Show" hideLabel value={shown} onChange={setShown} options={[{ id: "edit", label: optionLabel(PenLine, "Edit") }, { id: "preview", label: optionLabel(Eye, "Preview") }]} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 @3xl:grid-cols-2">
        <fieldset disabled={!can || saving} className={cn("grid min-w-0 gap-5", shown === "preview" && "@max-3xl:hidden")}>
          <Panel title="Logo">
            <div className="grid gap-4">
              <SegmentedControl label="Show" value={draft.logoSource} onChange={(logoSource) => set({ logoSource })} options={[{ id: "company", label: "Company logo" }, { id: "custom", label: "Another logo" }, { id: "none", label: "Name only" }]} />
              {draft.logoSource === "company" ? (
                <p className="text-xs text-muted-foreground">{own.logoUrl ? "The logo in your booking rules." : "There is no logo in your booking rules yet, so emails show your name."}</p>
              ) : null}
              {draft.logoSource === "custom" ? (
                <div className="grid gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    {file?.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={file.url} alt="Your email logo" className="h-12 max-w-40 rounded-lg border border-border bg-white object-contain p-1" />
                    ) : (
                      <span className="grid h-12 min-w-20 place-items-center rounded-lg border border-dashed border-border px-2 text-xs text-muted-foreground">{checking ? "Checking" : "No logo"}</span>
                    )}
                    <label className={cn(buttonVariants({ variant: "outline", size: "sm" }), "focus-within:outline-2 focus-within:outline-brand-500", (!can || upload.busy) && "pointer-events-none opacity-60")}>
                      <Upload aria-hidden /> {upload.busy ? "Uploading…" : draft.logo ? "Replace" : "Upload"}
                      <input
                        type="file"
                        aria-label="Upload a logo"
                        accept="image/png,image/jpeg,image/webp"
                        className="sr-only"
                        onChange={(event) => {
                          const picked = event.target.files?.[0];
                          event.target.value = "";
                          if (picked) void onFile(picked);
                        }}
                      />
                    </label>
                  </div>
                  <p className="text-xs text-muted-foreground">PNG, JPEG or WebP, under 2 MB. A wide logo works best.</p>
                  {upload.error ? (
                    <p role="alert" className="text-xs font-medium text-destructive-foreground">
                      {upload.error}
                    </p>
                  ) : null}
                </div>
              ) : null}
              <SegmentedControl label="Position" value={draft.logoAlign} onChange={(logoAlign) => set({ logoAlign })} options={[{ id: "left", label: "Left" }, { id: "center", label: "Center" }]} />
            </div>
          </Panel>

          <Panel title="Colors">
            <div className="grid gap-4">
              <ColorField label="Accent color" value={draft.accent} fallback={safeAccent(own.accent)} hint="Your brand color from booking rules, or Selestial's if it's too light." reset="Use brand color" onChange={(next) => set({ accent: next })} />
              <ColorField label="Button color" value={draft.button} fallback={accent} hint="Same as the accent." reset="Match accent" onChange={(next) => set({ button: next })} />
            </div>
          </Panel>

          <Panel title="Layout">
            <div className="grid gap-4">
              <Field label="Style">
                <SelectionCards type="single" columns={1} value={draft.layout} onValueChange={(layout) => set({ layout })} options={(Object.keys(LAYOUT_WORDS) as Layout[]).map((id) => ({ value: id, label: LAYOUT_WORDS[id].label, description: LAYOUT_WORDS[id].detail }))} />
              </Field>
              <SegmentedControl label="Header" value={draft.header} onChange={(header) => set({ header })} options={[{ id: "light", label: "Light" }, { id: "dark", label: "Dark" }]} />
              <p className="text-xs text-muted-foreground">On a dark header your logo sits on white, so it also shows up in dark mail apps.</p>
              {can ? (
                <Button type="button" variant="ghost" size="sm" className="w-fit" disabled={isDefault(draft)} onClick={() => set(DEFAULT_DRAFT)}>
                  <RotateCcw aria-hidden /> Back to the standard look
                </Button>
              ) : null}
            </div>
          </Panel>

          <p className="text-xs text-muted-foreground">
            Your sender name, signature and reply address are in{" "}
            <Link href="/app/settings/messaging#email" className={link}>
              Business email
            </Link>
            . Email from your own Gmail stays plain.
          </p>
        </fieldset>

        <div className={cn("min-w-0 @3xl:sticky @3xl:top-4", shown === "edit" && "@max-3xl:hidden")}>
          <Panel title="Preview" action={<Badge variant="outline">{dirty ? "Not saved yet" : "Sample"}</Badge>}>
            <div className="grid gap-5">
              {/* Drawn again when its tab opens: a frame loaded while hidden can't measure itself. */}
              <Preview key={shown} view={view} draft={draft} uploadedLogo={file?.url ?? null} />
              <TestEmail view={view} dirty={dirty} />
            </div>
          </Panel>
        </div>
      </div>
      <SaveBar canEdit={can} dirty={dirty} saving={saving} error={error} notice={notice} problems={problems} stale={stale} onSave={() => void onSave()} onDiscard={() => { reset(); setError(null); setUpload({ busy: false, error: null }); }} />
    </div>
  );
}

/**
 * Settings › Email & texting › Email branding: the Owner's logo, colors and layout on the email Selestial sends for the
 * company, with a preview drawn by the same code as a real send (convex/emailBranding.ts).
 */
export function EmailBranding() {
  return (
    <Guard>
      <Loaded />
    </Guard>
  );
}

function Loaded() {
  const { companyId, role } = useCompany();
  const manages = role === "owner" || role === "manager";
  const view = useQuery(api.emailBranding.get, manages ? { companyId } : "skip");
  if (!manages) return <p className="text-sm text-muted-foreground">The Owner sets how your company&apos;s email looks.</p>;
  if (view === undefined) return <Skeleton className="h-96" />;
  return <EmailBrandingForm view={view} />;
}
