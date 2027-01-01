// Private machine-to-machine import. No credentials or owner data in source control.
import {json} from '../../_lib/auth.js';
import {mutateCloud,validState} from '../../_lib/state.js';
import {mergeHealthImport,normalizeHealthRow} from '../../../health-activity.js';
import {importFinances,normalizeFinanceTransaction} from '../../../finance-engine.js';

const MAX_BYTES=2_500_000;
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T12:00:00Z'))&&new Date(v+'T12:00:00Z').toISOString().slice(0,10)===v;
const safeId=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max&&!['__proto__','prototype','constructor'].includes(v);
const amount=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=1e9;
const todayET=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
class ImportError extends Error{constructor(message,status=422){super(message);this.status=status}}
const check=(ok,message,status)=>{if(!ok)throw new ImportError(message,status)};
const own=(obj,key)=>Object.prototype.hasOwnProperty.call(obj||{},key);
async function authorized(request,env){
 const secret=env?.TIDE_PRIVATE_SYNC_TOKEN;
 if(typeof secret!=='string'||secret.length<32||secret.length>300)return false;
 const match=(request.headers.get('authorization')||'').match(/^Bearer ([^\s]+)$/i);
 if(!match||match[1].length>300)return false;
 const enc=new TextEncoder(),[a,b]=await Promise.all([match[1],secret].map(s=>crypto.subtle.digest('SHA-256',enc.encode(s))));
 let diff=0;const aa=new Uint8Array(a),bb=new Uint8Array(b);for(let i=0;i<aa.length;i++)diff|=aa[i]^bb[i];
 return diff===0;
}
async function readLimited(request){
 const declared=Number(request.headers.get('content-length')||0);
 check(declared<=MAX_BYTES,'Upload exceeds size limit.',413);
 check(request.body,'Empty request.',400);
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});let n=0,raw='';
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>MAX_BYTES){await reader.cancel();throw new ImportError('Upload exceeds size limit.',413)}raw+=decoder.decode(value,{stream:true})}raw+=decoder.decode();return JSON.parse(raw)}
 catch(e){if(e instanceof ImportError)throw e;throw new ImportError('Invalid JSON.',400)}
 finally{reader.releaseLock()}
}
export function applyPrivateImport(current,payload,cutoff=todayET()){
 check(validState(current),'Initialize your private T.I.D.E. state first.',409);
 const state=structuredClone(current),now=new Date().toISOString();
 const health=payload?.format==='tide-health-daily-v1'?payload:payload?.format==='tide-private-bootstrap-v1'?payload.health:null;
 const finance=payload?.format==='tide-finance-private-v1'?payload:payload?.format==='tide-private-bootstrap-v1'?payload.finances:null;
 check(health||finance,'Unsupported T.I.D.E. import format.');
 const result={healthDays:0,transactions:0,accounts:0,creditScores:0,recurring:0,latestHealthDay:null,latestTransactionDay:null,latestCreditDay:null};
 if(health){
  check(health.format==='tide-health-daily-v1'&&Array.isArray(health.days)&&health.days.length>0&&health.days.length<=366,'Invalid daily Health export.');
  const seen=new Set();
  for(const row of health.days){
   check(day(row?.date)&&row.date<=cutoff&&!seen.has(row.date)&&normalizeHealthRow(row),'Invalid, duplicate or future Health day.');
   seen.add(row.date);
  }
  result.healthDays=mergeHealthImport(state,{...health,source:'Apple Health · Private scheduled import'});
  result.latestHealthDay=[...seen].sort().at(-1);
 }
 if(finance){
  check(finance.format==='tide-finance-private-v1'&&Array.isArray(finance.accounts)&&finance.accounts.length<=30&&Array.isArray(finance.transactions)&&finance.transactions.length<=20000,'Invalid private Finance export.');
  const f=state.finances||{},accounts=f.accounts||{},txns=f.transactions||{},scores=f.creditScores||{},recurring=f.recurring||{};
  const incomingAccounts=[],incomingTransactions=[],incomingRecurring=[],incomingScores=[];
  const aSeen=new Set(),tSeen=new Set(),rSeen=new Set(),cSeen=new Set();
  for(const a of finance.accounts){
   check(safeId(a?.id,72)&&!aSeen.has(a.id)&&own(accounts,a.id),'Unknown or duplicate account ID. Verify existing account mapping.',409);
   aSeen.add(a.id);
   check(day(a.balanceDate)&&a.balanceDate<=cutoff,'A dated bank snapshot is required.');
   check(a.balance==null||amount(a.balance),'Invalid balance.');
   check(a.available==null||amount(a.available),'Invalid available balance.');
   const old=accounts[a.id];
   if((old.balanceDate&&old.balanceDate>a.balanceDate)||a.balance==null)continue;
   incomingAccounts.push({...a,name:old.name,group:old.group,kind:old.kind,available:a.available==null?old.available:a.available});
  }
  // Stable transaction IDs are mandatory. Possible re-keyed records fail closed.
  const fingerprint=t=>JSON.stringify([t.accountId,t.date,t.amount,String(t.name||'').trim().toLowerCase()]);
  const existingFingerprints=new Set(Object.values(txns).map(fingerprint));
  for(const t of finance.transactions){
   check(safeId(t?.id,90)&&!tSeen.has(t.id)&&safeId(t.accountId,72)&&own(accounts,t.accountId)&&day(t.date)&&t.date<=cutoff&&amount(t.amount)&&normalizeFinanceTransaction(t),'Invalid transaction or unverified account mapping.',409);
   tSeen.add(t.id);
   const old=own(txns,t.id)?txns[t.id]:null;
   if(old){check(old.accountId===t.accountId&&old.date===t.date&&old.amount===t.amount,'Existing transaction ID conflicts with a posted record.',409)}
   else check(!existingFingerprints.has(fingerprint(t)),'Possible duplicate with a different transaction ID. Verify source mapping.',409);
   incomingTransactions.push(t);
  }
  check(finance.recurring===undefined||Array.isArray(finance.recurring)&&finance.recurring.length<=1000,'Invalid recurring records.');
  for(const r of finance.recurring||[]){
   check(safeId(r?.id,96)&&!rSeen.has(r.id)&&own(recurring,r.id)&&amount(r.amount)&&r.amount>=0,'Unknown or invalid recurring ID.',409);rSeen.add(r.id);
   if(recurring[r.id].manualOverride)continue;
   check(r.nextDate==null||day(r.nextDate),'Invalid recurring date.');
   incomingRecurring.push(r);
  }
  check(finance.creditScores===undefined||Array.isArray(finance.creditScores)&&finance.creditScores.length<=10000,'Invalid credit history.');
  for(const c of finance.creditScores||[]){
   check(day(c?.date)&&day(c.reportDate)&&c.date<=c.reportDate&&c.reportDate<=cutoff&&Number.isInteger(c.score)&&c.score>=300&&c.score<=850&&c.bureau==='Experian'&&c.model==='VantageScore 3.0'&&!cSeen.has(c.date),'Invalid, future or duplicate credit observation.');
   cSeen.add(c.date);
   const prior=scores['experian-vantagescore3:'+c.date];if(prior?.reportDate>c.reportDate)continue;
   incomingScores.push(c);
  }
  check(incomingAccounts.length+incomingTransactions.length+incomingRecurring.length+incomingScores.length>0,'No eligible Finance records to import.');
  const dates=[...Object.values(txns),...incomingTransactions].map(t=>t.date).filter(day).sort();
  const coverage={...f.coverage,firstPosted:dates[0]||f.coverage?.firstPosted||'',lastPosted:dates.at(-1)||f.coverage?.lastPosted||''};
  const balanceDates=[...Object.values(accounts),...incomingAccounts].map(a=>a.balanceDate).filter(day).sort();
  coverage.balanceSnapshotDate=balanceDates.at(-1)||null;
  importFinances(state,{format:'tide-finance-private-v1',source:'Private scheduled finance import',capturedAt:now,accounts:incomingAccounts,transactions:incomingTransactions,recurring:incomingRecurring,creditScores:incomingScores,coverage});
  result.accounts=incomingAccounts.length;result.transactions=incomingTransactions.length;result.recurring=incomingRecurring.length;result.creditScores=incomingScores.length;
  result.latestTransactionDay=incomingTransactions.map(t=>t.date).sort().at(-1)||null;
  result.latestCreditDay=incomingScores.map(c=>c.date).sort().at(-1)||null;
 }
 return {state,result};
}
export async function onRequestGet(){return json({error:'Private upload only. POST authenticated JSON.'},405,{allow:'POST'})}
export async function onRequestPost({request,env}){
 if(!env?.TIDE_DB||typeof env.TIDE_PRIVATE_SYNC_TOKEN!=='string'||env.TIDE_PRIVATE_SYNC_TOKEN.length<32||env.TIDE_PRIVATE_SYNC_TOKEN.length>300)return json({error:'Private sync not configured.'},503);
 if(!await authorized(request,env))return json({error:'Unauthorized.'},401);
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return json({error:'Expected application/json.'},415);
 try{
  const payload=await readLimited(request);let receipt;
  const saved=await mutateCloud(env,current=>{const x=applyPrivateImport(current,payload);receipt=x.result;return x.state});
  return json({ok:true,...receipt,etag:saved.etag,receivedAt:new Date().toISOString()});
 }catch(e){return e instanceof ImportError?json({error:e.message},e.status):json({error:'Private database update failed.'},500)}
}
