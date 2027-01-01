// Actual Chromium DOM + PHP API + disposable MariaDB, no external ISBN/AI calls.
// The CDN styling/chart globals are stubbed because this is a record-flow test.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const [base,password]=process.argv.slice(2);
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)||!password)throw Error('Local fixture URL/password required');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'fihrist-chrome-'));
const chrome=spawn(process.env.CHROME_BIN||'/usr/bin/google-chrome',[
  '--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
  '--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'
],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let ws;
try {
  let port;
  for(let i=0;i<100;i++){
    try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break;}catch{}
    if(chrome.exitCode!==null)throw Error('Chrome exited');
    await sleep(100);
  }
  assert.ok(port,'Chrome debug port');
  const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
  await new Promise((ok,fail)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',fail,{once:true});});
  let id=0;
  const pending=new Map();
  ws.addEventListener('message',ev=>{
    const r=JSON.parse(ev.data);
    if(r.id&&pending.has(r.id)){
      const [ok,fail,timer]=pending.get(r.id);pending.delete(r.id);clearTimeout(timer);
      r.error?fail(Error(r.error.message)):ok(r.result);
    }
  });
  const send=(method,params={})=>new Promise((ok,fail)=>{
    const n=++id,timer=setTimeout(()=>{pending.delete(n);fail(Error('CDP timeout '+method));},10000);
    pending.set(n,[ok,fail,timer]);ws.send(JSON.stringify({id:n,method,params}));
  });
  const evaluate=async expression=>{
    const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result?.value;
  };
  const wait=async(expression,label)=>{
    for(let i=0;i<100;i++){if(await evaluate(expression))return;await sleep(100);}
    throw Error('Timed out: '+label);
  };
  const check=(condition,label)=>{assert.ok(condition,label);console.log('[OK] '+label);};
  await send('Page.enable');await send('Network.enable');
  await send('Network.setBlockedURLs',{urls:['https://*']});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.tailwind={};window.Chart=class{constructor(ctx,cfg){this.data=cfg.data;}update(){}destroy(){}};
    window.confirm=()=>true;
  `});
  await send('Page.navigate',{url:base+'/index.html'});
  await wait("typeof doLogin==='function' && document.readyState==='complete'","login page");
  await evaluate(`document.getElementById('loginUser').value='admin';
    document.getElementById('loginPass').value=${JSON.stringify(password)};
    document.querySelector('#loginOverlay form').requestSubmit();true`);
  await wait("document.getElementById('loginOverlay').classList.contains('hidden') && appState.books.length>0","authenticated real data");
  await evaluate("document.getElementById('nav-books').click();document.querySelector('[onclick=\"window.editBook(101)\"]').click();true");
  check(await evaluate("!document.getElementById('modalEditBook').classList.contains('hidden')"),'book edit button opens modal');
  const title=await evaluate("document.getElementById('editBookTitle').value");
  await evaluate("document.getElementById('editBookTitle').value='İptal edilen başlık';document.querySelector('#modalEditBook form button[type=button]').click();true");
  check(await evaluate("appState.books.find(b=>b.id===101).title")===title,'cancel does not mutate cached title');
  const getBook="(async()=>{const d=await fetch('api.php?a=get').then(r=>r.json());return d.b.find(b=>b.id===101)})()";
  check((await evaluate(getBook)).title===title,'cancel does not mutate database title');
  await evaluate("document.querySelector('[onclick=\"window.editBook(101)\"]').click();document.getElementById('editBookTitle').value='Tarayıcıdan düzenlendi';document.getElementById('editBookTotalStock').value='3';document.querySelector('#modalEditBook form').requestSubmit();true");
  await wait("appState.books.find(b=>b.id===101).title==='Tarayıcıdan düzenlendi'","saved book reload");
  const book=await evaluate(getBook);
  check(book.totalStock===3&&book.currentStock===2,'book stock and outstanding loan preserved in database');
  await evaluate("document.querySelector('[onclick=\"window.editMember(201)\"]').click();document.getElementById('editMemberName').value='İptal üye';document.querySelector('#modalEditMember form button[type=button]').click();true");
  check(await evaluate("appState.members.find(m=>m.id===201).name")!=='İptal üye','member edit cancel does not mutate state');
  await evaluate("document.querySelector('[onclick=\"window.editMember(201)\"]').click();document.getElementById('editMemberName').value='Tarayıcı üye';document.querySelector('#modalEditMember form').requestSubmit();true");
  await wait("appState.members.find(m=>m.id===201).name==='Tarayıcı üye'","member saved");
  const returnedId=await evaluate("appState.loans.find(l=>l.memberId===201&&l.status==='RETURNED').id");
  await evaluate(`deleteLoan(${JSON.stringify(returnedId)})`);
  check(await evaluate(`!appState.loans.some(l=>l.id===${JSON.stringify(returnedId)})`),'returned loan removed after server deletion');
  await evaluate("loadTrash()");
  check(await evaluate("document.querySelector('#trashItems button')!==null"),'recycle bin shows deleted loan');
  await evaluate("document.querySelector('#trashItems button').click();true");
  await wait(`appState.loans.filter(l=>l.id===${JSON.stringify(returnedId)}).length===1`,'restored loan reloaded exactly once');
  await send('Page.reload');
  await wait("typeof appState!=='undefined' && appState.books.some(b=>b.title==='Tarayıcıdan düzenlendi') && appState.members.some(m=>m.name==='Tarayıcı üye')","persisted after browser reload");
  check(await evaluate(`appState.loans.filter(l=>l.id===${JSON.stringify(returnedId)}).length===1`),'restored loan remains after page reload');
}finally{
  if(ws)ws.close();
  chrome.kill();
  await new Promise(r=>{if(chrome.exitCode!==null)r();else{chrome.once('exit',r);setTimeout(r,2000).unref();}});
  // Chrome's helper processes can briefly write their profile after the parent exits.
  // A throwaway CI directory cleanup must not hide actual record-flow assertions.
  try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});}
  catch(e){console.warn('Temporary Chrome profile cleanup deferred to the runner:',e.code);}
}
