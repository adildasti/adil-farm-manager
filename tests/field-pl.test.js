// Field P&L must add up to the ledger: every money entry is either on a field or on the "farm-wide & unlinked" line.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

const ctx = load('app.js', ['afmFieldPLData', 'afmFieldIdsFor', 'afmRefKey', 'afmIsMoneyActivity', 'afmCurrencyLabel', 'afmCurrencyFractionDigits', 'afmRoundMoney', 'afmSplitMoney'],
  { globals: { S: { fields: [], activities: [] }, FARM_SETTINGS: { get: () => 'PKR' } } });

let n = 0;
const money = o => Object.assign({ id: 'm' + (++n), type: 'Expense', isMoney: true, unit: 'money', amount: 1000, date: '2026-01-01' }, o);
const farm = (acres, activities) => ({ fields: Object.entries(acres).map(([id, a]) => ({ id, name: id.toUpperCase(), acres: a })), activities });
const paisa = x => Math.round(x * 100);
const data = S => { const d = ctx.afmFieldPLData(S); return { f: id => JSON.parse(JSON.stringify(d.byField.get(id))), un: JSON.parse(JSON.stringify(d.unallocated)) }; };
const ledgerNet = S => S.activities.filter(a => a.isMoney).reduce((s, a) => s + (a.type === 'Sale' ? 1 : -1) * a.amount, 0);

test('an expense and a sale on one field land on that field', () => {
  const d = data(farm({ f1: 5, f2: 5 }, [money({ id: 'e', fieldIds: ['f1'], amount: 700 }), money({ id: 's', type: 'Sale', fieldIds: ['f1'], amount: 2500 })]));
  assert.deepEqual(d.f('f1'), { rev: 2500, exp: 700 });
  assert.deepEqual(d.f('f2'), { rev: 0, exp: 0 });
  assert.equal(d.un.count, 0);
});
test('a multi-field expense is split by acres', () => {
  const d = data(farm({ f1: 3, f2: 7 }, [money({ fieldIds: ['f1', 'f2'], amount: 10000 })]));
  assert.equal(d.f('f1').exp, 3000);
  assert.equal(d.f('f2').exp, 7000);
});
test('fields with no acres recorded share equally instead of dividing by zero', () => {
  const d = data(farm({ f1: 0, f2: 0 }, [money({ fieldIds: ['f1', 'f2'], amount: 800 })]));
  assert.equal(d.f('f1').exp, 400);
  assert.equal(d.f('f2').exp, 400);
});
test('an awkward split still adds up to the paisa', () => {
  const S = farm({ f1: 1, f2: 1, f3: 1 }, [money({ fieldIds: ['f1', 'f2', 'f3'], amount: 100 })]);
  const d = data(S);
  assert.equal(paisa(d.f('f1').exp) + paisa(d.f('f2').exp) + paisa(d.f('f3').exp), 10000);
});
test('farm-wide overhead is reported on its own line instead of vanishing', () => {
  const S = farm({ f1: 5 }, [money({ id: 'ov', allocationScope: 'farm', amount: 4000 }), money({ id: 'f', fieldIds: ['f1'], amount: 1000 })]);
  const d = data(S);
  assert.equal(d.f('f1').exp, 1000);
  assert.deepEqual(d.un, { rev: 0, exp: 4000, count: 1 });
});
test('an entry with no field, or only a deleted field, is reported as unlinked', () => {
  const S = farm({ f1: 5 }, [money({ amount: 300 }), money({ fieldIds: ['gone'], amount: 200 }), money({ type: 'Sale', amount: 900 })]);
  const d = data(S);
  assert.deepEqual(d.un, { rev: 900, exp: 500, count: 3 });
  assert.deepEqual(d.f('f1'), { rev: 0, exp: 0 });
});
test('harvest quantities and other non-money rows are ignored', () => {
  const S = farm({ f1: 5 }, [{ id: 'h', type: 'Harvest', unit: 'Maund', amount: 40, fieldIds: ['f1'] }]);
  const d = data(S);
  assert.deepEqual(d.f('f1'), { rev: 0, exp: 0 });
  assert.equal(d.un.count, 0);
});
test('fields plus the unlinked line always equal the ledger net', () => {
  const S = farm({ f1: 2.5, f2: 4, f3: 6.25 }, [
    money({ fieldIds: ['f1'], amount: 1234.56 }), money({ fieldIds: ['f1', 'f2'], amount: 999.99 }), money({ fieldIds: ['f1', 'f2', 'f3'], amount: 5000.01 }),
    money({ type: 'Sale', fieldIds: ['f2', 'f3'], amount: 15000.5 }), money({ allocationScope: 'farm', amount: 777.77 }), money({ type: 'Sale', amount: 321.12 }),
    money({ fieldIds: ['deleted'], amount: 45.45 })]);
  const d = data(S);
  const net = ['f1', 'f2', 'f3'].reduce((s, id) => s + paisa(d.f(id).rev) - paisa(d.f(id).exp), 0) + paisa(d.un.rev) - paisa(d.un.exp);
  assert.equal(net, paisa(ledgerNet(S)));
});
