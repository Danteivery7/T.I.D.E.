import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyChallengeCounter,ensureSimpleCounters,freshState,incrementDailyChallenge,montyRecord,recordMontyResult,montyMigrationAudit,setMontyOverall,setMonthlyMontyBaseline,montyPerformance,montyOverallRecord} from '../engine-v3.js';
const rec=(wins,losses)=>({wins,losses,ties:0});
const make=()=>{const s=freshState();ensureSimpleCounters(s);return s;};
const log=(date,result,id=date+result)=>({id,date,result,source:'manual',trackerId:'monty-dc'});
const month=(s,key,w,l)=>{s.monthlyReviews[key]={versusTotals:{'monty-dc':rec(w,l)}};};
test('confirmed baselines replace wrong lifetime and yearly seed, with no 2024 record',()=>{
  const s=make();s.tideCounters.montyOverall={wins:31,losses:117};s.tideCounters.montyYears={2025:rec(17,53),2026:rec(31,118)};
  assert.deepEqual(montyRecord(s,{year:2024}),rec(0,0));assert.deepEqual(montyRecord(s,{year:2025}),rec(30,81));assert.deepEqual(montyRecord(s,{year:2026}),rec(17,53));assert.deepEqual(montyRecord(s),rec(47,134));assert.deepEqual(montyRecord(s,{month:'2026-08'}),rec(0,3));
});
test('Daily Challenge streak still works',()=>{const s=make();assert.equal(dailyChallengeCounter(s).value,118);incrementDailyChallenge(s);assert.equal(dailyChallengeCounter(s).value,119);});
test('audit counts distinct post-cutoff results, not the August seed twice',()=>{
  const s=make();s.occurrences=[log('2026-08-23','win'),log('2026-08-24','win'),log('2026-08-24','win','duplicate'),log('2026-09-01','loss'),log('2026-10-01','win'),log('2026-10-01','loss'),log('2026-12-03','loss'),log('2026-12-04','win')];
  const a=montyMigrationAudit(s);assert.deepEqual(a.dated,rec(1,2));assert.deepEqual(a.counted,rec(1,2));assert.deepEqual(a.rows[2].conflicts,['2026-10-01']);assert.deepEqual(a.rows[0].duplicates,['2026-08-24']);assert.deepEqual(a.year,rec(18,55));assert.deepEqual(a.overall,rec(48,136));
});
test('saved months supplement missing dates without making up days',()=>{
  const s=make();month(s,'2026-08',2,7);month(s,'2026-09',4,15);month(s,'2026-10',3,20);month(s,'2026-11',5,24);s.occurrences=[log('2026-08-24','win'),log('2026-09-01','loss')];
  const a=montyMigrationAudit(s);assert.deepEqual(a.rows[0].counted,rec(2,4));assert.deepEqual(a.rows[1].counted,rec(4,15));assert.deepEqual(a.counted,rec(14,63));assert.deepEqual(a.year,rec(31,116));assert.deepEqual(a.overall,rec(61,197));
});
test('explicit diary outcome is fallback; manual result wins on same date',()=>{
  const s=make();s.entries['2026-09-01']={text:'Did the daily challenge and beat Monty'};s.entries['2026-09-02']={text:'Played the daily challenge and lost to Monty'};s.entries['2026-09-03']={text:'Did the daily challenge and almost beat Monty'};s.occurrences=[log('2026-09-01','loss')];assert.deepEqual(montyMigrationAudit(s).rows[1].dated,rec(0,2));
});
test('duplicate click is ignored and correcting a day updates both scopes',()=>{
  const s=make();recordMontyResult(s,'win',{date:'2026-09-01'});assert.deepEqual(montyRecord(s,{year:2026}),rec(18,53));assert.deepEqual(montyRecord(s),rec(48,134));
  recordMontyResult(s,'win',{date:'2026-09-01'});assert.equal(s.occurrences.length,1);recordMontyResult(s,'loss',{date:'2026-09-01'});assert.deepEqual(montyRecord(s,{month:'2026-09'}),rec(0,1));assert.deepEqual(montyRecord(s,{year:2026}),rec(17,54));assert.deepEqual(montyRecord(s),rec(47,135));assert.deepEqual(montyRecord(s,{year:2025}),rec(30,81));assert.throws(()=>setMontyOverall(s,{wins:31,losses:117}),/calculated/);
});
test('monthly correction and live percentages use identical totals',()=>{
  const s=make();setMonthlyMontyBaseline(s,'2026-09',{wins:6,losses:14});assert.deepEqual(montyRecord(s,{year:2026}),rec(23,67));assert.deepEqual(montyOverallRecord(s),rec(53,148));const p=montyPerformance(s,'2026-12-03');assert.equal(p.months,24);assert.equal(p.averageYou,53/24);assert.equal(p.averageMonty,148/24);assert.equal(p.all.leader,'Monty');assert.equal(p.all.rate,148/201*100);assert.equal(p.month.rate,null);
});
