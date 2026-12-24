import * as r from '../../convex/lib/migration/rules.ts'
import {parseCsv} from '../../convex/lib/csv.ts'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const folder=process.argv[2]??'pack/import'
const read=f=>fs.readFileSync(folder+'/'+f,'utf8')
const ids=new Map(), meta=JSON.parse(read('manifest.json'))
for(const kind of r.IMPORTABLE){
  const [h,...rows]=parseCsv(read(kind+'.csv')), map=r.guessMapping(kind,h)
  console.log(kind,r.guessKind(h).kind,rows.length,map)
  assert.equal(rows.length,meta.csvRows[kind])
  assert.equal(r.guessKind(h).kind,kind)
  assert.equal(h.length,Object.keys(map).length)
  for(const row of rows){
    const v=r.valuesOf(row,map)
    assert.deepEqual(r.requiredProblems(kind,v),[])
    assert(v.externalId&&!ids.has(v.externalId))
    ids.set(v.externalId,v)
    if(v.customerRef) assert(ids.has(v.customerRef))
    if(v.propertyRef) assert.equal(ids.get(v.propertyRef).customerRef,v.customerRef)
    if(v.availability) assert(r.parseAvailability(v.availability)?.length)
    if(v.engagement) assert(r.parseEngagement(v.engagement).engagement)
    if(v.frequency) assert(r.parseFrequency(v.frequency).schedule)
    if(v.time) assert(r.parseTime(v.time))
    if(v.durationMinutes) assert(r.parseMinutes(v.durationMinutes))
    if(v.price||v.amount) assert(r.parseCents(v.price||v.amount).cents>0)
    for(const d of [v.date,v.issued,v.due,v.nextVisit].filter(Boolean)) assert.equal(r.parseDay(d,null).day,d)
    if(v.nextVisit||kind==='bookings') assert((v.nextVisit||v.date)>meta.anchor)
    if(kind==='history') assert(v.date<meta.anchor&&r.completedStatus(v.status))
  }
}
const e=read('agent-inputs.jsonl').trim().split('\n').map(JSON.parse)
for(const x of e) for(const k of ['customer','property','booking','visit']) if(x[k]) assert(ids.has(x[k]))
assert.equal(new Set(e.map(x=>x.source)).size,meta.agentInputs)
assert.equal(new Set(e.map(x=>x.kind)).size,8)
console.log('PASS',ids.size,e.length)
