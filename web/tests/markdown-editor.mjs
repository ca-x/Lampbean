import assert from 'node:assert/strict';

export async function checkMarkdownEditor(session,origin){
  const page=await session.newPage();
  try{
    const source='# Original\n\nA paragraph.';
    const upload=await session.request.post(origin+'/api/v1/docs?name=Original.md',{
      headers:{'Content-Type':'text/markdown'},data:source,
    });
    const {id}=await upload.json();
    await page.goto(origin+'/reader?lang=en&id='+id);
    await page.locator('body.ready.reflow-reader').waitFor();
    if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
    await page.locator('#tools').click();
    await page.getByRole('button',{name:'Edit Markdown',exact:true}).click();
    const input=page.getByRole('textbox',{name:'Markdown source'});
    const preview=page.getByRole('region',{name:'Live preview'});
    await preview.getByRole('heading',{name:'Original'}).waitFor();
    assert.equal(await input.inputValue(),source);
    await input.evaluate(el=>{
      el.value='文'.repeat(350000);
      el.dispatchEvent(new Event('input'));
    });
    assert.ok(await page.getByRole('button',{name:'Save a copy to bookshelf'}).isDisabled());
    const revised='# Revised\n\n- [x] Read\n\n![alt](https://example.org/a.png) <img src="file:///a.png">';
    await input.fill(revised);
    await preview.getByRole('heading',{name:'Revised'}).waitFor();
    assert.equal(await preview.locator('img').count(),0);
    assert.match(await preview.innerText(),/☑ Read/);
    await page.setViewportSize({width:320,height:690});
    assert.ok(await page.locator('#dialog').evaluate(el=>el.scrollWidth<=el.clientWidth));
    await input.press('Control+s');
    const saved=page.getByRole('link',{name:'Saved. Open copy'});
    await saved.waitFor();
    const copy=new URL(await saved.getAttribute('href'),origin).searchParams.get('id');
    assert.notEqual(copy,id);
    for(const [book,body] of [[id,source],[copy,revised]]){
      const file=await session.request.get(origin+'/api/v1/docs/'+book+'/file');
      assert.equal(await file.text(),body);
    }
  }finally{await page.close();}
}
