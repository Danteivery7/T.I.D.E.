import test from 'node:test';
import assert from 'node:assert/strict';
import {favoriteDays,saveFavoriteDays,monthlyDayCandidates,pickCalendarCells,yearlyDayChoice,setYearlyDayChoice} from '../favorite-days.js';
test('calendar aligns weekdays, supports leap years and rejects invalid months',()=>{
 const feb=pickCalendarCells('2024-02');assert.equal(feb.slice(0,4).every(x=>x===null),true);assert.equal(feb[4],'2024-02-01');assert.equal(feb.at(-1),'2024-02-29');assert.equal(pickCalendarCells('2027-02').filter(Boolean).length,28);assert.deepEqual(pickCalendarCells('2027-13'),[]);
});
test('monthly nominees are scoped and use actual saved picks',()=>{
 const s={monthlyReviews:{'2026-01':{bestDay:'2026-01-04',worstDay:'2026-01-08'},'2026-02':{bestDay:'2026-02-30'},'2026-03':{bestDay:'2025-03-01'},'2025-12':{bestDay:'2025-12-01'}}};
 const b=monthlyDayCandidates(s,2026),w=monthlyDayCandidates(s,2026,'worst');assert.equal(b.length,12);assert.equal(b[0].date,'2026-01-04');assert.equal(w[0].date,'2026-01-08');assert.equal(b[1].date,null);assert.equal(b[2].date,null);
});
test('top and bottom five persist independently and reject duplicates',()=>{
 const s={};saveFavoriteDays(s,2026,['2026-01-01']);saveFavoriteDays(s,2026,['2026-02-01'],'worst');assert.deepEqual(favoriteDays(s,2026),['2026-01-01']);assert.deepEqual(favoriteDays(s,2026,'worst'),['2026-02-01']);assert.throws(()=>saveFavoriteDays(s,2026,['2026-02-01','2026-02-01'],'worst'));saveFavoriteDays(s,2026,[],'worst');assert.deepEqual(favoriteDays(s,2026),['2026-01-01']);
});

test('rank one controls yearly awards, with legacy fallback and direct award promotion',()=>{
 const s={yearlyReviews:{2026:{bestDay:'2026-01-01',bestMonth:'1'}}};
 assert.equal(yearlyDayChoice(s,2026),'2026-01-01');
 saveFavoriteDays(s,2026,['2026-02-01','2026-03-01']);
 assert.equal(s.yearlyReviews[2026].bestDay,'2026-02-01');
 assert.equal(s.yearlyReviews[2026].bestMonth,'1');
 saveFavoriteDays(s,2026,['2026-04-01'],'worst');
 assert.equal(yearlyDayChoice(s,2026,'worst'),'2026-04-01');
 setYearlyDayChoice(s,2026,'2026-03-01');
 assert.deepEqual(favoriteDays(s,2026),['2026-03-01','2026-02-01']);
 assert.equal(s.yearlyReviews[2026].bestDay,'2026-03-01');
 s.yearlyReviews[2026].bestDay='2026-01-01';
 assert.equal(yearlyDayChoice(s,2026),'2026-03-01');
 saveFavoriteDays(s,2026,[]);
 assert.equal(yearlyDayChoice(s,2026),'');
 assert.equal(yearlyDayChoice(s,2026,'worst'),'2026-04-01');
});
