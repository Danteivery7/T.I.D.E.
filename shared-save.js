import { applyCloudSnapshot, applyDayReceipt, cloudReadDay, cloudWriteDay, cloudPull, cloudStatus, hasNewerDiaryEntries, isDiaryContinuation, loadDraft, loadLocal, saveDraft } from './storage.js';

const root=document.querySelector('#view-root');
const toastRegion=document.querySelector('#toast-region');
const PENDING_KEY='tide_pending_cloud_save_v2';
let status={configured:false,authenticated:false};
let checking=null;
let committing=false;
let incomingCheck=false;
let lastFullPull=0;
const diaryStatus=new Map();

function toast(message,type='good'){
  const el=document.createElement('div');el.className=`toast ${type}`;el.textContent=message;toastRegion?.append(el);setTimeout(()=>el.remove(),4200);
}
function removeSaveToasts(){
  toastRegion?.querySelectorAll('.toast').forEach(el=>{
    const text=el.textContent?.trim()||'';
    if(/Day saved locally|Cloud sync complete|Saving across devices|Day saved across devices|Shared save failed|Cloud save not verified/i.test(text))el.remove();
  });
}
async function refreshStatus(force=false){
  if(checking&&!force)return checking;
  checking=cloudStatus().then(result=>{status=result||status;return status;}).finally(()=>{checking=null});
  return checking;
}
function selectedDate(){
  // The date input is the source of truth, including dates that have not happened yet.
  const inputDate=root?.querySelector('#today-date-jump')?.value;
  if(/^\d{4}-\d{2}-\d{2}$/.test(inputDate||''))return inputDate;
  const text=root?.querySelector('.day-nav-center h1')?.textContent?.trim();
  if(!text)return null;
  const d=new Date(`${text.replace(/^[A-Za-z]+,\s*/,'')} 12:00:00`);
  if(Number.isNaN(d.getTime()))return null;
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function currentPayload(){
  const date=selectedDate(),old=loadLocal().entries?.[date],queuedAt=new Date().toISOString();
  return {date,text:root?.querySelector('#day-editor')?.value||'',queuedAt,baseStamp:old?.updatedAt||'',baseText:old?.text||'',operationId:globalThis.crypto?.randomUUID?.()||queuedAt+'-'+Math.random()};
}
function setPending(payload){try{localStorage.setItem(PENDING_KEY,JSON.stringify(payload||currentPayload()));return true;}catch{return false;}}
function getPending(){try{return JSON.parse(localStorage.getItem(PENDING_KEY)||'null');}catch{return null;}}
function clearPending(){try{localStorage.removeItem(PENDING_KEY);}catch{}}
function decorate(){
  const note=root?.querySelector('#save-note');if(note)note.textContent=diaryStatus.get(selectedDate())||'Save Day verifies the selected date against Cloudflare. Typing remains local.';
  const auto=root?.querySelector('#autosync');if(auto){const label=auto.closest('label');if(label)label.style.display='none';}
  const pill=document.querySelector('#sync-pill span:last-child');if(pill&&status.authenticated)pill.textContent='Shared cloud ready';
}
function notifyIncoming(remote){
  const local=loadLocal();
  if(!hasNewerDiaryEntries(remote,local))return;
  const merged=applyCloudSnapshot(remote);
  document.dispatchEvent(new CustomEvent('tide:cloud-diary-updated',{detail:{state:merged}}));
}
function setDiaryStatus(date,message){if(date)diaryStatus.set(date,message);decorate();}
function publishDay(receipt,confirmed=false){const merged=applyDayReceipt(receipt,{confirmed});if(merged)document.dispatchEvent(new CustomEvent('tide:cloud-diary-updated',{detail:{state:merged,authoritativeDate:receipt.source==='day-row'||confirmed?receipt.date:null}}));return merged;}
function pendingIsSame(a,b){return a?.queuedAt===b?.queuedAt&&a?.date===b?.date&&a?.text===b?.text;}

async function commitPending({announce=true}={}){
  if(committing)return false;
  const pending=getPending();if(!pending)return true;
  committing=true;
  try{
    const fresh=await refreshStatus(true);
    if(!fresh.authenticated)throw new Error(fresh.configured?'Cloud Sync is not connected on this device.':'Shared Cloudflare storage is not configured.');
    if(announce){removeSaveToasts();toast('Saving across devices…');}
    // Send only this date, then read the exact text back independently.
    const local=loadLocal(),row=local.entries?.[pending.date];
    const request={...pending,operationId:pending.operationId||pending.queuedAt,localStamp:row?.updatedAt||pending.queuedAt};
    if(!pending.operationId){request.baseStamp=row?.updatedAt||pending.queuedAt;request.baseText='';}
    await cloudWriteDay(request);
    const receipt=await cloudReadDay(pending.date);
    if(!pendingIsSame(getPending(),pending))return false;
    if(receipt.entry?.text!==String(pending.text??'').trim())throw new Error('The independently read shared copy does not match your entry.');
    publishDay(receipt,true);
    setDiaryStatus(pending.date,'Cloudflare confirmed this exact entry ('+receipt.entry.text.length+' characters; '+receipt.etag+').');
    clearPending();
    status.authenticated=true;
    removeSaveToasts();
    if(announce)toast('Day saved across devices.');
    decorate();
    return true;
  }catch(error){
    if(pending?.date&&pendingIsSame(getPending(),pending)){
      try{const draft=loadDraft(pending.date);if(draft===null||draft===pending.text)saveDraft(pending.date,pending.text||'');}catch{}
    }
    if(/Unauthorized|not connected/i.test(String(error?.message||error)))status.authenticated=false;
    removeSaveToasts();
    setDiaryStatus(pending.date,'Cloudflare save NOT verified: '+error.message);
    if(announce)toast(`Cloud save not verified: ${error.message} Keep your local entry; T.I.D.E. will retry.`,'bad');
    return false;
  }finally{
    committing=false;
    // Another Save Day can happen while the first request is in flight.
    // Its pending marker must be independently confirmed, not erased.
    if(getPending()?.queuedAt!==pending?.queuedAt&&getPending())setTimeout(()=>void commitPending({announce:false}),0);
  }
}

async function pullNewerDiary(){
  if(incomingCheck||document.hidden)return;
  incomingCheck=true;
  try{
    const fresh=await refreshStatus(true);if(!fresh.authenticated)return;
    if(getPending()||committing)return;
    const date=selectedDate();
    if(date){
      let receipt=await cloudReadDay(date);
      if(getPending()||committing)return;
      const local=loadLocal().entries?.[date],remote=receipt.entry;
      // Recover an already-saved local-only continuation from an older build.
      // A shorter or divergent local copy must never overwrite shared text.
      if(receipt.source!=='day-row'&&local?.text&&(!remote||isDiaryContinuation(remote.text,local.text))){
        await cloudWriteDay({date,text:local.text,baseText:remote?.text||'',baseStamp:remote?.updatedAt||'',localStamp:local.updatedAt,operationId:'recovery-'+date+'-'+String(local.updatedAt||'')});
        receipt=await cloudReadDay(date);
        if(getPending()||committing)return;
      }
      publishDay(receipt);
      if(receipt.entry)setDiaryStatus(date,'Cloudflare read verified ('+receipt.entry.text.length+' characters; '+receipt.etag+').');
    }
    // A failed full-history upload cannot prevent the selected day from arriving.
    if(Date.now()-lastFullPull>=180000){lastFullPull=Date.now();const pulled=await cloudPull();if(!getPending()&&!committing)notifyIncoming(pulled.state);}
  }catch(error){if(!committing&&selectedDate())setDiaryStatus(selectedDate(),'Cloud sync check: '+error.message);}finally{incomingCheck=false;}
}

document.addEventListener('tide:view-rendered',decorate);
await refreshStatus();
decorate();
if(!location.hash.startsWith('#tide-recover=')){if(getPending())void commitPending({announce:false});else void pullNewerDiary();}

document.addEventListener('click',async event=>{
  const button=event.target.closest('#save-day');if(!button)return;
  const payload=currentPayload();
  if(!status.authenticated){
    event.preventDefault();event.stopImmediatePropagation();
    if(payload.date)saveDraft(payload.date,payload.text);
    const fresh=await refreshStatus(true);
    if(fresh.authenticated){button.click();return;}
    toast(fresh.configured?'Cloud Sync is not connected on this device. Open Settings and connect once; your draft is preserved.':'Shared Cloudflare storage is not configured. Your draft is preserved.','bad');
    return;
  }
  const prior=getPending();
  if(prior&&prior.date!==payload.date){
    event.preventDefault();event.stopImmediatePropagation();
    try{saveDraft(payload.date,payload.text);}catch{}
    toast('Another date is waiting for cloud confirmation. Your current draft is preserved.','bad');return;
  }
  if(!setPending(payload)){
    event.preventDefault();event.stopImmediatePropagation();
    toast('Cannot queue this save. Keep the editor open and copy your text before retrying.','bad');return;
  }
  setTimeout(()=>void commitPending({announce:true}),0);
},true);

document.addEventListener('click',event=>{
  if(event.target.closest('[data-view="today"],[data-view="settings"],#jump-today'))setTimeout(decorate,0);
},true);

window.addEventListener('online',()=>{if(location.hash.startsWith('#tide-recover='))return;if(getPending())void commitPending({announce:false});void pullNewerDiary();});
window.addEventListener('focus',()=>{if(location.hash.startsWith('#tide-recover='))return;if(getPending())void commitPending({announce:false});void pullNewerDiary();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!location.hash.startsWith('#tide-recover=')){if(getPending())void commitPending({announce:false});void pullNewerDiary();}});
setInterval(()=>{if(document.hidden||location.hash.startsWith('#tide-recover='))return;if(getPending())void commitPending({announce:false});else void pullNewerDiary();},30000);

// Recovery links contain the diary text only in the fragment. The static host
// never receives it; only the authenticated diary endpoint receives it after
// the user explicitly presses the restore button.
function installRecovery(){
  if(!location.hash.startsWith('#tide-recover='))return;
  let payload;
  try{payload=JSON.parse(decodeURIComponent(location.hash.slice('#tide-recover='.length)));}catch{return;}
  if(!/^\d{4}-\d{2}-\d{2}$/.test(payload?.date||'')||typeof payload.text!=='string'||payload.text.length>100000)return;
  if(document.querySelector('#tide-recovery-banner'))return;
  const banner=document.createElement('section');banner.id='tide-recovery-banner';
  banner.style.cssText='position:fixed;inset:auto 12px 12px;z-index:99999;background:#182333;color:#fff;border:1px solid #88a9d0;border-radius:12px;padding:16px;max-width:650px;margin:auto;box-shadow:0 8px 30px #0008';
  const message=document.createElement('p');message.textContent='Restore the supplied exact diary entry for '+payload.date+' ('+payload.text.trim().length+' characters). No other dates will be changed.';
  const button=document.createElement('button');button.className='button primary';button.textContent='Restore and verify in Cloudflare';
  const cancel=document.createElement('button');cancel.className='button ghost';cancel.textContent='Cancel';
  const finish=()=>{history.replaceState(null,'',location.pathname+location.search);banner.remove();};
  cancel.onclick=finish;
  button.onclick=async()=>{
    if(committing)return;
    committing=true;button.disabled=true;cancel.disabled=true;
    try{
      const fresh=await refreshStatus(true);
      if(!fresh.authenticated)throw new Error('Connect Cloud Sync in Settings on this same site, then press Restore again.');
      let base;
      try{base=(await cloudReadDay(payload.date)).entry;}catch{base=loadLocal().entries?.[payload.date];}
      const queued=getPending();
      if(queued?.date===payload.date&&String(queued.text||'').trim()!==payload.text.trim()){
        // Keep any conflicting local pending entry in a separate recovery copy.
        localStorage.setItem('tide_recovery_backup:'+payload.date,JSON.stringify(queued));
      }
      const oldDraft=loadDraft(payload.date);
      if(oldDraft!==null&&oldDraft.trim()!==payload.text.trim()&&!isDiaryContinuation(oldDraft,payload.text)){
        localStorage.setItem('tide_recovery_draft:'+payload.date,oldDraft);
      }
      const op=globalThis.crypto?.randomUUID?.()||'restore-'+Date.now();
      await cloudWriteDay({date:payload.date,text:payload.text,baseText:base?.text||'',baseStamp:base?.updatedAt||'',baseRevisions:base?.revisions||[],localStamp:loadLocal().entries?.[payload.date]?.updatedAt||'',operationId:op,recover:true});
      const proof=await cloudReadDay(payload.date);
      if(proof.source!=='day-row'||proof.entry?.text!==payload.text.trim())throw new Error('Cloudflare did not independently return the exact restored text.');
      if(getPending()?.date===payload.date)clearPending();
      try{localStorage.removeItem('tide_draft:'+payload.date);}catch{}
      publishDay(proof,true);
      setDiaryStatus(payload.date,'Cloudflare confirmed exact restored entry ('+proof.entry.text.length+' characters; '+proof.etag+').');
      message.textContent='Verified in Cloudflare: '+payload.date+' · '+proof.entry.text.length+' characters · '+proof.etag;
      button.textContent='Done — verified';cancel.textContent='Close';cancel.disabled=false;
      history.replaceState(null,'',location.pathname+location.search);
      toast('Exact diary entry restored and verified in Cloudflare.');
    }catch(error){message.textContent='Restore not verified: '+error.message;button.disabled=false;cancel.disabled=false;}
    finally{committing=false;}
  };
  banner.append(message,button,cancel);document.body.append(banner);
}
installRecovery();
window.addEventListener('hashchange',installRecovery);
