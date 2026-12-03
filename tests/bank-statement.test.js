const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

function makeBank(S, elements = {}) {
  let id = 0;
  const defaults = {
    'bank-tx-amount': {value:'125.50'},
    'bank-tx-date': {value:'2026-12-01'},
    'bank-tx-description': {value:'Personal purchase'},
    'bank-tx-error': {textContent:''},
    'bank-tx-kind': {value:'expense'},
    'bank-tx-account': {value:'a1'},
    'bank-tx-category': {value:'personal'},
    'bank-statement-root': {dataset:{accountId:'a1'}},
    'page-khata': {classList:{contains:()=>false}},
  };
  const nodes = {...defaults, ...elements};
  return load('bank-statement.js',
    ['bankEnsure','bankMoney','bankAccount','bankTransaction','bankTransactionEffect','bankAccountBalance',
      'bankTotalBalance','bankEligibleKhataEntries','bankTransactionBase','bankSaveTransaction','bankSyncLinkedActivity','bankDetachLinkedActivity',
      'bankSyncLinkedKhataEntry','bankDetachLinkedKhataEntry','bankInvalidateReconciliations','bankRenderDashboardBalance','bankUnlinkTransaction'],
    {globals:{
      S, document:{getElementById:id=>nodes[id] || null},
      uid:()=>`id${++id}`, todayStr:()=> '2026-12-01', afmRoundMoney:value=>Math.round(Number(value)*100)/100,
      afmIsMoneyActivity:activity=>activity.unit==='money',
      save(){}, closeGenericModal(){}, bankSelectAccount(){}, bankRenderPage(){}, renderLedger(){}, renderDashIfActive(){},
      recordAuditTrail(){}, toast(){}, fmtRs:value=>`Rs ${value}`, fmtDate:value=>value,
    }});
}

test('new personal expense is saved as a bank-only outgoing transaction', () => {
  const S = {bankAccounts:[{id:'a1',name:'Farm account'}],bankTransactions:[],bankReconciliations:[],khataParties:[],khataEntries:[],activities:[]};
  const bank = makeBank(S);
  bank.bankSaveTransaction('');
  assert.equal(S.bankTransactions.length,1);
  assert.equal(S.bankTransactions[0].kind,'personal');
  assert.equal(S.bankTransactions[0].category,'personal');
  assert.equal(S.bankTransactions[0].amount,125.5);
  assert.equal(bank.bankAccountBalance('a1'),-125.5);
});

test('bank-linked ledger edits synchronize amount and date but protect reconciled statement rows', () => {
  const activity={id:'act1',type:'Expense',unit:'money',amount:100,date:'2026-11-01',bankTransactionId:'tx1'};
  const tx={id:'tx1',kind:'expense',linkType:'activity',linkId:'act1',amount:100,date:'2026-11-01'};
  const bank=makeBank({bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],activities:[activity]});
  assert.equal(bank.bankSyncLinkedActivity({...activity,amount:110,date:'2026-11-02'}),true);
  assert.equal(tx.amount,110);
  assert.equal(tx.date,'2026-11-02');
  tx.reconciled=true;
  assert.equal(bank.bankSyncLinkedActivity({...activity,amount:120}),false);
  assert.equal(tx.amount,110);
});

test('deleting a linked ledger entry preserves its actual bank movement as uncategorized', () => {
  const activity={id:'act1',bankTransactionId:'tx1',bankAccountId:'a1'};
  const tx={id:'tx1',kind:'expense',category:'farm',linkType:'activity',linkId:'act1',linkMode:'existing'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],activities:[activity]};
  const bank=makeBank(S);
  bank.bankDetachLinkedActivity('act1');
  assert.equal(tx.category,'other');
  assert.equal(tx.linkType,'');
  assert.equal(activity.bankTransactionId,undefined);
  assert.equal(S.bankTransactions.length,1);
});

test('bank-linked Khata amount follows entry edits and retains the bank payment when detached', () => {
  const entry={id:'e1',mode:'money',sign:1,amount:50,date:'2026-11-01',method:'Bank transfer',bankTransactionId:'tx1'};
  const tx={id:'tx1',kind:'expense',linkType:'khata',linkId:'e1',amount:50,date:'2026-11-01'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],khataEntries:[entry],khataParties:[]};
  const bank=makeBank(S);
  assert.equal(bank.bankSyncLinkedKhataEntry({...entry,amount:60,date:'2026-11-02'}),true);
  assert.equal(tx.amount,60);
  assert.equal(tx.date,'2026-11-02');
  bank.bankDetachLinkedKhataEntry('e1');
  assert.equal(tx.category,'other');
  assert.equal(entry.bankTransactionId,undefined);
  assert.equal(S.bankTransactions.length,1);
});

test('Khata choices follow Khata sign semantics for payments and receipts', () => {
  const S={bankAccounts:[{id:'a1'},{id:'a2'}],bankTransactions:[],bankReconciliations:[],khataParties:[],
    khataEntries:[
      {id:'pay',partyId:'p1',mode:'money',sign:1,amount:50,date:'2026-11-01'},
      {id:'receipt',partyId:'p2',mode:'money',sign:-1,amount:25,date:'2026-11-02'},
      {id:'already-linked',partyId:'p1',mode:'money',sign:1,amount:20,date:'2026-11-03',bankTransactionId:'tx1'},
      {id:'goods',partyId:'p1',mode:'goods',sign:1,amount:15,date:'2026-11-04'},
    ]};
  const bank=makeBank(S);
  assert.deepEqual(JSON.parse(JSON.stringify(bank.bankEligibleKhataEntries('out').map(row=>row.id))),['pay']);
  assert.deepEqual(JSON.parse(JSON.stringify(bank.bankEligibleKhataEntries('in').map(row=>row.id))),['receipt']);
  assert.equal(bank.bankTotalBalance(),0);
  S.bankTransactions.push({accountId:'a1',kind:'opening',direction:'in',amount:100},{accountId:'a2',kind:'expense',amount:30});
  assert.equal(bank.bankTotalBalance(),70);
});

test('unlinking keeps the statement movement and the previously linked record', () => {
  const activity={id:'act1',bankTransactionId:'tx1',bankAccountId:'a1'};
  const tx={id:'tx1',accountId:'a1',kind:'expense',category:'farm',linkType:'activity',linkId:'act1',linkMode:'created',amount:40,date:'2026-11-01'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],activities:[activity]};
  const bank=makeBank(S);
  bank.bankUnlinkTransaction('tx1');
  assert.equal(S.bankTransactions.length,1);
  assert.equal(tx.category,'other');
  assert.equal(tx.linkType,'');
  assert.equal(activity.bankTransactionId,undefined);
  assert.equal(S.activities.length,1);
});

test('adding a backdated movement reopens a previously reconciled period', () => {
  const tx={id:'tx1',accountId:'a1',kind:'income',amount:100,date:'2026-10-01'};
  const reconciliation={id:'r1',accountId:'a1',date:'2026-10-31',statementBalance:100,calculatedBalance:100,difference:0,status:'reconciled'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[reconciliation]};
  const bank=makeBank(S);
  S.bankTransactions.push({id:'tx2',accountId:'a1',kind:'expense',amount:25,date:'2026-10-15'});
  bank.bankInvalidateReconciliations('a1','2026-10-15');
  assert.equal(reconciliation.status,'needs-review');
  assert.equal(reconciliation.calculatedBalance,75);
  assert.equal(reconciliation.difference,25);
  assert.equal(tx.reconciled,false);
});
