import assert from 'node:assert/strict';

// A separate browser store exercises other key scopes and a one-time token without
// retaining credentials in the offline worker data used by the main browser suite.
export async function profileTokens(browser, account, origin) {
  const context = await browser.newContext({
    storageState:await account.storageState(), serviceWorkers:'block', locale:'en-US',
    viewport:{width:390,height:844}, permissions:['clipboard-read','clipboard-write'],
  });
  try {
    const page = await context.newPage(), requests = [];
    let keys=[{id:'a',name:'OPDS reader',scope:'opds'},{id:'b',name:'Desktop assistant',scope:'mcp'}];
    await page.route('**/api/v1/keys**', async route => {
      const req=route.request();
      if (req.method()==='GET') return route.fulfill({json:keys});
      if (req.method()==='POST') {
        const input=req.postDataJSON();
        requests.push(input);
        const key={...input,id:'c'};
        keys.push(key);
        return route.fulfill({json:{...key,token:'browser-fixture-once'}});
      }
      assert.equal(req.method(),'DELETE');
      assert.equal(new URL(req.url()).pathname,'/api/v1/keys/c');
      keys=keys.filter(row=>row.id!=='c');
      return route.fulfill({status:204});
    });
    await page.goto(origin+'/settings?lang=en#account');
    const panel=page.getByRole('dialog',{name:'Profile',exact:true});
    const summary=panel.getByText('MCP access tokens',{exact:true});
    await summary.click();
    await panel.getByText('Desktop assistant',{exact:true}).waitFor();
    assert.equal(await panel.getByText('OPDS reader').count(),0);
    await panel.getByRole('button',{name:'Copy URL'}).click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),origin+'/mcp');
    await panel.getByLabel('Token name').fill('Tablet');
    await panel.getByRole('button',{name:'Create token'}).click();
    const secret=panel.getByLabel('Access token',{exact:true});
    await secret.waitFor();
    assert.deepEqual(requests,[{name:'Tablet',scope:'mcp'}]);
    await panel.getByRole('button',{name:'Copy token'}).click();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'browser-fixture-once');
    await summary.click();
    await summary.click();
    await panel.getByRole('button',{name:'Revoke · Tablet'}).click();
    assert.equal(await secret.count(),0);
    await panel.getByRole('button',{name:'Cancel',exact:true}).click();
    await panel.getByRole('button',{name:'Revoke · Tablet'}).click();
    await panel.getByRole('button',{name:'Confirm revocation'}).click();
    await panel.getByText('Token revoked.').waitFor();
    assert.equal(keys.length,2);
    await context.setOffline(true);
    await panel.getByText('Connect to manage MCP tokens.').waitFor();
    assert.equal(await panel.getByRole('button',{name:'Create token'}).count(),0);
  } finally {await context.close();}
}
