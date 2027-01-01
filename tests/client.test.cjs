const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'js/app.js'), 'utf8');
const records = fs.readFileSync(path.join(root, 'js/record-manager.js'), 'utf8');

function browser(initial, respond) {
  const calls = [], toasts = [], elements = new Map();
  const context = vm.createContext({
    console, window: {}, confirm: () => true, crypto:require('node:crypto').webcrypto,
    document: {
      addEventListener() {},
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, {value:'', textContent:'', classList:{contains:()=>false}});
        return elements.get(id);
      },
      documentElement:{classList:{contains:()=>false}},
    },
    fetch: async (url, options) => {
      const action = url.split('a=')[1];
      const body = options?.body ? JSON.parse(options.body) : undefined;
      calls.push({action,body});
      const result = await respond(action,body);
      return {ok:result.status < 400,status:result.status,json:async()=>structuredClone(result.data)};
    },
  });
  vm.runInContext(app + '\n' + records, context);
  context.initial = structuredClone(initial);
  context.notify = (msg, kind) => toasts.push({msg,kind});
  vm.runInContext(`
    appState=initial;
    showToast=notify;
    updateMetrics=fillCats=refreshCharts=renderLoansTable=renderBooks=renderMembers=()=>{};
    showLogin=()=>{};
  `, context);
  return {calls,toasts,context,elements, run:code=>vm.runInContext(code,context),
          state:()=>JSON.parse(vm.runInContext('JSON.stringify(appState)',context))};
}

const initial = {
  books:[{id:101,title:'Test',totalStock:3,currentStock:0}],
  members:[{id:201,name:'Üye',activeLoans:2}],
  loans:[{id:'LN-1',bookId:101,memberId:201,status:'ACTIVE',dueDate:'2027-01-01'}],settings:{}
};

test('repeated return refreshes authoritative records and never writes a full snapshot', async () => {
  const server = structuredClone(initial);
  const page = browser(initial, async action=>{
    if(action==='loan_return'){
      if(server.loans[0].status!=='RETURNED'){
        server.loans[0].status='RETURNED';server.loans[0].returnDate='2027-01-01';
        server.books[0].currentStock=1;server.members[0].activeLoans=1;
      }
      return {status:200,data:{ok:1}};
    }
    if(action==='get')return {status:200,data:{role:'admin',b:server.books,u:server.members,l:server.loans}};
    return {status:200,data:{ok:1}};
  });
  await page.run("returnBookLoan('LN-1')");
  await page.run("returnBookLoan('LN-1')");
  assert.equal(page.state().books[0].currentStock,1);
  assert.equal(page.state().members[0].activeLoans,1);
  assert.equal(page.state().loans[0].returnDate,'2027-01-01');
  assert.equal(page.calls.filter(c=>c.action==='save').length,0);
  assert.ok(page.calls.some(c=>c.action==='get'));
});

test('deleting a returned loan never writes the cached record collection back',async()=>{
  const state=structuredClone(initial);
  state.loans[0].status='RETURNED';
  const page=browser(state, async action=>({status:200,data:action==='get'?{role:'admin',b:state.books,u:state.members,l:[]}:{ok:1}}));
  await page.run("deleteLoan('LN-1')");
  assert.equal(page.state().loans.length,0);
  assert.deepEqual(page.calls.map(c=>c.action),['loan_delete','get']);
});

test('book and member deletions reload server rows without sending stale snapshots',async()=>{
  const page = browser(initial, async action=>({status:200,data:action==='get'?{role:'admin',b:[],u:[],l:[]}:{ok:1}}));
  await page.run("deleteBook(101)");
  await page.run("deleteMember(201)");
  assert.deepEqual(page.calls.map(c=>c.action),['book_delete','get','member_delete','get']);
  assert.equal(page.state().books.length,0);
  assert.equal(page.state().members.length,0);
});

test('a returned loan with a refresh failure gets no local increment or snapshot write',async()=>{
  const page=browser(initial,async action=>action==='get'?{status:503,data:{ok:0}}:{status:200,data:{ok:1}});
  await page.run("returnBookLoan('LN-1')");
  assert.equal(page.state().books[0].currentStock,0);
  assert.ok(page.toasts.some(t=>t.kind==='error'&&t.msg.includes('İade kaydedildi')));
  assert.deepEqual(page.calls.map(c=>c.action),['loan_return','get']);
});

test('catalog batch uses quantity-only payload and retries a lost response with its original operation id',async()=>{
  let attempts=0;
  const page=browser(initial,async action=>{
    if(action==='book_batch' && ++attempts===1)throw new Error('lost acknowledgement');
    return {status:200,data:action==='get'?{role:'admin',b:initial.books,u:initial.members,l:initial.loans}:{ok:1,added:1,bumped:0,skipped:0}};
  });
  const input="[{isbn:'9780000000001',title:'Test kitap',quantity:2}]";
  assert.equal(await page.run("submitBookBatch("+input+",'add')"),null);
  const result=await page.run("submitBookBatch("+input+",'add')");
  assert.equal(result.added,1);
  const batches=page.calls.filter(c=>c.action==='book_batch');
  assert.equal(batches.length,2);
  assert.deepEqual(batches[0].body,batches[1].body);
  assert.match(batches[0].body.operationId,/^[a-f0-9]{32}$/);
  assert.equal(batches[0].body.items[0].quantity,2);
  assert.equal(page.calls.some(c=>c.action==='save'),false);
});

test('extension is delegated to server, not an overwrite of the cached loan snapshot',async()=>{
  const updated=structuredClone(initial);updated.loans[0].dueDate='2027-01-08';
  const page=browser(initial,async action=>({status:200,data:action==='get'?{role:'admin',b:updated.books,u:updated.members,l:updated.loans}:{ok:1}}));
  await page.run("extendLoanDate('LN-1')");
  assert.deepEqual(page.calls.map(c=>c.action),['loan_extend','get']);
  assert.equal(page.state().loans[0].dueDate,'2027-01-08');
});

test('settings save does not transmit catalog, member or loan snapshots',async()=>{
  const page=browser(initial,async()=>({status:200,data:{ok:1}}));
  await page.run("saveState()");
  const body=page.calls.find(c=>c.action==='save').body;
  assert.deepEqual(Object.keys(body).sort(),['s','theme']);
});
