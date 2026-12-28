// Starts RoomCast.exe hidden for test.mjs and benchmark.mjs, with its own profile, and connects to its page.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {chromium} from 'playwright-core'
export async function launch(app,flags=[],data=fs.mkdtempSync(path.join(os.tmpdir(),'roomcast-'))){
  const port=9300+Math.floor(Math.random()*600)
  const child=spawn(path.join(app,'RoomCast.exe'),[],{windowsHide:true,stdio:'ignore',env:{...process.env,
    WEBVIEW2_USER_DATA_FOLDER:data,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:[`--remote-debugging-port=${port}`,...flags].join(' ')}})
  let browser
  for(let i=0;!browser;i++)try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+port)}catch(e){
    if(i>60||child.exitCode!=null){child.kill();throw e}
    await new Promise(r=>setTimeout(r,200))
  }
  const page=browser.contexts()[0].pages()[0]
  await page.waitForURL('https://roomcast.example/')
  return {page,browser,pid:child.pid,data,async close(keep=false){
    await browser.close()
    try{execFileSync('taskkill',['/f','/t','/pid',String(child.pid)],{stdio:'ignore'})}catch{}
    if(!keep)fs.rmSync(data,{recursive:true,force:true,maxRetries:30,retryDelay:200})
  }}
}
