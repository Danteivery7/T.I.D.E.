import {mutateCloud} from './state.js';
import {saveEntry} from './diary.js';
const retired=new Set(['mors-mutual','google-car','apartment-collisions','collision-count']);
const textOf=row=>String(row?.text??'').trim();
const stamp=row=>String(row?.updatedAt||'');
export function dayReceipt(state,date,etag){return {ok:true,date,entry:state?.entries?.[date]||null,etag,occurrences:(state?.occurrences||[]).filter(x=>x.date===date&&x.source==='detected')};}
export class DiaryConflict extends Error{constructor(){super('This day has a different cloud edit. Your local text is preserved; review the shared copy before saving again.');}}
export async function writeDiaryDay(env,{date,text,baseStamp='',baseText='',localStamp='',operationId=''}){
 const wanted=String(text).trim();
 const saved=await mutateCloud(env,current=>{
  const old=current?.entries?.[date],previous=textOf(old);
  if(old&&previous===wanted)return current;
  if(old?.cloudOperationId&&old.cloudOperationId===operationId)throw new DiaryConflict();
  const extendsCloud=previous&&wanted.startsWith(previous)&&/^[,\s]/.test(wanted.slice(previous.length));
  if(old&&stamp(old)>String(baseStamp||'')&&previous!==String(baseText??'').trim()&&!extendsCloud)throw new DiaryConflict();
  const next=structuredClone(current||{version:1,entries:{},occurrences:[],settings:{},monthlyReviews:{},yearlyReviews:{}});
  const entry=saveEntry(next,date,wanted);
  const max=Math.max(Date.now(),Number.isFinite(Date.parse(stamp(old)))?Date.parse(stamp(old))+1:0,Number.isFinite(Date.parse(localStamp))?Date.parse(localStamp)+1:0);
  entry.updatedAt=new Date(max).toISOString();entry.cloudOperationId=operationId;
  if(date>='2026-11-19')next.occurrences=next.occurrences.filter(x=>!(x.date===date&&x.source==='detected'&&retired.has(x.trackerId)));
  next.updatedAt=entry.updatedAt;return next;
 });
 return dayReceipt(saved.state,date,saved.etag);
}
