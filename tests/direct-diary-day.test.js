import test from 'node:test';
import assert from 'node:assert/strict';
import {writeDiaryDay,dayReceipt,DiaryConflict} from '../functions/_lib/diary-day.js';
import {readCloud,mergeAndWrite} from '../functions/_lib/state.js';
import {freshState} from '../engine.js';
import {cloudReadDay,cloudWriteDay,applyDayReceipt,loadLocal} from '../storage.js';
function fakeD1(){
 let stored=null,version=0;
 return {prepare(sql){return {args:[],bind(...args){this.args=args;return this;},
 async first(){return version?{version,json:stored}:null;},
 async run(){if(sql.startsWith('CREATE TABLE'))return {meta:{changes:0}};
 if(sql.startsWith('INSERT OR IGNORE')){if(version)return {meta:{changes:0}};stored=this.args[1];version=1;return {meta:{changes:1}};}
 if(sql.startsWith('UPDATE tide_state')){if(version!==this.args[3])return {meta:{changes:0}};stored=this.args[0];version++;return {meta:{changes:1}};}
 throw Error(sql);}};}};
}
const date='2026-11-28',old='Woke up, got up, got dressed, edited,',now=old+' played a game, dinner';
const initial=()=>({...freshState(),entries:{[date]:{text:old,updatedAt:'2026-11-28T14:00:00.000Z',revisions:[]},'2026-11-29':{text:'future plan',updatedAt:'2026-11-29T19:00:00.000Z',revisions:[]}}});
test('direct day write reaches database independently of full history, preserves future day and revisions',async()=>{
 const env={TIDE_DB:fakeD1()};await mergeAndWrite(env,initial());
 const saved=await writeDiaryDay(env,{date,text:now,baseText:old,baseStamp:'2026-11-28T14:00:00.000Z',localStamp:'2026-11-28T15:00:00.000Z',operationId:'phone-1'});
 assert.equal(saved.entry.text,now);
 const read=await readCloud(env);assert.equal(dayReceipt(read.state,date,read.etag).entry.text,now);
 assert.equal(read.state.entries['2026-11-29'].text,'future plan');
 assert.equal(read.state.entries[date].revisions[0].text,old);
 const retry=await writeDiaryDay(env,{date,text:now,operationId:'phone-1'});assert.equal(retry.etag,saved.etag);
 await assert.rejects(writeDiaryDay(env,{date,text:'stale desktop text',baseText:old,baseStamp:'2026-11-28T14:00:00.000Z',operationId:'pc-1'}),DiaryConflict);
 assert.equal((await readCloud(env)).state.entries[date].text,now);
});
test('phone saves and two devices independently read exact day even when entire-state sync is unavailable',async()=>{
 const env={TIDE_DB:fakeD1()};await mergeAndWrite(env,initial());
 const priorFetch=globalThis.fetch,priorStorage=globalThis.localStorage;
 const device=()=>{const data=new Map();return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)};};
 globalThis.fetch=async(url,options)=>{
   if(url==='/api/tide/state')return new Response('whole-state unavailable',{status:503});
   assert.equal(url,'/api/tide/state?diary='+date);
   if(options.method==='POST')return Response.json(await writeDiaryDay(env,{...JSON.parse(options.body),date}));
   const read=await readCloud(env);return Response.json(dayReceipt(read.state,date,read.etag));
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
