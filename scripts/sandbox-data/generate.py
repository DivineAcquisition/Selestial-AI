"""Create a fresh, linked Selestial sandbox import. No network, credentials or database writes."""
import argparse,csv,hashlib,json,random,secrets,itertools
from datetime import date,datetime,timedelta
from zoneinfo import ZoneInfo
from pathlib import Path

ap=argparse.ArgumentParser()
ap.add_argument('--seed',default=secrets.token_hex(5))
ap.add_argument('--timezone',default='America/New_York')
ap.add_argument('--start',type=date.fromisoformat)
ap.add_argument('--customers',type=int,default=80,choices=range(24,161),metavar='24..160')
ap.add_argument('--cleaners',type=int,default=12,choices=range(4,21),metavar='4..20')
ap.add_argument('--out',type=Path,default=Path('fresh'))
a=ap.parse_args()
start=a.start or datetime.now(ZoneInfo(a.timezone)).date()
r=random.Random(a.seed)
target=a.out
target.mkdir(exist_ok=False,parents=True)
namespace='sb'+hashlib.sha256(a.seed.encode()).hexdigest()[:8]
def key(tag,n): return f'{namespace}-{tag}{n:04d}'
def day(d): return (start+timedelta(days=d)).isoformat()
def mail(tag): return tag+'@example.invalid'
def money(cents): return f'{cents/100:.2f}'
def write(kind,headers,rows):
    with (target/(kind+'.csv')).open('w',newline='',encoding='utf8') as f:
        w=csv.writer(f)
        w.writerow(headers.split('|'))
        w.writerows(rows)
    return len(rows)
def combos(left,right):
    pairs=[x+' '+y for x,y in itertools.product(left.split(),right.split())]
    r.shuffle(pairs)
    return iter(pairs)
people=combos('Amara Lena Amira Carmen Theo Liam Isla Ruby Malia Avery Eli Zion Josie Willow Alex Rae Lucas Carter Miles Harper Maren Juniper Mia Teagan Camila Noah Ezra Jade Maya Brielle','Ellis Harper Hayes Bell Rowe Lopez Stone Brooks Rivera Cole Rhodes Kim Allen Wright Wells Ortiz Davis Morris White Chen Patel Hunt Flynn Silva Woods Bennett')
firms=combos('Briar Fern Copper Westmere Harbor Summit Willow Anchor Quill Coast Cedar Ridge Juniper Ember Grove Sage Flint Northline Linden Birch','Dental Studios Realty Partners Optical Interiors Legal Architecture Design Wellness Estates Suites Advisory Fitness Consulting')
streets=combos('Sailcloth Beacon Alder Foxglove Orchid Compass Harborview Anchor Meadow Fernfield Stonecrop Winterberry Maplebrook Lotus Bramble Ivy Juniper Heron Wren Willow Morningstar','Reach Landing Vista Court Garden Row Walk Terrace Rise Square Circle Way')
areas=[('Baltimore','21224'),('Towson','21204'),('Columbia','21044'),('Ellicott City','21043'),('Catonsville','21228')]
services={'Residential':'Standard clean','Commercial':'Office cleaning','Short-term rental':'Turnover clean'}
customers=[]; properties=[]; cleaners=[]; recurring=[]; bookings=[]; history=[]; balances=[]; events=[]
def event(kind,offset,**payload):
    events.append(dict(source=key('E',len(events)+1),kind=kind,relativeDay=offset,**payload))
for i in range(a.cleaners):
    cid=key('W',i)
    shifts=['Mon-Fri 08:00-17:00','Tue-Sat 08:00-17:00','Thu-Sun 08:00-17:00']
    cleaners.append([cid,next(people),mail(cid),r.choice(['Contractor','Employee']),', '.join(r.sample(list(services.values()),2)),', '.join(z[1] for z in r.sample(areas,3)),shifts[i%3]])
locations={}
for i in range(a.customers):
    typ=r.choices(list(services),[65,20,15])[0] if i>=3 else list(services)[i]
    co=typ=='Commercial'
    name=next(firms) if co else next(people)
    cid=key('C',i)
    customers.append([cid,name if not co else '',name if co else '',typ,mail(cid),'Yes' if i%13==0 else '','Synthetic sandbox account'])
    for j in range(1+int(co and i%2==1)):
        city,zip5=r.choice(areas)
        pid=key('P',len(properties))
        beds=r.randint(1,5)
        size=r.randrange(16,48)*100 if co else 550+350*beds
        properties.append([pid,cid,('Office '+str(j+1) if co else 'Home' if typ=='Residential' else 'Guest suite'),str(r.randrange(100,9800))+' '+next(streets),city,'MD',zip5,'' if co else beds,'' if co else (beds+1)//2,size])
        locations[pid]=(cid,typ,size)
def slot(d,idx): return ['08:00','09:00','12:30','13:00'][idx%4]
for i,(pid,(cid,typ,size)) in enumerate(locations.items()):
    svc=services[typ]
    base=(80+size//25+(45 if typ=='Commercial' else 0)+r.randrange(0,31,5))*100
    dur=90+30*(size//800)
    if i%3==0:
        interval=r.choice([7,14,28])
        future=r.randint(1,interval)
        recurring.append([key('R',i),cid,pid,svc,'Weekly' if interval==7 else f'Every {interval//7} weeks',day(future),slot(future,i),dur,money(base)])
        past=list(range(future-interval,-91,-interval))
        past=[d for d in past if d<0]
    elif i%3==1:
        d=(i//3)%14+1
        if typ=='Residential' and r.random()<.45:
            svc='Deep clean'
            dur+=60
            base+=7500
        bookings.append([key('B',i),cid,pid,svc,day(d),slot(d,i),dur,money(base)])
        past=sorted(r.sample(range(-75,-3),r.randint(0,3)))
    else:
        past=sorted(r.sample(range(-90,-36),r.randint(1,3)))
    for d in sorted(past):
        price=money(base)
        visit=key('V',len(history))
        history.append([visit,cid,pid,day(d),svc,price,'Completed'])
        if d>=-40 and r.random()<.19:
            balances.append([key('I',len(balances)),cid,price,day(d),day(d+14),'Reference for '+visit])
    if i%3==2:
        event('retention.review',0,customer=cid,property=pid,lastVisit=day(max(past)),service=svc)
for i,row in enumerate(bookings[:8]):
    event('dispatch.coverage',0,booking=row[0],customer=row[1],property=row[2])
    event('care.inbound',0,booking=row[0],customer=row[1],text=r.choice(['Can we move the visit on {date} to the afternoon?','Can the team bring fragrance-free products on {date}?','How long should I allow for the appointment on {date}?']).format(date=row[4]))
for row in sorted(history,key=lambda row:row[3],reverse=True)[:12]:
    event('quality.review',0,visit=row[0],property=row[2],customer=row[1],service=row[4],focus=r.choice(['Floors','Baseboards','Glass','Entryway']))
for i in range(a.customers//4):
    lead=key('L',i)
    event('sales.inquiry',-r.randrange(4),contact=next(people),email=mail(lead),service=r.choice([*services.values(),'Deep clean']),desiredDate=day(r.randint(2,20)),postalCode=r.choice(areas)[1],frequency=r.choice(['once','weekly','biweekly']))
    event('prospector.target',-r.randrange(8),business=next(firms),city=r.choice(areas)[0],state='MD',domain=key('D',i)+'.invalid')
for i in range(a.cleaners*2):
    event('recruiter.application',-r.randrange(10),applicant=next(people),email=mail(key('A',i)),role=r.choice(['Residential cleaner','Office cleaner']),days=r.sample(['Mon','Tue','Wed','Thu','Fri','Sat'],r.randint(2,5)),experienceMonths=r.randrange(1,80))
for svc in sorted(set(row[4] for row in history)):
    event('marketing.brief',0,service=svc,goal=r.choice(['Request estimates','Fill weekday openings','Convert repeat visits']),city=r.choice(areas)[0])
counts={}
for kind,fields,rows in [
 ('customers','Customer ID|Customer name|Company name|Customer type|Email|Do not contact|Notes',customers),
 ('properties','Property ID|Customer ID|Property name|Street|City|State|ZIP|Bedrooms|Bathrooms|Square feet',properties),
 ('cleaners','Employee ID|Name|Email|Employment type|Skills|Service areas|Availability',cleaners),
 ('recurring','Recurring ID|Customer ID|Property ID|Service|Frequency|Next visit|Start time|Duration|Price',recurring),
 ('bookings','Booking ID|Customer ID|Property ID|Service|Booking date|Start time|Duration|Price',bookings),
 ('history','Visit ID|Customer ID|Property ID|Completed date|Service|Price|Status',history),
 ('balances','Invoice number|Customer ID|Balance|Invoice date|Due date|Notes',balances)]:
    counts[kind]=write(kind,fields,rows)
with (target/'agent-inputs.jsonl').open('w') as f:
    for e in events: f.write(json.dumps(e)+'\n')
metadata={'namespace':namespace,'seed':a.seed,'anchor':str(start),'timeZone':a.timezone,'csvRows':counts,'agentInputs':len(events),'services':sorted(set(x[3] for x in recurring+bookings))}
(target/'manifest.json').write_text(json.dumps(metadata,indent=2)+'\n')
print(json.dumps(metadata))
