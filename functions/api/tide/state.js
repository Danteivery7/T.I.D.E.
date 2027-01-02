import { comparePassword,isAuthenticated,json } from '../../_lib/auth.js';
import { mergeAndWrite,readCloud,validState } from '../../_lib/state.js';
import { readDiaryDay,readCloudWithDiary,writeDiaryDay,DiaryConflict,prepareTomorrowDiary,easternTomorrow } from '../../_lib/diary-day.js';
import { cloudStorageFailure } from '../../_lib/cloud-errors.js';

const DATE_RE=/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const clean=(value,max=12000)=>String(value??'').trim().slice(0,max);

function easternDate(value){
  const raw=clean(value,160);
  if(DATE_RE.test(raw))return raw;

  const parsed=raw?new Date(raw):new Date();
  const date=Number.isNaN(parsed.getTime())?new Date():parsed;
  const parts=new Intl.DateTimeFormat('en-US',{
    timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'
  }).formatToParts(date);
  const get=type=>parts.find(part=>part.type===type)?.value||'';
  const normalized=`${get('year')}-${get('month')}-${get('day')}`;
  return DATE_RE.test(normalized)?normalized:'';
}

async function normalAuthorize(context){return isAuthenticated(context.env,context.request)}
async function shortcutAuthorize(context,body={}){
  if(await isAuthenticated(context.env,context.request))return true;
  const code=body?.code||context.request.headers.get('x-tide-access-code')||'';
  return comparePassword(context.env,code);
}

const shortcutInitialized=new WeakMap();
async function ensureShortcutQueue(env){
  let pending=shortcutInitialized.get(env.TIDE_DB);
  if(pending)return pending;
  pending=env.TIDE_DB.prepare(`CREATE TABLE IF NOT EXISTS tide_shortcut_queue (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`).run().catch(error=>{shortcutInitialized.delete(env.TIDE_DB);throw error;});
  shortcutInitialized.set(env.TIDE_DB,pending);return pending;
}

async function queueShortcutEntry(context,date,text){
  await ensureShortcutQueue(context.env);
  const id=crypto.randomUUID();
  const createdAt=new Date().toISOString();
  await context.env.TIDE_DB
    .prepare('INSERT INTO tide_shortcut_queue (id,date,text,created_at) VALUES (?1,?2,?3,?4)')
    .bind(id,date,text,createdAt).run();
  return {ok:true,queued:true,id,date};
}

async function flushShortcutQueue(context,onlyDate=null){
  await ensureShortcutQueue(context.env);
  const query=onlyDate
    ?context.env.TIDE_DB.prepare('SELECT id,date,text FROM tide_shortcut_queue WHERE date=?1 ORDER BY created_at ASC').bind(onlyDate)
    :context.env.TIDE_DB.prepare('SELECT id,date,text FROM tide_shortcut_queue ORDER BY created_at ASC');
  const pending=(await query.all()).results||[];
  if(!pending.length)return;
  // Existing pre-migration shortcut IDs are still honored. New shortcut writes
  // are idempotent in the per-date row and do not rewrite the large snapshot.
  const current=await readCloud(context.env);
  const already=new Set(current.state?.settings?.shortcutAppliedIds||[]);
  for(const row of pending){
    const id=clean(row.id,120),date=clean(row.date,10),text=clean(row.text,4000);
    if(!id||!DATE_RE.test(date)||!text)continue;
    if(!already.has(id))await writeDiaryDay(context.env,{date,text,operationId:id,append:true});
    await context.env.TIDE_DB.prepare('DELETE FROM tide_shortcut_queue WHERE id=?1').bind(id).run();
  }
}

export async function onRequestGet(context){
  const url=new URL(context.request.url);
  const shortcut=url.searchParams.get('shortcut')==='1';

  if(shortcut){
    if(!await shortcutAuthorize(context))return json({error:'Unauthorized.'},401);
    return json({ok:true});
  }

  if(!await normalAuthorize(context))return json({error:'Unauthorized.'},401);
  try{
    const date=url.searchParams.get('diary');
    if(date!==null){
      if(!DATE_RE.test(date))return json({error:'Invalid date.'},400);
      // Only tomorrow's own read may trigger this fallback. Never block normal reads on preparation.
      if(date===easternTomorrow())await prepareTomorrowDiary(context.env).catch(()=>{});
      // Verify the saved date before doing any optional shortcut/history work.
      const receipt=await readDiaryDay(context.env,date);
      if(receipt.source==='day-row'){
        if(typeof context.waitUntil==='function')context.waitUntil(flushShortcutQueue(context,date).catch(()=>{}));
        return json(receipt);
      }
      try{await flushShortcutQueue(context,date);}catch{ /* retry later; queue remains */ }
      return json(await readDiaryDay(context.env,date));
    }
    await flushShortcutQueue(context);
    await prepareTomorrowDiary(context.env).catch(()=>{});
    const current=await readCloudWithDiary(context.env);
    return json({state:current.state,etag:current.etag});
  }catch(error){const failure=cloudStorageFailure(error);return json({error:failure.error,code:failure.code,retryAt:failure.retryAt||null},failure.status)}
}

export async function onRequestPost(context){
  const url=new URL(context.request.url);
  const shortcut=url.searchParams.get('shortcut')==='1';
  let body;try{body=await context.request.json()}catch{return json({error:'Invalid JSON.'},400)}

  if(shortcut){
    if(!await shortcutAuthorize(context,body))return json({error:'Unauthorized.'},401);
    const date=easternDate(body?.date),text=clean(body?.text,4000);
    if(!date)return json({error:'Invalid date.'},400);
    if(!text)return json({error:'Text is required.'},400);
    try{return json(await queueShortcutEntry(context,date,text))}
    catch(error){return json({error:error?.message||'Shortcut queue request failed.'},500)}
  }

  if(!await normalAuthorize(context))return json({error:'Unauthorized.'},401);
  try{
    if(url.searchParams.has('diary')){
      const date=url.searchParams.get('diary');
      if(!DATE_RE.test(date)||typeof body?.text!=='string'||body.text.length>100000||typeof body.operationId!=='string'||!body.operationId||body.operationId.length>160)return json({error:'Invalid diary save.'},400);
      try{return json(await writeDiaryDay(context.env,{date,text:body.text,operationId:body.operationId,baseStamp:body.baseStamp,baseText:body.baseText,localStamp:body.localStamp,recover:body.recover===true,baseRevisions:body.baseRevisions}));}
      catch(error){if(error instanceof DiaryConflict)return json({error:error.message},409);throw error;}
    }
    if(!validState(body?.state))return json({error:'Invalid T.I.D.E. state.'},400);
    const saved=await mergeAndWrite(context.env,body.state);
    const merged=await readCloudWithDiary(context.env);
    return json({ok:true,state:merged.state,etag:merged.etag||saved.etag});
  }catch(error){const failure=cloudStorageFailure(error);return json({error:failure.error,code:failure.code,retryAt:failure.retryAt||null},failure.status)}
}
