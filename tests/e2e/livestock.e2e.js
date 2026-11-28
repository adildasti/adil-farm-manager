const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const errors = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push(String(e.message).split('\n')[0]));
JSDOM.fromFile(require('path').join(__dirname, '..', '..', process.argv[2] || '', 'index.html'), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    w.indexedDB = new IDBFactory();
    w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
    { const m = new Map(); Object.defineProperty(w, 'localStorage', { value: { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), key: i => [...m.keys()][i], get length() { return m.size; } } }); }
    w.fetch = () => Promise.reject(new Error('offline')); w.HTMLCanvasElement.prototype.getContext = () => null; w.scrollTo = () => {}; w.confirm = () => true; w.alert = () => {}; w.prompt = () => 'Observed group condition differs from the reminder';
    w.addEventListener('error', e => errors.push('window error: ' + (e.message || String(e.error || 'unknown error'))));
  } }).then(dom => {
  const w = dom.window, ev = c => { try { return w.eval(c); } catch (error) { throw new Error(`${error.message} while evaluating: ${c}`); } }, d = w.document, res = [], startedAt = Date.now();
  const check = (n, ok, x) => res.push((ok ? 'PASS ' : 'FAIL ') + n + (x !== undefined && !ok ? '  -> ' + x : ''));
  const setv = (id, v) => { const e = d.getElementById(id); if (!e) throw new Error('missing field #' + id); e.value = v; };
  const text = () => d.getElementById('ls-root').textContent.replace(/\s+/g, ' ');
  const modal = () => (d.querySelector('#task-modal:not(.hidden) .mbody') || d.getElementById('generic-modal-body')).textContent.replace(/\s+/g, ' ');
  const modalOpen = () => !d.getElementById('generic-modal').classList.contains('hidden') || !d.getElementById('task-modal').classList.contains('hidden');
  const iso = n => ev(`(function(){const x=new Date();x.setDate(x.getDate()-(${n}));const p=v=>String(v).padStart(2,'0');return x.getFullYear()+'-'+p(x.getMonth()+1)+'-'+p(x.getDate())})()`);

  const run = async () => {
    // --- page and navigation
    ev(`showPage('operations')`);
    check('Operations hub has a Livestock card', /Livestock/.test(d.getElementById('page-operations').textContent));
    ev(`showPage('livestock')`);
    check('livestock page is active and keeps Operations highlighted', d.getElementById('page-livestock').classList.contains('active') && d.getElementById('nav-operations').classList.contains('active'));
    check('empty state explains groups', /Start with a group/.test(text()));
    check('state has an empty livestock namespace', ev(`JSON.stringify(Object.keys(S.livestock).sort())`) === '["animals","events","groups","v"]');

    // --- create a sampled calf group through the real form
    ev(`LIVESTOCK_UI.openGroupForm()`);
    check('group form opens with no hard-coded Rs label', modalOpen() && ![...d.querySelectorAll('#generic-modal-body .fl')].some(l => /\bRs\b/.test(l.textContent)));
    setv('ls-g-class', 'calf'); ev(`LIVESTOCK_UI.groupClassChanged()`);
    check('class change sets species and default tracking mode', d.getElementById('ls-g-mode').value === 'sampled' && d.getElementById('ls-g-species').options.length === 2);
    setv('ls-g-name', ''); ev(`LIVESTOCK_UI.saveGroup()`);
    check('empty name is rejected inside the form', /Give the group a name/.test(d.getElementById('ls-err').textContent) && modalOpen());
    setv('ls-g-name', 'Eid calves'); setv('ls-g-date', iso(60)); ev(`LIVESTOCK_UI.saveGroup()`);
    check('group saved and arrival form opened next', ev(`S.livestock.groups.length`) === 1 && /Arrival/.test(d.getElementById('generic-modal-title').textContent), d.getElementById('generic-modal-title').textContent);

    // --- arrival
    const gid = ev(`S.livestock.groups[0].id`);
    setv('ls-date', iso(60)); setv('ls-f-count', '10'); setv('ls-f-amount', '1000000'); setv('ls-f-avgWeightKg', '150'); setv('ls-f-age', '8');
    ev(`LIVESTOCK_UI.saveEvent('${gid}','arrival',null,false)`);
    check('arrival saved: 10 head, age stored in days', ev(`LIVESTOCK_CORE.countOn(S,'${gid}','9999-12-31')`) === 10 && ev(`S.livestock.events[0].ageDays`) === 243, ev(`S.livestock.events[0].ageDays`));
    ev(`LIVESTOCK_UI.back()`);
    check('group card on the list shows the name and 10 head', /Eid calves/.test(text()) && /10\s*head/.test(text()), text().slice(0, 300));
    ev(`window._wxCache={current:{temperature_2m:30,relative_humidity_2m:80,wind_speed_10m:5},daily:{time:['${iso(0)}','${iso(-1)}','${iso(-2)}'],temperature_2m_max:[41,39,37],temperature_2m_min:[2,4,5],precipitation_sum:[4,5,3],precipitation_probability_max:[70,60,50],wind_speed_10m_max:[10,12,9],weather_code:[61,3,2]}}`);
    ev(`LIVESTOCK_UI.openGroup('${gid}')`);
    check('calf overview exposes the liveweight finance planner', /Buy, feed budget and sell-or-keep planner/.test(text()) && /Market Prices/.test(text()));
    ev(`S.partners=[{id:'partner-one',name:'Partner One',share:50}]`); ev(`LIVESTOCK_UI.openGroupEdit('${gid}')`);
    check('group edit offers optional partner ownership shares', !!d.getElementById('ls-ge-share-partner-one') && /earlier entries keep the split/i.test(d.getElementById('generic-modal-body').textContent));
    setv('ls-ge-share-partner-one', '25'); ev(`LIVESTOCK_UI.saveGroupEdit('${gid}')`);
    check('group ownership is stored by stable partner ID and does not rewrite old arrival split', ev(`S.livestock.groups[0].partnerShares[0].partnerId`) === 'partner-one' && ev(`S.livestock.events.find(e=>e.type==='arrival').partnerSharesSnapshot.length`) === 0);
    check('overview shows adaptation phase chip only while within 21 days', !/Arrival adaptation/.test(text()));
    check('overview warns that feed or health costs are missing only when they are', !/no cost/.test(text()));
    check('livestock weather checks use forecast and point to low-cost first steps', /Weather checks/.test(text()) && /clean water/.test(text()) && /Manual on Cow Comfort/.test(text()), text().slice(Math.max(0, text().indexOf('Weather checks') - 80), text().indexOf('Care reminders')));
    check('active livestock group offers database-backed dated reminders', /Care reminders/.test(text()) && /reminder/i.test(text()), text().slice(0, 500));
    ev(`LIVESTOCK_UI.generateGuidance('${gid}')`);
    check('livestock reminders appear in the shared Tasks page with group links', d.getElementById('page-tasks').classList.contains('active') && ev(`S.tasks.some(t=>t.taskType==='livestock' && t.livestockGroupId==='${gid}' && t.sourceIds.length)`));
    const firstLsTask = ev(`S.tasks.find(t=>t.livestockGroupId==='${gid}')`);
    ev(`window.__preservedPlanKey=S.tasks.find(t=>t.livestockGroupId==='${gid}').livestockPlanKey; window.__preservedAction=S.tasks.find(t=>t.livestockGroupId==='${gid}').action`);
    ev(`openTaskModal('${firstLsTask.id}')`);
    check('livestock task editor identifies its group and exposes editable guidance', /Livestock group/.test(modal()) && /small practice/i.test(modal()) && !d.getElementById('tk-cycle'), modal().slice(0, 1000));
    ev(`saveTaskModal()`);
    check('saving a livestock task preserves schedule identity, sources and guidance', ev(`(()=>{const t=S.tasks.find(x=>x.id==='${firstLsTask.id}');return t.livestockPlanKey===window.__preservedPlanKey && t.action===window.__preservedAction && t.sourceIds.length>0})()`));
    ev(`reportTaskMismatch('${firstLsTask.id}')`);
    check('farmer observations are saved on the livestock reminder', ev(`S.tasks.find(t=>t.id==='${firstLsTask.id}').mismatchReports[0].groupId`) === gid);
    check('editing a livestock task does not post it into crop accounts', ev(`S.activities.length`) === 0);
    ev(`showPage('livestock')`); ev(`LIVESTOCK_UI.openGroup('${gid}')`);

    // --- feed, weighing, health, mortality
    const add = (type, fields, date) => { ev(`LIVESTOCK_UI.openEvent('${gid}','${type}')`); setv('ls-date', date); Object.keys(fields).forEach(k => setv('ls-f-' + k, fields[k])); ev(`LIVESTOCK_UI.saveEvent('${gid}','${type}',null,false)`); };
    add('feed', { feedItem: 'Concentrate / wanda', qtyKg: '300', amount: '36000' }, iso(50));
    check('feed saved and modal closed', ev(`S.livestock.events.filter(e=>e.type==='feed').length`) === 1 && !modalOpen());
    check('new money entries snapshot the group ownership split', ev(`S.livestock.events.find(e=>e.type==='feed').partnerSharesSnapshot[0].pct`) === 25);
    add('health', { kind: 'Vaccination', what: 'FMD vaccine', headCount: '10', amount: '3000' }, iso(45));
    add('weigh', { sampleN: '5', avgKg: '165', method: 'Weight tape' }, iso(30));
    add('weigh', { sampleN: '5', avgKg: '180' }, iso(10));
    add('mortality', { count: '1', reason: 'Died', signs: 'Off feed two days' }, iso(5));
    ev(`LIVESTOCK_UI.openGroup('${gid}')`);
    check('overview shows 9 head', /9\s*Head now/.test(text()), text().slice(0, 300));
    check('overview shows daily growth from the weighings', /Daily growth \d+ g/.test(text()) || /\d+ gDaily growth/.test(text()), text().slice(0, 400));
    check('P&L lists purchase, feed and health costs', /Purchase/.test(text()) && /Feed/.test(text()) && /Health/.test(text()));
    check('break-even per head is shown for the remaining animals', /Break-even/.test(text()) && /each of the 9 remaining head/.test(text()));
    check('result is withheld until stock is valued', /not valued yet/.test(text()));
    ev(`LIVESTOCK_UI.openGroupEdit('${gid}')`); setv('ls-ge-tdate', iso(-90)); setv('ls-ge-tw', '210'); ev(`LIVESTOCK_UI.saveGroupEdit('${gid}')`);
    check('calf sale planning calculates a weight pace and points to Market Prices', /Local sale quote/.test(text()) && /Required average gain: 0\.333 kg\/head\/day/.test(text()) && /Open this quote in Market Prices/.test(text()), text().slice(-1300));
    ev(`LIVESTOCK_UI.openFinancePlan('${gid}')`);
    check('finance planner modal captures purchase, target, and itemized feed assumptions', !!d.getElementById('ls-fp-heads') && !!d.getElementById('ls-fp-purchase') && !!d.getElementById('ls-fp-qty-4'));
    setv('ls-fp-heads', '9'); setv('ls-fp-entry', '180'); setv('ls-fp-target', '210'); setv('ls-fp-date', iso(-120)); setv('ls-fp-adg', '0.5');
    setv('ls-fp-purchase', '100000'); setv('ls-fp-saleprice', '600'); setv('ls-fp-futureprice', '600'); setv('ls-fp-hold', '30'); setv('ls-fp-loss', '0'); setv('ls-fp-other', '0'); setv('ls-fp-selling', '0');
    setv('ls-fp-qty-0', '5'); setv('ls-fp-feedprice-0', '20'); ev(`LIVESTOCK_UI.saveFinancePlan('${gid}')`);
    check('saved plan shows reverse buy date, priced feed budget, and sell-or-keep comparison', ev(`S.livestock.groups[0].financialPlan.feedItems[0].priceOverridePerKg`) === 20 && /Reverse plan/.test(text()) && /Feed budget/.test(text()) && /Sell now net scenario/.test(text()), text().slice(-1800));

    // invalid entries are blocked inside the form
    ev(`LIVESTOCK_UI.openEvent('${gid}','sale')`); setv('ls-date', iso(1)); setv('ls-f-count', '12'); setv('ls-f-amount', '100');
    ev(`LIVESTOCK_UI.saveEvent('${gid}','sale',null,false)`);
    check('selling more than the group holds is blocked and the modal stays open', /not enough animals/i.test(d.getElementById('ls-err').textContent) && modalOpen());
    ev(`closeGenericModal()`);

    // stock value then sale then close
    ev(`LIVESTOCK_UI.openStockValue('${gid}')`); setv('ls-sv', '140000'); ev(`LIVESTOCK_UI.saveStockValue('${gid}')`);
    check('stock value gives a result including estimated stock', /Result including estimated stock/.test(text()) && /Remaining 9 head, estimated at/.test(text()));
    add('sale', { count: '9', amount: '1350000', avgWeightKg: '182', buyer: 'Mandi' }, iso(0));
    ev(`LIVESTOCK_UI.setTab('closeout')`);
    check('close-out shows final result of 311,000', /311,000/.test(text()), text().slice(0, 500));
    ev(`LIVESTOCK_UI.closeThis('${gid}')`);
    check('group closes and locks records', ev(`S.livestock.groups[0].status`) === 'closed' && ev(`LIVESTOCK_CORE.addEvent(S,{type:'note',groupId:'${gid}',date:'${iso(0)}',note:'x'}).ok`) === false);
    check('closing a group skips its pending reminders with a reversible reason', ev(`S.tasks.filter(t=>t.livestockGroupId==='${gid}').every(t=>t.status==='skipped' && t.statusReason==='group-closed')`));
    ev(`LIVESTOCK_UI.back()`); ev(`LIVESTOCK_UI.setList('closed')`);
    check('closed group appears under Closed', /Eid calves/.test(text()));

    // --- individual dairy herd
    ev(`LIVESTOCK_UI.setList('active')`); ev(`LIVESTOCK_UI.openGroupForm()`);
    setv('ls-g-class', 'dairy'); ev(`LIVESTOCK_UI.groupClassChanged()`); setv('ls-g-name', 'Milkers'); setv('ls-g-species', 'buffalo'); setv('ls-g-date', iso(200));
    ev(`LIVESTOCK_UI.saveGroup()`);
    check('dairy group opens the add-animal form', /Add animal/.test(d.getElementById('generic-modal-title').textContent));
    const did = ev(`S.livestock.groups[1].id`);
    setv('ls-a-tag', 'B1'); setv('ls-a-sex', 'F'); setv('ls-a-type', 'existing'); setv('ls-a-date', iso(200)); setv('ls-a-amount', '400000'); setv('ls-a-age', '4'); setv('ls-a-ageu', 'years');
    ev(`LIVESTOCK_UI.saveAnimal('${did}')`);
    check('animal saved with an estimated birth date', ev(`S.livestock.animals.length`) === 1 && ev(`S.livestock.animals[0].birthDateEstimated`) === true);
    ev(`LIVESTOCK_UI.openGroup('${did}')`);
    check('buffalo heat screen uses observable signs and avoids the cow THI cutoff', /heat signs matter especially for buffalo/i.test(text()) && /does not apply a cow THI cutoff/i.test(text()));
    ev(`LIVESTOCK_UI.openAnimalForm('${did}')`); setv('ls-a-tag', 'b1'); setv('ls-a-sex', 'F'); setv('ls-a-amount', '1'); ev(`LIVESTOCK_UI.saveAnimal('${did}')`);
    check('duplicate tag is rejected', /already has this tag/.test(d.getElementById('ls-err').textContent));
    ev(`closeGenericModal()`);
    const aid = ev(`S.livestock.animals[0].id`);
    const addD = (type, fields, date) => { ev(`LIVESTOCK_UI.openEvent('${did}','${type}','${aid}')`); setv('ls-date', date); Object.keys(fields).forEach(k => setv('ls-f-' + k, fields[k])); ev(`LIVESTOCK_UI.saveEvent('${did}','${type}',null,false)`); };
    addD('breed', { method: 'Natural' }, iso(150));
    addD('pregcheck', { result: 'Pregnant', method: 'Vet' }, iso(100));
    addD('milk', { am: '6', pm: '5' }, iso(2));
    ev(`LIVESTOCK_UI.openAnimal('${aid}')`);
    check('animal card shows pregnancy date window and milk', /Pregnancy/.test(modal()) && /expected window/.test(modal()) && /11 L last record/.test(modal()), modal().slice(0, 600));
    check('animal card offers breeding, birth and dry-off for a milker', /Dry-off/.test(modal()) && /Birth/.test(modal()) && /Move group/.test(modal()));
    ev(`closeGenericModal()`);
    ev(`LIVESTOCK_UI.openEvent('${did}','birth','${aid}')`); setv('ls-date', iso(0)); setv('ls-f-alive', '1'); setv('ls-f-females', '1'); setv('ls-f-males', '0');
    ev(`LIVESTOCK_UI.saveEvent('${did}','birth',null,false)`);
    check('birth adds the calf as an animal linked to its mother', ev(`S.livestock.animals.length`) === 2 && ev(`S.livestock.animals[1].damId`) === aid && ev(`S.livestock.animals[1].tag`) === 'B1-1');
    ev(`LIVESTOCK_UI.setTab('animals')`);
    check('animals tab lists the milker as milking and the calf', /Milking · day 0/.test(text()) && /B1-1/.test(text()), text().slice(0, 500));

    // --- records tab: edit, delete
    ev(`LIVESTOCK_UI.setTab('records')`);
    check('records tab lists the records with their icons', /Birth/.test(text()) && /Milk/.test(text()));
    const milkId = ev(`S.livestock.events.find(e=>e.type==='milk').id`);
    ev(`LIVESTOCK_UI.openEvent('${did}','milk',null,'${milkId}')`); setv('ls-f-am', '7'); ev(`LIVESTOCK_UI.saveEvent('${did}','milk','${milkId}',false)`);
    check('editing a milk record updates it', ev(`S.livestock.events.find(e=>e.id==='${milkId}').am`) === 7);
    ev(`LIVESTOCK_UI.removeEvent('${milkId}')`);
    check('deleting a record writes an audit trail entry', ev(`S.auditTrail.some(a=>a.entity==='livestock-record' && a.recordId==='${milkId}')`) && ev(`S.livestock.events.some(e=>e.id==='${milkId}')`) === false);

    // A debounce timer can start an async IndexedDB commit and clear its pending flag
    // before the localStorage mirror is written. Explicit flushes must await that commit.
    ev(`(function(){
      window.__e2eOriginalDbSet=afmDbSet;
      window.__e2eWriteStarted=new Promise(resolve=>window.__e2eResolveWriteStarted=resolve);
      window.__e2eHoldDbWrite=true;
      window.__e2eFlushDone=false;
      afmDbSet=async function(id,value){
        if(window.__e2eHoldDbWrite&&id==='farm'){
          window.__e2eHoldDbWrite=false;
          window.__e2eResolveWriteStarted();
          await new Promise(resolve=>window.__e2eReleaseDbWrite=resolve);
        }
        return window.__e2eOriginalDbSet(id,value);
      };
      S.__e2eMirrorProbe='pending';
      save();
    })()`);
    await ev(`window.__e2eWriteStarted`);
    const heldFlush=ev(`window.__e2eFlushPromise=_afmFlushPendingSave().then(()=>{window.__e2eFlushDone=true})`);
    await new Promise(r=>setTimeout(r,15));
    check('flush waits for an IndexedDB write already in flight', !ev(`window.__e2eFlushDone`));
    ev(`window.__e2eReleaseDbWrite()`);
    await ev(`window.__e2eFlushPromise`);
    check('flush completes after the localStorage mirror catches up', ev(`JSON.parse(localStorage.getItem('afm2')||'{}').__e2eMirrorProbe==='pending'`));
    ev(`afmDbSet=window.__e2eOriginalDbSet;delete S.__e2eMirrorProbe;save()`);
    await ev(`_afmFlushPendingSave()`);

    // --- data safety: saves are debounced, so wait for the write, then read both stores
    await new Promise(r => setTimeout(r, 500));
    await ev(`_afmFlushPendingSave()`);
    const saved = JSON.parse(w.localStorage.getItem('afm2') || '{}');
    check('livestock is part of the localStorage mirror of the farm record', !!saved.livestock && saved.livestock.groups.length === 2 && saved.livestock.events.length > 5, JSON.stringify(Object.keys(saved)).slice(0, 120));
    const dbState = await ev(`afmDbGet('farm')`);
    const rec = dbState && (dbState.livestock ? dbState : dbState.state || dbState.value || dbState);
    check('livestock is part of the IndexedDB farm record', !!(rec && rec.livestock && rec.livestock.groups.length === 2 && rec.livestock.animals.length === 2), JSON.stringify({keys:dbState?Object.keys(dbState).slice(0,12):[],ready:ev(`_afmStorageReady`),problem:ev(`_afmStorageProblem`),memoryGroups:ev(`S.livestock.groups.length`),savedGroups:rec?.livestock?.groups?.length}));
    check('normalizeStateShape repairs a missing or broken livestock key', ev(`(function(){const a=normalizeStateShape({livestock:null}).livestock;const b=normalizeStateShape({livestock:{groups:'x'}}).livestock;return Array.isArray(a.groups)&&Array.isArray(b.groups)&&Array.isArray(b.events)})()`));
    check('crop ledger is untouched by livestock activity', ev(`S.activities.length`) === 0);
    check('user text is escaped in the UI', (() => { ev(`LIVESTOCK_UI.openGroupEdit('${did}')`); setv('ls-ge-name', 'Milkers <img src=x onerror=1>'); ev(`LIVESTOCK_UI.saveGroupEdit('${did}')`); ev(`LIVESTOCK_UI.back()`); return !d.querySelector('#ls-root img') && /<img/.test(text()); })());

    console.log(res.join('\n'));
    console.log('\nJS errors:', errors.length ? errors.slice(0, 5) : 'none');
    process.exit(res.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
  };
  const wait = () => {
    if (ev(`typeof LIVESTOCK_UI === 'object' && typeof S === 'object' && S && typeof showPage === 'function' && typeof FARM_ADVISOR === 'object' && typeof MARKET_INTEL === 'object' && typeof _afmStorageReady !== 'undefined' && _afmStorageReady === true`)) { try { run().catch(e => { console.log(res.join('\n')); console.error('E2E crashed:', e.message); process.exit(1); }); } catch (e) { console.log(res.join('\n')); console.error('E2E crashed:', e.message); process.exit(1); } return; }
    if (Date.now() - startedAt >= 15000) { console.log('startup errors:', errors); throw new Error('App did not finish loading'); }
    setTimeout(wait, 100);
  };
  wait();
});
