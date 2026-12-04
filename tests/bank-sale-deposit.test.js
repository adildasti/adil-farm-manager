const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./helpers');
const realData = require('./fixtures/real-data-patterns');

const FUNCTIONS = ['bankCanViewPrivateFinance','bankEnsure','bankMoney','bankAccount','bankTransaction','bankTransactionBase','bankSaveTransaction',
  'bankInvalidateReconciliations','bankRenderDashboardBalance','bankOpenAddActivity','bankValidateActivityContext',
  'bankCreateActivityTransaction','bankSyncLinkedActivity','bankEligibleActivities','bankEligibleKhataEntries',
  'bankEligibleSettlements','bankExistingRows','bankOpeningDate','bankBeforeOpeningError','bankDayDiff','bankDuplicateCandidates',
  'bankAccountBalance','bankTransactionEffect','bankDeleteTransaction','bankOwnerAmountForActivity'];

function makeBank(S, fields = {}, opened = []) {
  let n = 0;
  const nodes = {
    'bank-tx-amount':{value:'48000'}, 'bank-tx-date':{value:'2026-12-04'}, 'bank-tx-description':{value:'Buyer transfer'},
    'bank-tx-error':{textContent:''}, 'bank-tx-kind':{value:'income'}, 'bank-tx-account':{value:'acc-main'},
    'bank-tx-category':{value:'farm'}, 'page-khata':{classList:{contains:()=>false}}, ...fields,
  };
  return {nodes, ctx:load('bank-statement.js', FUNCTIONS, {statements:[/const BANK_PAYABLE_ACTIVITY_TYPES/], globals:{
    S, document:{getElementById:id => nodes[id] || null, querySelectorAll:() => []},
    openAddActivity:(type, opts) => opened.push({type, opts}),
    uid:() => `new${++n}`, todayStr:() => '2026-12-04', esc:v => String(v),
    afmIsMoneyActivity:a => a.unit === 'money', fmtRs:v => `Rs ${v}`, fmtDate:v => v,
    save(){}, closeGenericModal(){}, bankSelectAccount(){}, bankRenderPage(){}, renderLedger(){}, renderDashIfActive(){}, renderSettlementPage(){},
    recordAuditTrail(){}, toast(){}, confirm:() => true, refreshCycleHarvestState(){},
  }})};
}
const sale = (extra = {}) => ({id:'sale1', type:'Sale', unit:'money', isMoney:true, amount:48000, date:'2026-12-04', paidBy:'owner',
  payerContributions:[{type:'owner', amount:48000}], cycleId:'cyc1', ownerPct:60, partnerPct:40, ...extra});

test('a bank deposit for a sale opens the real Sale form with the deposit context and creates nothing yet', () => {
  const S = realData(); const opened = [];
  const {ctx, nodes} = makeBank(S, {}, opened);
  ctx.bankSaveTransaction('');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].type, 'Sale');
  assert.deepEqual({...opened[0].opts.bankContext}, {accountId:'acc-main', date:'2026-12-04', description:'Buyer transfer', amount:48000,
    expectedAmount:48000, expectedDate:'2026-12-04', direction:'in'});
  assert.equal(S.bankTransactions.length, 2, 'no bank row until the sale is saved');
  assert.equal(S.activities.length, 0, 'the bank screen never builds a sale itself');
  assert.equal(nodes['bank-tx-error'].textContent, '');
});

test('REGRESSION: the bank screen can no longer create an unlinked, silently 50/50 sale', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bank-statement.js'), 'utf8');
  assert.doesNotMatch(src, /createFromBank'?,\s*null,\s*activity/, 'sale builder removed');
  assert.doesNotMatch(src, /bank-tx-farm-type|bank-tx-buyer/, 'builder form fields removed');
  assert.doesNotMatch(src, /ownerPct:cycle \? arrangementOwnerPct/, 'hard-coded 50/50 fallback removed');
});

test('a sale saved from Add Activity creates a linked income row and keeps the form shares', () => {
  const S = realData();
  const {ctx} = makeBank(S);
  const activity = sale();
  S.activities.unshift(activity);
  const context = {accountId:'acc-main', date:'2026-12-04', description:'Buyer transfer', expectedAmount:48000, expectedDate:'2026-12-04', direction:'in'};
  assert.equal(ctx.bankCreateActivityTransaction(activity, context).ok, true);
  const tx = S.bankTransactions.find(t => t.linkId === 'sale1');
  assert.equal(tx.kind, 'income'); assert.equal(tx.category, 'farm'); assert.equal(tx.linkType, 'activity'); assert.equal(tx.linkMode, 'created');
  assert.equal(tx.amount, 48000); assert.equal(tx.accountId, 'acc-main');
  assert.equal(activity.bankTransactionId, tx.id);
  assert.equal(activity.ownerPct, 60, 'share chosen on the Sale form is untouched');
  assert.equal(activity.cycleId, 'cyc1');
  assert.equal(ctx.bankAccountBalance('acc-main'), 110175 + 48000);
  assert.equal(ctx.bankSyncLinkedActivity({...activity, amount:50000,payerContributions:[{type:'owner',amount:50000}]}), true);
  assert.equal(tx.amount, 50000);
});

test('a deposit can only be linked to a sale you received, with matching amount and date', () => {
  const S = realData();
  const {ctx} = makeBank(S);
  const context = {accountId:'acc-main', expectedAmount:48000, expectedDate:'2026-12-04', direction:'in'};
  assert.equal(ctx.bankValidateActivityContext(context, sale()).ok, true);
  assert.match(ctx.bankValidateActivityContext(context, sale({amount:47000})).error, /bank deposit/);
  assert.match(ctx.bankValidateActivityContext(context, sale({date:'2026-12-05'})).error, /deposit date/);
  assert.match(ctx.bankValidateActivityContext(context, sale({type:'Spray'})).error, /Only a sale/);
  assert.match(ctx.bankValidateActivityContext(context, sale({paidBy:'partner'})).error, /partner received/);
  assert.equal(ctx.bankValidateActivityContext(context, sale({payerContributions:[{type:'owner',amount:20000},{type:'partner',amount:28000}]})).ok, false);
  assert.equal(ctx.bankValidateActivityContext({...context, direction:undefined}, sale()).ok, false, 'a payment context still rejects sales');
  assert.equal(S.bankTransactions.length, 2);
});

test('a sale dated before the account opening balance is refused (it is already inside the opening balance)', () => {
  const S = realData(); const opened = [];
  const {ctx, nodes} = makeBank(S, {'bank-tx-date':{value:'2026-11-20'}}, opened);
  ctx.bankSaveTransaction('');
  assert.equal(opened.length, 0);
  assert.match(nodes['bank-tx-error'].textContent, /opening balance/);
});

test('deleting a deposit removes the sale it created', () => {
  const S = realData();
  const {ctx} = makeBank(S);
  const created = sale(); S.activities.unshift(created);
  ctx.bankCreateActivityTransaction(created, {accountId:'acc-main', expectedAmount:48000, expectedDate:'2026-12-04', direction:'in'});
  const txId = S.bankTransactions.find(t => t.linkId === 'sale1').id;
  ctx.bankDeleteTransaction(txId);
  assert.equal(S.bankTransactions.some(t => t.id === txId), false);
  assert.equal(S.activities.some(a => a.id === 'sale1'), false, 'the sale this deposit created goes with it');
});

test('linking a deposit to an already recorded sale still works and creates no second sale', () => {
  const S = realData();
  S.activities.push(sale({id:'old-sale', date:'2026-12-04'}));
  const {ctx, nodes} = makeBank(S, {'bank-tx-existing':{value:'old-sale'}});
  ctx.bankSaveTransaction('');
  assert.equal(S.activities.length, 1);
  const tx = S.bankTransactions.find(t => t.linkId === 'old-sale');
  assert.equal(tx.linkMode, 'existing'); assert.equal(tx.kind, 'income');
  assert.equal(S.activities[0].bankTransactionId, tx.id);
  assert.equal(nodes['bank-tx-error'].textContent, '');
});
