const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const errors = [], toasts = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); }
    w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null; w.scrollTo = () => {}; w.confirm = () => true; w.alert = () => {};
  } }).then(dom => setTimeout(async () => {
  const w = dom.window, ev = c => w.eval(c), res = [], d = w.document;
  const check = (n, ok, x) => res.push((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined ? '  -> ' + x : ''));
  const startedAt=Date.now(); let ready=false;
  while(!ready&&Date.now()-startedAt<20000) {
    try { ready=ev(`typeof S==='object' && typeof showPage==='function' && typeof sgOpenEntry==='function' && typeof openSacHarvestModal==='function' && typeof _afmStorageReady!=='undefined' && _afmStorageReady===true`); } catch(_) {}
    if(!ready) await new Promise(r=>setTimeout(r,100));
  }
  if(!ready) { console.log('startup/runtime errors:',JSON.stringify([...new Set(errors)])); throw new Error('App and local storage did not finish loading'); }
  const setv = (id, v) => { const e = d.getElementById(id); if(!e) { console.log(res.join('\n')); throw new Error('missing #' + id); } e.value = v; };
  const json = c => JSON.parse(ev(`JSON.stringify(${c})`));

  // farm: 50/50 wheat crop with partner Ali; five 100 kg sacs weighed and pushed to the Harvest Ledger
  ev(`S.fields=[{id:'f1',name:'Bans Wala',acres:5}]; S.partners=[{id:'pa',name:'Ali',share:100,assignedFields:['f1']}]; S.activities=[]; S.grainEntries=[];
      S.crops=[{id:'crop-wheat',name:'Wheat',emoji:'🌾'}];
      S.cycles=[{id:'cy1',crop:'Wheat',cropId:'crop-wheat',emoji:'🌾',fieldIds:['f1'],fields:['Bans Wala'],ownerPct:50,partnerPct:50,sowDate:'2026-11-01',status:'active'}];
      S.grainRates={'c:cy1':2000};`);
  ev(`showPage('harvest-register'); openSacHarvestModal()`);
  { const c = d.querySelector('#hs-field-chips .hf-chip'); if(!c.classList.contains('on')) c.click(); }
  setv('hs-crop', 'Wheat');
  for(let i = 0; i < 5; i++) { setv('hs-weight', '100'); ev(`saveSacHarvest(true)`); }
  ev(`hsDone(); hrOpenPush('sac'); hrDoPush()`);
  check('five 100 kg sacs are in the Harvest Ledger', ev(`S.activities.filter(a=>a.type==='Harvest').length`) === 5);
  const acts = json(`S.activities.filter(a=>a.type==='Harvest').map(a=>a.id)`);

  // 1. the Ledger has its own kg section, separate from money
  ev(`showPage('ledger'); renderLedger()`);
  const sec = d.getElementById('sg-ledger-section');
  check('Ledger shows a Seed & Grain (kg) section with both add buttons', sec && /Seed &|Seed &amp;|Seed &/.test(sec.innerHTML) && /＋ Seed/.test(sec.textContent) && /Grain expense/.test(sec.textContent));
  check('the add-activity picker offers Seed / grain (kg)', /Seed \/ grain \(kg\)/.test(d.getElementById('step-1').textContent));

  // 2. Ali gives 100 kg of his own seed: no price anywhere
  ev(`sgOpenEntry('seed')`);
  check('seed form has no price or rate field', !d.getElementById('sg-rate') && !/Rate|Price|Rs/.test(d.getElementById('generic-modal-body').textContent.replace(/Rs\/Mnd/g,'')));
  setv('sg-crop', 'crop-wheat'); ev(`sgFillCycles()`);
  { const c = d.querySelector('.sg-fchk'); if(!c.checked) c.click(); } ev(`sgFillCycles()`);
  setv('sg-party', 'pa'); setv('sg-kg', '100');
  ev(`sgSaveEntry()`);
  const seed = json(`S.grainEntries[0]`);
  check('seed record saved in kg for Ali, linked to the cycle, no money', seed.kind === 'seed' && seed.kg === 100 && seed.partnerId === 'pa' && seed.cycleId === 'cy1' && !('amount' in seed) && !('rate' in seed), JSON.stringify(seed));
  check('ledger kg section lists it and shows the 100 kg still to take back', /Ali gave seed/.test(sec.textContent) && /100 kg still to take/.test(sec.textContent));
  check('no money activity was created for the seed', ev(`S.activities.filter(a=>a.type!=='Harvest').length`) === 0);

  // 3. 20 kg thresher paid in grain
  ev(`sgOpenEntry('expense')`);
  setv('sg-crop', 'crop-wheat'); ev(`sgFillCycles()`); { const c = d.querySelector('.sg-fchk'); if(!c.checked) c.click(); } ev(`sgFillCycles()`);
  setv('sg-payee', 'Thresher'); setv('sg-kg', '20'); ev(`sgSaveEntry()`);
  const exp = json(`S.grainEntries.find(e=>e.kind==='expense')`);
  check('grain expense saved in kg', exp && exp.kg === 20 && exp.payee === 'Thresher');

  // 4. validation: cannot take more than the entry, nor more than the record
  ev(`sgOpenTake('${exp.id}')`);
  check('grain expenses cannot be taken before seed is returned or marked for money', !ev(`!!_sg`));
  ev(`sgOpenTake('${seed.id}')`);
  setv('sg-t-0', '150'); ev(`sgSaveTake()`);
  check('taking more than the sac holds is refused and nothing changes', !d.getElementById('sg-err').classList.contains('hidden') && ev(`S.activities.every(a=>!(a.grainDeductions||[]).length)`));
  // choose the finest sac (the 3rd): 100 kg
  setv('sg-t-0', ''); setv('sg-t-2', '100'); ev(`sgSaveTake()`);
  check('seed taken from the chosen sac, not the first one', json(`S.activities.find(a=>a.id==='${acts[2]}').grainDeductions`)[0].kg === 100 && ev(`(S.activities.find(a=>a.id==='${acts[0]}').grainDeductions||[]).length`) === 0);
  check('record now reads complete', /taken from the harvest/.test(sec.textContent) && ev(`sgStatus(S.grainEntries.find(e=>e.kind==='seed')).complete`));
  ev(`sgOpenTake('${exp.id}')`); setv('sg-t-3', '20'); ev(`sgSaveTake()`);
  check('grain expense taken from another sac', json(`S.activities.find(a=>a.id==='${acts[3]}').grainDeductions`)[0].kg === 20);

  // 5. the Harvest Ledger shows it and keeps the full scale weight
  ev(`showPage('harvest-ledger'); renderHarvestLedger()`);
  check('harvest ledger note says who got the seed back', /seed back to Ali/.test(d.getElementById('hl-feed').textContent) && /for Thresher/.test(d.getElementById('hl-feed').textContent));
  check('scale weights are untouched (yield stays 500 kg)', ev(`S.activities.filter(a=>a.type==='Harvest').reduce((n,a)=>n+a.kg,0)`) === 500);
  check('grain stock panel has the Seed / exp. column with 3 maund (120 kg)', /Seed \/ exp\./.test(d.getElementById('hl-summary').textContent) && ev(`grainStockRows()[0].taken`) === 3);

  // 6. settlement: 100 kg seed is returned to Ali, 20 kg expense comes off, and 380 kg is divided
  ev(`hlSel=new Set(${JSON.stringify(acts.slice(0, 2))}); hlAssign('owner'); hlSel=new Set(${JSON.stringify(acts.slice(2, 5))}); hlAssign('pa')`);
  const pos = json(`hfPositions()[0]`);
  check('seed is returned to Ali, then the remaining grain and expense are shared', pos.totalKg === 480 && Math.abs(pos.ent.owner - 190) < 0.001 && Math.abs(pos.ent.pa - 290) < 0.001, JSON.stringify([pos.totalKg, pos.ent]));
  ev(`showPage('settlement'); renderSettlementPage()`);
  const sg = d.getElementById('settlement-grain-list').textContent;
  check('settlement shows the kg grain account (harvested, seed, expense, divided)', /Seed & grain account|Seed &amp; grain account/.test(d.getElementById('settlement-grain-list').innerHTML.replace(/&amp;/g,'&')) && /Harvested/.test(sg) && /Seed back to Ali/.test(sg) && /Thresher/.test(sg) && /380 kg/.test(sg));

  // 7. reports carry the kg section, separate columns from money
  const rows = json(`sgReportRows()`);
  check('report rows are kg only', rows.length === 2 && rows.every(r => r['Kg'] > 0 && !('Amount' in r)) && json(`sgAccountRows()`)[0]['Divided by shares (kg)'] === 380);

  // 8. the expense edit screen no longer offers Maund
  ev(`S.activities.push({id:'ex1',type:'Expense',fieldIds:['f1'],fields:['Bans Wala'],crop:'Wheat',cropId:'crop-wheat',amount:500,unit:'money',date:'2026-12-01',ownerPct:50,partnerPct:50,paidBy:'owner',note:'diesel'}); editAct('ex1')`);
  const opts = [...d.querySelectorAll('#ea-unit option')].map(o => o.value);
  check('expense unit is money only: no Maund choice', opts.length === 1 && opts[0] === 'money', opts.join(','));
  ev(`closeGenericModal && closeGenericModal()`);

  // 9. record edits cannot orphan taken grain; delete returns the grain to the heap
  ev(`sgOpenEntry('', '${seed.id}')`); setv('sg-kg', '50'); ev(`sgSaveEntry()`);
  check('seed cannot be lowered below what was already taken', ev(`S.grainEntries.find(e=>e.id==='${seed.id}').kg`) === 100);
  ev(`sgDeleteEntry('${seed.id}')`);
  check('deleting the seed record returns its kg to the heap', ev(`S.grainEntries.length`) === 1 && ev(`S.activities.every(a=>!(a.grainDeductions||[]).some(x=>x.entryId==='${seed.id}'))`) && json(`hfPositions()[0]`).totalKg === 480);

  // 10. selling a sac that already gave 20 kg to the thresher sells only the 80 kg that are left
  ev(`showPage('harvest-ledger'); hlSel=new Set(['${acts[3]}']); hlOpenSale()`);
  setv('hsale-buyer', 'Rana Traders'); setv('hsale-cut', '0'); setv('hsale-rate', '4000'); setv('hsale-recv', '0'); ev(`hsaleCalc()`);
  ev(`hsaleSave()`);
  const sale = json(`S.harvestSales[0]||null`);
  check('sale of a part-used sac sells the net 80 kg', sale && sale.grossKg === 80 && sale.netKg === 80, sale && [sale.grossKg, sale.netKg].join('/'));
  check('the sold sac keeps its 20 kg deduction and counts only 2 maund as sold', json(`S.activities.find(a=>a.id==='${acts[3]}')`).soldQty === 2 && ev(`afmDeductedKg(S.activities.find(a=>a.id==='${acts[3]}'))`) === 20);
  check('the thresher record is still fully taken after the sale', ev(`sgStatus(S.grainEntries.find(e=>e.kind==='expense')).complete`));

  // 11. a partner who gave seed cannot be deleted while the record exists
  ev(`S.partners.push({id:'pz',name:'Zahid',share:50}); S.grainEntries.push({id:'gz',kind:'seed',cropId:'crop-wheat',crop:'Wheat',cycleId:'cy1',fieldIds:['f1'],fields:['Bans Wala'],partnerId:'pz',kg:10,date:'2026-12-01'})`);
  const alerts = []; w.alert = m => alerts.push(m);
  ev(`deletePartner('pz')`);
  check('partner with a seed record is protected from deletion', ev(`S.partners.some(p=>p.id==='pz')`) && alerts.length === 1, alerts[0]);

  console.log(res.join('\n'));
  console.log('\nJS errors:', errors.length ? errors.slice(0, 5) : 'none');
  process.exit(res.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
}, 0));
