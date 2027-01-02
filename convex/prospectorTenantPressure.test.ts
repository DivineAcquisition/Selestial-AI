import { expect, it } from "vitest";
import { internal } from "./_generated/api";
import { startWithLimits, company, drainScheduled } from "../tests/harness";
import { billing } from "../tests/setupBilling";
import { openCharge, spendOf, settleCharge } from "./lib/prospector/credits";
import type {Id} from "./_generated/dataModel";

// Same keys in every company. Staggered caps and one shared database exercise per-company accounting.
// Provider and execution settlement are outside this receipt-level simulation.
it("isolates 20 companies during identical-key bursts and replayed terminal events",async()=>{
  const t=startWithLimits();
  const tenants:{companyId: Id<"companies">;cap:number}[]=[];
  const count={attempts:0,refused:0,unique:0,reused:0,settleCalls:0};
  try {
    for(let i=0;i<20;i++){
      const {companyId}=await company(t,"qa-owner-"+i,"QA Office "+i);
      billing.seed(companyId,{plan:"expand",grant:5000});
      await t.action(internal.billing.syncCompany,{companyId});
      tenants.push({companyId,cap:i%2===0?10:20});
    }
    const open=(companyId:Id<"companies">,cap:number,key:string)=>t.run(async ctx=>
      openCharge(ctx,{company:(await ctx.db.get(companyId))!,cap,key,task:"prospector_email_lookup",units:1}));
    const snapshot=(companyId:Id<"companies">,cap:number)=>t.run(async ctx=>
      spendOf(ctx,(await ctx.db.get(companyId))!,cap,Date.now()));
    const allIds=new Set<string>();
    await Promise.all(tenants.map(async({companyId,cap})=>{
      const reserved=await Promise.all(Array.from({length:128},(_,i)=>open(companyId,cap,i<64?"shared-key":"key-"+i)));
      const ids: Id<"prospectorReceipts">[]=[];
      for(const receipt of reserved){
        count.attempts++;
        if(!receipt.ok){expect(receipt.code).toBe("cap");count.refused++;continue;}
        expect(receipt.receipt.companyId).toEqual(companyId);
        expect(receipt.receipt.reservedCredits).toBe(2);
        if(receipt.repeated){count.reused++;continue}
        expect(allIds.has(receipt.receipt._id)).toBe(false);
        ids.push(receipt.receipt._id);allIds.add(receipt.receipt._id);count.unique++;
      }
      expect(ids.length).toEqual(cap/2);
      expect(await snapshot(companyId,cap)).toMatchObject({used:0,reserved:cap,remaining:0});
      const close=async()=>Promise.all(ids.map((id,i)=>{count.settleCalls++;return t.run(ctx=>settleCharge(ctx,id,i%3===0?{done:true,completedUnits:1}:i%3===1?{done:true,completedUnits:0}:{done:false}))}));
      await close();await close();
      const used=2*Math.ceil(ids.length/3);
      expect(await snapshot(companyId,cap)).toMatchObject({used,reserved:0,remaining:cap-used});
    }));
    expect(count).toEqual({attempts:2560,refused:1150,unique:150,reused:1260,settleCalls:300});
    console.log(JSON.stringify(count));
  } finally {await drainScheduled(t)}
},180000);

