const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');
let testCurrency = 'PKR';

const ctx = load('app.js',
  ['afmDefaultSeason', 'uid', 'afmClampPct', 'afmValidAmount', 'pctVal', 'afmCurrencyLabel', 'afmCurrencyFractionDigits', 'afmRoundMoney', 'shareAmount', 'afmIsMoneyActivity', 'afmPartnerShareRows', 'afmPartnerShareAmount', 'afmSplitMoney', 'afmBalanceUndeterminedReason', 'afmBalanceFromPayerAmounts', 'afmBalanceFromPaidBy', 'afmPrimaryPartnerId', 'afmSettlementPartnerId', 'afmActivityBalanceContribution', 'afmSettlementAllocatedAmount', 'calcPartnerBalance', 'fmtRs', 'afmValidateBackup'],
  {
    statements: [/let _uidSeq = 0;/, /const AFM_ARRAY_KEYS = \[/],
    globals: { registerCustodyItems: () => [], S: { activities: [], harvestDist: [], settlements: [] }, FARM_SETTINGS: { get: () => testCurrency } },
  });

test('season follows the calendar month, not the parity of the year', () => {
  const at = (y, m, d = 15) => ctx.afmDefaultSeason(new Date(y, m, d));
  assert.equal(at(2026, 10), 'Rabi 2026');   // November 2026 (the bug returned "Kharif 2026")
  assert.equal(at(2027, 0), 'Rabi 2026');    // January belongs to the Rabi sown last October
  assert.equal(at(2027, 3), 'Kharif 2027');  // April starts Kharif
  assert.equal(at(2027, 8, 30), 'Kharif 2027');
  assert.equal(at(2027, 9, 1), 'Rabi 2027');
  assert.equal(at(2025, 5), 'Kharif 2025');  // odd and even years behave the same
  assert.equal(at(2026, 5), 'Kharif 2026');
});

test('uid() never repeats, even when called thousands of times in the same millisecond', () => {
  const seen = new Set();
  for (let i = 0; i < 50000; i++) {
    const id = ctx.uid();
    assert.ok(!seen.has(id), 'duplicate id at iteration ' + i);
    seen.add(id);
  }
});

test('percent input is clamped to 0-100 and 0 is kept as 0', () => {
  assert.equal(ctx.afmClampPct('150', 50), 100);
  assert.equal(ctx.afmClampPct('-20', 50), 0);
  assert.equal(ctx.afmClampPct('0', 50), 0);      // 0% must not turn into the 50% fallback
  assert.equal(ctx.afmClampPct('', 50), 50);
  assert.equal(ctx.afmClampPct('abc', 50), 50);
  assert.equal(ctx.afmClampPct('37.5', 50), 37.5);
});

test('amount validation rejects zero, negative and non-numeric money', () => {
  assert.equal(ctx.afmValidAmount('1500'), 1500);
  for (const bad of ['', '0', '-5', 'x', 'NaN', undefined, null]) assert.equal(ctx.afmValidAmount(bad), 0, String(bad));
});

test('currency formatting and shared amounts preserve the selected currency precision', () => {
  testCurrency='AED';
  assert.equal(ctx.fmtRs(123.456),'AED 123.46');
  const activity={amount:10.01,ownerPct:33.33,partnerPct:66.67};
  assert.equal(ctx.shareAmount(activity,'owner')+ctx.shareAmount(activity,'partner'),10.01);
  testCurrency='PKR';
  assert.equal(ctx.afmCurrencyFractionDigits(),2);
  assert.equal(ctx.fmtRs(123.45),'PKR 123.45');
});

test('owner share + partner share always equals the amount (rounding never leaks a rupee)', () => {
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < 5000; i++) {
    const amount = Math.round(rnd() * 5_000_000) + 1;
    const op = Math.round(rnd() * 10000) / 100;            // 0.00 - 100.00
    const a = { amount, ownerPct: op, partnerPct: Math.round((100 - op) * 100) / 100 };
    assert.equal(ctx.shareAmount(a, 'owner') + ctx.shareAmount(a, 'partner'), amount, JSON.stringify(a));
  }
});

test('partner balance: fronted cost, partial settlement, full settlement', () => {
  const act = (o) => Object.assign({ unit: 'money', type: 'Fertilizer', ownerPct: 50, partnerPct: 50, date: '2026-11-01', fields: ['A'] }, o);
  ctx.S = { harvestDist: [], settlements: [], activities: [act({ amount: 100000, paidBy: 'owner' })] };
  assert.equal(ctx.calcPartnerBalance(), 50000);                     // partner owes owner half
  ctx.S.settlements.push({ from: 'partner', amount: 20000 });
  assert.equal(ctx.calcPartnerBalance(), 30000);
  ctx.S.settlements.push({ from: 'partner', amount: 30000 });
  assert.equal(ctx.calcPartnerBalance(), 0);
});

test('partner balance: sale cash held by owner is owed to partner; split-paid rows are ignored', () => {
  const base = { unit: 'money', ownerPct: 50, partnerPct: 50, date: '2026-11-01', fields: ['A'] };
  ctx.S = { harvestDist: [], settlements: [], activities: [
    Object.assign({}, base, { type: 'Sale', amount: 200000, paidBy: 'owner' }),
    Object.assign({}, base, { type: 'Seed', amount: 40000, paidBy: 'split' }),
  ] };
  assert.equal(ctx.calcPartnerBalance(), -100000);                    // owner holds partner's half of the sale
});

test('two partner balances stay separate and payments reduce only the selected partner', () => {
  ctx.S = { partners:[{id:'p1',name:'A',share:60},{id:'p2',name:'B',share:40}], harvestDist:[], settlements:[], activities:[
    {id:'a1',unit:'money',type:'Fertilizer',amount:10000,ownerPct:50,partnerPct:50,paidBy:'owner',partnerIds:['p1','p2'],date:'2026-11-01'}
  ] };
  assert.equal(ctx.calcPartnerBalance('p1'),3000);
  assert.equal(ctx.calcPartnerBalance('p2'),2000);
  ctx.S.settlements.push({id:'pay-1',partnerId:'p1',from:'partner',amount:1000,allocations:[{activityId:'a1',partnerId:'p1',amount:1000}]});
  assert.equal(ctx.calcPartnerBalance('p1'),2000);
  assert.equal(ctx.calcPartnerBalance('p2'),2000);
});

test('currency label follows Settings and amounts use stable digits', () => {
  assert.equal(ctx.fmtRs(1234567.4), 'PKR 1,234,567.4');
  ctx.FARM_SETTINGS = { get: k => (k === 'currency' ? 'AED' : undefined) };
  assert.equal(ctx.fmtRs(2500), 'AED 2,500');
  assert.equal(ctx.fmtRs(NaN), 'AED 0');
  ctx.FARM_SETTINGS = { get: () => undefined };
});

test('backup validation rejects damaged or foreign files', () => {
  assert.match(ctx.afmValidateBackup(null), /not a farm backup/i);
  assert.match(ctx.afmValidateBackup({ foo: 1 }), /no fields/i);
  assert.match(ctx.afmValidateBackup({ fields: [], activities: 'oops' }), /should be a list/);
  assert.match(ctx.afmValidateBackup({ fields: [], activities: [{ id: 'a' }, null] }), /invalid record at position 2/);
  assert.match(ctx.afmValidateBackup({ fields: [], _backupVersion: 99 }), /newer version/);
  assert.equal(ctx.afmValidateBackup({ fields: [{ id: 'f1' }], activities: [{ id: 'a' }], _backupVersion: 5 }), '');
});
