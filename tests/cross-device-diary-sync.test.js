import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {freshState} from '../engine.js';
import {applyCloudSnapshot,cloudPull,cloudPush,diaryEntryMatches,hasNewerDiaryEntries,loadLocal} from '../storage.js';
import {mergeStates as serverMerge} from '../functions/_lib/state.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const date='2026-11-28';
const row=(text,updatedAt)=>({text,updatedAt,revisions:[]});
const base=()=>({...freshState(),entries:{
  [date]:row('old phone entry','2026-11-28T14:00:00.000Z'),
  '2026-12-01':row('unrelated later edit','2026-11-28T17:00:00.000Z')
}});
const edited=()=>({...base(),entries:{...base().entries,[date]:row('new phone entry','2026-11-28T15:00:00.000Z')}});
const device=()=>{const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,String(v)),removeItem:k=>values.delete(k)}};

test('individual November 28 edit is discovered despite identical global maximum timestamp',()=>{
  assert.equal(hasNewerDiaryEntries(edited(),base()),true);
  assert.equal(hasNewerDiaryEntries(base(),edited()),false);
  assert.equal(hasNewerDiaryEntries(edited(),edited()),false);
  assert.equal(diaryEntryMatches(base(),{date,text:'new phone entry'}),false);
  assert.equal(diaryEntryMatches(edited(),{date,text:'new phone entry   '}),true);
  assert.equal(diaryEntryMatches({entries:{}},{date,text:''}),false);
});

test('simulated phone save is independently read by desktop and Mac without another upload',async()=>{
  const previousFetch=globalThis.fetch,previousStorage=globalThis.localStorage;
  const phone=device(),desktop=device(),mac=device();
  let cloud=base(),version=1,posts=0;
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,'/api/tide/state');
    if(options.method==='POST'){posts++;cloud=serverMerge(cloud,JSON.parse(options.body).state);version++;return Response.json({ok:true,state:cloud,etag:String(version)});}
    assert.equal(options.cache,'no-store');
    return Response.json({state:cloud,etag:String(version)});
  };
  try{
    globalThis.localStorage=phone;
    await cloudPush(edited());
    assert.equal(diaryEntryMatches((await cloudPull()).state,{date,text:'new phone entry'}),true);
    for(const receiver of [desktop,mac]){
      globalThis.localStorage=receiver;
      receiver.setItem('tide_state_v1',JSON.stringify(base()));
      receiver.setItem('tide_draft:'+date,receiver===desktop?'old phone entry':'genuine unsaved Mac draft');
      const remote=await cloudPull();
      assert.equal(hasNewerDiaryEntries(remote.state,loadLocal()),true);
      applyCloudSnapshot(remote.state);
      assert.equal(loadLocal().entries[date].text,'new phone entry');
      assert.equal(loadLocal().entries['2026-12-01'].text,'unrelated later edit');
      assert.equal(receiver.getItem('tide_shared_outbox_v1'),null);
    }
    assert.equal(desktop.getItem('tide_draft:'+date),null);
    assert.equal(mac.getItem('tide_draft:'+date),'genuine unsaved Mac draft');
    assert.equal(posts,1);
  }finally{globalThis.fetch=previousFetch;if(previousStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=previousStorage;}
});

test('HTTP 200 without a real cloud receipt retains the durable outbox',async()=>{
  const previousFetch=globalThis.fetch,previousStorage=globalThis.localStorage;
  globalThis.localStorage=device();
  globalThis.fetch=async()=>Response.json({});
  try{
    await assert.rejects(cloudPush(edited()),/no verified save receipt/);
    assert.ok(localStorage.getItem('tide_shared_outbox_v1'));
    assert.equal(loadLocal().entries[date].text,'new phone entry');
  }finally{globalThis.fetch=previousFetch;if(previousStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=previousStorage;}
});

test('save confirmation checks exact remote text and incoming sync does not reload the editor',()=>{
  const shared=read('shared-save.js'),app=read('app.js'),build=read('build.mjs');
  assert.match(shared,/cloudPull\(\{flush:false\}\)/);
  assert.match(shared,/receipt.entry\?\.text!==String\(pending.text/);
  assert.ok(shared.indexOf("receipt.entry?.text!==String(pending.text")<shared.indexOf("toast('Day saved across devices.')"));
  assert.doesNotMatch(shared,/latestEntryStamp|location\.reload/);
  assert.match(app,/editor.value!==editor.defaultValue/);
  assert.match(build,/shortcut-resume-sync\.js/);
});

test('a POST receipt containing another device edit clears stale drafts and notifies the running app',async()=>{
  const previousFetch=globalThis.fetch,previousStorage=globalThis.localStorage,previousDocument=globalThis.document;
  const remote=edited(),local=base(),notifications=[];
  globalThis.localStorage=device();
  globalThis.document={dispatchEvent:event=>notifications.push(event.detail.state)};
  localStorage.setItem('tide_draft:'+date,'old phone entry');
  globalThis.fetch=async()=>Response.json({ok:true,state:remote,etag:'2'});
  try{
    await cloudPush(local);
    assert.equal(loadLocal().entries[date].text,'new phone entry');
    assert.equal(localStorage.getItem('tide_draft:'+date),null);
    assert.equal(notifications.length,1);
    assert.equal(notifications[0].entries[date].text,'new phone entry');
  }finally{
    globalThis.fetch=previousFetch;
    if(previousStorage===undefined)delete globalThis.localStorage;else globalThis.localStorage=previousStorage;
    if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;
  }
});
