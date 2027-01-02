import { applyCloudSnapshot, applyDayReceipt, cloudReadDay, cloudWriteDay, cloudPull, cloudStatus, hasNewerDiaryEntries, isDiaryContinuation, loadDraft, loadLocal, saveDraft } from './storage.js';

const root=document.querySelector('#view-root');
const toastRegion=document.querySelector('#toast-region');
const PENDING_KEY='tide_pending_cloud_save_v2';
let status={configured:false,authenticated:false};
let checking=null;
let committing=false;
let incomingCheck=false;
let lastFullPull=0;
let lastDate=null;
let lastVisibleRead=0;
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
  const inputDate=root?.querySelector('#day-editor')?.dataset?.diaryDate||root?.querySelector('#today-date-jump')?.value;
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
    if(!pending.operationId){request.baseStamp=pending.queuedAt;request.baseText='';}
    await cloudWriteDay(request);
    const receipt=await cloudReadDay(pending.date);
    if(!pendingIsSame(getPending(),pending))return false;
    if(receipt.entry?.text!==String(pending.text??'').trim())throw new Error('The independently read shared copy does not match your entry.');
    clearPending();
    publishDay(receipt,true);
    setDiaryStatus(pending.date,'Cloudflare confirmed this exact entry ('+receipt.entry.text.length+' characters; '+receipt.etag+').');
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
  if(incomingCheck||document.hidden||committing)return;
  incomingCheck=true;
  const date=selectedDate();
  try{
    const fresh=await refreshStatus();if(!fresh.authenticated)return;
    if(date){
      const receipt=await cloudReadDay(date);
      if(committing||selectedDate()!==date)return;
      const pending=getPending();
      if(pending?.date===date&&receipt.entry){
        const queued=String(pending.text??'').trim(),remote=receipt.entry.text;
        // A completed or superseded save must not block receiving indefinitely.
        if(queued===remote||(!receipt.entry.autoMorningTemplate&&isDiaryContinuation(queued,remote))){
          clearPending();
          publishDay(receipt,true);
        }else if(!receipt.entry.autoMorningTemplate&&receipt.source==='day-row'&&pending.baseText!==remote&&!isDiaryContinuation(remote,queued)&&String(receipt.entry.updatedAt||'')>String(pending.queuedAt||'')){
          // Keep the exact rejected edit in a local draft; show the saved cloud
          // copy if the old draft is simply the stale saved editor content.
          try{localStorage.setItem('tide_recovery_backup:'+date,JSON.stringify(pending));}catch{}
          clearPending();
          publishDay(receipt,true);
        }
      }
      if(!getPending()||getPending()?.date!==date)publishDay(receipt);
      if(receipt.entry)setDiaryStatus(date,'Cloudflare read verified ('+receipt.entry.text.length+' characters; '+receipt.etag+').');
      lastVisibleRead=Date.now();
    }
    if(getPending()){void commitPending({announce:false});return;}
    // Independent full-history pulls never delay the current day's refresh.
    if(Date.now()-lastFullPull>=180000){
      lastFullPull=Date.now();
      void cloudPull({flush:false}).then(({state})=>{if(!getPending()&&!committing)notifyIncoming(state);}).catch(()=>{});
    }
  }catch(error){if(!committing&&date)setDiaryStatus(date,'Cloud sync check: '+error.message);if(getPending())void commitPending({announce:false});}
  finally{incomingCheck=false;}
}

document.addEventListener('tide:view-rendered',()=>{
  decorate();
  const date=selectedDate();
  if(date!==lastDate){lastDate=date;if(date)setTimeout(()=>void pullNewerDiary(),0);}
});
decorate();
void refreshStatus().then(()=>{decorate();void pullNewerDiary();});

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

window.addEventListener('online',()=>void pullNewerDiary());
window.addEventListener('focus',()=>void pullNewerDiary());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void pullNewerDiary();});
setInterval(()=>{if(!document.hidden&&Date.now()-lastVisibleRead>=9000)void pullNewerDiary();},10000);

