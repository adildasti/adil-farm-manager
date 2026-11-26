/*
 * Villicus input purchase ledger.
 *
 * Purchases into stock are recorded here and flow to inventory. They do not
 * become crop costs until stock is used. Purchases applied immediately create
 * one linked field activity and do not add stock. Legacy activities are never
 * rewritten by the migration; an explicit backfill adds details alongside.
 */
const INPUT_PURCHASES = (() => {
  const CATEGORIES = ['Seed', 'Fertilizer', 'Spray', 'Other input'];
  const inputTypes = new Set(['Seed', 'Fertilizer', 'Spray']);
  const WEEKDAYS = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  let _historicalEntryForm = false;
  let _catalogReturnDestination='field_now';
  const num = v => { const n = Number(v); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : null; };
  const round = (n, d = 4) => Math.round((Number(n) || 0) * Math.pow(10, d)) / Math.pow(10, d);
  const norm = s => String(s || '').toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  const normUnit = s => norm(s).replace(/^per\s+/, '');
  const makeId = () => typeof uid === 'function' ? uid() : `ip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const dateToday = () => typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10);

  function ensureState(s = S) {
    if (!s) return null;
    ['inputCatalog', 'inputPurchases', 'priceRounds'].forEach(k => { if (!Array.isArray(s[k])) s[k] = []; });
    if (typeof MARKET_INTEL !== 'undefined' && Array.isArray(MARKET_INTEL.INPUT_DEFS)) {
      MARKET_INTEL.INPUT_DEFS.forEach(def => {
        const id = `input-${def.id}`;
        if (s.inputCatalog.some(x => x.id === id)) return;
        const shape = baseShape(def);
        s.inputCatalog.push({ id, marketItemId: def.id, kind: 'built_in', name: def.label, category: def.category || 'Other input', aliases: (def.planItemMatch || []).slice(), ...shape, active: true, lastPurchasedAt: '', lastSupplierId: '' });
      });
    }
    return s;
  }

  function baseShape(def) {
    const id = String(def.id || '').toLowerCase();
    let baseUnit = 'unit', units = [{ id: 'unit', label: 'unit', factor: 1 }];
    if (['dap','urea','sop','mop','np_16_20','nitrophos','can','zinc_sulphate','boron'].includes(id)) {
      baseUnit = 'kg'; units = [{id:'kg',label:'kg',factor:1},{id:'bag50',label:'50 kg bag',factor:50}];
    } else if (['chlorpyrifos','imidacloprid','lambda','fipronil','propiconazole','diesel'].includes(id)) {
      baseUnit = 'litre'; units = [{id:'litre',label:'litre',factor:1},{id:'bottle1l',label:'1 litre bottle',factor:1},{id:'ml',label:'ml',factor:0.001},{id:'bottle500ml',label:'500 ml bottle',factor:0.5}];
    } else if (id === 'tractor_hour') { baseUnit = 'hour'; units = [{id:'hour',label:'hour',factor:1}]; }
    else if (id === 'labour_day') { baseUnit = 'day'; units = [{id:'day',label:'worker-day',factor:1}]; }
    else if (id === 'rhizobium') { baseUnit = 'packet'; units = [{id:'packet',label:'packet',factor:1}]; }
    else if (id === 'vitavax' || id === 'tricyclazole' || id === 'nominee') { baseUnit = 'pack'; units = [{id:'pack',label:'pack',factor:1}]; }
    else if (/per\s*kg/i.test(def.unit || '')) { baseUnit = 'kg'; units = [{id:'kg',label:'kg',factor:1},{id:'bag50',label:'50 kg bag',factor:50}]; }
    let marketUnitFactor = 1;
    const u = String(def.unit || '').toLowerCase();
    if (/50\s*kg/.test(u)) marketUnitFactor = 50;
    else if (/40\s*kg|maund/.test(u)) marketUnitFactor = 40;
    else if (/25\s*kg/.test(u)) marketUnitFactor = 25;
    const quoteUnit = String(def.unit || `per ${baseUnit}`).replace(/^per\s*/i, '').trim() || baseUnit;
    return { baseUnit, units, marketUnitFactor, quoteUnit };
  }

  function item(id, s = S) { ensureState(s); return s.inputCatalog.find(x => String(x.id) === String(id)) || null; }
  function unitFor(it, unitId) { return (it?.units || []).find(u => String(u.id) === String(unitId)) || null; }
  function itemForType(it, type) {
    const c = norm(it.category);
    if (type === 'Seed') return c === 'seed' || c === 'seed treatment' || c === 'seed & treatment';
    if (type === 'Fertilizer') return c === 'fertilizer' || c === 'micronutrient';
    if (type === 'Spray') return c === 'pesticide' || c === 'spray';
    return true;
  }
  function visibleCatalog(type, s = S) {
    ensureState(s);
    return s.inputCatalog.filter(x => x.active !== false && itemForType(x, type))
      .sort((a,b) => (b.lastPurchasedAt || '').localeCompare(a.lastPurchasedAt || '') || a.name.localeCompare(b.name));
  }

  function computeAmounts(input, it) {
    const q = num(input.quantity), r = num(input.rate), t = num(input.total);
    const factor = Number(input.unitFactor ?? unitFor(it, input.unitId)?.factor);
    if (!(factor > 0)) return {ok:false, error:'Choose a valid unit for this item.'};
    const given = [q !== null, r !== null, t !== null].filter(Boolean).length;
    if (given < 2) return {ok:false, incomplete:true, quantity:q, rate:r, total:t, baseQuantity:q === null ? null : round(q * factor), baseUnit:it.baseUnit, unitFactor:factor};
    let quantity = q, rate = r, total = t;
    if (quantity !== null && rate !== null && total === null) total = quantity * rate;
    else if (quantity !== null && total !== null && rate === null) rate = total / quantity;
    else if (rate !== null && total !== null && quantity === null) quantity = total / rate;
    if (!(quantity > 0) || !(rate > 0) || !(total > 0)) return {ok:false, error:'Quantity, rate and total must be positive.'};
    const expected = quantity * rate;
    const mismatch = q !== null && r !== null && t !== null && Math.abs(expected - total) > Math.max(1, total * 0.02);
    const baseQuantity = round(quantity * factor);
    const baseUnitRate = baseQuantity > 0 ? round(total / baseQuantity, 6) : null;
    const quoteUnitFactor = Number(it.marketUnitFactor) > 0 ? Number(it.marketUnitFactor) : 1;
    return {ok:true, quantity:round(quantity), rate:round(rate, 6), total:round(total, 2), expectedTotal:round(expected,2), mismatch, unitFactor:factor,
      baseQuantity, baseUnit:it.baseUnit, baseUnitRate, marketUnitRate:round(baseUnitRate * quoteUnitFactor, 6), marketUnitFactor:quoteUnitFactor,
      marketUnit:it.quoteUnit || it.baseUnit};
  }

  function warningList(input, it, calc, s = S, lastQuote = null) {
    const out = [];
    if (calc?.mismatch) out.push({code:'math_mismatch', message:'Quantity × rate does not match the entered total.'});
    const q = num(input.quantity), unit = unitFor(it, input.unitId);
    if (q !== null && ((unit?.factor >= 10 && q > 100) || (unit?.factor < 10 && ['litre','ml'].includes(norm(unit?.label)) && q > 1000))) {
      out.push({code:'implausible_quantity', message:`${q} ${unit?.label || 'units'} is an unusually large purchase quantity.`});
    }
    const supplierId = String(input.supplierId || '');
    const date = String(input.date || dateToday());
    const total = calc?.total ?? num(input.total);
    if (total > 0) {
      const duplicate = (s.inputPurchases || []).find(p => p.id !== input.id && p.status !== 'deleted' && p.itemId === it.id && p.date === date && Number(p.total) === Number(total) && String(p.supplierId || '') === supplierId);
      if (duplicate) out.push({code:'possible_duplicate', message:`A ${it.name} purchase for this supplier, date and amount is already recorded.`});
    }
    const quote = lastQuote || (it.marketItemId && typeof MARKET_INTEL !== 'undefined' ? MARKET_INTEL.getInput(it.marketItemId) : null);
    if (calc?.ok && quote?.price > 0 && !quote.currencyMismatch && quote.unit && normUnit(quote.unit) === normUnit(calc.marketUnit)) {
      const diff = Math.abs(calc.marketUnitRate - Number(quote.price)) / Number(quote.price);
      if (diff > 0.3) out.push({code:'price_outlier', message:`This rate is ${Math.round(diff * 100)}% away from the latest saved quote (${quote.currency || ''} ${Number(quote.price).toLocaleString()} / ${quote.unit}).`});
    }
    return out;
  }

  function normalizeDraft(state, input, opts = {}) {
    ensureState(state);
    const it = item(input.itemId, state);
    if (!it) return {ok:false, error:'Choose an input from the catalogue.'};
    const u = unitFor(it, input.unitId);
    if (!u) return {ok:false, error:'Choose a unit valid for this item.'};
    const quantityUnknown = !!input.quantityUnknown;
    const calc = computeAmounts({...input, unitFactor:u.factor}, it);
    if (calc.error) return {ok:false, error:calc.error};
    if (!calc.ok && !quantityUnknown) return {ok:false, error:'Enter any two of quantity, rate and total, or choose “Quantity unknown for now” to save this as incomplete.'};
    const warnings = warningList({...input, id:opts.id || input.id}, it, calc, state, opts.lastQuote);
    const incomplete = quantityUnknown || !calc.ok;
    const total = calc.total ?? num(input.total) ?? 0;
    const paidHow = input.ownSeed ? 'cash' : (input.paidHow || 'cash');
    const paidAmount = input.ownSeed ? 0 : paidHow === 'cash' ? total : paidHow === 'credit' ? 0 : num(input.paidAmount) ?? 0;
    if (!input.ownSeed && paidHow === 'part' && (!(paidAmount>0)||paidAmount>=total)) return {ok:false, error:'For a part-paid purchase, enter an amount greater than zero and below the total.'};
    const supplierId = String(input.supplierId || '');
    const supplier = (state.khataParties || []).find(p => String(p.id) === supplierId);
    if (supplierId && !supplier) return {ok:false, error:'Choose a supplier already listed in Khata.'};
    if (!input.ownSeed && paidHow !== 'cash' && !supplierId) return {ok:false, error:'Choose a Khata supplier for a credit or part-paid purchase.'};
    if (input.destination === 'store' && input.ownSeed) return {ok:false, error:'Farm-saved seed is valued when applied to a field; it is not a cash purchase into store.'};
    if (input.destination === 'store' && !incomplete && !calc.ok) return {ok:false, error:'Enter quantity and price details or mark quantity unknown.'};
    if (input.destination === 'field_now' && !incomplete && !(total > 0)) return {ok:false, error:'Enter the total or mark quantity unknown.'};
    return {ok:true, item:it, unit:u, calc, warnings, status:incomplete?'incomplete':'complete', total:round(total,2), paidHow, paidAmount:round(paidAmount,2), supplier,
      destination:input.destination === 'store' ? 'store' : 'field_now', quantityUnknown, ownSeed:!!input.ownSeed};
  }

  function applyStock(state, record, idFactory = makeId) {
    if (record.destination !== 'store' || record.status !== 'complete' || record.ownSeed) return null;
    let inv = state.inventory.find(x => x.inputItemId === record.itemId);
    if (!inv) {
      inv = {id:idFactory(), inputItemId:record.itemId, name:record.itemName, category:record.inventoryCategory, status:'active', qty:0, unit:record.baseUnit, minQty:null, costPerUnit:null, purchaseDate:record.date, expiry:null, supplier:record.supplierName||'', notes:'', moves:[]};
      state.inventory.push(inv);
    }
    const oldQty = Math.max(0, Number(inv.qty) || 0), addQty = Number(record.baseQuantity) || 0;
    const oldCost = Number(inv.costPerUnit) || 0, addCost = Number(record.baseUnitRate) || 0;
    const nextQty = oldQty + addQty;
    inv.costPerUnit = nextQty > 0 ? round(((oldQty * oldCost) + (addQty * addCost)) / nextQty, 6) : addCost;
    inv.qty = round((Number(inv.qty) || 0) + addQty, 4);
    inv.status = inv.qty > 0 ? 'active' : inv.status;
    inv.purchaseDate = record.date;
    if (record.supplierName) inv.supplier = record.supplierName;
    inv.moves = Array.isArray(inv.moves) ? inv.moves : [];
    inv.moves.push({id:idFactory(),date:record.date,type:'purchase',qty:addQty,unitCost:addCost,paidBy:record.paidHow,inputPurchaseId:record.id,note:record.supplierName||'Input purchase'});
    record.inventoryItemId = inv.id;
    record.inventoryDelta = addQty;
    record.inventoryCostBefore = oldCost;
    return inv;
  }

  function makeRecord(state, input, normalized, opts = {}) {
    const it = normalized.item, calc = normalized.calc;
    const rec = {
      id:opts.id || input.id || makeId(), itemId:it.id, marketItemId:it.marketItemId || '', itemName:it.name, category:it.category,
      cropId:String(input.cropId || ''), crop:String(input.crop || ''), fieldIds:(input.fieldIds || []).map(String), fields:(input.fields || []).slice(), cycleId:String(input.cycleId || ''),
      activityType:String(input.activityType || input.category || ''), inventoryCategory:input.category==='Spray'?'Pesticide':(input.category||it.category),
      quantity:calc.quantity ?? null, unitId:normalized.unit.id, unitLabel:normalized.unit.label, unitFactor:normalized.unit.factor,
      baseQuantity:calc.baseQuantity ?? null, baseUnit:it.baseUnit, rate:calc.rate ?? null, total:normalized.total,
      baseUnitRate:calc.baseUnitRate ?? null, marketUnitRate:calc.marketUnitRate ?? null, marketUnit:calc.marketUnit || it.quoteUnit || it.baseUnit,
      currency:input.currency||(typeof MARKET_INTEL !== 'undefined' && MARKET_INTEL.currency ? MARKET_INTEL.currency() : (typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get().currency:'PKR')),
      date:String(input.date || dateToday()), supplierId:normalized.supplier?.id || '', supplierName:normalized.supplier?.name || '', paidHow:normalized.paidHow,
      paidAmount:normalized.paidAmount, dueDate:String(input.dueDate || ''), destination:normalized.destination, status:normalized.status,
      quantityUnknown:normalized.quantityUnknown, ownSeed:normalized.ownSeed, flags:normalized.warnings.map(w=>w.code), note:String(input.note || ''),
      legacyBackfill:!!input.legacyBackfill, activityId:String(input.activityId || ''), inventoryItemId:'', inventoryDelta:0, inventoryCostBefore:null,
      marketProfileKey:input.marketProfileKey||(typeof MARKET_INTEL !== 'undefined' && MARKET_INTEL.getMarketContext ? MARKET_INTEL.getMarketContext().marketProfileKey : ''),
      marketCountry:input.marketCountry||(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getMarketContext?MARKET_INTEL.getMarketContext().marketCountry:''),
      marketRegion:input.marketRegion||(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getMarketContext?MARKET_INTEL.getMarketContext().marketRegion:''),
      knowledgeRegionId:input.knowledgeRegionId||(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.getMarketContext?MARKET_INTEL.getMarketContext().knowledgeRegionId:''),
      khataEntryIds:[], createdAt:opts.createdAt || new Date().toISOString(), updatedAt:new Date().toISOString(),
      ownerPct:Number(input.ownerPct ?? 50), partnerPct:Number(input.partnerPct ?? 50), paidBy:String(input.paidBy || 'owner'), paidByPartnerId:String(input.paidByPartnerId || ''),
    };
    if (normalized.status === 'complete' && !normalized.ownSeed) applyStock(state, rec, opts.idFactory || makeId);
    if (it.lastPurchasedAt < rec.date) it.lastPurchasedAt = rec.date;
    if (rec.supplierId) it.lastSupplierId = rec.supplierId;
    return rec;
  }

  function applyPurchase(state, input, opts = {}) {
    const normalized = opts.normalized || normalizeDraft(state, input, opts);
    if (!normalized.ok) return normalized;
    if (normalized.warnings.length && !opts.confirmWarnings) return {ok:false, needsConfirmation:true, warnings:normalized.warnings, normalized};
    const rec = makeRecord(state, input, normalized, opts);
    state.inputPurchases.unshift(rec);
    return {ok:true, record:rec, normalized};
  }

  function reverseStock(state, rec) {
    if (!rec?.inventoryItemId || !(Number(rec.inventoryDelta) > 0)) return {ok:true};
    const inv = state.inventory.find(x => x.id === rec.inventoryItemId);
    if (!inv) return {ok:true};
    const moves=Array.isArray(inv.moves)?inv.moves:[];
    const sourceIndex=moves.findIndex(m=>m.inputPurchaseId===rec.id);
    const laterUse=sourceIndex>=0&&moves.slice(sourceIndex+1).some(m=>m.type==='use'||(m.type==='adjust'&&Number(m.qty)<0));
    if(laterUse) return {ok:false,error:'This stock has already been used. Keep the purchase record so the field-use cost and remaining stock stay consistent; correct it with a stock adjustment instead.'};
    const beforeQty = Number(inv.qty) || 0, delta = Number(rec.inventoryDelta) || 0;
    if(beforeQty+1e-8<delta) return {ok:false,error:'The remaining stock is lower than this purchase quantity. Reconcile the stock movements before changing this purchase.'};
    const oldAvg = Number(inv.costPerUnit) || 0, oldCost = Number(rec.baseUnitRate) || 0;
    const afterQty = round(beforeQty - delta, 4);
    const remainingValue = beforeQty * oldAvg - delta * oldCost;
    inv.qty = afterQty;
    inv.costPerUnit = afterQty > 0 ? round(remainingValue / afterQty, 6) : (rec.inventoryCostBefore ?? null);
    inv.moves = (inv.moves || []).filter(m => m.inputPurchaseId !== rec.id);
    if (inv.qty <= 0) inv.status = 'finished';
    if (!state.inputPurchases.some(p => p.id !== rec.id && p.inventoryItemId === inv.id && p.status === 'complete')) inv.supplier = '';
    return {ok:true};
  }

  function removePurchase(state, id) {
    ensureState(state);
    const rec = state.inputPurchases.find(p => p.id === id);
    if (!rec) return null;
    const reversed=reverseStock(state, rec);
    if(reversed?.ok===false) return reversed;
    state.inputPurchases = state.inputPurchases.filter(p => p.id !== id);
    return rec;
  }

  function updatePurchase(state, id, input, opts = {}) {
    const old = state.inputPurchases.find(p => p.id === id);
    if (!old) return {ok:false,error:'Purchase record not found.'};
    const normalized = normalizeDraft(state, {...input,id}, {id, lastQuote:opts.lastQuote});
    if (!normalized.ok) return normalized;
    if (normalized.warnings.length && !opts.confirmWarnings) return {ok:false,needsConfirmation:true,warnings:normalized.warnings,normalized};
    const carry = {id:old.id, activityId:old.activityId, legacyBackfill:old.legacyBackfill, createdAt:old.createdAt, ownerPct:old.ownerPct, partnerPct:old.partnerPct, paidBy:old.paidBy, paidByPartnerId:old.paidByPartnerId,
      fieldIds:old.fieldIds,fields:old.fields,crop:old.crop,cropId:old.cropId,cycleId:old.cycleId,activityType:old.activityType,note:old.note,marketProfileKey:old.marketProfileKey,currency:old.currency,marketCountry:old.marketCountry,marketRegion:old.marketRegion,knowledgeRegionId:old.knowledgeRegionId};
    const reversed=reverseStock(state, old);
    if(reversed?.ok===false) return reversed;
    state.inputPurchases = state.inputPurchases.filter(p => p.id !== id);
    const rec = makeRecord(state,{...input,...carry},normalized,{...opts,id,createdAt:old.createdAt});
    state.inputPurchases.unshift(rec);
    return {ok:true,record:rec,previous:old,normalized};
  }

  function activityDraft(type = actType) {
    if (!inputTypes.has(type)) return null;
    const wrap = document.getElementById('activity-input-purchase-fields');
    const mode = document.getElementById('apf-mode')?.value || 'purchase';
    if (mode !== 'purchase' || wrap?.classList.contains('hidden')) return null;
    return readForm('apf', type);
  }

  function formHtml(prefix, type, destination = 'field_now', inventoryId = '') {
    const rows = visibleCatalog(type);
    const itemOptions = rows.map(x => `<option value="${esc(x.id)}">${esc(x.name)}${x.variety?` · ${esc(x.variety)}`:''}</option>`).join('');
      const suppliers = (S.khataParties || []).slice().sort((a,b)=>a.name.localeCompare(b.name));
    const supplierOptions = suppliers.map(p => `<option value="${esc(p.id)}">${esc(p.name)}${p.type?` · ${esc(p.type)}`:''}</option>`).join('');
    const seed = type === 'Seed';
    return `<div class="ip-form" style="border:1px solid var(--gl);background:var(--gp);border-radius:10px;padding:10px;margin:8px 0">
      ${prefix==='apf'?`<div class="fg"><label class="fl">Entry</label><select class="fsel" id="${prefix}-mode" onchange="INPUT_PURCHASES.setActivityMode(this.value)"><option value="purchase">New purchase details</option><option value="other">Existing stock or other field cost</option></select></div>`:''}
      <div class="fg"><label class="fl">Destination</label><select class="fsel" id="${prefix}-destination" onchange="INPUT_PURCHASES.setDestination('${prefix}',this.value)"><option value="field_now" ${destination==='field_now'?'selected':''}>Used on field now</option><option value="store" ${destination==='store'?'selected':''}>Into store</option></select><div style="font-size:10px;color:var(--g4);margin-top:3px">Stock purchases are charged to a crop only when stock is used.</div></div>
      <div class="fg"><label class="fl">Input item</label><select class="fsel" id="${prefix}-item" onchange="INPUT_PURCHASES.onItemChange('${prefix}')"><option value="">Choose from catalogue…</option>${itemOptions}</select><button class="btn-s" style="margin-top:5px" onclick="INPUT_PURCHASES.openCatalogModal('${type}','${prefix}')">＋ Add a catalogue item</button></div>
      <div class="frow"><div class="fg"><label class="fl">Quantity</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-qty" oninput="INPUT_PURCHASES.recalculate('${prefix}')" placeholder="e.g. 2"></div><div class="fg"><label class="fl">Unit</label><select class="fsel" id="${prefix}-unit" onchange="INPUT_PURCHASES.recalculate('${prefix}')"><option value="">Choose item first</option></select></div></div>
      <div class="frow"><div class="fg"><label class="fl">Rate per selected unit (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-rate" oninput="INPUT_PURCHASES.recalculate('${prefix}','rate')"></div><div class="fg"><label class="fl">Bill total (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-total" oninput="INPUT_PURCHASES.recalculate('${prefix}','total')"></div></div>
      <div class="fg"><label style="display:flex;align-items:center;gap:7px;font-size:12px"><input type="checkbox" id="${prefix}-unknown" onchange="INPUT_PURCHASES.onUnknown('${prefix}')"> Quantity unknown for now — save as incomplete</label></div>
      <div class="frow"><div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="${prefix}-date" value="${dateToday()}"></div><div class="fg"><label class="fl">Supplier / dealer in Khata</label><select class="fsel" id="${prefix}-supplier"><option value="">Cash / supplier not on Khata</option>${supplierOptions}</select></div></div>
      <div class="frow"><div class="fg"><label class="fl">Paid how</label><select class="fsel" id="${prefix}-paid-how" onchange="INPUT_PURCHASES.paymentModeChanged('${prefix}')"><option value="cash">Cash / paid in full</option><option value="credit">Credit</option><option value="part">Part paid</option></select></div><div class="fg" id="${prefix}-paid-wrap" style="display:none"><label class="fl">Paid now (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" inputmode="decimal" min="0" step="any" id="${prefix}-paid"></div></div>
      ${seed?`<label style="display:flex;align-items:center;gap:7px;font-size:12px;margin:3px 0 8px"><input type="checkbox" id="${prefix}-own-seed" onchange="INPUT_PURCHASES.onOwnSeed('${prefix}')"> Farm-saved seed — value at the current market rate when sown</label>`:''}
      <div id="${prefix}-status" style="font-size:11px;color:var(--g4);line-height:1.45"></div>
    </div>`;
  }

  function renderActivityFields(type) {
    const host = document.getElementById('activity-input-purchase-fields');
    if (!host) return;
    const active = inputTypes.has(type);
    host.classList.toggle('hidden', !active);
    host.innerHTML = active ? formHtml('apf', type, 'field_now') : '';
    if (active) {
      const by = {Seed:'Seed',Fertilizer:'Fertilizer',Spray:'Spray'}[type];
      const amount = document.getElementById('amount-only-cost-row'); if (amount) amount.style.display='none';
      const paid = document.getElementById('paid-by-section'); if (paid) paid.style.display='';
      document.getElementById('stock-use-section')?.classList.add('hidden');
      applyDestinationUI('apf','field_now');
    } else {
      const amount = document.getElementById('amount-only-cost-row'); if (amount) amount.style.display='';
      applyDestinationUI('apf','field_now',true);
    }
  }

  function applyDestinationUI(prefix, destination, reset = false) {
    if (prefix !== 'apf') return;
    const store = !reset && destination === 'store';
    ['activity-field-context','activity-share-override','act-note-wrap'].forEach(id => document.getElementById(id)?.classList.toggle('hidden',store));
    ['stock-use-section','amount-only-cost-row','paid-by-section'].forEach(id => { const el=document.getElementById(id); if(el) el.classList.toggle('hidden',store); });
    const stepTitle=document.getElementById('step2-title');
    if(stepTitle && inputTypes.has(actType)) stepTitle.textContent = store ? `${actType} purchase · Into store` : `${actType} · Select Fields`;
  }

  function setDestination(prefix, destination) {
    if (prefix === 'apf') applyDestinationUI(prefix,destination);
    if (prefix === 'ap') { const x=document.getElementById('ap-destination'); if(x) x.value=destination; }
    recalculate(prefix);
  }
  function setActivityMode(mode) {
    const isPurchase = mode === 'purchase';
    const host=document.getElementById('activity-input-purchase-fields');
    const controls=host?.querySelectorAll('.ip-form .fg:not(:first-child)');
    controls?.forEach(el=>el.classList.toggle('hidden',!isPurchase));
    const amount=document.getElementById('amount-only-cost-row'); if(amount) amount.style.display=isPurchase?'none':'';
    const stock=document.getElementById('stock-use-section'); if(stock) stock.classList.toggle('hidden',isPurchase);
    const wrap=document.getElementById('apf-destination')?.closest('.fg'); if(wrap) wrap.classList.toggle('hidden',!isPurchase);
    if(isPurchase) applyDestinationUI('apf',document.getElementById('apf-destination')?.value||'field_now');
    else applyDestinationUI('apf','field_now',true);
  }

  function onItemChange(prefix) {
    const it=item(document.getElementById(`${prefix}-item`)?.value);
    const unit=document.getElementById(`${prefix}-unit`); if(!unit) return;
    unit.innerHTML=it?it.units.map(u=>`<option value="${esc(u.id)}">${esc(u.label)}</option>`).join(''):'<option value="">Choose item first</option>';
    if(it) {
      const pref=it.units.find(u=>u.factor===it.marketUnitFactor) || it.units[0];
      unit.value=pref?.id||it.units[0]?.id||'';
      const supplier=document.getElementById(`${prefix}-supplier`); if(supplier && it.lastSupplierId) supplier.value=it.lastSupplierId;
      const quote=!(_historicalEntryForm&&prefix==='ap')&&it.marketItemId&&MARKET_INTEL.getInput(it.marketItemId);
      const rate=document.getElementById(`${prefix}-rate`);
      if(rate && quote?.price && !quote.currencyMismatch && quote.unit && normUnit(quote.unit)===normUnit(it.quoteUnit)) {
        const selected=unitFor(it,unit.value);
        const marketToSelected=Number(selected?.factor||1)/Number(it.marketUnitFactor||1);
        rate.value=round(Number(quote.price)*marketToSelected,4);
      }
    }
    recalculate(prefix);
  }

  function readForm(prefix, type = '') {
    const itemId=document.getElementById(`${prefix}-item`)?.value||'';
    const it=item(itemId);
    const unit=unitFor(it,document.getElementById(`${prefix}-unit`)?.value||'');
    const typeCategory={Seed:'Seed',Fertilizer:'Fertilizer',Spray:'Spray'}[type]||'';
    return {itemId,quantity:document.getElementById(`${prefix}-qty`)?.value||'',unitId:unit?.id||'',unitFactor:unit?.factor,
      rate:document.getElementById(`${prefix}-rate`)?.value||'',total:document.getElementById(`${prefix}-total`)?.value||'',quantityUnknown:document.getElementById(`${prefix}-unknown`)?.checked||false,
      destination:document.getElementById(`${prefix}-destination`)?.value||'field_now',date:document.getElementById(`${prefix}-date`)?.value||dateToday(),
      supplierId:document.getElementById(`${prefix}-supplier`)?.value||'',paidHow:document.getElementById(`${prefix}-paid-how`)?.value||'cash',paidAmount:document.getElementById(`${prefix}-paid`)?.value||'',
      ownSeed:document.getElementById(`${prefix}-own-seed`)?.checked||false,category:typeCategory};
  }

  function recalculate(prefix, changed = '') {
    const input=readForm(prefix, prefix==='apf'?actType:''); const it=item(input.itemId);
    const status=document.getElementById(`${prefix}-status`); if(!it) { if(status) status.textContent='Select a catalog item first.'; return; }
    const result=computeAmounts(input,it);
    const qty=document.getElementById(`${prefix}-qty`), rate=document.getElementById(`${prefix}-rate`), total=document.getElementById(`${prefix}-total`);
    const unknown=document.getElementById(`${prefix}-unknown`);
    if(changed!=='unknown'&&unknown&&[qty?.value,rate?.value,total?.value].filter(v=>num(v)!==null).length>=2) unknown.checked=false;
    if(result.ok) {
      if(changed==='rate' && total && num(qty?.value)>0) total.value=round((num(qty.value)||0)*result.rate,2);
      else if(changed==='total' && rate && num(qty?.value)>0) rate.value=round(result.total/num(qty.value),6);
      else { if(qty&&result.quantity!==null) qty.value=result.quantity; if(rate&&result.rate!==null) rate.value=result.rate; if(total&&result.total!==null) total.value=result.total; }
      if(prefix==='apf') { const money=document.getElementById('total-cost'); if(money) money.value=result.total; try{calcDistribution();}catch(_){} }
      if(status) status.textContent=`${round(result.baseQuantity,3)} ${it.baseUnit} · ${afmCurrencyLabel()} ${Number(result.baseUnitRate).toLocaleString()} per ${it.baseUnit}${result.mismatch?' · check: entered values do not multiply out':''}`;
    } else if (status) status.textContent=input.quantityUnknown?'Saved as incomplete; no stock or quote is created until details are added.':'Enter any two of quantity, rate and total, or mark quantity unknown.';
  }

  function onUnknown(prefix) { recalculate(prefix,'unknown'); }
  function paymentModeChanged(prefix) {
    const mode=document.getElementById(`${prefix}-paid-how`)?.value;
    const wrap=document.getElementById(`${prefix}-paid-wrap`); if(wrap) wrap.style.display=mode==='part'?'':'none';
  }
  function onOwnSeed(prefix) {
    const checked=document.getElementById(`${prefix}-own-seed`)?.checked;
    const supplier=document.getElementById(`${prefix}-supplier`), paid=document.getElementById(`${prefix}-paid-how`), dest=document.getElementById(`${prefix}-destination`);
    if(checked) { if(supplier) supplier.value=''; if(paid) paid.value='cash'; if(dest) dest.value='field_now'; setDestination(prefix,'field_now'); }
    recalculate(prefix);
  }

  function collectContext(prefix, type) {
    const draft=readForm(prefix,type);
    if(prefix==='apf') {
      const fields=Object.keys(selFields||{});
      draft.fieldIds=fields.map(String); draft.fields=fields.map(fid=>selFields[fid]?.name||fid);
      draft.crop=document.getElementById('act-crop-select')?.value||'';
      draft.activityType=type;
      draft.cropId=typeof afmCropIdFor==='function'?afmCropIdFor({crop:draft.crop}):'';
      draft.cycleId=document.getElementById('act-cycle-select')?.value||'';
      draft.ownerPct=Number(document.getElementById('act-owner-pct')?.value)||50;
      draft.partnerPct=Number(document.getElementById('act-partner-pct')?.value)||50;
      draft.paidBy=actPaidBy;
      draft.paidByPartnerId=document.getElementById('act-paid-partner')?.value||'';
      draft.note=document.getElementById('act-note')?.value||'';
    }
    return draft;
  }

  function latestQuoteFor(it) { return it?.marketItemId&&typeof MARKET_INTEL!=='undefined'?MARKET_INTEL.getInput(it.marketItemId):null; }
  function setLinkedActivity(rec, input) {
    if(rec.destination!=='field_now' || rec.legacyBackfill || !(rec.total>0)) return;
    let act=rec.activityId&&S.activities.find(a=>a.id===rec.activityId);
    if(!act) {
      act={id:makeId(),type:rec.activityType||'Expense',fieldIds:rec.fieldIds||[],fields:rec.fields||[],crop:rec.crop||'',cropId:rec.cropId||'',cycleId:rec.cycleId||'',amount:rec.total,unit:'money',qty:rec.quantity,itemUnit:rec.unitLabel,itemId:rec.itemId,supplier:rec.supplierName||'',date:rec.date,note:rec.note||(rec.ownSeed?`Own seed · market-valued at sowing · ${rec.quantity} ${rec.unitLabel}`:`${rec.itemName} · ${rec.quantity} ${rec.unitLabel}`),ownerPct:rec.ownerPct??50,partnerPct:rec.partnerPct??50,paidBy:rec.paidBy||'owner',paidByPartnerId:rec.paidByPartnerId||'',inputPurchaseId:rec.id,inputPurchaseDetails:{itemId:rec.itemId,quantity:rec.quantity,unit:rec.unitLabel,rate:rec.rate,total:rec.total,supplierId:rec.supplierId,status:rec.status,ownSeed:rec.ownSeed}};
      if(typeof syncCycleFromActivity==='function') syncCycleFromActivity(act);
      S.activities.unshift(act); rec.activityId=act.id;
    } else if(!rec.legacyBackfill) {
      act.amount=rec.total; act.date=rec.date; act.qty=rec.quantity; act.itemUnit=rec.unitLabel; act.itemId=rec.itemId; act.supplier=rec.supplierName||''; act.inputPurchaseId=rec.id;
      act.inputPurchaseDetails={itemId:rec.itemId,quantity:rec.quantity,unit:rec.unitLabel,rate:rec.rate,total:rec.total,supplierId:rec.supplierId,status:rec.status,ownSeed:rec.ownSeed};
    }
  }

  function syncSideEffects(rec, old = null) {
    if(old?.activityId && !old.legacyBackfill && old.destination==='field_now' && rec.destination==='store') {
      S.activities=S.activities.filter(a=>a.id!==old.activityId);
      if(typeof refreshCycleHarvestState==='function') refreshCycleHarvestState();
      rec.activityId='';
    }
    if(typeof MARKET_INTEL!=='undefined') {
      if(old) MARKET_INTEL.removeSourceQuote(old.id);
      if(rec.status==='complete'&&!rec.ownSeed&&rec.marketItemId) MARKET_INTEL.recordInputPurchaseQuote(rec.marketItemId,rec);
    }
    if(typeof khSyncInputPurchase==='function') {
      if(old) khSyncInputPurchase(null,old.id);
      if(rec.status==='complete'&&!rec.ownSeed) {
        const entryIds=khSyncInputPurchase(rec)||[];
        rec.khataEntryIds=entryIds;
      }
    }
    if(rec.destination==='field_now'&&rec.total>0) setLinkedActivity(rec,rec);
  }

  function commitDraft(input, opts = {}) {
    ensureState();
    const it=item(input.itemId);
    const normalized=normalizeDraft(S,input,{id:opts.id,lastQuote:latestQuoteFor(it)});
    if(!normalized.ok) return normalized;
    if(normalized.warnings.length&&!opts.confirmWarnings) return {ok:false,needsConfirmation:true,warnings:normalized.warnings,normalized};
    if(opts.id) {
      const result=updatePurchase(S,opts.id,input,{confirmWarnings:true,normalized,lastQuote:latestQuoteFor(it)});
      if(result.ok) syncSideEffects(result.record,result.previous);
      return result;
    }
    const result=applyPurchase(S,input,{confirmWarnings:true,normalized});
    if(!result.ok) return result;
    if(result.record.destination==='field_now'&&result.normalized.total>0) setLinkedActivity(result.record,input);
    syncSideEffects(result.record);
    return result;
  }

  function confirmAndCommit(input, opts = {}) {
    let result=commitDraft(input,opts);
    if(result.needsConfirmation) {
      const msgs=result.warnings.map(w=>`• ${w.message}`).join('\n');
      if(!confirm(`Please check this purchase:\n\n${msgs}\n\nSave it anyway?`)) return {ok:false,cancelled:true};
      result=commitDraft(input,{...opts,confirmWarnings:true});
    }
    return result;
  }

  function saveActivityPurchase() {
    const input=collectContext('apf',actType);
    if(!input.itemId) { toast('Choose an input from the catalogue.'); return {ok:false}; }
    if(input.destination==='field_now' && !input.fieldIds.length) { toast('Select at least one field for an input used now.'); return {ok:false}; }
    const result=confirmAndCommit(input);
    if(result.ok) {
      save(); closeModalAct();
      if(input.destination==='store') { renderInventory(); toast(result.record.status==='incomplete'?'Saved as incomplete; no stock or quote added.':'Purchase added to store. Crop costs are recorded when used.'); showPage('inventory'); }
      else { renderLedger(); renderDash(); toast(result.record.status==='incomplete'?'Field cost saved with incomplete purchase details.':'Input use and purchase details saved.'); }
    } else if(result.error) toast(`⚠️ ${result.error}`);
    return result;
  }

  function openModal(options = {}) {
    _historicalEntryForm=!!options.backfill;
    ensureState();
    const type=options.type || 'Other input';
    document.getElementById('generic-modal-title').textContent=options.id?'Edit input purchase':'Record input purchase';
    const old=options.id?S.inputPurchases.find(p=>p.id===options.id):null;
    const host=document.getElementById('generic-modal-body');
    host.innerHTML=formHtml('ap',type,options.destination||old?.destination||'store');
    document.getElementById('generic-modal-body').insertAdjacentHTML('beforeend',`<div style="display:flex;gap:7px;margin-top:8px"><button class="btn-p" onclick="INPUT_PURCHASES.saveModal('${options.id||''}')">${options.id?'Save changes':'Save purchase'}</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button></div>`);
    if(old) {
      const set=(id,v)=>{const x=document.getElementById(`ap-${id}`);if(x&&v!==undefined&&v!==null)x.value=v;};
      set('item',old.itemId); onItemChange('ap'); set('qty',old.quantity); set('unit',old.unitId); set('rate',old.rate); set('total',old.total); set('date',old.date); set('supplier',old.supplierId); set('paid-how',old.paidHow); set('paid',old.paidAmount); set('destination',old.destination);
      if(old.quantityUnknown) document.getElementById('ap-unknown').checked=true;
      if(old.ownSeed && document.getElementById('ap-own-seed')) document.getElementById('ap-own-seed').checked=true;
      recalculate('ap'); paymentModeChanged('ap');
    } else if(options.itemId) {
      const sel=document.getElementById('ap-item'); if(sel){sel.value=options.itemId;onItemChange('ap');}
    }
    document.getElementById('generic-modal').classList.remove('hidden');
  }

  function openAddChoice() {
    document.getElementById('generic-modal-title').textContent='Add to Inventory';
    document.getElementById('generic-modal-body').innerHTML=`<div style="font-size:12px;color:var(--g4);line-height:1.5;margin-bottom:10px">Record newly bought seed, fertilizer and spray through the shared purchase form. Use the inventory form for equipment, other assets or stock already on hand when you started.</div><button class="btn-p" onclick="INPUT_PURCHASES.openModal({destination:'store'})">Record a seed, fertilizer or spray purchase</button><button class="btn-s" onclick="openInventoryModal()">Equipment, other item, or opening balance</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }

  function ensureInventoryCatalogLink(inv) {
    if(!inv) return null;
    if(inv.inputItemId) return item(inv.inputItemId);
    const categories={Seed:'Seed',Fertilizer:'Fertilizer',Pesticide:'Spray'};
    const type=categories[inv.category]; if(!type) return null;
    ensureState();
    const id=`input-legacy-inventory-${String(inv.id).replace(/[^a-zA-Z0-9_-]/g,'_')}`;
    const existing=S.inputCatalog.find(x=>x.id===id);
    if(existing) { inv.inputItemId=existing.id; return existing; }
    const baseUnit=String(inv.unit||'unit').trim()||'unit';
    const category=inv.category==='Pesticide'?'Pesticide':inv.category;
    let marketItemId=`legacy_inventory_${String(inv.id).replace(/[^a-zA-Z0-9_-]/g,'_')}`;
    if(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.ensureInputItem) marketItemId=MARKET_INTEL.ensureInputItem({id:marketItemId,label:inv.name,unit:`per ${baseUnit}`,category,emoji:type==='Seed'?'🌱':'🧪',inputCatalogId:id});
    const linked={id,marketItemId,kind:'legacy_inventory',legacyInventoryId:String(inv.id),name:String(inv.name||'Inventory input'),category,aliases:[],baseUnit,units:[{id:'base',label:baseUnit,factor:1}],marketUnitFactor:1,quoteUnit:baseUnit,active:true,lastPurchasedAt:'',lastSupplierId:''};
    S.inputCatalog.push(linked); inv.inputItemId=id; save();
    return linked;
  }

  function openRestock(inventoryId) {
    const inv=(S.inventory||[]).find(x=>String(x.id)===String(inventoryId)); if(!inv) return false;
    if(inv.inputItemId||['Seed','Fertilizer','Pesticide'].includes(inv.category)) {
      const linked=ensureInventoryCatalogLink(inv);
      if(!linked) { toast('Could not link this stock item to the input catalogue.'); return false; }
      openModal({destination:'store',itemId:linked.id,type:inv.category==='Pesticide'?'Spray':inv.category});
      return true;
    }
    return false;
  }

  function saveModal(id = '') {
    const old=id&&S.inputPurchases.find(p=>p.id===id);
    const selectedItem=item(document.getElementById('ap-item')?.value);
    const input=readForm('ap',old?.activityType||selectedItem?.category||'');
    if(old?.legacyBackfill&&input.destination!=='field_now') { toast('Backfilled historical field costs must stay linked to their original field activity.'); return {ok:false}; }
    const result=confirmAndCommit(input,id?{id}:{});
    if(result.ok) { save(); closeGenericModal(); renderInventory(); if(typeof MARKET_INTEL!=='undefined') MARKET_INTEL.renderFullPage('market-page-body'); toast(result.record.status==='incomplete'?'Saved as incomplete; no stock or quote added.':'Purchase saved.'); }
    else if(result.error) toast(`⚠️ ${result.error}`);
    return result;
  }

  function openCatalogModal(type = 'Other input', prefix = 'ap') {
    _catalogReturnDestination=prefix==='apf'?(document.getElementById('apf-destination')?.value||'field_now'):'store';
    const cats = type==='Seed'?['Seed']:type==='Fertilizer'?['Fertilizer','Micronutrient']:type==='Spray'?['Pesticide']:CATEGORIES;
    document.getElementById('generic-modal-title').textContent='Add a catalogue item';
    document.getElementById('generic-modal-body').innerHTML=`<div class="fg"><label class="fl">Category</label><select class="fsel" id="ipc-category">${cats.map(c=>`<option>${esc(c)}</option>`).join('')}</select></div>
      ${type==='Seed'?`<div class="fg"><label class="fl">Crop</label><select class="fsel" id="ipc-crop"><option value="">Choose crop…</option>${(S.crops||[]).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div><div class="fg"><label class="fl">Variety / local name</label><input class="fi" id="ipc-variety" placeholder="e.g. variety or farmer-saved"></div><div class="frow"><div class="fg"><label class="fl">Pack label</label><input class="fi" id="ipc-pack-label" value="50 kg bag"></div><div class="fg"><label class="fl">Pack weight (kg)</label><input class="fi" id="ipc-pack-factor" type="number" min="0.001" step="any" value="50"></div></div><div class="fg"><label style="display:flex;align-items:center;gap:7px;font-size:12px"><input type="checkbox" id="ipc-treated"> Treated seed</label></div>`:`<div class="fg"><label class="fl">Item name and formulation</label><input class="fi" id="ipc-name" placeholder="Exact product/formulation"></div><div class="frow"><div class="fg"><label class="fl">Base unit</label><select class="fsel" id="ipc-base"><option>kg</option><option>litre</option><option>pack</option><option>unit</option><option>hour</option><option>day</option></select></div><div class="fg"><label class="fl">Purchase pack label</label><input class="fi" id="ipc-pack-label" placeholder="e.g. 10 kg bag"></div><div class="fg"><label class="fl">Pack size in base units</label><input class="fi" id="ipc-pack-factor" type="number" min="0.001" step="any" value="1"></div></div>`}
      <button class="btn-p mt8" onclick="INPUT_PURCHASES.saveCatalogItem('${type}','${prefix}')">Add item</button><button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }

  function saveCatalogItem(type, prefix = 'ap') {
    const category=document.getElementById('ipc-category')?.value||type;
    let name='', variety='', cropId='', baseUnit='kg', unitLabel='', factor=1, treated=false;
    if(type==='Seed') {
      cropId=document.getElementById('ipc-crop')?.value||''; const crop=(S.crops||[]).find(c=>String(c.id)===String(cropId));
      variety=document.getElementById('ipc-variety')?.value.trim()||''; unitLabel=document.getElementById('ipc-pack-label')?.value.trim()||'50 kg bag'; factor=Number(document.getElementById('ipc-pack-factor')?.value)||50; treated=!!document.getElementById('ipc-treated')?.checked; baseUnit='kg';
      if(!crop) { toast('Choose a crop for this seed.'); return; }
      name=`${crop.name} seed${variety?` · ${variety}`:''} · ${unitLabel}${treated?' · treated':' · untreated'}`;
    } else {
      name=document.getElementById('ipc-name')?.value.trim()||''; baseUnit=document.getElementById('ipc-base')?.value||'unit'; unitLabel=document.getElementById('ipc-pack-label')?.value.trim()||baseUnit; factor=Number(document.getElementById('ipc-pack-factor')?.value)||1;
    }
    if(!name||!(factor>0)) { toast('Enter the item name and a valid pack size.'); return; }
    ensureState();
    const normalizedName=norm(name);
    const duplicate=S.inputCatalog.find(x=>x.active!==false&&[x.name,...(x.aliases||[])].some(n=>{const a=norm(n);return a===normalizedName||(a.length>=3&&normalizedName.includes(a))||(normalizedName.length>=3&&a.includes(normalizedName));}));
    if(duplicate) {
      if(!confirm(`A similar catalogue item already exists: ${duplicate.name}. Use that item instead?`)) return;
      if(prefix==='apf') { closeGenericModal(); renderActivityFields(type); setDestination('apf',_catalogReturnDestination); const sel=document.getElementById('apf-item'); if(sel){sel.value=duplicate.id;onItemChange('apf');} }
      else openModal({destination:'store',type,itemId:duplicate.id});
      return;
    }
    const id=`input-custom-${makeId()}`;
    let marketItemId=id.replace(/[^a-zA-Z0-9_-]/g,'_');
    if(typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.ensureInputItem) marketItemId=MARKET_INTEL.ensureInputItem({id:marketItemId,label:name,unit:`per ${baseUnit}`,category,emoji:category==='Seed'?'🌱':'🧪',inputCatalogId:id});
    const it={id,marketItemId,kind:'custom',name,category,aliases:[],baseUnit,units:[{id:baseUnit,label:baseUnit,factor:1},{id:'pack',label:unitLabel,factor}],marketUnitFactor:1,quoteUnit:baseUnit,cropId,variety,packLabel:unitLabel,packFactor:factor,treated,active:true,lastPurchasedAt:'',lastSupplierId:''};
    S.inputCatalog.push(it); save(); closeGenericModal();
    if(prefix==='apf') { closeGenericModal(); renderActivityFields(type); setDestination('apf',_catalogReturnDestination); const sel=document.getElementById('apf-item'); if(sel){sel.value=id;onItemChange('apf');} }
    else { openModal({destination:'store',type:category}); const sel=document.getElementById('ap-item'); if(sel){sel.value=id;onItemChange('ap');} }
    if(typeof MARKET_INTEL!=='undefined') MARKET_INTEL.renderFullPage('market-page-body');
  }

  function listIncomplete() {
    ensureState();
    return S.inputPurchases.filter(p=>p.status==='incomplete').length;
  }
  function renderLegacyBackfill() {
    ensureState();
    const legacy=(S.activities||[]).filter(a=>['Seed','Fertilizer','Spray'].includes(a.type)&&!a.inputPurchaseId&&!a.inputPurchaseDetails&&String(a.date||'')>=`${new Date().getFullYear()-2}-01-01`);
    const pending=legacy.slice().sort((a,b)=>(b.date||'').localeCompare(a.date||''));
    return `<div class="hf-sect">Input purchase details & history</div>
      ${listIncomplete()?`<div class="hf-owe">${listIncomplete()} incomplete input purchase(s). They are excluded from price history and stock until you add details.</div>`:''}
      <div style="font-size:11px;color:var(--g4);margin:4px 0 8px">Older amount-only entries are left unchanged. Add details using the original date; backfill creates no second crop cost.</div>
      ${pending.map(a=>`<div class="hf-card"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(a.type)} · ${esc((a.fields||[]).join(', ')||'Field activity')}</b><span>${esc(a.date||'')}</span></div><div class="sub">${esc(a.crop||'')} · ${esc(afmCurrencyLabel())} ${Number(a.amount||0).toLocaleString()}</div><button class="edit-btn" onclick="INPUT_PURCHASES.beginBackfill('${a.id}')">＋ Add details</button></div>`).join('')||'<div class="cpl-empty">No recent amount-only Seed, Fertilizer or Spray entries.</div>'}`;
  }

  async function beginBackfill(activityId) {
    S.dataMeta=S.dataMeta&&typeof S.dataMeta==='object'?S.dataMeta:{};
    if(!S.dataMeta.inputBackfillBackupDone) {
      if(typeof exportData!=='function') { toast('Export a farm backup before adding historical input details.'); return; }
      const ok=await exportData();
      if(!ok) { toast('Backfill was not opened. Save a backup, then try again.'); return; }
      S.dataMeta.inputBackfillBackupDone=true; save();
    }
    openBackfill(activityId);
  }

  function openBackfill(activityId) {
    const act=S.activities.find(a=>a.id===activityId); if(!act) return;
    const type=act.type;
    openModal({destination:'field_now',type,backfill:true});
    document.getElementById('ap-date').value=act.date||dateToday();
    document.getElementById('ap-total').value=Number(act.amount)||'';
    document.getElementById('ap-unknown').checked=true;
    document.getElementById('ap-destination').value='field_now';
    document.getElementById('generic-modal-title').textContent='Add details to existing field cost';
    const btn=document.querySelector('#generic-modal-body button[onclick^="INPUT_PURCHASES.saveModal"]');
    if(btn) btn.setAttribute('onclick',`INPUT_PURCHASES.saveBackfill('${activityId}')`);
  }
  function openActivityDetails(activityId) {
    const act=S.activities.find(a=>a.id===activityId); if(!act) return;
    if(act.inputPurchaseId) return editPurchase(act.inputPurchaseId);
    return beginBackfill(activityId);
  }
  function saveBackfill(activityId) {
    const act=S.activities.find(a=>a.id===activityId); if(!act) return;
    const input=readForm('ap',act.type); input.legacyBackfill=true; input.activityId=act.id; input.fieldIds=act.fieldIds||[]; input.fields=act.fields||[]; input.crop=act.crop||''; input.cropId=act.cropId||''; input.cycleId=act.cycleId||''; input.total=act.amount;
    const result=confirmAndCommit(input);
    if(result.ok) { result.record.legacyBackfill=true; result.record.activityId=act.id; act.inputPurchaseId=result.record.id; act.inputPurchaseDetails={itemId:result.record.itemId,quantity:result.record.quantity,unit:result.record.unitLabel,rate:result.record.rate,total:result.record.total,supplierId:result.record.supplierId,status:result.record.status}; save(); closeGenericModal(); MARKET_INTEL.renderFullPage('market-page-body'); toast('Details attached; original field cost was preserved.'); }
    else if(result.error) toast(`⚠️ ${result.error}`);
  }

  function editPurchase(id) { const old=S.inputPurchases.find(p=>p.id===id); openModal({id,backfill:!!old?.legacyBackfill,type:old?.activityType||'Other input'}); }
  function deletePurchase(id) {
    const rec=S.inputPurchases.find(p=>p.id===id); if(!rec) return;
    if(!confirm(`Delete ${rec.itemName} purchase from ${rec.date}?${rec.destination==='store'?' Stock will be adjusted.':''} Any linked field activity remains as its original amount-only cost.`)) return;
    const removed=removePurchase(S,id);
    if(removed?.ok===false) { toast(`⚠️ ${removed.error}`); return; }
    MARKET_INTEL.removeSourceQuote(id); if(typeof khSyncInputPurchase==='function') khSyncInputPurchase(null,id);
    const act=S.activities.find(a=>a.inputPurchaseId===id); if(act){delete act.inputPurchaseId;delete act.inputPurchaseDetails;}
    save(); renderInventory(); MARKET_INTEL.renderFullPage('market-page-body'); toast('Purchase removed; linked legacy cost retained.');
  }

  function renderPurchaseLedger() {
    ensureState();
    const rows=S.inputPurchases.slice(0,50);
    return `<div class="hf-sect">Recent input purchases</div>${rows.map(p=>`<div class="hf-card"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(p.itemName)}</b><span>${esc(p.date)}</span></div><div class="sub">${p.status==='incomplete'?'Incomplete · no quote or stock':`${esc(String(p.quantity??'—'))} ${esc(p.unitLabel||'')} · ${esc(afmCurrencyLabel())} ${Number(p.total||0).toLocaleString()} · ${esc(p.destination==='store'?'Into store':'Used on field')}`} ${p.supplierName?'· '+esc(p.supplierName):''}</div><div class="btns"><button class="edit-btn" onclick="INPUT_PURCHASES.editPurchase('${p.id}')">Edit</button><button class="del-btn" onclick="INPUT_PURCHASES.deletePurchase('${p.id}')">Delete</button></div></div>`).join('')||'<div class="cpl-empty">No detailed input purchases recorded yet.</div>'}`;
  }

  function addDays(date, days) { const d=new Date(`${date}T00:00:00`); d.setDate(d.getDate()+days); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
  function nextWeekday(from, weekday, includeToday = true) {
    const base=new Date(`${from}T00:00:00`), target=Number(weekday);
    if(!Number.isInteger(target)||target<0||target>6) return from;
    let delta=(target-base.getDay()+7)%7;
    if(!includeToday&&delta===0) delta=7;
    return addDays(from,delta);
  }
  function priceRoundReminder() { return (S.reminders||[]).find(r=>r.priceRoundReminder) || null; }
  function setPriceReminderDate(dueDate) {
    if(!Array.isArray(S.reminders)) S.reminders=[];
    const meta=S.priceRoundMeta||{};
    let rem=priceRoundReminder();
    if(!rem) {
      rem={id:makeId(),priceRoundReminder:true,title:'Weekly Market Price Round',dueDate,priority:'Normal',note:'Verify local prices for planned inputs in Market Prices.',done:false,ts:Date.now()};
      S.reminders.unshift(rem);
    } else {
      rem.title='Weekly Market Price Round'; rem.dueDate=dueDate; rem.priority='Normal'; rem.note='Verify local prices for planned inputs in Market Prices.'; rem.done=false;
    }
    meta.nextDueDate=dueDate;
    S.priceRoundMeta=meta;
    return rem;
  }
  function advancePriceReminder() {
    const meta=S.priceRoundMeta||{};
    if(!meta.enabled) return '';
    const current=priceRoundReminder()?.dueDate||'';
    const base=current>dateToday()?current:dateToday();
    const next=nextWeekday(base,Number(meta.weekday),false);
    setPriceReminderDate(next);
    return next;
  }
  function onPriceReminderDone(reminderId) {
    const rem=priceRoundReminder();
    if(!rem||String(rem.id)!==String(reminderId)) return false;
    advancePriceReminder();
    save();
    return true;
  }
  function disablePriceRounds() {
    if(S.priceRoundMeta) S.priceRoundMeta.enabled=false;
    const rem=priceRoundReminder();
    if(rem) S.reminders=S.reminders.filter(r=>r.id!==rem.id);
    save();
  }
  function marketRoundStatus() {
    ensureState(); const meta=S.priceRoundMeta||{};
    if(!meta.enabled||!meta.startedAt) return {enabled:false,missed:0,stale:false};
    const today=dateToday(), step=7; let missed=0;
    for(let due=meta.startedAt; due<=today; due=addDays(due,step)) {
      const round=S.priceRounds.find(r=>r.scheduledDate===due);
      if(round?.status==='completed') continue;
      if(round?.status==='skipped'||due<today) missed++;
    }
    const fallbackWeekday=Number.isInteger(Number(meta.weekday))?Number(meta.weekday):new Date(`${meta.startedAt}T00:00:00`).getDay();
    return {enabled:true,missed,stale:missed>=2,startedAt:meta.startedAt,weekday:fallbackWeekday,nextDueDate:meta.nextDueDate||meta.startedAt};
  }
  function priceRoundCandidates() {
    ensureState(); const today=dateToday(), end=addDays(today,60), ids=new Set();
    (S.cropSeasonPlans||[]).forEach(plan=>{
      if(!plan.sowDate||plan.sowDate<today||plan.sowDate>end) return;
      (plan.rows||[]).filter(r=>!r.skip).forEach(r=>{
        let id=r.marketItemId||'';
        if(!id&&r.knowledgePriceKey&&typeof MARKET_INTEL!=='undefined') id=MARKET_INTEL.getKnowledgeQuote(r.knowledgePriceKey)?.itemId||'';
        const def=typeof MARKET_INTEL!=='undefined'&&MARKET_INTEL.listPriceItems?MARKET_INTEL.listPriceItems('input').find(x=>String(x.id)===String(id)):null;
        if(def) ids.add(String(def.id));
      });
    });
    (S.inventory||[]).filter(inv=>inv.minQty!==null&&inv.minQty!==undefined&&Number(inv.qty)<=Number(inv.minQty)&&inv.inputItemId).forEach(inv=>{
      const it=item(inv.inputItemId); if(it?.marketItemId) ids.add(String(it.marketItemId));
    });
    return [...ids].map(id=>{
      const listed=MARKET_INTEL.listPriceItems('input').find(x=>String(x.id)===String(id));
      const it=S.inputCatalog.find(x=>String(x.marketItemId)===String(id));
      return listed?{id,label:listed.label,unit:listed.unit,quote:listed.quote,catalogItem:it||null}:null;
    }).filter(Boolean).sort((a,b)=>a.label.localeCompare(b.label));
  }
  function scheduledRoundDate() {
    const meta=S.priceRoundMeta||{}; if(!meta.startedAt) return dateToday();
    const today=dateToday();
    if(today<meta.startedAt) return meta.startedAt;
    const elapsed=Math.max(0,Math.floor((new Date(`${today}T00:00:00`)-new Date(`${meta.startedAt}T00:00:00`))/86400000));
    return addDays(meta.startedAt,Math.floor(elapsed/7)*7);
  }
  function currentPriceRound(create = true) {
    const meta=S.priceRoundMeta||{};
    if(meta.enabled) {
      if(!Number.isInteger(Number(meta.weekday))||Number(meta.weekday)<0||Number(meta.weekday)>6) meta.weekday=new Date(`${meta.startedAt||dateToday()}T00:00:00`).getDay();
      if(!priceRoundReminder()) setPriceReminderDate(meta.nextDueDate||scheduledRoundDate());
    }
    ensureState(); const date=scheduledRoundDate(); let round=S.priceRounds.find(x=>x.scheduledDate===date);
    if(!round&&create&&S.priceRoundMeta?.enabled) {
      const candidateItemIds=priceRoundCandidates().map(x=>x.id);
      round={id:makeId(),scheduledDate:date,dueDate:date,status:'open',candidateItemIds,responses:[],createdAt:new Date().toISOString()};
      if(!candidateItemIds.length&&date<=dateToday()) { round.status='completed'; round.completedAt=new Date().toISOString(); }
      S.priceRounds.unshift(round); save();
    }
    if(round&&round.status==='open'&&!(round.responses||[]).length) {
      const next=priceRoundCandidates().map(x=>x.id);
      if(JSON.stringify(next.slice().sort())!==JSON.stringify((round.candidateItemIds||[]).slice().sort())) round.candidateItemIds=next;
      if(!next.length&&date<=dateToday()) { round.status='completed'; round.completedAt=new Date().toISOString(); advancePriceReminder(); save(); }
    }
    return round||null;
  }
  function enablePriceRounds(weekday) {
    ensureState();
    const day=Number.isInteger(Number(weekday))?Number(weekday):new Date(`${dateToday()}T00:00:00`).getDay();
    const start=nextWeekday(dateToday(),day,true);
    S.priceRoundMeta={...(S.priceRoundMeta||{}),enabled:true,startedAt:start,frequencyDays:7,weekday:day};
    setPriceReminderDate(start);
    currentPriceRound(true); save(); MARKET_INTEL.renderFullPage('market-page-body'); toast(`Weekly Price Round set for ${WEEKDAYS[day]}.`);
  }
  function setPriceRoundWeekday(weekday) {
    const day=Number(weekday); if(!Number.isInteger(day)||day<0||day>6) return false;
    const start=nextWeekday(dateToday(),day,true);
    S.priceRoundMeta={...(S.priceRoundMeta||{}),enabled:true,startedAt:start,frequencyDays:7,weekday:day,nextDueDate:start};
    setPriceReminderDate(start); currentPriceRound(true); save();
    MARKET_INTEL.renderFullPage('market-page-body'); toast(`Price Round schedule restarted for ${WEEKDAYS[day]}; prior rounds remain in history.`);
    return true;
  }
  function saveRoundItem(itemId) {
    const round=currentPriceRound(true); if(!round) return;
    const listed=MARKET_INTEL.listPriceItems('input').find(x=>String(x.id)===String(itemId)); if(!listed) return;
    const action=document.getElementById(`pr-action-${itemId}`)?.value||'same';
    const supplierId=document.getElementById(`pr-supplier-${itemId}`)?.value||'';
    const supplier=(S.khataParties||[]).find(p=>String(p.id)===supplierId);
    const source=document.getElementById(`pr-source-${itemId}`)?.value.trim()||'Local price check';
    const date=document.getElementById(`pr-date-${itemId}`)?.value||dateToday();
    let price=Number(listed.quote?.price)||0;
    if(action==='new') price=Number(document.getElementById(`pr-price-${itemId}`)?.value)||0;
    if(action==='same'&&(!(price>0)||listed.quote?.currencyMismatch)) { toast('No usable current quote to carry forward; enter a new price.'); return; }
    if(action==='new'&&!(price>0)) { toast('Enter the new verified price.'); return; }
    const response={itemId:String(itemId),answer:action,date,source,supplierId,supplierName:supplier?.name||'',price:action==='not_available'?null:price,unit:listed.quote?.unit||listed.unit||'',recordedAt:new Date().toISOString()};
    if(action!=='not_available') {
      MARKET_INTEL.recordRoundQuote(itemId,{price,date,unit:response.unit,supplierId,supplierName:response.supplierName,note:source,sourceRecordId:`${round.id}:${itemId}`});
      const it=S.inputCatalog.find(x=>String(x.marketItemId)===String(itemId)); if(it&&supplierId) it.lastSupplierId=supplierId;
    }
    round.responses=(round.responses||[]).filter(x=>String(x.itemId)!==String(itemId)); round.responses.push(response);
    const required=round.candidateItemIds||[];
    round.status=required.every(id=>round.responses.some(x=>String(x.itemId)===String(id)))?'completed':'open';
    if(round.status==='completed') { round.completedAt=new Date().toISOString(); advancePriceReminder(); }
    save(); MARKET_INTEL.renderFullPage('market-page-body'); toast(action==='not_available'?'Availability recorded.':'Price round answer saved.');
  }
  function skipPriceRound() {
    const round=currentPriceRound(true); if(!round) return;
    if(!confirm('Mark this week’s round skipped? Forecasts will show the missed-round count.')) return;
    round.status='skipped'; round.skippedAt=new Date().toISOString(); advancePriceReminder(); save(); MARKET_INTEL.renderFullPage('market-page-body');
  }
  function renderPriceRound() {
    ensureState(); const meta=S.priceRoundMeta||{}, status=marketRoundStatus();
    const stale=status.stale?`<div class="hf-owe" style="border-color:#f59e0b;background:#fffbeb;color:#92400e"><b>${status.missed} weekly Price Rounds missed.</b> Market-dependent forecasts are marked stale until verified prices are entered.</div>`:'';
    if(!meta.enabled) return `<div class="hf-sect">Weekly Price Round</div>${stale}<div style="font-size:11px;color:var(--g4);margin-bottom:7px">Manual local checks only. Price-source automation is paused pending source audit.</div><div class="fg"><label class="fl">Fixed weekly check day</label><select class="fsel" id="pr-weekday">${WEEKDAYS.map((d,i)=>`<option value="${i}" ${i===new Date(`${dateToday()}T00:00:00`).getDay()?'selected':''}>${d}</option>`).join('')}</select></div><button class="btn-s" onclick="INPUT_PURCHASES.enablePriceRounds(document.getElementById('pr-weekday').value)">Enable weekly Price Round and reminder</button>`;
    const round=currentPriceRound(true); if(!round) return '';
    const candidates=priceRoundCandidates().filter(x=>(round.candidateItemIds||[]).includes(x.id));
    const parties=(S.khataParties||[]).slice().sort((a,b)=>a.name.localeCompare(b.name));
    const rows=candidates.map(x=>{
      const saved=(round.responses||[]).find(r=>r.itemId===x.id); const supplier=saved?.supplierId||x.catalogItem?.lastSupplierId||'';
      const actions=[['same','Same price verified'],['new','New price'],['not_available','Not available']];
      return `<div class="hf-card"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(x.label)}</b><span>${esc(x.unit||'')}</span></div><div class="sub">Last quote: ${x.quote?.price?`${esc(x.quote.currency||afmCurrencyLabel())} ${Number(x.quote.price).toLocaleString()} · ${esc(x.quote.date||'')} · ${esc(x.quote.source||'manual')}`:'none'}</div>
        <div class="frow"><div class="fg"><label class="fl">This round</label><select class="fsel" id="pr-action-${esc(x.id)}" onchange="document.getElementById('pr-price-wrap-${esc(x.id)}').style.display=this.value==='new'?'':'none'">${actions.map(([v,l])=>`<option value="${v}" ${saved?.answer===v?'selected':''}>${l}</option>`).join('')}</select></div><div class="fg" id="pr-price-wrap-${esc(x.id)}" style="display:${saved?.answer==='new'?'':'none'}"><label class="fl">Price (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0" step="any" id="pr-price-${esc(x.id)}" value="${saved?.answer==='new'?saved.price:''}"></div></div>
        <div class="frow"><div class="fg"><label class="fl">Source / dealer</label><input class="fi" id="pr-source-${esc(x.id)}" value="${esc(saved?.source||'Local dealer / shop')}"></div><div class="fg"><label class="fl">Khata supplier (optional)</label><select class="fsel" id="pr-supplier-${esc(x.id)}"><option value="">Not linked</option>${parties.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(supplier)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div><div class="fg"><label class="fl">Checked on</label><input class="fi" type="date" id="pr-date-${esc(x.id)}" value="${esc(saved?.date||dateToday())}"></div></div>
        <button class="edit-btn" onclick="INPUT_PURCHASES.saveRoundItem('${esc(x.id)}')">Save answer</button>${saved?`<span style="font-size:10px;color:var(--gm);margin-left:6px">Saved: ${esc(saved.answer.replace('_',' '))}</span>`:''}</div>`;
    }).join('');
    return `<div class="hf-sect">Weekly Price Round · ${esc(WEEKDAYS[Number(meta.weekday)]||'')}</div>${stale}<div class="fg"><label class="fl">Fixed check day · reminder next due ${esc(S.priceRoundMeta.nextDueDate||round.scheduledDate)}</label><select class="fsel" onchange="INPUT_PURCHASES.setPriceRoundWeekday(this.value)">${WEEKDAYS.map((d,i)=>`<option value="${i}" ${i===Number(meta.weekday)?'selected':''}>${d}</option>`).join('')}</select></div><div style="font-size:11px;color:var(--g4);margin:4px 0 8px">Only inputs linked to a plan starting within 60 days or a below-minimum linked stock item appear here. Answers are manual and no prices are fetched.</div>${rows||'<div class="cpl-empty">No linked inputs are planned in the next 60 days and no linked stock is below minimum.</div>'}<div class="btns"><button class="btn-s" onclick="INPUT_PURCHASES.skipPriceRound()">Skip this round</button><button class="del-btn" onclick="if(confirm('Pause weekly price checks?'))INPUT_PURCHASES.disablePriceRounds()">Pause weekly checks</button></div>`;
  }

  return {ensureState,item,visibleCatalog,computeAmounts,warningList,normalizeDraft,applyPurchase,updatePurchase,removePurchase,reverseStock,isInputType:type=>inputTypes.has(type),
    renderActivityFields,activityDraft,readForm,collectContext,recalculate,onItemChange,onUnknown,paymentModeChanged,onOwnSeed,setDestination,setActivityMode,
    saveActivityPurchase,openModal,openAddChoice,openRestock,ensureInventoryCatalogLink,saveModal,openCatalogModal,saveCatalogItem,listIncomplete,renderLegacyBackfill,beginBackfill,openBackfill,saveBackfill,
    editPurchase,deletePurchase,openActivityDetails,renderPurchaseLedger,renderPriceRound,marketRoundStatus,priceRoundCandidates,enablePriceRounds,setPriceRoundWeekday,disablePriceRounds,onPriceReminderDone,saveRoundItem,skipPriceRound,confirmAndCommit,commitDraft};
})();
