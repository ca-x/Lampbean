import assert from 'node:assert/strict';
import {chooseReaderOption} from './choose-reader-option.mjs';

export async function checkAutomaticTurns(context,origin){
  const response=await context.request.post(origin+'/api/v1/docs?name=Auto%20turns.txt',{
    data:Buffer.from('First chapter.\fSecond chapter.\fThird chapter.'),
    headers:{'content-type':'application/octet-stream'},
  });
  assert.ok(response.ok());
  const {id}=await response.json(), page=await context.newPage();
  try{
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.goto(origin+'/reader?id='+id+'&lang=en');
    await page.locator('.reader.ready').waitFor();
    await page.locator('#viewport').focus();await page.keyboard.press('c');
    await page.clock.install();

    const pause=page.getByRole('button',{name:'Pause automatic turns',exact:true});
    const pace=pause.locator('progress'), remaining=pause.locator('.turn-remaining');
    await pause.waitFor({state:'hidden'});

    async function start(){
      await page.locator('#tools').click();
      await page.getByRole('button',{name:'Reading timers',exact:true}).click();
      await chooseReaderOption(page,'Seconds between turns','5');
      await page.getByRole('button',{name:'Start automatic turns',exact:true}).click();
      await page.locator('#dialog').waitFor({state:'hidden'});
    }
    await start();
    await pace.waitFor();
    assert.equal(await pace.getAttribute('max'),'5');
    await page.clock.fastForward(2200);
    assert.equal(await remaining.textContent(),'3 s');
    assert.equal(await pace.getAttribute('value'),'2');

    await page.locator('#next').click();
    await page.getByText('Second chapter.',{exact:true}).waitFor();
    assert.equal(await remaining.textContent(),'5 s','manual advance grants a fresh reading interval');
    await page.clock.fastForward(3000);
    assert.equal(await page.locator('#position').textContent(),'2 / 3');
    await page.clock.fastForward(2100);
    await page.getByText('Third chapter.',{exact:true}).waitFor();

    await pause.click();
    await pause.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>document.activeElement.id),'viewport');

    await page.locator('#prev').click();
    await page.getByText('Second chapter.',{exact:true}).waitFor();
    await page.emulateMedia({reducedMotion:'reduce'});
    await start();
    assert.equal(await remaining.textContent(),'5 s');
    await pace.waitFor({state:'hidden'});
    await page.evaluate(()=>window.lampbeanDisplay.set(true));
    await remaining.waitFor({state:'hidden'});
    await page.locator('#article p').evaluate(node=>{
      const selection=getSelection();selection.selectAllChildren(node);
      document.dispatchEvent(new Event('selectionchange'));
    });
    await pause.waitFor({state:'hidden'});
    await page.evaluate(()=>window.lampbeanDisplay.set(false));

    await page.evaluate(()=>getSelection().removeAllRanges());
    await start();
    await page.locator('#settings').click();
    await page.locator('#dialog[open]').waitFor();
    await pause.waitFor({state:'hidden'});
    await page.clock.fastForward(5500);
    assert.equal(await page.locator('#position').textContent(),'2 / 3');
  }finally{await page.close();}
}
