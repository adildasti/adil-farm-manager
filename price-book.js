/* ================================================================
   PRICE BOOK  (manual, no AI, no internet)
   You type each crop and input price yourself and update it when the market moves.
   Every price keeps a dated history, so you can see the trend and how old it is.
   Stored in the farm data (S.priceBook), so it is backed up and synced with everything else.
   This module keeps the name MARKET_INTEL and the same hooks the rest of the app uses
   (activity-form hints, plan costs, mandi analytics, dashboard strip).
   ================================================================ */

const MARKET_INTEL = (() => {

  const STALE_DAYS = 14;
  const ESC = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));

  function settings() { return typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {}; }
  function currency() { return String(settings().currency || 'PKR').trim(); }
  function isPakistanMarket() { return (settings().marketCountry || 'Pakistan') === 'Pakistan'; }
  function marketArea() { const s = settings(); return String(s.marketRegion || s.locationName || (s.agronomyRegion === 'south-punjab' ? 'South Punjab' : '')).trim(); }
  function isSouthPunjabMarket() {
    const area = marketArea().toLowerCase();
    return isPakistanMarket() && settings().agronomyRegion !== 'other' && (!area || /south\s*punjab|taunsa|d\.?\s*g\.?\s*khan|layyah|multan|rajanpur|bahawalpur/.test(area));
  }

  // cropKey = the crop name the analytics screens use for the same commodity
  const COMMODITY_DEFS = [
    {id: 'basmati_1509', label: 'Basmati 1509 (paddy)', emoji: '🌾', unit: 'Rs/maund', cropKey: 'Rice'},
    {id: 'basmati_pb07', label: 'PB-07 paddy', emoji: '🌾', unit: 'Rs/maund', cropKey: null},
    {id: 'wheat', label: 'Wheat', emoji: '🌿', unit: 'Rs/maund', cropKey: 'Wheat'},
    {id: 'mung', label: 'Mung bean (moong)', emoji: '🫘', unit: 'Rs/maund', cropKey: 'Mung Bean'},
    {id: 'cotton', label: 'Cotton (phutti)', emoji: '🪴', unit: 'Rs/maund', cropKey: 'Cotton'},
    {id: 'maize', label: 'Maize', emoji: '🌽', unit: 'Rs/maund', cropKey: 'Maize'},
    {id: 'canola', label: 'Canola', emoji: '🌼', unit: 'Rs/maund', cropKey: 'Canola'},
    {id: 'mustard', label: 'Mustard / raya / toria', emoji: '🌼', unit: 'Rs/maund', cropKey: 'Mustard'},
    {id: 'onion', label: 'Onion', emoji: '🧅', unit: 'Rs/maund', cropKey: 'Onion'},
    {id: 'linseed', label: 'Linseed', emoji: '🌱', unit: 'Rs/maund', cropKey: 'Linseed'},
  ];
  const INPUT_DEFS = [
    {id: 'dap', label: 'DAP', emoji: '🧪', unit: 'Rs/50kg bag', category: 'Fertilizer', planItemMatch: ['dap', 'di-ammonium', 'diammonium']},
    {id: 'urea', label: 'Urea', emoji: '🧪', unit: 'Rs/50kg bag', category: 'Fertilizer', planItemMatch: ['urea']},
    {id: 'sop', label: 'SOP (sulphate of potash)', emoji: '🧪', unit: 'Rs/50kg bag', category: 'Fertilizer', planItemMatch: ['sop', 'sulphate of potash', 'potassium sulphate', 'potassium sulfate']},
    {id: 'mop', label: 'MOP (muriate of potash)', emoji: '🧪', unit: 'Rs/50kg bag', category: 'Fertilizer', planItemMatch: ['mop', 'muriate of potash', 'kcl']},
    {id: 'np_16_20', label: 'NP 16-20', emoji: '🧪', unit: 'Rs/50kg bag', category: 'Fertilizer', planItemMatch: ['np 16', 'np16', '16-20']},
    {id: 'nitrophos', label: 'Nitrophos', emoji: '🧪', unit: 'Rs/50kg bag', category: 'Fertilizer', planItemMatch: ['nitrophos']},
    {id: 'can', label: 'CAN', emoji: '🧪', unit: 'Rs/50kg bag', category: 'Fertilizer', planItemMatch: ['calcium ammonium', ' can']},
    {id: 'zinc_sulphate', label: 'Zinc sulphate', emoji: '🧪', unit: 'Rs/kg', category: 'Micronutrient', planItemMatch: ['zinc', 'zn']},
    {id: 'boron', label: 'Boron', emoji: '🧪', unit: 'Rs/kg', category: 'Micronutrient', planItemMatch: ['boron', 'solubor']},
    {id: 'rhizobium', label: 'Rhizobium culture (mung)', emoji: '🫙', unit: 'Rs/packet', category: 'Seed & treatment', planItemMatch: ['rhizobium']},
    {id: 'vitavax', label: 'Seed treatment fungicide', emoji: '🫙', unit: 'Rs/pack', category: 'Seed & treatment', planItemMatch: ['vitavax', 'seed treatment']},
    {id: 'chlorpyrifos', label: 'Chlorpyrifos 40EC', emoji: '🫙', unit: 'Rs/litre', category: 'Pesticide', planItemMatch: ['chlorpyrifos']},
    {id: 'imidacloprid', label: 'Imidacloprid 200SL', emoji: '🫙', unit: 'Rs/litre', category: 'Pesticide', planItemMatch: ['imidacloprid']},
    {id: 'lambda', label: 'Lambda-cyhalothrin 2.5EC', emoji: '🫙', unit: 'Rs/litre', category: 'Pesticide', planItemMatch: ['lambda']},
    {id: 'tricyclazole', label: 'Tricyclazole 75WP (blast)', emoji: '🫙', unit: 'Rs/pack', category: 'Pesticide', planItemMatch: ['tricyclazole']},
    {id: 'fipronil', label: 'Fipronil 5SC', emoji: '🫙', unit: 'Rs/litre', category: 'Pesticide', planItemMatch: ['fipronil']},
    {id: 'propiconazole', label: 'Propiconazole 25EC (rust)', emoji: '🫙', unit: 'Rs/litre', category: 'Pesticide', planItemMatch: ['propiconazole']},
    {id: 'nominee', label: 'Weedicide (Nominee / Pretilachlor)', emoji: '🫙', unit: 'Rs/pack', category: 'Pesticide', planItemMatch: ['nominee', 'pretilachlor']},
    {id: 'diesel', label: 'Diesel (HSD)', emoji: '⛽', unit: 'Rs/litre', category: 'Running cost', planItemMatch: ['diesel']},
    {id: 'tractor_hour', label: 'Tractor hire', emoji: '🚜', unit: 'Rs/hour', category: 'Running cost', planItemMatch: ['tractor']},
    {id: 'labour_day', label: 'Daily labour', emoji: '👷', unit: 'Rs/day', category: 'Running cost', planItemMatch: ['labour', 'labor']},
  ];

  // ---------------------------------------------------------- storage
  function book() {
    if(!S.priceBook || typeof S.priceBook !== 'object' || Array.isArray(S.priceBook)) S.priceBook = {};
    if(!S.priceBook.items) S.priceBook.items = {};
    if(!Array.isArray(S.priceBook.custom)) S.priceBook.custom = [];
    return S.priceBook;
  }
  function allDefs() {
    const custom = book().custom;
    return {
      commodities: COMMODITY_DEFS.concat(custom.filter(c => c.kind === 'commodity')),
      inputs: INPUT_DEFS.concat(custom.filter(c => c.kind === 'input')),
    };
  }
  const todayS = () => (typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10));
  const ageDays = d => (d ? Math.max(0, Math.round((new Date(todayS() + 'T00:00:00') - new Date(d + 'T00:00:00')) / 86400000)) : null);
  function ageText(d) { const a = ageDays(d); return a === null ? 'never' : a === 0 ? 'today' : a === 1 ? 'yesterday' : a + ' days ago'; }
  function entry(id) { return book().items[id] || null; }
  function trend(e) {
    const h = (e && e.history) || [];
    if(h.length < 2) return {dir: 'flat', delta: 0};
    const a = h[h.length - 1].price, b = h[h.length - 2].price;
    return {dir: a > b ? 'up' : a < b ? 'down' : 'flat', delta: a - b};
  }
  function pack(id, defs) {
    const e = entry(id); if(!e || !(e.price > 0)) return null;
    const def = defs.find(d => d.id === id) || {};
    const t = trend(e);
    return {price: e.price, unit: e.unit || def.unit || '', trend: t.dir, delta: t.delta, note: e.note || '', date: e.date, ageDays: ageDays(e.date), stale: ageDays(e.date) > STALE_DAYS};
  }

  // ---------------------------------------------------------- public data API (same shape as before)
  function getPrice(id) { return pack(id, allDefs().commodities); }
  function getInput(id) { return pack(id, allDefs().inputs); }
  function getMandiPrices() {
    const out = {};
    allDefs().commodities.forEach(d => { const p = d.cropKey ? getPrice(d.id) : null; if(p) out[d.cropKey] = p.price; });
    return out;
  }
  function enrichPlanRow(itemName) {
    if(!itemName) return null;
    const lower = String(itemName).toLowerCase();
    for(const def of allDefs().inputs) {
      if((def.planItemMatch || []).some(m => lower.includes(m))) { const p = getInput(def.id); if(p) return p.price; }
    }
    return null;
  }
  function newestDate() {
    const ds = Object.values(book().items).map(e => e.date).filter(Boolean).sort();
    return ds.length ? ds[ds.length - 1] : null;
  }
  function priceCount() { return Object.values(book().items).filter(e => e.price > 0).length; }

  // ---------------------------------------------------------- activity form hint
  function enrichActivityModal(type) {
    const el = document.getElementById('market-price-hint');
    if(!el) return;
    const hints = [];
    const cur = currency();
    const add = (label, p, per) => { if(p) hints.push(`${label}: ${cur} ${Number(p.price).toLocaleString('en-US')}${per}${p.stale ? ' (old)' : ''}`); };
    if(type === 'Fertilizer') { add('DAP', getInput('dap'), '/bag'); add('Urea', getInput('urea'), '/bag'); add('SOP', getInput('sop'), '/bag'); add('Zinc', getInput('zinc_sulphate'), '/kg'); }
    if(type === 'Spray') { ['chlorpyrifos', 'imidacloprid', 'lambda', 'tricyclazole', 'fipronil', 'propiconazole'].forEach(id => add(INPUT_DEFS.find(d => d.id === id).label, getInput(id), '')); }
    if(type === 'Irrigation') { add('Diesel', getInput('diesel'), '/L'); add('Tractor hire', getInput('tractor_hour'), '/hr'); }
    if(type && type.indexOf('Labor') === 0) { add('Farm hand', getInput('labour_day'), '/day'); add('Tractor hire', getInput('tractor_hour'), '/hr'); }
    if(type === 'Seed') { add('DAP (basal)', getInput('dap'), '/bag'); add('Rhizobium', getInput('rhizobium'), ''); }
    if(type === 'Sale' || type === 'Harvest') allDefs().commodities.forEach(d => add(`${d.emoji} ${d.label}`, getPrice(d.id), '/mnd'));
    if(!hints.length) { el.innerHTML = ''; el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.innerHTML = `<div style="background:var(--bll,#e3f2fd);border-radius:8px;padding:9px 12px;margin-bottom:8px;border:1px solid #90caf9">
      <div style="font-size:11px;font-weight:700;color:#1565c0;margin-bottom:4px">📒 Your price book</div>
      <div style="font-size:12px;color:var(--g7);line-height:1.7">${hints.map(ESC).join('<br>')}</div></div>`;
  }

  // ---------------------------------------------------------- editing
  let _edit = null;
  function openPrice(kind, id) {
    const defs = allDefs()[kind === 'commodity' ? 'commodities' : 'inputs'];
    const def = defs.find(d => d.id === id); if(!def) return;
    const e = entry(id) || {};
    _edit = {kind, id};
    document.getElementById('generic-modal-title').textContent = `${def.label}: set price`;
    document.getElementById('generic-modal-body').innerHTML = `
      <div style="font-size:12px;color:var(--g4);margin-bottom:8px">${e.price ? `Last price ${currency()} ${Number(e.price).toLocaleString('en-US')} (${ageText(e.date)}).` : 'No price yet.'} Type the price you see in the market today.</div>
      <div class="frow">
        <div class="fg"><label class="fl">Price (${ESC(def.unit)})</label><input class="fi" type="number" inputmode="decimal" id="pb-price" value="${e.price || ''}" placeholder="0" onkeydown="if(event.key==='Enter')MARKET_INTEL.savePrice()"></div>
        <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="pb-date" value="${todayS()}"></div>
      </div>
      <div class="fg"><label class="fl">Note (market, buyer, grade)</label><input class="fi" id="pb-note" value="${ESC(e.note || '')}" placeholder="e.g. Taunsa mandi, dry 14% moisture"></div>
      <button class="btn-p mt8" onclick="MARKET_INTEL.savePrice()">Save price</button>
      ${e.price ? '<button class="btn-s" style="color:var(--rd)" onclick="MARKET_INTEL.clearPrice()">Remove this price</button>' : ''}
      <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
    setTimeout(() => { const i = document.getElementById('pb-price'); if(i) { i.focus(); i.select(); } }, 60);
  }
  function savePrice() {
    if(!_edit) return;
    const price = parseFloat((document.getElementById('pb-price') || {}).value);
    if(!(price > 0)) { toast('Enter the price'); return; }
    const date = (document.getElementById('pb-date') || {}).value || todayS();
    const note = ((document.getElementById('pb-note') || {}).value || '').trim();
    const b = book(), prev = b.items[_edit.id] || {history: []};
    const hist = (prev.history || []).filter(h => h.date !== date);
    hist.push({date, price}); hist.sort((x, y) => x.date.localeCompare(y.date));
    const last = hist[hist.length - 1];
    b.items[_edit.id] = {price: last.price, date: last.date, note, history: hist.slice(-30)};
    _edit = null; save(); closeGenericModal(); afterChange(); toast('Price saved');
  }
  function clearPrice() {
    if(!_edit) return;
    delete book().items[_edit.id]; _edit = null; save(); closeGenericModal(); afterChange(); toast('Price removed');
  }
  function openAddItem() {
    document.getElementById('generic-modal-title').textContent = 'Add an item to the price book';
    document.getElementById('generic-modal-body').innerHTML = `
      <div class="fg"><label class="fl">Type</label><select class="fsel" id="pbn-kind"><option value="commodity">Crop I sell</option><option value="input">Input I buy</option></select></div>
      <div class="fg"><label class="fl">Name</label><input class="fi" id="pbn-name" placeholder="e.g. Sesame, Pesticide X"></div>
      <div class="fg"><label class="fl">Unit</label><input class="fi" id="pbn-unit" placeholder="Rs/maund, Rs/litre ..."></div>
      <button class="btn-p mt8" onclick="MARKET_INTEL.saveItem()">Add</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }
  function saveItem() {
    const name = ((document.getElementById('pbn-name') || {}).value || '').trim();
    if(!name) { toast('Enter a name'); return; }
    const kind = (document.getElementById('pbn-kind') || {}).value || 'commodity';
    const unit = ((document.getElementById('pbn-unit') || {}).value || '').trim() || (kind === 'commodity' ? 'Rs/maund' : 'Rs/unit');
    const id = 'c_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24) + '_' + Math.random().toString(36).slice(2, 5);
    book().custom.push({id, kind, label: name, unit, emoji: kind === 'commodity' ? '🌾' : '🧪', category: 'Other', cropKey: kind === 'commodity' ? name : null, planItemMatch: [name.toLowerCase()]});
    save(); closeGenericModal(); afterChange();
    openPrice(kind, id);
  }
  function removeItem(id) {
    if(!confirm('Remove this item and its price history?')) return;
    const b = book(); b.custom = b.custom.filter(c => c.id !== id); delete b.items[id]; save(); afterChange();
  }
  function afterChange() {
    try { if(typeof renderMandiPricesLive === 'function') window.renderMandiPricesLive(); } catch(e) {}
    const page = document.getElementById('page-market');
    if(page && page.classList.contains('active')) renderFullPage('market-page-body');
    renderDashStrip('market-dash-strip');
    if(typeof FARM_ADVISOR !== 'undefined') FARM_ADVISOR.renderDashStrip();
  }

  // ---------------------------------------------------------- rendering
  function priceCard(def, kind) {
    const e = entry(def.id), p = kind === 'commodity' ? getPrice(def.id) : getInput(def.id);
    const arrow = p ? (p.trend === 'up' ? '▲' : p.trend === 'down' ? '▼' : '•') : '';
    const col = p ? (p.trend === 'up' ? '#2e7d32' : p.trend === 'down' ? '#c62828' : 'var(--g4)') : 'var(--g4)';
    const hist = e && e.history && e.history.length > 1 ? e.history.slice(-5).map(h => `${short(h.date)} ${Number(h.price).toLocaleString('en-US')}`).join(' · ') : '';
    return `<div class="hf-card" style="border-left-color:${p ? (p.stale ? '#f9a825' : '#2e7d32') : 'var(--g2)'}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
        <div style="min-width:0"><h4>${def.emoji || ''} ${ESC(def.label)}</h4><div class="sub">${p ? `Updated ${ageText(p.date)}${p.stale ? ' <b style="color:#e65100">- update it, the market has moved on</b>' : ''}${p.note ? '<br>' + ESC(p.note) : ''}` : 'No price yet'}${hist ? '<br><span style="opacity:.7">' + ESC(hist) + '</span>' : ''}</div></div>
        <div style="text-align:right;flex-shrink:0">${p ? `<div style="font-size:20px;font-weight:900;color:var(--g7)">${Number(p.price).toLocaleString('en-US')}</div><div style="font-size:10px;color:var(--g4)">${ESC(p.unit)}</div><div style="font-size:11px;font-weight:800;color:${col}">${arrow} ${p.delta ? (p.delta > 0 ? '+' : '') + Number(p.delta).toLocaleString('en-US') : ''}</div>` : ''}</div>
      </div>
      <div class="btns"><button class="edit-btn" onclick="MARKET_INTEL.openPrice('${kind}','${def.id}')">${p ? 'Update price' : 'Set price'}</button>${String(def.id).indexOf('c_') === 0 ? `<button class="del-btn" onclick="MARKET_INTEL.removeItem('${def.id}')">Remove</button>` : ''}</div></div>`;
  }
  function short(d) { return new Date(d + 'T00:00:00').toLocaleDateString('en-GB', {day: 'numeric', month: 'short'}); }

  function renderFullPage(elId) {
    const el = document.getElementById(elId || 'market-page-body'); if(!el) return;
    const defs = allDefs();
    const stale = Object.keys(book().items).filter(id => ageDays(book().items[id].date) > STALE_DAYS).length;
    const cats = {};
    defs.inputs.forEach(d => { (cats[d.category || 'Other'] = cats[d.category || 'Other'] || []).push(d); });
    el.innerHTML = `<div style="padding:0 12px 24px">
      <div class="hf-owe" style="background:var(--gp);border-color:var(--gl);color:var(--gm)">📒 Prices here are the ones <b>you</b> type. Nothing is fetched. Update a price when the market changes; the advisor, plans, sale hints and analytics all read from it.${stale ? `<br><b style="color:#e65100">${stale} price(s) are older than ${STALE_DAYS} days.</b>` : ''}</div>
      <button class="btn-s" onclick="MARKET_INTEL.openAddItem()">+ Add a crop or input</button>
      <div class="hf-sect">Crop sale prices (per 40 kg maund)</div>
      ${defs.commodities.map(d => priceCard(d, 'commodity')).join('')}
      ${Object.keys(cats).map(c => `<div class="hf-sect">${ESC(c)}</div>${cats[c].map(d => priceCard(d, 'input')).join('')}`).join('')}
    </div>`;
  }
  function renderDashStrip(elId) {
    const el = document.getElementById(elId || 'market-dash-strip'); if(!el) return;
    const defs = allDefs().commodities;
    const rows = defs.map(d => ({d, p: getPrice(d.id)})).filter(x => x.p).slice(0, 4);
    if(!rows.length) { el.innerHTML = '<div class="hf-owe" style="margin:0">No prices yet. <b style="cursor:pointer;text-decoration:underline" onclick="showPage(\'market\')">Add your crop prices</b> so the app can value your harvest.</div>'; return; }
    el.innerHTML = rows.map(({d, p}) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid var(--g1)"><span style="font-size:13px">${d.emoji} ${ESC(d.label)}</span><span style="font-size:14px;font-weight:800">${Number(p.price).toLocaleString('en-US')} <span style="font-size:11px;color:${p.trend === 'up' ? '#2e7d32' : p.trend === 'down' ? '#c62828' : 'var(--g4)'}">${p.trend === 'up' ? '▲' : p.trend === 'down' ? '▼' : ''}</span> <span style="font-size:10px;font-weight:500;color:${p.stale ? '#e65100' : 'var(--g4)'}">${ageText(p.date)}</span></span></div>`).join('');
  }

  return {
    getPrice, getInput, getMandiPrices, enrichPlanRow, enrichActivityModal,
    renderDashStrip, renderFullPage,
    forceRefresh: async function(elId) { renderFullPage(elId || 'market-page-body'); return true; },   // nothing to fetch: just redraw
    refresh: async function() { return true; },
    invalidateCache() {}, getCacheAge: () => { const d = newestDate(); return d ? 'last price ' + ageText(d) : 'no prices yet'; },
    isCacheStale: () => priceCount() === 0,
    openPrice, savePrice, clearPrice, openAddItem, saveItem, removeItem,
    isPakistanMarket, canUsePakistanFeeds: () => false, isSouthPunjabMarket,
    COMMODITY_DEFS, INPUT_DEFS,
  };
})();

// The AI catalog of products no longer exists; keep harmless stubs for old references.
const KG_CATALOG = {init() {}, refresh() {}, render() {}, setCat() {}};
function switchMarketTab() {}
function kgSetCat() {}
