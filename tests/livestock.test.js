const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../livestock-core.js');

const TODAY = '2026-11-25';
L.setClock(() => new Date(2026, 10, 25, 12, 0, 0));
const fresh = () => ({ livestock: null });
const ok = (r, msg) => { assert.equal(r.ok, true, msg || JSON.stringify(r.errors)); return r; };
const bad = (r, re) => { assert.equal(r.ok, false, 'expected failure'); if (re) assert.match(r.errors.join(' | '), re); return r; };

function calfGroup(S) {
  return ok(L.addGroup(S, { name: 'Eid calves', classId: 'calf', species: 'cow', mode: 'sampled', openedOn: '2026-10-01' })).group;
}
function ev(S, g, type, date, extra) { return L.addEvent(S, Object.assign({ type, groupId: g.id, date }, extra)); }

test('ensure creates the livestock namespace and survives a JSON round trip', () => {
  const S = fresh(); L.ensure(S);
  assert.deepEqual(Object.keys(S.livestock).sort(), ['animals', 'events', 'groups', 'v']);
  const g = calfGroup(S); ok(ev(S, g, 'arrival', '2026-10-01', { count: 3, amount: 300000 }));
  const copy = JSON.parse(JSON.stringify(S));
  assert.equal(L.countOn(copy, g.id, TODAY), 3);
  const broken = { livestock: { groups: 'x', animals: null } }; L.ensure(broken);
  assert.ok(Array.isArray(broken.livestock.groups) && Array.isArray(broken.livestock.events));
});

test('group validation: name, class, mode, species, dates', () => {
  const S = fresh();
  bad(L.addGroup(S, { name: '', classId: 'calf' }), /name/i);
  bad(L.addGroup(S, { name: 'x', classId: 'dragon' }), /class/i);
  bad(L.addGroup(S, { name: 'x', classId: 'dairy', mode: 'headcount' }), /tracking mode/i);
  bad(L.addGroup(S, { name: 'x', classId: 'goat', species: 'cow' }), /species/i);
  bad(L.addGroup(S, { name: 'x', classId: 'goat', openedOn: '2027-03-01' }), /future/i);
  bad(L.addGroup(S, { name: 'x', classId: 'goat', openedOn: '2026-02-30' }), /not valid/i);
  ok(L.addGroup(S, { name: 'Flock A', classId: 'goat' }));
  bad(L.addGroup(S, { name: ' flock a ', classId: 'goat' }), /already/i);
});

test('group partner shares are owner-only by default, validated, and frozen per money event', () => {
  const S = fresh(); S.partners = [{ id: 'partner-1', name: 'Partner One' }];
  const g = calfGroup(S);
  assert.deepEqual(g.partnerShares, []);
  bad(L.updateGroup(S, g.id, { partnerShares: [{ partnerId: 'missing', pct: 20 }] }), /unknown partner/i);
  bad(L.updateGroup(S, g.id, { partnerShares: [{ partnerId: 'partner-1', pct: 101 }] }), /at most 100/i);
  ok(L.updateGroup(S, g.id, { partnerShares: [{ partnerId: 'partner-1', pct: 25 }] }));
  const first = ok(ev(S, g, 'arrival', '2026-10-01', { count: 2, amount: 100000 }));
  assert.deepEqual(first.event.partnerSharesSnapshot, [{ partnerId: 'partner-1', pct: 25 }]);
  ok(L.updateGroup(S, g.id, { partnerShares: [{ partnerId: 'partner-1', pct: 50 }] }));
  ok(ev(S, g, 'arrival', '2026-10-02', { count: 1, amount: 50000 }));
  const pnl = L.groupPnL(S, g.id, TODAY);
  assert.equal(pnl.allocations.realized.owner, -100000);
  assert.equal(pnl.allocations.realized.partners[0].amount, -50000);
  const edited = ok(L.updateEvent(S, first.event.id, { amount: 120000 }));
  assert.deepEqual(edited.event.partnerSharesSnapshot, [{ partnerId: 'partner-1', pct: 25 }], 'editing a historical amount preserves its recorded ownership split');
});

test('legacy livestock groups migrate to owner-only and financial plan values are validated', () => {
  const S = { livestock: { groups: [{ id: 'old', name: 'Old', classId: 'calf' }], animals: [], events: [] } };
  L.ensure(S);
  assert.deepEqual(S.livestock.groups[0].partnerShares, []);
  assert.equal(S.livestock.groups[0].financialPlan, undefined, 'migration does not invent a plan or prices');
  const g = { id: 'g', name: 'G', classId: 'calf' }; S.livestock.groups.push(g);
  bad(L.updateGroup(S, 'g', { financialPlan: { heads: 1.5, feedItems: [] } }), /heads is not a valid/i);
  ok(L.updateGroup(S, 'g', { financialPlan: { heads: 5, feedItems: [{ priceKeyId: 'input.livestock.feed.green_fodder', kgPerHeadDay: 3 }] } }));
  assert.equal(g.financialPlan.heads, 5);
  assert.equal(g.financialPlan.feedItems[0].kgPerHeadDay, 3);
});

test('sampled calf batch: counts, P&L, growth, feed conversion, break-even', () => {
  const S = fresh(), g = calfGroup(S);
  ok(ev(S, g, 'arrival', '2026-10-01', { count: 10, amount: 1000000, avgWeightKg: 150, ageDays: 240 }));
  ok(ev(S, g, 'feed', '2026-10-05', { feedItem: 'Concentrate / wanda', qtyKg: 100, amount: 12000 }));
  ok(ev(S, g, 'health', '2026-10-10', { kind: 'Vaccination', what: 'FMD vaccine', headCount: 10, amount: 3000 }));
  ok(ev(S, g, 'feed', '2026-10-20', { feedItem: 'Concentrate / wanda', qtyKg: 200, amount: 24000 }));
  ok(ev(S, g, 'weigh', '2026-10-31', { sampleN: 5, avgKg: 165, method: 'Weight tape' }));
  ok(ev(S, g, 'mortality', '2026-11-05', { count: 1, reason: 'Died' }));
  ok(ev(S, g, 'weigh', '2026-11-20', { sampleN: 5, avgKg: 180 }));
  assert.equal(L.countOn(S, g.id, TODAY), 9);

  const k = L.groupKPIs(S, g.id, TODAY);
  assert.equal(k.entered, 10); assert.equal(k.deaths, 1); assert.equal(k.mortalityPct, 10);
  assert.ok(Math.abs(k.adg.kgPerDay - 0.6) < 1e-9, 'ADG 30 kg over 50 days');
  assert.equal(k.gainKgTotal, 270);               // 30 kg x 9 head left
  assert.equal(k.fcr, 1.11);                       // 300 kg feed / 270 kg gain
  assert.equal(k.feedCostPerKgGain, 133.33);       // 36,000 / 270

  const p = L.groupPnL(S, g.id, TODAY);
  assert.equal(p.totalCost, 1039000); assert.equal(p.totalRevenue, 0); assert.equal(p.net, -1039000);
  assert.equal(p.breakEvenPerHead, 115444.44);
  assert.equal(p.breakEvenPerKg, round(115444.44 / 180));
  assert.equal(p.resultBasis, null, 'open group with no stock value has no honest result yet');

  ok(L.setStockValue(S, g.id, 140000, TODAY));
  const p2 = L.groupPnL(S, g.id, TODAY);
  assert.equal(p2.stock.value, 1260000); assert.equal(p2.netWithStock, 221000); assert.equal(p2.resultBasis, 221000);

  // sell everything, close, final result is realised only
  bad(L.closeGroup(S, g.id, TODAY), /still in this group/);
  ok(ev(S, g, 'sale', TODAY, { count: 9, amount: 1350000, avgWeightKg: 182, buyer: 'Mandi' }));
  const p3 = L.groupPnL(S, g.id, TODAY);
  assert.equal(p3.count, 0); assert.equal(p3.net, 311000); assert.equal(p3.revenue.animals, 1350000);
  ok(L.closeGroup(S, g.id, TODAY));
  bad(ev(S, g, 'feed', TODAY, { feedItem: 'Silage' }), /closed/);
  ok(L.reopenGroup(S, g.id));
});
function round(n) { return Math.round(n * 100) / 100; }

test('head count can never go negative and dates are checked', () => {
  const S = fresh(), g = calfGroup(S);
  ok(ev(S, g, 'arrival', '2026-10-01', { count: 4, amount: 400000 }));
  bad(ev(S, g, 'sale', '2026-10-10', { count: 5, amount: 1 }), /not enough animals/i);
  bad(ev(S, g, 'sale', '2026-09-20', { count: 1, amount: 1 }), /before the group opened/i);
  bad(ev(S, g, 'sale', '2027-02-01', { count: 1, amount: 1 }), /future/i);
  bad(ev(S, g, 'mortality', '2026-10-02', { count: 1 }), /what happened/i);
  ok(ev(S, g, 'sale', '2026-10-10', { count: 4, amount: 500000 }));
  bad(ev(S, g, 'mortality', '2026-10-11', { count: 1, reason: 'Died' }), /not enough/i);
  // an earlier-dated sale cannot be back-filled so that a later sale lacks animals
  bad(ev(S, g, 'sale', '2026-10-05', { count: 1, amount: 1 }), /not enough/i);
});

test('weights and milk are sanity-checked per class', () => {
  const S = fresh(), g = calfGroup(S);
  ok(ev(S, g, 'arrival', '2026-10-01', { count: 2, amount: 1 }));
  bad(ev(S, g, 'weigh', '2026-10-05', { sampleN: 2, avgKg: 1800 }), /looks wrong/);
  bad(ev(S, g, 'weigh', '2026-10-05', { sampleN: 2, avgKg: 0 }), /looks wrong|required/);
  bad(ev(S, g, 'milk', '2026-10-05', { am: 3 }), /cannot be recorded/);
});

test('individual dairy herd: animals, breeding, due date, birth, lactation, milk', () => {
  const S = fresh();
  const g = ok(L.addGroup(S, { name: 'Milkers', classId: 'dairy', species: 'buffalo', openedOn: '2026-01-01' })).group;
  assert.equal(g.mode, 'individual');
  bad(ev(S, g, 'arrival', '2026-01-01', { count: 1, amount: 1 }), /cannot be recorded/);
  const b1 = ok(L.addAnimal(S, { groupId: g.id, tag: 'B1', sex: 'F', entryType: 'existing', entryDate: '2026-01-01', ageDays: 1500, amount: 400000 })).animal;
  const b2 = ok(L.addAnimal(S, { groupId: g.id, tag: 'B2', sex: 'F', entryType: 'purchase', entryDate: '2026-03-01', birthDate: '2023-05-01', amount: 350000, avgWeightKg: 480 })).animal;
  bad(L.addAnimal(S, { groupId: g.id, tag: 'b1', sex: 'F', entryDate: '2026-03-01', amount: 1 }), /already has this tag/);
  bad(L.addAnimal(S, { groupId: g.id, tag: 'B3', sex: 'F', entryDate: '2026-03-01' }), /purchase price/);
  assert.equal(L.countOn(S, g.id, TODAY), 2);
  assert.equal(b1.birthDate, L.addDays('2026-01-01', -1500)); assert.equal(b1.birthDateEstimated, true);

  // breeding and pregnancy
  bad(ev(S, g, 'pregcheck', '2026-03-15', { animalId: b1.id, result: 'Pregnant' }), /breeding/i);
  ok(ev(S, g, 'breed', '2026-01-15', { animalId: b1.id, method: 'Natural' }));
  ok(ev(S, g, 'pregcheck', '2026-03-15', { animalId: b1.id, result: 'Pregnant', method: 'Vet' }));
  const r = L.reproStatus(S, b1.id, TODAY);
  assert.equal(r.pregnancy.status, 'confirmed');
  assert.equal(r.pregnancy.expectedDue, L.addDays('2026-01-15', 310), 'midpoint kept for compatibility');
  assert.equal(r.pregnancy.expectedDueStart, L.addDays('2026-01-15', 305));
  assert.equal(r.pregnancy.expectedDueEnd, L.addDays('2026-01-15', 318));
  assert.equal(r.pregnancy.daysToDue, L.diffDays(TODAY, r.pregnancy.expectedDue));
  const alerts = L.groupAlerts(S, g.id, TODAY);
  assert.ok(alerts.some(a => a.code === 'due-window' && a.animalId === b1.id), 'uses buffalo date window rather than a false single-date overdue alert');

  // birth creates the calf as an animal with a mother link
  bad(ev(S, g, 'birth', '2026-11-22', { animalId: b1.id, alive: 1, females: 1, males: 1 }), /cannot exceed/);
  const birth = ok(ev(S, g, 'birth', '2026-11-22', { animalId: b1.id, alive: 1, females: 1, males: 0, avgBirthKg: 38 }));
  assert.equal(birth.created.length, 1);
  const calf = birth.created[0];
  assert.equal(calf.damId, b1.id); assert.equal(calf.sex, 'F'); assert.equal(calf.tag, 'B1-1'); assert.equal(calf.birthDate, '2026-11-22');
  assert.equal(L.countOn(S, g.id, TODAY), 3);
  const r2 = L.reproStatus(S, b1.id, TODAY);
  assert.deepEqual(r2.lactation, { state: 'lactating', dim: 3 });
  assert.equal(r2.pregnancy, null, 'pregnancy resolves after the birth');
  const ph = L.phasesFor(S, g.id, calf.id, TODAY);
  assert.equal(ph.find(p => p.kind === 'age').id, 'newborn');
  assert.equal(L.animalWeightSeries(S, calf.id, TODAY)[0].kg, 38);

  // milk rules
  ok(ev(S, g, 'milk', '2026-11-23', { animalId: b1.id, am: 6, pm: 5 }));
  bad(ev(S, g, 'milk', '2026-11-23', { animalId: b1.id, am: 1 }), /already recorded/);
  bad(ev(S, g, 'milk', '2026-11-23', { am: 9 }), /one style per day|already/);
  bad(ev(S, g, 'milk', '2026-11-24', { animalId: b1.id, am: 50 }), /looks wrong/);
  ok(ev(S, g, 'milk', '2026-11-24', { animalId: b1.id, am: 5.5, pm: 4.5 }));
  const s = L.animalSummary(S, b1.id, TODAY);
  assert.equal(s.milk.lastLitres, 10); assert.equal(s.milk.totalLitres, 21); assert.equal(s.milk.avg7, 10.5);
  assert.equal(L.groupKPIs(S, g.id, TODAY).milk.avgLitresPerAnimalDay, 10.5);

  // shared costs split across animals present that day; milk sales follow litres
  ok(ev(S, g, 'feed', '2026-11-24', { feedItem: 'Green fodder', qtyKg: 90, amount: 3000 }));
  ok(ev(S, g, 'productsale', '2026-11-24', { product: 'milk', qty: 21, unit: 'L', amount: 2100 }));
  const pl1 = L.animalPnL(S, b1.id, TODAY), pl2 = L.animalPnL(S, b2.id, TODAY);
  assert.equal(pl1.sharedCosts, 1000); assert.equal(pl2.sharedCosts, 1000);
  assert.equal(pl1.milkShare, 2100); assert.equal(pl2.milkShare, 0);
  assert.equal(pl2.purchase, 350000);

  // selling an individual animal updates its status and the head count
  const sale = ok(ev(S, g, 'sale', '2026-11-24', { animalId: b2.id, amount: 380000, buyer: 'Dealer' }));
  assert.equal(L.getAnimal(S, b2.id).status, 'sold'); assert.equal(L.getAnimal(S, b2.id).exitDate, '2026-11-24');
  assert.equal(L.countOn(S, g.id, TODAY), 2);
  bad(ev(S, g, 'sale', TODAY, { animalId: b2.id, amount: 1 }), /no longer in the group|left the farm/);
  bad(ev(S, g, 'weigh', TODAY, { animalId: b2.id, avgKg: 500 }), /no longer|left the farm/);
  assert.equal(L.animalPnL(S, b2.id, TODAY).net, 29000, 'sale 380000 less cost 350000 and 1000 of shared feed');

  // active animals always match the event-derived count
  assert.equal(L.activeAnimals(S, g.id).length, L.countOn(S, g.id, TODAY));
  // deleting the sale brings the animal back
  ok(L.deleteEvent(S, sale.event.id));
  assert.equal(L.getAnimal(S, b2.id).status, 'active'); assert.equal(L.countOn(S, g.id, TODAY), 3);
});

test('poultry headcount flock: eggs, lay rate, cost per egg, age phase', () => {
  const S = fresh();
  const g = ok(L.addGroup(S, { name: 'Desi layers', classId: 'poultry', species: 'desi', openedOn: '2026-09-01' })).group;
  assert.equal(g.mode, 'headcount');
  ok(ev(S, g, 'arrival', '2026-09-01', { count: 100, amount: 50000, ageDays: 0 }));
  ok(ev(S, g, 'mortality', '2026-09-10', { count: 5, reason: 'Died', signs: 'Weak, off feed' }));
  bad(ev(S, g, 'eggs', '2026-11-01', { collected: 120 }), /more eggs than birds/i);
  bad(ev(S, g, 'eggs', '2026-11-01', { collected: 10, broken: 11 }), /broken/i);
  ok(ev(S, g, 'eggs', '2026-11-10', { collected: 60, broken: 2 }));
  ok(ev(S, g, 'eggs', '2026-11-11', { collected: 62, broken: 0 }));
  bad(ev(S, g, 'eggs', '2026-11-11', { collected: 1 }), /already recorded/);
  ok(ev(S, g, 'feed', '2026-11-10', { feedItem: 'Bagged feed', qtyKg: 20, amount: 1000 }));
  const k = L.groupKPIs(S, g.id, TODAY);
  assert.equal(k.mortalityPct, 5);
  assert.equal(k.eggs.total, 122); assert.equal(k.eggs.saleable, 120);
  assert.equal(k.eggs.layRatePct, round(122 / 190 * 100));
  assert.equal(k.eggs.runningCostPerEgg, round(1000 / 120));
  assert.equal(L.phasesFor(S, g.id, null, TODAY).find(p => p.kind === 'age').id, 'growing');
  assert.equal(L.phasesFor(S, g.id, null, TODAY).some(p => p.kind === 'arrival'), false);
});

test('feed and health records without a cost are counted, not silently zero', () => {
  const S = fresh(), g = calfGroup(S);
  ok(ev(S, g, 'arrival', '2026-10-01', { count: 2, amount: 200000 }));
  ok(ev(S, g, 'feed', '2026-10-02', { feedItem: 'Green fodder', qtyKg: 50 }));
  ok(ev(S, g, 'health', '2026-10-03', { kind: 'Examination', what: 'Routine check', headCount: 2 }));
  const p = L.groupPnL(S, g.id, TODAY);
  assert.equal(p.missingCostRecords, 2); assert.equal(p.totalCost, 200000);
  bad(ev(S, g, 'cost', '2026-10-03', { category: 'labour' }), /required/);
  bad(ev(S, g, 'sale', '2026-10-04', { count: 1 }), /required/);
});

test('moving an animal writes a balanced pair and rebuilds its group', () => {
  const S = fresh();
  const g1 = ok(L.addGroup(S, { name: 'Milkers', classId: 'dairy', species: 'cow', openedOn: '2026-01-01' })).group;
  const g2 = ok(L.addGroup(S, { name: 'Heifers', classId: 'calf', species: 'cow', mode: 'individual', openedOn: '2026-01-01' })).group;
  const a = ok(L.addAnimal(S, { groupId: g1.id, tag: 'C1', sex: 'F', entryType: 'existing', entryDate: '2026-02-01', amount: 0 })).animal;
  bad(L.transferAnimal(S, { groupId: g1.id, toGroupId: g1.id, animalId: a.id, date: TODAY }), /different group/);
  const t = ok(L.transferAnimal(S, { groupId: g1.id, toGroupId: g2.id, animalId: a.id, date: '2026-10-01', value: 120000 }));
  assert.equal(L.getAnimal(S, a.id).groupId, g2.id);
  assert.equal(L.countOn(S, g1.id, TODAY), 0); assert.equal(L.countOn(S, g2.id, TODAY), 1);
  assert.equal(L.groupPnL(S, g1.id, TODAY).revenue.transferOut, 120000);
  assert.equal(L.groupPnL(S, g2.id, TODAY).costs.transferIn, 120000);
  // deleting one side removes both and puts the animal back
  ok(L.deleteEvent(S, t.events[1].id));
  assert.equal(L.getAnimal(S, a.id).groupId, g1.id); assert.equal(S.livestock.events.filter(e => e.pairId).length, 0);
  const goats = ok(L.addGroup(S, { name: 'Goats', classId: 'goat', species: 'goat', openedOn: '2026-01-01' })).group;
  bad(L.transferAnimal(S, { groupId: g1.id, toGroupId: goats.id, animalId: a.id, date: TODAY, value: 0 }), /same species/i);
  assert.equal(L.getAnimal(S, a.id).groupId, g1.id, 'a rejected cross-species move leaves the animal in its original group');
});

test('goat dry-off is recorded and group ages become unknown after ambiguous cohort removals', () => {
  const S = fresh();
  const goats = ok(L.addGroup(S, { name: 'Does', classId: 'goat', species: 'goat', openedOn: '2026-01-01' })).group;
  const doe = ok(L.addAnimal(S, { groupId: goats.id, tag: 'G1', sex: 'F', entryType: 'existing', entryDate: '2026-01-01', amount: 0 })).animal;
  ok(ev(S, goats, 'birth', '2026-10-01', { animalId: doe.id, alive: 1, females: 1, males: 0 }));
  ok(ev(S, goats, 'dryoff', '2026-11-01', { animalId: doe.id, reason: 'Planned rest' }));
  assert.equal(L.reproStatus(S, doe.id, TODAY).lactation.state, 'dry');

  const batch = calfGroup(S);
  ok(ev(S, batch, 'arrival', '2026-10-01', { count: 4, amount: 400000, ageDays: 120 }));
  ok(ev(S, batch, 'arrival', '2026-10-10', { count: 4, amount: 400000, ageDays: 300 }));
  ok(ev(S, batch, 'mortality', '2026-11-01', { count: 1, reason: 'Died' }));
  assert.equal(L.groupAvgAgeDays(S, batch.id, TODAY), null);
  const phases = L.phasesFor(S, batch.id, null, TODAY);
  assert.ok(phases.some(p => p.kind === 'age-unknown' && /cannot be estimated/.test(p.name)));
});

test('seller claim checks require a source and preserve observed evidence without creating a money flow', () => {
  const S = fresh(), g = calfGroup(S);
  ok(ev(S, g, 'arrival', '2026-10-01', { count: 2, amount: 100000 }));
  bad(ev(S, g, 'purchasecheck', '2026-10-02', { ageClaim: '8 months' }), /seller/i);
  const check = ok(ev(S, g, 'purchasecheck', '2026-10-02', { seller: 'Local mandi', ageClaim: '8 months', ageCheck: 'Milk teeth', claimedWeightKg: 90, weighedKg: 83, weighMethod: 'Weight tape', sourceRisk: 'Keep apart pending local check' }));
  assert.equal(check.event.weighedKg, 83);
  assert.equal(L.groupPnL(S, g.id, TODAY).totalCost, 100000, 'seller check does not duplicate purchase value');
});

test('deleting records keeps animals, counts and history consistent', () => {
  const S = fresh(), g = calfGroup(S);
  const arr = ok(ev(S, g, 'arrival', '2026-10-01', { count: 3, amount: 300000 }));
  ok(ev(S, g, 'sale', '2026-10-20', { count: 3, amount: 360000 }));
  bad(L.deleteEvent(S, arr.event.id), /later sales/);
  assert.equal(L.countOn(S, g.id, TODAY), 0, 'failed delete changed nothing');

  const gi = ok(L.addGroup(S, { name: 'Goats', classId: 'goat', species: 'goat', openedOn: '2026-10-01' })).group;
  const a = ok(L.addAnimal(S, { groupId: gi.id, tag: 'G1', sex: 'F', entryType: 'purchase', entryDate: '2026-10-01', amount: 50000 })).animal;
  const w = ok(ev(S, gi, 'weigh', '2026-10-10', { animalId: a.id, avgKg: 32 }));
  bad(L.deleteEvent(S, a.entryEventId), /other records/);
  ok(L.deleteEvent(S, w.event.id));
  ok(L.deleteEvent(S, a.entryEventId));
  assert.equal(L.getAnimal(S, a.id), null); assert.equal(L.countOn(S, gi.id, TODAY), 0);
  ok(L.deleteGroup(S, gi.id));
  bad(L.deleteGroup(S, g.id), /has records/);
});

test('editing a record validates, and a rejected edit changes nothing', () => {
  const S = fresh(), g = calfGroup(S);
  ok(ev(S, g, 'arrival', '2026-10-01', { count: 5, amount: 500000 }));
  const f = ok(ev(S, g, 'feed', '2026-10-05', { feedItem: 'Silage', qtyKg: 100, amount: 5000 }));
  ok(L.updateEvent(S, f.event.id, { amount: 6500, qtyKg: 110 }));
  assert.equal(L.getEvent(S, f.event.id).amount, 6500); assert.equal(L.getEvent(S, f.event.id).qtyKg, 110);
  assert.equal(L.getEvent(S, f.event.id).id, f.event.id, 'id preserved');
  const sale = ok(ev(S, g, 'sale', '2026-10-20', { count: 2, amount: 200000 }));
  bad(L.updateEvent(S, sale.event.id, { count: 9 }), /not enough/i);
  assert.equal(L.getEvent(S, sale.event.id).count, 2, 'failed edit left the record alone');
  assert.equal(L.countOn(S, g.id, TODAY), 3);
  ok(L.updateEvent(S, sale.event.id, { count: 3, amount: 310000 }));
  assert.equal(L.countOn(S, g.id, TODAY), 2);
  bad(L.updateEvent(S, f.event.id, { date: '2026-09-01' }), /before the group opened/);
  assert.equal(L.getEvent(S, f.event.id).date, '2026-10-05');
});

test('alerts: withdrawal period, stale weighing, target date; none for closed groups', () => {
  const S = fresh(), g = calfGroup(S);
  ok(L.updateGroup(S, g.id, { targetSaleDate: '2026-12-10' }));
  ok(ev(S, g, 'arrival', '2026-10-01', { count: 2, amount: 1 }));
  bad(ev(S, g, 'health', '2026-11-20', { kind: 'Treatment', what: 'Antibiotic', withdrawalUntil: '2026-11-10' }), /before the treatment/);
  ok(ev(S, g, 'health', '2026-11-20', { kind: 'Treatment', what: 'Antibiotic course', dose: 'As per vet', vet: 'Dr Tariq', withdrawalUntil: '2026-11-30', headCount: 2 }));
  const codes = L.groupAlerts(S, g.id, TODAY).map(a => a.code).sort();
  assert.deepEqual(codes, ['stale-weigh', 'target-near', 'withdrawal']);
  assert.equal(L.groupAlerts(S, g.id, '2026-12-05').some(a => a.code === 'withdrawal'), false);
  ok(ev(S, g, 'sale', TODAY, { count: 2, amount: 5 })); ok(L.closeGroup(S, g.id, TODAY));
  assert.deepEqual(L.groupAlerts(S, g.id, TODAY), []);
});

test('class templates are consistent', () => {
  Object.values(L.CLASSES).forEach(c => {
    assert.ok(c.modes.includes(c.defaultMode), c.id + ' default mode allowed');
    assert.ok(c.events.every(t => t === 'transfer' || L.EVENT_TYPES[t]), c.id + ' event types exist');
    for (let i = 1; i < c.agePhases.length; i++) assert.equal(c.agePhases[i].from, c.agePhases[i - 1].to + 1, c.id + ' phases are contiguous');
    assert.equal(c.agePhases[c.agePhases.length - 1].to, null);
  });
  const S = fresh();
  const g = ok(L.addGroup(S, { name: 'P', classId: 'poultry', species: 'layer' })).group;
  assert.ok(L.allowedTypes(g).includes('eggs') && !L.allowedTypes(g).includes('milk') && !L.allowedTypes(g).includes('breed'));
  const gi = ok(L.addGroup(S, { name: 'M', classId: 'dairy', species: 'cow' })).group;
  assert.ok(L.allowedTypes(gi).includes('milk') && L.allowedTypes(gi).includes('dryoff') && !L.allowedTypes(gi).includes('arrival'));
});

test('farm summary adds up active groups', () => {
  const S = fresh(), g = calfGroup(S);
  ok(ev(S, g, 'arrival', '2026-10-01', { count: 4, amount: 400000 }));
  ok(ev(S, g, 'feed', '2026-10-02', { feedItem: 'Silage', amount: 10000 }));
  const f = L.farmSummary(S, TODAY);
  assert.deepEqual(f, { activeGroups: 1, closedGroups: 0, head: 4, totalCost: 410000, net: -410000 });
});
