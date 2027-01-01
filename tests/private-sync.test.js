import test from 'node:test';
import assert from 'node:assert/strict';
import {applyPrivateImport,onRequestGet,onRequestPost} from '../functions/api/tide/private-sync.js';
const base=()=>({version:1,entries:{},occurrences:[],healthActivity:{days:{'2026-11-30':{date:'2026-11-30',steps:123},'2026-12-01':{date:'2026-12-01',steps:321,sleepHours:7}}},finances:{accounts:{demo:{id:'demo',name:'Demo',group:'personal',kind:'checking',balance:100,available:null,balanceDate:'2026-12-10'}},transactions:{old:{id:'old',accountId:'demo',date:'2026-11-30',amount:-5,name:'Example'}},recurring:{bill:{id:'bill',manualOverride:true,amount:30}}}});
const health={format:'tide-health-daily-v1',days:[{date:'2026-12-01',steps:400},{date:'2026-12-02',sleepHours:6.5}]};
const finance={format:'tide-finance-private-v1',accounts:[{id:'demo',balance:120,available:null,balanceDate:'2026-12-20'}],transactions:[{id:'new',accountId:'demo',date:'2026-12-11',amount:20,name:'Example credit'}],creditScores:[{date:'2026-12-20',reportDate:'2026-12-20',score:700,bureau:'Experian',model:'VantageScore 3.0'}]};
test('atomic import preserves history and omitted fields, safe retry',()=>{
 const original=base(),p={format:'tide-private-bootstrap-v1',health,finances:finance};
 const a=applyPrivateImport(original,p,'2026-12-31');
 assert.equal(a.state.healthActivity.days['2026-11-30'].steps,123);
 assert.equal(a.state.healthActivity.days['2026-12-01'].sleepHours,7);
 assert.equal(a.state.finances.accounts.demo.available,null);
 assert.equal(a.state.finances.coverage.firstPosted,'2026-11-30');
 assert.equal(original.finances.accounts.demo.balance,100);
 assert.equal(a.result.creditScores,1);
 const b=applyPrivateImport(a.state,p,'2026-12-31');
 assert.equal(Object.keys(b.state.finances.transactions).length,2);
 assert.equal(Object.keys(b.state.finances.creditScores).length,1);
});
test('rejects unknown accounts, likely rekeyed transactions, future dates and absent amounts',()=>{
 for(const p of [
 {...finance,accounts:[{id:'new-account',balance:1,balanceDate:'2026-12-20'}]},
 {...finance,transactions:[{id:'rekeyed',accountId:'demo',date:'2026-11-30',amount:-5,name:'Example'}]},
 {...finance,transactions:[{id:'new',accountId:'demo',date:'2026-12-11',amount:null,name:'Example'}]},
 {...health,days:[{date:'2027-01-01',steps:1}]}
 ])assert.throws(()=>applyPrivateImport(base(),p,'2026-12-31'));
});
test('credit-only import retains balance and existing transactions',()=>{
 const s=base();s.finances.coverage={firstPosted:'2026-11-30',lastPosted:'2026-11-30'};
 const x=applyPrivateImport(s,{...finance,accounts:[],transactions:[]},'2026-12-31');
 assert.deepEqual(x.state.finances.coverage,s.finances.coverage);
 assert.equal(x.state.finances.accounts.demo.balance,100);
});
test('unauthenticated requests cannot access or modify data',async()=>{
 assert.equal((await onRequestGet()).status,405);
 assert.equal((await onRequestPost({request:new Request('https://example.test',{method:'POST'}),env:{}})).status,503);
 assert.equal((await onRequestPost({request:new Request('https://example.test',{method:'POST'}),env:{TIDE_DB:{},TIDE_PRIVATE_SYNC_TOKEN:'x'.repeat(40)}})).status,401);
});
