import assert from 'node:assert/strict';
import {otherDevicePlace} from '../assets/reader-handoff.js';

const local = {locator:{section:2,para:8}, updated_at:120};
const remote = {device_id:'phone', locator:{section:2,para:3}, updated_at:120};
assert.deepEqual(otherDevicePlace(local,remote,'desktop',false),remote.locator);
assert.deepEqual(otherDevicePlace({locator:local.locator},remote,'desktop',false),remote.locator);
assert.equal(otherDevicePlace(local,remote,'desktop',true),undefined);
assert.equal(otherDevicePlace(local,{...remote,updated_at:119},'desktop',false),undefined);
assert.equal(otherDevicePlace(local,{...remote,locator:local.locator},'desktop',false),undefined);
assert.equal(otherDevicePlace(local,remote,'phone',false),undefined);

export async function verifyBrowserHandoff(page, origin, user, book) {
  const base=origin+'/api/v1/docs/'+book.id+'/progress';
  const locator={kind:'reflow',v:1,section:0,para:0,offset:0};
  const response=await page.request.put(base,{data:{device_id:'other-device',locator,percent:0}});
  assert(response.ok(),await response.text());
  // Exercise a pre-upgrade IndexedDB checkpoint with no timestamp.
  await page.evaluate(async({user,id,locator})=>{
    const {shelfSession,readerSession,readerEntry}=await import('/assets/offline.js');
    const scope=await readerSession(await shelfSession(),user);
    await readerEntry(scope,'readwrite',store=>store.put(
      {device_id:'desktop',locator:{...locator,para:8},percent:0},[user,id,'position'].join('/')
    ),id);
    localStorage.setItem('lampbean.device','desktop');
  },{user,id:book.id,locator});
  await page.goto(origin+'/reader?id='+book.id+'&lang=en');
  const notice=page.locator('#notice');
  await notice.getByText('Another device saved a newer reading position').waitFor();
  // Restoring the local location must not automatically publish it over the newer checkpoint.
  await page.waitForTimeout(3300);
  assert.equal((await(await page.request.get(base)).json()).device_id,'other-device');
  await notice.getByRole('button').click();
  await notice.getByText('Back to previous position',{exact:false}).waitFor();
}
