import {chooseReaderOption} from './choose-reader-option.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import {seedBooks} from './book-fixtures.mjs';

// A 120 ms MP3 generated from silence using FFmpeg's anullsrc filter.
const sample = Buffer.from('SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYzLjEuMTAyAAAAAAAAAAAAAAD/8xjEAAAAA0gAAAAATEFNRTQuMFVVVVVVVVVVVVVVVVVVVVX/8xjEFwAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/8xjELgAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/8xjERQAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/8xjEXAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/8xjEcwAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=', 'base64');
const outgoing = [];
let rejectSpeech = false;
const vendor = createServer(async (request, response) => {
  try {
    const text = [];
    for await (const chunk of request) text.push(chunk);
    const raw = Buffer.concat(text).toString();
    const body = raw ? JSON.parse(raw) : null;
    const path = new URL(request.url, 'http://localhost').pathname;
    const auth = request.headers.authorization;
    outgoing.push({path, body, auth});
    if (request.method === 'GET' && path === '/voices') {
      assert.equal(auth,undefined);
      assert.equal(body,null);
      response.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify({voices:[
        {ShortName:'zh-CN-XiaoxiaoNeural',FriendlyName:'Xiaoxiao',Locale:'zh-CN'},
        {ShortName:'en-US-AvaMultilingualNeural',FriendlyName:'Ava',Locale:'en-US'},
        {ShortName:'en-US-AvaMultilingualNeural',FriendlyName:'Duplicate',Locale:'en-US'},
      ]}));
      return;
    }
    if (path === '/v1/audio/speech' || path === '/tts') {
      if (rejectSpeech) { response.writeHead(502).end(); return; }
      if (path === '/v1/audio/speech') {
        assert.equal(auth,'Bearer fixture-openai-key');
        assert.equal(body.model,'tts-1');
        assert.equal(typeof body.input,'string');
        assert.equal(body.response_format,'mp3');
        assert.equal(body.text,undefined);
      } else {
        assert.equal(auth,undefined);
        assert.equal(body.voice,'en-US-AvaMultilingualNeural');
        assert.equal(typeof body.text,'string');
        assert.equal(body.model,undefined);
      }
      response.writeHead(200,{'Content-Type':'audio/mpeg'}).end(sample);
      return;
    }
    assert.equal(request.headers['anthropic-api-key'] || request.headers['x-api-key'] ||
      request.headers['x-goog-api-key'] || auth?.replace('Bearer ',''), 'fixture-text-key');
    const output = raw.includes('Generate search keywords') ? 'leaf\nbranch' : 'The field notes describe a leaf.';
    let result;
    if (path === '/v1/responses') {
      assert.equal(body.store,false);
      result = {id:'resp_fixture', status:'completed', model:body.model, output:[
        {id:'msg_fixture', status:'completed',type:'message',role:'assistant',content:[{type:'output_text',text:output,annotations:[]}]}
      ],usage:{input_tokens:10,output_tokens:10}};
    } else if (path === '/v1/chat/completions') {
      result = {id:'chat_fixture',model:body.model,choices:[{message:{role:'assistant',content:output},finish_reason:'stop'}]};
    } else if (path === '/v1/messages') {
      result = {id:'anthropic_fixture',model:body.model,content:[{type:'text',text:output}],stop_reason:'end_turn',usage:{input_tokens:10,output_tokens:10}};
    } else if (path === '/v1beta/models/fixture:generateContent') {
      result = {candidates:[{finishReason:'STOP',content:{role:'model',parts:[{text:output}]}}]};
    } else { throw new Error('Unexpected fixture request: '+path); }
    response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result));
  } catch (error) {
    response.writeHead(500).end();
    console.error(error);
  }
});
vendor.listen(0,'127.0.0.1');
await once(vendor,'listening');
const vendorOrigin = 'http://127.0.0.1:'+vendor.address().port;
const data = await mkdtemp(join(tmpdir(),'lampbean-assistant-'));
const host = spawn(resolve(process.argv[2] || 'target/debug/rd-local'), ['--data-dir',data,'--listen','127.0.0.1:0'],{stdio:['ignore','pipe','inherit']});
let browser;
try {
  let bootstrap;
  const lines = createInterface({input:host.stdout});
  for await (const line of lines) {
    bootstrap = line.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0];
    if (bootstrap) break;
  }
  lines.close();
  assert(bootstrap);
  const origin = new URL(bootstrap).origin;
  browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {});
  const context = await browser.newContext({locale:'en-US',viewport:{width:1280,height:850}});
  await context.request.get(bootstrap);
  const [book, other] = await seedBooks(context.request,origin+'/api/v1');
  const owner = (await (await context.request.get(origin+'/api/v1/me')).json()).id;
  const config = origin+'/api/v1/plugins/assistant';
  const settings = await context.newPage(), reader = await context.newPage();
  const errors = [];
  for (const tab of [settings,reader]) tab.on('pageerror',error=>errors.push(error.message));
  await settings.goto(origin+'/settings?lang=en#assistant');
  const toggle = settings.getByRole('switch',{name:'Enable reading assistant'});
  await toggle.waitFor();
  const tab = settings.getByRole('tab',{name:'Reading assistant'});
  assert.equal(await tab.count(),0);
  await toggle.click();
  await tab.click();
  await settings.getByText('When you ask a question',{exact:false}).waitFor();
  assert.equal(await settings.locator('.st-assistant-form').first().evaluate(form=>getComputedStyle(form).display),'grid');
  if (process.env.ASSISTANT_SHOTS) await settings.screenshot({path:join(process.env.ASSISTANT_SHOTS,'settings-desktop.png'),fullPage:true});

  const plugin = config + '/neutts';
  assert.equal((await context.request.put(plugin,{data:{installed:true}})).status(),400);
  if (process.env.NEUTTS_TEST_DOWNLOAD === '1') {
    const installed = await context.request.put(plugin,{data:{installed:true,accept_license:true},timeout:600000});
    assert(installed.ok(),await installed.text());
    await settings.reload();
    const region = settings.getByRole('region',{name:'Read aloud'});
    await region.getByText('OpenAI-compatible audio service',{exact:true}).click();
    await settings.getByRole('option',{name:'NeuTTS · Offline'}).click();
    assert.equal(await region.getByRole('textbox').count(),0);
    const save = async () => {
      const result = settings.waitForResponse(config+'/speech');
      await region.getByRole('button',{name:'Test and save'}).click();
      const response = await result;
      assert(response.ok(),(await response.text()).slice(0,200));
      return response.json();
    };
    const stock = await save();
    const wav = Buffer.from(stock.preview,'base64');
    assert.equal(wav.subarray(0,4).toString(),'RIFF');
    // Repeat a short synthetic preview so the test needs no human recording.
    const audio = Buffer.concat([wav,wav.subarray(44)]);
    audio.writeUInt32LE(audio.length-8,4);
    audio.writeUInt32LE(audio.length-44,40);
    await settings.getByLabel('Voice name').fill('Fixture');
    await settings.getByLabel('Exact transcript').fill('Hello, this is Lampbean. Hello, this is Lampbean.');
    await settings.getByLabel('Choose audio').setInputFiles({name:'fixture.wav',mimeType:'audio/wav',buffer:audio});
    await settings.getByRole('checkbox',{name:/This is my voice/}).check();
    const encoded = settings.waitForResponse(plugin+'/voices');
    await settings.getByRole('button',{name:'Extract voice'}).click();
    const response = await encoded;
    assert(response.ok(),await response.text());
    const [voice] = (await response.json()).neutts.voices;
    assert.deepEqual(Object.keys(voice).sort(),['id','name']);
    await region.getByText('amelia · English').click();
    await settings.getByRole('option',{name:'Fixture'}).click();
    const custom = await save();
    assert.equal(custom.speech.voice,voice.id);
    const clip = await context.request.post(origin+'/api/v1/docs/'+book.id+'/assistant/speak',{data:{revision:custom.revision,part:0}});
    assert.equal(clip.headers()['content-type'],'audio/wav');
    assert.equal((await context.request.delete(plugin+'/voices/'+voice.id,{data:{revision:custom.revision}})).status(),400);
    const cleared = await context.request.delete(config+'/speech',{data:{revision:custom.revision}});
    const deleted = await context.request.delete(plugin+'/voices/'+voice.id,{data:{revision:(await cleared.json()).revision}});
    assert.deepEqual((await deleted.json()).neutts.voices,[]);
    assert((await context.request.put(plugin,{data:{installed:false}})).ok());
    assert.equal(outgoing.length,0);
    await settings.reload();
    console.log('NeuTTS: installation, preview, extraction, voice selection, narration, deletion and uninstall passed.');
  }

  const speech = settings.getByRole('region',{name:'Read aloud'});
  const type = speech.getByText('OpenAI-compatible audio service',{exact:true});
  await type.click();
  await settings.getByRole('option',{name:'Cloudflare-hosted Edge TTS'}).click();
  assert.equal(await speech.getByRole('textbox',{name:'Model'}).count(),0);
  const addressField = speech.getByRole('textbox',{name:'Worker address'});
  const beforePreset = outgoing.length;
  await speech.getByRole('button',{name:'Fill in public server'}).click();
  assert.equal(await addressField.inputValue(),'https://edge-tts.czyt.eu.org');
  assert.equal(outgoing.length,beforePreset);
  await addressField.fill(vendorOrigin);
  const voiceResponse = settings.waitForResponse(response => response.url() === config+'/voices');
  await speech.getByRole('button',{name:'Load voices'}).click();
  const loadedVoices = await voiceResponse;
  assert(loadedVoices.ok(), 'Voice list returned '+loadedVoices.status()+': '+await loadedVoices.text());
  assert.equal((await loadedVoices.json()).length,2);
  await speech.locator('[data-kumo-component="Combobox"][aria-label="Choose a voice"]').click();
  await settings.getByRole('combobox',{name:'Search voices, languages or IDs'}).fill('Ava');
  await settings.getByRole('option',{name:/Ava/}).click();
  assert.equal(await speech.getByRole('textbox',{name:'Voice ID'}).inputValue(),'en-US-AvaMultilingualNeural');
  await speech.getByRole('button',{name:'Test and save'}).click();
  await speech.getByText('Saved. You can play the preview.').waitFor();
  await speech.locator('audio').evaluate(audio => audio.readyState >= 1 ? undefined :
    new Promise((resolve,reject)=>{audio.addEventListener('loadedmetadata',resolve,{once:true});audio.addEventListener('error',reject,{once:true});}));
  assert.equal(outgoing.at(-1).path,'/tts');
  let value = await (await context.request.get(config)).json();
  assert.equal(value.speech.protocol,'cloudflare_edge');
  assert.equal(value.speech.has_key,false);
  if (process.env.ASSISTANT_SHOTS) {
    await speech.getByText('Self-host a speech service').click();
    await settings.setViewportSize({width:390,height:844});
    await speech.getByRole('heading').evaluate(node=>node.scrollIntoView());
    await settings.screenshot({path:join(process.env.ASSISTANT_SHOTS,'settings-mobile.png')});
    await settings.setViewportSize({width:1280,height:850});
  }

  const denied = await context.request.put(config,{headers:{'x-lampbean-owner':'wrong-owner'},data:{enabled:false,revision:value.revision}});
  assert.equal(denied.status(),403);
  for (const [protocol, endpoint, route] of [
    ['open_ai_responses','/v1','/v1/responses'], ['claude','/v1','/v1/messages'],
    ['gemini','/v1beta','/v1beta/models/fixture:generateContent'], ['open_ai_chat','/v1','/v1/chat/completions'],
  ]) {
    const response = await context.request.post(config+'/text',{data:{
      revision:value.revision, protocol, endpoint:vendorOrigin+endpoint, model:'fixture', key:'fixture-text-key',
    }});
    assert(response.ok(),await response.text());
    value = await response.json();
    assert.equal(value.text.protocol,protocol);
    assert(!JSON.stringify(value).includes('fixture-text-key'));
    assert.equal(outgoing.at(-1).path,route);
  }
  const old = value.revision;
  const address = vendorOrigin+'/v1';
  rejectSpeech = true;
  const speechDraft = {revision:value.revision,protocol:'open_ai',endpoint:address,model:'tts-1',voice:'alloy',key:'fixture-openai-key'};
  const bad = await context.request.post(config+'/speech',{data:speechDraft});
  assert.equal(bad.status(),400);
  value = await (await context.request.get(config)).json();
  assert.equal(value.revision,old);
  assert.equal(value.speech.protocol,'cloudflare_edge');
  rejectSpeech = false;
  const tested = await context.request.post(config+'/speech',{data:speechDraft});
  assert(tested.ok(),await tested.text());
  value = await tested.json();
  assert.deepEqual(Buffer.from(value.preview,'base64'),sample);
  assert.equal(outgoing.at(-1).path,'/v1/audio/speech');

  await reader.goto(origin+'/reader?id='+encodeURIComponent(book.id)+'&lang=en&page=0');
  await reader.locator('.reader.ready').waitFor();
  await reader.locator('#viewport').focus();
  await reader.keyboard.press('c');
  await reader.locator('#assistant').click();
  const dialog = reader.locator('#dialog');
  await dialog.getByRole('textbox',{name:'What would you like to know?'}).fill('What is a leaf?');
  await dialog.getByRole('button',{name:'Ask about this book'}).click();
  await dialog.getByText('The field notes describe a leaf.').waitFor();
  await dialog.locator('.passage').first().waitFor();
  const parts = outgoing.at(-1).body.messages;
  const contextData = JSON.parse(parts.findLast(message=>message.role==='user').content);
  assert.equal(contextData.book,book.title);
  assert(contextData.excerpts.every(({part})=>part === 0));
  assert(!JSON.stringify(parts).includes(other.title));
  await chooseReaderOption(reader,'Search scope','Keyword search');
  await dialog.getByRole('button',{name:'Find passages'}).click();
  await dialog.getByText('Results ready.').waitFor();
  await dialog.locator('.assistant-keywords').getByText('leaf',{exact:true}).waitFor();
  assert.equal(await dialog.locator('.assistant-keywords').evaluate(list=>getComputedStyle(list).display),'flex');
  if (process.env.ASSISTANT_SHOTS) await reader.screenshot({path:join(process.env.ASSISTANT_SHOTS,'reader-answer.png')});
  await dialog.locator('.passage').first().click();
  await dialog.waitFor({state:'hidden'});
  await reader.locator('#settings').click();
  await chooseReaderOption(reader,'Page layout','Focus');
  await reader.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  await reader.locator('#viewport').focus();
  await reader.keyboard.press('ArrowDown');
  const current = reader.locator('#article [data-current-block]');
  const quote = (await current.textContent()).trim();
  assert.ok(quote.length);
  await reader.locator('#focus-ask').click();
  await dialog.getByText('Current passage',{exact:true}).first().waitFor();
  await dialog.getByRole('textbox').fill('Explain this passage.');
  const asking = reader.waitForResponse(r=>r.url().endsWith('/assistant/ask'));
  await dialog.getByRole('button',{name:'Ask about this book'}).click();
  const answer = await asking;
  assert(answer.ok(),await answer.text());
  const payload = answer.request().postDataJSON();
  const sent = JSON.parse(outgoing.at(-1).body.messages.findLast(m=>m.role==='user').content);
  assert.deepEqual(sent.excerpts,[{part:payload.part,quote}]);
  const calls = outgoing.length;
  const invalid = await context.request.post(answer.url(),{data:{...payload,quote:'A passage not found anywhere in this book.'},headers:{'x-lampbean-owner':owner}});
  assert.equal(invalid.status(),400);
  assert.equal(outgoing.length,calls);
  await dialog.locator('.passage').first().click();
  await dialog.waitFor({state:'hidden'});
  assert.equal((await current.textContent()).trim(),quote);
  await reader.locator('#listen').click();
  await reader.locator('#speech-audio').waitFor();
  assert.equal(await reader.locator('#speech-player').evaluate(player=>getComputedStyle(player).position),'fixed');
  await reader.getByText('Finished reading this location.').waitFor();
  await reader.locator('#speech-stop').click();
  assert.equal(await reader.locator('#speech-player').isVisible(),false);

  await settings.goto(origin+'/settings?lang=en#plugins');
  await settings.reload();
  const toggled = settings.waitForResponse(r => r.url() === config && r.request().method() === 'PUT');
  await toggle.click();
  const change = await toggled;
  assert(change.ok(), 'Plugin toggle returned '+change.status()+': '+await change.text());
  await reader.locator('#listen').waitFor({state:'hidden'});
  await reader.locator('#assistant').waitFor({state:'hidden'});
  const before = outgoing.length;
  const blocked = await context.request.post(origin+'/api/v1/docs/'+book.id+'/assistant/speak',{
    headers:{'x-lampbean-owner':owner},data:{part:0,revision:value.revision},
  });
  assert.equal(blocked.status(),403);
  assert.equal(outgoing.length,before);
  value = await (await context.request.get(config)).json();
  assert.equal(value.enabled,false);
  assert.equal(value.speech.protocol,'open_ai');
  assert.deepEqual(errors,[]);
  console.log('Reading assistant: UI gate, configuration, four text protocols, both speech types, playable previews, book scope and disabled requests passed.');
} finally {
  await browser?.close();
  vendor.closeAllConnections();
  vendor.close();
  if (host.exitCode === null) {const closed = once(host,'close');host.kill();await closed;}
  await rm(data,{recursive:true,force:true});
}
