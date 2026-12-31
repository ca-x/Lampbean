import assert from 'node:assert/strict';
import {chooseReaderOption} from './choose-reader-option.mjs';

export async function checkSavedLayouts(context,origin,first,second){
  const page=await context.newPage();
  async function open(book,lang='en'){
    await page.goto(origin+'/reader?id='+book.id+'&lang='+lang);
    await page.locator('.reader.ready').waitFor();
    if(await page.locator('body.immersive').count()){
      await page.locator('#viewport').focus();
      await page.keyboard.press('c');
    }
    await page.locator('#settings').click();
  }
  try{
    await open(first);
    await page.locator('[data-choice=large]').click();
    await page.locator('[data-choice=paper]').click();
    await page.getByText('Saved layouts',{exact:true}).click();
    const name=page.getByRole('textbox',{name:'Layout name'});
    await name.fill('Evening book');
    await name.press('Enter');
    await page.getByRole('status').getByText('Saved “Evening book” on this device.',{exact:true}).waitFor();
    await name.fill(' Evening book ');
    await page.getByRole('button',{name:'Save current layout'}).click();
    await page.getByRole('status').getByText('A layout already uses this name.',{exact:true}).waitFor();
    assert.equal(await name.getAttribute('aria-invalid'),'true');
    await open(second);
    await page.locator('[data-choice=compact]').click();
    await page.locator('[data-choice=day]').click();
    await page.getByText('Saved layouts',{exact:true}).click();
    await chooseReaderOption(page,'Saved layout','Evening book');
    assert.match(await page.locator(".layout-diff").innerText(),/26 px/);
    assert.equal(await page.locator('html').getAttribute('data-theme'),'day');
    await page.getByRole('button',{name:'Apply layout',exact:true}).click();
    await page.getByRole('status').getByText('Applied “Evening book” to this book.',{exact:true}).waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'),'paper');
    assert.equal(await page.locator('#article').evaluate(node=>getComputedStyle(node).fontSize),'26px');
    await open(second,'zh-CN');
    assert.equal(await page.locator('html').getAttribute('data-theme'),'paper');
    await page.getByText('已保存的排版',{exact:true}).click();
    await chooseReaderOption(page,'排版方案','Evening book');
    await page.getByRole('button',{name:'移除排版',exact:true}).click();
    await page.getByRole('status').getByText('已移除「Evening book」。',{exact:true}).waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'),'paper');
    await open(first);
    await page.getByText('Saved layouts',{exact:true}).click();
    assert.equal(await page.getByRole('combobox',{name:'Saved layout',exact:true}).count(),0);
  }finally{await page.close();}
}
