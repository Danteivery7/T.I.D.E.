import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyChallengeCounter,ensureSimpleCounters,freshState,incrementDailyChallenge,montyRecord,recordMontyResult,montyMigrationAudit,setMontyOverall} from '../engine-v3.js';

test('one-time migration repairs the live counters to the known August 23 baseline',()=>{
  const state=freshState();
  state.tideCounters={dailyChallenge:{current:1},montyOverall:{wins:0,losses:0}};
  state.monthlyReviews['2026-08']={versusTotals:{'monty-dc':{wins:0,losses:0}}};
  ensureSimpleCounters(state);
  assert.equal(dailyChallengeCounter(state).value,118);
  assert.deepEqual(montyRecord(state,{month:'2026-08'}),{wins:0,losses:3,ties:0});
  assert.deepEqual(montyRecord(state),{wins:17,losses:53,ties:0});
  assert.deepEqual(montyRecord(state,{year:2026}),{wins:0,losses:0,ties:0});
  assert.deepEqual(montyRecord(state,{year:2025}),{wins:17,losses:53,ties:0});
});

test('Daily Challenge is a literal manual ticker',()=>{
  const state=freshState();ensureSimpleCounters(state);
  incrementDailyChallenge(state);assert.equal(dailyChallengeCounter(state).value,119);
  incrementDailyChallenge(state);assert.equal(dailyChallengeCounter(state).value,120);
});

test('Monty win increments month, year and all-time with no tie or score logic',()=>{
  const state=freshState();ensureSimpleCounters(state);
  recordMontyResult(state,'win',{month:'2026-08',year:2026});
  assert.deepEqual(montyRecord(state,{month:'2026-08'}),{wins:1,losses:3,ties:0});
  assert.deepEqual(montyRecord(state,{year:2026}),{wins:1,losses:0,ties:0});
  assert.deepEqual(montyRecord(state),{wins:18,losses:53,ties:0});
});

test('Monty loss increments month, year and all-time',()=>{
  const state=freshState();ensureSimpleCounters(state);
  recordMontyResult(state,'loss',{month:'2026-08',year:2026});
  assert.deepEqual(montyRecord(state,{month:'2026-08'}),{wins:0,losses:4,ties:0});
  assert.deepEqual(montyRecord(state),{wins:17,losses:54,ties:0});
});

test('new month is automatically 0-0 while all-time continues',()=>{
  const state=freshState();ensureSimpleCounters(state);
  assert.deepEqual(montyRecord(state,{month:'2026-09'}),{wins:0,losses:0,ties:0});
  assert.deepEqual(montyRecord(state),{wins:17,losses:53,ties:0});
});

test('legacy 31-118 yearly counter is ignored; lifetime is preserved and later wins increment the right year',()=>{
  const state=freshState();ensureSimpleCounters(state);
  state.tideCounters.montyOverall={wins:31,losses:117,updatedAt:'2026-12-03T12:00:00Z'};
  state.tideCounters.montyYears[2026]={wins:31,losses:118};
  assert.deepEqual(montyRecord(state,{year:2025}),{wins:17,losses:53,ties:0});
  assert.deepEqual(montyRecord(state,{year:2026}),{wins:14,losses:64,ties:0});
  assert.deepEqual(montyRecord(state),{wins:31,losses:117,ties:0});
  recordMontyResult(state,'win',{month:'2026-12',year:2026});
  assert.deepEqual(montyRecord(state,{year:2026}),{wins:15,losses:64,ties:0});
  recordMontyResult(state,'loss',{month:'2027-01',year:2027});
  assert.deepEqual(montyRecord(state,{year:2026}),{wins:15,losses:64,ties:0});
  assert.deepEqual(montyRecord(state,{year:2027}),{wins:0,losses:1,ties:0});
});
test('audit honors inclusive date boundaries, ignores duplicate dates and flags conflicts',()=>{
  const state=freshState();ensureSimpleCounters(state);setMontyOverall(state,{wins:31,losses:117});
  state.occurrences=[
    ['2026-08-23','win'],['2026-08-24','win'],['2026-08-24','win'],['2026-09-01','loss'],['2026-10-01','win'],['2026-10-01','loss'],['2026-12-03','loss'],['2026-12-04','win']
  ].map(([date,result])=>({date,result,source:'manual',trackerId:'monty-dc'}));
  const a=montyMigrationAudit(state);
  assert.equal(a.rows[0].dated.wins,1);assert.equal(a.rows[1].dated.losses,1);
  assert.deepEqual(a.rows[2].conflicts,['2026-10-01']);assert.equal(a.rows[4].dated.losses,1);
  assert.deepEqual(a.dated,{wins:1,losses:2,ties:0});assert.equal(a.matched,false);
});
