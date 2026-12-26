import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveExophaseId} from '../functions/api/gaming/live.js';

const db = state => ({prepare: sql => {
  assert.match(sql,/tide_gaming_state/);
  return {bind: id => {
    assert.equal(id,1);
    return {first: async()=>({json:JSON.stringify(state)})};
  }};
}});

test('configured and persisted Exophase IDs bypass profile scraping',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async()=>{throw Error('profile fetch must not run');};
  try{
    assert.equal(await resolveExophaseId({EXOPHASE_PLAYER_ID:'12345',TIDE_DB:db({exophasePlayerId:'45678'})}),'12345');
    assert.equal(await resolveExophaseId({TIDE_DB:db({exophasePlayerId:'45678'})},'99999'),'45678');
    assert.equal(await resolveExophaseId({TIDE_DB:db({liveStatus:{exophase:{playerId:'67890'}}})}),'67890');
    assert.equal(await resolveExophaseId({TIDE_DB:{prepare(){throw Error('missing table');}}},'98765'),'98765');
  }finally{globalThis.fetch=original;}
});
test('no saved ID: reports blocked profile without inventing identity',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async()=>new Response('blocked',{status:403});
  try{await assert.rejects(resolveExophaseId({},'invalid'),/profile lookup returned 403/);}
  finally{globalThis.fetch=original;}
});
