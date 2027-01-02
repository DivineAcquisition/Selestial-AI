import { expect, it } from "vitest";
import { internal } from "./_generated/api";
import { startWithLimits, company, drainScheduled } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { openCharge, spendOf, settleCharge } from "./lib/prospector/credits";

// In-memory Convex transactions. This checks logical contention, not network concurrency or Autumn settlement.
it("enforces a 500-credit monthly cap across replayed keys, charge failures and repeated releases", async () => {
  const t = startWithLimits();
  const { companyId } = await company(t,"prospect-owner","Fictional Office Care");
  billing.seed(companyId,{plan:"expand",grant:5000});
  await t.action(internal.billing.syncCompany,{ companyId });
  const cap=500;
  const open=(key:string)=>t.run(async ctx=>openCharge(ctx,{company:(await ctx.db.get(companyId))!, cap, key, task:"prospector_email_lookup",units:1}));
  const spend=()=>t.run(async ctx=>spendOf(ctx,(await ctx.db.get(companyId))!,cap,Date.now()));
  try {
    const replay=await Promise.all(Array.from({length:100},()=>open("same-key")));
    expect(replay[0].ok, JSON.stringify(replay[0])).toBe(true);
    expect(new Set(replay.map(x=>x.ok?x.receipt._id:"bad")).size).toBe(1);
    expect(replay.filter(x=>x.ok&&!x.repeated)).toHaveLength(1);
    const first=replay[0]; if(!first.ok)throw Error(first.reason);
    const rate=first.receipt.reservedCredits;
    expect(rate).toBeGreaterThan(0);
    const more=await Promise.all(Array.from({length:500},(_,i)=>open("unique-"+i)));
    const ids=[first.receipt._id,...more.flatMap(x=>x.ok?[x.receipt._id]:[])];
    expect(ids.length).toBe(Math.floor(cap/rate));
    expect(more.every(x=>x.ok||x.code==="cap")).toBe(true);
    expect(await spend()).toMatchObject({used:0,reserved:ids.length*rate,remaining:cap-ids.length*rate});
    // Fail half, release the rest as no-match. Repeat each terminal transition.
    const release=()=>Promise.all(ids.map((id,i)=>t.run(ctx=>settleCharge(ctx,id,i%2?{done:false}:{done:true,completedUnits:0}))));
    await release();await release();
    expect(await spend()).toMatchObject({used:0,reserved:0,remaining:cap});
    console.log(JSON.stringify({attempts:600,rate,uniqueReceipts:ids.length,refused:more.filter(x=>!x.ok).length,releases:ids.length*2}));
  } finally {await drainScheduled(t)}
},120000);
