"use client";

/** What to do with the approved ads: take them into a launch, or download them. Neither publishes anything. */
import { useMutation, useQuery } from "convex/react";
import { strToU8, zip, type AsyncZippable } from "fflate";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowLeft, ArrowRight, Download } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { InputNotice } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { LAUNCH_PATH } from "../../marketing/launch-ads/parts";
import { dollars } from "../../marketing/shared";
import { Standing } from "./ads";
import { card, type CreativeSet } from "./shared";

type Export = NonNullable<ReturnType<typeof useExport>>;
const useExport = (setId: Id<"marketingCreativeSets">) => useQuery(api.marketingCreativeSets.exportSet, { companyId: useCompany().companyId, setId });

/** One file with everything, made here: the ads, their words and captions, the notes in their own folder, and the manifest. */
async function download(out: Export) {
  const entries: AsyncZippable = {};
  for (const f of out.files) {
    const response = await fetch(f.url);
    if (!response.ok) throw new InputNotice("One of the files couldn't be downloaded. Try again.");
    // Pictures and videos are already packed; packing them again only takes time.
    entries[f.name] = [new Uint8Array(await response.arrayBuffer()), { level: 0 }];
  }
  for (const t of out.texts) entries[t.name] = strToU8(t.content);
  const bytes = await new Promise<Uint8Array>((resolve, reject) => zip(entries, (error, data) => (error ? reject(new InputNotice("The download couldn't be put together. Try again.")) : resolve(data))));
  save(new Blob([bytes.slice().buffer], { type: "application/zip" }), `${out.name}.zip`);
}
function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  Object.assign(a, { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function UseScreen({ set, launchId, onStep }: { set: CreativeSet; launchId: Id<"marketingLaunches"> | null; onStep: (step: "ads") => void }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const out = useExport(set.id);
  const home = useQuery(api.marketingLaunches.home, { companyId });
  const results = useQuery(api.marketingCreativeSets.results, { companyId, setId: set.id });
  const open = (home?.launches ?? []).filter((l) => !l.ran);
  const [picked, setPicked] = useState<string | null>(launchId ?? set.launch?.id ?? null);
  const chosen = picked && open.some((l) => l.id === picked) ? (picked as Id<"marketingLaunches">) : null;
  const launch = useQuery(api.marketingLaunches.get, chosen ? { companyId, launchId: chosen } : "skip");
  const edit = useMutation(api.marketingLaunches.edit);
  const attach = useRun();
  const packing = useRun();
  const ready = set.items.filter((i) => i.standing === "ready").length;
  const only = set.items.filter((i) => i.standing === "export_only").length;
  const shown = (n: number | null) => (n === null ? "Not known yet" : String(n));
  return (
    <div className="grid min-w-0 gap-6">
      <section aria-label="How each ad stands" className={card}>
        <ul className="divide-y divide-line-subtle">
          {set.items.map((i, n) => (
            <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
              <span className="min-w-0 flex-1 basis-48">
                <span className="block text-base leading-snug font-medium text-strong">
                  {n + 1}. {i.styleName}
                </span>
                <span className="block truncate text-sm text-muted-foreground">{i.content?.hook}</span>
              </span>
              <Standing item={i} />
              {i.standing === "export_only" && !i.files[0]?.launch.ok ? <span className="w-full text-sm text-muted-foreground">{i.files[0]!.launch.ok ? null : (i.files[0]!.launch as { why: string }).why}</span> : null}
            </li>
          ))}
        </ul>
      </section>
      <div className="grid min-w-0 items-start gap-5 @3xl/main:grid-cols-2">
        <section aria-labelledby="use-launch" className={cn(card, "grid content-start gap-3.5")}>
          <h2 id="use-launch" className="text-xl font-semibold tracking-[-0.03em] text-strong">
            Use in a campaign
          </h2>
          <p className="text-sm text-foreground">{ready ? `${ready === 1 ? "One picture" : `${ready} pictures`} can run from Selestial on Facebook and Instagram, one ad at a time. You choose which.` : "None of these can run from Selestial. Download them, and add them in Ads Manager yourself."}{ready && only ? ` The other ${only} ${only === 1 ? "is" : "are"} for download.` : ""}</p>
          {open.length ? <Select aria-label="Which launch" value={chosen} placeholder="Choose a planned launch" onValueChange={(v) => setPicked(v ?? null)} options={open.map((l) => ({ value: l.id, label: l.name, description: l.dates }))} /> : null}
          <Button
            size="lg"
            variant="primary"
            disabled={!launch || !set.can.edit}
            loading={attach.busy}
            onClick={() =>
              void attach
                .run(async () => {
                  if (launch!.brief.creative?.setId !== set.id) await edit({ companyId, launchId: launch!.id, version: launch!.version, edits: [{ op: "creative_set", setId: set.id }] });
                  return true;
                })
                .then((ok) => (ok ? router.push(`${LAUNCH_PATH}/${launch!.id}?step=plan#creative`) : undefined))
            }
          >
            Take the set to this launch <ArrowRight className="size-4" aria-hidden />
          </Button>
          {!open.length ? (
            <Button variant="outline" className="max-sm:h-11" render={<Link href={LAUNCH_PATH} />}>
              Plan a launch first
            </Button>
          ) : null}
          <p className="text-sm text-muted-foreground">It changes no budget and turns nothing on. The Owner still approves the ads and the spending there.</p>
          <FormError message={attach.error} />
        </section>
        <section aria-labelledby="use-download" className={cn(card, "grid content-start gap-3.5")}>
          <h2 id="use-download" className="text-xl font-semibold tracking-[-0.03em] text-strong">
            Download
          </h2>
          <p className="text-sm text-foreground">{out ? `${out.ads} approved ${out.ads === 1 ? "ad" : "ads"}, ${out.files.length} files, with the words, captions and link for each. Filming notes are in their own folder.` : "Looking up the files…"}</p>
          <Button size="lg" variant={ready ? "outline" : "primary"} loading={packing.busy} disabled={!out?.ads} onClick={() => void packing.run(() => download(out!))}>
            <Download className="size-4" aria-hidden /> Download the set
          </Button>
          {out?.left.length ? (
            <div className="rounded-2xl bg-muted/50 p-3 text-sm">
              <p className="font-medium text-strong">Not in the download</p>
              <ul className="mt-1 grid gap-1 text-foreground">
                {out.left.map((l) => (
                  <li key={l.ad}>
                    {l.ad}: {l.why}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">Downloading isn&apos;t publishing. Add them where you want them to run.</p>
          <FormError message={packing.error} />
        </section>
      </div>
      {results?.rows.length ? (
        <section aria-labelledby="came" className={card}>
          <h2 id="came" className="text-xl font-semibold tracking-[-0.03em] text-strong">
            What came of them
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Each launch runs one ad, so its figures belong to that ad alone. Ads you downloaded and ran yourself aren&apos;t counted here.</p>
          <ul className="mt-3 divide-y divide-line-subtle">
            {results.rows.map((r) => (
              <li key={`${r.revisionId}${r.launch.id}`} className="grid gap-2 py-3.5">
                <p className="text-base font-medium text-strong">
                  “{r.hook}” <span className="font-normal text-muted-foreground">version {r.version}, in {r.launch.name}</span>
                </p>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  {[
                    ["Spent", r.spendCents === null ? "Not known yet" : dollars(r.spendCents)],
                    ["Qualified leads", shown(r.qualified)],
                    [r.bookedWords, shown(r.booked)],
                    ["Cost per booking", r.costPerBookedCents === null ? "Not known yet" : dollars(r.costPerBookedCents)],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="font-semibold text-strong tabular-nums">{value}</dd>
                    </div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <Button variant="ghost" className="justify-self-start max-sm:h-11" onClick={() => onStep("ads")}>
        <ArrowLeft className="size-4" aria-hidden /> Back to the ads
      </Button>
    </div>
  );
}
