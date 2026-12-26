import {displayTitle,gaming,keyTitle,maxDate,now,saveGaming,toast,today} from './gaming-data.js';
import {permitsDatedGamePlay} from './game-release-rules.js';

const PC_SOURCE_VERSION='pc-monthly-v16';
const REFRESH_INTERVAL_MS=15*60*1000;
let inFlight=null,lastAttemptAt=0;
const RECOVERY_VERSION='baseline-month-recovery-v2';
const UBISOFT_CORRECTION_VERSION='motorfest-total-minus-console-v3';
const MOTORFEST_PC_SOURCE_KEY='ubisoft:derived:motorfest:pc';
const MOTORFEST_UNATTRIBUTED_SOURCE_KEY='ubisoft:derived:motorfest:unattributed';
const MOTORFEST_SWITCH_LAUNCH='2026-10-08';
const MOTORFEST_PENDING_GRACE_MS=24*60*60*1000;
function localToday(){return today();}

function isUbisoft(x){return String(x?.platform||'').toLowerCase()==='ubisoft';}
function isSteam(x){return String(x?.environment||'').toLowerCase()==='steam'||String(x?.platform||'').toLowerCase()==='steam';}
function isMotorfest(x){return /(?:the\s+crew\s+)?motorfest/i.test(String(x?.title||''));}
function isCrew2(x){return /(?:the\s+)?crew\s*2/i.test(String(x?.title||''));}
function cleanInvalidMotorfestInference(g){
  if(g.ubisoftCorrectionVersion===UBISOFT_CORRECTION_VERSION)return;
  const cleanRecords=records=>{
    for(const rec of Object.values(records||{})){
      for(const [k,item] of Object.entries(rec?.games||{})){
        if(!isMotorfest(item))continue;
        if(item.platformMinutes?.ubisoft!=null)delete item.platformMinutes.ubisoft;
        if(item.reasons?.ubisoft!=null)delete item.reasons.ubisoft;
        if(!Object.values(item.platformMinutes||{}).some(v=>(Number(v)||0)>0))delete rec.games[k];
      }
    }
  };
  cleanRecords(g.activity);cleanRecords(g.recoveredMonths);
  g.latestSources=(g.latestSources||[]).filter(x=>!(String(x?.platform||'').toLowerCase()==='ubisoft'&&isMotorfest(x)));
  delete g.ubisoftMotorfestPlayerId;delete g.ubisoftMotorfestSourceKey;delete g.ubisoftMotorfestMinutes;
  delete g.motorfestSnapshot;delete g.motorfestPendingPc;
  g.ubisoftCorrectionVersion=UBISOFT_CORRECTION_VERSION;
}
function chooseUbisoftPcIdentity(g,games){
  const crew2=games.filter(x=>isUbisoft(x)&&isCrew2(x)&&(Number(x.minutes)||0)>0);
  const savedPlayer=String(g.ubisoftPcPlayerId||'');
  let chosen=savedPlayer?crew2.find(x=>String(x.masterPlayerId||'')===savedPlayer)||null:null;
  if(!chosen){
    chosen=crew2.slice().sort((a,b)=>{
      const da=Math.abs((Number(a.minutes)||0)-5940),db=Math.abs((Number(b.minutes)||0)-5940);
      if(da!==db)return da-db;
      return String(a.masterPlayerId||'').localeCompare(String(b.masterPlayerId||''));
    })[0]||null;
  }
  if(!chosen&&savedPlayer)chosen=games.find(x=>isUbisoft(x)&&String(x.masterPlayerId||'')===savedPlayer)||null;
  if(chosen){
    g.ubisoftPcPlayerId=String(chosen.masterPlayerId||'');
    g.ubisoftCrew2SourceKey=chosen.sourceKey;
    g.ubisoftCrew2Minutes=Number(chosen.minutes)||0;
    g.ubisoftIdentityAnchor=savedPlayer&&String(chosen.masterPlayerId||'')===savedPlayer?'crew2-pc-saved-identity':'crew2-pc-99h-initial';
  }
  return chosen;
}
function sameUbisoftAccount(x,identity){
  if(!identity||!isUbisoft(x))return false;
  const selectedPlayer=String(identity.masterPlayerId||''),rowPlayer=String(x.masterPlayerId||'');
  if(selectedPlayer&&rowPlayer)return selectedPlayer===rowPlayer;
  return x.sourceKey===identity.sourceKey;
}
function shift(date,n){const [y,m,d]=String(date).split('-').map(Number);return new Date(Date.UTC(y,m-1,d+n)).toISOString().slice(0,10);}
function trackedByGamePlatform(g,start,end){
  const out=new Map();
  for(const [date,rec] of Object.entries(g.activity||{})){
    if(date<start||date>end)continue;
    for(const item of Object.values(rec.games||{})){
      const k=item.key||keyTitle(item.title);
      for(const [platform,value] of Object.entries(item.platformMinutes||{})){
        const id=`${k}|${platform}`;out.set(id,(out.get(id)||0)+(Number(value)||0));
      }
    }
  }
  return out;
}
function addRecovered(rec,source,minutes,reason){
  if(minutes<=0)return;
  const k=keyTitle(source.title),item=rec.games[k]||{key:k,title:displayTitle(source.title),platformMinutes:{},lastPlayed:'',image:source.image||'',reasons:{}};
  item.platformMinutes[source.platform]=(item.platformMinutes[source.platform]||0)+minutes;
  item.lastPlayed=maxDate(item.lastPlayed,source.lastPlayed);
  if(!item.image&&source.image)item.image=source.image;
  item.reasons[source.platform]=reason;
  rec.games[k]=item;
}
function recoverBaselineMonth(g,next,date,data){
  if(g.monthRecoveryVersion===RECOVERY_VERSION)return;
  if(!g.baselineDate||g.baselineDate.slice(0,7)!==date.slice(0,7))return;
  if(!data.exophase?.ok&&!data.steam?.ok)return;
  const month=g.baselineDate.slice(0,7),monthStart=`${month}-01`,tracked=trackedByGamePlatform(g,g.baselineDate,date),rec={games:{},cutoffDate:date,baselineDate:g.baselineDate,updatedAt:now(),note:'Defensible pre-baseline recovery only. Steam recent-two-week time and games first played this month can be recovered; older long-running games remain partial.'};
  const recentStart=shift(date,-13);
  for(const source of next){
    if(!source.countMinutes)continue;let candidate=0,reason='';
    const recent=Math.max(0,Number(source.recentMinutes)||Math.round((Number(source.hoursLast2Weeks)||0)*60));
    if(source.platform==='steam'&&recent>0&&recentStart>=monthStart){candidate=recent;reason='Steam recent two-week playtime';}
    if(source.firstPlayed&&String(source.firstPlayed)>=monthStart&&String(source.firstPlayed)<=date&&(Number(source.minutes)||0)>candidate){candidate=Number(source.minutes)||0;reason='Entire lifetime falls after first-played date this month';}
    if(candidate<=0)continue;const id=`${keyTitle(source.title)}|${source.platform}`,already=tracked.get(id)||0,recovered=Math.max(0,candidate-already);addRecovered(rec,source,recovered,reason);
  }
  g.recoveredMonths||={};g.recoveredMonths[month]=rec;g.monthRecoveryVersion=RECOVERY_VERSION;
}
function steamFallbackSource(x){return{...x,sourceKey:`steam:exophase:${x.masterPlayerId||'player'}:${x.masterId||keyTitle(x.title)}`,sourceFamily:'steam',platform:'steam',countMinutes:true};}
function maxMotorfestMinutes(games,platforms){
  let best=0;
  for(const x of games){if(!isMotorfest(x)||!platforms.includes(String(x.platform||'').toLowerCase()))continue;best=Math.max(best,Number(x.minutes)||0);}
  return best;
}
function motorfestDerived(data,exoGames,previous){
  if(!data.exophase?.ok||!data.ubisoftMotorfest?.ok)return{ok:false,error:data.ubisoftMotorfest?.error||'Motorfest sources unavailable',source:previous||null};
  const total=Math.max(0,Number(data.ubisoftMotorfest.totalMinutes)||0),ps5=maxMotorfestMinutes(exoGames,['ps5','playstation']),xbox=maxMotorfestMinutes(exoGames,['xbox']),nintendo=maxMotorfestMinutes(exoGames,['nintendo']),pc=total-ps5-xbox-nintendo;
  if(total<=0)return{ok:false,error:'Ubisoft Motorfest returned no playtime',source:previous||null};
  if(pc<0)return{ok:false,error:'Motorfest platform totals exceed Ubisoft total; verify whether Switch hours are included in Ubisoft Playtime',source:previous||null,total,ps5,xbox,nintendo};
  const modified=String(data.ubisoftMotorfest.lastModified||''),lastPlayed=/^\d{4}-\d{2}-\d{2}/.test(modified)?modified.slice(0,10):'';
  return{ok:true,total,ps5,xbox,nintendo,pc,source:{sourceKey:MOTORFEST_PC_SOURCE_KEY,sourceFamily:'ubisoft-derived',title:'The Crew Motorfest',minutes:pc,firstPlayed:'',lastPlayed,platform:'ubisoft',environment:'ubisoft-derived',image:'',countMinutes:true,derived:true,derivedFrom:{ubisoftTotalMinutes:total,ps5Minutes:ps5,xboxMinutes:xbox,nintendoMinutes:nintendo}}};
}
function addDeltaGame(deltaGames,title,platform,minutes,lastPlayed='',image=''){
  minutes=Math.max(0,Number(minutes)||0);if(!minutes)return;
  const k=keyTitle(title),item=deltaGames[k]||{key:k,title:displayTitle(title),platformMinutes:{},lastPlayed:'',image:image||''};
  item.platformMinutes[platform]=(item.platformMinutes[platform]||0)+minutes;item.lastPlayed=maxDate(item.lastPlayed,lastPlayed);if(!item.image&&image)item.image=image;deltaGames[k]=item;
}
function consumePending(pending,minutes){
  let left=Math.max(0,Number(minutes)||0);const out=pending.map(x=>({...x,minutes:Math.max(0,Number(x.minutes)||0)}));
  for(let i=out.length-1;i>=0&&left>0;i--){const n=out[i].minutes;if(left>=n){left-=n;out.splice(i,1);}else{out[i].minutes=n-left;left=0;}}
  return out.filter(x=>x.minutes>0);
}
function reconcileMotorfestActivity(g,mf,date,deltaGames){
  if(!mf?.ok)return;
  const current={version:'total-minus-console-v2',total:mf.total,ps5:mf.ps5,xbox:mf.xbox,nintendo:mf.nintendo,pc:mf.pc,capturedAt:now()},previous=g.motorfestSnapshot;
  let pending=Array.isArray(g.motorfestPendingPc)?g.motorfestPendingPc.filter(x=>(Number(x.minutes)||0)>0):[];
  // The previous snapshot used the same Ubisoft global total, but had no Nintendo component.
  if(previous?.version===current.version||previous?.version==='total-minus-console-v1'){
    const dTotal=current.total-(Number(previous.total)||0),dPs5=current.ps5-(Number(previous.ps5)||0),dXbox=current.xbox-(Number(previous.xbox)||0),dNintendo=current.nintendo-(Number(previous.nintendo)||0),unexplained=dTotal-dPs5-dXbox-dNintendo;
    if(unexplained>0)pending.push({minutes:unexplained,date,createdAt:now()});
    else if(unexplained<0)pending=consumePending(pending,-unexplained);
  }
  const cutoff=Date.now()-MOTORFEST_PENDING_GRACE_MS,keep=[];
  for(const chunk of pending){
    const t=Date.parse(chunk.createdAt||'');
    // Since Switch 2 launched, unexplained Ubisoft hours could belong to Nintendo.
    // Never silently relabel them PC, even if the Nintendo/Exophase feed is delayed.
    if(chunk.date<MOTORFEST_SWITCH_LAUNCH&&Number.isFinite(t)&&t<=cutoff)addDeltaGame(deltaGames,'The Crew Motorfest','ubisoft',chunk.minutes,mf.source?.lastPlayed||'');
    else keep.push(chunk);
  }
  pending=keep;
  const unverified=pending.reduce((n,x)=>n+(Number(x.minutes)||0),0);
  // Keep unverified time separate from PC so the site never claims Switch activity as PC activity.
  mf.source.minutes=Math.max(0,mf.pc-unverified);
  mf.unverifiedMinutes=unverified;
  g.motorfestSnapshot=current;g.motorfestPendingPc=pending;
  g.ubisoftMotorfestDiagnostics={totalMinutes:mf.total,ps5Minutes:mf.ps5,xboxMinutes:mf.xbox,nintendoMinutes:mf.nintendo,pcResidualMinutes:mf.pc,verifiedPcMinutes:mf.source.minutes,unverifiedMinutes:unverified,formula:'Ubisoft total - PS5 - Xbox - Nintendo - unverified (PC only)',updatedAt:now()};
}
// One reported session per game with positive playtime delta per refresh.
// Its key uses the game's cumulative platform snapshots, not a random refresh
// timestamp, so retries and two devices seeing the same increase cannot double count.
export function reportedSessionEvents(deltaGames,next,capturedAt,date){
  const fingerprint=text=>{let hash=2166136261;for(let i=0;i<text.length;i++){hash^=text.charCodeAt(i);hash=Math.imul(hash,16777619)}return(hash>>>0).toString(16).padStart(8,'0')};
  return Object.entries(deltaGames||{}).flatMap(([gameKey,item])=>{
    const minutes=Object.values(item.platformMinutes||{}).reduce((a,b)=>a+Math.max(0,Number(b)||0),0);
    if(minutes<=0||!permitsDatedGamePlay(date,item.title||gameKey))return [];
    const sources=(next||[]).filter(x=>keyTitle(x.title)===gameKey&&x.countMinutes!==false&&Number.isFinite(Number(x.minutes)))
      .map(x=>[String(x.sourceKey||x.platform||''),Math.max(0,Number(x.minutes)||0)]).sort((a,b)=>a[0].localeCompare(b[0]));
    const snapshot=JSON.stringify({gameKey,sources});
    return[{id:'gaming-snapshot:'+fingerprint(snapshot),date,title:item.title||gameKey,gameKey,minutes:Math.round(minutes),
      platformMinutes:{...(item.platformMinutes||{})},capturedAt:String(capturedAt||now()),source:'game-playtime-increase'}];
  });
}

function process(data){
  const g=gaming();cleanInvalidMotorfestInference(g);
  const previous=new Map((g.latestSources||[]).map(x=>[x.sourceKey,x])),next=[],exoSteam=[];let ubiIdentity=null,keptUbisoft=[],mf=null;
  if(data.exophase?.ok){
    const steamLast={},steamFirst={},exoGames=data.exophase.games||[];ubiIdentity=chooseUbisoftPcIdentity(g,exoGames);
    for(const x of exoGames)if(isSteam(x)){steamLast[keyTitle(x.title)]=x.lastPlayed||'';steamFirst[keyTitle(x.title)]=x.firstPlayed||'';exoSteam.push(x);}
    for(const x of exoGames){
      if(isSteam(x))continue;
      if(isUbisoft(x)){
        if(isMotorfest(x))continue;
        if(!sameUbisoftAccount(x,ubiIdentity))continue;
        const kept={...x,sourceFamily:'exophase',platform:'ubisoft',countMinutes:true};
        next.push(kept);keptUbisoft.push(kept);continue;
      }
      next.push({...x,sourceFamily:'exophase',countMinutes:true});
    }
    const previousMf=(g.latestSources||[]).find(x=>x.sourceKey===MOTORFEST_PC_SOURCE_KEY)||null;mf=motorfestDerived(data,exoGames,previousMf);
    if(mf.source){next.push(mf.source);if(mf.ok)keptUbisoft.push(mf.source);}
    g._steamLast=steamLast;g._steamFirst=steamFirst;g.exophasePlayerId=data.exophase.playerId||g.exophasePlayerId||'';
    g.ubisoftLiveDiagnostics={pagesRead:data.exophase.pagesRead||0,pageSizes:data.exophase.pageSizes||[],candidates:data.exophase.crewCandidates||data.exophase.ubisoftCandidates||[],identityAnchor:g.ubisoftIdentityAnchor||'',selected:ubiIdentity?{title:ubiIdentity.title,minutes:Number(ubiIdentity.minutes)||0,sourceKey:ubiIdentity.sourceKey,masterPlayerId:ubiIdentity.masterPlayerId||'',platformTokens:ubiIdentity.platformTokens||[]}:null,keptGames:keptUbisoft.map(x=>({title:x.title,minutes:Number(x.minutes)||0,masterPlayerId:x.masterPlayerId||'',sourceKey:x.sourceKey,derived:Boolean(x.derived)})),updatedAt:now()};
  }else{
    next.push(...(g.latestSources||[]).filter(x=>x.sourceFamily==='exophase'||x.sourceFamily==='ubisoft-derived'));
  }

  const steamAdded=new Set();
  if(data.steam?.ok){
    for(const x of data.steam.games||[]){if(mf?.source&&isMotorfest(x))continue;const k=keyTitle(x.title);steamAdded.add(k);next.push({...x,sourceFamily:'steam',platform:'steam',countMinutes:true,firstPlayed:x.firstPlayed||g._steamFirst?.[k]||'',lastPlayed:maxDate(x.lastPlayed,g._steamLast?.[k])});}
  }
  for(const x of exoSteam){if(mf?.source&&isMotorfest(x))continue;const k=keyTitle(x.title);if(!steamAdded.has(k)&&(Number(x.minutes)||0)>0){next.push(steamFallbackSource(x));steamAdded.add(k);}}
  if(!data.steam?.ok&&!exoSteam.length)next.push(...(g.latestSources||[]).filter(x=>x.sourceFamily==='steam'));

  // A partial response must not erase a previously observed platform total.
  // Direct cumulative counters never move backwards on an ordinary refresh.
  const direct=x=>x.sourceFamily==='exophase'&&x.platform!=='ubisoft'||x.sourceFamily==='steam';
  const keys=new Set(next.map(x=>x.sourceKey));
  for(const old of previous.values())if(direct(old)&&!keys.has(old.sourceKey)){
    // Steam can change from a fallback key to its official app ID; avoid duplicating that game.
    if(next.some(x=>x.sourceFamily===old.sourceFamily&&x.platform===old.platform&&keyTitle(x.title)===keyTitle(old.title)&&((old.sourceFamily==='steam')||(old.masterId&&x.masterId===old.masterId&&x.masterPlayerId===old.masterPlayerId))))continue;
    next.push(old);keys.add(old.sourceKey);
  }
  for(let i=0;i<next.length;i++){
    const cur=next[i],old=previous.get(cur.sourceKey);if(!direct(cur)||!old)continue;
    if(Number(cur.minutes)<Number(old.minutes))next[i]={...cur,minutes:old.minutes,lastPlayed:maxDate(cur.lastPlayed,old.lastPlayed),firstPlayed:old.firstPlayed||cur.firstPlayed};
  }
  const first=!g.baselineDate,date=localToday(),deltaGames={};
  if(!first){
    for(const cur of next){
      if(cur.sourceKey===MOTORFEST_PC_SOURCE_KEY)continue;
      const old=previous.get(cur.sourceKey);if(!old){
         // Motorfest did not exist on Nintendo before 2026-10-08, so its first Nintendo reading is entirely new time.
         if(cur.platform==='nintendo'&&isMotorfest(cur)&&!g.motorfestNintendoInitialized)addDeltaGame(deltaGames,cur.title,cur.platform,Number(cur.minutes)||0,cur.lastPlayed,cur.image);
         continue;
       }const delta=(Number(cur.minutes)||0)-(Number(old.minutes)||0);if(delta<=0)continue;addDeltaGame(deltaGames,cur.title,cur.platform,delta,cur.lastPlayed,cur.image);
    }
    reconcileMotorfestActivity(g,mf,date,deltaGames);
  }else if(mf?.ok){
    reconcileMotorfestActivity(g,mf,date,deltaGames);
  }
  if(first)g.baselineDate=date;
  else if(Object.keys(deltaGames).length){
    const rec=g.activity[date]||{games:{},updatedAt:now()};
    for(const [k,item] of Object.entries(deltaGames)){const old=rec.games[k]||{key:k,title:item.title,platformMinutes:{},lastPlayed:'',image:item.image};for(const [p,v] of Object.entries(item.platformMinutes))old.platformMinutes[p]=(old.platformMinutes[p]||0)+v;old.lastPlayed=maxDate(old.lastPlayed,item.lastPlayed);rec.games[k]=old;}
    rec.updatedAt=now();g.activity[date]=rec;
  }
  if(mf?.ok&&mf.unverifiedMinutes>0){
    next.push({sourceKey:MOTORFEST_UNATTRIBUTED_SOURCE_KEY,sourceFamily:'ubisoft-derived',title:'The Crew Motorfest',minutes:mf.unverifiedMinutes,firstPlayed:'',lastPlayed:mf.source?.lastPlayed||'',platform:'unattributed',environment:'ubisoft-derived',image:'',countMinutes:true,derived:true});
  }else if(!mf?.ok){
    const lastUnverified=(g.latestSources||[]).find(x=>x.sourceKey===MOTORFEST_UNATTRIBUTED_SOURCE_KEY);
    if(lastUnverified)next.push(lastUnverified);
  }
  if(next.some(x=>x.platform==='nintendo'&&isMotorfest(x)))g.motorfestNintendoInitialized=true;
  recoverBaselineMonth(g,next,date,data);
  // Playtime increases still feed dated hours and records. They must not
  // generate gaming sessions; a diary entry provides the start evidence.
  // Old snapshot events remain readable for compatibility, but no longer count.
  g.latestSources=next;g.lastRefreshAt=data.capturedAt||now();if(data.exophase?.ok)g.lastExophaseSuccessAt=data.capturedAt||now();if(data.exophase?.ok&&data.steam?.ok&&data.ubisoftMotorfest?.ok)g.lastRefreshLocalDate=date;g.liveSourceVersion=PC_SOURCE_VERSION;g.liveStatus={exophase:data.exophase||{},steam:data.steam||{},ubisoftMotorfest:data.ubisoftMotorfest||{}};saveGaming(g);
  return{first,ubiIdentity,keptUbisoft,motorfest:mf,added:Object.values(deltaGames).reduce((n,x)=>n+Object.values(x.platformMinutes).reduce((a,b)=>a+b,0),0)};
}
async function runRefresh({manual=false,onDone=null}={}){
  try{
    if(manual)toast('Refreshing gaming accounts…');
    const g=gaming(),knownId=String(g.exophasePlayerId||g.liveStatus?.exophase?.playerId||''),params=new URLSearchParams({_ : String(Date.now())});
    if(/^\d{1,20}$/.test(knownId))params.set('exophasePlayerId',knownId);
    const r=await fetch(`/api/gaming/live?${params}`,{credentials:'same-origin',cache:'no-store'}),data=await r.json();if(!r.ok)throw new Error(data.error||`Gaming refresh failed (${r.status})`);
    const result=process(data),errors=[data.exophase?.ok?'':`Exophase: ${data.exophase?.error||'unavailable'}`,data.steam?.ok?'':`Steam: ${data.steam?.error||'unavailable'}`,data.ubisoftMotorfest?.ok?'':`Ubisoft Motorfest: ${data.ubisoftMotorfest?.error||'unavailable'}`].filter(Boolean),crew2=result.keptUbisoft.find(isCrew2),crew2Minutes=Number(crew2?.minutes)||0;
    if(data.exophase?.ok&&!result.ubiIdentity)errors.push('Ubisoft PC identity unavailable');
    if(data.exophase?.ok&&result.ubiIdentity&&crew2Minutes<=0)errors.push('Ubisoft PC Crew 2 returned no playtime');
    if(result.motorfest&&!result.motorfest.ok&&data.ubisoftMotorfest?.ok)errors.push(`Motorfest split: ${result.motorfest.error}`);
    if(manual)toast(errors.length?`Refresh saved with partial data · ${errors.join(' · ')}`:result.first?'Gaming baseline established. Future playtime changes will feed Month/Year automatically.':'Gaming refreshed.',errors.length?'bad':'good');
    onDone?.(data,result);return data;
  }catch(e){if(manual)toast(e.message,'bad');return null;}
}
export function refreshGaming(options={}){
  if(inFlight)return inFlight;
  lastAttemptAt=Date.now();
  inFlight=runRefresh(options).finally(()=>{inFlight=null;});
  return inFlight;
}
export function autoRefreshGaming(){
  const g=gaming(),last=Date.parse(g.lastRefreshAt||'')||0,exo=Date.parse(g.lastExophaseSuccessAt||'')||0;
  if(inFlight||Date.now()-lastAttemptAt<REFRESH_INTERVAL_MS)return;
  if(g.liveSourceVersion!==PC_SOURCE_VERSION||g.lastRefreshLocalDate!==localToday()||Date.now()-last>=REFRESH_INTERVAL_MS||Date.now()-exo>=REFRESH_INTERVAL_MS)refreshGaming({manual:false});
}
