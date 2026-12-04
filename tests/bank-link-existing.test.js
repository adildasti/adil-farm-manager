const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');
const realData = require('./fixtures/real-data-patterns');

const FUNCTIONS = ['bankCanViewPrivateFinance','bankEnsure','bankMoney','bankAccount','bankTransaction','bankTransactionBase','bankSaveTransaction',
  'bankInvalidateReconciliations','bankRenderDashboardBalance','bankUnlinkTransaction','bankDeleteTransaction',
  'bankSyncLinkedKhataEntry','bankDetachLinkedKhataEntry','bankSyncLinkedSettlement','bankDetachLinkedSettlement',
  'bankDetachLinkedActivity','bankDetachLinkedInputPurchase','bankOpenAddActivity',
  'bankEligibleActivities','bankEligibleKhataEntries','bankEligibleSettlements','bankExistingRows','bankExistingSelector',
  'bankOpeningDate','bankBeforeOpeningError','bankDayDiff','bankDuplicateCandidates','bankFormDuplicateValues','bankRefreshDuplicateHint','bankOnExistingChosen'];

function makeBank(S, fields = {}, { confirmAnswer = true } = {}) {
  let n = 0;
  const confirms = [];
  const nodes = {
    'bank-tx-amount':{value:''}, 'bank-tx-date':{value:'2026-12-03'}, 'bank-tx-description':{value:''},
    'bank-tx-error':{textContent:''}, 'bank-tx-kind':{value:'expense'}, 'bank-tx-account':{value:'acc-main'},
    'bank-tx-category':{value:'khata'}, 'bank-tx-dup-hint':{textContent:''}, 'bank-tx-new-link':{style:{}},
    'page-khata':{classList:{contains:()=>false}}, ...fields,
  };
  const ctx = load('bank-statement.js', FUNCTIONS, {statements:[/const BANK_PAYABLE_ACTIVITY_TYPES/], globals:{
    S, document:{getElementById:id => nodes[id] || null, querySelectorAll:() => []},
    uid:() => `new${++n}`, todayStr:() => '2026-12-03', esc:v => String(v),
    afmIsMoneyActivity:a => a.unit === 'money', fmtRs:v => `Rs ${v}`, fmtDate:v => v,
    save(){}, closeGenericModal(){}, bankSelectAccount(){}, bankRenderPage(){}, renderLedger(){}, renderDashIfActive(){}, renderSettlementPage(){},
    recordAuditTrail(){}, toast(){}, confirm:message => { confirms.push(message); return confirmAnswer; },
  }});
  return {ctx, nodes, confirms};
}
const fill = (nodes, values) => Object.entries(values).forEach(([id, value]) => { nodes[id] = {...(nodes[id] || {}), value}; });

test('REGRESSION double entry: an existing Rs 135,000 Khata payment is linked, not duplicated', () => {
  const S = realData();
  const {ctx, nodes} = makeBank(S);
  fill(nodes, {'bank-tx-amount':'135000', 'bank-tx-existing':'k135'});
  const khataBefore = S.khataEntries.length;
  ctx.bankSaveTransaction('');
  assert.equal(S.khataEntries.length, khataBefore, 'no second Khata entry may be created');
  const tx = S.bankTransactions.find(t => t.linkId === 'k135');
  assert.ok(tx, 'a bank row was added');
  assert.equal(tx.linkType, 'khata'); assert.equal(tx.linkMode, 'existing');
  assert.equal(tx.accountId, 'acc-main'); assert.equal(tx.kind, 'expense'); assert.equal(tx.amount, 135000);
  const entry = S.khataEntries.find(e => e.id === 'k135');
  assert.equal(entry.bankTransactionId, tx.id); assert.equal(entry.bankAccountId, 'acc-main');
  assert.equal(S.bankTransactions.filter(t => t.amount === 135000).length, 1);
});

test('both 3 December payments link to their own accounts and balances move once', () => {
  const S = realData();
  const {ctx, nodes} = makeBank(S);
  fill(nodes, {'bank-tx-amount':'135000', 'bank-tx-existing':'k135', 'bank-tx-account':'acc-main'});
  ctx.bankSaveTransaction('');
  fill(nodes, {'bank-tx-amount':'62000', 'bank-tx-existing':'k62', 'bank-tx-account':'acc-wife'});
  ctx.bankSaveTransaction('');
  const out = id => S.bankTransactions.filter(t => t.accountId === id && t.kind === 'expense').reduce((a, t) => a + t.amount, 0);
  assert.equal(out('acc-main'), 135000);
  assert.equal(out('acc-wife'), 62000);
  assert.equal(S.khataEntries.length, 4);
  assert.equal(S.khataEntries.find(e => e.id === 'k62').bankAccountId, 'acc-wife');
});

test('linking keeps the Khata and bank rows in sync, and unlinking restores the entry', () => {
  const S = realData();
  const {ctx, nodes} = makeBank(S);
  fill(nodes, {'bank-tx-amount':'900', 'bank-tx-date':'2026-12-03', 'bank-tx-existing':'k900', 'bank-tx-account':'acc-cash'});
  ctx.bankSaveTransaction('');
  const tx = S.bankTransactions.find(t => t.linkId === 'k900');
  assert.equal(tx.date, '2026-12-03', 'a bank date one day after the Khata entry is allowed');
  const entry = S.khataEntries.find(e => e.id === 'k900');
  entry.amount = 950;
  assert.equal(ctx.bankSyncLinkedKhataEntry(entry), true);
  assert.equal(tx.amount, 950);
  ctx.bankUnlinkTransaction(tx.id);
  assert.equal(entry.bankTransactionId, undefined);
  assert.equal(S.khataEntries.length, 4, 'unlinking never deletes the Khata entry');
});

test('linking refuses wrong amount, wrong date, wrong direction, waivers and already-linked entries', () => {
  const S = realData();
  const {ctx, nodes} = makeBank(S);
  const attempt = values => { fill(nodes, {'bank-tx-amount':'135000','bank-tx-date':'2026-12-03','bank-tx-kind':'expense','bank-tx-existing':'k135','bank-tx-error':{textContent:''}, ...values}); nodes['bank-tx-error'].textContent = ''; ctx.bankSaveTransaction(''); return nodes['bank-tx-error'].textContent; };
  assert.match(attempt({'bank-tx-amount':'134999'}), /exact Khata amount/);
  assert.match(attempt({'bank-tx-date':'2026-12-05'}), /within one day/);
  assert.match(attempt({'bank-tx-kind':'income'}), /already linked|not a money entry|no longer exists/);
  assert.match(attempt({'bank-tx-existing':'kwaive','bank-tx-amount':'4000'}), /not a money entry|no longer exists/);
  assert.equal(S.bankTransactions.length, 2, 'nothing was saved by the refused attempts');
  assert.equal(attempt({}), '');
  assert.match(attempt({}), /already linked/);
});

test('the eligible lists exclude waivers, linked entries, grain transfers and the wrong direction', () => {
  const S = realData();
  const {ctx} = makeBank(S);
  assert.deepEqual([...ctx.bankEligibleKhataEntries('expense')].map(r => r.id).sort(), ['k135','k62','k900']);
  assert.deepEqual([...ctx.bankEligibleKhataEntries('income')], []);
  assert.deepEqual([...ctx.bankEligibleSettlements('income')].map(r => r.id), ['s-in']);
  assert.deepEqual([...ctx.bankEligibleSettlements('expense')].map(r => r.id), ['s-out']);
});

test('an existing partner settlement is linked to a bank row without creating a second settlement', () => {
  const S = realData();
  const {ctx, nodes} = makeBank(S);
  fill(nodes, {'bank-tx-kind':'income','bank-tx-category':'partner','bank-tx-amount':'55800','bank-tx-date':'2026-12-03','bank-tx-existing':'s-in','bank-tx-account':'acc-cash'});
  ctx.bankSaveTransaction('');
  assert.match(nodes['bank-tx-error'].textContent, /within one day/, 'a settlement more than one day away is refused');
  assert.equal(S.bankTransactions.length, 2);
  fill(nodes, {'bank-tx-date':'2026-12-02','bank-tx-error':{textContent:''}});
  ctx.bankSaveTransaction('');
  assert.equal(S.settlements.length, 3);
  const tx = S.bankTransactions.find(t => t.linkId === 's-in');
  assert.equal(tx.date, '2026-12-02', 'a bank date one day after the settlement is allowed');
  assert.equal(tx.linkMode, 'existing'); assert.equal(tx.kind, 'income'); assert.equal(tx.partnerId, 'p1');
  const settlement = S.settlements.find(s => s.id === 's-in');
  assert.equal(settlement.bankTransactionId, tx.id);
  assert.equal(ctx.bankSyncLinkedSettlement(settlement), true);
  ctx.bankDeleteTransaction(tx.id);
  assert.equal(S.settlements.length, 3, 'deleting the bank row keeps a linked (not created) settlement');
  assert.equal(settlement.bankTransactionId, undefined);
});

test('creating a new Khata entry that matches an existing one asks first and can be cancelled', () => {
  const S = realData();
  const {ctx, nodes, confirms} = makeBank(S, {}, {confirmAnswer:false});
  fill(nodes, {'bank-tx-amount':'135000','bank-tx-khata-party':'party-bore','bank-tx-existing':''});
  ctx.bankSaveTransaction('');
  assert.equal(confirms.length, 1);
  assert.match(confirms[0], /Bore contractor/);
  assert.equal(S.khataEntries.length, 4);
  assert.equal(S.bankTransactions.length, 2);
});

test('the duplicate warning is quiet for a different party, a different amount or a distant date', () => {
  const S = realData();
  const {ctx, nodes} = makeBank(S);
  fill(nodes, {'bank-tx-amount':'135000','bank-tx-khata-party':'party-bore'});
  ctx.bankRefreshDuplicateHint();
  assert.match(nodes['bank-tx-dup-hint'].textContent, /already looks recorded/);
  fill(nodes, {'bank-tx-khata-party':'party-solar'}); ctx.bankRefreshDuplicateHint();
  assert.equal(nodes['bank-tx-dup-hint'].textContent, '');
  fill(nodes, {'bank-tx-khata-party':'party-bore','bank-tx-amount':'135001'}); ctx.bankRefreshDuplicateHint();
  assert.equal(nodes['bank-tx-dup-hint'].textContent, '');
  fill(nodes, {'bank-tx-amount':'135000','bank-tx-date':'2026-12-10'}); ctx.bankRefreshDuplicateHint();
  assert.equal(nodes['bank-tx-dup-hint'].textContent, '');
});

test('choosing an existing record fills the amount and date and hides the create-new fields', () => {
  const S = realData();
  const {ctx, nodes} = makeBank(S);
  fill(nodes, {'bank-tx-existing':'k62'});
  ctx.bankOnExistingChosen();
  assert.equal(nodes['bank-tx-amount'].value, 62000);
  assert.equal(nodes['bank-tx-date'].value, '2026-12-03');
  assert.equal(nodes['bank-tx-new-link'].style.display, 'none');
});

test('integrity: after linking, every bank link points to a record that points back', () => {
  const S = realData();
  const {ctx, nodes} = makeBank(S);
  fill(nodes, {'bank-tx-amount':'62000','bank-tx-existing':'k62'}); ctx.bankSaveTransaction('');
  for(const tx of S.bankTransactions.filter(t => t.linkType)) {
    const list = tx.linkType === 'khata' ? S.khataEntries : S.settlements;
    const record = list.find(r => r.id === tx.linkId);
    assert.ok(record, 'link target exists');
    assert.equal(record.bankTransactionId, tx.id);
  }
});

test('a payment dated before the account opening balance cannot be linked to that account (it is already inside the opening balance)', () => {
  const S = realData();
  S.khataEntries.push({id:'old',partyId:'party-solar',date:'2026-11-07',sign:1,mode:'money',amount:65000,method:'Bank transfer'});
  const {ctx, nodes} = makeBank(S);
  fill(nodes, {'bank-tx-amount':'65000','bank-tx-date':'2026-11-07','bank-tx-existing':'old','bank-tx-account':'acc-main'});
  ctx.bankSaveTransaction('');
  assert.match(nodes['bank-tx-error'].textContent, /opening balance/);
  assert.equal(S.bankTransactions.length, 2);
  fill(nodes, {'bank-tx-account':'acc-cash'});
  nodes['bank-tx-error'].textContent = '';
  ctx.bankSaveTransaction('');
  assert.equal(nodes['bank-tx-error'].textContent, '', 'an account with no opening balance accepts it');
  assert.equal(S.bankTransactions.length, 3);
});
