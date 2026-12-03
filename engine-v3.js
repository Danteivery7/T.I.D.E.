import * as v2 from './engine-v2.js';
export * from './engine-v2.js';

const MIGRATION='simple-counters-v1';
const INITIAL_DC=118;
const INITIAL_MONTY_OVERALL={wins:47,losses:134};
const INITIAL_MONTY_YEAR={year:2026,wins:17,losses:53};
const INITIAL_MONTY_MONTH={month:'2026-08',wins:0,losses:3};
const nowIso=()=>new Date().toISOString();
const cleanRecord=r=>({wins:Math.max(0,Number(r?.wins)||0),losses:Math.max(0,Number(r?.losses)||0),ties:0});



// Confirmed historical yearly baselines, not inferred from the broken lifetime counter.
export const MONTY_HISTORY_BASELINE=Object.freeze({wins:30,losses:81});
export const MONTY_2026_BASELINE=Object.freeze({wins:17,losses:53});
const CUTOFF='2026-08-24',AUDIT_END='2026-12-03',AUGUST_BASE={wins:0,losses:3};
const fields=['wins','losses'];
const add=(...r)=>cleanRecord(Object.fromEntries(fields.map(k=>[k,r.reduce((n,x)=>n+(Number(x?.[k])||0),0)])));
const subtract=(a,b)=>cleanRecord(Object.fromEntries(fields.map(k=>[k,(Number(a?.[k])||0)-(Number(b?.[k])||0)])));
const games=r=>(Number(r?.wins)||0)+(Number(r?.losses)||0);
const same=(a,b)=>fields.every(k=>Number(a?.[k]||0)===Number(b?.[k]||0));
const valid=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d+'T12:00:00Z'))&&new Date(d+'T12:00:00Z').toISOString().slice(0,10)===d;
const endMonth=m=>new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5)),0)).toISOString().slice(0,10);
const days=(a,b)=>Math.max(0,Math.round((Date.parse(b)-Date.parse(a))/86400000)+1);
function months(start,end){
  const out=[];let y=Number(start.slice(0,4)),m=Number(start.slice(5,7));
  for(let i=0;i<1200;i++){const k=y+'-'+String(m).padStart(2,'0');if(k>end.slice(0,7))break;out.push(k);if(++m===13){m=1;y++;}}
  return out;
}
function diaryResult(text){
  const results=new Set();
  for(const s of String(text||'').split(/[,;\n.!?]+/)){
    if(!/\bmonty\b/i.test(s)||!/\b(?:daily challenge|geoguessr|dc)\b/i.test(s)||/\b(?:didn['’]?t|did not|not|almost|would|could|if|might)\b/i.test(s))continue;
    if(/\b(?:beat|defeated|won against|won vs\.?|won versus)\s+monty\b/i.test(s)||/\bmonty\s+lost\s+to\s+me\b/i.test(s))results.add('win');
    if(/\b(?:lost to|lost against|lost vs\.?|lost versus)\s+monty\b/i.test(s)||/\bmonty\s+(?:beat|defeated)\s+me\b/i.test(s))results.add('loss');
  }
  return results.size===1?[...results][0]:null;
}
export function montyDatedResults(state){
  const grouped=new Map(),out=new Map();
  for(const r of state?.occurrences||[]){
    if(r?.trackerId!=='monty-dc'||r.source!=='manual'||!['win','loss'].includes(r.result)||!valid(r.date)||r.date<CUTOFF)continue;
    const rows=grouped.get(r.date)||[];rows.push(r);grouped.set(r.date,rows);
  }
  for(const [date,rows] of grouped){
    const latest=rows.filter(r=>r.logType==='monty-authoritative-v2').sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(b.id||'').localeCompare(String(a.id||'')))[0];
    const unique=new Set(rows.map(r=>r.result));
    out.set(date,{result:latest?.result||(unique.size===1?[...unique][0]:null),source:'manual',duplicate:!latest&&rows.length>1,conflict:!latest&&unique.size>1});
  }
  for(const [date,entry] of Object.entries(state?.entries||{})){
    if(!valid(date)||date<CUTOFF||out.has(date))continue;
    const result=diaryResult(entry?.text??entry);
    if(result)out.set(date,{result,source:'diary',duplicate:false,conflict:false});
  }
  return out;
}
function postMonth(state,month,dates,through=endMonth(month),allowPartial=false){
  const start=month==='2026-08'?CUTOFF:month+'-01',end=through<endMonth(month)?through:endMonth(month);
  const dated=cleanRecord(),conflicts=[],duplicates=[];let diaryDays=0;
  for(const [date,row] of dates){if(date<start||date>end||!date.startsWith(month))continue;
    if(row.conflict){conflicts.push(date);continue;}
    if(row.duplicate)duplicates.push(date);
    if(row.result){dated[row.result==='win'?'wins':'losses']++;if(row.source==='diary')diaryDays++;}
  }
  const review=state?.monthlyReviews?.[month],raw=review?.versusTotals?.['monty-dc'],saved=raw?cleanRecord(raw):null;
  const savedPost=saved?(month==='2026-08'?subtract(saved,AUGUST_BASE):saved):null;
  const whole=end===endMonth(month)||allowPartial;
  let counted=dated,source=games(dated)?'Dated results':'No dated results',warning='';
  if(whole&&review?.montyMonthCorrection&&savedPost&&games(savedPost)<=days(start,end)){counted=savedPost;source='Manual month correction';}
  else if(whole&&savedPost&&games(savedPost)<=days(start,end)&&!duplicates.length&&!conflicts.length&&fields.every(k=>savedPost[k]>=dated[k])){
    counted=savedPost;source=same(savedPost,dated)?'Dated + month agree':'Saved month total (undated results included)';
  }else if(whole&&savedPost&&!same(savedPost,dated))warning='Saved month differs; using distinct dated outcomes.';
  if(conflicts.length)warning+=(warning?' ':'')+'Conflicting dates excluded until corrected.';
  if(duplicates.length)warning+=(warning?' ':'')+'Repeated dated results counted once.';
  return {month,dated,saved,counted,source,conflicts,duplicates,diaryDays,warning};
}
function postRows(state,start,end,allowPartial=false){
  const dates=montyDatedResults(state);
  return months(start,end).map(m=>postMonth(state,m,dates,end,allowPartial&&m===end.slice(0,7)));
}
export function montyYearRecord(state,year){
  year=Number(year);if(year===2025)return cleanRecord(MONTY_HISTORY_BASELINE);if(year<2025)return cleanRecord();
  const today=v2.isoToday(),y=String(year);if(y>today.slice(0,4))return cleanRecord();
  const start=year===2026?CUTOFF:y+'-01-01',end=y<today.slice(0,4)?y+'-12-31':today;
  const baseline=year===2026?MONTY_2026_BASELINE:cleanRecord();
  return end<start?cleanRecord(baseline):add(baseline,...postRows(state,start,end,true).map(r=>r.counted));
}
export function montyOverallRecord(state){
  const years=[];for(let y=2025;y<=Number(v2.isoToday().slice(0,4));y++)years.push(montyYearRecord(state,y));
  return add(...years);
}
export function montyMonthRecord(state,month){
  if(month<'2026-08')return cleanRecord(state?.monthlyReviews?.[month]?.versusTotals?.['monty-dc']);
  const today=v2.isoToday();if(month>today.slice(0,7))return cleanRecord();
  const row=postMonth(state,month,montyDatedResults(state),month===today.slice(0,7)?today:endMonth(month),true);
  return month==='2026-08'?add(AUGUST_BASE,row.counted):row.counted;
}
export function reconcileMontyYears(state){
  state.tideCounters||={};state.tideCounters.montyYears||={};const years=state.tideCounters.montyYears,stamp=nowIso();delete years[2024];
  for(let y=2025;y<=Number(v2.isoToday().slice(0,4));y++){const r=montyYearRecord(state,y);if(!years[y]||!same(years[y],r))years[y]={...r,updatedAt:stamp};}
  const all=montyOverallRecord(state);if(!state.tideCounters.montyOverall||!same(state.tideCounters.montyOverall,all))state.tideCounters.montyOverall={...all,updatedAt:stamp};
  return years;
}
export function montyMigrationAudit(state){
  const today=v2.isoToday(),through=today<AUDIT_END?today:AUDIT_END;
  const rows=through<CUTOFF?[]:postRows(state,CUTOFF,through,today<=AUDIT_END);
  const dated=add(...rows.map(r=>r.dated)),counted=add(...rows.map(r=>r.counted)),year=add(MONTY_2026_BASELINE,counted),overall=add(MONTY_HISTORY_BASELINE,year);
  return {rows,dated,counted,year,overall,matched:rows.every(r=>same(r.dated,r.counted)&&!r.conflicts.length&&!r.warning),through};
}
export function montyPerformance(state,date=v2.isoToday()){
  const year=Number(date.slice(0,4)),month=date.slice(0,7),all=montyOverallRecord(state),n=Math.max(1,(year-2025)*12+Number(month.slice(5)));
  const rate=r=>{const g=games(r);if(!g)return {leader:null,rate:null,you:null,monty:null,games:0};
    const you=r.wins/g*100,monty=r.losses/g*100;
    return {leader:r.wins===r.losses?'Tied':r.wins>r.losses?'You':'Monty',rate:Math.max(you,monty),you,monty,games:g};};
  return {months:n,averageYou:all.wins/n,averageMonty:all.losses/n,all:rate(all),year:rate(montyYearRecord(state,year)),month:rate(montyMonthRecord(state,month))};
}

export function ensureSimpleCounters(state){
  if(!state||typeof state!=='object') return state;
  state.settings||={};state.settings.migrations||={};state.tideCounters||={};state.monthlyReviews||={};
  if(!state.settings.migrations[MIGRATION]){
    if(!Number(state.tideCounters.dailyChallenge?.current)||Number(state.tideCounters.dailyChallenge.current)<INITIAL_DC)state.tideCounters.dailyChallenge={current:INITIAL_DC,longest:INITIAL_DC,updatedAt:nowIso()};
    if(!state.tideCounters.montyOverall||(!Number(state.tideCounters.montyOverall.wins)&&!Number(state.tideCounters.montyOverall.losses)))state.tideCounters.montyOverall={...INITIAL_MONTY_OVERALL,updatedAt:'2026-08-23T22:00:00.000Z'};
    state.tideCounters.montyYears={...(state.tideCounters.montyYears||{}),[INITIAL_MONTY_YEAR.year]:{wins:INITIAL_MONTY_YEAR.wins,losses:INITIAL_MONTY_YEAR.losses,updatedAt:nowIso()}};
    const review=state.monthlyReviews[INITIAL_MONTY_MONTH.month]||{};
    if(!review.versusTotals?.['monty-dc']||games(review.versusTotals['monty-dc'])===0)state.monthlyReviews[INITIAL_MONTY_MONTH.month]={...review,versusTotals:{...(review.versusTotals||{}),'monty-dc':{wins:0,losses:3,ties:0}},updatedAt:nowIso()};
    state.occurrences=(state.occurrences||[]).filter(row=>!(row.trackerId==='monty-dc'&&row.result==='tie'));
    state.settings.migrations[MIGRATION]=true;state.updatedAt=nowIso();
  }
  const dc=state.tideCounters.dailyChallenge||{};dc.current=Math.max(0,Number(dc.current)||0);dc.longest=Math.max(dc.current,Number(dc.longest)||0);state.tideCounters.dailyChallenge=dc;
  state.tideCounters.montyOverall={...state.tideCounters.montyOverall,...cleanRecord(state.tideCounters.montyOverall||INITIAL_MONTY_OVERALL)};state.tideCounters.montyYears||={};return state;
}

export function dailyChallengeCounter(state){ensureSimpleCounters(state);const dc=state.tideCounters.dailyChallenge;return{value:dc.current,longest:dc.longest,active:dc.current>0}}
export function incrementDailyChallenge(state){ensureSimpleCounters(state);const dc=state.tideCounters.dailyChallenge;dc.current+=1;dc.longest=Math.max(dc.longest,dc.current);dc.updatedAt=nowIso();state.updatedAt=dc.updatedAt;return dailyChallengeCounter(state)}
export function markDailyChallengePlayed(state){return incrementDailyChallenge(state)}
export function markDailyChallengeMissed(state){ensureSimpleCounters(state);const dc=state.tideCounters.dailyChallenge;dc.current=0;dc.updatedAt=nowIso();state.updatedAt=dc.updatedAt;return dailyChallengeCounter(state)}
export function setDailyChallengeStreak(state,value){ensureSimpleCounters(state);const dc=state.tideCounters.dailyChallenge;dc.current=Math.max(0,Number(value)||0);dc.longest=Math.max(dc.longest,dc.current);dc.updatedAt=nowIso();state.updatedAt=dc.updatedAt;return dailyChallengeCounter(state)}
export function dailyChallengeStreaks(state){const c=dailyChallengeCounter(state);return{current:c.value,longest:c.longest,currentStart:null,longestStart:null,longestEnd:null,active:c.active,lastCompleted:null}}

function monthRecord(state,month){ensureSimpleCounters(state);return montyMonthRecord(state,month)}
function yearRecord(state,year){ensureSimpleCounters(state);return montyYearRecord(state,year)}
export function montyRecord(state,scope={}){ensureSimpleCounters(state);if(scope.month)return monthRecord(state,scope.month);if(scope.year)return yearRecord(state,Number(scope.year));return montyOverallRecord(state)}
export function setMonthlyMontyBaseline(state,month,{wins=0,losses=0}={}){
  ensureSimpleCounters(state);const review=state.monthlyReviews[month]||{},record=cleanRecord({wins,losses}),today=v2.isoToday();
  if(month>today.slice(0,7)||month<'2026-08')throw Error('Only months in the new tracking period can be corrected.');
  if(month==='2026-08'&&record.losses<3)throw Error('August includes three confirmed losses before August 24.');
  if(games(record)>days(month+'-01',month===today.slice(0,7)?today:endMonth(month)))throw Error('A month cannot have more results than elapsed days.');
  state.monthlyReviews[month]={...review,montyMonthCorrection:true,versusTotals:{...(review.versusTotals||{}),'monty-dc':record},updatedAt:nowIso()};reconcileMontyYears(state);state.updatedAt=nowIso();return monthRecord(state,month);
}
export function setMontyOverall(state,{wins=0,losses=0}={}){
  ensureSimpleCounters(state);const computed=montyOverallRecord(state);
  if(!same(computed,cleanRecord({wins,losses})))throw Error('All-time is calculated from the yearly baselines and saved monthly/daily results. Correct the affected month instead.');
  reconcileMontyYears(state);return computed;
}
export function recordMontyResult(state,result,{date=null,month=null,year=null}={}){
  ensureSimpleCounters(state);if(!['win','loss'].includes(result))throw Error('Monty result must be win or loss.');
  const today=v2.isoToday(),day=date||(month&&month!==today.slice(0,7)?(month==='2026-08'?CUTOFF:month+'-01'):today);
  if(!valid(day)||day<CUTOFF||day>today)throw Error('Choose a played date on or after August 24, 2026, no later than today.');
  const key=day.slice(0,7),y=Number(day.slice(0,4));
  if((month&&month!==key)||(year&&Number(year)!==y))throw Error('Monty date and period do not match.');
  const old=montyDatedResults(state).get(day),review=state.monthlyReviews[key]||{},m=monthRecord(state,key);
  if(old?.source==='manual'&&old.result===result&&!old.conflict)return {month:m,year:yearRecord(state,y),overall:montyRecord(state)};
  if(old?.result&&old.result!==result){const k=old.result==='win'?'wins':'losses';m[k]=Math.max(0,m[k]-1);}
  if(old?.result!==result)m[result==='win'?'wins':'losses']++;
  state.occurrences||=[];
  const latest=Math.max(0,...state.occurrences.filter(r=>r.trackerId==='monty-dc'&&r.date===day).map(r=>Date.parse(r.createdAt)||0));
  const stamp=new Date(Math.max(Date.now(),latest+1)).toISOString();
  state.occurrences.push({id:'monty-v2:'+(globalThis.crypto?.randomUUID?.()||stamp+':'+Math.random()),trackerId:'monty-dc',date:day,count:1,result,source:'manual',logType:'monty-authoritative-v2',snippet:'Daily Challenge vs Monty: '+result.toUpperCase(),createdAt:stamp});
  state.monthlyReviews[key]={...review,versusTotals:{...(review.versusTotals||{}),'monty-dc':m},updatedAt:stamp};
  reconcileMontyYears(state);state.updatedAt=stamp;return {month:monthRecord(state,key),year:yearRecord(state,y),overall:montyRecord(state)};
}
export function setDailyChallengeLog(state,{versus='none'}={}){if(versus==='win'||versus==='loss')return recordMontyResult(state,versus);return null}
export function dailyChallengeLogForDate(){return{status:null,versus:'none',myScore:null,opponentScore:null}}
export function montyBreakdown(state,{year=null}={}){ensureSimpleCounters(state);return Object.keys(state.monthlyReviews||{}).sort().filter(month=>!year||month.startsWith(`${year}-`)).map(month=>({month,...monthRecord(state,month)})).filter(row=>row.wins||row.losses)}

function questionScope(question){const lower=String(question||'').toLowerCase(),today=v2.isoToday(),currentYear=Number(today.slice(0,4));if(/\bthis month\b/.test(lower))return{month:today.slice(0,7)};const mi=v2.MONTHS.findIndex(m=>lower.includes(m.toLowerCase())),explicitYear=Number(lower.match(/\b(20\d{2})\b/)?.[1]||0)||null;if(mi>=0){const y=explicitYear||currentYear;return{month:`${y}-${String(mi+1).padStart(2,'0')}`}}if(/\bthis year\b/.test(lower))return{year:currentYear};if(/\blast year\b/.test(lower))return{year:currentYear-1};if(explicitYear)return{year:explicitYear};return{}}
export function askTide(state,question){
  const q=String(question||'').trim(),lower=q.toLowerCase();
  if(/daily challenge/.test(lower)&&/streak/.test(lower)&&!/monty/.test(lower)){const c=dailyChallengeCounter(state);return{type:'count',primary:String(c.value),detail:'Current GeoGuessr Daily Challenge streak.'}}
  if(/monty/.test(lower)&&/(record|wins?|loss(?:es)?|versus|\bvs\b)/.test(lower)){const scope=questionScope(q),record=montyRecord(state,scope),where=scope.month?v2.monthLabel(scope.month):scope.year?String(scope.year):'all time';if(/how many wins|wins have i|number of wins/.test(lower))return{type:'count',primary:String(record.wins),detail:`Wins versus Monty ${where}.`};if(/how many losses|losses have i|number of losses/.test(lower))return{type:'count',primary:String(record.losses),detail:`Losses versus Monty ${where}.`};return{type:'record',primary:`${record.wins}-${record.losses}`,detail:`Daily Challenge record versus Monty ${where}.`}}
  return v2.askTide(state,q);
}
