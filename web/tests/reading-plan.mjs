import assert from 'node:assert/strict';

// Two browser sessions share a server-side plan and reading history.
export async function readingPlan(browser, account, origin) {
  const otherDevice=await browser.newContext({storageState:await account.storageState(),locale:'en-US',viewport:{width:390,height:844}});
  const first=await account.newPage(), second=await otherDevice.newPage();
  try {
    const path=origin+'/settings?lang=en#reading-plan';
    const me=await (await account.request.get(origin+'/api/v1/me')).json();
    const scoped=[];
    first.on('request',r=>{if(['/api/v1/plugins/reading-plan','/api/v1/reading-plan'].includes(new URL(r.url()).pathname)) scoped.push(r.headers()['x-lampbean-owner']);});
    await first.goto(path);
    const toggle=page=>page.getByRole('switch',{name:'Enable reading plan',exact:true});
    await toggle(first).click();
    await first.getByLabel('Plan name',{exact:true}).fill('Morning pages');
    await first.getByLabel('Daily reading minutes').fill('12');
    await first.getByRole('button',{name:'Create plan'}).click();
    await first.getByText('Morning pages',{exact:true}).waitFor();
    await second.goto(path);
    await second.getByText('Morning pages',{exact:true}).waitFor();
    const progress=second.getByRole('progressbar',{name:"Today's reading plan progress"});
    assert.equal(await progress.getAttribute('aria-valuetext'),'0 of 12 min read');
    await first.goto(origin+'/stats?lang=en');
    await first.getByRole('button',{name:'Edit goal'}).click();
    await first.getByRole('switch',{name:'Track reading time'}).click();
    const saved=first.waitForRequest(req=>req.method()==='PUT' && new URL(req.url()).pathname==='/api/v1/stats/goal');
    await first.getByRole('button',{name:'Save',exact:true}).click();
    assert.equal((await saved).headers()['x-lampbean-owner'],me.id);
    await first.getByText('Reading activity is paused. New reading time will not be counted.').waitFor();
    await first.getByRole('button',{name:'Edit goal'}).click();
    await first.getByRole('switch',{name:'Track reading time'}).click();
    await first.getByRole('button',{name:'Save',exact:true}).click();
    await first.getByText('Reading activity is paused. New reading time will not be counted.').waitFor({state:'detached'});
    await first.getByRole('link',{name:'Manage plan'}).click();
    await first.getByText('Morning pages',{exact:true}).waitFor();
    await first.getByRole('button',{name:'Edit plan'}).click();
    await first.waitForFunction(()=>document.activeElement?.value==='Morning pages');
    const minutes=first.getByLabel('Daily reading minutes');
    await minutes.fill('14');
    await second.getByRole('button',{name:'Edit plan'}).click();
    await second.getByLabel('Plan name',{exact:true}).fill('Updated elsewhere');
    await second.getByRole('button',{name:'Save plan'}).click();
    await second.getByText('Updated elsewhere',{exact:true}).waitFor();
    await first.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await first.getByRole('button',{name:'Keep editing draft'}).waitFor();
    assert.equal(await minutes.inputValue(),'14');
    assert.equal(await first.getByLabel('Plan name',{exact:true}).inputValue(),'Morning pages');
    await first.getByRole('button',{name:'Keep editing draft'}).click();
    let release;
    const gate=new Promise(resolve=>{release=resolve;});
    await first.route('**/api/v1/reading-plan',async route=>{await gate;await route.continue();},{times:1});
    await first.getByRole('button',{name:'Save plan'}).click();
    try {
      assert.ok(await minutes.isDisabled());
      assert.ok(await first.getByLabel('Plan name',{exact:true}).isDisabled());
    } finally {release();}
    await first.getByText('0 of 14 min read',{exact:true}).waitFor();
    await first.waitForFunction(()=>document.activeElement?.textContent==='Edit plan');
    await second.reload();
    await second.getByText('Morning pages',{exact:true}).waitFor();
    assert.ok(scoped.length && scoped.every(owner=>owner===me.id));
    const guard=origin+'/api/v1/plugins/reading-plan', headers={'X-Lampbean-Owner':'different-account'};
    assert.equal((await account.request.get(guard,{headers})).status(),403);
    const snapshot=await (await account.request.get(guard)).json();
    assert.equal((await account.request.put(guard,{headers,data:{enabled:false,revision:snapshot.revision}})).status(),403);
    assert.equal((await account.request.put(origin+'/api/v1/reading-plan',{headers,data:{name:'Rejected',minutes:10,revision:snapshot.revision}})).status(),403);
    assert.deepEqual(await (await account.request.get(guard)).json(),snapshot);
    const goal=origin+'/api/v1/stats/goal';
    const before=await (await account.request.get(goal)).json();
    assert.equal((await account.request.put(goal,{headers,data:{enabled:false,minutes:2}})).status(),403);
    assert.deepEqual(await (await account.request.get(goal)).json(),before);
    await toggle(second).click();
    await second.getByText('Morning pages',{exact:true}).waitFor({state:'detached'});
    await first.reload();
    await toggle(first).waitFor();
    assert.equal(await toggle(first).getAttribute('aria-checked'),'false');
    await toggle(first).click();
    await first.getByText('Morning pages',{exact:true}).waitFor();
  } finally {
    await first.close();
    await otherDevice.close();
  }
}
