// Farm-wide units & conversions: the module itself, plus how purchases and stock use pick units up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const UNITS = require('../units.js');
const { load } = require('./helpers');

const fresh = () => ({ customUnits: [], unitOverrides: {}, inventory: [], inputCatalog: [], inputPurchases: [], activities: [] });
let n = 0; global.uid = () => 'u' + (++n);   // units.js uses uid() for custom ids when it exists

test('built-in units convert to the base unit of their type', () => {
  const s = fresh();
  assert.equal(UNITS.toBase(2, 'maund', s), 80);
  assert.equal(UNITS.toBase(3, 'bag', s), 150);
  assert.equal(UNITS.toBase(500, 'ml', s), 0.5);
  assert.equal(UNITS.toBase(4, 'bottle', s), 2);
  assert.equal(UNITS.toBase(2, 'dozen', s), 24);
  assert.equal(UNITS.fromBase(100, 'bag', s), 2);
  assert.equal(UNITS.convert(80, 'kg', 'maund', s), 2);
  assert.equal(UNITS.convert(1, 'bag', 'maund', s), 1.25);
  assert.equal(UNITS.getUnit('Kgs', s).id, 'kg');       // old free-text spellings resolve
  assert.equal(UNITS.getUnit('litres', s).id, 'litre');
});

test('conversion between different types is rejected, never guessed', () => {
  const s = fresh();
  assert.equal(UNITS.convert(1, 'kg', 'litre', s), null);
  assert.equal(UNITS.convert(1, 'bag', 'piece', s), null);
  assert.equal(UNITS.toBase(1, 'no-such-unit', s), null);
  assert.equal(UNITS.toBase('', 'kg', s), null);
});

test('adding units validates name, type, size and duplicates', () => {
  const s = fresh();
  const ok = UNITS.addUnit({ name: '25 kg bag', type: 'weight', factor: 25 }, s);
  assert.equal(ok.ok, true); assert.equal(UNITS.toBase(2, ok.unit.id, s), 50);
  assert.equal(UNITS.addUnit({ name: '25 KG bag', type: 'weight', factor: 25 }, s).ok, false, 'same name, different case');
  assert.equal(UNITS.addUnit({ name: 'litres', type: 'volume', factor: 1 }, s).ok, false, 'clashes with built-in litre');
  assert.equal(UNITS.addUnit({ name: 'x', type: 'weight', factor: 0 }, s).ok, false);
  assert.equal(UNITS.addUnit({ name: 'x', type: 'weight', factor: -3 }, s).ok, false);
  assert.equal(UNITS.addUnit({ name: 'x', type: 'weight', factor: 'abc' }, s).ok, false);
  assert.equal(UNITS.addUnit({ name: 'x', type: 'speed', factor: 1 }, s).ok, false);
  assert.equal(UNITS.addUnit({ name: '', type: 'count', factor: 1 }, s).ok, false);
  assert.equal(s.customUnits.length, 1);
});

test('editing: custom units change freely, built-ins only change size, base units never', () => {
  const s = fresh();
  const u = UNITS.addUnit({ name: 'trolley', type: 'weight', factor: 800 }, s).unit;
  assert.equal(UNITS.updateUnit(u.id, { factor: 900 }, s).ok, true);
  assert.equal(UNITS.toBase(1, u.id, s), 900);
  assert.equal(UNITS.updateUnit('bag', { factor: 40 }, s).ok, true);
  assert.equal(UNITS.toBase(2, 'bag', s), 80);
  assert.equal(UNITS.getUnit('bag', s).overridden, true);
  assert.equal(UNITS.updateUnit('bag', { factor: 50 }, s).ok, true);   // back to the default clears the override
  assert.deepEqual(s.unitOverrides, {});
  assert.equal(UNITS.updateUnit('kg', { factor: 2 }, s).ok, false);
  assert.equal(UNITS.updateUnit('litre', { factor: 2 }, s).ok, false);
});

test('a unit that is in use cannot be deleted or change type; built-ins cannot be deleted', () => {
  const s = fresh();
  const used = UNITS.addUnit({ name: 'drum', type: 'volume', factor: 200 }, s).unit;
  const free = UNITS.addUnit({ name: 'sack', type: 'weight', factor: 25 }, s).unit;
  s.inventoryPurchasesTouched = true;
  s.inputPurchases.push({ id: 'p1', unitId: 'fu:' + used.id });
  assert.equal(UNITS.deleteUnit(used.id, s).ok, false);
  assert.equal(UNITS.updateUnit(used.id, { type: 'count' }, s).ok, false);
  assert.equal(UNITS.deleteUnit('bag', s).ok, false);
  assert.equal(UNITS.deleteUnit(free.id, s).ok, true);
  assert.equal(s.customUnits.length, 1);
  s.activities.push({ inventoryUse: { unitId: free.id } });
  const again = UNITS.addUnit({ name: 'sack2', type: 'weight', factor: 25 }, s).unit;
  s.activities.push({ inventoryUse: { unitId: again.id } });
  assert.equal(UNITS.deleteUnit(again.id, s).ok, false, 'stock use counts as use');
});

test('units offered for an item: same type only, no duplicate names or sizes, honours the item\'s allowed list', () => {
  const s = fresh();
  const dap = [{ id: 'kg', label: 'kg', factor: 1 }, { id: 'bag50', label: '50 kg bag', factor: 50 }];
  const merged = UNITS.mergeItemUnits(dap, 'kg', s);
  const labels = merged.map(u => u.label);
  assert.ok(labels.includes('maund') && labels.includes('g'));
  assert.ok(!labels.includes('bag'), 'a 50 kg bag is already there, so the built-in 50 kg bag is not added twice');
  assert.ok(!labels.includes('litre') && !labels.includes('bottle') && !labels.includes('piece'), 'no other types');
  assert.equal(merged.find(u => u.label === 'maund').factor, 40);
  assert.equal(merged.find(u => u.label === 'maund').id, 'fu:maund');
  const spray = UNITS.mergeItemUnits([{ id: 'litre', label: 'litre', factor: 1 }], 'litre', s);
  assert.deepEqual(spray.map(u => u.label).sort(), ['bottle', 'litre', 'ml', 'tin']);
  const restricted = UNITS.mergeItemUnits(dap, 'kg', s, ['maund']);
  assert.deepEqual(restricted.map(u => u.label), ['kg', '50 kg bag', 'maund']);
  assert.deepEqual(UNITS.mergeItemUnits([{ id: 'pack', label: 'pack', factor: 1 }], 'pack', s).map(u => u.label), ['pack'], 'unknown base unit gets nothing added');
  // an item whose stock unit is a maund gets sizes relative to the maund
  const mnd = UNITS.unitsForBase('maund', s).find(u => u.label === 'kg');
  assert.equal(mnd.factor, 0.025);
});

test('migration turns the old single purchase pack into a farm unit, once, without touching stock', () => {
  const s = fresh();
  s.inventory = [
    { id: 'a', name: 'Urea', unit: 'kg', qty: 120, costPerUnit: 200, purchaseUnitLabel: '25 kg sack', purchaseUnitFactor: 25 },
    { id: 'b', name: 'DAP', unit: 'kg', qty: 10, packLabel: '50 kg bag', packFactor: 50 },       // size already built in
    { id: 'c', name: 'Diesel', unit: 'litre', qty: 5, purchaseUnitLabel: 'drum', purchaseUnitFactor: 200 },
    { id: 'd', name: 'Rope', unit: 'coil', qty: 3, purchaseUnitLabel: 'bundle', purchaseUnitFactor: 5 },   // unknown base: skipped
    { id: 'e', name: 'Plain', unit: 'kg', qty: 1 },
  ];
  const before = JSON.stringify(s.inventory);
  assert.equal(UNITS.migrate(s), true);
  assert.deepEqual(s.customUnits.map(u => [u.name, u.type, u.factor]), [['25 kg sack', 'weight', 25], ['drum', 'volume', 200]]);
  assert.equal(JSON.stringify(s.inventory), before, 'inventory untouched');
  assert.equal(UNITS.migrate(s), false, 'second run changes nothing');
  assert.equal(s.customUnits.length, 2);
});

test('old data with no unit fields keeps working', () => {
  const old = { inventory: [{ id: 'x', name: 'Old item', unit: 'kg', qty: 5 }] };   // no customUnits, no unitOverrides
  assert.doesNotThrow(() => UNITS.getUnits(old));
  assert.ok(Array.isArray(old.customUnits));
  assert.equal(UNITS.toBase(1, 'maund', old), 40);
  assert.equal(UNITS.formatQty(100, 'bag', old), '2 bag');
  assert.equal(UNITS.formatQty(30, 'maund', old), '0.75 maund');
});

// ---- purchases pick the units up ----------------------------------------------------------------------
function purchaseEnv() {
  const S = Object.assign(fresh(), { khataParties: [{ id: 'sup', name: 'Supplier', type: 'Supplier' }], reminders: [], priceRoundMeta: {}, cropSeasonPlans: [] });
  const MARKET_INTEL = { INPUT_DEFS: [{ id: 'dap', label: 'DAP', category: 'Fertilizer', unit: 'per 50 kg bag', planItemMatch: [] }],
    currency: () => 'PKR', getMarketContext: () => ({}), getInput: () => null, recordInputPurchaseQuote() {}, removeSourceQuote() {}, listPriceItems: () => [], renderFullPage() {} };
  let seq = 0;
  const ctx = vm.createContext({ S, MARKET_INTEL, todayStr: () => '2026-11-30', uid: () => `id-${++seq}`, save() {}, toast() {}, confirm: () => true,
    document: { getElementById: () => null }, closeGenericModal() {}, renderInventory() {}, afmCurrencyLabel: () => 'PKR', esc: v => String(v ?? ''),
    FARM_SETTINGS: { get: () => ({}) }, syncCycleFromActivity() {}, khSyncInputPurchase: () => [], selFields: {}, actType: 'Fertilizer', actPaidBy: 'owner',
    afmClampPct: load('app.js', ['afmClampPct']).afmClampPct });
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  vm.runInContext(read('units.js') + '\n' + read('input-purchases.js') + '\nglobalThis.__ip = INPUT_PURCHASES; globalThis.__units = UNITS;', ctx);
  return { api: ctx.__ip, units: ctx.__units, S };
}
const dapBuy = o => ({ itemId: 'input-dap', quantity: 2, unitId: 'fu:maund', rate: 10000, total: 20000, date: '2026-11-30', supplierId: 'sup', paidHow: 'cash', destination: 'store', category: 'Fertilizer', ...o });

test('buying DAP by the maund converts to kg and costs per kg', () => {
  const { api, S } = purchaseEnv();
  const r = api.normalizeDraft(S, dapBuy());
  assert.equal(r.ok, true);
  assert.equal(r.calc.baseQuantity, 80);
  assert.equal(r.calc.baseUnitRate, 250);
  assert.equal(r.unit.label, 'maund');
});

test('the built-in bag, the new maund and plain kg all give the same cost per kg', () => {
  const { api, S } = purchaseEnv();
  const bag = api.normalizeDraft(S, dapBuy({ unitId: 'bag50', quantity: 2, rate: 12500, total: 25000 }));
  const kg = api.normalizeDraft(S, dapBuy({ unitId: 'kg', quantity: 100, rate: 250, total: 25000 }));
  const mnd = api.normalizeDraft(S, dapBuy({ unitId: 'fu:maund', quantity: 2.5, rate: 10000, total: 25000 }));
  assert.deepEqual([bag, kg, mnd].map(r => r.calc.baseQuantity), [100, 100, 100]);
  assert.deepEqual([bag, kg, mnd].map(r => r.calc.baseUnitRate), [250, 250, 250]);
});

test('a unit of the wrong type is not offered for the item and is rejected', () => {
  const { api, S } = purchaseEnv();
  assert.equal(api.normalizeDraft(S, dapBuy({ unitId: 'fu:tin' })).ok, false);
  assert.equal(api.normalizeDraft(S, dapBuy({ unitId: 'fu:piece' })).ok, false);
});

test('a purchase in a custom unit lands in inventory in kg and the unit is then protected from deletion', () => {
  const { api, units, S } = purchaseEnv();
  const trolley = units.addUnit({ name: 'trolley', type: 'weight', factor: 800 }, S).unit;
  const r = api.applyPurchase(S, dapBuy({ unitId: 'fu:' + trolley.id, quantity: 1, rate: 200000, total: 200000 }));
  assert.equal(r.ok, true);
  assert.equal(S.inventory[0].qty, 800);
  assert.equal(S.inventory[0].unit, 'kg');
  assert.equal(r.record.unitLabel, 'trolley');
  assert.equal(r.record.baseUnitRate, 250);
  assert.equal(units.deleteUnit(trolley.id, S).ok, false);
});

test('a changed unit size never rewrites a saved purchase', () => {
  const { api, units, S } = purchaseEnv();
  const r = api.applyPurchase(S, dapBuy());
  const saved = JSON.stringify(S.inputPurchases[0]);
  units.updateUnit('maund', { factor: 37.324 }, S);
  assert.equal(JSON.stringify(S.inputPurchases[0]), saved);
  assert.equal(S.inventory[0].qty, 80);
  assert.equal(r.ok, true);
});

// ---- stock use in activities -----------------------------------------------------------------------------
test('using stock: pick bag or maund, quantity converts to the stock unit', () => {
  const S = fresh();
  const inputs = { 'stock-qty': { value: '2' }, 'stock-unit': { value: 'fu:bag' } };
  const ctx = load('app.js', ['afmItemUnits', 'afmStockEntry'], { globals: { S, UNITS, document: { getElementById: id => inputs[id] || null } } });
  const urea = { id: 'u', name: 'Urea', unit: 'kg', qty: 300, allowedUnits: undefined };
  assert.ok(ctx.afmItemUnits(urea).some(u => u.label === 'maund'));
  inputs['stock-unit'].value = 'fu:maund';
  let e = ctx.afmStockEntry(urea); assert.equal(e.base, 80); assert.equal(e.unit.label, 'maund');
  inputs['stock-unit'].value = 'base';
  e = ctx.afmStockEntry(urea); assert.equal(e.base, 2);
  inputs['stock-unit'].value = 'fu:g'; inputs['stock-qty'].value = '500';
  assert.equal(ctx.afmStockEntry(urea).base, 0.5);
});

test('using stock: old items keep their own pack, and a restricted item only offers its allowed units', () => {
  const S = fresh();
  const ctx = load('app.js', ['afmItemUnits', 'afmStockEntry'], { globals: { S, UNITS, document: { getElementById: () => null } } });
  const old = { id: 'o', unit: 'kg', purchaseUnitLabel: '40 kg sack', purchaseUnitFactor: 40 };
  const labels = ctx.afmItemUnits(old).map(u => u.label);
  assert.ok(labels.includes('40 kg sack') && labels.includes('kg'));
  assert.equal(labels.filter(l => l === 'maund').length, 0, 'a 40 kg maund adds nothing new beside a 40 kg sack');
  const only = [...ctx.afmItemUnits({ id: 'r', unit: 'litre', allowedUnits: ['tin'] }).map(u => u.label)];
  assert.deepEqual(only, ['litre', 'tin']);
  assert.deepEqual([...ctx.afmItemUnits({ id: 'n', unit: 'hour' }).map(u => u.label)], ['hour']);
  assert.deepEqual([...ctx.afmItemUnits({ id: 'z' }).map(u => u.label)], ['unit']);
});

test('Units is a tab in Master Data and nowhere else in the UI', () => {
  const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  assert.match(read('index.html'), /id="mgmt-tab-units" onclick="renderMgmt\('units'\)"/);
  assert.match(read('app.js'), /section==='units' && typeof UNITS!=='undefined'\) UNITS\.renderSettings\('mgmt-content'\)/);
  assert.ok(!/afm-units-settings/.test(read('settings.js')) && !/UNITS/.test(read('settings.js')), 'no second copy in Settings');
});

// ---- links: restock, edits, backup, stock deduct/restore, display ---------------------------------------
test('editing a saved purchase after the unit size changed keeps the size it was saved with', () => {
  const { api, units, S } = purchaseEnv();
  const saved = api.applyPurchase(S, dapBuy());                     // 2 maund = 80 kg
  assert.equal(S.inventory[0].qty, 80);
  units.updateUnit('maund', { factor: 37.324 }, S);                 // the farm later changes the maund
  const edited = api.updatePurchase(S, saved.record.id, dapBuy({ rate: 10500, total: 21000 }), { confirmWarnings: true });
  assert.equal(edited.ok, true);
  assert.equal(edited.record.baseQuantity, 80, 'same unit, so the original 40 kg maund still applies');
  assert.equal(S.inventory[0].qty, 80, 'stock is not shifted by the resize');
  const fresh2 = api.applyPurchase(S, dapBuy({ date: '2026-12-01' }));   // a NEW purchase uses the new size
  assert.equal(fresh2.record.baseQuantity, 74.648);
});

test('changing the unit while editing a purchase uses that unit\'s current size', () => {
  const { api, units, S } = purchaseEnv();
  const saved = api.applyPurchase(S, dapBuy());
  units.updateUnit('maund', { factor: 37.324 }, S);
  const edited = api.updatePurchase(S, saved.record.id, dapBuy({ unitId: 'bag50', quantity: 2, rate: 12500, total: 25000 }), { confirmWarnings: true });
  assert.equal(edited.ok, true);
  assert.equal(edited.record.baseQuantity, 100);
  assert.equal(S.inventory[0].qty, 100);
});

test('restock goes through the same unit list, and the inventory item\'s allowed units carry over', () => {
  const { api, S } = purchaseEnv();
  S.inventory.push({ id: 'inv1', name: 'Diesel', category: 'Other', unit: 'litre', qty: 10, status: 'active', moves: [], allowedUnits: ['tin'] });
  const linked = api.ensureInventoryCatalogLink(S.inventory[0]);
  assert.ok(linked);
  const labels = [...linked.units.map(u => u.label)];
  assert.deepEqual([...api.item(linked.id, S).allowedUnits], ['tin']);
  const draft = { itemId: linked.id, quantity: 2, unitId: 'fu:tin', rate: 4000, total: 8000, date: '2026-11-30', supplierId: 'sup', paidHow: 'cash', destination: 'store', category: 'Other input' };
  assert.equal(api.normalizeDraft(S, draft).calc.baseQuantity, 10, '2 tins = 10 litre');
  assert.equal(api.normalizeDraft(S, { ...draft, unitId: 'fu:bottle' }).ok, false, 'bottle is not allowed for this item');
  S.inventory[0].allowedUnits = undefined;                          // back to "all units"
  api.ensureInventoryCatalogLink(S.inventory[0]);
  assert.equal(api.normalizeDraft(S, { ...draft, unitId: 'fu:bottle', quantity: 4, rate: 1, total: 4 }).calc.baseQuantity, 2);
  assert.ok(labels.length >= 1);
});

test('units survive save, backup and restore: default state has them and old backups without them still load', () => {
  const ctx = load('app.js', ['defaultState', 'normalizeStateShape'], { statements: [/const AFM_ARRAY_KEYS = /], globals: { afmDefaultSeason: () => ({}) } });
  const def = ctx.defaultState();
  assert.deepEqual([...def.customUnits], []); assert.deepEqual({ ...def.unitOverrides }, {});
  const s = ctx.normalizeStateShape({ fields: [], customUnits: [{ id: 'cu-1', name: 'trolley', type: 'weight', factor: 800 }], unitOverrides: { bag: 40 } });
  const roundTrip = ctx.normalizeStateShape(JSON.parse(JSON.stringify(s)));          // what a backup file or cloud copy does
  assert.equal(roundTrip.customUnits[0].name, 'trolley');
  assert.equal(roundTrip.unitOverrides.bag, 40);
  const renamed = ctx.normalizeStateShape(JSON.parse(JSON.stringify({ fields: [], unitRenames: { bag: 'sack' } })));
  assert.equal(renamed.unitRenames.bag, 'sack', 'renamed units survive backup and restore');
  assert.deepEqual({ ...def.unitRenames }, {});
  const old = ctx.normalizeStateShape({ fields: [], inventory: [{ id: 'a', name: 'X', unit: 'kg', qty: 3 }] });   // backup from before units existed
  assert.equal(UNITS.toBase(1, 'bag', old), 50);
  assert.equal(old.inventory[0].qty, 3);
});

test('stock used in bags is deducted in kg, and deleting the activity puts the same kg back', () => {
  const S = fresh(); S.inventory.push({ id: 'i1', name: 'Urea', unit: 'kg', qty: 300, costPerUnit: 200, status: 'active', moves: [] });
  let seq = 0;
  const ctx = load('app.js', ['consumeInventory', 'restoreInventory', 'afmItemUnits', 'afmStockEntry', 'afmStockUseLabel'],
    { globals: { S, UNITS, uid: () => 'm' + (++seq), todayStr: () => '2026-11-30', afmRoundMoney: n => n, document: { getElementById: id => ({ 'stock-qty': { value: '2' }, 'stock-unit': { value: 'fu:bag' } })[id] || null } } });
  const item = S.inventory[0], e = ctx.afmStockEntry(item);
  assert.equal(e.base, 100);
  const act = { id: 'a1', date: '2026-11-30', type: 'Fertilizer', crop: 'Wheat', fields: [],
    inventoryUse: { itemId: 'i1', name: 'Urea', qty: e.base, unit: 'kg', unitCost: 200, enteredQty: e.entered, enteredUnit: e.unit.label, unitId: 'bag', unitFactor: e.unit.factor } };
  ctx.consumeInventory(item, e.base, act);
  assert.equal(item.qty, 200);
  assert.equal(item.moves.at(-1).qty, -100);
  assert.equal(ctx.afmStockUseLabel(act.inventoryUse), '2 bag (100 kg)');
  assert.equal(ctx.afmStockUseLabel({ qty: 5, unit: 'kg' }), '5 kg', 'older stock use shows as before');
  assert.equal(UNITS.usageOf('bag', { ...S, activities: [act] }).includes('stock use'), true);
  ctx.restoreInventory(act);
  assert.equal(item.qty, 300);
});

test('any unit can be renamed: built-ins keep their id, base units keep size 1, old stock text still resolves', () => {
  const s = fresh(); s.inventory.push({ id: 'i1', name: 'Urea', unit: 'bag', qty: 3 }, { id: 'i2', name: 'Diesel', unit: 'litre', qty: 9 });
  assert.equal(UNITS.updateUnit('bag', { name: '50 kg sack' }, s).ok, true);
  assert.equal(UNITS.getUnit('bag', s).name, '50 kg sack');
  assert.equal(UNITS.getUnit('50 kg sack', s).id, 'bag');
  assert.equal(UNITS.toBase(2, 'bag', s), 100, 'size is untouched by a rename');
  assert.equal(s.inventory[0].unit, '50 kg sack', 'stock using the old name follows the rename');
  assert.equal(UNITS.updateUnit('litre', { name: 'ltr 1' }, s).ok, true);
  assert.equal(UNITS.getUnit('litre', s).factor, 1);
  assert.equal(UNITS.updateUnit('litre', { name: 'ltr 1', factor: 3 }, s).ok, false, 'base unit size stays 1');
  assert.equal(UNITS.updateUnit('maund', { name: 'bag' }, s).ok, false, 'the old name still points at the renamed unit, so it cannot be reused');
});
test('rename rejects clashes and can be reverted; custom unit remembers its former name', () => {
  const s = fresh();
  assert.equal(UNITS.updateUnit('bag', { name: 'maund' }, s).ok, false);
  assert.equal(UNITS.updateUnit('bag', { name: '  ' }, s).ok, false);
  assert.equal(UNITS.updateUnit('bag', { name: 'sack' }, s).ok, true);
  assert.equal(UNITS.updateUnit('bag', { name: 'bag' }, s).ok, true);
  assert.deepEqual(s.unitRenames, {});
  const u = UNITS.addUnit({ name: 'trolley', type: 'weight', factor: 800 }, s).unit;
  s.inventory.push({ id: 'i3', name: 'Dung', unit: 'trolley', qty: 2 });
  assert.equal(UNITS.updateUnit(u.id, { name: 'cart' }, s).ok, true);
  assert.equal(UNITS.getUnit('trolley', s).id, u.id);
  assert.equal(s.inventory[0].unit, 'cart');
});

test('ledger entries of cost types can take item and quantity; sales, harvest, stock-use and purchase-linked entries cannot', () => {
  const ctx = load('app.js', ['afmActivityTakesLineItem'], { statements: [/const LINE_ITEM_TYPES = /] });
  const f = ctx.afmActivityTakesLineItem;
  ['Labor (Shared)', 'Expense', 'Irrigation', 'Seed', 'Fertilizer', 'Spray'].forEach(t => assert.equal(f(t, { type: t, amount: 100, unit: 'money' }), true, t));
  ['Sale', 'Harvest', 'Weather Action', 'Labor (Owner)', 'Labor (Partner)'].forEach(t => assert.equal(f(t, { type: t, amount: 100, unit: 'money' }), false, t));
  assert.equal(f('Seed', { type: 'Seed', inputPurchaseId: 'p1' }), false, 'purchase record owns the details');
  assert.equal(f('Fertilizer', { type: 'Fertilizer', inventoryUse: { itemId: 'i1' } }), false, 'stock use is costed from inventory');
  assert.equal(f('Expense', { type: 'Expense', finance: 'interest' }), true, 'expense editor unchanged');
});

test('renaming a unit updates live stock, catalogue, purchases, stock use and Khata text, but never the market quote keys', () => {
  const s = fresh();
  s.inventory.push({ id: 'i1', name: 'Urea', unit: 'bag', qty: 3, moves: [{ id: 'm1', type: 'purchase', qty: 150, enteredUnit: 'bag' }] });
  s.inputCatalog.push({ id: 'c1', baseUnit: 'bag', quoteUnit: '', units: [{ id: 'base', label: 'bag', factor: 1 }], allowedUnits: [] },
    { id: 'c2', baseUnit: 'kg', quoteUnit: 'kg', units: [{ id: 'kg', label: 'kg', factor: 1 }] });
  s.inputPurchases.push({ id: 'p1', unitLabel: 'bag', baseUnit: 'kg', marketUnit: 'bag' });
  s.activities.push({ id: 'a1', inventoryUse: { unit: 'bag', enteredUnit: 'bag' } }, { id: 'a2', inputPurchaseId: 'p1', itemUnit: 'bag', inputPurchaseDetails: { unit: 'bag' } }, { id: 'a3', itemUnit: 'bag' });
  s.khataEntries = [{ id: 'k1', mode: 'goods', unit: 'bag' }, { id: 'k2', mode: 'money', unit: 'bag' }];
  assert.equal(UNITS.updateUnit('bag', { name: 'sack' }, s).ok, true);
  assert.equal(s.inventory[0].unit, 'sack'); assert.equal(s.inventory[0].moves[0].enteredUnit, 'sack');
  assert.equal(s.inputCatalog[0].baseUnit, 'sack'); assert.equal(s.inputCatalog[0].units[0].label, 'sack');
  assert.equal(s.inputCatalog[0].quoteUnit, 'bag', 'quote key keeps its old text so market quotes still match');
  assert.equal(s.inputCatalog[1].baseUnit, 'kg', 'other units untouched');
  assert.equal(s.inputPurchases[0].unitLabel, 'sack'); assert.equal(s.inputPurchases[0].baseUnit, 'kg'); assert.equal(s.inputPurchases[0].marketUnit, 'bag');
  assert.equal(s.activities[0].inventoryUse.unit, 'sack'); assert.equal(s.activities[0].inventoryUse.enteredUnit, 'sack');
  assert.equal(s.activities[1].itemUnit, 'sack'); assert.equal(s.activities[1].inputPurchaseDetails.unit, 'sack');
  assert.equal(s.activities[2].itemUnit, 'bag', 'a free-text expense unit is not a farm unit');
  assert.equal(s.khataEntries[0].unit, 'sack'); assert.equal(s.khataEntries[1].unit, 'bag');
  assert.equal(UNITS.usageOf('bag', { ...s, activities: [{ inventoryUse: { unitId: 'bag' } }] }).includes('stock use'), true, 'still referenced by id');
});
