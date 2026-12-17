export const BASELINE_DATE='2026-08-23';
export const LEGACY_REMAINDER_MINUTES=118*60;
export const LEGACY_GAMES=[
['The Crew 2',1804,47,'2023-10-27'],['NBA 2K20',1438,52,'2021-04-10'],['Grand Theft Auto V',1196,19,'2023-07-07'],['Rocket League',980,53,'2024-07-11'],
['NBA 2K21',869,16,'2021-08-07'],['NBA 2K19',537,51,'2019-03-18'],['NBA 2K18',409,37,'2019-03-21'],['NBA 2K Playgrounds 2',351,32,'2023-11-05'],['NASCAR Heat 4',323,30,'2021-07-18'],
['NBA LIVE 19',143,56,'2018-09-23'],['Need for Speed',133,18,'2021-08-15'],['Madden NFL 19',69,29,'2023-02-12'],['NASCAR Heat 5',54,31,'2024-06-20'],['Wreckfest',38,33,'2023-09'],
['Job Simulator',33,34,'2021-01'],['Madden NFL 17',32,34,'2018-10-13'],['Fall Guys: Ultimate Knockout',32,1,'2022-10'],['FIFA 19',27,8,'2020-10-24'],['FIFA 22',26,35,'2022-05-24']
].map(([title,h,m,lastPlayed],i)=>({sourceKey:`legacy-ps4:${i}`,sourceFamily:'legacy-ps4',title,minutes:h*60+m,lastPlayed,firstPlayed:'',platform:'ps4',image:'',countMinutes:true,frozen:true}));
const KEY='tide_gaming_v1';
import {isGtaViGame,permitsDatedGamePlay,GTA_VI_FIRST_PLAY_DATE} from './game-release-rules.js';
const aliases={'grand theft auto 5':'Grand Theft Auto V','gta 5':'Grand Theft Auto V','gta v':'Grand Theft Auto V','grand theft auto v':'Grand Theft Auto V','fall guys ultimate knockout':'Fall Guys','fall guys':'Fall Guys','the crew 2':'The Crew 2','the crew motorfest':'The Crew Motorfest','rdr2':'Red Dead Redemption 2','rdr 2':'Red Dead Redemption 2','red dead 2':'Red Dead Redemption 2','red dead redemption ii':'Red Dead Redemption 2','red dead redemption 2':'Red Dead Redemption 2'};

export const now=()=>new Date().toISOString();
export const today=(date=new Date())=>{const p=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);const o=Object.fromEntries(p.filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));return `${o.year}-${o.month}-${o.day}`;};
export const esc=s=>String(s??'').replace(/[&<>'\"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','\"':'&quot;'}[c]));
export const fmt=n=>new Intl.NumberFormat('en-US').format(Math.round(Number(n)||0));
export const hours=min=>{const n=Math.max(0,Number(min)||0),h=Math.floor(n/60),m=Math.round(n%60);return m?`${fmt(h)}h ${m}m`:`${fmt(h)}h`;};
export function shortDate(d){if(!d)return'—';if(/^\d{4}-\d{2}$/.test(d)){const [y,m]=d.split('-').map(Number);return new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric'}).format(new Date(y,m-1,1));}return new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric'}).format(new Date(`${d}T12:00:00`));}
export const clean=s=>String(s||'').replace(/[™®©]/g,'').replace(/\bNA\b$/i,'').replace(/[^a-z0-9]+/gi,' ').trim().toLowerCase();
function canonicalTitle(title){
  const n=clean(title);
  if(isGtaViGame(n))return 'Grand Theft Auto VI';
  if(aliases[n])return aliases[n];
  if(/^(?:grand theft auto|gta) (?:v|5)(?: |$)/.test(n))return'Grand Theft Auto V';
  return String(title||'Unknown Game').replace(/[™®©]/g,'').trim();
}
export function keyTitle(title){return clean(canonicalTitle(title));}
export function displayTitle(title){return canonicalTitle(title);}
export const maxDate=(a,b)=>!a?(b||''):!b?a:(String(b)>String(a)?b:a);
export const platformLabel=p=>({ps4:'PS4',ps5:'PS5',playstation:'PlayStation',xbox:'Xbox',nintendo:'Nintendo',unattributed:'Unverified Platform',steam:'Steam',ubisoft:'Ubisoft PC',ea:'EA PC',gog:'GOG',epic:'Epic',windows:'Windows PC',pc:'PC'})[p]||String(p||'Other').toUpperCase();
export const isPcPlatform=p=>['steam','ubisoft','ea','gog','epic','windows','pc'].includes(p);
export function filterAllows(p,filter='all'){if(filter==='all')return true;if(filter==='pc')return isPcPlatform(p);if(filter==='console')return ['ps4','ps5','playstation','xbox','nintendo'].includes(p);if(filter==='playstation')return ['ps4','ps5','playstation'].includes(p);return p===filter;}
function ignoreGamePlatform(title,platform){return String(platform||'').toLowerCase()==='xbox'&&clean(title)==='forza horizon 6';}

function blank(){return{latestSources:[],activity:{},sessions:[],recoveredMonths:{},baselineDate:null,liveStatus:{},updatedAt:''};}
function shape(x){
  x=x&&typeof x==='object'?x:blank();
  x.latestSources=Array.isArray(x.latestSources)?x.latestSources:[];
  x.activity=x.activity&&typeof x.activity==='object'?x.activity:{};
  x.sessions=Array.isArray(x.sessions)?x.sessions:[];
  x.recoveredMonths=x.recoveredMonths&&typeof x.recoveredMonths==='object'?x.recoveredMonths:{};
  x.liveStatus=x.liveStatus||{};
  return x;
}
export function loadGaming(){try{return shape(JSON.parse(localStorage.getItem(KEY)||'null')||blank());}catch{return blank();}}
let cache=loadGaming();
export function gaming(){return cache;}
function newerRecord(a,b){if(!a)return b;if(!b)return a;return String(b.updatedAt||'')>=String(a.updatedAt||'')?b:a;}
export function mergeReportedSessions(a=[],b=[]){
  const events=new Map();
  for(const event of [...a,...b]){
    if(!event||typeof event.id!=='string'||!event.id||!/^\d{4}-\d{2}-\d{2}$/.test(String(event.date||''))||!(Number(event.minutes)>0))continue;
    if(!permitsDatedGamePlay(event.date,event.title||event.gameKey))continue;
    if(!events.has(event.id))events.set(event.id,event);
    else if(String(event.capturedAt||'')<String(events.get(event.id).capturedAt||''))events.set(event.id,event);
  }
  return [...events.values()].sort((a,b)=>String(a.date).localeCompare(String(b.date))||String(a.capturedAt||'').localeCompare(String(b.capturedAt||''))||a.id.localeCompare(b.id));
}
function notifyGamingChanged(){
  if(typeof document!=='undefined'&&typeof CustomEvent!=='undefined')document.dispatchEvent(new CustomEvent('tide:gaming-updated'));
}
export function mergeGaming(a={},b={}){
  a=shape(a);b=shape(b);
  const latest=String(b.updatedAt||'')>=String(a.updatedAt||'')?b:a,older=latest===b?a:b,out=shape({...older,...latest});
  out.activity={...(older.activity||{})};
  for(const [d,r] of Object.entries(latest.activity||{}))out.activity[d]=newerRecord(out.activity[d],r);
  out.sessions=mergeReportedSessions(a.sessions,b.sessions);
  out.recoveredMonths={...(older.recoveredMonths||{})};
  for(const [m,r] of Object.entries(latest.recoveredMonths||{}))out.recoveredMonths[m]=newerRecord(out.recoveredMonths[m],r);
  out.baselineDate=[a.baselineDate,b.baselineDate].filter(Boolean).sort()[0]||null;
  out.latestSources=Array.isArray(latest.latestSources)?latest.latestSources:[];
  return out;
}
export async function pullGaming(){try{const r=await fetch('/api/gaming/state',{credentials:'same-origin'});if(!r.ok)return cache;const body=await r.json();cache=mergeGaming(cache,body.gaming||{});localStorage.setItem(KEY,JSON.stringify(cache));notifyGamingChanged();return cache;}catch{return cache;}}
export function saveGaming(g,{sync=true}={}){g=shape(g);g.updatedAt=now();cache=g;localStorage.setItem(KEY,JSON.stringify(g));notifyGamingChanged();if(sync)fetch('/api/gaming/state',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({gaming:g})}).catch(()=>{});return g;}

function shownPlatform(title,platform){return keyTitle(title)==='the crew motorfest'&&platform==='unattributed'?'nintendo':platform;}
export function currentSources(){return[...LEGACY_GAMES,...gaming().latestSources].filter(s=>!ignoreGamePlatform(s.title,s.platform)).map(s=>shownPlatform(s.title,s.platform)===s.platform?s:{...s,platform:'nintendo'});}
function addAggregate(map,title,platform,minutes,lastPlayed='',image='',source=null){
  minutes=Math.max(0,Number(minutes)||0);if(!minutes)return;
  const k=keyTitle(title),g=map.get(k)||{key:k,title:displayTitle(title),minutes:0,lastPlayed:'',platformMinutes:{},sources:[],image:''};
  g.minutes+=minutes;g.lastPlayed=maxDate(g.lastPlayed,lastPlayed);g.platformMinutes[platform]=(g.platformMinutes[platform]||0)+minutes;
  if(source)g.sources.push(source);if(!g.image&&image)g.image=image;map.set(k,g);
}
export function aggregateAllTime(filter='all'){
  const map=new Map();
  for(const s of currentSources()){if(!s.countMinutes||!filterAllows(s.platform,filter))continue;
    if(isGtaViGame(s.title)&&(!s.lastPlayed||s.lastPlayed<GTA_VI_FIRST_PLAY_DATE))continue;
    addAggregate(map,s.title,s.platform,s.minutes,s.lastPlayed,s.image,s);}
  return[...map.values()];
}
export const remainderFor=filter=>['all','ps4','playstation'].includes(filter)?LEGACY_REMAINDER_MINUTES:0;
export const allTimeTotal=(filter='all')=>aggregateAllTime(filter).reduce((n,g)=>n+g.minutes,0)+remainderFor(filter);

function monthKeyInRange(month,start,end){const first=`${month}-01`,last=`${month}-31`;return last>=start&&first<=end;}
export function activityRange(start,end,filter='all'){
  const map=new Map();let total=0,recoveredMinutes=0,trackedMinutes=0;
  for(const [month,rec] of Object.entries(gaming().recoveredMonths||{})){
    if(!monthKeyInRange(month,start,end))continue;
    for(const item of Object.values(rec.games||{})){
      const title=item.title||item.key;
      if(isGtaViGame(title)&&(month<GTA_VI_FIRST_PLAY_DATE.slice(0,7)||end<GTA_VI_FIRST_PLAY_DATE))continue;
      let mins=0;
      for(const [p,v] of Object.entries(item.platformMinutes||{}))if(!ignoreGamePlatform(title,p)&&filterAllows(shownPlatform(title,p),filter))mins+=Number(v)||0;
      if(!mins)continue;
      for(const [p,v] of Object.entries(item.platformMinutes||{}))if(!ignoreGamePlatform(title,p)&&filterAllows(shownPlatform(title,p),filter))addAggregate(map,title,shownPlatform(title,p),v,item.lastPlayed,item.image);
      recoveredMinutes+=mins;total+=mins;
    }
  }
  for(const [date,rec] of Object.entries(gaming().activity||{})){
    if(date<start||date>end)continue;
    for(const item of Object.values(rec.games||{})){
      const title=item.title||item.key;
      if(!permitsDatedGamePlay(date,title))continue;
      let mins=0;
      for(const [p,v] of Object.entries(item.platformMinutes||{}))if(!ignoreGamePlatform(title,p)&&filterAllows(shownPlatform(title,p),filter))mins+=Number(v)||0;
      if(!mins)continue;
      for(const [p,v] of Object.entries(item.platformMinutes||{}))if(!ignoreGamePlatform(title,p)&&filterAllows(shownPlatform(title,p),filter))addAggregate(map,title,shownPlatform(title,p),v,item.lastPlayed,item.image);
      trackedMinutes+=mins;total+=mins;
    }
  }
  return{games:[...map.values()],total,recoveredMinutes,trackedMinutes,coverageStart:gaming().baselineDate,recoveredMonths:Object.keys(gaming().recoveredMonths||{}).filter(m=>monthKeyInRange(m,start,end))};
}
// Records are derived from actual snapshot deltas and recovered monthly totals.
// Daily deltas represent changes seen on that date, not necessarily a single session.
export function gamingRecordHighlights(){
  const g=gaming(),byDay=[],daysByGame=[],breakdownByDate=new Map();
  for(const [date,record] of Object.entries(g.activity||{})){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))continue;
    let minutes=0;const perGame=new Map();
    for(const item of Object.values(record?.games||{})){
      const title=item.title||item.key||'Unknown Game',key=keyTitle(title);
      if(!permitsDatedGamePlay(date,title))continue;
      let sum=0;
      for(const [platform,value] of Object.entries(item.platformMinutes||{})){
        if(ignoreGamePlatform(title,platform)||!filterAllows(shownPlatform(title,platform),'all'))continue;
        const n=Number(value);if(Number.isFinite(n)&&n>0)sum+=n;
      }
      if(!sum)continue;
      minutes+=sum;
      const old=perGame.get(key)||{title:displayTitle(title),minutes:0,platformMinutes:{}};
      old.minutes+=sum;
      for(const [platform,value] of Object.entries(item.platformMinutes||{})){
        if(ignoreGamePlatform(title,platform)||!filterAllows(shownPlatform(title,platform),'all'))continue;
        const n=Number(value);if(!Number.isFinite(n)||n<=0)continue;
        const mapped=shownPlatform(title,platform);
        old.platformMinutes[mapped]=(old.platformMinutes[mapped]||0)+n;
      }
      perGame.set(key,old);
    }
    if(minutes>0){
      byDay.push({date,minutes});
      breakdownByDate.set(date,[...perGame.values()].sort((a,b)=>b.minutes-a.minutes||a.title.localeCompare(b.title)));
    }
    for(const value of perGame.values())daysByGame.push({date,title:value.title,minutes:value.minutes});
  }
  const byMinutes=(a,b)=>b.minutes-a.minutes||String(a.date||a.month||a.year||'').localeCompare(String(b.date||b.month||b.year||''));
  byDay.sort(byMinutes);daysByGame.sort(byMinutes);
  const monthKeys=[...new Set([
    ...Object.keys(g.recoveredMonths||{}).filter(x=>/^\d{4}-\d{2}$/.test(x)),
    ...Object.keys(g.activity||{}).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)).map(x=>x.slice(0,7))
  ])].sort();
  const monthRows=[],monthsByGame=[];
  for(const month of monthKeys){
    const start=`${month}-01`,end=`${month}-31`,data=activityRange(start,end,'all');
    if(data.total<=0)continue;
    monthRows.push({month,minutes:data.total,recoveredMinutes:data.recoveredMinutes,trackedMinutes:data.trackedMinutes});
    for(const item of data.games)if(item.minutes>0)monthsByGame.push({month,title:item.title,minutes:item.minutes});
  }
  monthRows.sort(byMinutes);monthsByGame.sort(byMinutes);
  const years=new Map();
  for(const item of monthRows){const year=item.month.slice(0,4);years.set(year,(years.get(year)||0)+item.minutes);}
  const yearRows=[...years].map(([year,minutes])=>({year,minutes})).sort(byMinutes);
  const lifetimeGames=aggregateAllTime('all').sort(byMinutes);
  return{
    bestDay:byDay[0]||null,bestMonth:monthRows[0]||null,
    bestDayGames:byDay[0]?breakdownByDate.get(byDay[0].date)||[]:[],
    bestGameDay:daysByGame[0]||null,bestGameMonth:monthsByGame[0]||null,
    bestYear:yearRows[0]||null,
    topMonths:monthRows.slice(0,3),trackedDays:byDay.length,trackedMonths:monthRows.length,
    favoriteGame:lifetimeGames[0]||null,lifetimeMinutes:allTimeTotal('all'),
    coverageStart:g.baselineDate||null,unassignedLegacyMinutes:remainderFor('all')
  };
}

export function knownLastPlayed(start,end,filter='all'){
  const floor=d=>/^\d{4}-\d{2}$/.test(d)?`${d}-01`:d,ceil=d=>/^\d{4}-\d{2}$/.test(d)?`${d}-31`:d;
  return aggregateAllTime(filter).filter(g=>g.lastPlayed&&permitsDatedGamePlay(ceil(g.lastPlayed),g.title)&&floor(g.lastPlayed)>=start&&ceil(g.lastPlayed)<=end).sort((a,b)=>String(b.lastPlayed).localeCompare(String(a.lastPlayed)));
}
export function boundedHistoricalRange(start,end,filter='all'){
  const map=new Map();
  for(const s of currentSources()){
    if(!s.countMinutes||!filterAllows(s.platform,filter)||!s.firstPlayed||!s.lastPlayed)continue;
    if(!permitsDatedGamePlay(s.firstPlayed,s.title))continue;
    if(String(s.firstPlayed)<start||String(s.lastPlayed)>end||String(s.lastPlayed)<String(s.firstPlayed))continue;
    addAggregate(map,s.title,s.platform,s.minutes,s.lastPlayed,s.image,s);
  }
  const games=[...map.values()].sort((a,b)=>b.minutes-a.minutes);
  return{games,total:games.reduce((n,g)=>n+g.minutes,0)};
}
export function historicalActivityEvidence(start,end,filter='all'){
  const bounded=boundedHistoricalRange(start,end,filter),boundedKeys=new Set(bounded.games.map(g=>g.key)),last=knownLastPlayed(start,end,filter).filter(g=>!boundedKeys.has(g.key));
  return{boundedGames:bounded.games,boundedTotal:bounded.total,lastPlayedGames:last};
}
export function toast(text,type='good'){const r=document.querySelector('#toast-region');if(!r)return;const e=document.createElement('div');e.className=`toast ${type}`;e.textContent=text;r.append(e);setTimeout(()=>e.remove(),3200);}