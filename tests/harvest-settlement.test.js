// Settlement-math regression tests: they run the REAL functions from app.js and harvest-flow.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./helpers');
// only load app.js helpers that exist, so these tests can also be run against an older checkout to prove they catch the bug
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const hfSrc = fs.readFileSync(path.join(__dirname, '..', 'harvest-flow.js'), 'utf8');
const has = (src, names) => names.filter(n => new RegExp('function\\s+' + n + '\\s*\\(').test(src));
const have = names => has(appSrc, names);
const haveHf = names => has(hfSrc, names);

const APP = ['afmRoundMoney','afmCurrencyLabel','afmCurrencyFractionDigits','afmSplitMoney','afmPartnerShareRows','afmClampPct','pctVal','afmHasAmbiguousPartnerAssignmentForActivity','afmFieldIdsFor','afmRefKey','afmPrimaryPartnerId','afmPartnerSplitCovers','afmGrossKg','afmDeductionList','afmSeedReturns','afmDeductedKg','afmNetKg','afmGrainKeyOf'];
function env(S) {
  const g = { S, HF_KG_PER_MND: 40, Map, Set,
    findCycleForActivity: a => (S.cycles || []).find(c => c.id === a.cycleId) || null,
    grainStockRows: () => [], grainRateFor: row => ({ rate: Number((S.grainRates || {})[row.key]) || 0, src: 'set by you' }),
    afmCropIdFor: a => String((a && a.cropId) || '') };
  const app = load('app.js', have(APP), { statements: [/const AFM_KG_PER_MAUND = /], globals: g });
  Object.assign(g, Object.fromEntries(have(APP).map(n => [n, app[n]])));
  return load('harvest-flow.js', haveHf(['hfEntitle','hfEntitleInfo','hfPositions','hfPartyValues','hfNetTransfers','hfNetKgTransfers','hfHolderOf','hfIsPartner','hfLocked','hfKgOf','hfNetKgOf','hfGrainPairBalance']), { globals: g });
}
const plain = x => JSON.parse(JSON.stringify(x));   // sandbox objects live in another realm
const act = o => Object.assign({ type: 'Harvest', unit: 'Maund', cropId: 'wheat', crop: 'Wheat', fieldIds: ['f1'], fields: ['F1'], cycleId: 'c1', ownerPct: 50 }, o);
const farm = () => ({
  partners: [{ id: 'p1', name: 'P1', share: 100, assignedFields: ['f1'] }], fields: [{ id: 'f1', name: 'F1' }],
  cycles: [{ id: 'c1', crop: 'Wheat', cropId: 'wheat', fieldIds: ['f1'], fields: ['F1'], ownerPct: 50 }, { id: 'c0', crop: 'Wheat', cropId: 'wheat', fieldIds: ['f1'], fields: ['F1'], ownerPct: 50 }],
  grainRates: { 'c:c1': 2000 }, harvestDist: [], activities: []
});
const split = (S, ownerKg, partnerKg) => { S.activities = [
  act({ id: 'a1', kg: ownerKg, amount: ownerKg / 40, allocation: 'Owner/Home', holderId: 'owner' }),
  act({ id: 'a2', kg: partnerKg, amount: partnerKg / 40, allocation: 'Partner', holderId: 'p1' })]; };

test('grain position: owner holds 600 of 1000 kg on a 50/50 crop owes the partner 100 kg = Rs 5,000', () => {
  const S = farm(); split(S, 600, 400); const hf = env(S); const it = hf.hfPositions();
  assert.deepEqual(plain(hf.hfNetTransfers(it)), [{ from: 'owner', to: 'p1', amount: 5000 }]);
  assert.equal(hf.hfGrainPairBalance('p1'), -5000);
});

test('a Partner Split from an OLD cycle must not zero this cycle\'s grain settlement', () => {
  const S = farm(); split(S, 800, 200);
  S.harvestDist = [{ id: 'd1', offsetBalance: true, cropId: 'wheat', fieldIds: ['f1'], fields: ['F1'], cycleId: 'c0', date: '2025-05-01' }];
  const hf = env(S); const it = hf.hfPositions();
  assert.equal(it[0].covered, false);
  assert.deepEqual(plain(hf.hfNetTransfers(it)), [{ from: 'owner', to: 'p1', amount: 15000 }]);
});

test('a Partner Split for the SAME cycle still covers it (no double counting)', () => {
  const S = farm(); split(S, 800, 200);
  S.harvestDist = [{ id: 'd1', offsetBalance: true, cropId: 'wheat', fieldIds: ['f1'], fields: ['F1'], cycleId: 'c1', date: '2026-05-01' }];
  const hf = env(S); const it = hf.hfPositions();
  assert.equal(it[0].covered, true);
  assert.deepEqual(plain(hf.hfNetTransfers(it)), []);
});

test('unresolved partner assignment is not valued (it used to give the whole crop to the owner and flip who owes whom)', () => {
  const S = farm(); S.partners[0].unresolvedAssignedFieldNames = ['F1']; split(S, 600, 400);
  const hf = env(S); const it = hf.hfPositions();
  assert.equal(it[0].unresolved, true);
  assert.deepEqual(plain(hf.hfNetTransfers(it)), []);
  assert.equal(hf.hfGrainPairBalance('p1'), 0);
});

test('blank/null ownerPct on a harvest row means "not set" (50%), not 0%', () => {
  const hf = env(farm());
  for (const v of [null, '', undefined]) assert.deepEqual(JSON.parse(JSON.stringify(hf.hfEntitle(act({ ownerPct: v })))), { owner: 50, p1: 50 });
  assert.deepEqual(JSON.parse(JSON.stringify(hf.hfEntitle(act({ ownerPct: 0 })))), { owner: 0, p1: 100 }, 'a real 0% stays 0');
});

test('lot split: taker owes the undelivered fixed kg, and positions net to zero', () => {
  const S = farm(); S.activities = [act({ id: 'a1', kg: 1000, amount: 25, allocation: 'Owner/Home', holderId: 'owner', lotId: 'L1' })];
  S.harvestLots = [{ id: 'L1', name: 'Lot', takerId: 'owner', rate: 2000, totalKg: 1000, fixed: [{ partyId: 'p1', kg: 300, deliveredKg: 100 }] }];
  const hf = env(S); const it = hf.hfPositions().find(x => x.kind === 'lot');
  assert.equal(it.parties.owner.excessKg + it.parties.p1.excessKg, 0);
  assert.deepEqual(plain(hf.hfNetTransfers([it])), [{ from: 'owner', to: 'p1', amount: 10000 }]);   // (300-100)/40*2000
});

test('kg grain settlements stay separate and do not net different crop lots together', () => {
  const hf = env(farm());
  const items = [
    {key:'wheat-1', label:'Wheat', parties:{owner:{excessKg:-100},p1:{excessKg:100}}},
    {key:'rice-1', label:'Rice', parties:{owner:{excessKg:100},p1:{excessKg:-100}}},
  ];
  assert.deepEqual(plain(hf.hfNetKgTransfers(items)), [
    {key:'wheat-1',label:'Wheat',from:'p1',to:'owner',kg:100},
    {key:'rice-1',label:'Rice',from:'owner',to:'p1',kg:100},
  ]);
});

// ---- sales ---------------------------------------------------------------------------------------------
const SALE_APP = [...APP, 'afmIsMoneyActivity','afmActivityBalanceContribution','afmBalanceUndeterminedReason','afmBalanceFromPayerAmounts','afmBalanceFromPaidBy','afmPartnerShareAmount','shareAmount','afmRoundMoney','afmSettlementPartnerId','afmAllocatedToActivity','afmSettlementItemsForPartner','afmSettlementAllocatedAmount','afmPlanSettlementAllocations'];
function saleEnv() {
  let n = 0;
  const S = { partners: [{ id: 'p1', name: 'P1', share: 100, assignedFields: ['f1'] }], fields: [{ id: 'f1', name: 'F1' }], crops: [], cycles: [],
    activities: [{ id: 'h1', type: 'Harvest', unit: 'Maund', amount: 25, kg: 1000, crop: 'Wheat', fieldIds: ['f1'], fields: ['F1'], ownerPct: 50, allocation: 'Unassigned' }],
    harvestSales: [], khataEntries: [], settlements: [], harvestSacLogs: [], cottonPickings: [] };
  const g = { S, Map, Set, uid: () => 'id' + (++n), round1: x => x, fmtRs: x => x, HF_KG_PER_MND: 40, afmCropIdFor: () => '', inferCycleId: () => '',
    syncCycleFromActivity() {}, khFindOrCreateParty: () => ({ id: 'k1' }), afmCurrencyFractionDigits: () => 0, _hfAm: null };
  const app = load('app.js', have(SALE_APP), { statements: [/const AFM_KG_PER_MAUND = /], globals: g });
  Object.assign(g, Object.fromEntries(have(SALE_APP).map(k => [k, app[k]])));
  const hf = load('harvest-flow.js', ['hfSaleApply','hfSaleRevert','hfActMap','hfMirror','hfIsPartner','hfSaleKhata','hfSaleTransfers'], { globals: g });
  return { S, app, hf };
}
const mkSale = o => Object.assign({ id: 's1', date: '2026-05-10', crop: 'Wheat', actIds: ['h1'], netKg: 1000, cutKg: 0, rate: 2000, amount: 50000, received: 50000, receivedBy: 'owner', buyer: '',
  shares: [{ partyId: 'owner', pct: 50 }, { partyId: 'p1', pct: 50 }] }, o);

test('editing a sale keeps its Sale activity id, so a settlement already paid stays settled', () => {
  const { S, app, hf } = saleEnv();
  const sale = mkSale(); hf.hfSaleApply(sale); S.harvestSales.push(sale);
  const plan = app.afmPlanSettlementAllocations('p1', 'owner', 25000, '', S);
  S.settlements.push({ id: 'pay1', partnerId: 'p1', from: 'owner', amount: 25000, allocations: plan.allocations, unallocatedAmount: plan.unallocatedAmount });
  assert.equal(app.afmSettlementItemsForPartner('p1')[0].remainingAmount, 0);
  // the same sequence hsaleSave runs on an edit (here: only the date changes)
  const oldId = sale.saleActivityId;
  hf.hfSaleRevert(sale);
  const edited = mkSale({ date: '2026-05-11', saleActivityId: oldId }); hf.hfSaleApply(edited); S.harvestSales.unshift(edited);
  assert.equal(edited.saleActivityId, oldId);
  const items = app.afmSettlementItemsForPartner('p1');
  assert.equal(items.length, 1);
  assert.equal(items[0].remainingAmount, 0, 'the 25,000 payment must still be matched to the sale');
});

test('sale shares that are 0.04% off are absorbed so the balance and "who owes whom" show the same rupees', () => {
  const { S, app, hf } = saleEnv();
  const ctx = load('harvest-flow.js', ['hsaleShares'], { globals: { _hsale: { mode: 'pct', parties: [{ id: 'owner', name: 'You' }, { id: 'p1', name: 'P1' }] },
    _v: id => ({ 'hsale-s-0': '50.04', 'hsale-s-1': '50' })[id] || '', round1: x => x, Math } });
  const sh = ctx.hsaleShares({ netKg: 1000 });
  assert.ok(!sh.error);
  assert.ok(Math.abs(sh.rows.reduce((n, r) => n + r.pct, 0) - 100) < 1e-9, 'shares must add to exactly 100');
  const sale = mkSale({ rate: 80000, amount: 2000000, received: 2000000, shares: sh.rows.map(r => ({ partyId: r.partyId, pct: r.pct })) });
  hf.hfSaleApply(sale); S.harvestSales.push(sale);
  const act = S.activities.find(a => a.type === 'Sale');
  assert.equal(-app.afmActivityBalanceContribution(act, 'p1'), hf.hfSaleTransfers()[0].amount);
});

test('buyer-kept deduction lowers what the buyer owes and is stated on the Khata and ledger entries', () => {
  const { S, hf } = saleEnv();
  const sale = mkSale({ buyer: 'Arhti Ali', rate: 2000, deductions: 1500, amount: 48500, received: 0 });   // goods 50,000 - 1,500
  hf.hfSaleApply(sale);
  const goods = S.khataEntries.find(e => e.mode === 'goods');
  assert.equal(goods.amount, 48500);
  assert.match(goods.note, /kept by buyer/);
  assert.match(S.activities.find(a => a.type === 'Sale').note, /kept by buyer/);
});

// ---------------------------------------------------------------- one rounding policy (paisa, not whole rupees)
function hfMoneyEnv(S) {
  const g = { S, HF_KG_PER_MND: 40, Map, Set };
  const app = load('app.js', ['afmRoundMoney', 'afmCurrencyLabel', 'afmCurrencyFractionDigits', 'afmSplitMoney'], { globals: g });
  Object.assign(g, { afmRoundMoney: app.afmRoundMoney, afmCurrencyFractionDigits: app.afmCurrencyFractionDigits, afmSplitMoney: app.afmSplitMoney });
  return load('harvest-flow.js', ['hfNetTransfers', 'hfSaleTransfers'], { globals: g });
}
const paisa = x => Math.round(x * 100);

test('who-owes-whom keeps the paisa instead of rounding to whole rupees', () => {
  const hf = hfMoneyEnv({});
  const out = plain(hf.hfNetTransfers([{ parties: { owner: { value: 100.25 }, p1: { value: -100.25 } } }]));
  assert.deepEqual(out, [{ from: 'owner', to: 'p1', amount: 100.25 }]);
});

test('netting three parties conserves every paisa (what is paid out equals what is received)', () => {
  const hf = hfMoneyEnv({});
  const out = plain(hf.hfNetTransfers([{ parties: { owner: { value: 300.1 }, p1: { value: -100.03 }, p2: { value: -200.07 } } }]));
  assert.equal(out.reduce((s, t) => s + paisa(t.amount), 0), paisa(300.1));
  assert.deepEqual(out.map(t => [t.from, t.to, t.amount]).sort(), [['owner', 'p1', 100.03], ['owner', 'p2', 200.07]]);
});

test('a sale split three ways: the shares owed to the other parties plus the collector\'s own share equal the sale', () => {
  const S = { harvestSales: [{ id: 's1', amount: 1000.01, receivedBy: 'owner', shares: [
    { partyId: 'owner', pct: 33.3334 }, { partyId: 'p1', pct: 33.3333 }, { partyId: 'p2', pct: 33.3333 }] }] };
  const hf = hfMoneyEnv(S);
  const rows = plain(hf.hfSaleTransfers());
  const ownerOwn = paisa(1000.01) - rows.reduce((s, r) => s + paisa(r.amount), 0);
  assert.equal(rows.length, 2);
  assert.ok(ownerOwn > 33333 && ownerOwn <= 33334, 'the collector keeps the rest, not a rounding leftover: ' + ownerOwn);
  assert.ok(rows.every(r => r.from === 'owner'));
});

test('sale transfers are not rounded to whole rupees', () => {
  const S = { harvestSales: [{ id: 's1', amount: 1001, receivedBy: 'owner', shares: [{ partyId: 'owner', pct: 50 }, { partyId: 'p1', pct: 50 }] }] };
  assert.equal(plain(hfMoneyEnv(S).hfSaleTransfers())[0].amount, 500.5);   // whole-rupee rounding made this 501
});
