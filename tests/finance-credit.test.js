import test from 'node:test';
import assert from 'node:assert/strict';
import {importFinances,creditScoreSummary} from '../finance-engine.js';
import {financeHubMarkup,financeReviewMarkup} from '../finances-ui.js';
const row=(date,score)=>({date,score,bureau:'Experian',model:'VantageScore 3.0',reportDate:date});
const payload=(creditScores)=>({format:'tide-finance-private-v1',accounts:[],transactions:[],creditScores});
test('credit-only import preserves banking records and deduplicates by date',()=>{
 const state={finances:{accounts:{a:{balance:50}},transactions:{t:{amount:1}},source:'bank',coverage:{lastPosted:'2025-04-15'}}};
 const p=payload([row('2025-01-01',600),row('2025-02-01',720),row('2025-03-01',690),row('2026-01-01',750),row('2025-05-01',999)]);
 importFinances(state,p);importFinances(state,p);
 const c=creditScoreSummary(state,{year:2025});
 assert.equal(c.count,3);assert.equal(c.peak.score,720);assert.equal(c.low.score,600);assert.equal(c.average,670);assert.equal(c.change,90);assert.equal(c.latest.score,750);
 assert.equal(state.finances.accounts.a.balance,50);assert.equal(state.finances.transactions.t.amount,1);assert.equal(state.finances.source,'bank');assert.equal(state.finances.coverage.lastPosted,'2025-04-15');
});
test('credit-only history works without a bank import and appears only in yearly review',()=>{
 const state={};importFinances(state,payload([row('2025-03-01',700)]));
 assert.match(financeHubMarkup(state,{tab:'credit',year:2025}),/Latest reported score/);
 assert.match(financeReviewMarkup(state,{year:2025}),/Peak credit score/);
 assert.doesNotMatch(financeReviewMarkup(state,{month:'2025-03'}),/Peak credit score/);
});
