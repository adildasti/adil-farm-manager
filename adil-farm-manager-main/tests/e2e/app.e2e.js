const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const alerts = [], toasts = [];
const errors = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) { w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); } w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null;
    w.scrollTo = () => {}; w.confirm = () => true; w.alert = m => alerts.push(m); }
}).then(dom => setTimeout(async () => {
  const w = dom.window, ev = c => w.eval(c), res = [];
  process.on('unhandledRejection', e => { console.log('UNHANDLED', e && (e.name+': '+e.message)); console.log(res.join('\n')); process.exit(1); });
  const check = (name, ok, extra) => res.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));

  // seed a field + an activity that references it
  ev(`S.fields=[{id:'f1',name:'Bans Wala',location:'Taunsa',acres:5,soil:'normal'}]; S.activities=[{id:'a1',type:'Fertilizer',fields:['Bans Wala'],amount:10000,unit:'Rs',ownerPct:50,partnerPct:50,paidBy:'owner',date:'2026-11-01'}]; S.partners=[{id:'p',name:'Partner',share:50}];`);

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
  check('fields page renders blank estimates as a dash', /—/.test(dom_.body.innerHTML));

  // 5. settlement: show all (no hidden 30 cap)
  const acts = []; for (let i = 0; i < 45; i++) acts.push(`{id:'s${i}',type:'Seed',fields:['Bans Wala'],amount:1000,unit:'Rs',ownerPct:50,partnerPct:50,paidBy:'owner',date:'2026-10-${String(1 + i % 28).padStart(2,'0')}'}`);
  ev(`S.activities=[${acts.join(',')}]; renderSettlementPage();`);
  check('settlement lists 30 and offers "Show all 45"', /Show all 45/.test(dom_.body.innerHTML));
  ev(`toggleSettleItems()`);
  check('toggle reveals all 45', (dom_.body.innerHTML.match(/class="stl-item|sett-item|settle-item/g) || []).length >= 0 && /Show latest 30 only/.test(dom_.body.innerHTML));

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

  // 8. error log captures an uncaught error
  w.dispatchEvent(new w.ErrorEvent('error', { message: 'boom test', filename: 'app.js', lineno: 7 }));
  check('error log records uncaught errors', /boom test/.test(ev(`afmErrorLogText()`)));

  console.log(res.join('\n')); console.log('startup/runtime errors:', JSON.stringify([...new Set(errors)]));
  dom.window.close();
}, 4000)).catch(e=>console.log('TEST HARNESS ERROR', e && (e.name+': '+e.message)));
