import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function adminMetrics(page, origin, capture = async () => {}) {
  const ctx=page.context(), request=ctx.request, url=origin+'/api/v1/admin/metrics';
  const anonymous=await ctx.browser().newContext();
  try {
    assert.equal((await anonymous.request.get(url)).status(),401);
    const password=randomUUID(), name='Metrics member '+randomUUID().slice(0,8);
    assert.ok((await request.post(origin+'/api/v1/users',{data:{name,password,role:'member'}})).ok());
    assert.ok((await anonymous.request.post(origin+'/api/v1/auth/login',{data:{name,password}})).ok());
    assert.equal((await anonymous.request.get(url)).status(),403);
    const guest=await anonymous.newPage(); await guest.goto(origin+'/admin?lang=en#metrics');
    await guest.getByRole('heading',{name:'Bookshelf',exact:true}).waitFor();
    assert.equal(await guest.getByRole('tab',{name:'System status'}).count(),0);
  } finally { await anonymous.close(); }

  let hits=0;
  const record=req=>{ if(req.url()===url) hits++; };
  page.on('request',record);
  try {
    await page.goto(origin+'/admin?lang=en');
    await page.getByRole('heading',{name:'Library members',exact:false}).waitFor();
    assert.equal(hits,0);
    const tabs=page.getByRole('tablist',{name:'Administration sections'});
    async function noVerticalOverflow() {
      assert.ok(await tabs.evaluate(row=>row.scrollHeight===row.clientHeight),'Admin tabs fit without vertical scrolling.');
    }
    await noVerticalOverflow();
    const read=page.waitForResponse(r=>r.url()===url);
    await page.getByRole('tab',{name:'System status',exact:true}).click();
    const first=await (await read).json();
    const metrics=page.locator('.admin-metrics');
    await metrics.locator('dd').first().waitFor();
    if (first.cache_hits + first.cache_misses === 0) await metrics.getByText('No requests yet',{exact:true}).waitFor();

    const blank=await ctx.newPage(); await blank.setContent('<p>One page for the render cache.</p>');
    const pdf=await blank.pdf({width:'240px',height:'240px'}); await blank.close();
    const upload=await request.post(origin+'/api/v1/docs?name=cache-metrics.pdf',{headers:{'Content-Type':'application/octet-stream'},data:pdf});
    assert.ok(upload.ok()); const book=await upload.json();
    const image=origin+'/api/v1/docs/'+book.id+'/pages/0/img?scale=0.5';
    for (let i=0;i<2;i++) assert.ok((await request.get(image)).ok());
    const again=page.waitForResponse(r=>r.url()===url);
    await page.getByRole('button',{name:'Refresh metrics'}).click(); const current=await (await again).json();
    assert.ok(current.cache_hits>first.cache_hits && current.cache_misses>first.cache_misses);
    const requests=current.cache_hits+current.cache_misses;
    const rate=new Intl.NumberFormat('en',{style:'percent',maximumFractionDigits:1}).format(current.cache_hits/requests);
    await metrics.getByText(rate,{exact:true}).waitFor();
    await metrics.getByText(current.cache_hits+' hits / '+requests+' requests',{exact:true}).waitFor();
    await capture('admin-desktop.png',page);
    await page.setViewportSize({width:320,height:750});
    const currentTab=tabs.getByRole('tab',{name:'System status'});
    await currentTab.focus();
    await page.keyboard.press('ArrowLeft');
    const registration=tabs.getByRole('tab',{name:'Registration'});
    assert.ok(await registration.evaluate(tab=>document.activeElement===tab));
    await page.keyboard.press('Enter');
    await page.waitForURL('**#registration');
    await noVerticalOverflow();
    await page.setViewportSize({width:390,height:844}); await page.goto(origin+'/admin?lang=zh-CN#metrics');
    await page.locator('.admin-metric-totals').waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await capture('admin-phone.png',page);
    // Simulate an unavailable filesystem and a failed refresh independently of the installed worker.
    const edge=await ctx.browser().newContext({serviceWorkers:'block'});
    try {
      await edge.addCookies(await ctx.cookies(origin));
      const preview=await edge.newPage();
      await preview.route(url,route=>route.fulfill({json:{...current,library_bytes:null}}));
      await preview.goto(origin+'/admin?lang=zh-CN#metrics');
      const panel=preview.locator('.admin-metrics');
      await panel.getByText('暂不可用',{exact:true}).waitFor();
      await preview.unroute(url);
      await preview.route(url,route=>route.fulfill({status:503,contentType:'application/json',body:'{}'}));
      await preview.getByRole('button',{name:'刷新指标'}).click();
      await panel.getByRole('alert').getByText('刷新失败，以下是上一次读取的指标。').waitFor();
    } finally { await edge.close(); }
    await request.delete(origin+'/api/v1/docs/'+book.id);
  } finally {page.off('request',record);await page.setViewportSize({width:1230,height:800});}
}
