import test from 'node:test';
import assert from 'node:assert/strict';
import {writeDiaryDay,readDiaryDay,readCloudWithDiary,dayReceipt,DiaryConflict,prepareTomorrowDiary,easternTomorrow,MORNING_TEMPLATE} from '../functions/_lib/diary-day.js';
import {readCloud,mergeAndWrite} from '../functions/_lib/state.js';
import {freshState} from '../engine.js';
import {onRequestGet,onRequestPost} from '../functions/api/tide/state.js';
import {sessionCookie} from '../functions/_lib/auth.js';
import {cloudReadDay,cloudWriteDay,applyDayReceipt,loadLocal,mergeStates,hasNewerDiaryEntries} from '../storage.js';
function fakeD1(){
 let stored=null,version=0;const days=new Map(),db={legacyBlocked:false,legacyWrites:0,legacyReads:0,dayWrites:0,prepare(sql){return {args:[],bind(...args){this.args=args;return this;},
 async first(){
  if(sql.includes('FROM tide_diary_days'))return days.get(this.args[0])||null;
  if(sql.includes('FROM tide_state')){db.legacyReads++;if(db.legacyBlocked)throw Error('legacy record unavailable');return version?{version,json:stored}:null;}
  throw Error(sql);
 },
 async all(){
  if(sql.includes('FROM tide_diary_days'))return {results:[...days].map(([date,row])=>({date,...row}))};
  if(sql.includes('FROM tide_shortcut_queue'))return {results:[]};
  throw Error(sql);
 },
 async run(){
  if(sql.startsWith('CREATE TABLE'))return {meta:{changes:0}};
  if(sql.startsWith('INSERT OR IGNORE INTO tide_diary_days')){const [date,revision,payload]=this.args;if(days.has(date))return {meta:{changes:0}};days.set(date,{revision,payload});db.dayWrites++;return {meta:{changes:1}};}
  if(sql.startsWith('UPDATE tide_diary_days')){const [revision,payload,date,expected]=this.args;if(days.get(date)?.revision!==expected)return {meta:{changes:0}};days.set(date,{revision,payload});db.dayWrites++;return {meta:{changes:1}};}
  if(sql.startsWith('INSERT OR IGNORE INTO tide_state')){if(db.legacyBlocked)throw Error('legacy write blocked');if(version)return {meta:{changes:0}};stored=this.args[1];version=1;db.legacyWrites++;return {meta:{changes:1}};}
  if(sql.startsWith('UPDATE tide_state')){if(db.legacyBlocked)throw Error('legacy write blocked');if(version!==this.args[3])return {meta:{changes:0}};stored=this.args[0];version++;db.legacyWrites++;return {meta:{changes:1}};}
  throw Error(sql);
 }};}};
 return db;
}
const date='2026-11-28',old='Woke up, got up, got dressed, edited,',now=old+' played a game, dinner';
const initial=()=>({...freshState(),entries:{[date]:{text:old,updatedAt:'2026-11-28T14:00:00.000Z',revisions:[]},'2026-11-29':{text:'future plan',updatedAt:'2026-11-29T19:00:00.000Z',revisions:[]}}});
test('direct day write reaches database independently of full history, preserves future day and revisions',async()=>{
 const env={TIDE_DB:fakeD1()};await mergeAndWrite(env,initial());
 const saved=await writeDiaryDay(env,{date,text:now,baseText:old,baseStamp:'2026-11-28T14:00:00.000Z',localStamp:'2026-11-28T15:00:00.000Z',operationId:'phone-1'});
 assert.equal(saved.entry.text,now);
 const read=await readCloudWithDiary(env);assert.equal(read.state.entries[date].text,now);assert.equal((await readCloud(env)).state.entries[date].text,old,'original historical snapshot is unchanged');assert.equal(env.TIDE_DB.legacyWrites,1);
 assert.equal(read.state.entries['2026-11-29'].text,'future plan');
 assert.equal(read.state.entries[date].revisions[0].text,old);
 const retry=await writeDiaryDay(env,{date,text:now,operationId:'phone-1'});assert.equal(retry.etag,saved.etag);
 await assert.rejects(writeDiaryDay(env,{date,text:'stale desktop text',baseText:old,baseStamp:'2026-11-28T14:00:00.000Z',operationId:'pc-1'}),DiaryConflict);
 assert.equal((await readDiaryDay(env,date)).entry.text,now);
});
test('phone saves and two devices independently read exact day even when entire-state sync is unavailable',async()=>{
 const env={TIDE_DB:fakeD1()};await mergeAndWrite(env,initial());
 const priorFetch=globalThis.fetch,priorStorage=globalThis.localStorage;
 const device=()=>{const data=new Map();return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};};
 globalThis.fetch=async(url,options)=>{
   if(url==='/api/tide/state')return new Response('whole-state unavailable',{status:503});
   assert.equal(url,'/api/tide/state?diary='+date);
   if(options.method==='POST')return Response.json(await writeDiaryDay(env,{...JSON.parse(options.body),date}));
   return Response.json(await readDiaryDay(env,date));
 };
 try{
  globalThis.localStorage=device();localStorage.setItem('tide_state_v1',JSON.stringify(initial()));
  await cloudWriteDay({date,text:now,baseText:old,baseStamp:'2026-11-28T14:00:00.000Z',operationId:'phone-2'});
  const verify=await cloudReadDay(date);assert.equal(verify.entry.text,now);applyDayReceipt(verify,{confirmed:true});
  for(const draft of [old,'unsaved Mac draft']){
   globalThis.localStorage=device();localStorage.setItem('tide_state_v1',JSON.stringify(initial()));localStorage.setItem('tide_draft:'+date,draft);
   applyDayReceipt(await cloudReadDay(date));assert.equal(loadLocal().entries[date].text,now);
   assert.equal(localStorage.getItem('tide_draft:'+date),draft===old?null:draft);
   assert.equal(loadLocal().entries['2026-11-29'].text,'future plan');
  }
 }finally{globalThis.fetch=priorFetch;if(priorStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=priorStorage;}
});

test('old draft cannot mask the same already-synchronized saved day',()=>{
 const prior=globalThis.localStorage,values=new Map();
 globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
 try{
  const state=initial();state.entries[date].text=now;
  localStorage.setItem('tide_state_v1',JSON.stringify(state));localStorage.setItem('tide_draft:'+date,old);
  assert.ok(applyDayReceipt(dayReceipt(state,date,'1')));
  assert.equal(localStorage.getItem('tide_draft:'+date),null);
  assert.equal(loadLocal().entries[date].text,now);
 }finally{if(prior===undefined)delete globalThis.localStorage;else globalThis.localStorage=prior;}
});

test('a dedicated diary row saves and reads even when historical database access fails',async()=>{
 const env={TIDE_DB:fakeD1()};await mergeAndWrite(env,initial());
 env.TIDE_DB.legacyBlocked=true;const legacyReads=env.TIDE_DB.legacyReads;
 const first=await writeDiaryDay(env,{date,text:now,baseText:old,baseStamp:'2026-11-28T14:00:00.000Z',operationId:'restore',recover:true});
 assert.equal(first.source,'day-row');
 assert.equal((await readDiaryDay(env,date)).entry.text,now);
 const later=now+', another activity';
 const updated=await writeDiaryDay(env,{date,text:later,baseText:now,baseStamp:first.entry.updatedAt,operationId:'next'});
 assert.equal(updated.entry.text,later);
 assert.equal(env.TIDE_DB.legacyWrites,1);
 assert.equal(env.TIDE_DB.legacyReads,legacyReads,'explicit recovery and subsequent day reads/writes must never load history');
 env.TIDE_DB.legacyBlocked=false;
 assert.equal((await readCloud(env)).state.entries[date].text,old);
 assert.equal((await readCloudWithDiary(env)).state.entries['2026-11-29'].text,'future plan');
 // Stale full uploads must never replace the dedicated authoritative date.
 const stale=initial();stale.entries[date].updatedAt='2099-01-01T00:00:00.000Z';
 await mergeAndWrite(env,stale);
 assert.equal((await readCloudWithDiary(env)).state.entries[date].text,later);
});

test('authenticated production route restores a date independently and rejects anonymous reads and writes',async()=>{
 const env={TIDE_DB:fakeD1(),TIDE_ACCESS_CODE:'synthetic-test-password'};
 await mergeAndWrite(env,initial());env.TIDE_DB.legacyBlocked=true;
 const cookie=(await sessionCookie(env)).split(';')[0],url='https://example.test/api/tide/state?diary='+date;
 const payload={date,text:now,baseText:old,operationId:'auth-restore',recover:true};
 const req=(method,authorized=true)=>new Request(url,{method,headers:authorized?{cookie,'content-type':'application/json'}:{'content-type':'application/json'},...(method==='POST'?{body:JSON.stringify(payload)}:{})});
 assert.equal((await onRequestGet({env,request:req('GET',false)})).status,401);
 assert.equal((await onRequestPost({env,request:req('POST',false)})).status,401);
 const posted=await onRequestPost({env,request:req('POST')});
 assert.equal(posted.status,200);
 const got=await onRequestGet({env,request:req('GET')});
 assert.equal(got.status,200);
 const proof=await got.json();assert.equal(proof.source,'day-row');assert.equal(proof.entry.text,now);
 assert.equal(env.TIDE_DB.legacyWrites,1);
});
test('shortcut replays are idempotent and preserve dedicated date changes',async()=>{
 const env={TIDE_DB:fakeD1()};await mergeAndWrite(env,initial());
 const first=await writeDiaryDay(env,{date,text:'new event',operationId:'shortcut-1',append:true});
 const next=await writeDiaryDay(env,{date,text:'another event',operationId:'shortcut-2',append:true});
 const repeated=await writeDiaryDay(env,{date,text:'new event',operationId:'shortcut-1',append:true});
 assert.equal(repeated.entry.text,next.entry.text);
 assert.equal(first.entry.text,old.replace(/[,\s]+$/,'')+', new event');
});

test('server diary revisions beat clock-skewed local entries and prevent a later stale full pull',()=>{
 const local=initial(),remote=initial();
 local.entries[date]={text:'stale local version',updatedAt:'2099-01-01T00:00:00.000Z',revisions:[]};
 remote.entries[date]={text:now,updatedAt:'2026-11-28T18:00:00.000Z',cloudDiaryRow:true,cloudRevision:2,revisions:[]};
 assert.ok(hasNewerDiaryEntries(remote,local));
 const merged=mergeStates(local,remote);
 assert.equal(merged.entries[date].text,now);
 const stale=initial();stale.entries[date]={...local.entries[date],cloudDiaryRow:true,cloudRevision:1};
 assert.equal(mergeStates(merged,stale).entries[date].text,now);
 assert.equal(mergeStates(merged,local).entries[date].text,now);
 assert.equal(merged.entries['2026-11-29'].text,'future plan');
});

test('Eastern tomorrow follows midnight, month/year rollover and daylight saving',()=>{
 assert.equal(easternTomorrow(new Date('2027-01-19T04:59:59Z')),'2027-01-19');
 assert.equal(easternTomorrow(new Date('2027-01-19T05:00:00Z')),'2027-01-20');
 assert.equal(easternTomorrow(new Date('2027-01-21T05:00:00Z')),'2027-01-22');
 assert.equal(easternTomorrow(new Date('2027-07-01T04:00:00Z')),'2027-07-02');
 assert.equal(easternTomorrow(new Date('2027-01-01T04:00:00Z')),'2027-01-01');
 assert.equal(easternTomorrow(new Date('2028-02-28T05:00:00Z')),'2028-02-29');
});
test('tomorrow template creates one shared row, is idempotent, and respects existing entries',async()=>{
 const env={TIDE_DB:fakeD1()};await mergeAndWrite(env,initial());
 const existing=await prepareTomorrowDiary(env,new Date('2026-11-28T05:00:00Z'));
 assert.equal(existing.created,false);assert.equal((await readDiaryDay(env,existing.date)).entry.text,'future plan');
 const clock=new Date('2027-01-18T05:00:00Z');
 const receipts=await Promise.all([prepareTomorrowDiary(env,clock),prepareTomorrowDiary(env,clock)]);
 assert.equal(receipts.filter(r=>r.created).length,1);
 assert.equal(receipts[0].date,'2027-01-19');assert.equal(env.TIDE_DB.dayWrites,1);
 const entry=await readDiaryDay(env,'2027-01-19');
 assert.equal(entry.entry.text,MORNING_TEMPLATE);assert.equal(entry.entry.autoMorningTemplate,true);
 assert.equal((await readCloudWithDiary(env)).state.entries['2027-01-19'].text,MORNING_TEMPLATE);
 assert.equal((await readDiaryDay(env,'2027-01-18')).entry,null);
 assert.equal((await readDiaryDay(env,'2027-01-20')).entry,null);
 // A human edit already queued before automatic preparation can replace the untouched starter.
 const edited=await writeDiaryDay(env,{date:'2027-01-19',text:'Different morning',baseText:'',baseStamp:'',operationId:'manual'});
 assert.equal(edited.entry.text,'Different morning');assert.equal(edited.entry.autoMorningTemplate,undefined);
 assert.equal((await prepareTomorrowDiary(env,clock)).created,false);
 assert.equal((await readDiaryDay(env,'2027-01-19')).entry.text,'Different morning');
 await assert.rejects(writeDiaryDay(env,{date:'2027-01-19',text:'other stale text',operationId:'stale'}),DiaryConflict);
 // Explicitly emptied days are not regenerated.
 await writeDiaryDay(env,{date:'2027-01-19',text:'',baseText:edited.entry.text,baseStamp:edited.entry.updatedAt,operationId:'clear'});
 assert.equal((await prepareTomorrowDiary(env,clock)).created,false);
 assert.equal((await readDiaryDay(env,'2027-01-19')).entry.text,'');
});
test('automatic starter never clears a divergent or intentionally empty local draft',async()=>{
 const prior=globalThis.localStorage,values=new Map();
 globalThis.localStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)};
 try{
  const env={TIDE_DB:fakeD1()};await mergeAndWrite(env,initial());
  await prepareTomorrowDiary(env,new Date('2027-01-18T05:00:00Z'));
  const date='2027-01-19',receipt=await readDiaryDay(env,date);
  for(const draft of ['', 'Woke up', 'Different plan']){
   localStorage.setItem('tide_state_v1',JSON.stringify(initial()));localStorage.setItem('tide_draft:'+date,draft);
   applyDayReceipt(receipt);
   assert.equal(localStorage.getItem('tide_draft:'+date),draft);
  }
 }finally{if(prior===undefined)delete globalThis.localStorage;else globalThis.localStorage=prior;}
});
