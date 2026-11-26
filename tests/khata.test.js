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

test('migration: previously merged same-name lender and borrower entries split by their legacy IDs', async () => {
  const legacy = {id:'merged',name:'Ali',type:'Lender',openingBalance:0};
  const S = {
    khataParties:[legacy],
    khataEntries:[
      {id:'e-loan',partyId:'merged',date:'2026-01-01',sign:-1,mode:'money',amount:50000,legacyLoanId:'l1'},
      {id:'e-receivable',partyId:'merged',date:'2026-02-01',sign:1,mode:'money',amount:20000,legacyReceivableId:'r1'},
    ],
    loans:[{id:'l1',lender:'Ali'}],receivables:[{id:'r1',borrower:'Ali'}],repayments:[],receivablePayments:[],
    dataMeta:{migrations:{khataV1:true,khataV2:true,khataPartyDirectionsV3:false}}
  };
  const local = new Map();
  const k = load('khata.js', ['khNameKey','khEnsure','khParty','khSortEntries','khEntriesOf','khSigned','khOpening','khBalance','khAnnualRate','khInterestCalc','khMigrateLegacy','khRepairLegacyPartyDirectionsV3','khFlagSameSidePartyNameDuplicates','khSavePreMigrationCopy','khRunMigration'], {
    statements:[/const khR2 = /],globals:{S,uid:(()=>{let n=0;return()=>`id${++n}`})(),todayStr:()=> '2026-11-20',save(){},localStorage:{setItem:(key,value)=>local.set(key,String(value))}}
  });
  await k.khRunMigration();
  assert.equal(S.khataParties.length,2);
  const lender = S.khataParties.find(p => p.type === 'Lender');
  const borrower = S.khataParties.find(p => p.type === 'Borrower');
  assert.equal(k.khBalance(lender.id),-50000);
  assert.equal(k.khBalance(borrower.id),20000);
  assert.equal(S.khataEntries.find(e=>e.id==='e-loan').partyId,lender.id);
  assert.equal(S.khataEntries.find(e=>e.id==='e-receivable').partyId,borrower.id);
  assert.equal(S.dataMeta.migrationWarnings,undefined);
  const snapshot = JSON.parse(local.get('afm_pre_khata_party_directions_v3'));
  assert.equal(snapshot.state.khataEntries[0].partyId,'merged');
  await k.khRunMigration();
  assert.equal(S.khataParties.length,2);
});

test('same-name parties on the same account side are flagged for review without merging balances', () => {
  const S={
    khataParties:[{id:'p1',name:'Ali',type:'Lender'},{id:'p2',name:' ali ',type:'Bank / Institution'},{id:'p3',name:'Ali',type:'Borrower'}],
    khataEntries:[{id:'e1',partyId:'p1',amount:500},{id:'e2',partyId:'p2',amount:250}],dataMeta:{migrationWarnings:[]}
  };
  const k=load('khata.js',['khNameKey','khFlagSameSidePartyNameDuplicates'],{statements:[/const khR2 = /],globals:{S}});
  assert.equal(k.khFlagSameSidePartyNameDuplicates(),true);
  assert.equal(S.khataEntries[0].partyId,'p1');
  assert.equal(S.khataEntries[1].partyId,'p2');
  assert.deepEqual(JSON.parse(JSON.stringify(S.dataMeta.migrationWarnings[0].partyIds)),['p1','p2']);
  assert.match(S.dataMeta.migrationWarnings[0].reason,/cannot be inferred safely/);
  assert.equal(k.khFlagSameSidePartyNameDuplicates(),false,'the review warning is idempotent');
});

test('input purchase Khata sync uses the selected party ID and replaces its own entries on edit', () => {
  const S = { khataParties: [{id:'supplier-a',name:'Ali',type:'Supplier'},{id:'supplier-b',name:'Ali',type:'Supplier'}], khataEntries:[] };
  let seq=0;
  const k=load('khata.js',['khEnsure','khParty','khSyncInputPurchase'],{
    statements:[/const khR2 = /],globals:{S,uid:()=>`entry-${++seq}`}
  });
  const purchase={id:'purchase-1',status:'complete',supplierId:'supplier-b',supplierName:'Ali',itemName:'DAP',date:'2026-11-26',quantity:2,unitLabel:'50 kg bag',rate:12500,total:25000,paidAmount:10000};
  const first=k.khSyncInputPurchase(purchase);
  assert.equal(first.length,2);
  assert.ok(S.khataEntries.every(e=>e.partyId==='supplier-b'));
  assert.equal(S.khataEntries.find(e=>e.mode==='goods').amount,25000);
  assert.equal(S.khataEntries.find(e=>e.mode==='money').amount,10000);

  k.khSyncInputPurchase({...purchase,total:30000,paidAmount:0});
  assert.equal(S.khataEntries.length,1);
  assert.equal(S.khataEntries[0].partyId,'supplier-b');
  assert.equal(S.khataEntries[0].amount,30000);
  k.khSyncInputPurchase(null,'purchase-1');
  assert.equal(S.khataEntries.length,0);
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
