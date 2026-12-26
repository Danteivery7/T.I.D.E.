import { isAuthenticated, json } from '../../_lib/auth.js';

const EXOPHASE_USER='danteivery';
const STEAM_ID='76561199195640502';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/151 Safari/537.36';
const UBISOFT_PROFILE_ID='8faa07b7-9af4-48ea-8425-a03af1cace58';
const MOTORFEST_SPACE_ID='214f082f-df82-47ed-8308-2dd21eaf5eb4';
const DEFAULT_UBISOFT_APP_ID='314d4fef-e568-454a-ae06-43e3bece12a6';
const UBISOFT_TOKEN_KEY='ubisoft_remember_me';

function dateFromUnix(value){const n=Number(value)||0;return n>0?new Date(n*1000).toISOString().slice(0,10):'';}
function playMinutes(game){
  const u=game?.playtimeUnits;
  if(u&&(u.hours!=null||u.minutes!=null)){
    const structured=Math.max(0,Math.round((Number(u.hours)||0)*60)+(Number(u.minutes)||0));
    if(structured>0)return structured;
  }
  const s=String(game?.playtime||'').replace(/,/g,'.'),h=Number(s.match(/([\d.]+)\s*h/i)?.[1]||0),m=Number(s.match(/(\d+)\s*m/i)?.[1]||0);
  return Math.max(0,Math.round(h*60)+m);
}
function platformTokens(game){return(game?.meta?.platforms||[]).flatMap(p=>[p?.slug,p?.name]).filter(Boolean).map(x=>String(x).toLowerCase());}
function environmentFor(game){
  const explicit=String(game?.meta?.environment_slug||game?.environment_slug||game?.environment||'').toLowerCase();
  if(explicit)return explicit;
  const endpoint=String(game?.meta?.endpoint_awards||game?.endpoint_awards||'').toLowerCase(),canonical=String(game?.meta?.canonical_url||game?.canonical_url||'').toLowerCase(),tokens=platformTokens(game),has=x=>tokens.some(t=>t.includes(x)),haystack=`${endpoint} ${canonical}`;
  if(/uplay|ubisoft/.test(haystack)||has('uplay')||has('ubisoft'))return'uplay';
  if(/steam/.test(haystack)||has('steam'))return'steam';
  if(/psn|playstation|ps5|ps4/.test(haystack)||has('playstation')||has('ps5')||has('ps4'))return'psn';
  if(/xbox/.test(haystack)||has('xbox'))return'xbox';
  if(/switch|nintendo/.test(haystack)||has('switch')||has('nintendo'))return'nintendo';
  if(/origin|\bea\b/.test(haystack)||has('origin')||has('ea'))return'ea';
  if(/epic/.test(haystack)||has('epic'))return'epic';
  if(/gog/.test(haystack)||has('gog'))return'gog';
  if(/windows/.test(haystack)||has('windows'))return'windows';
  return'';
}
function platformFor(game,environment=environmentFor(game)){
  const env=String(environment||'').toLowerCase(),tokens=platformTokens(game),joined=tokens.join(' '),has=x=>tokens.some(t=>t.includes(x));
  const ps5=/\bps\s*5\b|playstation\s*5|playstation5/.test(joined),ps4=/\bps\s*4\b|playstation\s*4|playstation4/.test(joined),playstation=ps5||ps4||has('playstation')||has('psn');
  const xbox=/xbox\s*(one|series|360)|\bxbox\b/.test(joined),nintendo=/nintendo|switch/.test(joined),steam=has('steam'),windows=/\bwindows\b|\bpc\b/.test(joined);
  if(ps5&&!ps4)return'ps5';
  if(ps4&&!ps5)return'ps4';
  if(playstation)return'playstation';
  if(xbox)return'xbox';
  if(nintendo)return'nintendo';
  if(steam)return'steam';
  if(env.includes('xbox'))return'xbox';
  if(env==='ps5')return'ps5';
  if(env==='ps4')return'ps4';
  if(env==='psn'||env.includes('playstation'))return'playstation';
  if(env.includes('nintendo')||env.includes('switch'))return'nintendo';
  if(env.includes('steam'))return'steam';
  if(env.includes('uplay')||env.includes('ubisoft'))return'ubisoft';
  if(env==='origin'||env==='ea')return'ea';
  if(env==='gog')return'gog';
  if(env==='epic')return'epic';
  if(env==='windows'||windows)return'windows';
  return env||'other';
}
function normalizeExophaseGame(g,index=0){
  const title=String(g?.meta?.title||g?.title||'').trim();if(!title)return null;
  const environment=environmentFor(g),masterId=g?.master_id||g?.id||g?.meta?.master_id||null,masterPlayerId=g?.master_playerid||g?.master_player_id||g?.player_id||null,canonicalUrl=String(g?.meta?.canonical_url||g?.canonical_url||''),endpointAwards=String(g?.meta?.endpoint_awards||g?.endpoint_awards||'');
  return{sourceKey:`exophase:${environment||'unknown'}:${masterPlayerId||'player'}:${masterId||index}`,title,minutes:playMinutes(g),firstPlayed:dateFromUnix(g?.firstplayed),lastPlayed:dateFromUnix(g?.lastplayed_utc||g?.lastplayed),platform:platformFor(g,environment),environment,image:g?.resource_standard||g?.resource_tile||g?.meta?.image||'',canonicalUrl,endpointAwards,masterId,masterPlayerId,platformTokens:platformTokens(g),source:'exophase-api'};
}
function validExophaseId(value){const id=String(value??'').trim();return /^\d{1,20}$/.test(id)&&!/^0+$/.test(id)?id:'';}
export async function resolveExophaseId(env,knownId=''){
  // A successful earlier refresh persists the public API player ID in gaming state.
  // Never scrape the public HTML profile again when that ID is already available.
  const configured=validExophaseId(env?.EXOPHASE_PLAYER_ID);
  if(configured)return configured;
  try{
    if(env?.TIDE_DB){
      const row=await env.TIDE_DB.prepare('SELECT json FROM tide_gaming_state WHERE id=?1').bind(1).first();
      const saved=row?.json?JSON.parse(row.json):null;
      const id=validExophaseId(saved?.exophasePlayerId)||validExophaseId(saved?.liveStatus?.exophase?.playerId);
      if(id)return id;
    }
  }catch{/* Existing local snapshot or profile discovery can still recover the ID. */}
  const local=validExophaseId(knownId);if(local)return local;
  const r=await fetch(`https://www.exophase.com/user/${EXOPHASE_USER}/`,{headers:{'user-agent':UA,'accept':'text/html,application/xhtml+xml','accept-language':'en-US,en;q=0.9','cache-control':'no-cache'}}),text=await r.text();
  if(!r.ok)throw new Error(`profile lookup returned ${r.status}; no saved Exophase player ID available`);
  const m=text.match(/playerProfileId\s*[=:]\s*['"]?([0-9]+)/i)||text.match(/"playerProfileId"\s*:\s*"?([0-9]+)/i)||text.match(/public\/player\/([0-9]+)/i);
  const id=validExophaseId(m?.[1]);if(!id)throw new Error('player id was not exposed by the profile page');return id;
}
async function exophase(env,knownId){
  // Refresh must bypass any intermediary cache; source freshness is still controlled by Exophase.
  try{
    const playerId=await resolveExophaseId(env,knownId),games=[],pageSizes=[],seen=new Set();
    for(let page=1;page<=200;page++){
      const u=`https://api.exophase.com/public/player/${encodeURIComponent(playerId)}/games?page=${page}&environment=&sort=1&showHidden=0&me=0&query=`,r=await fetch(u,{headers:{'user-agent':UA,'accept':'application/json, text/plain, */*','x-requested-with':'XMLHttpRequest','referer':'https://www.exophase.com/','cache-control':'no-cache'}});
      if(!r.ok)throw new Error(`games feed returned ${r.status} on page ${page}`);
      const body=await r.json();if(!body?.success||!Array.isArray(body.games))throw new Error(`Invalid Exophase games response on page ${page}`);
      const rows=body.games;pageSizes.push(rows.length);if(!rows.length)break;
      let added=0;
      for(let i=0;i<rows.length;i++){const item=normalizeExophaseGame(rows[i],games.length+i);if(item&&!seen.has(item.sourceKey)){seen.add(item.sourceKey);games.push(item);added++;}}
      if(!added)throw new Error(`Exophase repeated a page (${page})`);
      if(rows.length<50)break;
      if(page===200)throw new Error('Exophase pagination exceeded safety limit');
    }
    if(!games.length)throw new Error('Exophase returned no games; existing snapshots retained');
    const crewCandidates=games.filter(x=>/the crew 2|motorfest/i.test(x.title)).map(x=>({title:x.title,minutes:x.minutes,sourceKey:x.sourceKey,masterPlayerId:x.masterPlayerId,masterId:x.masterId,environment:x.environment,platform:x.platform,platformTokens:x.platformTokens,canonicalUrl:x.canonicalUrl}));
    const ubisoftCandidates=crewCandidates.filter(x=>x.platform==='ubisoft');
    return{ok:true,playerId,games,pagesRead:pageSizes.filter(n=>n>0).length,pageSizes,crewCandidates,ubisoftCandidates};
  }catch(error){return{ok:false,error:String(error?.message||error),games:[]};}
}

async function ensureServiceTokenTable(env){
  if(!env?.TIDE_DB)return;
  await env.TIDE_DB.prepare(`CREATE TABLE IF NOT EXISTS tide_service_tokens (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`).run();
}
async function readServiceToken(env,key){
  if(!env?.TIDE_DB)return'';
  await ensureServiceTokenTable(env);
  const row=await env.TIDE_DB.prepare('SELECT value FROM tide_service_tokens WHERE key=?1').bind(key).first();
  return String(row?.value||'').trim();
}
async function writeServiceToken(env,key,value){
  if(!env?.TIDE_DB||!value)return;
  await ensureServiceTokenTable(env);
  await env.TIDE_DB.prepare(`INSERT INTO tide_service_tokens (key,value,updated_at) VALUES (?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`).bind(key,String(value),new Date().toISOString()).run();
}
async function createUbisoftSession(appId,rememberMe){
  const r=await fetch('https://public-ubiservices.ubi.com/v3/profiles/sessions',{
    method:'POST',
    headers:{'accept':'application/json','content-type':'application/json','authorization':`rm_v1 t=${rememberMe}`,'ubi-appid':appId,'origin':'https://connect.ubisoft.com','referer':'https://connect.ubisoft.com/','user-agent':UA},
    body:JSON.stringify({rememberMe:true})
  });
  let body={};try{body=await r.json();}catch{}
  if(!r.ok||!body?.ticket)throw new Error(`Ubisoft session returned ${r.status}${body?.message?`: ${body.message}`:''}`);
  return body;
}
async function ubisoftSession(env){
  const appId=String(env?.UBISOFT_APP_ID||DEFAULT_UBISOFT_APP_ID).trim(),seed=String(env?.UBISOFT_REMEMBER_ME_TICKET||'').trim(),stored=await readServiceToken(env,UBISOFT_TOKEN_KEY),candidates=[stored,seed].filter((x,i,a)=>x&&a.indexOf(x)===i);
  if(!candidates.length)throw new Error('UBISOFT_REMEMBER_ME_TICKET is not configured');
  let body=null,lastError=null;
  for(const rememberMe of candidates){try{body=await createUbisoftSession(appId,rememberMe);break;}catch(error){lastError=error;}}
  if(!body)throw lastError||new Error('Ubisoft session could not be created');
  if(body.rememberMeTicket){try{await writeServiceToken(env,UBISOFT_TOKEN_KEY,body.rememberMeTicket);}catch{}}
  return{ticket:String(body.ticket),sessionId:String(body.sessionId||''),appId};
}
async function ubisoftMotorfest(env){
  try{
    const session=await ubisoftSession(env),u=new URL(`https://public-ubiservices.ubi.com/v1/profiles/${UBISOFT_PROFILE_ID}/stats`);
    u.searchParams.set('spaceId',MOTORFEST_SPACE_ID);u.searchParams.set('statNames','Playtime');
    const headers={'accept':'application/json','authorization':`Ubi_v1 t=${session.ticket}`,'ubi-appid':session.appId,'ubi-requestedplatformtype':'uplay','ubi-localecode':'en-US','origin':'https://connect.ubisoft.com','referer':'https://connect.ubisoft.com/','user-agent':UA};
    if(session.sessionId)headers['ubi-sessionid']=session.sessionId;
    const r=await fetch(u.toString(),{headers});
    let body={};try{body=await r.json();}catch{}
    if(!r.ok)throw new Error(`Playtime request returned ${r.status}${body?.message?`: ${body.message}`:''}`);
    const stat=body?.stats?.Playtime,totalSeconds=Number(stat?.value);
    if(!Number.isFinite(totalSeconds)||totalSeconds<0)throw new Error('Playtime response did not contain a valid value');
    return{ok:true,profileId:UBISOFT_PROFILE_ID,spaceId:MOTORFEST_SPACE_ID,totalSeconds:Math.floor(totalSeconds),totalMinutes:Math.floor(totalSeconds/60),startDate:stat?.startDate||null,endDate:stat?.endDate||null,lastModified:stat?.lastModified||null,source:'ubisoft-stats'};
  }catch(error){return{ok:false,error:String(error?.message||error),profileId:UBISOFT_PROFILE_ID,spaceId:MOTORFEST_SPACE_ID};}
}

function decodeXml(s){return String(s||'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'\"').replace(/&#39;/g,"'");}
function tag(block,name){const m=block.match(new RegExp(`<${name}>([\\s\\S]*?)<\\/${name}>`,'i'));return decodeXml(m?.[1]||'').trim();}
function titleKey(value){return String(value||'').replace(/[™®©]/g,'').replace(/[^a-z0-9]+/gi,' ').trim().toLowerCase();}
function addSteam(map,row,source='steam-page'){
  const appId=Number(row?.appid??row?.appID??row?.appId)||0,title=String(row?.name||row?.title||'').trim(),minutes=Math.max(0,Math.round(Number(row?.playtime_forever??row?.minutes??0)||0)),recentMinutes=Math.max(0,Math.round(Number(row?.playtime_2weeks??row?.recentMinutes??0)||0));
  if(!appId&&!title)return;
  const key=appId?`app:${appId}`:`title:${titleKey(title)}`,existing=map.get(key),iconHash=String(row?.img_icon_url||'').trim(),image=String(row?.image||row?.logo||'').trim()||(appId&&iconHash?`https://media.steampowered.com/steamcommunity/public/images/apps/${appId}/${iconHash}.jpg`:''),lastPlayed=row?.lastPlayed||dateFromUnix(row?.rtime_last_played),firstPlayed=row?.firstPlayed||'';
  const next={sourceKey:appId?`steam:${appId}`:`steam:title:${titleKey(title)}`,appId:appId||null,title:title||existing?.title||`Steam ${appId}`,minutes,recentMinutes,hoursLast2Weeks:recentMinutes/60,firstPlayed,lastPlayed,platform:'steam',environment:'steam',image,source};
  if(!existing||next.minutes>existing.minutes)map.set(key,{...existing,...next,firstPlayed:existing?.firstPlayed||next.firstPlayed,lastPlayed:String(existing?.lastPlayed||'')>String(next.lastPlayed||'')?existing.lastPlayed:next.lastPlayed,image:next.image||existing?.image||''});
  else{if(lastPlayed&&lastPlayed>String(existing.lastPlayed||''))existing.lastPlayed=lastPlayed;if(!existing.firstPlayed&&firstPlayed)existing.firstPlayed=firstPlayed;if(recentMinutes>Number(existing.recentMinutes||0)){existing.recentMinutes=recentMinutes;existing.hoursLast2Weeks=recentMinutes/60;}map.set(key,existing);}
}
async function steamOfficial(env,map){
  const key=String(env?.STEAM_API_KEY||'').trim();if(!key)return false;
  const u=new URL('https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/');u.searchParams.set('key',key);u.searchParams.set('steamid',STEAM_ID);u.searchParams.set('include_appinfo','1');u.searchParams.set('include_played_free_games','1');u.searchParams.set('format','json');
  const r=await fetch(u.toString(),{headers:{'user-agent':UA,'accept':'application/json'}});if(!r.ok)throw new Error(`Steam Web API returned ${r.status}`);
  const rows=(await r.json())?.response?.games;if(!Array.isArray(rows)||!rows.length)throw new Error('Steam Web API returned no owned games');for(const row of rows)addSteam(map,row,'steam-web-api');return true;
}
function parseJsonStringLiteral(text,marker){const start=text.indexOf(marker);if(start<0)return null;const tail=text.slice(start+marker.length),m=tail.match(/^\s*\(\s*("(?:\\.|[^"\\])*")\s*\)/);if(!m)return null;try{return JSON.parse(m[1]);}catch{return null;}}
function balancedJson(text,marker){const start=text.indexOf(marker);if(start<0)return null;let i=start+marker.length;while(i<text.length&&text[i]!=='['&&text[i]!=='{')i++;if(i>=text.length)return null;const open=text[i],close=open==='['?']':'}';let depth=0,quote='',escape=false;for(let j=i;j<text.length;j++){const c=text[j];if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c===quote)quote='';continue;}if(c==='"'||c==="'"){quote=c;continue;}if(c===open)depth++;else if(c===close){depth--;if(depth===0)return text.slice(i,j+1);}}return null;}
function collectSteam(value,map,depth=0){if(value==null||depth>12)return;if(Array.isArray(value)){for(const x of value)collectSteam(x,map,depth+1);return;}if(typeof value==='object'){if((value.appid!=null||value.appID!=null||value.appId!=null)&&(value.playtime_forever!=null||value.minutes!=null))addSteam(map,value);for(const v of Object.values(value))collectSteam(v,map,depth+1);return;}if(typeof value==='string'&&value.length<8000000){const t=value.trim();if((t.startsWith('{')||t.startsWith('['))&&(t.includes('OwnedGames')||t.includes('rgGames')||t.includes('playtime_forever'))){try{collectSteam(JSON.parse(t),map,depth+1);}catch{}}}}
function parseSteamHtml(html,map){const renderText=parseJsonStringLiteral(html,'window.SSR.renderContext=JSON.parse');if(renderText)try{collectSteam(JSON.parse(renderText),map);}catch{}for(const marker of ['window.SSR.loaderData =','window.SSR.loaderData=','var rgGames =','var rgGames=']){const raw=balancedJson(html,marker);if(raw)try{collectSteam(JSON.parse(raw),map);}catch{}}const direct=html.match(/var\s+rgGames\s*=\s*(\[[\s\S]*?\])\s*;/);if(direct)try{collectSteam(JSON.parse(direct[1]),map);}catch{}}
function parseSteamXml(xml,map){for(const m of xml.matchAll(/<game>([\s\S]*?)<\/game>/gi)){const block=m[1],appId=tag(block,'appID'),title=tag(block,'name'),hrs=Number(tag(block,'hoursOnRecord').replace(/,/g,'')||0),recent=Number(tag(block,'hoursLast2Weeks').replace(/,/g,'')||0);if(!title||!appId)continue;addSteam(map,{appid:Number(appId),name:title,playtime_forever:Math.max(0,Math.round(hrs*60)),playtime_2weeks:Math.max(0,Math.round(recent*60)),logo:tag(block,'logo')},'steam-xml');}}
async function steam(env){
  const map=new Map(),methods=[],errors=[];try{if(await steamOfficial(env,map))methods.push('web-api');}catch(error){errors.push(String(error?.message||error));}
  const headers={'user-agent':UA,'accept':'text/html,application/xhtml+xml,application/xml;q=0.8','accept-language':'en-US,en;q=0.9'},urls=[`https://steamcommunity.com/profiles/${STEAM_ID}/games?tab=all&xml=1`,`https://steamcommunity.com/profiles/${STEAM_ID}/games?xml=1`,`https://steamcommunity.com/profiles/${STEAM_ID}/games?tab=all`],responses=await Promise.allSettled(urls.map(u=>fetch(u,{headers})));
  for(let i=0;i<responses.length;i++){const x=responses[i];if(x.status!=='fulfilled'||!x.value.ok)continue;const text=await x.value.text();if(i<2){parseSteamXml(text,map);methods.push(i===0?'xml-all':'xml');}else{parseSteamHtml(text,map);methods.push('community-page');}}
  const games=[...map.values()];if(!games.length)return{ok:false,error:errors[0]||'Steam public sources returned no owned-game playtime',games:[],method:methods.join('+')};return{ok:true,steamId:STEAM_ID,games,method:[...new Set(methods)].join('+')||'community',warnings:errors};
}
function mergeExophaseSteam(stm,exo){
  if(!exo?.ok)return stm;const exoSteam=(exo.games||[]).filter(x=>x.environment==='steam'||x.platform==='steam'),byTitle=new Map((stm.games||[]).map((x,i)=>[titleKey(x.title),i]));
  for(const x of exoSteam){const key=titleKey(x.title);if(!key)continue;const i=byTitle.get(key);if(i!=null){const cur=stm.games[i];if((Number(cur.minutes)||0)<=0&&(Number(x.minutes)||0)>0)cur.minutes=Number(x.minutes)||0;if(x.lastPlayed>String(cur.lastPlayed||''))cur.lastPlayed=x.lastPlayed;if(!cur.firstPlayed&&x.firstPlayed)cur.firstPlayed=x.firstPlayed;if(!cur.image&&x.image)cur.image=x.image;continue;}if((Number(x.minutes)||0)<=0)continue;byTitle.set(key,stm.games.length);stm.games.push({sourceKey:`steam:exophase:${x.masterPlayerId||'player'}:${x.masterId||key}`,appId:null,title:x.title,minutes:Number(x.minutes)||0,recentMinutes:0,hoursLast2Weeks:0,firstPlayed:x.firstPlayed||'',lastPlayed:x.lastPlayed||'',platform:'steam',environment:'steam',image:x.image||'',source:'exophase-steam-fallback'});}
  if(!stm.ok&&stm.games.length){stm.ok=true;stm.error='';stm.method='exophase-steam-fallback';}return stm;
}
export async function onRequestGet({env,request}){
  if(!(await isAuthenticated(env,request)))return json({error:'Connect T.I.D.E. Cloud Sync first.'},401);
  const knownId=new URL(request.url).searchParams.get('exophasePlayerId');
  const [exo,rawSteam,ubisoftMf]=await Promise.all([exophase(env,knownId),steam(env),ubisoftMotorfest(env)]),stm=mergeExophaseSteam(rawSteam,exo);
  return json({capturedAt:new Date().toISOString(),exophase:exo,steam:stm,ubisoftMotorfest:ubisoftMf,ruleNotes:{legacyPs4:'Frozen PS4 history remains separate from live platform sources.',ubisoft:'The Crew 2 uses Exophase device metadata so Xbox and PlayStation stay console sources. Motorfest uses Ubisoft total Playtime with separate PS5, Xbox, and Nintendo Exophase readings. Any unexplained growth after Switch 2 launch stays Unverified rather than being assigned to PC; Amazon Luna is intentionally not subtracted.',steam:'Steam Web API is used when configured; current Steam community data and Exophase Steam are automatic fallbacks.',history:'Sources expose cumulative playtime and first/last played dates. T.I.D.E. creates its own monthly history from snapshots and never fabricates unavailable historical hours.'}});
}
