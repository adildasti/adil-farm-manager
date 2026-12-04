// Seed & grain-expense tests (kg, no price). They run the REAL functions from app.js, harvest-flow.js and seed-grain.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

const APP = ['afmRoundMoney','afmCurrencyLabel','afmCurrencyFractionDigits','afmSplitMoney','afmPartnerShareRows','afmClampPct','pctVal',
  'afmHasAmbiguousPartnerAssignmentForActivity','afmFieldIdsFor','afmRefKey','afmPrimaryPartnerId','afmPartnerSplitCovers',
  'afmGrossKg','afmDeductionList','afmSeedReturns','afmDeductedKg','afmNetKg','afmGrainKeyOf'];
const SG = ['sgRound','sgEntries','sgFindEntry','sgKeyOfEntry','sgHarvestActs','sgTakenKg','sgStatus','sgShortfallsFor','sgPendingSeedFor','sgAccounts','sgTotals'];
const HF = ['hfEntitle','hfEntitleInfo','hfPositions','hfPartyValues','hfNetTransfers','hfHolderOf','hfIsPartner','hfLocked','hfKgOf','hfNetKgOf','hfGrainPairBalance'];

function env(S) {
  const g = { S, HF_KG_PER_MND: 40, Map, Set,
    findCycleForActivity: a => (S.cycles || []).find(c => c.id === a.cycleId) || null,
    grainStockRows: () => [], grainRateFor: row => ({ rate: Number((S.grainRates || {})[row.key]) || 0, src: 'set by you' }),
    afmCropIdFor: a => String((a && a.cropId) || '') };
  const app = load('app.js', APP, { statements: [/const AFM_KG_PER_MAUND = /], globals: g });
  APP.forEach(n => { g[n] = app[n]; });
  const sg = load('seed-grain.js', SG, { globals: g });
  SG.forEach(n => { g[n] = sg[n]; });
  const hf = load('harvest-flow.js', HF, { globals: g });
  return Object.assign({}, g, sg, hf);
}
const plain = x => JSON.parse(JSON.stringify(x));
const act = o => Object.assign({ type: 'Harvest', unit: 'Maund', cropId: 'wheat', crop: 'Wheat', fieldIds: ['f1'], fields: ['F1'], cycleId: 'c1', ownerPct: 50 }, o);
const sac = (id, kg, extra) => act(Object.assign({ id, kg, amount: kg / 40 }, extra));
const farm = () => ({
  partners: [{ id: 'p1', name: 'P1', share: 100, assignedFields: ['f1'] }], fields: [{ id: 'f1', name: 'F1' }],
  cycles: [{ id: 'c1', crop: 'Wheat', cropId: 'wheat', fieldIds: ['f1'], fields: ['F1'], ownerPct: 50 }],
  grainRates: { 'c:c1': 2000 }, harvestDist: [], grainEntries: [], activities: [],
});
const seed = (id, kg, partyId, extra) => Object.assign({ id, kind: 'seed', cropId: 'wheat', crop: 'Wheat', cycleId: 'c1', fieldIds: ['f1'], fields: ['F1'], partnerId: partyId, kg }, extra);
const expense = (id, kg, extra) => Object.assign({ id, kind: 'expense', cropId: 'wheat', crop: 'Wheat', cycleId: 'c1', fieldIds: ['f1'], fields: ['F1'], payee: 'Thresher', kg }, extra);

test('net kg: the scale weight stays, deductions come off the heap and can never go below zero', () => {
  const e = env(farm());
  assert.equal(e.afmNetKg(sac('a', 400)), 400);
  assert.equal(e.afmNetKg(sac('a', 400, { grainDeductions: [{ entryId: 's', kg: 100 }, { entryId: 'x', kg: 20 }] })), 280);
  assert.equal(e.afmNetKg(sac('a', 50, { grainDeductions: [{ entryId: 's', kg: 80 }] })), 0);
  assert.equal(e.afmNetKg(sac('a', 400, { grainDeductions: [{ entryId: 's', kg: -5 }, { kg: 10 }] })), 400, 'broken rows are ignored');
});

test('seed is returned to its contributor, expenses come off before shares: 1000 kg, 100 kg seed, 20 kg thresher', () => {
  const S = farm();
  S.grainEntries = [seed('s1', 100, 'p1'), expense('x1', 20)];
  S.activities = [
    sac('a1', 600, { allocation: 'Owner/Home', holderId: 'owner', grainDeductions: [{ entryId: 's1', kg: 100 }, { entryId: 'x1', kg: 20 }] }),
    sac('a2', 400, { allocation: 'Partner', holderId: 'p1' })];
  const hf = env(S), it = hf.hfPositions()[0];
  assert.equal(it.totalKg, 980);
  assert.equal(it.ent.owner, 440); assert.equal(it.ent.p1, 540);
  assert.equal(it.held.owner, 480); assert.equal(it.held.p1, 500);
  assert.equal(it.parties.owner.excessKg, 40);
  // 40 kg at Rs 2,000 per 40 kg maund
  assert.deepEqual(plain(hf.hfNetTransfers([it])), [{ from: 'owner', to: 'p1', amount: 2000 }]);
});

test('without the deductions the same grain would have been split on 1000 kg (proves the deduction is what changed it)', () => {
  const S = farm();
  S.activities = [sac('a1', 600, { allocation: 'Owner/Home', holderId: 'owner' }), sac('a2', 400, { allocation: 'Partner', holderId: 'p1' })];
  const hf = env(S);
  assert.deepEqual(plain(hf.hfNetTransfers(hf.hfPositions())), [{ from: 'owner', to: 'p1', amount: 5000 }]);
});

test('a whole entry taken as seed is credited to its contributor, not lost from the pool', () => {
  const S = farm();
  S.grainEntries = [seed('s1', 400, 'p1')];
  S.activities = [sac('a1', 600, { allocation: 'Owner/Home', holderId: 'owner' }),
    sac('a2', 400, { allocation: 'Partner', holderId: 'p1', grainDeductions: [{ entryId: 's1', kg: 400 }] })];
  const it = env(S).hfPositions()[0];
  assert.equal(it.totalKg, 1000);
  assert.equal(it.held.p1, 400);
  assert.equal(it.ent.p1, 700);
});

test('taken kg are counted from the harvest entries: status, partial take and what is still owed', () => {
  const S = farm();
  S.grainEntries = [seed('s1', 100, 'p1')];
  S.activities = [sac('a1', 40, { grainDeductions: [{ entryId: 's1', kg: 40 }] }), sac('a2', 40, { grainDeductions: [{ entryId: 's1', kg: 25 }] })];
  const e = env(S);
  assert.equal(e.sgTakenKg('s1'), 65);
  assert.deepEqual(plain(e.sgStatus(S.grainEntries[0])), { taken: 65, left: 35, complete: false });
  S.activities.pop();                                    // deleting a harvest entry gives the kg back to "still to take"
  assert.equal(e.sgStatus(S.grainEntries[0]).left, 60);
});

test('seed the harvest cannot cover, agreed to be paid in money: contributor is owed the rest by everyone in their share', () => {
  const S = farm();
  S.grainEntries = [seed('s1', 100, 'p1', { settleInMoney: true })];
  S.activities = [
    sac('a1', 540, { allocation: 'Owner/Home', holderId: 'owner', grainDeductions: [] }),
    sac('a2', 460, { allocation: 'Partner', holderId: 'p1', grainDeductions: [{ entryId: 's1', kg: 60 }] })];
  const hf = env(S), it = hf.hfPositions()[0];
  // net heap 940; 40 kg of seed still owed to p1, shared 50/50: p1 entitled to 470 + 20, owner 470 - 20
  assert.equal(it.ent.p1, 550); assert.equal(it.ent.owner, 450);
  assert.equal(it.shortfalls.length, 1);
  // owner holds 540, entitled 450 -> 90 kg over; p1 holds 460 (including 60 kg seed), entitled 550
  assert.deepEqual(plain(hf.hfNetTransfers([it])), [{ from: 'owner', to: 'p1', amount: 4500 }]);
});

test('shortfall is NOT charged until it is agreed to be paid in money', () => {
  const S = farm();
  S.grainEntries = [seed('s1', 100, 'p1')];              // settleInMoney not set
  S.activities = [sac('a1', 500, { allocation: 'Owner/Home', holderId: 'owner' }), sac('a2', 440, { allocation: 'Partner', holderId: 'p1', grainDeductions: [{ entryId: 's1', kg: 60 }] })];
  const it = env(S).hfPositions()[0];
  assert.equal(it.shortfalls.length, 0);
  assert.equal(it.ent.owner, 440);                        // net heap 500 + 380 = 880, plain 50/50, nothing extra charged
});

test('seed and expenses of another crop cycle never touch this heap', () => {
  const S = farm();
  S.cycles.push({ id: 'c2', crop: 'Wheat', cropId: 'wheat', fieldIds: ['f1'], fields: ['F1'], ownerPct: 50 });
  S.grainEntries = [seed('s2', 100, 'p1', { cycleId: 'c2', settleInMoney: true })];
  S.activities = [sac('a1', 600, { allocation: 'Owner/Home', holderId: 'owner' }), sac('a2', 400, { allocation: 'Partner', holderId: 'p1' })];
  const e = env(S);
  assert.deepEqual(plain(e.sgShortfallsFor('c:c1')), []);
  assert.equal(e.sgShortfallsFor('c:c2').length, 1);
  assert.deepEqual(plain(e.hfNetTransfers(e.hfPositions())), [{ from: 'owner', to: 'p1', amount: 5000 }]);
});

test('grain account: harvested, taken for seed and expenses, left to divide', () => {
  const S = farm();
  S.grainEntries = [seed('s1', 100, 'p1'), expense('x1', 20)];
  S.activities = [sac('a1', 600, { grainDeductions: [{ entryId: 's1', kg: 100 }, { entryId: 'x1', kg: 20 }] }), sac('a2', 400)];
  const acc = env(S).sgAccounts();
  assert.equal(acc.length, 1);
  assert.deepEqual(plain({ g: acc[0].grossKg, d: acc[0].deductedKg, v: acc[0].divisibleKg, s: acc[0].seedLeftKg, x: acc[0].expenseLeftKg }), { g: 1000, d: 120, v: 880, s: 0, x: 0 });
});

test('totals keep seed and expenses apart and per party', () => {
  const S = farm();
  S.grainEntries = [seed('s1', 100, 'p1'), seed('s2', 60, 'owner'), expense('x1', 20)];
  S.activities = [sac('a1', 600, { grainDeductions: [{ entryId: 's1', kg: 100 }] })];
  const t = plain(env(S).sgTotals());
  assert.equal(t.seedKg, 160); assert.equal(t.seedTaken, 100); assert.equal(t.seedLeft, 60);
  assert.equal(t.expKg, 20); assert.equal(t.expLeft, 20);
  assert.deepEqual(t.byParty.p1, { given: 100, taken: 100, left: 0 });
});

test('grain stock credits seed returned to its contributor while tracking all harvest deductions', () => {
  const S = farm();
  S.grainEntries = [seed('s', 80, 'p1'), expense('x', 20)];
  const g = { GRAIN_HELD_OWNER: ['Owner/Home', 'Send Home Pending'], S };
  const app = load('app.js', ['afmGrossKg', 'afmDeductionList', 'afmSeedReturns', 'afmDeductedKg', 'grainBucket'], { globals: g, statements: [/const AFM_KG_PER_MAUND = /, /const GRAIN_HELD_OWNER = /] });
  const b = app.grainBucket({ amount: 10, kg: 400, allocation: 'Owner/Home', grainDeductions: [{ entryId: 's', kg: 80 }] });
  assert.equal(b.taken, 2);
  assert.equal(b.ownerHeld, 8);
  const partner = app.grainBucket({ amount: 5, kg: 200, allocation: 'Owner/Home', grainDeductions: [{ entryId: 's', kg: 80 }, { entryId: 'x', kg: 20 }] });
  assert.equal(partner.ownerHeld, 2.5);
  assert.equal(partner.partnerHeld, 2);
  assert.equal(partner.taken, 2.5);
});
