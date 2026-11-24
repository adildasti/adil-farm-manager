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
  const w = dom.window, ev = c => w.eval(c), res = [];
  process.on('unhandledRejection', e => { console.log('UNHANDLED', e && (e.name+': '+e.message)); console.log(res.join('\n')); process.exit(1); });
  const check = (name, ok, extra) => res.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));

  // seed a field + an activity that references it
  ev(`S.fields=[{id:'f1',name:'Bans Wala',location:'Taunsa',acres:5,soil:'normal'}]; S.activities=[{id:'a1',type:'Fertilizer',fields:['Bans Wala'],amount:10000,unit:'money',ownerPct:50,partnerPct:50,paidBy:'owner',date:'2026-11-01'}]; S.partners=[{id:'p',name:'Partner',share:50},{id:'p2',name:'Second Partner',share:50}];`);

  // Administration has one field-management entry point; old field links route to the Master Data tab.
  ev(`showPage('admin')`);
  const adminCardLabels = [...w.document.querySelectorAll('#page-admin .erp-hub-card span')].map(el=>el.textContent.trim());
  check('Administration lists Master Data without a duplicate Fields card', adminCardLabels.includes('Master Data') && !adminCardLabels.includes('Fields'));
  ev(`showPage('fields')`);
  check('legacy field links open Master Data Fields', w.document.getElementById('page-mgmt').classList.contains('active') && !w.document.getElementById('page-fields') && w.document.getElementById('mgmt-tab-fields').classList.contains('active'));
  check('Master Data Fields keeps field editing and acreage details', /Add Field/.test(w.document.getElementById('mgmt-content').textContent) && /5 Acres/.test(w.document.getElementById('mgmt-content').textContent));

  // Partner records participate in default shared allocations even without an explicit partnerId.
  ev(`deletePartner('p')`);
  check('partner deletion is blocked when shared financial records depend on it', ev(`S.partners.length`) === 2 && alerts.some(a => /shared allocation rules/.test(a)));

  // 1. deleting a referenced field is blocked
  ev(`deleteField('f1')`);
  check('referenced field cannot be deleted', ev(`S.fields.length`) === 1 && alerts.some(a => /orphan/i.test(a)));

  // 2. deleting an activity writes an audit record
  ev(`deleteAct('a1')`);
  const aud = ev(`JSON.stringify((S.auditTrail||[]).filter(r=>r.action==='delete'))`);
  check('delete of an activity is audited', /a1/.test(aud) && /activities/.test(aud), aud.slice(0, 90));
  check('activity actually removed', ev(`S.activities.length`) === 0);

  // 3. unique field names (modal path)
  ev(`editingId=null; openFieldModal && openFieldModal()`);
  const dom_ = w.document;
  const setv = (id, v) => { const e = dom_.getElementById(id); if (e) e.value = v; return !!e; };
  const have = setv('gm-name', '  bans   wala ') && setv('gm-loc', 'X') && setv('gm-acres', '3');
  if (have) { ev(`saveFieldModal()`); check('duplicate field name (case/space-insensitive) rejected', ev(`S.fields.length`) === 1, 'fields=' + ev('S.fields.length')); }
  else check('field modal reachable', false, 'modal inputs not found');

  // 4. blank performance estimates stay blank (no invented 25000/7/20000)
  ev(`editingId=null; openFieldModal()`);
  setv('gm-name', 'New Plot'); setv('gm-loc', 'Y'); setv('gm-acres', '2'); setv('gm-cost', ''); setv('gm-yield', ''); setv('gm-profit', '');
  ev(`saveFieldModal()`);
  const np = JSON.parse(ev(`JSON.stringify(S.fields.find(f=>f.name==='New Plot')||null)`));
  check('blank per-acre estimates are saved as unknown, not fabricated', np && np.costPerAcre === null && np.yieldPerAcre === null && np.profitPerAcre === null, JSON.stringify(np && [np.costPerAcre, np.yieldPerAcre, np.profitPerAcre]));
  ev(`renderFieldsPage()`);
  check('Master Data field cards render blank estimates as a dash', /—/.test(dom_.body.innerHTML));

  // Currency changes update labels without rewriting user-entered text.
  const currencyProbe = dom_.createElement('div');
  currencyProbe.innerHTML = '<label class="fl">Cost (Rs)</label><span>User note: paid Rs 500</span>';
  dom_.body.appendChild(currencyProbe);
  ev(`FARM_SETTINGS.set('currency','AED'); FARM_SETTINGS.applyToDOM()`);
  check('currency labels follow settings and preserve user text', currencyProbe.querySelector('label').textContent.includes('AED') && currencyProbe.querySelector('span').textContent.includes('Rs 500') && ev(`fmtRs(123)`) === 'AED 123');
  const staleCurrencyLabels = [...dom_.querySelectorAll('label,th,.fl,.cdl,.fsl,.hr-stat-lbl,.settings-card-title,.stat-val,.dsr-amt,.hr-badge-cost,[data-currency-label]')].filter(el => /\bRs\b/.test(el.textContent));
  check('rendered money labels contain no fixed Rs label', staleCurrencyLabels.length === 0, staleCurrencyLabels.slice(0,4).map(el=>el.textContent.trim()).join(' | '));
  ev(`CROP_TRACKER.renderTrackerPage()`);
  check('changing currency does not hide the region-aware crop tracker', ev(`CROP_TRACKER.getAllCrops().includes('Wheat')`) && !/Regional crop tracker paused/.test(dom_.getElementById('tracker-page-body').textContent));
  ev(`FARM_SETTINGS.set('currency','PKR'); FARM_SETTINGS.applyToDOM()`);
  const trackerJson = ev(`JSON.stringify(CROP_TRACKER.createTracker(null,'','Wheat',['Bans Wala'],5,'2026-11-21',['f1'],'c2'))`);
  const tracker = JSON.parse(trackerJson);
  check('new crop tracker stores canonical field and crop IDs', tracker && tracker.fieldIds[0] === 'f1' && tracker.cropId === 'c2');
  currencyProbe.remove();

  // 5. settlement: every open item appears without a hidden 30-row cutoff
  const acts = []; for (let i = 0; i < 45; i++) acts.push(`{id:'s${i}',type:'Seed',fields:['Bans Wala'],amount:1000,unit:'money',ownerPct:50,partnerPct:50,paidBy:'owner',date:'2026-10-${String(1 + i % 28).padStart(2,'0')}'}`);
  ev(`S.activities=[${acts.join(',')}]; renderSettlementPage();`);
  check('settlement displays all 45 open items', (dom_.body.innerHTML.match(/class="settlement-item"/g) || []).length === 45);

  // 6. backup: includes crop tracker + settings WITHOUT API keys; round-trips validation
  w.localStorage.setItem('afm_crop_tracker_v1', JSON.stringify({ plots: [{ id: 'p1' }] }));
  w.localStorage.setItem('afm_settings', JSON.stringify({ farmName: 'T', currency: 'AED', aiApiKey: 'SECRET-KEY', anthropicKey: 'SECRET2' }));
  const blobJson = await new Promise(r => { const b = ev(`buildBackupBlob().blob`); const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(b); });
  const bk = JSON.parse(blobJson);
  check('backup contains crop tracker', bk._cropTracker && bk._cropTracker.plots[0].id === 'p1');
  check('backup contains settings', bk._settings && bk._settings.currency === 'AED');
  check('backup does NOT contain API keys', !/SECRET/.test(blobJson));
  check('backup version bumped and valid', bk._backupVersion === 5 && ev(`afmValidateBackup(${JSON.stringify(bk)})`) === '');

  // 7. pre-import snapshot can be restored
  ev(`S.fields=[{id:'keep',name:'Keep Me',location:'z',acres:1}]`);
  const snapped = await ev(`afmSnapshotBeforeImport()`);
  check('pre-import snapshot stored', snapped === true);
  const rec = await ev(`afmDbGet('pre-import-snapshot')`);
  check('snapshot holds the pre-import data', rec && rec.state.fields[0].name === 'Keep Me');

  // 7b. heavy export libraries load on demand, not at startup
  check('export libraries are NOT loaded at startup', ev(`typeof XLSX`) === 'undefined' && ev(`typeof window.jspdf`) === 'undefined' && ev(`typeof html2canvas`) === 'undefined');
  check('export functions are wrapped to load libraries first', ['exportLedgerExcel','exportLedgerPDF','exportLedgerJPEG','exportSettlementExcel','exportSettlementPDF','exportSettlementJPEG','exportHarvestRegisterPDF','exportHarvestRegisterJPEG'].every(n => ev(`typeof ${n}`) === 'function'));
  await ev(`afmLoadLib(['xlsx','pdf','canvas'])`);
  check('afmLoadLib loads Excel, PDF and image libraries', ev(`typeof XLSX`) === 'object' && ev(`typeof window.jspdf`) === 'object' && ev(`typeof html2canvas`) === 'function');
  check('Excel library works after lazy load', ev(`XLSX.utils.json_to_sheet([{a:1}]) && true`) === true);
  check('PDF library works after lazy load', ev(`typeof new window.jspdf.jsPDF().text`) === 'function');

  // 7c. accessibility: icon-only buttons get names, real names are never overwritten
  const a11yHost = w.document.createElement('div');
  a11yHost.innerHTML = '<button id="t-del" onclick="deleteSettlement(\'x\')">x</button><button id="t-add">\uFF0B</button><button id="t-back">\u2190</button><button id="t-save">Save</button><button id="t-own" aria-label="Mine">x</button>';
  w.document.body.appendChild(a11yHost);
  await new Promise(r => setTimeout(r, 120));
  const lab = id => w.document.getElementById(id).getAttribute('aria-label');
  check('a11y: delete icon button is named from its handler', lab('t-del') === 'Delete settlement', lab('t-del'));
  check('a11y: plus and arrow icons are named Add / Back', lab('t-add') === 'Add' && lab('t-back') === 'Back');
  check('a11y: buttons with text or an aria-label are left alone', lab('t-save') === null && lab('t-own') === 'Mine');
  for (const pg of ['dashboard', 'ledger', 'settlement', 'khata', 'harvest', 'admin', 'settings']) { try { ev(`showPage('${pg}')`); } catch (e) {} await new Promise(r => setTimeout(r, 100)); }
  check('a11y: no unnamed icon-only buttons on main pages', ev(`afmUnlabelledButtons()`) === 0, String(ev(`afmUnlabelledButtons()`)));
  check('pinch-zoom is allowed (no user-scalable=no / maximum-scale=1)', !/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/.test(w.document.querySelector('meta[name=viewport]').content));

  // 7d. auto-backup: Documents when allowed, app storage when Documents is refused (Android 10 without legacy flag)
  const abCalls = []; let refuseDocs = false;
  w.Capacitor = { isNativePlatform: () => true, Plugins: { Filesystem: { writeFile: async o => { abCalls.push(o.directory); if (refuseDocs && o.directory === 'DOCUMENTS') throw new Error('EACCES'); return { uri: 'x' }; } } } };
  const abOk1 = await ev(`autoBackupIfDue(true)`);
  check('auto-backup writes to Documents/AdilFarm when allowed', abOk1 === true && abCalls.join() === 'DOCUMENTS' && ev(`S.dataMeta.autoBackupWhere`) === 'Documents/AdilFarm');
  refuseDocs = true; abCalls.length = 0;
  const abOk2 = await ev(`autoBackupIfDue(true)`);
  check('auto-backup falls back to app storage when Documents is refused', abOk2 === true && abCalls.join() === 'DOCUMENTS,EXTERNAL' && /app storage/.test(ev(`S.dataMeta.autoBackupWhere`)) && !ev(`S.dataMeta.autoBackupError`));
  delete w.Capacitor;

  // 8. error log captures an uncaught error
  w.dispatchEvent(new w.ErrorEvent('error', { message: 'boom test', filename: 'app.js', lineno: 7 }));
  check('error log records uncaught errors', /boom test/.test(ev(`afmErrorLogText()`)));

  console.log(res.join('\n')); console.log('startup/runtime errors:', JSON.stringify([...new Set(errors)]));
  dom.window.close();
}, 4000)).catch(e=>console.log('TEST HARNESS ERROR', e && (e.name+': '+e.message)));
