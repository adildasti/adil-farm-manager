// Partner balance and settlement regression tests. They run the REAL functions from app.js.
// Sign convention everywhere: positive = the partner owes You, negative = You owe the partner.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

const ctx = load('app.js', [
  'uid', 'afmClampPct', 'pctVal', 'afmRefKey', 'afmFieldIdsFor', 'afmCropIdFor', 'afmCurrencyLabel', 'afmCurrencyFractionDigits', 'afmRoundMoney', 'afmSplitMoney', 'shareAmount',
  'afmIsMoneyActivity', 'afmHasAmbiguousPartnerAssignmentForActivity', 'afmPartnerShareRows', 'afmPartnerShareAmount', 'afmSettlementPartnerId',
  'afmBalanceUndeterminedReason', 'afmBalanceFromPayerAmounts', 'afmBalanceFromPaidBy', 'afmActivityBalanceContribution',
  'afmSettlementAllocatedAmount', 'calcPartnerBalance', 'afmAllocatedToActivity', 'afmSettlementItemsForPartner', 'afmPlanSettlementAllocations', 'afmCollectIntegrityIssues',
  'afmSeasonDateRange', 'afmActivitiesForSeason', 'activityBelongsToCycle', 'getCycleSettlementPositions',
], { statements: [/let _uidSeq = 0;/, /const AFM_ARRAY_KEYS = \[/], globals: { S: { partners: [], activities: [], settlements: [] }, hfGrainPairBalance: () => 0, FARM_SETTINGS: { get: () => 'PKR' } } });

const P = (id, share) => ({ id, name: id.toUpperCase(), share });
const farm = (...partners) => ({ partners: partners.length ? partners : [P('p1', 100)], activities: [], settlements: [], fields: [], crops: [], cycles: [] });
let n = 0;
const exp = o => Object.assign({ id: 'a' + (++n), type: 'Expense', isMoney: true, unit: 'money', amount: 10000, ownerPct: 50, partnerPct: 50, date: '2026-01-01' }, o);
const sale = o => exp(Object.assign({ type: 'Sale' }, o));
const snap = rows => ({ payerContributionsSnapshotV1: true, payerContributions: rows });
const owner = amount => ({ type: 'owner', amount });
const partner = (partnerId, amount) => ({ type: 'partner', partnerId, amount });
const bal = (a, pid, S) => ctx.afmActivityBalanceContribution(a, pid, S);
const paisa = x => Math.round(x * 100);

// ---------------------------------------------------------------- branch 1: payer amounts recorded on the entry
test('payer amounts: You paid the whole bill, the partner owes their 50%', () => {
  assert.equal(bal(exp(snap([owner(10000)])), 'p1', farm()), 5000);
});
test('payer amounts: the partner paid the whole bill, You owe the partner 50% back', () => {
  assert.equal(bal(exp(snap([partner('p1', 10000)])), 'p1', farm()), -5000);
});
test('payer amounts: split payment 6000 You / 4000 partner leaves the partner owing 1000', () => {
  assert.equal(bal(exp(snap([owner(6000), partner('p1', 4000)])), 'p1', farm()), 1000);
});
test('payer amounts: sale cash collected by You is owed to the partner', () => {
  assert.equal(bal(sale(snap([owner(10000)])), 'p1', farm()), -5000);
});
test('payer amounts: sale cash collected by the partner is owed to You', () => {
  assert.equal(bal(sale(snap([partner('p1', 10000)])), 'p1', farm()), 5000);
});
test('payer amounts with two partners: each partner is measured against their own share and the total adds up', () => {
  const S = farm(P('p1', 60), P('p2', 40));
  const a = exp(snap([owner(10000)]));
  assert.equal(bal(a, 'p1', S), 3000);
  assert.equal(bal(a, 'p2', S), 2000);
  assert.equal(bal(a, undefined, S), 5000);
});
test('payer amounts with two partners: one partner fronting the bill is owed by everyone else', () => {
  const S = farm(P('p1', 60), P('p2', 40));
  const a = exp(snap([partner('p2', 10000)]));
  assert.equal(bal(a, 'p1', S), 3000);
  assert.equal(bal(a, 'p2', S), -8000);
});

// ---------------------------------------------------------------- branch 2: older entries that only say who paid
test('legacy paidBy owner: the partner owes their share of an expense', () => {
  assert.equal(bal(exp({ paidBy: 'owner' }), 'p1', farm()), 5000);
});
test('legacy paidBy owner on a sale: You hold the cash, so the partner is owed their share', () => {
  assert.equal(bal(sale({ paidBy: 'owner' }), 'p1', farm()), -5000);
});
test('legacy paidBy partner (named): You owe that partner Your share', () => {
  assert.equal(bal(exp({ paidBy: 'partner', paidByPartnerId: 'p1' }), 'p1', farm()), -5000);
});
test('legacy paidBy partner (named): another partner\'s balance is untouched', () => {
  const S = farm(P('p1', 60), P('p2', 40));
  assert.equal(bal(exp({ paidBy: 'partner', paidByPartnerId: 'p1' }), 'p2', S), 0);
});
test('legacy paidBy partner (unnamed), one partner: You owe them Your share', () => {
  assert.equal(bal(exp({ paidBy: 'partner' }), 'p1', farm()), -5000);
});
test('legacy paidBy partner (unnamed), two partners: Your share is spread by their percentages and adds up exactly', () => {
  const S = farm(P('p1', 60), P('p2', 40));
  const a = exp({ paidBy: 'partner' });
  assert.equal(bal(a, 'p1', S), -3000);
  assert.equal(bal(a, 'p2', S), -2000);
  assert.equal(bal(a, undefined, S), -5000);
});
test('legacy entry with no paidBy is not part of any balance', () => {
  assert.equal(bal(exp({}), 'p1', farm()), 0);
});
test('labour paid only by the partner side: the partner carries the whole amount', () => {
  assert.equal(bal(exp({ paidBy: 'owner', ownerPct: 0, partnerPct: 100, laborPartnerOnly: true }), 'p1', farm()), 10000);
});
test('labour paid only by You: the partner owes nothing', () => {
  assert.equal(bal(exp({ paidBy: 'owner', ownerPct: 100, partnerPct: 0, laborOwnerOnly: true }), 'p1', farm()), 0);
});

// ---------------------------------------------------------------- split payment without payer amounts
test('a split payment with no payer amounts is not guessed: it contributes 0 and says why', () => {
  const a = exp({ paidBy: 'split' });
  assert.equal(bal(a, 'p1', farm()), 0);
  assert.match(ctx.afmBalanceUndeterminedReason(a), /split payment has no payer amounts/);
});
test('a split payment WITH payer amounts is fully determined', () => {
  const a = exp(Object.assign({ paidBy: 'split' }, snap([owner(7000), partner('p1', 3000)])));
  assert.equal(ctx.afmBalanceUndeterminedReason(a), '');
  assert.equal(bal(a, 'p1', farm()), 2000);
});
test('non-money rows and zero amounts never count', () => {
  assert.equal(bal({ id: 'h', type: 'Harvest', unit: 'Maund', amount: 40, paidBy: 'owner' }, 'p1', farm()), 0);
  assert.equal(bal(exp({ amount: 0, paidBy: 'owner' }), 'p1', farm()), 0);
  assert.equal(ctx.afmBalanceUndeterminedReason(exp({ amount: 0, paidBy: 'split' })), '');
});
test('the integrity check lists every split payment that was left out of the balances', () => {
  const S = farm(); S.activities = [exp({ id: 'bad', paidBy: 'split' }), exp({ id: 'good', paidBy: 'owner' })];
  const issues = Array.from(ctx.afmCollectIntegrityIssues(S));
  assert.ok(issues.some(i => /Activity bad: split payment has no payer amounts/.test(i)), issues.join(' | '));
  assert.ok(!issues.some(i => /Activity good/.test(i)));
});

// ---------------------------------------------------------------- one rounding policy for money
test('afmSplitMoney: 100 between three equal parties is 33.34 / 33.33 / 33.33 and adds up', () => {
  assert.deepEqual(Array.from(ctx.afmSplitMoney(100, [1, 1, 1])), [33.34, 33.33, 33.33]);
});
test('afmSplitMoney: a single paisa goes to one party, not lost and not duplicated', () => {
  assert.deepEqual(Array.from(ctx.afmSplitMoney(0.01, [1, 1])), [0.01, 0]);
});
test('afmSplitMoney: zero or missing weights give zeros instead of NaN', () => {
  assert.deepEqual(Array.from(ctx.afmSplitMoney(500, [0, 0])), [0, 0]);
  assert.deepEqual(Array.from(ctx.afmSplitMoney(500, [])), []);
});
test('afmSplitMoney: the parts always add up to the amount to the paisa (random bills and weights)', () => {
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 500; i++) {
    const amount = Math.round(rnd() * 5000000) / 100, k = 1 + Math.floor(rnd() * 5);
    const w = Array.from({ length: k }, () => 1 + Math.floor(rnd() * 100));
    const parts = Array.from(ctx.afmSplitMoney(amount, w));
    assert.equal(parts.reduce((s, x) => s + paisa(x), 0), paisa(amount), `amount ${amount} weights ${w}`);
  }
});
test('You plus three partners always add up to the bill, even when it does not divide evenly', () => {
  const S = farm(P('p1', 1), P('p2', 1), P('p3', 1));
  const a = exp({ amount: 1000.01, ownerPct: 40, partnerPct: 60 });
  const total = paisa(ctx.shareAmount(a, 'owner')) + ['p1', 'p2', 'p3'].reduce((s, id) => s + paisa(ctx.afmPartnerShareAmount(a, id, S)), 0);
  assert.equal(total, paisa(1000.01));
});
test('partner shares add up to the bill for many awkward amounts and splits', () => {
  const S = farm(P('p1', 50), P('p2', 30), P('p3', 20));
  for (const amount of [0.07, 1, 99.99, 333.33, 1000.01, 12345.67, 7777777.77]) {
    for (const ownerPct of [0, 33.33, 50, 66.67, 90]) {
      const a = exp({ amount, ownerPct, partnerPct: 100 - ownerPct });
      const sum = paisa(ctx.shareAmount(a, 'owner')) + ['p1', 'p2', 'p3'].reduce((s, id) => s + paisa(ctx.afmPartnerShareAmount(a, id, S)), 0);
      assert.equal(sum, paisa(amount), `amount ${amount} owner ${ownerPct}%`);
    }
  }
});

// ---------------------------------------------------------------- settlement items and payment allocation
test('open items: an expense You paid shows what is still owed and its status', () => {
  const S = farm(); S.activities = [exp({ id: 'e1', paidBy: 'owner', date: '2026-01-01' })];
  const rows = Array.from(ctx.afmSettlementItemsForPartner('p1', undefined, S));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].remainingAmount, 5000);
  assert.equal(rows[0].settlementStatus, 'open');
  assert.equal(rows[0].settlementFrom, 'partner');
});
test('a part-payment marks the item partial and only the rest stays open', () => {
  const S = farm(); S.activities = [exp({ id: 'e1', paidBy: 'owner' })];
  S.settlements = [{ id: 's1', from: 'partner', partnerId: 'p1', amount: 2000, allocations: [{ activityId: 'e1', partnerId: 'p1', amount: 2000 }] }];
  const [row] = Array.from(ctx.afmSettlementItemsForPartner('p1', undefined, S));
  assert.equal(row.settledAmount, 2000);
  assert.equal(row.remainingAmount, 3000);
  assert.equal(row.settlementStatus, 'partial');
});
test('a full payment marks the item settled', () => {
  const S = farm(); S.activities = [exp({ id: 'e1', paidBy: 'owner' })];
  S.settlements = [{ id: 's1', from: 'partner', partnerId: 'p1', amount: 5000, allocations: [{ activityId: 'e1', partnerId: 'p1', amount: 5000 }] }];
  assert.equal(Array.from(ctx.afmSettlementItemsForPartner('p1', undefined, S))[0].settlementStatus, 'settled');
});
test('payments in the other direction do not settle an item', () => {
  const S = farm(); S.activities = [exp({ id: 'e1', paidBy: 'owner' })];
  S.settlements = [{ id: 's1', from: 'owner', partnerId: 'p1', amount: 5000, allocations: [{ activityId: 'e1', partnerId: 'p1', amount: 5000 }] }];
  assert.equal(Array.from(ctx.afmSettlementItemsForPartner('p1', undefined, S))[0].settledAmount, 0);
});
test('a payment is applied to the oldest item first, then the next', () => {
  const S = farm(); S.activities = [exp({ id: 'new', paidBy: 'owner', date: '2026-03-01' }), exp({ id: 'old', paidBy: 'owner', date: '2026-01-01' })];
  const plan = JSON.parse(JSON.stringify(ctx.afmPlanSettlementAllocations('p1', 'partner', 7000, undefined, S)));
  assert.deepEqual(plan.allocations.map(a => [a.activityId, a.amount]), [['old', 5000], ['new', 2000]]);
  assert.equal(plan.unallocatedAmount, 0);
});

test('a bank payment offsets the partner balance while retaining its item allocation', () => {
  const S = farm();
  S.activities = [exp({ id: 'e1', paidBy: 'partner', paidByPartnerId: 'p1' })];
  S.settlements = [{
    id: 'bank-settlement', partnerId: 'p1', from: 'owner', amount: 3000,
    allocations: [{ activityId: 'e1', partnerId: 'p1', amount: 1000 }],
    balanceOffsetAmount: 2000, balanceOffsetPartnerId: 'p1', unallocatedAmount: 0
  }];
  ctx.S = S;
  assert.equal(ctx.calcPartnerBalance('p1'), -2000);
});

test('integrity check counts balance offsets and accepts non-activity settlement allocations', () => {
  const S = farm();
  S.activities = [exp({ id: 'e1', paidBy: 'owner' })];
  S.partnerAdjustments = [{ id: 'c1', partnerId: 'p1', amount: 100, date: '2026-01-01' }];
  S.settlements = [
    { id: 'with-offset', partnerId: 'p1', from: 'owner', amount: 100,
      allocations: [{ activityId: 'e1', partnerId: 'p1', amount: 40 }],
      balanceOffsetAmount: 60, unallocatedAmount: 0 },
    { id: 'adjustment-allocation', partnerId: 'p1', from: 'partner', amount: 100,
      allocations: [{ adjustmentId: 'c1', partnerId: 'p1', amount: 100 }],
      balanceOffsetAmount: 0, unallocatedAmount: 0 }
  ];
  const issues = Array.from(ctx.afmCollectIntegrityIssues(S));
  assert.ok(!issues.some(issue => /Settlement (with-offset|adjustment-allocation):/.test(issue)), issues.join(' | '));
});
test('a payment bigger than everything owed keeps the excess visibly unallocated', () => {
  const S = farm(); S.activities = [exp({ id: 'e1', paidBy: 'owner' })];
  const plan = JSON.parse(JSON.stringify(ctx.afmPlanSettlementAllocations('p1', 'partner', 6500.5, undefined, S)));
  assert.deepEqual(plan.allocations.map(a => a.amount), [5000]);
  assert.equal(plan.unallocatedAmount, 1500.5);
});
test('a split payment with no payer amounts is never offered for settlement', () => {
  const S = farm(); S.activities = [exp({ id: 'e1', paidBy: 'split' })];
  assert.equal(Array.from(ctx.afmSettlementItemsForPartner('p1', undefined, S)).length, 0);
  const plan = JSON.parse(JSON.stringify(ctx.afmPlanSettlementAllocations('p1', 'partner', 1000, undefined, S)));
  assert.equal(plan.allocations.length, 0);
  assert.equal(plan.unallocatedAmount, 1000);
});

test('crop-cycle report calculates actual payable after payer amounts and allocated settlements', () => {
  const S = farm();
  const cycle = {id:'rice-cycle'};
  S.cycles = [cycle];
  const expense = exp(Object.assign({id:'cycle-expense', cycleId:cycle.id, amount:100000, paidBy:'split'},
    snap([owner(70000), partner('p1', 30000)])));
  const harvestSale = sale(Object.assign({id:'cycle-sale', cycleId:cycle.id, amount:200000, paidBy:'owner'},
    snap([owner(200000)])));
  S.activities = [expense, harvestSale];
  ctx.S = S;

  const [position] = Array.from(ctx.getCycleSettlementPositions(cycle));
  assert.equal(position.balance, -80000);
  assert.equal(position.transactionCount, 2);

  S.settlements = [{id:'s-cycle-sale', partnerId:'p1', from:'owner', amount:40000,
    allocations:[{activityId:harvestSale.id, partnerId:'p1', amount:40000}]}];
  const [afterPayment] = Array.from(ctx.getCycleSettlementPositions(cycle));
  assert.equal(afterPayment.balance, -40000);
  assert.equal(afterPayment.settledAmount, 40000);
});

test('balance-level closeout offsets reconcile corrections without changing the archived source records', () => {
  const S = farm();
  S.partnerAdjustments = [{ id: 'c1', partnerId: 'p1', amount: 800, note: 'Missed bill' }];
  S.settlements = [{ id: 's1', partnerId: 'p1', from: 'partner', amount: 800, balanceOffsetAmount: 800, allocations: [] }];
  ctx.S = S;
  assert.equal(ctx.calcPartnerBalance('p1'), 0);
  assert.equal(S.partnerAdjustments[0].amount, 800);
  assert.equal(ctx.afmSettlementAllocatedAmount(S.settlements[0], 'p1', S), 800);
});

test('balance-level closeout offsets preserve the owner-owes-partner sign', () => {
  const S = farm();
  S.partnerAdjustments = [{ id: 'c2', partnerId: 'p1', amount: -1250 }];
  S.settlements = [{ id: 's2', partnerId: 'p1', from: 'owner', amount: 1250, balanceOffsetAmount: 1250, allocations: [] }];
  ctx.S = S;
  assert.equal(ctx.calcPartnerBalance('p1'), 0);
});

test('direct partner transfers apply equal and opposite balance effects without changing the farm total', () => {
  const S = farm(P('p1', 50), P('p2', 50));
  S.partnerAdjustments = [{id:'a1',partnerId:'p1',amount:1000},{id:'a2',partnerId:'p2',amount:-1000}];
  S.settlements = [{id:'s1',partnerId:'p1',from:'partner',amount:400,allocations:[],partnerTransfer:{
    fromId:'p1',toId:'p2',balanceEffects:{p1:-400,p2:400},
  }}];
  ctx.S = S;
  assert.equal(ctx.calcPartnerBalance('p1'), 600);
  assert.equal(ctx.calcPartnerBalance('p2'), -600);
  assert.equal(ctx.calcPartnerBalance(), 0);
  assert.equal(ctx.afmSettlementAllocatedAmount(S.settlements[0], 'p1', S), 0);
  assert.deepEqual(Array.from(ctx.afmCollectIntegrityIssues(S)), []);
});

test('reversed partner transfers no longer affect either balance', () => {
  const S = farm(P('p1', 50), P('p2', 50));
  S.partnerAdjustments = [{id:'a1',partnerId:'p1',amount:1000},{id:'a2',partnerId:'p2',amount:-1000}];
  S.settlements = [
    {id:'s1',partnerId:'p1',from:'partner',amount:400,allocations:[],reversedBy:'s2',partnerTransfer:{balanceEffects:{p1:-400,p2:400}}},
    {id:'s2',partnerId:'p1',from:'partner',amount:400,allocations:[],reversalOf:'s1',partnerTransfer:{balanceEffects:{}}},
  ];
  ctx.S = S;
  assert.equal(ctx.calcPartnerBalance('p1'), 1000);
  assert.equal(ctx.calcPartnerBalance('p2'), -1000);
  assert.equal(ctx.calcPartnerBalance(), 0);
});

test('integrity checks validate both parties in a direct partner transfer', () => {
  const S = farm(P('p1', 50), P('p2', 50));
  S.settlements = [{id:'s1',partnerId:'p1',amount:100,partnerTransfer:{fromId:'p1',toId:'missing',balanceEffects:{}}}];
  assert.ok(Array.from(ctx.afmCollectIntegrityIssues(S)).some(issue => issue.includes('partner transfer party not found "missing"')));
});

test('season activity filtering uses the selected Rabi window instead of all-time totals', () => {
  const rows = [
    {id:'before',date:'2026-09-30'},
    {id:'start',date:'2026-10-01'},
    {id:'end',date:'2027-03-31'},
    {id:'after',date:'2027-04-01'},
  ];
  assert.deepEqual(Array.from(ctx.afmActivitiesForSeason(rows, 'Rabi 2026')).map(row => row.id), ['start','end']);
});

test('owner-contributed grain seed is valid and negative yield reference rates are flagged', () => {
  const S = farm();
  S.grainEntries = [{id:'owner-seed',kind:'seed',partnerId:'owner',kg:40}];
  assert.ok(!Array.from(ctx.afmCollectIntegrityIssues(S)).some(issue => /grainEntries owner-seed: linked partner not found/.test(issue)));
  S.harvestDist = [{id:'bad-rate',mainYield:{agreedPrice:-1},byproducts:[]}];
  assert.ok(Array.from(ctx.afmCollectIntegrityIssues(S)).some(issue => /Yield distribution bad-rate: main yield rate is negative/.test(issue)));
});

test('grain harvest settlements and their estimated lot rates never affect money balances', () => {
  const S = farm();
  S.partnerAdjustments = [{id:'money',partnerId:'p1',amount:500}];
  S.settlements = [{id:'grain',partnerId:'p1',from:'partner',amount:0,allocations:[],harvestTransfer:{lotId:'L1',kg:100,rate:9000},
    partnerTransfer:{fromId:'p1',toId:'owner',balanceEffects:{p1:-500}}}];
  ctx.S = S;
  assert.equal(ctx.calcPartnerBalance('p1'), 500);
  assert.ok(!Array.from(ctx.afmCollectIntegrityIssues(S)).some(issue => /invalid partner transfer amount/.test(issue)));
});

test('legacy harvest-rate allocations no longer mark PKR transactions settled', () => {
  const S = farm();
  S.activities = [exp({id:'cash-expense',paidBy:'owner'})];
  S.settlements = [{id:'old-grain-settlement',partnerId:'p1',from:'partner',amount:5000,
    allocations:[{activityId:'cash-expense',partnerId:'p1',amount:5000}],
    harvestTransfer:{lotId:'L1',kg:40,rate:5000}}];
  ctx.S = S;
  assert.equal(ctx.calcPartnerBalance('p1'), 5000);
  const [item] = Array.from(ctx.afmSettlementItemsForPartner('p1', undefined, S));
  assert.equal(item.remainingAmount, 5000);
  assert.equal(item.settlementStatus, 'open');
});
