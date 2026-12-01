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
}).then(dom => setTimeout(async () => {  const w = dom.window, ev = c => w.eval(c), res = [];
  process.on('unhandledRejection', e => { console.log('UNHANDLED', e && (e.name+': '+e.message)); console.log(res.join('\n')); process.exit(1); });
  const check = (name, ok, extra) => res.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));
  const startupAt = Date.now(); let ready = false;
  while(!ready && Date.now()-startupAt < 20000) {
    try { ready = ev(`typeof S==='object' && typeof INPUT_PURCHASES==='object' && typeof editAct==='function' && typeof MARKET_INTEL==='object'`); } catch(_) {}
    if(!ready) await new Promise(r => setTimeout(r, 100));
  }
  if(!ready) throw new Error('App did not finish loading');
  const dom_ = w.document, val = id => dom_.getElementById(id)?.value;

  // ---- fixtures: one field, one partner, a Khata supplier --------------------------------------------------------------------
  ev(`S.fields=[{id:'f1',name:'North',location:'Taunsa',acres:5,soil:'normal'}];
      S.crops=S.crops||[]; S.partners=[{id:'p1',name:'Bilal',share:50,assignedFields:['f1']}];
      S.khataParties=[{id:'sup1',name:'Farm Supply',type:'Supplier'}];
      S.inventory=[]; S.activities=[]; S.inputPurchases=[]; S.inputCatalog=[];`);
  const draft = (o = {}) => JSON.stringify({itemId:'input-urea', quantity:2, unitId:'bag50', rate:5000, total:10000, date:'2026-12-01', paidHow:'cash', destination:'store', category:'Fertilizer', ...o});

  // 1. Stock you already hold is never split into a second line by a purchase of the same product.
  ev(`S.inventory.push({id:'inv-manual',name:'Urea',category:'Fertilizer',status:'active',qty:100,unit:'kg',costPerUnit:90,moves:[],openingBalance:true})`);
  const r1 = JSON.parse(ev(`JSON.stringify((()=>{const r=INPUT_PURCHASES.commitDraft(${draft()}); return {ok:r.ok,err:r.error||''};})())`));
  check('store purchase lands on the existing Urea stock line', r1.ok && ev(`S.inventory.length`) === 1 && ev(`S.inventory[0].qty`) === 200, JSON.stringify({lines:ev(`S.inventory.map(i=>i.name+':'+i.qty).join(',')`), err:r1.err}));
  ev(`INPUT_PURCHASES.commitDraft(${draft({quantity:1,total:5000,date:'2026-12-02'})})`);
  check('a second purchase keeps adding to that same line', ev(`S.inventory.length`) === 1 && ev(`S.inventory[0].qty`) === 250);

  // 2. A unit mismatch is refused instead of silently creating a second line.
  ev(`S.inventory.push({id:'inv-bag',name:'DAP',category:'Fertilizer',status:'active',qty:3,unit:'bag',costPerUnit:12000,moves:[]})`);
  const r2 = JSON.parse(ev(`JSON.stringify((()=>{const r=INPUT_PURCHASES.commitDraft({itemId:'input-dap',quantity:2,unitId:'bag50',rate:12000,total:24000,date:'2026-12-02',paidHow:'cash',destination:'store',category:'Fertilizer'}); return {ok:r.ok,err:r.error||''};})())`));
  check('a stock line counted in another unit is refused, not duplicated', !r2.ok && /Inventory page/.test(r2.err) && ev(`S.inventory.filter(i=>/^dap$/i.test(i.name)).length`) === 1, r2.err.slice(0, 80));

  // 3. Field purchase -> ledger entry; its money fields are locked and a note-only edit changes nothing else.
  ev(`INPUT_PURCHASES.commitDraft(${draft({destination:'field_now', fieldIds:['f1'], fields:['North'], crop:'Wheat', ownerPaidAmount:4000, partnerContributions:[{partnerId:'p1',amount:6000}], date:'2026-12-03'})})`);
  const actId = ev(`S.activities[0].id`), purchaseId = ev(`S.inputPurchases[0].id`);
  const before = ev(`JSON.stringify({amount:S.activities[0].amount,date:S.activities[0].date,payers:S.activities[0].payerContributions,paidBy:S.activities[0].paidBy})`);
  ev(`editAct('${actId}')`);
  check('purchase-linked entry opens with amount and date locked', dom_.getElementById('ea-amount').readOnly && dom_.getElementById('ea-date').readOnly && !dom_.getElementById('ea-payer-amounts'));
  dom_.getElementById('ea-note').value = 'Top dressing, north block';
  ev(`saveEditAct('${actId}')`);
  const after = ev(`JSON.stringify({amount:S.activities[0].amount,date:S.activities[0].date,payers:S.activities[0].payerContributions,paidBy:S.activities[0].paidBy})`);
  check('saving a note on a purchase-linked entry keeps amount, date and both payers', before === after && ev(`S.activities[0].note`) === 'Top dressing, north block', after.slice(0, 120));

  // 4. Editing the purchase updates the one ledger entry (no second entry) and its generated note.
  ev(`INPUT_PURCHASES.commitDraft(${draft({destination:'field_now', quantity:3, total:15000, fieldIds:['f1'], fields:['North'], crop:'Wheat', ownerPaidAmount:15000, partnerContributions:[], date:'2026-12-03'})},{id:'${purchaseId}'})`);
  check('editing a purchase updates its one ledger entry', ev(`S.activities.length`) === 1 && ev(`S.activities[0].amount`) === 15000);

  // 5. Deleting the ledger entry removes its purchase too, and nothing can bring the cost back.
  ev(`deleteAct('${actId}')`);
  check('deleting the ledger entry also removes its purchase record', ev(`S.activities.length`) === 0 && ev(`S.inputPurchases.filter(p=>p.destination==='field_now').length`) === 0);

  // 6. Repeating a purchase-linked entry never shares the original purchase record.
  ev(`INPUT_PURCHASES.commitDraft(${draft({destination:'field_now', fieldIds:['f1'], fields:['North'], crop:'Wheat', date:'2026-12-04'})})`);
  const orig = ev(`S.activities[0].id`);
  ev(`repeatActivity('${orig}')`);
  check('a repeated entry is a separate plain cost, not a second claim on one purchase', ev(`S.activities.length`) === 2 && ev(`S.activities.filter(a=>a.inputPurchaseId).length`) === 1);

  // 7. Stock use funded by a partner keeps its payers through an unrelated edit, and a double tap uses the stock once.
  ev(`S.activities=[]; S.inputPurchases=[]; S.inventory=[];`);
  ev(`INPUT_PURCHASES.commitDraft(${draft({quantity:2, total:10000, ownerPaidAmount:0, partnerContributions:[{partnerId:'p1',amount:10000}]})})`);
  const invId = ev(`S.inventory[0].id`);
  const useStock = () => { ev(`openAddActivity('Fertilizer')`); };
  ev(`(()=>{ const inv=S.inventory[0]; const act={id:'use1',type:'Fertilizer',fields:['North'],fieldIds:['f1'],crop:'Wheat',amount:2500,unit:'money',isMoney:true,date:'2026-12-05',ownerPct:50,partnerPct:50,paidBy:'owner',note:'',inventoryUse:{itemId:inv.id,name:inv.name,qty:25,unit:inv.unit,unitCost:inv.costPerUnit}}; S.activities.unshift(act); consumeInventory(inv,25,act); })()`);
  const payersBefore = ev(`JSON.stringify(S.activities[0].payerContributions)`);
  check('stock use is funded by the partner who paid for the stock', /p1/.test(payersBefore), payersBefore);
  ev(`editAct('use1')`);
  check('stock-use entry opens with cost locked and no payer picker', dom_.getElementById('ea-amount').readOnly && !dom_.getElementById('ea-payer-amounts'));
  dom_.getElementById('ea-note').value = 'second round';
  ev(`saveEditAct('use1')`);
  check('editing a stock-use note keeps the partner funding and stock level', ev(`JSON.stringify(S.activities[0].payerContributions)`) === payersBefore && ev(`S.inventory[0].qty`) === 75);
  ev(`deleteAct('use1')`);
  check('deleting a stock-use entry returns the stock exactly once', ev(`S.inventory[0].qty`) === 100 && ev(`S.inventory.length`) === 1);
  ev(`(()=>{ const inv=S.inventory[0]; const act={id:'use2',type:'Fertilizer',fields:['North'],fieldIds:['f1'],amount:2500,unit:'money',isMoney:true,date:'2026-12-05',ownerPct:50,partnerPct:50,paidBy:'owner',inventoryUse:{itemId:inv.id,name:inv.name,qty:25,unit:inv.unit,unitCost:inv.costPerUnit}}; S.activities.unshift(act); consumeInventory(inv,25,act); })()`);
  ev(`repeatActivity('use2')`);
  check('repeating a stock-use entry takes stock once more, only when confirmed', ev(`S.inventory[0].qty`) === 50 && ev(`S.activities.length`) === 2);
  w.confirm = () => false; ev(`repeatActivity('use2')`); w.confirm = () => true;
  check('declining the repeat changes nothing', ev(`S.inventory[0].qty`) === 50 && ev(`S.activities.length`) === 2);

  // 8. Data saved by older versions with broken links is repaired on load without deleting anything.
  const repaired = JSON.parse(ev(`JSON.stringify((()=>{ const st={activities:[{id:'x1',type:'Fertilizer',inputPurchaseId:'gone',inputPurchaseDetails:{}},{id:'x2',type:'Fertilizer',inputPurchaseId:'pp'},{id:'x3',type:'Fertilizer',inputPurchaseId:'pp'}],inputPurchases:[{id:'pp',activityId:'x3'}]}; afmRepairPurchaseLinks(st); return st.activities.map(a=>a.id+':'+(a.inputPurchaseId||'-'));})())`));
  check('startup repair drops only the broken or surplus links', repaired.join(',') === 'x1:-,x2:-,x3:pp', repaired.join(','));

  // 9. The Owner / Partner / Jointly paid selector in the purchase form records exactly the amounts shown, and one save makes one purchase.
  ev(`S.activities=[]; S.inputPurchases=[]; S.inventory=[]; S.khataParties=[{id:'sup1',name:'Farm Supply',type:'Supplier'}];`);
  const setv = (id, v) => { const e = dom_.getElementById(id); if(e) e.value = v; };
  const openForm = () => { ev(`INPUT_PURCHASES.openModal({destination:'store',type:'Fertilizer'})`); setv('ap-item', 'input-urea'); ev(`INPUT_PURCHASES.onItemChange('ap')`); setv('ap-unit', 'bag50'); setv('ap-qty', '2'); setv('ap-rate', '5000'); ev(`INPUT_PURCHASES.recalculate('ap','rate')`); };
  const funding = () => ev(`JSON.stringify((({ownerPaidAmount:o,ownerCreditAmount:c,partnerContributions:p})=>({o,c,p:p.map(x=>x.amount)}))(S.inputPurchases[0]))`);
  openForm(); ev(`INPUT_PURCHASES.setPayerMode('ap','partner')`); setv('ap-partner-id-0', 'p1');
  ev(`INPUT_PURCHASES.autoOwnerFunding('ap'); INPUT_PURCHASES.saveModal()`);
  check('Partner paid records the whole bill against the partner and nothing against you', ev(`S.inputPurchases.length`) === 1 && funding() === '{"o":0,"c":0,"p":[10000]}', funding());
  ev(`S.inputPurchases=[]; S.inventory=[];`);
  openForm(); ev(`INPUT_PURCHASES.setPayerMode('ap','joint')`); setv('ap-partner-id-0', 'p1'); setv('ap-partner-amount-0', '3000');
  ev(`INPUT_PURCHASES.markFundingEdited('ap','partner'); INPUT_PURCHASES.autoOwnerFunding('ap')`);
  check('Jointly paid fills the owner with the remainder of the bill', val('ap-owner-paid') === '7000', val('ap-owner-paid'));
  ev(`INPUT_PURCHASES.saveModal()`);
  check('Jointly paid saves owner and partner amounts that add up to the bill, once', ev(`S.inputPurchases.length`) === 1 && funding() === '{"o":7000,"c":0,"p":[3000]}' && ev(`S.inventory[0].qty`) === 100, funding());

  console.log(res.join('\n')); console.log('startup/runtime errors:', JSON.stringify([...new Set(errors)]));
  if(res.some(line => line.startsWith('FAIL ')) || errors.length) process.exitCode = 1;
  dom.window.close();
}, 0)).catch(e => console.log('TEST HARNESS ERROR', e && (e.name+': '+e.message)));
