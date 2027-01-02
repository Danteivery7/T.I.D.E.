// Only a signed GitHub Actions identity for the owner's exact scheduled workflow
// can trigger this fixed, write-only operation. No shared password or diary data in CI.
import {json} from '../../_lib/auth.js';
import {prepareTomorrowDiary} from '../../_lib/diary-day.js';
const ISS='https://token.actions.githubusercontent.com';
export const AUD='https://t-i-d-e.pages.dev/api/tide/morning-template';
const WORKFLOW='Danteivery7/T.I.D.E./.github/workflows/morning-template.yml@refs/heads/main';
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
const parse=s=>JSON.parse(new TextDecoder().decode(decode(s)));
export async function verifyMorningIdentity(token,{now=Date.now(),getKeys=async()=>{
 const r=await fetch(ISS+'/.well-known/jwks',{headers:{accept:'application/json'}});
 if(!r.ok)throw Error('Identity keys unavailable');
 return (await r.json()).keys;
}}={}){
 try{
  if(typeof token!=='string'||token.length>16000||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))return false;
  const [h,p,s]=token.split('.'),header=parse(h),c=parse(p),seconds=Math.floor(now/1000);
  if(header.alg!=='RS256'||typeof header.kid!=='string'||c.iss!==ISS||c.aud!==AUD||
    c.repository_id!=='1344064107'||c.repository_owner_id!=='207053112'||
    c.sub!=='repo:Danteivery7/T.I.D.E.:ref:refs/heads/main'||c.ref!=='refs/heads/main'||
    c.workflow_ref!==WORKFLOW||!['schedule','workflow_dispatch'].includes(c.event_name)||
    !Number.isFinite(c.exp)||!Number.isFinite(c.iat)||c.exp<=seconds||c.iat>seconds+60||c.iat<seconds-900||
    (c.nbf!==undefined&&(!Number.isFinite(c.nbf)||c.nbf>seconds+60)))return false;
  const jwk=(await getKeys()).find(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256'));
  if(!jwk)return false;
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(s),new TextEncoder().encode(h+'.'+p));
 }catch{return false}
}
export function onRequestGet(){return json({error:'POST only.'},405,{allow:'POST'})}
export async function onRequestPost({request,env}){
 const token=(request.headers.get('authorization')||'').match(/^Bearer ([^\s]+)$/i)?.[1];
 if(!await verifyMorningIdentity(token))return json({error:'Unauthorized.'},401);
 if(!env?.TIDE_DB)return json({error:'Database unavailable.'},503);
 try{return json(await prepareTomorrowDiary(env))}
 catch{return json({error:'Morning template not prepared; existing diary was not replaced.'},503)}
}
