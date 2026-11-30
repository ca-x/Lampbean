import assert from 'node:assert/strict';

export async function checkDrawingTools(context,origin){
  const page=await context.newPage(), api=origin+'/api/v1/docs';
  try{
    await page.setContent('<title>Markup proof</title><h1>Markup proof</h1><p>A passage for comparing marks.</p>');
    const picture=await page.screenshot();
    const pdf=await page.pdf({width:'450px',height:'600px'});
    const response=await context.request.post(api+'?name=Markup.pdf',{data:pdf,headers:{'Content-Type':'application/octet-stream'}});
    assert.ok(response.ok());
    const book=await response.json(),url=origin+'/reader?lang=en&id='+book.id;
    await page.goto(url);await page.locator('.reader.ready.pdf-workspace').waitFor();
    const sheet=page.locator('.pdfViewer .page[data-page="0"]'),panel=page.locator('#dialog');
    const marks=()=>context.request.get(api+'/'+book.id+'/annotations').then(r=>r.json());
    async function arm(tool){
      await page.locator('#tools').click();
      await panel.getByRole('button',{name:'Markup tools',exact:true}).click();
      await panel.getByRole('button',{name:tool,exact:true}).click();
      await panel.waitFor({state:'hidden'});
    }
    async function draw(x,y,xx,yy){
      const b=await sheet.boundingBox();
      await page.mouse.move(b.x+x*b.width,b.y+y*b.height);await page.mouse.down();
      await page.mouse.move(b.x+xx*b.width,b.y+yy*b.height,{steps:4});await page.mouse.up();
    }
    async function save(text){
      await panel.getByRole('textbox').fill(text);
      await panel.getByRole('button',{name:'Save',exact:true}).click();
      await panel.waitFor({state:'hidden'});
    }
    await arm('Arrow');await draw(.7,.35,.25,.6);await save('Point upstream');
    let [arrow]=await marks();
    assert.equal(arrow.style,'arrow');assert.ok(arrow.locator_start.points[0]>arrow.locator_start.points[2]);
    await sheet.getByRole('button',{name:'Arrow · Point upstream'}).focus();await page.keyboard.press('Enter');
    await panel.getByRole('radio',{name:'Rose'}).click();
    await panel.getByRole('button',{name:'Redraw on page'}).click();
    await draw(.2,.32,.75,.32);await save('Revised arrow');
    [arrow]=await marks();assert.equal(arrow.color,'rose');assert.equal(arrow.note,'Revised arrow');
    assert.ok(arrow.locator_start.points[0]<arrow.locator_start.points[2]);
    await page.reload();await page.locator('.reader.ready').waitFor();
    await sheet.getByRole('button',{name:'Arrow · Revised arrow'}).waitFor();
    await page.getByRole('button',{name:'Rotate clockwise'}).click();
    await sheet.getByRole('button',{name:'Arrow · Revised arrow'}).waitFor();
    await arm('Rectangle');await draw(.3,.3,.55,.6);await save('Box');
    await arm('Sticky note');await draw(.4,.5,.4,.5);await save('Margin note');
    await arm('Straight line');
    await page.keyboard.press('Enter');await page.keyboard.press('ArrowRight');await page.keyboard.press('Enter');
    await save('A line');
    const rows=await marks();assert.deepEqual(rows.map(n=>n.style).sort(),['arrow','line','rectangle','sticky']);
    const exported=await context.request.get(api+'/'+book.id+'/annotated.pdf');
    assert.ok(exported.ok());const bytes=await exported.body();assert.equal(bytes.subarray(0,4).toString(),'%PDF');
    await sheet.getByRole('button',{name:'Sticky note · Margin note'}).focus();await page.keyboard.press('Enter');
    await panel.getByRole('button',{name:'Delete',exact:true}).click();await panel.waitFor({state:'hidden'});
    await sheet.getByRole('button',{name:'Sticky note · Margin note'}).waitFor({state:'detached'});
    assert.equal((await marks()).length,3);
    await context.setOffline(true);
    try{
      await arm('Sticky note');await draw(.41,.48,.41,.48);await save('Offline margin');
      await sheet.getByRole('button',{name:'Sticky note · Offline margin'}).waitFor();
    }finally{await context.setOffline(false);}
    await page.waitForFunction(async path=>(await (await fetch(path)).json()).some(n=>n.note==='Offline margin'),api+'/'+book.id+'/annotations');

    const image=await context.request.post(api+'?name=Page.png',{data:picture,headers:{'Content-Type':'application/octet-stream'}});
    assert.ok(image.ok());const scan=await image.json();
    await page.goto(origin+'/reader?lang=en&id='+scan.id);
    await page.locator('.reader.ready .sheet img').waitFor();
    if(await page.locator('body').evaluate(n=>n.classList.contains('immersive'))) {
      await page.locator('#viewport').focus();await page.keyboard.press('c');
    }
    await arm('Arrow');
    await page.keyboard.press('Enter');await page.keyboard.press('ArrowUp');await page.keyboard.press('Enter');
    await save('Scanned figure');
    await page.locator('.sheet').getByRole('button',{name:'Arrow · Scanned figure'}).waitFor();
    const [imageMark]=await (await context.request.get(api+'/'+scan.id+'/annotations')).json();
    assert.deepEqual([imageMark.style,imageMark.locator_start.page],['arrow',0]);
  }finally{await page.close();}
}
