const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeEnv(initialDate = '2026-11-26', extraGlobals = {}) {
  let sequence = 0;
  let today = initialDate;
  const sourceQuotes = [];
  const roundQuotes = [];
  const controls = Object.create(null);
  const S = {
    inputCatalog: [], inputPurchases: [], priceRounds: [], inventory: [], activities: [],
    khataParties: [{ id: 'supplier-1', name: 'Farm Supply', type: 'Supplier' }],
    cropSeasonPlans: [{ sowDate: '2026-12-01', rows: [{ marketItemId: 'dap', skip: false }] }],
    reminders: [], priceRoundMeta: { enabled: false, startedAt: '', frequencyDays: 7 }
  };
  const inputDef = { id: 'dap', label: 'DAP', category: 'Fertilizer', unit: 'per 50 kg bag', planItemMatch: [] };
  const currentQuote = id => sourceQuotes.filter(q => q.itemId === id).sort((a,b) => String(b.date).localeCompare(String(a.date)))[0] || null;
  const MARKET_INTEL = {
    INPUT_DEFS: [inputDef],
    currency: () => 'PKR',
    getMarketContext: () => ({ marketProfileKey: 'pk-multan', marketCountry: 'Pakistan', marketRegion: 'Multan', knowledgeRegionId: 'PK-PB-SP' }),
    getInput: id => currentQuote(id),
    recordInputPurchaseQuote: (id, p) => {
      sourceQuotes.splice(0, sourceQuotes.length, ...sourceQuotes.filter(q => q.sourceRecordId !== p.id));
      sourceQuotes.push({ itemId: id, sourceRecordId: p.id, price: p.marketUnitRate, unit: p.marketUnit, date: p.date, currency: 'PKR', source: 'own purchase', supplierName: p.supplierName });
    },
    removeSourceQuote: recordId => sourceQuotes.splice(0, sourceQuotes.length, ...sourceQuotes.filter(q => q.sourceRecordId !== recordId)),
    listPriceItems: kind => kind === 'input' ? [{ id: 'dap', kind: 'input', label: 'DAP', unit: '50 kg bag', quote: currentQuote('dap') }] : [],
    recordRoundQuote: (id, quote) => roundQuotes.push({ itemId: id, ...quote }),
    renderFullPage() {}
  };
  const ctx = vm.createContext({
    S, MARKET_INTEL, todayStr: () => today, uid: () => `id-${++sequence}`, save() {}, toast() {},
    confirm: () => true, document: { getElementById: id => controls[id] || null },
    closeGenericModal() {}, closeModalAct() {}, renderInventory() {}, renderLedger() {}, renderDash() {},
    showPage() {}, afmCurrencyLabel: () => 'PKR', esc: value => String(value ?? ''),
    FARM_SETTINGS: { get: () => ({ currency: 'PKR' }) }, syncCycleFromActivity() {},
    khSyncInputPurchase: () => [], selFields: {}, actType: 'Fertilizer', actPaidBy: 'owner',
    afmClampPct: require('./helpers').load('app.js', ['afmClampPct']).afmClampPct,
    ...extraGlobals,
  });
  const src = fs.readFileSync(path.join(__dirname, '..', 'input-purchases.js'), 'utf8') + '\nglobalThis.__inputTest = INPUT_PURCHASES;';
  vm.runInContext(src, ctx);
  return { api: ctx.__inputTest, S, MARKET_INTEL, sourceQuotes, roundQuotes, controls, setToday: d => { today = d; } };
}

test('a stock purchase links only the owner-paid portion to the chosen bank account', () => {
  const calls=[];
  const {api,S}=makeEnv('2026-11-26',{
    bankApplyOwnerMovement:(record,options)=>{
      calls.push({recordId:record.id,amount:options.amount,accountId:options.accountId,dryRun:!!options.dryRun,confirmed:!!options.confirmed});
      if(!options.dryRun) { record.bankTransactionId='bank-tx'; record.bankAccountId=options.accountId; }
      return {ok:true,transaction:options.dryRun?null:{id:'bank-tx'}};
    }
  });
  const result=api.commitDraft(dapInput({
    ownerPaidAmount:8000,ownerCreditAmount:17000,partnerContributions:[],bankAccountId:'bank-1'
  }));
  assert.equal(result.ok,true);
  assert.equal(calls.length,2);
  assert.equal(calls[0].dryRun,true);
  assert.equal(calls[0].amount,8000);
  assert.equal(calls[1].amount,8000);
  assert.equal(calls[1].accountId,'bank-1');
  assert.equal(calls[1].confirmed,true);
  assert.equal(S.inputPurchases[0].bankTransactionId,'bank-tx');
});

function dapInput(overrides = {}) {
  return {
    itemId: 'input-dap', quantity: 2, unitId: 'bag50', rate: 12500, total: 25000,
    date: '2026-11-26', supplierId: 'supplier-1', paidHow: 'cash', destination: 'store',
    category: 'Fertilizer', ...overrides
  };
}

test('built-in DAP pack rate converts to correct base-unit and market-unit quote', () => {
  const { api, S } = makeEnv();
  const result = api.normalizeDraft(S, dapInput());
  assert.equal(result.ok, true);
  assert.equal(result.calc.baseQuantity, 100);
  assert.equal(result.calc.baseUnitRate, 250);
  assert.equal(result.calc.marketUnitRate, 12500);
  assert.equal(result.calc.marketUnit, '50 kg bag');
});

test('only two of quantity, rate and total can save a complete purchase; unknown quantity stays incomplete', () => {
  const { api, S, sourceQuotes } = makeEnv();
  assert.match(api.normalizeDraft(S, dapInput({ quantity: '', rate: '', total: 25000 })).error, /any two/);
  const result = api.applyPurchase(S, dapInput({ quantity: '', rate: '', total: 25000, quantityUnknown: true }));
  assert.equal(result.ok, true);
  assert.equal(result.record.status, 'incomplete');
  assert.equal(result.record.baseQuantity, null);
  assert.equal(S.inventory.length, 0);
  assert.equal(sourceQuotes.length, 0);
});

test('field-now creates one field activity and no stock; store purchase creates stock and no field cost', () => {
  const { api, S } = makeEnv();
  const field = api.commitDraft(dapInput({ destination: 'field_now', crop: 'Wheat', cropId: 'crop-wheat', fieldIds: ['field-1'], fields: ['North'] }));
  assert.equal(field.ok, true);
  assert.equal(S.activities.length, 1);
  assert.equal(S.activities[0].amount, 25000);
  assert.equal(S.activities[0].itemId, 'input-dap');
  assert.equal(S.inventory.length, 0);

  const stored = api.commitDraft(dapInput({ date: '2026-11-25' }));
  assert.equal(stored.ok, true);
  assert.equal(S.activities.length, 1);
  assert.equal(S.inventory.length, 1);
  assert.equal(S.inventory[0].qty, 100);
  assert.equal(S.inventory[0].unit, 'kg');
});

test('purchased seed keeps its kg quantity and PKR bill in the existing purchase flow', () => {
  const { api, S } = makeEnv();
  S.inputCatalog.push({
    id: 'input-wheat-seed', name: 'Wheat seed', category: 'Seed', baseUnit: 'kg',
    units: [{ id: 'kg', label: 'kg', factor: 1 }], active: true
  });
  const result = api.commitDraft({
    itemId: 'input-wheat-seed', quantity: 50, unitId: 'kg', rate: 200, total: 10000,
    date: '2026-11-26', supplierId: 'supplier-1', paidHow: 'cash', destination: 'store', category: 'Seed'
  });
  assert.equal(result.ok, true);
  assert.equal(S.inventory[0].qty, 50);
  assert.equal(S.inventory[0].unit, 'kg');
  assert.equal(S.inputPurchases[0].total, 10000);
});

test('invalid units are blocked and price, arithmetic, duplicate and quantity warnings are raised', () => {
  const { api, S, MARKET_INTEL } = makeEnv();
  assert.match(api.normalizeDraft(S, dapInput({ unitId: 'litre' })).error, /unit valid/);
  MARKET_INTEL.getInput = () => ({ price: 12500, unit: '50 kg bag', currency: 'PKR' });

  const outlier = api.normalizeDraft(S, dapInput({ quantity: 1, rate: 25000, total: 25000 }));
  assert.ok(outlier.warnings.some(w => w.code === 'price_outlier'));
  const mismatch = api.normalizeDraft(S, dapInput({ quantity: 1, rate: 12500, total: 10000 }));
  assert.ok(mismatch.warnings.some(w => w.code === 'math_mismatch'));
  const large = api.normalizeDraft(S, dapInput({ quantity: 400, rate: 12500, total: 5000000 }));
  assert.ok(large.warnings.some(w => w.code === 'implausible_quantity'));
  MARKET_INTEL.getInput = () => ({ price: 12500, unit: '50 kg bag', currency: 'USD', currencyMismatch: true });
  const foreignCurrency = api.normalizeDraft(S, dapInput({ quantity: 2, rate: 25000, total: 50000 }));
  assert.ok(!foreignCurrency.warnings.some(w => w.code === 'price_outlier'), 'an outlier comparison must not mix currencies');
  S.inputPurchases.push({ id: 'existing', status: 'complete', itemId: 'input-dap', date: '2026-11-26', total: 25000, supplierId: 'supplier-1' });
  const duplicate = api.normalizeDraft(S, dapInput());
  assert.ok(duplicate.warnings.some(w => w.code === 'possible_duplicate'));
});

test('a Market Prices quote in a different currency is not prefilled into the purchase form', () => {
  const env = makeEnv();
  const { api, controls, MARKET_INTEL } = env;
  MARKET_INTEL.getInput = () => ({ price: 12500, unit: '50 kg bag', currency: 'PKR', currencyMismatch: true });
  for (const [id,value] of Object.entries({
    'ap-item':'input-dap','ap-unit':'','ap-rate':'','ap-qty':'','ap-total':'','ap-date':'2026-11-26',
    'ap-supplier':'','ap-paid-how':'cash','ap-paid':'','ap-destination':'store','ap-status':''
  })) controls[id] = { value, innerHTML:'', textContent:'' };
  controls['ap-unknown'] = { checked:false };
  controls['ap-own-seed'] = { checked:false };
  api.onItemChange('ap');
  assert.equal(controls['ap-rate'].value, '');
});

test('editing and deleting an unconsumed store purchase synchronizes its stock and own-purchase quote', () => {
  const { api, S, sourceQuotes, controls } = makeEnv();
  const first = api.commitDraft(dapInput());
  assert.equal(first.ok, true);
  assert.equal(S.inventory[0].qty, 100);
  assert.equal(sourceQuotes.length, 1);

  const edited = api.commitDraft(dapInput({ quantity: 3, rate: 12500, total: 37500 }), { id: first.record.id });
  assert.equal(edited.ok, true);
  assert.equal(S.inventory[0].qty, 150);
  assert.equal(sourceQuotes.length, 1);
  assert.equal(sourceQuotes[0].price, 12500);

  controls['confirm-delete'] = true;
  // The public deletion path asks for confirmation and performs all quote/Khata/UI cleanup.
  api.deletePurchase(first.record.id);
  assert.equal(S.inputPurchases.length, 0);
  assert.equal(S.inventory[0].qty, 0);
  assert.equal(sourceQuotes.length, 0);
});

test('weekly Price Round has a fixed weekday reminder and two missed rounds mark quotes stale', () => {
  const { api, S, setToday } = makeEnv('2026-11-26'); // Thursday
  api.enablePriceRounds(1); // Monday
  assert.equal(S.priceRoundMeta.startedAt, '2026-11-30');
  assert.equal(S.reminders.find(r => r.priceRoundReminder).dueDate, '2026-11-30');
  assert.equal(S.priceRounds[0].candidateItemIds[0], 'dap');

  setToday('2026-11-30');
  api.skipPriceRound();
  assert.equal(api.marketRoundStatus().missed, 1);
  setToday('2026-12-07');
  api.skipPriceRound();
  assert.equal(api.marketRoundStatus().missed, 2);
  assert.equal(api.marketRoundStatus().stale, true);
  assert.equal(S.reminders.find(r => r.priceRoundReminder).dueDate, '2026-12-14');
});

test('a 0% share is kept as 0, not turned into 50 (Owner 100 / Partner 0)', () => {
  const { api, controls } = makeEnv();
  const el = value => ({ value });
  Object.assign(controls, { 'act-owner-pct': el('100'), 'act-partner-pct': el('0') });
  let ctxDraft = api.collectContext('apf', 'Fertilizer');
  assert.equal(ctxDraft.ownerPct, 100);
  assert.equal(ctxDraft.partnerPct, 0);
  Object.assign(controls, { 'act-owner-pct': el('0'), 'act-partner-pct': el('100') });
  ctxDraft = api.collectContext('apf', 'Fertilizer');
  assert.equal(ctxDraft.ownerPct, 0);
  assert.equal(ctxDraft.partnerPct, 100);
});

test('blank share fields fall back to 50/50, and a lone owner % implies the partner remainder', () => {
  const { api, controls } = makeEnv();
  Object.assign(controls, { 'act-owner-pct': { value: '' }, 'act-partner-pct': { value: '' } });
  let d = api.collectContext('apf', 'Fertilizer');
  assert.equal(d.ownerPct, 50); assert.equal(d.partnerPct, 50);
  Object.assign(controls, { 'act-owner-pct': { value: '70' }, 'act-partner-pct': { value: '' } });
  d = api.collectContext('apf', 'Fertilizer');
  assert.equal(d.ownerPct, 70); assert.equal(d.partnerPct, 30);
});
