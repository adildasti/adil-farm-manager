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
  process.on('unhandledRejection', e => { console.log('UNHANDLED', e && (e.name+': '+e.message)); if(e&&e.stack)console.log(e.stack); console.log(res.join('\n')); process.exit(1); });
  const check = (name, ok, extra) => res.push((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  -> ' + extra : ''));

  const startupAt=Date.now(); let appReady=false;
  while(!appReady&&Date.now()-startupAt<20000) {
    try { appReady=ev(`typeof S==='object' && typeof showPage==='function' && typeof FARM_SETTINGS==='object' && typeof LIVESTOCK_UI==='object' && typeof FARM_ADVISOR==='object' && typeof MARKET_INTEL==='object' && typeof _afmStorageReady!=='undefined' && _afmStorageReady===true`); } catch(_) {}
    if(!appReady) await new Promise(r=>setTimeout(r,100));
  }
  if(!appReady) { console.log('startup/runtime errors:',JSON.stringify([...new Set(errors)])); throw new Error('App or IndexedDB did not finish loading'); }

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
  check('settlement displays all 45 open items', (dom_.querySelectorAll('#settlement-items-list .settlement-item') || []).length === 45);
  check('partner net report shows who pays whom across all partners',
    ev(`pcoNetPositions().positions.p===-11250 && pcoNetPositions().transfers.some(t=>t.from==='p' && t.to==='owner' && t.amount===11250)`));

  // Partner closeout: move the complete balance to Khata, archive an immutable statement,
  // reopen it with a correction, and settle the correction without changing its snapshot.
  ev(`S.activities[0].note='Original archived note'; setSettlementPartner('p'); pcoOpenSettlement('khata');`);
  check('Khata closeout form opens for the selected partner', dom_.getElementById('pco-method')?.value === 'khata');
  ev(`pcoSaveSettlement()`);
  check('Khata closeout clears the farm balance and creates a linked Khata entry',
    ev(`Math.abs(calcPartnerBalance('p')) < 0.01 && S.khataEntries.some(e=>e.linkedPartnerId==='p' && e.settlementId && khBalance(e.partyId)>0)`));
  ev(`pcoArchiveStatement()`);
  const archivedId = ev(`S.partnerClosures[0]?.id || ''`);
  check('zero-balance statement is archived with a transaction snapshot',
    !!archivedId && ev(`S.partnerClosures[0].snapshot.closingBalance===0 && S.partnerClosures[0].snapshot.activities.length>0`));
  ev(`S.activities[0].note='Edited after archive'; pcoOpenCorrection(${JSON.stringify(archivedId)});`);
  setv('pco-correction-direction', '-1'); setv('pco-correction-amount', '100'); setv('pco-correction-note', 'Missed partner charge');
  ev(`pcoSaveCorrection(${JSON.stringify(archivedId)})`);
  check('correction reopens the archived statement and adds a live balance',
    ev(`S.partnerClosures[0].status==='reopened' && Math.abs(calcPartnerBalance('p')+100)<0.01 && S.partnerClosures[0].snapshot.activities[0].activity.note==='Original archived note'`));
  const correctionId = ev(`S.partnerAdjustments[0]?.id || ''`);
  ev(`pcoSettleCorrection(${JSON.stringify(correctionId)}); pcoSaveSettlement()`);
  check('correction can be settled by cash and the archived statement is reconciled again',
    ev(`S.partnerClosures[0].status==='archived' && Math.abs(calcPartnerBalance('p'))<0.01 && S.settlements.some(s=>s.method==='Cash / bank' && s.balanceOffsetAmount===100 && s.correctionId===${JSON.stringify(correctionId)})`));

  // Harvest closeout delivers previously owed kg from the selected lot and reduces its
  // grain-position value exactly once (the remaining value uses a balance offset).
  ev(`S.activities=[]; S.settlements=[]; S.partnerAdjustments=[]; S.partnerClosures=[]; S.harvestLots=[{id:'lot1',name:'Test grain lot',takerId:'p',totalKg:1000,rate:4000,fixed:[{partyId:'owner',kg:100,deliveredKg:0}]}]; setSettlementPartner('p'); pcoOpenSettlement('harvest');`);
  setv('pco-lot', 'lot1'); setv('pco-kg', '50'); ev(`pcoRefreshSettlementForm(); pcoSaveSettlement()`);
  check('partial harvest settlement records delivered kg and the remaining grain balance',
    ev(`S.harvestLots[0].fixed[0].deliveredKg===50 && Math.abs(calcPartnerBalance('p')-5000)<0.01 && S.settlements[0].balanceOffsetAmount===0`));
  ev(`pcoOpenSettlement('harvest')`);
  setv('pco-lot', 'lot1'); setv('pco-kg', '50'); ev(`pcoRefreshSettlementForm(); pcoSaveSettlement()`);
  check('harvest lot settlement can clear the final grain balance',
    ev(`S.harvestLots[0].fixed[0].deliveredKg===100 && Math.abs(calcPartnerBalance('p'))<0.01`));

  // 6. backup: includes crop tracker + settings WITHOUT API keys; round-trips validation
  w.localStorage.setItem('afm_crop_tracker_v1', JSON.stringify({ plots: [{ id: 'p1' }] }));
  w.localStorage.setItem('afm_settings', JSON.stringify({ farmName: 'T', currency: 'AED', aiApiKey: 'SECRET-KEY', anthropicKey: 'SECRET2' }));
  const backupArtifact = await ev(`buildBackupBlob()`);
  const blobJson = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(backupArtifact.blob); });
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
  abCalls.length = 0;
  const abParallel = await Promise.all([ev(`autoBackupIfDue(true)`), ev(`autoBackupIfDue(true)`)]);
  check('overlapping auto-backups share one fallback write', abParallel.every(Boolean) && abCalls.join() === 'DOCUMENTS,EXTERNAL');
  delete w.Capacitor;

  // Expense records are searchable and preserve actual payer amounts separately from cost shares.
  ev(`S.fields=[{id:'f1',name:'Bans Wala',location:'Taunsa',acres:5,soil:'loamy'}]; S.activities=[]; S.cycles=[]; S.partners=[{id:'p1',name:'Farah',share:50}];`);
  ev(`openAddActivity('Expense')`);
  setv('act-expense-scope','farm'); ev(`toggleExpenseScope('farm')`);
  setv('act-expense-category','Fuel / diesel'); setv('act-expense-item','Tractor diesel');
  setv('act-expense-qty','10'); setv('act-expense-unit','L'); setv('act-expense-rate','50'); ev(`syncExpenseLineTotal()`);
  ev(`actPaidBy='split'; actPayerAmountsDraft={owner:'300',partners:{p1:'200'}}; renderActivityPayerAmounts();`);
  setv('act-payer-owner-amount','300'); setv('act-payer-partner-0','200');
  ev(`saveActivity()`);
  const overhead=JSON.parse(ev(`JSON.stringify(S.activities[0]||null)`));
  const overheadRow=JSON.parse(ev(`JSON.stringify(INPUT_PURCHASES.purchaseReportRows().find(r=>r.id==='act:'+(S.activities[0]?.id||''))||null)`));
  check('farm-wide expense saves without field allocation or a fake field and calculates quantity × rate', overhead&&overhead.allocationScope==='farm'&&overhead.fieldIds.length===0&&overhead.amount===500&&overhead.baseUnitRate===50&&!ev(`S.fields.some(f=>f.migrationPlaceholder&&f.name==='Farm-wide overhead')`),JSON.stringify(overhead&&[overhead.amount,overhead.fieldIds,overhead.baseUnitRate]));
  check('purchase-by-item report shows both actual funders and the cost share', overheadRow&&overheadRow.item==='Tractor diesel'&&overheadRow.location==='Farm-wide overhead'&&/You paid PKR 300/.test(overheadRow.whoPaid)&&/Farah paid PKR 200/.test(overheadRow.whoPaid)&&/Owner 50% · Partner 50%/.test(overheadRow.costShare),overheadRow&&overheadRow.whoPaid);
  ev(`editAct('${overhead?.id||''}')`);
  const overheadEdit=dom_.getElementById('ea-expense-item')&&dom_.getElementById('ea-expense-scope')?.value==='farm'&&dom_.getElementById('ea-expense-item').value==='Tractor diesel';
  ev(`saveEditAct('${overhead?.id||''}')`);
  check('farm-wide itemized expense remains editable without a field',overheadEdit&&ev(`S.activities[0].allocationScope`)==='farm'&&ev(`S.activities[0].itemName`)==='Tractor diesel'&&ev(`S.activities.length`)===1);
  ev(`S.fields.push({id:'legacy-overhead',name:'Farm-wide overhead',migrationPlaceholder:true}); S.activities[0].fieldIds=['legacy-overhead']; S.activities[0].crop='Wheat'; S.activities[0].cropId='wheat'; S.activities[0].cycleId='old-cycle'; save()`);
  check('old farm-wide records drop the fake field link and orphan placeholder safely',ev(`S.activities[0].allocationScope==='farm'&&S.activities[0].fieldIds.length===0&&!S.activities[0].cropId&&!S.activities[0].cycleId&&!S.fields.some(f=>f.id==='legacy-overhead')`));

  // Editing or deleting a water session keeps its linked cost in sync, with an audit entry on deletion.
  ev(`S.fields=[{id:'f1',name:'Bans Wala',location:'Taunsa',acres:5,soil:'loamy'}]; S.activities=[]; S.tubewells=[{id:'tw1',name:'Test Well',dieselPerHr:2,flowRate:10,paidBy:'owner'}]; S.tubewellLogs=[];`);
  ev(`openTubewellLogModal()`); setv('twl-hrs','2'); setv('twl-cost','300'); setv('twl-water','20');
  const twField=dom_.querySelector('.twf-chk'); if(twField) twField.checked=true;
  ev(`saveTwLog()`);
  let twLog=JSON.parse(ev(`JSON.stringify(S.tubewellLogs[0]||null)`));
  const originalLedgerId=twLog&&twLog.ledgerActivityId;
  check('new water session creates one linked ledger cost',twLog&&originalLedgerId&&ev(`S.activities.length`)===1&&ev(`S.activities[0].sourceId`)===twLog.id);
  ev(`openTubewellLogModal('${twLog?.id||''}')`); setv('twl-hrs','2'); setv('twl-cost','360'); setv('twl-water','25'); ev(`saveTwLog()`);
  twLog=JSON.parse(ev(`JSON.stringify(S.tubewellLogs[0]||null)`));
  check('editing a water session updates the same linked cost instead of duplicating it',twLog&&twLog.ledgerActivityId===originalLedgerId&&ev(`S.activities.length`)===1&&ev(`S.activities[0].amount`)===360);
  ev(`deleteTwLog('${twLog?.id||''}')`);
  check('deleting a water session removes its linked ledger cost and records the change',ev(`S.tubewellLogs.length`)===0&&ev(`S.activities.length`)===0&&/tubewellLogs/.test(ev(`JSON.stringify(S.auditTrail)`)));

  // Receipt images live in an IndexedDB side store while backups remain self-contained.
  const proofUrl='data:image/jpeg;base64,ZmFrZVJlY2VpcHQ=';
  ev(`S.activities=[{id:'photo-activity',type:'Expense',attachments:[{id:'photo-1',name:'receipt.jpg',type:'image/jpeg',size:12,dataUrl:'${proofUrl}',createdAt:'2026-11-27T00:00:00.000Z'}]}]`);
  ev(`save()`); await ev(`_afmFlushPendingSave()`);
  const storedPhoto=JSON.parse(ev(`JSON.stringify(S.activities[0].attachments[0])`));
  const photoStoreRecord=await ev(`afmAttachmentDbGet('${storedPhoto.storeKey}')`);
  check('receipt photo moves out of farm state into the attachment store',storedPhoto.storeKey&&!storedPhoto.dataUrl&&photoStoreRecord?.dataUrl===proofUrl);
  check('localStorage farm mirror stays small and references the stored receipt',!w.localStorage.getItem('afm2').includes('ZmFrZVJlY2VpcHQ=')&&w.localStorage.getItem('afm2').includes(storedPhoto.storeKey));
  const photoBackup=await ev(`buildBackupBlob()`);
  const photoBackupJson=await new Promise(r=>{const fr=new w.FileReader();fr.onload=()=>r(fr.result);fr.readAsText(photoBackup.blob);});
  const photoBackupState=JSON.parse(photoBackupJson);
  check('portable backup contains the full receipt image',photoBackupState.activities[0].attachments[0].dataUrl===proofUrl&&!photoBackupState.activities[0].attachments[0].storeKey);
  const photoSnapshot=await ev(`afmSnapshotBeforeImport()`);
  const photoSnapshotRecord=await ev(`afmDbGet('pre-import-snapshot')`);
  check('pre-import recovery copy also retains receipt evidence',photoSnapshot&&photoSnapshotRecord.state.activities[0].attachments[0].dataUrl===proofUrl);
  ev(`S.activities=[]; save()`); await ev(`_afmFlushPendingSave()`);
  check('removed receipt photo is pruned from the attachment store',await ev(`afmAttachmentDbGet('${storedPhoto.storeKey}')`)===null);

  // Legacy inline color combinations receive semantic colors in both appearance modes.
  const themeProbe=dom_.createElement('span'); themeProbe.setAttribute('style','color:#81c784;background:#ffffff'); themeProbe.textContent='Low contrast probe'; dom_.body.appendChild(themeProbe);
  const contrastRatio=(foreground,background)=>{
    const rgb=value=>{const m=String(value).match(/[\d.]+/g);return m&&m.length>=3?m.slice(0,3).map(Number):null;};
    const linear=value=>{const channel=value/255;return channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4;};
    const luminance=value=>{const c=rgb(value);return c&&c.length===3 ? .2126*linear(c[0])+.7152*linear(c[1])+.0722*linear(c[2]) : 0;};
    const a=luminance(foreground),b=luminance(background);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  };
  ev(`FARM_SETTINGS.setThemePreference('dark')`); ev(`AFM_THEME_ADAPTER.refresh(document.body)`);
  let themeStyle=w.getComputedStyle(themeProbe), darkContrast=contrastRatio(themeStyle.color,themeStyle.backgroundColor);
  check('dark theme keeps legacy inline text readable',dom_.documentElement.dataset.theme==='dark'&&darkContrast>=4.5,JSON.stringify({theme:dom_.documentElement.dataset.theme,contrast:darkContrast,color:themeStyle.color,background:themeStyle.backgroundColor,tag:themeProbe.dataset.afmLowContrast}));
  ev(`FARM_SETTINGS.setThemePreference('system')`); ev(`AFM_THEME_ADAPTER.refresh(document.body)`);
  check('system appearance resolves to the current system palette',dom_.documentElement.dataset.themePreference==='system'&&dom_.documentElement.dataset.theme==='light');
  themeStyle=w.getComputedStyle(themeProbe); const lightContrast=contrastRatio(themeStyle.color,themeStyle.backgroundColor);
  check('light theme repairs legacy inline text contrast',lightContrast>=4.5,JSON.stringify({contrast:lightContrast,color:themeStyle.color,background:themeStyle.backgroundColor,tag:themeProbe.dataset.afmLowContrast}));
  themeProbe.remove();

  // SPA back closes an open form before leaving its page.
  ev(`showPage('admin'); openAddActivity('Expense')`);
  w.dispatchEvent(new w.PopStateEvent('popstate',{state:{__villicusApp:true,page:'admin'}}));
  check('Back closes an open activity form and keeps the current page',dom_.getElementById('modal-overlay').classList.contains('hidden')&&dom_.getElementById('page-admin').classList.contains('active'));

  // 8. error log captures an uncaught error
  w.dispatchEvent(new w.ErrorEvent('error', { message: 'boom test', filename: 'app.js', lineno: 7 }));
  check('error log records uncaught errors', /boom test/.test(ev(`afmErrorLogText()`)));

  console.log(res.join('\n')); console.log('startup/runtime errors:', JSON.stringify([...new Set(errors)]));
  if(res.some(line=>line.startsWith('FAIL '))||errors.length) process.exitCode=1;
  dom.window.close();
}, 0)).catch(e=>console.log('TEST HARNESS ERROR', e && (e.name+': '+e.message)));
