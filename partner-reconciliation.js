// Partner reconciliation: immutable closeout snapshots, linked settlements and corrections.
let _pcoPendingCorrectionId = '';

function pcoMoney(value) {
  return typeof afmRoundMoney === 'function'
    ? afmRoundMoney(value)
    : Math.round((Number(value) || 0) * 100) / 100;
}

function pcoKg(value) { return Math.round((Number(value) || 0) * 1000) / 1000; }

function pcoBalanceLabel(balance, partnerName) {
  if(Math.abs(balance) < 0.01) return 'Settled';
  return balance > 0 ? `${partnerName} owes you ${fmtRs(balance)}` : `You owe ${partnerName} ${fmtRs(Math.abs(balance))}`;
}

function pcoPartyName(id) {
  if(String(id) === 'owner') return 'You';
  if(String(id) === 'store') return 'Combined grain store';
  return (S.partners || []).find(p => String(p.id) === String(id))?.name || 'Partner';
}

function pcoNetPositions() {
  const positions = {owner:0};
  (S.partners || []).forEach(p => {
    const id = String(p.id);
    const grainPair = typeof hfGrainPairBalance === 'function' ? hfGrainPairBalance(id) : 0;
    const financialBalance = pcoMoney(calcPartnerBalance(id) - grainPair);
    positions[id] = -financialBalance;
    positions.owner += financialBalance;
  });
  if(typeof hfPositions === 'function') {
    hfPositions().forEach(item => Object.keys(item.parties || {}).forEach(id => {
      positions[id] = (positions[id] || 0) - (Number(item.parties[id].value) || 0);
    }));
  }
  Object.keys(positions).forEach(id => { positions[id] = pcoMoney(positions[id]); });
  const debtors = Object.keys(positions).filter(id => positions[id] < -0.005).map(id => ({id, amount:-positions[id]})).sort((a,b)=>b.amount-a.amount);
  const creditors = Object.keys(positions).filter(id => positions[id] > 0.005).map(id => ({id, amount:positions[id]})).sort((a,b)=>b.amount-a.amount);
  const transfers = [];
  let i = 0, j = 0;
  while(i < debtors.length && j < creditors.length) {
    const amount = pcoMoney(Math.min(debtors[i].amount, creditors[j].amount));
    if(amount > 0) transfers.push({from:debtors[i].id, to:creditors[j].id, amount});
    debtors[i].amount = pcoMoney(debtors[i].amount - amount);
    creditors[j].amount = pcoMoney(creditors[j].amount - amount);
    if(debtors[i].amount < 0.005) i++;
    if(creditors[j].amount < 0.005) j++;
  }
  return {positions, transfers};
}

function pcoEligibleLots(partnerId, balance) {
  const payerId = balance < 0 ? 'owner' : String(partnerId);
  const receiverId = balance < 0 ? String(partnerId) : 'owner';
  return (S.harvestLots || []).filter(l => String(l.takerId || 'owner') === payerId)
    .map(l => {
      const acts = (S.activities || []).filter(a => String(a.lotId) === String(l.id));
      const totalKg = acts.reduce((n, a) => n + (typeof hfNetKgOf === 'function' ? hfNetKgOf(a) : 0), 0) || Number(l.totalKg) || 0;
      const committed = (l.fixed || []).reduce((n, f) => n + (Number(f.kg) || 0), 0);
      const fixedToReceiver = (l.fixed || []).filter(f => String(f.partyId) === receiverId);
      const existingOwedKg = fixedToReceiver.reduce((n, f) => n + Math.max(0, (Number(f.kg) || 0) - (Number(f.deliveredKg) || 0)), 0);
      const availableKg = existingOwedKg + Math.max(0, totalKg - committed);
      return {...l, availableKg:pcoKg(availableKg), existingOwedKg:pcoKg(existingOwedKg)};
    }).filter(l => l.availableKg > 0.001 && Number(l.rate) > 0);
}

function pcoCorrectionAppliedAmount(correctionId) {
  return (S.settlements || []).filter(s => String(s.correctionId || '') === String(correctionId))
    .reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
}

function pcoOpenSettlement(method, correctionId) {
  _pcoPendingCorrectionId = correctionId || '';
  const partnerId = _settlePartnerId || afmPrimaryPartnerId();
  if(!partnerId && (S.partners || []).length > 1) { toast('Choose a partner first'); return; }
  const balance = calcPartnerBalance(partnerId || undefined);
  if(Math.abs(balance) < 0.01) { toast('This partner has no outstanding balance'); return; }
  const pendingCorrection = _pcoPendingCorrectionId
    ? (S.partnerAdjustments || []).find(c => String(c.id) === String(_pcoPendingCorrectionId)) : null;
  const correctionRemaining = pendingCorrection
    ? Math.max(0, Math.abs(Number(pendingCorrection.amount) || 0) - pcoCorrectionAppliedAmount(pendingCorrection.id)) : 0;
  if(pendingCorrection && (!(correctionRemaining > 0.005) || Math.sign(balance) !== Math.sign(Number(pendingCorrection.amount) || 0))) {
    _pcoPendingCorrectionId = '';
    toast('This correction cannot be settled against the current net balance direction');
    return;
  }
  const partner = (S.partners || []).find(p => String(p.id) === String(partnerId));
  const name = partner?.name || 'Partner';
  const from = balance > 0 ? 'partner' : 'owner';
  const lots = pcoEligibleLots(partnerId, balance);
  const amount = pendingCorrection ? Math.min(Math.abs(balance), correctionRemaining) : Math.abs(balance);
  document.getElementById('generic-modal-title').textContent = 'Settle Partner Balance';
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--bll);border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:13px;color:var(--bl)">
      Current balance: <b>${esc(pcoBalanceLabel(balance, name))}</b>
    </div>
    <div class="fg"><label class="fl">Partner</label><select class="fsel" id="pco-partner" onchange="pcoRefreshSettlementForm()">${(S.partners || []).map(p => `<option value="${esc(p.id)}" ${String(p.id)===String(partnerId)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div class="fg"><label class="fl">Settlement method</label><select class="fsel" id="pco-method" onchange="pcoRefreshSettlementForm()">
      <option value="cash" ${(method||'cash')==='cash'?'selected':''}>Cash / bank payment</option>
      <option value="khata" ${method==='khata'?'selected':''}>Move balance to Khata</option>
      <option value="harvest" ${method==='harvest'?'selected':''}>Harvest from a lot</option>
    </select></div>
    <div class="fg" id="pco-cash-fields"><label class="fl">Amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0.01" step="0.01" id="pco-amount" value="${amount}" oninput="pcoRefreshSettlementForm()"></div>
    <div id="pco-harvest-fields" class="hidden">
      <div class="fg"><label class="fl">Lot currently held by <span id="pco-harvest-payer">${esc(from === 'owner' ? 'You' : name)}</span></label><select class="fsel" id="pco-lot" onchange="pcoRefreshSettlementForm()">
        <option value="">Choose a lot</option>${lots.map(l => `<option value="${esc(l.id)}" data-available="${l.availableKg}" data-rate="${Number(l.rate)}">${esc(l.name)} · ${round1(l.availableKg)} kg available · ${fmtRs(l.rate)}/maund</option>`).join('')}
      </select></div>
      <div class="fg"><label class="fl">Harvest transferred to <span id="pco-harvest-receiver">${esc(from === 'owner' ? name : 'You')}</span> (kg)</label><input class="fi" type="number" min="0.001" step="0.001" id="pco-kg" oninput="pcoRefreshSettlementForm()"></div>
      <div id="pco-harvest-value" style="background:var(--g1);padding:8px 10px;border-radius:8px;font-size:12px;margin-bottom:10px"></div>
    </div>
    <div class="fg"><label class="fl">Settlement date</label><input class="fi" type="date" id="pco-date" value="${todayStr()}"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="pco-note" placeholder="Reason or reference"></div>
    <div id="pco-settlement-warning" style="font-size:12px;color:#856404;margin:4px 0 8px"></div>
    <button class="btn-p mt8" onclick="pcoSaveSettlement()">💾 Record settlement</button>
    <button class="btn-s" onclick="pcoCancelSettlement()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  pcoRefreshSettlementForm();
}

function pcoCancelSettlement() {
  _pcoPendingCorrectionId = '';
  closeGenericModal();
}

function pcoRefreshSettlementForm() {
  const method = document.getElementById('pco-method')?.value || 'cash';
  const partnerId = document.getElementById('pco-partner')?.value || '';
  const balance = calcPartnerBalance(partnerId || undefined);
  const partnerName = (S.partners || []).find(p => String(p.id) === String(partnerId))?.name || 'Partner';
  const cashFields = document.getElementById('pco-cash-fields');
  const harvestFields = document.getElementById('pco-harvest-fields');
  if(cashFields) cashFields.classList.toggle('hidden', method === 'harvest');
  if(harvestFields) harvestFields.classList.toggle('hidden', method !== 'harvest');
  if(method !== 'harvest') return;
  const payerLabel = document.getElementById('pco-harvest-payer');
  const receiverLabel = document.getElementById('pco-harvest-receiver');
  if(payerLabel) payerLabel.textContent = balance < 0 ? 'You' : partnerName;
  if(receiverLabel) receiverLabel.textContent = balance < 0 ? partnerName : 'You';
  const lotSelect = document.getElementById('pco-lot');
  if(lotSelect) {
    const selected = lotSelect.value;
    const lots = pcoEligibleLots(partnerId, balance);
    lotSelect.innerHTML = '<option value="">Choose a lot</option>' + lots.map(l => `<option value="${esc(l.id)}" data-available="${l.availableKg}" data-owed="${l.existingOwedKg}" data-rate="${Number(l.rate)}" ${String(l.id)===String(selected)?'selected':''}>${esc(l.name)} · ${round1(l.availableKg)} kg available · ${fmtRs(l.rate)}/maund</option>`).join('');
  }
  const option = lotSelect?.selectedOptions?.[0];
  const kg = Math.max(0, Number(document.getElementById('pco-kg')?.value) || 0);
  const available = Number(option?.dataset.available) || 0;
  const rate = Number(option?.dataset.rate) || 0;
  const value = pcoMoney(kg * rate / 40);
  const preview = document.getElementById('pco-harvest-value');
  if(preview) preview.textContent = option?.value ? `${round1(kg)} kg × ${fmtRs(rate)}/maund ÷ 40 = ${fmtRs(value)}` : 'Select a valued lot to calculate the settlement value.';
  const warning = document.getElementById('pco-settlement-warning');
  if(warning) warning.textContent = value > Math.abs(balance) + 0.01 ? 'The lot transfer is greater than the current balance. Reduce the kg amount.' : (kg > available + 0.001 ? 'The requested kg exceeds the available lot balance.' : '');
}

function pcoCreateKhataEntry(partnerId, settlement, balance) {
  if(typeof khEnsure === 'function') khEnsure();
  const partner = (S.partners || []).find(p => String(p.id) === String(partnerId));
  if(!partner) throw new Error('Partner not found for Khata transfer.');
  let party = (S.khataParties || []).find(p => String(p.linkedPartnerId || '') === String(partnerId));
  if(!party) {
    party = {id:uid(), name:`${partner.name} (Partner Khata)`, phone:'', type:balance > 0 ? 'Customer' : 'Supplier',
      notes:'Linked partner settlement account. Farm balance transfers recorded here are not counted twice.',
      openingBalance:0, openingDate:'', linkedPartnerId:String(partnerId), createdAt:new Date().toISOString()};
    S.khataParties.push(party);
  }
  const entry = {id:uid(), partyId:party.id, date:settlement.date, sign:balance > 0 ? 1 : -1, mode:'money',
    amount:settlement.amount, note:`Partner settlement transferred from farm balance${settlement.note ? ': ' + settlement.note : ''}`,
    ref:settlement.id, method:'Other', dueDate:'', attachments:[], settlementId:settlement.id, linkedPartnerId:String(partnerId),
    createdAt:new Date().toISOString()};
  S.khataEntries.push(entry);
  settlement.khataPartyId = party.id;
  settlement.khataEntryId = entry.id;
}

function pcoSaveSettlement() {
  const partnerId = document.getElementById('pco-partner')?.value || '';
  if(!partnerId) { toast('Choose the partner for this settlement'); return; }
  const balance = calcPartnerBalance(partnerId);
  if(Math.abs(balance) < 0.01) { toast('This partner has no outstanding balance'); return; }
  const method = document.getElementById('pco-method').value;
  const from = balance > 0 ? 'partner' : 'owner';
  let amount = pcoMoney(Number(document.getElementById('pco-amount')?.value) || 0);
  const pendingCorrection = _pcoPendingCorrectionId
    ? (S.partnerAdjustments || []).find(c => String(c.id) === String(_pcoPendingCorrectionId)) : null;
  const correctionRemaining = pendingCorrection
    ? Math.max(0, Math.abs(Number(pendingCorrection.amount) || 0) - pcoCorrectionAppliedAmount(pendingCorrection.id)) : 0;
  let harvestTransfer = null;
  if(method === 'harvest') {
    const lotId = document.getElementById('pco-lot')?.value || '';
    const lot = (S.harvestLots || []).find(l => String(l.id) === String(lotId));
    const option = document.getElementById('pco-lot')?.selectedOptions?.[0];
    const kg = pcoKg(Number(document.getElementById('pco-kg')?.value) || 0);
    const available = Number(option?.dataset.available) || 0;
    const existingOwedKg = Number(option?.dataset.owed) || 0;
    const rate = Number(lot?.rate) || 0;
    if(!lot || !(kg > 0) || !(rate > 0)) { toast('Choose a valued lot and enter the kg transferred'); return; }
    if(kg > available + 0.001) { toast('The requested kg exceeds the available lot balance'); return; }
    amount = pcoMoney(kg * rate / 40);
    if(!(amount > 0)) { toast('The selected kg has no value at the lot rate'); return; }
    if(amount > Math.abs(balance) + 0.01) { toast('The harvest transfer is greater than the current balance'); return; }
    const fromId = balance > 0 ? String(partnerId) : 'owner';
    const toId = balance > 0 ? 'owner' : String(partnerId);
    harvestTransfer = {lotId:lot.id, kg, fromId, toId, rate, existingOwedKg:Math.min(kg, existingOwedKg)};
  } else if(!(amount > 0)) { toast('Enter an amount above zero'); return; }
  if(amount > Math.abs(balance) + 0.01) { toast('Settlement cannot exceed the current net balance'); return; }
  if(pendingCorrection && (Math.sign(balance) !== Math.sign(Number(pendingCorrection.amount) || 0) || amount > correctionRemaining + 0.01)) {
    toast('This settlement must match the correction direction and remaining amount'); return;
  }

  const id = uid();
  const planned = method === 'harvest' ? {allocations:[]} : afmPlanSettlementAllocations(partnerId, from, amount, undefined, S);
  const allocated = planned.allocations.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const naturalHarvestValue = harvestTransfer ? pcoMoney(harvestTransfer.existingOwedKg * harvestTransfer.rate / 40) : 0;
  const rec = {id, partnerId:String(partnerId), from, amount, date:document.getElementById('pco-date')?.value || todayStr(),
    note:document.getElementById('pco-note')?.value.trim() || '', allocations:planned.allocations,
    balanceOffsetAmount:pcoMoney(amount - allocated - naturalHarvestValue), balanceOffsetPartnerId:String(partnerId),
    method:method === 'cash' ? 'Cash / bank' : method === 'khata' ? 'Khata transfer' : 'Harvest',
    harvestTransfer, correctionId:pendingCorrection?.id || '', createdAt:new Date().toISOString()};
  if(harvestTransfer) {
    const lot = (S.harvestLots || []).find(l => String(l.id) === String(harvestTransfer.lotId));
    if(!lot) { toast('The selected harvest lot no longer exists'); return; }
    const lotBefore = JSON.parse(JSON.stringify(lot));
    if(!Array.isArray(lot.fixed)) lot.fixed = [];
    const fixed = lot.fixed.find(f => String(f.partyId) === String(harvestTransfer.toId));
    if(fixed) {
      const deliveredAgainstExisting = Math.min(harvestTransfer.kg, Math.max(0, (Number(fixed.kg) || 0) - (Number(fixed.deliveredKg) || 0)));
      fixed.deliveredKg = pcoKg((Number(fixed.deliveredKg) || 0) + harvestTransfer.kg);
      const newEntitlementKg = harvestTransfer.kg - deliveredAgainstExisting;
      if(newEntitlementKg > 0) fixed.kg = pcoKg((Number(fixed.kg) || 0) + newEntitlementKg);
    } else lot.fixed.push({partyId:harvestTransfer.toId, kg:harvestTransfer.kg, deliveredKg:harvestTransfer.kg, settlementId:id});
    lot.settlementHistory = [...(lot.settlementHistory || []), {settlementId:id, fromId:harvestTransfer.fromId, toId:harvestTransfer.toId, kg:harvestTransfer.kg, date:rec.date}];
    if(typeof recordAuditTrail === 'function') recordAuditTrail('harvestLot', lot.id, 'partnerSettlement', lotBefore, lot);
  }
  if(!Array.isArray(S.settlements)) S.settlements = [];
  S.settlements.push(rec);
  if(method === 'khata') pcoCreateKhataEntry(partnerId, rec, balance);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerSettlement', rec.id, 'create', null, rec);
  if(Math.abs(calcPartnerBalance(partnerId)) < 0.01) {
    (S.partnerClosures || []).filter(c => String(c.partnerId) === String(partnerId) && c.status === 'reopened')
      .forEach(c => {
        const before = JSON.parse(JSON.stringify(c));
        c.status = 'archived'; c.reconciledAt = new Date().toISOString();
        if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerClosure', c.id, 'reconcile', before, {id:c.id, status:c.status, reconciledAt:c.reconciledAt});
      });
  }
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  _pcoPendingCorrectionId = '';
  if(typeof khRender === 'function' && document.getElementById('page-khata')?.classList.contains('active')) khRender();
  toast(`Settlement recorded · ${fmtRs(amount)}${harvestTransfer ? ` (${round1(harvestTransfer.kg)} kg)` : ''}`);
}

function pcoOpenCorrection(closureId) {
  const closure = (S.partnerClosures || []).find(c => String(c.id) === String(closureId));
  if(!closure) return;
  const partner = (S.partners || []).find(p => String(p.id) === String(closure.partnerId));
  if(!partner) { toast('Partner no longer exists'); return; }
  document.getElementById('generic-modal-title').textContent = 'Correct Archived Statement';
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="font-size:13px;color:var(--g4);margin-bottom:10px">The archived snapshot will not be overwritten. Record a linked correction so the history stays auditable.</div>
    <div class="fg"><label class="fl">Balance treatment</label><select class="fsel" id="pco-correction-treatment"><option value="open">Leave correction open — statement needs reconciliation</option><option value="settle">Record the correction, then settle it by cash, harvest or Khata</option></select></div>
    <div class="fg"><label class="fl">Correction direction</label><select class="fsel" id="pco-correction-direction"><option value="1">${esc(partner.name)} owes you more</option><option value="-1">You owe ${esc(partner.name)} more</option></select></div>
    <div class="frow"><div class="fg"><label class="fl">Amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" min="0.01" step="0.01" id="pco-correction-amount"></div><div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="pco-correction-date" value="${todayStr()}"></div></div>
    <div class="fg"><label class="fl">Reason</label><input class="fi" id="pco-correction-note" placeholder="Describe the mistake and correction"></div>
    <button class="btn-p mt8" onclick="pcoSaveCorrection(${jsq(closure.id)})">Save linked correction</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function pcoSaveCorrection(closureId) {
  const closure = (S.partnerClosures || []).find(c => String(c.id) === String(closureId));
  const amount = pcoMoney(Number(document.getElementById('pco-correction-amount')?.value) || 0);
  const note = document.getElementById('pco-correction-note')?.value.trim() || '';
  if(!closure || !(amount > 0) || !note) { toast('Enter an amount and reason for the correction'); return; }
  const correction = {id:uid(), partnerId:String(closure.partnerId), closureId:String(closureId),
    amount:(Number(document.getElementById('pco-correction-direction')?.value) || 1) * amount,
    date:document.getElementById('pco-correction-date')?.value || todayStr(), note, createdAt:new Date().toISOString()};
  const closureBefore = JSON.parse(JSON.stringify(closure));
  if(!Array.isArray(S.partnerAdjustments)) S.partnerAdjustments = [];
  S.partnerAdjustments.push(correction);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerAdjustment', correction.id, 'create', null, correction);
  closure.status = 'reopened';
  closure.correctionIds = [...(closure.correctionIds || []), correction.id];
  if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerClosure', closure.id, 'reopen', closureBefore, {id:closure.id, status:closure.status, correctionIds:closure.correctionIds});
  const settleNow = document.getElementById('pco-correction-treatment')?.value === 'settle';
  _settlePartnerId = String(closure.partnerId);
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  if(settleNow) pcoOpenSettlement('cash', correction.id);
  else toast('Correction recorded. The statement is marked for reconciliation.');
}

function pcoStatementSnapshot(partnerId) {
  const copy = value => JSON.parse(JSON.stringify(value));
  const activities = (S.activities || []).map(a => ({activity:copy({
      id:a.id, type:a.type, date:a.date, amount:a.amount, unit:a.unit, crop:a.crop, fields:a.fields, note:a.note,
      paidBy:a.paidBy, payerContributions:a.payerContributions, allocation:a.allocation,
    }), amount:afmActivityBalanceContribution(a, partnerId, S)}))
    .filter(r => Math.abs(r.amount) > 0.005);
  const distributions = (S.harvestDist || []).filter(d => d.offsetBalance).map(d => ({distribution:copy(d), amount:pcoYieldBalanceImpact(d, partnerId)}))
    .filter(r => Math.abs(r.amount) > 0.005);
  const positions = typeof hfPositions === 'function' ? hfPositions().map(item => ({label:item.label, crop:item.crop, parties:copy(item.parties?.[String(partnerId)] || null)}))
    .filter(r => r.parties && Math.abs(Number(r.parties.value) || 0) > 0.005) : [];
  const settlements = (S.settlements || []).filter(s => String(afmSettlementPartnerId(s, S) || '') === String(partnerId)).map(copy);
  const corrections = (S.partnerAdjustments || []).filter(a => String(a.partnerId) === String(partnerId)).map(copy);
  return {activities, distributions, positions, settlements, corrections, closingBalance:calcPartnerBalance(partnerId)};
}

function pcoYieldBalanceImpact(distribution, partnerId) {
  const ratio = afmYieldPartnerRatio(distribution, partnerId, S);
  const ownerPct = pctVal(distribution.ownerPct, 50);
  let amount = 0;
  const main = distribution.mainYield || {};
  if(main.total > 0 && main.agreedPrice > 0 && !main.priceDisputed) amount += afmRoundMoney(((main.partnerTakes || 0) - main.total * (100-ownerPct) / 100) * main.agreedPrice * ratio);
  (distribution.byproducts || []).forEach(item => {
    if(item.total > 0 && item.agreedPrice > 0 && !item.priceDisputed) amount += afmRoundMoney(((item.partnerTakes || 0) - item.total * (100-ownerPct) / 100) * item.agreedPrice * ratio);
  });
  return amount;
}

function pcoArchiveStatement() {
  const partnerId = _settlePartnerId || afmPrimaryPartnerId();
  if(!partnerId) { toast('Choose a partner before archiving a statement'); return; }
  const balance = calcPartnerBalance(partnerId);
  if(Math.abs(balance) >= 0.01) { toast(`Settle the balance first: ${pcoBalanceLabel(balance, (S.partners||[]).find(p=>String(p.id)===String(partnerId))?.name || 'Partner')}`); return; }
  const unallocated = (S.settlements || []).some(s => String(afmSettlementPartnerId(s, S) || '') === String(partnerId) && Number(s.unallocatedAmount) > 0.005);
  if(unallocated) { toast("Review this partner's unallocated settlement amounts before archiving"); return; }
  const partner = (S.partners || []).find(p => String(p.id) === String(partnerId));
  if(!partner) return;
  if(!confirm(`Archive the reconciled statement for ${partner.name}? This stores a read-only snapshot; later corrections will be linked separately.`)) return;
  const record = {id:uid(), partnerId:String(partnerId), partnerName:partner.name, date:todayStr(), status:'archived',
    createdAt:new Date().toISOString(), snapshot:pcoStatementSnapshot(partnerId), correctionIds:[]};
  if(!Array.isArray(S.partnerClosures)) S.partnerClosures = [];
  S.partnerClosures.unshift(record);
  if(typeof recordAuditTrail === 'function') recordAuditTrail('partnerClosure', record.id, 'create', null, {id:record.id, partnerId:record.partnerId, date:record.date, status:record.status});
  save(); renderSettlementPage(); renderDash();
  toast('Reconciled statement archived');
}

function pcoSettleCorrection(correctionId) {
  const correction = (S.partnerAdjustments || []).find(c => String(c.id) === String(correctionId));
  if(!correction) return;
  _settlePartnerId = String(correction.partnerId);
  pcoOpenSettlement('cash', correction.id);
}

function pcoRenderPartnerNetReport() {
  const el = document.getElementById('analytics-partner-net');
  if(!el) return;
  const partners = S.partners || [];
  if(!partners.length) { el.innerHTML = '<div style="font-size:12px;color:var(--g4)">Add partners to see net payable and receivable positions.</div>'; return; }
  const net = pcoNetPositions();
  const rows = partners.map(p => {
    const position = net.positions[String(p.id)] || 0;
    const label = Math.abs(position) < 0.01 ? 'Settled' : position > 0 ? `Net receivable ${fmtRs(position)}` : `Net payable ${fmtRs(Math.abs(position))}`;
    const color = position > 0.01 ? 'var(--bl)' : position < -0.01 ? 'var(--rd)' : 'var(--gm)';
    const transfers = net.transfers.filter(t => t.from === String(p.id) || t.to === String(p.id))
      .map(t => `${t.from === String(p.id) ? 'Pays' : 'Receives from'} ${esc(pcoPartyName(t.from === String(p.id) ? t.to : t.from))} ${fmtRs(t.amount)}`);
    return `<div class="settlement-item" style="cursor:pointer" onclick="setSettlementPartner(${jsq(p.id)});showPage('settlement')"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(p.name)}</b><b style="color:${color}">${esc(label)}</b></div><div style="font-size:12px;color:var(--g4);margin-top:4px">${transfers.join(' · ') || 'No net transfers'} · Open reconciliation →</div></div>`;
  });
  const transfers = net.transfers.map(t => `<div style="font-size:12px;padding:5px 0;border-bottom:1px solid var(--g1)"><b>${esc(pcoPartyName(t.from))}</b> pays <b>${esc(pcoPartyName(t.to))}</b> ${fmtRs(t.amount)}</div>`).join('');
  el.innerHTML = `${rows.join('')}<div style="margin-top:8px"><b style="font-size:12px">Net settlement flow</b>${transfers || '<div style="font-size:12px;color:var(--g4);padding:5px 0">All partner positions are balanced.</div>'}</div>`;
}

function pcoRenderSettlementPanels() {
  const positions = document.getElementById('partner-net-positions');
  const archive = document.getElementById('partner-archive-list');
  if(positions) {
    const net = pcoNetPositions();
    positions.innerHTML = (S.partners || []).map(p => {
      const position = net.positions[String(p.id)] || 0;
      const label = Math.abs(position) < 0.01 ? 'Settled' : position > 0 ? `Receivable ${fmtRs(position)}` : `Payable ${fmtRs(Math.abs(position))}`;
      const color = position > 0.01 ? 'var(--bl)' : position < -0.01 ? 'var(--rd)' : 'var(--gm)';
      const activeAdjustments = (S.partnerAdjustments || []).filter(a => String(a.partnerId)===String(p.id) && !a.voidedAt);
      const ownerBalance = calcPartnerBalance(p.id);
      return `<div class="settlement-item"><div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(p.name)}</b><b style="color:${color}">${esc(label)}</b></div><div style="font-size:12px;color:var(--g4);margin-top:3px">${activeAdjustments.length} linked correction(s) · ${Math.abs(ownerBalance)<0.01?'Owner account ready to archive':`Owner account: ${esc(pcoBalanceLabel(ownerBalance,p.name))}`}</div><div style="display:flex;gap:6px;margin-top:8px"><button class="btn-s" style="margin:0;padding:5px 10px" onclick="setSettlementPartner(${jsq(p.id)});renderSettlementPage()">Select</button><button class="btn-s" style="margin:0;padding:5px 10px" onclick="setSettlementPartner(${jsq(p.id)});pcoOpenSettlement()">Settle with You</button></div></div>`;
    }).join('') || '<div style="font-size:12px;color:var(--g4);padding:8px 0">No partners configured.</div>';
    if(net.transfers.length) positions.innerHTML += `<div class="settlement-item"><b style="font-size:12px">Net who owes whom</b>${net.transfers.map(t=>`<div style="font-size:12px;padding:5px 0">${esc(pcoPartyName(t.from))} pays ${esc(pcoPartyName(t.to))} ${fmtRs(t.amount)}</div>`).join('')}</div>`;
  }
  if(archive) {
    const rows = (S.partnerClosures || []).slice().sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));
    archive.innerHTML = rows.length ? rows.map(c => {
      const open = (S.partnerAdjustments || []).filter(a => String(a.closureId)===String(c.id) && !a.voidedAt);
      const status = c.status === 'reopened' ? 'Needs reconciliation' : 'Archived';
      const details = c.snapshot || {};
      const activityRows = (details.activities || []).map(r => `<div style="font-size:12px;padding:4px 0;border-bottom:1px solid var(--g1)">${esc(fmtDate(r.activity?.date))} · ${esc(r.activity?.type || 'Entry')} · ${esc(r.activity?.note || r.activity?.crop || '')} · ${r.amount > 0 ? 'Partner owes you' : 'You owe partner'} ${fmtRs(Math.abs(r.amount))}</div>`).join('');
      const settlementRows = (details.settlements || []).map(s => `<div style="font-size:12px;padding:4px 0;border-bottom:1px solid var(--g1)">${esc(fmtDate(s.date))} · ${esc(s.method || 'Settlement')} · ${fmtRs(s.amount)}${s.note ? ' · ' + esc(s.note) : ''}</div>`).join('');
      const positionRows = (details.positions || []).map(r => `<div style="font-size:12px;padding:4px 0;border-bottom:1px solid var(--g1)">${esc(r.label)} · ${round1(r.parties.heldKg)} kg held / ${round1(r.parties.entKg)} kg entitled · ${fmtRs(r.parties.value)} position</div>`).join('');
      return `<details class="settlement-item"><summary style="cursor:pointer"><b>${esc(c.partnerName || (S.partners||[]).find(p=>String(p.id)===String(c.partnerId))?.name || 'Partner')}</b> · ${esc(fmtDate(c.date))} · ${status}</summary><div style="font-size:12px;color:var(--g4);margin-top:6px">Closed balance: ${fmtRs(details.closingBalance || 0)} · ${details.activities?.length || 0} balance transactions · ${details.positions?.length || 0} grain positions · ${open.length} linked correction(s)</div>${activityRows ? `<div style="margin-top:8px"><b style="font-size:12px">Balance transactions</b>${activityRows}</div>` : ''}${settlementRows ? `<div style="margin-top:8px"><b style="font-size:12px">Settlements</b>${settlementRows}</div>` : ''}${positionRows ? `<div style="margin-top:8px"><b style="font-size:12px">Grain positions</b>${positionRows}</div>` : ''}${open.map(a=>{const applied=pcoCorrectionAppliedAmount(a.id);const remaining=Math.max(0,Math.abs(Number(a.amount)||0)-applied);return `<div style="font-size:12px;margin-top:4px;color:${remaining>0.005?'#856404':'var(--gm)'}">Correction ${a.amount>0?'+':''}${fmtRs(a.amount)} · ${esc(fmtDate(a.date))} · ${esc(a.note)} · ${remaining>0.005?`Open ${fmtRs(remaining)} <button class="btn-s" style="width:auto;margin:2px;padding:3px 8px" onclick="pcoSettleCorrection(${jsq(a.id)})">Settle correction</button>`:'Settled'}</div>`;}).join('')}<button class="btn-s" style="margin-top:8px" onclick="pcoOpenCorrection(${jsq(c.id)})">＋ Correct this statement</button></details>`;
    }).join('') : '<div style="font-size:12px;color:var(--g4);padding:8px 0">No archived statements yet. Reconcile a partner balance to close and archive it.</div>';
  }
}
