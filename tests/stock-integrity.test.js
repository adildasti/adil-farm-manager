// One product = one stock line, one purchase = one ledger entry, and nothing is booked twice unless the person asks for it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load } = require('./helpers');

function makeEnv() {
  let seq = 0;
  const S = { inputCatalog: [], inputPurchases: [], priceRounds: [], inventory: [], activities: [], partners: [],
    khataParties: [{ id: 'sup1', name: 'Farm Supply', type: 'Supplier' }], reminders: [] };
  const defs = [{ id: 'urea', label: 'Urea', category: 'Fertilizer', unit: 'per 50 kg bag', planItemMatch: [] }];
  const MARKET_INTEL = { INPUT_DEFS: defs, currency: () => 'PKR', getMarketContext: () => ({}), getInput: () => null,
    recordInputPurchaseQuote() {}, removeSourceQuote() {}, renderFullPage() {} };
  const khata = { removed: [] };
  const ctx = vm.createContext({ S, MARKET_INTEL, todayStr: () => '2026-12-01', uid: () => `id-${++seq}`, save() {}, toast() {}, confirm: () => true,
    document: { getElementById: () => null }, closeGenericModal() {}, closeModalAct() {}, renderInventory() {}, renderLedger() {}, renderDash() {},
    showPage() {}, afmCurrencyLabel: () => 'PKR', esc: v => String(v ?? ''), FARM_SETTINGS: { get: () => ({ currency: 'PKR' }) },
    syncCycleFromActivity() {}, refreshCycleHarvestState() {}, khSyncInputPurchase: (rec, removedId) => { if (removedId) khata.removed.push(removedId); return []; },
    selFields: {}, actType: 'Fertilizer', actPaidBy: 'owner', afmClampPct: v => v });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'input-purchases.js'), 'utf8') + '\nglobalThis.__ip = INPUT_PURCHASES;', ctx);
  return { api: ctx.__ip, S, khata };
}
const urea = (o = {}) => ({ itemId: 'input-urea', quantity: 2, unitId: 'bag50', rate: 5000, total: 10000, date: '2026-12-01', paidHow: 'cash', destination: 'store', category: 'Fertilizer', ...o });
const field = (o = {}) => urea({ destination: 'field_now', fieldIds: ['f1'], fields: ['North'], crop: 'Wheat', ...o });
const manual = (o = {}) => ({ id: 'inv-manual', name: 'Urea', category: 'Fertilizer', status: 'active', qty: 100, unit: 'kg', costPerUnit: 90, moves: [], openingBalance: true, ...o });

test('a store purchase adds to stock you already hold instead of starting a second line', () => {
  const { api, S } = makeEnv();
  S.inventory.push(manual());
  assert.equal(api.commitDraft(urea()).ok, true);
  assert.equal(S.inventory.length, 1);
  assert.equal(S.inventory[0].qty, 200);
  assert.equal(S.inventory[0].inputItemId, 'input-urea');
  assert.equal(api.commitDraft(urea({ date: '2026-12-02' })).ok, true);
  assert.equal(S.inventory.length, 1);
  assert.equal(S.inventory[0].qty, 300);
});

test('name matching ignores case and punctuation, and never crosses categories', () => {
  const { api, S } = makeEnv();
  S.inventory.push(manual({ name: ' UREA. ' }), manual({ id: 'inv-seed', name: 'Urea', category: 'Seed', qty: 5 }));
  api.commitDraft(urea());
  assert.equal(S.inventory.length, 2);
  assert.equal(S.inventory.find(i => i.id === 'inv-manual').qty, 200);
  assert.equal(S.inventory.find(i => i.id === 'inv-seed').qty, 5);
});

test('a stock line counted in a different unit is refused with a pointer to Restock, and nothing is saved', () => {
  const { api, S } = makeEnv();
  S.inventory.push(manual({ unit: 'bag', qty: 4 }));
  const r = api.commitDraft(urea());
  assert.equal(r.ok, false);
  assert.match(r.error, /Inventory page/);
  assert.equal(S.inventory.length, 1);
  assert.equal(S.inventory[0].qty, 4);
  assert.equal(S.inputPurchases.length, 0);
});

test('editing and deleting a purchase on a matched line moves that one line, and only by that purchase', () => {
  const { api, S } = makeEnv();
  S.inventory.push(manual());
  const first = api.commitDraft(urea());
  api.commitDraft(urea({ quantity: 3, total: 15000 }), { id: first.record.id });
  assert.equal(S.inventory.length, 1);
  assert.equal(S.inventory[0].qty, 250);
  api.dropPurchase(first.record.id);
  assert.equal(S.inventory[0].qty, 100);
  assert.equal(S.inventory.length, 1);
});

test('editing a purchase whose ledger entry was deleted does not bring the cost back', () => {
  const { api, S } = makeEnv();
  const r = api.commitDraft(field());
  assert.equal(S.activities.length, 1);
  S.activities = [];
  api.commitDraft(field({ quantity: 3, total: 15000 }), { id: r.record.id });
  assert.equal(S.activities.length, 0);
});

test('dropPurchase can remove the purchase together with its ledger entry, quote and Khata entries', () => {
  const { api, S, khata } = makeEnv();
  const r = api.commitDraft(field());
  const kept = api.commitDraft(field({ date: '2026-12-02' }));
  assert.equal(S.activities.length, 2);
  api.dropPurchase(r.record.id, { keepLedger: false });
  assert.deepEqual(S.activities.map(a => a.inputPurchaseId), [kept.record.id]);
  assert.equal(S.inputPurchases.length, 1);
  assert.deepEqual(khata.removed, [r.record.id]);
});

test('dropPurchase with keepLedger leaves every linked entry as a plain cost, not just the first', () => {
  const { api, S } = makeEnv();
  const r = api.commitDraft(field());
  S.activities.push({ ...S.activities[0], id: 'dup' });   // damage left behind by an older version
  api.dropPurchase(r.record.id);
  assert.equal(S.activities.length, 2);
  assert.ok(S.activities.every(a => !a.inputPurchaseId && !a.inputPurchaseDetails));
});

test('the ledger note follows the purchase and never reads "null"', () => {
  const { api, S } = makeEnv();
  const r = api.commitDraft(field());
  assert.equal(S.activities[0].note, 'Urea · 2 50 kg bag');
  api.commitDraft(field({ quantity: 3, total: 15000 }), { id: r.record.id });
  assert.equal(S.activities[0].note, 'Urea · 3 50 kg bag');
  S.activities[0].note = 'my own words'; S.activities[0].noteAuto = false;
  api.commitDraft(field({ quantity: 4, total: 20000 }), { id: r.record.id });
  assert.equal(S.activities[0].note, 'my own words');
  const unknown = makeEnv();
  unknown.api.commitDraft(field({ quantity: undefined, rate: undefined, total: 9000, quantityUnknown: true }));
  assert.equal(unknown.S.activities[0].note, 'Urea');
});

test('startup repair removes only broken or surplus purchase links and deletes nothing', () => {
  const { afmRepairPurchaseLinks } = load('app.js', ['afmRepairPurchaseLinks']);
  const state = { activities: [
    { id: 'a1', inputPurchaseId: 'missing', inputPurchaseDetails: {} },
    { id: 'a2', inputPurchaseId: 'p1' }, { id: 'a3', inputPurchaseId: 'p1' }, { id: 'a4', inputPurchaseId: 'p2' }, { id: 'a5' }],
    inputPurchases: [{ id: 'p1', activityId: 'a3' }, { id: 'p2' }] };
  afmRepairPurchaseLinks(state);
  assert.deepEqual(state.activities.map(a => `${a.id}:${a.inputPurchaseId || '-'}`), ['a1:-', 'a2:-', 'a3:p1', 'a4:p2', 'a5:-']);
  assert.equal(state.activities.length, 5);
  assert.equal(state.dataMeta.repairLog.length, 2);
  const again = JSON.stringify(state); afmRepairPurchaseLinks(state);
  assert.equal(JSON.stringify(state), again, 'repair is repeatable');
});

test('amount, date and payers are locked only for entries that mirror a purchase or costed stock', () => {
  const ctx = load('app.js', ['afmEditManagedBy'], { globals: { S: { inputPurchases: [
    { id: 'pf', destination: 'field_now' }, { id: 'pb', destination: 'field_now', legacyBackfill: true }] } } });
  assert.equal(ctx.afmEditManagedBy({ inputPurchaseId: 'pf' }), 'purchase');
  assert.equal(ctx.afmEditManagedBy({ inputPurchaseId: 'pb' }), '');                       // backfilled: the ledger entry is the source
  assert.equal(ctx.afmEditManagedBy({ inventoryUse: { fundingMixConsumed: [{ amount: 1 }] } }), 'stock');
  assert.equal(ctx.afmEditManagedBy({ inventoryUse: { fundingMixConsumed: [] } }), '');
  assert.equal(ctx.afmEditManagedBy({ type: 'Fertilizer' }), '');
});
