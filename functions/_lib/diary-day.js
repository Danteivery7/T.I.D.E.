import {readCloud} from './state.js';
import {saveEntry} from './diary.js';
export const MORNING_TEMPLATE='Woke up, got up, got dressed, edited,';
export function easternTomorrow(now=new Date()){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
 const get=type=>Number(parts.find(x=>x.type===type).value);
 return new Date(Date.UTC(get('year'),get('month')-1,get('day')+1)).toISOString().slice(0,10);
}
export async function prepareTomorrowDiary(env,now=new Date()){
 const date=easternTomorrow(now);
 const receipt=await writeDiaryDay(env,{date,text:MORNING_TEMPLATE,operationId:'morning-template:'+date,createOnly:true});
 return {ok:true,date,created:receipt.created===true};
}
const retired=new Set(['mors-mutual','google-car','apartment-collisions','collision-count']);
const initialized=new WeakMap();
const textOf=row=>String(row?.text??'').trim();
const stamp=row=>String(row?.updatedAt||'');
async function ensureDays(env){
 const db=env.TIDE_DB;
 let ready=initialized.get(db);
 if(!ready){ready=db.prepare('CREATE TABLE IF NOT EXISTS tide_diary_days (date TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL)').run().catch(e=>{initialized.delete(db);throw e;});initialized.set(db,ready);}
 await ready;
}
async function getDayRow(env,date){
 await ensureDays(env);
 const row=await env.TIDE_DB.prepare('SELECT revision,payload FROM tide_diary_days WHERE date=?1').bind(date).first();
 return row?{revision:Number(row.revision),...JSON.parse(row.payload)}:null;
}
function rowReceipt(date,row){return {ok:true,date,entry:{...row.entry,cloudDiaryRow:true,cloudRevision:row.revision},occurrences:row.occurrences||[],etag:'day:'+row.revision,source:'day-row'};}
export function dayReceipt(state,date,etag){return {ok:true,date,entry:state?.entries?.[date]||null,etag,occurrences:(state?.occurrences||[]).filter(x=>x.date===date&&x.source==='detected'),source:'legacy'};}
export async function readDiaryDay(env,date){
 const row=await getDayRow(env,date);
 if(row)return rowReceipt(date,row);
 const legacy=await readCloud(env);
 return dayReceipt(legacy.state,date,legacy.etag);
}
// Old history stays in its original row. Dedicated diary rows take precedence
// for their dates, even when an old client uploads a stale full snapshot.
export async function readCloudWithDiary(env){
 const legacy=await readCloud(env);
 await ensureDays(env);
 const rows=(await env.TIDE_DB.prepare('SELECT date,revision,payload FROM tide_diary_days').all()).results||[];
 if(!rows.length)return legacy;
 const state=legacy.state||{version:1,entries:{},occurrences:[],settings:{},monthlyReviews:{},yearlyReviews:{}};
 const changed=new Set(rows.map(row=>row.date));
 state.entries||={};state.occurrences=(state.occurrences||[]).filter(x=>!(x.source==='detected'&&changed.has(x.date)));
 for(const row of rows){const data=JSON.parse(row.payload);state.entries[row.date]={...data.entry,cloudDiaryRow:true,cloudRevision:Number(row.revision)};state.occurrences.push(...(data.occurrences||[]));}
 return {...legacy,state,etag:legacy.etag||'day-rows'};
}
export class DiaryConflict extends Error{constructor(){super('This day has a different cloud edit. Your local text is preserved; review the shared copy before saving again.');}}
export async function writeDiaryDay(env,{date,text,baseStamp='',baseText='',localStamp='',operationId='',recover=false,append=false,baseRevisions=[],createOnly=false}){
 await ensureDays(env);
 for(let attempt=0;attempt<6;attempt++){
  const row=await getDayRow(env,date);
  if(createOnly&&row)return {...rowReceipt(date,row),created:false};
  let old=row?.entry,oldOccurrences=row?.occurrences||[],legacyUnavailable=false;
  if(!row){
   if(recover){
    // Explicit authenticated recovery must not even load the historical
    // snapshot. Its original contents stay untouched, including revisions.
    legacyUnavailable=true;
    const revisions=Array.isArray(baseRevisions)?baseRevisions.filter(x=>typeof x?.text==='string'&&typeof x?.savedAt==='string').slice(0,20):[];
    old=baseText?{text:String(baseText),updatedAt:baseStamp,revisions}:null;
   }else{
    const prior=await readDiaryDay(env,date);old=prior.entry;oldOccurrences=prior.occurrences||[];
    if(createOnly&&old)return {...prior,created:false};
   }
  }
  const previous=textOf(old),applied=new Set(row?.applied||[]);
  if(append&&applied.has(operationId))return rowReceipt(date,row);
  const suffix=String(text??'').trim();
  const wanted=append&&previous?previous.replace(/[,\s]+$/,'')+', '+suffix:suffix;
  if(!append&&old&&previous===wanted&&row&&!old.autoMorningTemplate)return rowReceipt(date,row);
  const extendsCloud=previous&&wanted.startsWith(previous)&&(/^[,\s]/.test(wanted.slice(previous.length))||previous.endsWith(','));
  const untouchedStarter=old?.autoMorningTemplate===true&&previous===MORNING_TEMPLATE;
  if(!append&&!untouchedStarter&&old&&previous!==wanted&&stamp(old)>String(baseStamp||'')&&previous!==String(baseText??'').trim()&&!extendsCloud)throw new DiaryConflict();
  const next={entries:old?{[date]:old}:{},occurrences:oldOccurrences};
  const entry=saveEntry(next,date,wanted);
  const max=Math.max(Date.now(),Number.isFinite(Date.parse(stamp(old)))?Date.parse(stamp(old))+1:0,Number.isFinite(Date.parse(localStamp))?Date.parse(localStamp)+1:0);
  entry.updatedAt=new Date(max).toISOString();entry.cloudOperationId=operationId;entry.cloudDiaryRow=true;
  if(createOnly)entry.autoMorningTemplate=true;
  if(date>='2026-11-19')next.occurrences=next.occurrences.filter(x=>!(x.date===date&&retired.has(x.trackerId)));
  if(append)applied.add(operationId);
  const data={entry,occurrences:next.occurrences,applied:[...applied].slice(-1000),legacyUnavailable};
  const payload=JSON.stringify(data),revision=(row?.revision||0)+1;
  const result=row
    ?await env.TIDE_DB.prepare('UPDATE tide_diary_days SET revision=?1,payload=?2 WHERE date=?3 AND revision=?4').bind(revision,payload,date,row.revision).run()
    :await env.TIDE_DB.prepare('INSERT OR IGNORE INTO tide_diary_days (date,revision,payload) VALUES (?1,?2,?3)').bind(date,revision,payload).run();
  if(Number(result?.meta?.changes||0)===1)return {...rowReceipt(date,{...data,revision}),...(createOnly?{created:true}:{})};
 }
 throw new Error('Shared diary changed too many times. Save again.');
}
