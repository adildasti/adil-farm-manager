// Bank payment -> Add Activity: expense and stock purchases are recorded through the normal Add Activity sheet and linked to the bank row.
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const alerts = [], toasts = [];
const errors = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); } w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null;
    w.scrollTo = () => {}; w.confirm = () => true; w.alert = m => alerts.push(m); }
}).then(dom => setTimeout(async () => {
  const w = dom.window, ev = c => w.eval(c), res = []; const dom_ = w.document;
  process.on('unhandledRejection', e => { console.log('UNHANDLED', e && (e.name+': '+e.message)); if(e&&e.stack)console.log(e.stack); console.log(res.join('\n')); process.exit(1); });
  const check = (name, ok, extra) => res.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));

  const startupAt=Date.now(); let appReady=false;
  while(!appReady&&Date.now()-startupAt<20000) {
    try { appReady=ev(`typeof S==='object' && typeof showPage==='function' && typeof FARM_SETTINGS==='object' && typeof LIVESTOCK_UI==='object' && typeof FARM_ADVISOR==='object' && typeof MARKET_INTEL==='object' && typeof _afmStorageReady!=='undefined' && _afmStorageReady===true`); } catch(_) {}
    if(!appReady) await new Promise(r=>setTimeout(r,100));
  }
  if(!appReady) { console.log('startup/runtime errors:',JSON.stringify([...new Set(errors)])); throw new Error('App or IndexedDB did not finish loading'); }


  const setv = (id, v) => { const e = dom_.getElementById(id); if (e) e.value = v; return !!e; };
  ev(`S.fields=[{id:'f1',name:'Bans Wala',location:'Taunsa',acres:5,soil:'loamy'}]; S.activities=[]; S.cycles=[]; S.bankAccounts=[]; S.bankTransactions=[]; S.bankReconciliations=[]; S.inputPurchases=[]; S.inventory=[];`);
  ev(`showPage('bank-statement'); bankOpenAccount()`);
  setv('bank-account-name','Farm current'); setv('bank-account-bank','T'); setv('bank-account-opening','10000'); setv('bank-account-opening-date',ev(`todayStr()`));
  ev(`bankSaveAccount('')`);
  const acct = ev(`S.bankAccounts[0].id`);
  ev(`window.__t=[]; const __o=toast; toast=function(m){window.__t.push(String(m)); return __o.apply(this,arguments)}`);
  const tiles = () => [...dom_.querySelectorAll('#step-1 .atb:not(.hidden) .atl')].map(e=>e.textContent.trim()).join('|');
  let failed = 0;
  const log = (n, ok, x) => { if(!ok) failed++; console.log((ok?'PASS ':'FAIL ')+n+(!ok&&x?'  -> '+String(x).slice(0,300):'')); };
  const startBank = (amt, desc) => { ev(`bankOpenTransaction()`); setv('bank-tx-amount',String(amt)); setv('bank-tx-description',desc); ev(`bankSaveTransaction('')`); };

  // 1. Cancel leaves nothing behind and the next normal Add Activity is not bank-linked
  startBank(300,'x');
  log('sheet opens', !dom_.getElementById('modal-overlay').classList.contains('hidden'), tiles());
  ev(`closeModalAct()`);
  log('cancel: no bank row, no activity, context cleared', ev(`S.bankTransactions.length`)===1 && ev(`S.activities.length`)===0 && ev(`_bankActivityContext===null`));
  ev(`openAddActivity()`);
  log('normal Add Activity shows all 13 tiles, no banner', dom_.querySelectorAll('#step-1 .atb:not(.hidden)').length===13 && dom_.querySelector('#step-1 .act-bank-banner').classList.contains('hidden'));
  ev(`closeModalAct()`);

  // 2. Stock via Fertilizer, into store
  ev(`INPUT_PURCHASES.ensureState(); `);
  const itemId='input-urea';
  startBank(500,'Urea bags');
  ev(`selectActType('Fertilizer')`);
  log('bank mode: Fertilizer form hides mode + funding, prefilled from bank', dom_.getElementById('apf-mode-wrap').classList.contains('hidden') && dom_.querySelector('#activity-input-purchase-fields .ip-funding-section').classList.contains('hidden') && dom_.getElementById('apf-date').value===ev(`todayStr()`) && dom_.getElementById('apf-total').value==='500', dom_.getElementById('apf-total').value);
  setv('apf-item',itemId); ev(`INPUT_PURCHASES.onItemChange('apf')`);
  setv('apf-destination','store'); ev(`INPUT_PURCHASES.setDestination('apf','store')`);
  setv('apf-qty','10'); setv('apf-unit','kg'); setv('apf-total','450'); ev(`INPUT_PURCHASES.recalculate('apf','total')`);
  let r = ev(`JSON.stringify(INPUT_PURCHASES.saveActivityPurchase())`);
  log('mismatched stock bill is refused', /"ok":false/.test(r) && ev(`S.bankTransactions.length`)===1 && ev(`S.inputPurchases.length`)===0, r.slice(0,160));
  setv('apf-total','500'); ev(`INPUT_PURCHASES.recalculate('apf','total')`);
  r = ev(`JSON.stringify(INPUT_PURCHASES.saveActivityPurchase())`);
  log('stock into store: inventory + bank row linked, no crop expense, back on bank page', ev(`S.inputPurchases.length`)===1 && ev(`S.bankTransactions[1].linkType==='inputPurchase' && S.bankTransactions[1].amount===500 && S.bankTransactions[1].category==='stock'`) && ev(`S.activities.length`)===0 && ev(`S.inventory.some(i=>i.qty===10)`) && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===9500 && dom_.getElementById('page-bank-statement').classList.contains('active') && ev(`_bankActivityContext===null`), r.slice(0,200));

  // 3. Stock via Fertilizer, used on field now
  startBank(200,'Urea field');
  ev(`selectActType('Fertilizer')`);
  setv('apf-item',itemId); ev(`INPUT_PURCHASES.onItemChange('apf')`);
  ev(`toggleField(document.querySelector('.fchip'), S.fields[0].id, S.fields[0].acres)`);
  setv('apf-destination','field_now'); ev(`INPUT_PURCHASES.setDestination('apf','field_now')`);
  setv('apf-qty','4'); setv('apf-unit','kg'); setv('apf-total','200'); ev(`INPUT_PURCHASES.recalculate('apf','total')`);
  r = ev(`JSON.stringify(INPUT_PURCHASES.saveActivityPurchase())`);
  log('field-now stock: purchase + field cost + bank row linked', ev(`S.bankTransactions.length`)===3 && ev(`S.bankTransactions[2].linkType==='inputPurchase' && S.bankTransactions[2].amount===200`) && ev(`S.activities.length`)===1 && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===9300, r.slice(0,200)+' '+ev(`JSON.stringify({tx:S.bankTransactions.length,acts:S.activities.length,bal:bankAccountBalance(S.bankAccounts[0].id)})`));

  // 4. After all that, a normal (non-bank) fertilizer purchase must NOT create a bank row
  ev(`openAddActivity('Fertilizer')`);
  ev(`toggleField(document.querySelector('.fchip'), S.fields[0].id, S.fields[0].acres)`);
  setv('apf-item',itemId); ev(`INPUT_PURCHASES.onItemChange('apf')`);
  setv('apf-destination','field_now'); ev(`INPUT_PURCHASES.setDestination('apf','field_now')`);
  setv('apf-qty','1'); setv('apf-unit','kg'); setv('apf-total','60'); ev(`INPUT_PURCHASES.recalculate('apf','total')`);
  ev(`INPUT_PURCHASES.saveActivityPurchase()`);
  log('normal purchase after bank flows creates no bank row', ev(`S.inputPurchases.length`)===3 && ev(`S.bankTransactions.length`)===3);

  // 5. Deleting a bank-created expense via bank row removes the linked activity (previous behaviour kept)
  startBank(120,'Labour');
  ev(`selectActType('Labor (Shared)')`);
  ev(`toggleField(document.querySelector('.fchip'), S.fields[0].id, S.fields[0].acres)`);
  setv('total-cost','120'); ev(`saveActivity()`);
  log('Labor (Shared) from bank saved & linked', ev(`S.activities[0].type==='Labor (Shared)' && S.activities[0].bankTransactionId===S.bankTransactions[3].id`) && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===9180, dom_.getElementById('act-form-error')?.textContent);

  // 6. Link to an existing ledger entry still works with Save transaction
  ev(`S.activities.unshift({id:'old1',type:'Expense',fields:['Bans Wala'],amount:75,unit:'money',isMoney:true,ownerPct:50,partnerPct:50,paidBy:'owner',date:todayStr(),payerContributions:[{type:'owner',amount:75}]})`);
  ev(`bankOpenTransaction()`); setv('bank-tx-amount','75');
  const sel = dom_.getElementById('bank-tx-existing');
  log('existing-entry selector offered', !!sel && dom_.getElementById('bank-tx-save').textContent==='Continue to Add Activity');
  sel.value='old1'; sel.onchange();
  log('choosing an existing entry flips button back to Save', dom_.getElementById('bank-tx-save').textContent==='Save transaction');
  ev(`bankSaveTransaction('')`);
  log('existing entry linked without opening Add Activity', ev(`S.activities.find(a=>a.id==='old1').bankTransactionId===S.bankTransactions[S.bankTransactions.length-1].id`) && dom_.getElementById('modal-overlay').classList.contains('hidden'));
  // 7. A bank deposit for a sale goes through the real Sale form (no cut-down builder on the bank screen)
  const balBefore = ev(`bankAccountBalance(S.bankAccounts[0].id)`), rowsBefore = ev(`S.bankTransactions.length`), actsBefore = ev(`S.activities.length`);
  ev(`bankOpenTransaction()`); setv('bank-tx-kind','income'); ev(`bankRefreshTransactionForm()`); setv('bank-tx-category','farm'); ev(`bankRefreshTransactionLink()`);
  log('deposit form has no sale-builder fields and offers Add Activity', !dom_.getElementById('bank-tx-farm-type') && !dom_.getElementById('bank-tx-buyer') && dom_.getElementById('bank-tx-save').textContent==='Continue to Add Activity');
  setv('bank-tx-amount','4800'); setv('bank-tx-description','Buyer transfer'); ev(`bankSaveTransaction('')`);
  log('deposit opens the Sale form with the deposit banner, nothing saved yet', ev(`actType`)==='Sale' && /Deposited into/.test(dom_.querySelector('#step-2 .act-bank-banner')?.textContent||'') && ev(`S.bankTransactions.length`)===rowsBefore && ev(`S.activities.length`)===actsBefore, dom_.querySelector('#step-2 .act-bank-banner')?.textContent);
  log('Sale form hides "who received", prefilled with deposit amount', dom_.getElementById('paid-by-section').classList.contains('hidden') && dom_.getElementById('total-cost').value==='4800');
  ev(`toggleField(document.querySelector('.fchip'), S.fields[0].id, S.fields[0].acres)`);
  setv('total-cost','4700'); ev(`saveActivity()`);
  log('mismatched sale amount is refused', ev(`S.activities.length`)===actsBefore && ev(`S.bankTransactions.length`)===rowsBefore && /deposit/.test(dom_.getElementById('act-form-error')?.textContent||''), dom_.getElementById('act-form-error')?.textContent);
  setv('total-cost','4800'); setv('act-owner-pct','70'); ev(`saveActivity()`);
  log('sale saved with the share chosen on the form and linked to an income row', ev(`S.activities[0].type==='Sale' && S.activities[0].ownerPct===70 && S.activities[0].bankTransactionId===S.bankTransactions[S.bankTransactions.length-1].id`)
    && ev(`S.bankTransactions[S.bankTransactions.length-1].kind==='income' && S.bankTransactions[S.bankTransactions.length-1].linkType==='activity'`)
    && ev(`bankAccountBalance(S.bankAccounts[0].id)`)===balBefore+4800, dom_.getElementById('act-form-error')?.textContent);
  ev(`openAddActivity('Sale')`);
  log('a normal Sale after the deposit flow is not bank-linked', ev(`_bankActivityContext===null`) && !dom_.getElementById('paid-by-section').classList.contains('hidden'));
  ev(`closeModalAct()`);

  if(errors.length) { failed++; console.log('FAIL runtime errors', JSON.stringify([...new Set(errors)])); }
  process.exit(failed ? 1 : 0);
}, 1500));
