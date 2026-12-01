import {chooseReaderOption} from './choose-reader-option.mjs';
import assert from 'node:assert/strict';

// The preview belongs to the dialog until the reader explicitly commits a jump.
export async function checkReadingJourney(context,origin,book){
  const page=await context.newPage();
  try{
    await page.goto(origin+'/reader?id='+book.id+'&lang=en&page=0');
    await page.locator('.reader.ready').waitFor();
    const location=page.locator('#position'), dialog=page.locator('#dialog');
    const first=await location.textContent();
    await dialog.waitFor({state:'hidden'});
    if(await page.locator('body.immersive').count()){await page.locator('#viewport').focus();await page.keyboard.press('c');}
    await location.click();
    const number=dialog.getByRole('spinbutton');
    await number.fill(String(book.pages));
    assert.equal(await location.textContent(),first);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await page.locator('#viewport').focus();
    await page.keyboard.press('g');
    assert.equal(await number.inputValue(),'1');
    await number.fill(String(book.pages));
    await dialog.getByRole('button',{name:'Go to that position'}).click();
    const atEnd=book.pages+' / '+book.pages;
    await page.waitForFunction(expected=>document.querySelector('#position').textContent===expected,atEnd);
    await dialog.waitFor({state:'hidden'});
    await page.locator('#viewport').focus();
    await page.keyboard.press('g');
    await dialog.getByRole('button',{name:/Back to previous position/}).click();
    await page.waitForFunction(expected=>document.querySelector('#position').textContent===expected,first);
    await dialog.waitFor({state:'hidden'});
    await page.locator('#viewport').focus();
    await page.keyboard.press('g');
    await dialog.getByRole('button',{name:/Forward to later position/}).click();
    await page.waitForFunction(expected=>document.querySelector('#position').textContent===expected,atEnd);
    await dialog.waitFor({state:'hidden'});
    if(await page.locator('body.immersive').count()){await page.locator('#viewport').focus();await page.keyboard.press('c');}
    await page.locator('#tools').click();
    await dialog.getByRole('button',{name:'Reading and sync status'}).click();
    const folio=dialog.getByRole('button',{name:'Show position while reading'});
    if(await folio.getAttribute('aria-pressed')!=='true')await folio.click();
    assert.equal(await folio.getAttribute('aria-pressed'),'true');
    await dialog.getByText(/Changes waiting to sync/).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await page.locator('#tools').click();
    await dialog.getByRole('button',{name:'Reading timers'}).click();
    await chooseReaderOption(page,'Seconds between turns','5');
    await chooseReaderOption(page,'Reminder in minutes','1');
    await dialog.getByRole('button',{name:'Set reminder'}).click();
    await page.getByText('Reminder set for 1 min',{exact:true}).waitFor();
    await page.locator('#tools').click();
    await dialog.getByRole('button',{name:'Reading timers'}).click();
    await dialog.getByRole('button',{name:'Cancel reminder'}).click();
    await page.locator('#tools').click();
    await dialog.getByRole('button',{name:'Reading timers'}).click();
    await dialog.getByRole('button',{name:'Start automatic turns'}).click();
    await page.locator('#pause-turns').click();
    assert(await page.locator('#pause-turns').isHidden());
  }finally{await page.close();}
}
