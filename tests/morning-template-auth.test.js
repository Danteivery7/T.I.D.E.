import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyMorningIdentity,AUD,onRequestGet,onRequestPost} from '../functions/api/tide/morning-template.js';
const now=Date.parse('2027-01-18T05:00:00Z');
const base={iss:'https://token.actions.githubusercontent.com',aud:AUD,repository_id:'1344064107',repository_owner_id:'207053112',sub:'repo:Danteivery7/T.I.D.E.:ref:refs/heads/main',ref:'refs/heads/main',workflow_ref:'Danteivery7/T.I.D.E./.github/workflows/morning-template.yml@refs/heads/main',event_name:'schedule',iat:now/1000,nbf:now/1000,exp:now/1000+300};
test('only a signed current token scoped to the exact repository, main and workflow is accepted',async()=>{
 const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'test',alg:'RS256'};
 const b64=x=>Buffer.from(x).toString('base64url');
 const token=async patch=>{
  const data=b64(JSON.stringify({alg:'RS256',kid:'test'}))+'.'+b64(JSON.stringify({...base,...patch}));
  return data+'.'+b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(data)));
 };
 const options={now,getKeys:async()=>[jwk]};
 assert.equal(await verifyMorningIdentity(await token({}),options),true);
 for(const patch of [{aud:'other'},{repository_id:'1'},{ref:'refs/heads/other'},{event_name:'pull_request'},{workflow_ref:'other'},{exp:now/1000-1}])assert.equal(await verifyMorningIdentity(await token(patch),options),false);
 const signed=await token({});const [h,p,s]=signed.split('.');const bad=h+'.'+p+'.'+(s[0]==='A'?'B':'A')+s.slice(1);
 assert.equal(await verifyMorningIdentity(bad,options),false);
});
test('public requests cannot initiate a diary write',async()=>{
 assert.equal(onRequestGet().status,405);
 assert.equal((await onRequestPost({request:new Request('https://example.test',{method:'POST'}),env:{TIDE_DB:{}}})).status,401);
});
