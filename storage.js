import { freshState } from './engine.js';

const LOCAL_KEY='tide_state_v1';
const OUTBOX_KEY='tide_shared_outbox_v1';
const DRAFT_PREFIX='tide_draft:';
const DC_RECOVERY='dc-119-persistence-recovery-v1';
const nativeSetItem=typeof Storage!=='undefined'?Storage.prototype.setItem:null;
const nativeRemoveItem=typeof Storage!=='undefined'?Storage.prototype.removeItem:null;
let syncTimer=null;
let syncPromise=null;

function rowStamp(row){return String(row?.updatedAt||row?.createdAt||'');}
function detectedOccurrenceKey(x){return `detected:${x.trackerId}:${x.date}:${x.snippet||''}:${x.result||''}:${x.value??''}`;}
function normalOccurrenceKey(x){return x.id||`${x.trackerId}:${x.date}:${x.snippet}:${x.result||''}:${x.value??''}`;}
function normalizeOccurrences(rows=[]){
  const out=new Map();
  for(const row of rows){
    const key=row?.source==='detected'?detectedOccurrenceKey(row):normalOccurrenceKey(row),old=out.get(key);
    if(!old||rowStamp(row)>=rowStamp(old))out.set(key,row);
  }
  return [...out.values()];
}
function migrate(input){
  const base=freshState();
  const s=input&&typeof input==='object'?input:{};
  return {
    ...base,...s,
    entries:s.entries||{},monthlyReviews:s.monthlyReviews||{},yearlyReviews:s.yearlyReviews||{},
    occurrences:normalizeOccurrences(Array.isArray(s.occurrences)?s.occurrences:[]),trackerOverrides:s.trackerOverrides||{},
    musicCache:s.musicCache||{},rawImports:Array.isArray(s.rawImports)?s.rawImports:[],tideCounters:s.tideCounters||{},
    yearRankings:s.yearRankings||null,
    calendarEvents:s.calendarEvents&&typeof s.calendarEvents==='object'?s.calendarEvents:{},
    favoriteDays:s.favoriteDays&&typeof s.favoriteDays==='object'?s.favoriteDays:{},
    healthActivity:{...(s.healthActivity||{}),days:s.healthActivity?.days||{}},
    finances:{...(s.finances||{}),accounts:s.finances?.accounts||{},transactions:s.finances?.transactions||{},recurring:s.finances?.recurring||{},manualEvents:s.finances?.manualEvents||{}},
    settings:{...base.settings,...(s.settings||{}),migrations:{...(base.settings?.migrations||{}),...(s.settings?.migrations||{})}},
  };
}

function rawSet(key,value){
  if(nativeSetItem)nativeSetItem.call(localStorage,key,value);
  else localStorage.setItem(key,value);
}
function rawRemove(key){
  if(nativeRemoveItem)nativeRemoveItem.call(localStorage,key);
  else localStorage.removeItem(key);
}
function rawWriteLocal(state){rawSet(LOCAL_KEY,JSON.stringify(migrate(state)));}
function readLocalRaw(){
  try{const raw=localStorage.getItem(LOCAL_KEY);return raw?migrate(JSON.parse(raw)):freshState();}
  catch{return freshState();}
}
function envelopeId(){return crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;}
function readOutbox(){
  try{
    const raw=localStorage.getItem(OUTBOX_KEY);if(!raw)return null;
    const parsed=JSON.parse(raw);
    if(parsed?.stateRef==='local'){
      // The latest local state is already the durable payload. Do not keep a
      // second multi-megabyte copy in the 5 MB browser localStorage quota.
      const latest=localStorage.getItem(LOCAL_KEY);
      return latest?{...parsed,state:migrate(JSON.parse(latest))}:null;
    }
    // Read older full-state outboxes until they can be migrated safely.
    if(parsed?.state)return {...parsed,state:migrate(parsed.state)};
    return {id:`legacy-${String(parsed?.updatedAt||Date.now())}`,queuedAt:new Date().toISOString(),state:migrate(parsed)};
  }catch{return null;}
}
function queueState(){
  // Atomic order: saveLocal writes the complete state FIRST, then marks it
  // pending via this compact pointer. The envelope ID prevents losing edits
  // queued during an in-flight cloud request.
  const envelope={id:envelopeId(),queuedAt:new Date().toISOString(),stateRef:'local'};
  rawSet(OUTBOX_KEY,JSON.stringify(envelope));
  return envelope;
}
function compactLegacyOutbox(){
  try{
    const stored=localStorage.getItem(OUTBOX_KEY);
    if(!stored)return;
    const old=JSON.parse(stored);
    if(old?.stateRef==='local')return;
    const pending=old?.state?old.state:old;
    const local=readLocalRaw(),saved=migrate(pending);
    // Most legacy queues are byte-for-byte duplicates of the already saved
    // local state. Replace that oversized queue immediately, without needing
    // extra free space to rewrite localStorage first.
    if(JSON.stringify(local)===JSON.stringify(saved)){
      queueState();
      return;
    }
    // If the pending queue contains unique edits, merge into the local copy
    // FIRST; only replace the old queue once that durable write succeeds.
    const merged=mergeStates(local,saved);
    rawWriteLocal(merged);
    queueState();
  }catch{
    // Never discard a legacy queue if copying it into local state fails.
    // The old payload remains available for cloud retry/recovery.
  }
}
function clearEnvelope(id){
  const current=readOutbox();
  if(current?.id===id)rawRemove(OUTBOX_KEY);
}

function newer(a,b){
  if(!a)return b;if(!b)return a;
  return rowStamp(b)>rowStamp(a)?b:a;
}
// Confirmed diary revisions are ordered by the server, not device clocks.
function diaryWinner(a,b){
  if(!a)return b;if(!b)return a;
  const ar=Number(a.cloudRevision||0),br=Number(b.cloudRevision||0);
  if(ar||br){if(ar!==br)return br>ar?b:a;}
  if(Boolean(a.cloudDiaryRow)!==Boolean(b.cloudDiaryRow))return b.cloudDiaryRow?b:a;
  return newer(a,b);
}
function mergeDiaryEntries(local={},remote={}){
  const out={...local};
  for(const [date,row] of Object.entries(remote||{}))out[date]=diaryWinner(out[date],row);
  return out;
}
function mergeMapByTime(local={},remote={}){
  const out={...local};
  for(const [key,value] of Object.entries(remote||{}))out[key]=newer(out[key],value);
  return out;
}
function mergeCounters(local={},remote={}){
  const out={...remote,...local};
  out.dailyChallenge=newer(remote.dailyChallenge,local.dailyChallenge)||local.dailyChallenge||remote.dailyChallenge;
  out.montyOverall=newer(remote.montyOverall,local.montyOverall)||local.montyOverall||remote.montyOverall;
  out.geoguessr10k=newer(remote.geoguessr10k,local.geoguessr10k)||local.geoguessr10k||remote.geoguessr10k;
  const years={...(remote.montyYears||{})};
  for(const [year,value] of Object.entries(local.montyYears||{}))years[year]=newer(years[year],value);
  out.montyYears=years;
  out.authoritativeTrackerTotals=mergeMapByTime(remote.authoritativeTrackerTotals||{},local.authoritativeTrackerTotals||{});
  return out;
}
function mergeOccurrences(localRows=[],remoteRows=[],localEntries={},remoteEntries={}){
  const out=new Map();
  for(const x of [...remoteRows,...localRows]){
    if(x?.source==='detected')continue;
    const key=normalOccurrenceKey(x);out.set(key,newer(out.get(key),x));
  }
  const dates=new Set([...remoteRows,...localRows].filter(x=>x?.source==='detected'&&x.date).map(x=>x.date));
  for(const date of dates){
    const le=localEntries?.[date],re=remoteEntries?.[date];
    const ls=String(le?.updatedAt||''),rs=String(re?.updatedAt||'');
    let rows;
    if(le||re)rows=re&&diaryWinner(le,re)===re?remoteRows:localRows;
    else rows=[...remoteRows,...localRows];
    for(const x of rows){
      if(x?.source!=='detected'||x.date!==date)continue;
      const key=detectedOccurrenceKey(x);out.set(key,newer(out.get(key),x));
    }
  }
  return [...out.values()];
}
export function mergeStates(local,remote){
  if(!remote)return migrate(local);
  if(!local)return migrate(remote);
  const l=migrate(local),r=migrate(remote),out=migrate({...r,...l});
  out.entries=mergeDiaryEntries(l.entries,r.entries);
  out.monthlyReviews=mergeMapByTime(l.monthlyReviews,r.monthlyReviews);
  out.yearlyReviews=mergeMapByTime(l.yearlyReviews,r.yearlyReviews);
  out.occurrences=mergeOccurrences(l.occurrences,r.occurrences,l.entries,r.entries);
  out.trackerOverrides={...(r.trackerOverrides||{}),...(l.trackerOverrides||{})};
  out.musicCache={...(r.musicCache||{}),...(l.musicCache||{})};
  const imports=new Map();for(const x of [...(r.rawImports||[]),...(l.rawImports||[])])imports.set(x.id||`${x.importedAt}:${x.characters}`,x);out.rawImports=[...imports.values()];
  out.tideCounters=mergeCounters(l.tideCounters,r.tideCounters);
  out.yearRankings=newer(r.yearRankings,l.yearRankings)||l.yearRankings||r.yearRankings||null;
  // Each calendar event has its own timestamp/tombstone; never resurrect a deleted event.
  out.calendarEvents=mergeMapByTime(l.calendarEvents,r.calendarEvents);
  out.favoriteDays=mergeMapByTime(l.favoriteDays,r.favoriteDays);
  const healthDays=mergeMapByTime(l.healthActivity?.days,r.healthActivity?.days);
  const healthMeta=newer(l.healthActivity,r.healthActivity)||l.healthActivity||r.healthActivity||{};
  out.healthActivity={...healthMeta,days:healthDays};
  const financeMeta=newer(l.finances,r.finances)||l.finances||r.finances||{};
  out.finances={...financeMeta,accounts:mergeMapByTime(l.finances?.accounts,r.finances?.accounts),transactions:mergeMapByTime(l.finances?.transactions,r.finances?.transactions),recurring:mergeMapByTime(l.finances?.recurring,r.finances?.recurring),manualEvents:mergeMapByTime(l.finances?.manualEvents,r.finances?.manualEvents)};
  out.settings={...(r.settings||{}),...(l.settings||{}),migrations:{...(r.settings?.migrations||{}),...(l.settings?.migrations||{})}};
  out.updatedAt=new Date().toISOString();
  return out;
}

export function loadLocal(){
  const local=readLocalRaw(),pending=readOutbox();
  // The pointer references precisely this local copy. Re-merging it with
  // itself needlessly rebuilds large historical Health/Finance records.
  return pending?.stateRef==='local'?local:pending?.state?mergeStates(local,pending.state):local;
}
// Compare each independent diary date, not the globally newest timestamp.
export function hasNewerDiaryEntries(candidate,baseline){
  const existing=baseline?.entries||{};
  return Object.entries(candidate?.entries||{}).some(([date,row])=>row&&(!existing[date]||diaryWinner(existing[date],row)===row&&(rowStamp(row)!==rowStamp(existing[date])||row.text!==existing[date].text||row.cloudRevision!==existing[date].cloudRevision)));
}
export function diaryEntryMatches(state,{date,text}={}){
  const row=state?.entries?.[date];
  return Boolean(row&&typeof row.text==='string'&&row.text===String(text??'').trim());
}
// Cloud reads must not enqueue another write. Keep genuine unsaved drafts.
export function applyCloudSnapshot(remote){
  const before=loadLocal();
  if(!remote)return before;
  const merged=mergeStates(before,remote);
  rawWriteLocal(merged);
  let pendingDate=null;
  try{pendingDate=JSON.parse(localStorage.getItem('tide_pending_cloud_save_v2')||'null')?.date;}catch{}
  for(const [date,row] of Object.entries(merged.entries||{})){
    const prior=before.entries?.[date];
    if(date===pendingDate||row===prior||diaryWinner(prior,row)!==row)continue;
    const draft=loadDraft(date);
    if(draft!==null&&(draft.trim()===String(row?.text??'').trim()||(!row?.autoMorningTemplate&&draft.trim()===String(prior?.text??'').trim())))clearDraft(date);
  }
  return merged;
}
export function saveLocal(state){
  state=migrate(state);state.updatedAt=new Date().toISOString();
  localStorage.setItem(LOCAL_KEY,JSON.stringify(state));
  return state;
}
export function saveDraft(date,text){localStorage.setItem(`${DRAFT_PREFIX}${date}`,String(text||''));}
export function loadDraft(date){return localStorage.getItem(`${DRAFT_PREFIX}${date}`);}
export function clearDraft(date){localStorage.removeItem(`${DRAFT_PREFIX}${date}`);}
export function exportState(state){return new Blob([JSON.stringify(state,null,2)],{type:'application/json'});}
export function importStateObject(obj){return migrate(obj);}

async function jsonFetch(url,options={}){
  const response=await fetch(url,{credentials:'same-origin',headers:{'content-type':'application/json',...(options.headers||{})},...options});
  let body={};try{body=await response.json();}catch{}
  if(!response.ok){const error=new Error(body.error||`Request failed (${response.status})`);error.status=response.status;error.code=body.code||'';error.retryAt=body.retryAt||null;throw error;}
  return body;
}

async function pushEnvelope(envelope){
  // Cloudflare can briefly respond with 502/503/504 while a deployment or
  // gateway is recovering. Retry the exact queued snapshot without discarding
  // the durable local outbox. Never retry auth or daily-quota rejections.
  const payload=JSON.stringify({state:envelope.state});
  let response;
  for(let attempt=0;attempt<3;attempt++){
    try{
      response=await fetch('/api/tide/state',{
        method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},
        body:payload,
      });
    }catch(error){
      if(attempt===2)throw error;
      await new Promise(resolve=>setTimeout(resolve,600*2**attempt));
      continue;
    }
    if([502,503,504].includes(response.status)&&attempt<2){
      await new Promise(resolve=>setTimeout(resolve,600*2**attempt));
      continue;
    }
    break;
  }
  let body={};try{body=await response.json();}catch{}
  if(!response.ok)throw new Error(body.error||`Shared sync failed (${response.status})`);
  if(body.ok!==true||!body.state?.entries||!body.etag)throw new Error('Shared storage returned no verified save receipt.');
  const latest=loadLocal();
  const remoteDiaryChanged=hasNewerDiaryEntries(body.state,latest);
  const confirmed=applyCloudSnapshot(body.state);
  clearEnvelope(envelope.id);
  // POST replies can also contain changes from another device. Publish them
  // now; a later GET would see the already-merged local copy and miss them.
  if(remoteDiaryChanged&&typeof document!=='undefined'){
    document.dispatchEvent(new CustomEvent('tide:cloud-diary-updated',{detail:{state:confirmed}}));
  }
  return {...body,ok:body.ok!==false,state:confirmed};
}

export async function flushSharedSync(){
  if(syncPromise)return syncPromise;
  syncPromise=(async()=>{
    let last=null;
    while(true){
      const envelope=readOutbox();
      if(!envelope)return last;
      last=await pushEnvelope(envelope);
    }
  })();
  try{return await syncPromise;}
  finally{syncPromise=null;}
}
function scheduleSharedSync({immediate=false}={}){
  if(typeof window==='undefined'||!readOutbox())return;
  clearTimeout(syncTimer);
  syncTimer=setTimeout(()=>{void flushSharedSync().catch(()=>{});},immediate?0:120);
}

// Every T.I.D.E. state write is synchronously copied to a durable outbox before any reload/navigation can interrupt networking.
if(typeof window!=='undefined'&&nativeSetItem&&!window.__tideSharedStoragePatched){
  window.__tideSharedStoragePatched=true;
  Storage.prototype.setItem=function(key,value){
    nativeSetItem.call(this,key,value);
    if(this===localStorage&&key===LOCAL_KEY){
      try{queueState(JSON.parse(value));scheduleSharedSync();}catch{}
    }
  };
  compactLegacyOutbox();
  if(readOutbox())scheduleSharedSync({immediate:true});
}

function recoverDailyChallenge119(){
  try{
    const state=readLocalRaw();
    state.settings||={};state.settings.migrations||={};
    if(state.settings.migrations[DC_RECOVERY])return;
    const dc=state?.tideCounters?.dailyChallenge;
    const current=Number(dc?.current);
    if(current===118){
      const stamp=new Date().toISOString();
      state.tideCounters||={};
      state.tideCounters.dailyChallenge={
        ...(dc||{}),current:119,longest:Math.max(119,Number(dc?.longest)||0),lastCounted:'2026-08-23',
        longestEnd:Number(dc?.longest)>=119?(dc?.longestEnd||'2026-08-23'):'2026-08-23',updatedAt:stamp,
      };
      state.settings.migrations[DC_RECOVERY]=true;
      state.updatedAt=stamp;
      localStorage.setItem(LOCAL_KEY,JSON.stringify(state));
    }else if(current>=119){
      state.settings.migrations[DC_RECOVERY]=true;
      state.updatedAt=new Date().toISOString();
      localStorage.setItem(LOCAL_KEY,JSON.stringify(state));
    }
  }catch{}
}
if(typeof window!=='undefined')recoverDailyChallenge119();

export async function cloudStatus(){try{return await jsonFetch('/api/auth/status',{method:'GET',headers:{},cache:'no-store'});}catch{return {configured:false,authenticated:false,offline:true};}}
export async function cloudLogin(password){
  const result=await jsonFetch('/api/auth/login',{method:'POST',body:JSON.stringify({password})});
  const pulled=await jsonFetch('/api/tide/state',{method:'GET',headers:{}});
  const merged=mergeStates(loadLocal(),pulled.state);
  rawWriteLocal(merged);
  queueState(merged);
  await flushSharedSync();
  return result;
}
export async function cloudLogout(){return jsonFetch('/api/auth/logout',{method:'POST',body:'{}'});}
// Independent authenticated per-day sync, without waiting on the full history.
export async function cloudReadDay(date){
  const result=await jsonFetch('/api/tide/state?diary='+encodeURIComponent(date),{method:'GET',headers:{},cache:'no-store'});
  if(result.ok!==true||result.date!==date||!Object.prototype.hasOwnProperty.call(result,'entry'))throw new Error('Invalid diary read receipt.');
  return result;
}
export async function cloudWriteDay(pending){
  const result=await jsonFetch('/api/tide/state?diary='+encodeURIComponent(pending.date),{method:'POST',cache:'no-store',body:JSON.stringify(pending)});
  if(result.ok!==true||result.date!==pending.date||result.entry?.text!==String(pending.text??'').trim()||!result.etag)throw new Error('Shared diary did not confirm the exact text.');
  return result;
}
export function saveLocalDiary(state){rawWriteLocal(state);return state;}
export function isDiaryContinuation(shorter,longer){
  const a=String(shorter??'').trim(),b=String(longer??'').trim();
  return Boolean(a&&b.length>a.length&&b.startsWith(a)&&(/^[,\s]/.test(b.slice(a.length))||a.endsWith(',')));
}
export function applyDayReceipt(receipt,{confirmed=false}={}){
  const {date,entry,occurrences}=receipt;
  const local=loadLocal(),old=local.entries?.[date];
  if(!entry)return null;
  if(!confirmed&&Number(old?.cloudRevision||0)>Number(entry.cloudRevision||0)&&receipt.source==='day-row')return null;
  const accept=confirmed||receipt.source==='day-row'&&(old?.text!==entry.text||old?.cloudRevision!==entry.cloudRevision)||!old||rowStamp(entry)>rowStamp(old)||isDiaryContinuation(old?.text,entry.text);
  const sameText=old?.text===entry.text;
  if(!accept&&!sameText)return null;
  if(accept){
    local.entries[date]=entry;
    local.occurrences=[...local.occurrences.filter(x=>!(x.date===date&&x.source==='detected')),...(occurrences||[])];
    try{rawWriteLocal(local);}catch(error){if(error?.name!=='QuotaExceededError')throw error;}
  }
  const draft=loadDraft(date),trimmed=String(draft??'').trim();
  // Keep genuinely divergent drafts. A prefix already present in the newer
  // shared entry contains no unique text and cannot mask the full entry.
  const redundant=draft!==null&&(trimmed===entry.text||(!entry.autoMorningTemplate&&(trimmed===String(old?.text??'').trim()||isDiaryContinuation(trimmed,entry.text))));
  if(redundant)clearDraft(date);
  return accept||redundant?local:null;
}
export async function cloudPull({flush=true}={}){
  // Background readers must never wait on a failed upload.
  if(flush&&readOutbox())await flushSharedSync();
  const result=await jsonFetch('/api/tide/state',{method:'GET',headers:{},cache:'no-store'});
  if(!Object.prototype.hasOwnProperty.call(result,'state')||(result.state!==null&&(!result.state?.entries||!result.etag)))throw new Error('Shared storage returned no valid diary snapshot.');
  return result;
}
export async function cloudPush(state,etag=null){
  const next=migrate(state);next.updatedAt=String(next.updatedAt||new Date().toISOString());
  rawWriteLocal(next);
  queueState(next);
  return await flushSharedSync();
}
