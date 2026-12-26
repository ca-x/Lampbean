import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';

export async function withReader(run){
  const dir=await mkdtemp(join(tmpdir(),'lampbean-perf-'));
  const host=spawn(resolve(process.argv[2]||'target/debug/rd-local'),['--data-dir',dir,'--listen','127.0.0.1:0'],{stdio:['ignore','pipe','inherit']});
  let browser;
  try {
    let bootstrap;
    for await(const line of createInterface({input:host.stdout})){
      bootstrap=line.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0];if(bootstrap)break;
    }
    assert(bootstrap);
    const origin=new URL(bootstrap).origin;
    browser=await chromium.launch({executablePath:process.env.CHROME_BIN});
    console.log('Chromium',browser.version());
    const context=await browser.newContext({locale:'en',viewport:{width:1280,height:800},serviceWorkers:'block'});
    assert.equal((await context.request.get(bootstrap,{maxRedirects:0})).status(),303);
    await run({context,origin,dir,browser});
  }finally{
    await browser?.close();
    if(host.exitCode===null && host.signalCode===null){const exited=once(host,'exit');host.kill();await exited;}
    await rm(dir,{recursive:true,force:true});
  }
}
