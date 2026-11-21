const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

function make(S, today = '2026-11-20') {
  let n = 0;
  return load('khata.js',
    ['khNameKey', 'khEnsure', 'khParty', 'khSortEntries', 'khEntriesOf', 'khSigned', 'khOpening', 'khBalance', 'khAnnualRate', 'khInterestCalc', 'khMigrateLegacy'],
    { statements: [/const khR2 = /], globals: { S, uid: () => 'id' + (++n), todayStr: () => today } });
}

test('interest: 12% simple on 100,000 for one year = 12,000', () => {
  const S = { khataParties: [{ id: 'p', name: 'Bank', openingBalance: 0, terms: { accrue: true, rate: 12, ratePeriod: 'year', interestFrom: '2025-11-20', compound: false } }],
    khataEntries: [{ id: 'e1', partyId: 'p', date: '2025-11-20', sign: -1, mode: 'money', amount: 100000 }] };
  const k = make(S);
  assert.equal(k.khInterestCalc('p', '2026-11-20').amount, 12000);
});

test('interest: a part-payment clears accrued interest first, then principal', () => {
  // As the app does it: after interest is booked, terms.interestFrom moves to that date (see khAddInterest)
  const S = { khataParties: [{ id: 'p', name: 'Bank', openingBalance: 0, terms: { accrue: true, rate: 12, ratePeriod: 'year', interestFrom: '2026-05-20', compound: false } }],
    khataEntries: [
      { id: 'e1', partyId: 'p', date: '2025-11-20', sign: -1, mode: 'money', amount: 100000 },
      { id: 'e2', partyId: 'p', date: '2026-05-20', sign: -1, mode: 'interest', amount: 6000 },   // interest booked
      { id: 'e3', partyId: 'p', date: '2026-05-20', sign: 1, mode: 'money', amount: 26000 },     // pays 6,000 interest + 20,000 principal
    ] };
  const r = make(S).khInterestCalc('p', '2026-11-20');
  assert.equal(r.principal, 80000);                       // 20,000 of the payment went to principal after clearing interest
  assert.equal(r.intOut, 0);
  assert.equal(r.amount, Math.round(80000 * 0.12 * 184 / 365));   // 184 days on the reduced principal
});

test('migration: a lender and a borrower who share a name stay two separate parties', () => {
  const S = { khataParties: [], khataEntries: [],
    loans: [{ id: 'l1', lender: 'Ali', type: 'Person', principal: 50000, rate: 0, interestType: 'zero', startDate: '2026-01-01', status: 'active' }],
    receivables: [{ id: 'r1', borrower: 'Ali', principal: 20000, rate: 0, date: '2026-02-01', status: 'active' }],
    repayments: [], receivablePayments: [] };
  const k = make(S);
  k.khMigrateLegacy();
  assert.equal(S.khataParties.length, 2);
  const bal = id => k.khBalance(id);
  const owedByMe = S.khataParties.find(p => p.type !== 'Borrower');
  const owedToMe = S.khataParties.find(p => p.type === 'Borrower');
  assert.equal(bal(owedByMe.id), -50000);
  assert.equal(bal(owedToMe.id), 20000);                  // used to net to -30,000 in one merged party
});

test('migration: flat interest with no stated tenure is accrued daily, not guessed as 12 months', () => {
  const S = { khataParties: [], khataEntries: [],
    loans: [{ id: 'l1', lender: 'Dealer', type: 'Informal', principal: 100000, rate: 10, interestType: 'flat', startDate: '2026-01-01', status: 'active' }],
    receivables: [], repayments: [], receivablePayments: [] };
  const k = make(S); k.khMigrateLegacy();
  assert.equal(S.khataEntries.filter(e => e.mode === 'interest').length, 0);
  assert.equal(S.khataParties[0].terms.accrue, true);
});

test('migration: flat interest with a stated tenure is pre-computed once', () => {
  const S = { khataParties: [], khataEntries: [],
    loans: [{ id: 'l1', lender: 'MFB', type: 'Microfinance', principal: 100000, rate: 12, interestType: 'flat', tenure: 6, startDate: '2026-01-01', status: 'active' }],
    receivables: [], repayments: [], receivablePayments: [] };
  const k = make(S); k.khMigrateLegacy();
  const i = S.khataEntries.filter(e => e.mode === 'interest');
  assert.equal(i.length, 1); assert.equal(i[0].amount, 6000);   // 100,000 x 12% x 6/12
});
