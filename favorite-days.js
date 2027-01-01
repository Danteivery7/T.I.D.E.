// Explicitly chosen top-five dates. No inferred or algorithmic rankings.
const DAY=/^\d{4}-\d{2}-\d{2}$/;
export const FAVORITE_DAY_LIMIT=5;
export function favoriteDays(state,year,tone='best'){
  const y=String(year),stored=state?.favoriteDays?.[y];
  const dates=tone==='worst'?stored?.worstDates:stored?.dates;
  return Array.isArray(dates)?dates.filter(d=>DAY.test(d)&&d.startsWith(y+'-')).filter((d,i,a)=>a.indexOf(d)===i).slice(0,FAVORITE_DAY_LIMIT):[];
}
export function saveFavoriteDays(state,year,dates,tone='best'){
  const y=Number(year);
  if(!Number.isInteger(y)||y<2024||y>2100)throw new Error('Choose a year from 2024 onward.');
  if(!Array.isArray(dates)||dates.length>FAVORITE_DAY_LIMIT)throw new Error('Choose up to five favorite days.');
  const cleaned=dates.map(d=>String(d||'').trim()).filter(Boolean);
  if(cleaned.some(d=>!DAY.test(d)||!d.startsWith(String(y)+'-')||new Date(d+'T12:00:00Z').toISOString().slice(0,10)!==d))throw new Error('All chosen days must be valid dates in the same year.');
  if(new Set(cleaned).size!==cleaned.length)throw new Error('You cannot rank the same day twice.');
  state.favoriteDays||={};
  const updatedAt=new Date().toISOString();
  state.favoriteDays[String(y)]={...(state.favoriteDays[String(y)]||{}),[tone==='worst'?'worstDates':'dates']:cleaned,updatedAt};
  state.yearlyReviews||={};
  state.yearlyReviews[String(y)]={...(state.yearlyReviews[String(y)]||{}),[tone==='worst'?'worstDay':'bestDay']:cleaned[0]||'',updatedAt};
  return cleaned;
}
const currentYear=()=>Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric'}).format(new Date()));
export function yearsWithFavoriteDays(state,through=currentYear()){
  const max=Math.min(Math.max(2024,Number(through)||2024),currentYear(),2100);
  // Future favorite years may be stored, but must not appear in historical comparisons yet.
  const years=new Set(Object.keys(state?.favoriteDays||{}).map(Number).filter(y=>Number.isInteger(y)&&y>=2024&&y<=max));
  for(let year=2024;year<=max;year++)years.add(year);
  return [...years].sort((a,b)=>b-a);
}
export function favoriteDaysSuggestion(state,year){
  if(Number(year)===2026&&state?.entries?.['2026-06-13']?.text)return{date:'2026-06-13',reason:'Described in your diary as the greatest day of your life. Select it if it is your #1.'};
  return null;
}

export function monthlyDayCandidates(state,year,tone='best'){
 const y=String(year),key=tone==='worst'?'worstDay':'bestDay';
 return Array.from({length:12},(_,i)=>{
  const month=y+'-'+String(i+1).padStart(2,'0'),date=state?.monthlyReviews?.[month]?.[key];
  return {month,date:typeof date==='string'&&date.startsWith(month+'-')&&validPickDate(date)?date:null};
 });
}
export function validPickDate(date){
 return typeof date==='string'&&DAY.test(date)&&Number.isFinite(Date.parse(date+'T12:00:00Z'))&&new Date(date+'T12:00:00Z').toISOString().slice(0,10)===date;
}
export function pickCalendarCells(month){
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return [];
 const y=Number(month.slice(0,4)),m=Number(month.slice(5)),start=new Date(Date.UTC(y,m-1,1)).getUTCDay(),days=new Date(Date.UTC(y,m,0)).getUTCDate();
 return [...Array(start).fill(null),...Array.from({length:days},(_,i)=>month+'-'+String(i+1).padStart(2,'0'))];
}

 // The first ranked date wins over a legacy separately saved award.
export function yearlyDayChoice(state,year,tone='best'){
 const ranked=favoriteDays(state,year,tone)[0];
 if(ranked)return ranked;
 const stored=state?.yearlyReviews?.[String(year)]?.[tone==='worst'?'worstDay':'bestDay'];
 return validPickDate(stored)&&stored.startsWith(String(year)+'-')?stored:'';
}
export function setYearlyDayChoice(state,year,date,tone='best'){
 if(date===yearlyDayChoice(state,year,tone))return;
 if(!date){saveFavoriteDays(state,year,[],tone);return;}
 const next=[date,...favoriteDays(state,year,tone).filter(d=>d!==date)].slice(0,FAVORITE_DAY_LIMIT);
 saveFavoriteDays(state,year,next,tone);
}
