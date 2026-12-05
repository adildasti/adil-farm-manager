const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

function makeBank(S, elements = {}) {
  let id = 0;
  if(!Array.isArray(S.personalExpenses)) S.personalExpenses = [];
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
  const bank = load('bank-statement.js',
    ['bankEnsure','bankMoney','bankAccount','bankTransaction','bankTransactionEffect','bankAccountBalance',
      'bankTotalBalance','bankTransactionBase','bankSaveTransaction','bankSyncLinkedActivity','bankDetachLinkedActivity',
      'bankSyncLinkedKhataEntry','bankDetachLinkedKhataEntry','bankInvalidateReconciliations','bankRenderDashboardBalance','bankUnlinkTransaction',
      'bankSyncLinkedSettlement','bankDetachLinkedSettlement','bankValidateInputPurchaseContext','bankCreateInputPurchaseTransaction',
      'bankSyncLinkedInputPurchase','bankDetachLinkedInputPurchase','bankDeleteTransaction',
      'bankOpenAddActivity','bankValidateActivityContext','bankCreateActivityTransaction',
      'bankEligibleKhataEntries','bankEligibleSettlements','bankExistingRows','bankOpeningDate','bankBeforeOpeningError','bankDayDiff','bankDuplicateCandidates',
      'bankOwnerAmountForActivity','bankApplyOwnerMovement'],
    {statements:[/const BANK_PAYABLE_ACTIVITY_TYPES/],globals:{
      openAddActivity:elements.openAddActivity,
      S, document:{getElementById:id=>nodes[id] || null,querySelectorAll:()=>elements.selectedSettlementItems||[]},
      uid:()=>`id${++id}`, todayStr:()=> '2026-12-01', afmRoundMoney:value=>Math.round(Number(value)*100)/100,
      afmIsMoneyActivity:activity=>activity.unit==='money',
      bankCanViewPrivateFinance:()=>true,
      save(){}, closeGenericModal(){}, bankSelectAccount(){}, bankRenderPage(){}, renderLedger(){}, renderDashIfActive(){},renderSettlementPage(){},
      confirm:elements.confirm || (()=>true), INPUT_PURCHASES:elements.inputPurchasesApi,
      recordAuditTrail(){}, toast(){}, fmtRs:value=>`Rs ${value}`, fmtDate:value=>value,
    }});
  const expenses = load('personal-expenses.js',
    ['personalExpenseForBankTransaction','personalExpenseNormalizeTags','personalExpenseNormalizeCategoryName',
      'personalExpenseCategoryList','personalExpenseEnsureCategories','personalExpenseDefaultCategory','personalExpenseUpsertFromBank'],
    {globals:{
      S,
      PERSONAL_EXPENSE_CATEGORIES:['Food','Household','Transport','Health','Education','Clothing','Entertainment','Other'],
      uid:()=>`expense${++id}`,
      bankTransaction:transactionId=>S.bankTransactions.find(tx=>String(tx.id)===String(transactionId))||null,
    }});
  bank.personalExpenseForBankTransaction = expenses.personalExpenseForBankTransaction;
  bank.personalExpenseUpsertFromBank = expenses.personalExpenseUpsertFromBank;
  return bank;
}

test('new personal expense creates a linked private expense record and reduces the bank balance', () => {
  const S = {bankAccounts:[{id:'a1',name:'Farm account'}],bankTransactions:[],bankReconciliations:[],khataParties:[],khataEntries:[],activities:[]};
  const bank = makeBank(S);
  bank.bankSaveTransaction('');
  assert.equal(S.bankTransactions.length,1);
  assert.equal(S.bankTransactions[0].kind,'personal');
  assert.equal(S.bankTransactions[0].category,'personal');
  assert.equal(S.bankTransactions[0].amount,125.5);
  assert.equal(S.bankTransactions[0].linkType,'personalExpense');
  assert.equal(S.personalExpenses.length,1);
  assert.equal(S.personalExpenses[0].bankTransactionId,S.bankTransactions[0].id);
  assert.equal(S.personalExpenses[0].amount,125.5);
  assert.equal(S.personalExpenses[0].category,'Other');
  assert.equal(bank.bankAccountBalance('a1'),-125.5);
});

test('personal bank payments before an account opening balance are refused', () => {
  const S = {
    bankAccounts:[{id:'a1',name:'Farm account'}],
    bankTransactions:[{id:'opening',accountId:'a1',kind:'opening',direction:'in',amount:500,date:'2026-12-02'}],
    bankReconciliations:[],khataParties:[],khataEntries:[],activities:[],
  };
  const bank = makeBank(S);
  bank.bankSaveTransaction('');
  assert.equal(S.bankTransactions.length,1);
  assert.equal(S.personalExpenses.length,0);
});

test('changing a personal bank payment to another category removes its personal-register counterpart', () => {
  const S = {bankAccounts:[{id:'a1',name:'Farm account'}],bankTransactions:[],bankReconciliations:[],khataParties:[],khataEntries:[],activities:[]};
  const initial = makeBank(S);
  initial.bankSaveTransaction('');
  const transaction = S.bankTransactions[0];
  assert.equal(S.personalExpenses.length,1);
  const edited = makeBank(S, {
    'bank-tx-kind':{value:'expense'},
    'bank-tx-category':{value:'other'},
  });
  edited.bankSaveTransaction(transaction.id);
  assert.equal(transaction.category,'other');
  assert.equal(transaction.linkType,'');
  assert.equal(S.personalExpenses.length,0);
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

test('owner-side bank movement records only the owner contribution and dry-run does not write', () => {
  const activity={id:'act1',type:'Expense',unit:'money',amount:100,date:'2026-11-01',
    payerContributions:[{type:'owner',amount:70},{type:'partner',partnerId:'p1',amount:30}]};
  const S={bankAccounts:[{id:'a1',name:'Farm account'}],bankTransactions:[],bankReconciliations:[],activities:[activity]};
  const bank=makeBank(S);
  const amount=bank.bankOwnerAmountForActivity(activity);
  assert.equal(amount,70);
  assert.equal(bank.bankOwnerAmountForActivity({type:'Expense',unit:'money',amount:100,paidBy:'split'}),0);
  assert.equal(bank.bankOwnerAmountForActivity({type:'Expense',unit:'money',amount:100,paidBy:''}),0);
  const options={linkType:'activity',accountId:'a1',amount,date:activity.date,direction:'out'};
  assert.equal(bank.bankApplyOwnerMovement(activity,{...options,dryRun:true}).ok,true);
  assert.equal(S.bankTransactions.length,0);
  assert.equal(bank.bankApplyOwnerMovement(activity,options).ok,true);
  assert.equal(S.bankTransactions[0].amount,70);
  assert.equal(S.bankTransactions[0].linkId,'act1');
  assert.equal(S.bankTransactions[0].linkMode,'ownerForm');
  assert.equal(activity.bankTransactionId,S.bankTransactions[0].id);
});

test('owner-side bank movement protects reconciled rows and asks before removing a link', () => {
  const activity={id:'act1',type:'Expense',unit:'money',amount:100,date:'2026-11-01',bankTransactionId:'tx1',bankAccountId:'a1'};
  const tx={id:'tx1',accountId:'a1',kind:'expense',category:'farm',linkType:'activity',linkId:'act1',amount:100,date:'2026-11-01'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],activities:[activity]};
  const bank=makeBank(S,{confirm:()=>false});
  tx.reconciled=true;
  assert.equal(bank.bankApplyOwnerMovement(activity,{linkType:'activity',accountId:'a1',amount:90,date:'2026-11-01',direction:'out'}).ok,false);
  assert.equal(tx.amount,100);
  tx.reconciled=false;
  const refused=bank.bankApplyOwnerMovement(activity,{linkType:'activity',accountId:'',amount:0,date:'2026-11-01',direction:'out'});
  assert.equal(refused.cancelled,true);
  assert.equal(S.bankTransactions.length,1);
  assert.equal(activity.bankTransactionId,'tx1');
});

test('switching an existing statement link to cash keeps the real bank row unlinked', () => {
  const activity={id:'act1',bankTransactionId:'tx1',bankAccountId:'a1'};
  const tx={id:'tx1',accountId:'a1',kind:'expense',category:'farm',linkType:'activity',linkId:'act1',linkMode:'existing',amount:100,date:'2026-11-01'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],activities:[activity]};
  const bank=makeBank(S);
  assert.equal(bank.bankApplyOwnerMovement(activity,{linkType:'activity',accountId:'',amount:0,date:tx.date,direction:'out'}).ok,true);
  assert.equal(S.bankTransactions.length,1);
  assert.equal(tx.category,'other');
  assert.equal(tx.linkType,'');
  assert.equal(activity.bankTransactionId,undefined);
});

test('owner-paid stock bank movement links the matching supplier payment and restores it when removed', () => {
  const entry={id:'kh1',mode:'money',sign:1,method:'Cash'};
  const purchase={id:'purchase1',bankTransactionId:'',khataEntryIds:['kh1'],itemName:'Fertilizer'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[],bankReconciliations:[],khataEntries:[entry]};
  const bank=makeBank(S);
  assert.equal(bank.bankApplyOwnerMovement(purchase,{linkType:'inputPurchase',accountId:'a1',amount:70,date:'2026-11-01',direction:'out'}).ok,true);
  assert.equal(S.bankTransactions[0].amount,70);
  assert.equal(S.bankTransactions[0].ownerAmountOnly,true);
  assert.equal(entry.method,'Bank transfer');
  assert.equal(entry.bankTransactionId,S.bankTransactions[0].id);
  assert.equal(bank.bankApplyOwnerMovement(purchase,{linkType:'inputPurchase',accountId:'',amount:0,date:'2026-11-01',direction:'out'}).ok,true);
  assert.equal(S.bankTransactions.length,0);
  assert.equal(entry.method,'Cash');
  assert.equal(entry.bankTransactionId,undefined);
});

test('deleting owner-form bank rows preserves their activity, Khata, settlement and purchase records', () => {
  const activity={id:'act1',type:'Expense',unit:'money',amount:40,date:'2026-11-01'};
  const entry={id:'entry1',mode:'money',sign:1,amount:50,date:'2026-11-01',method:'Cash'};
  const settlement={id:'settlement1',partnerId:'p1',from:'owner',amount:60,date:'2026-11-01'};
  const purchaseEntry={id:'purchase-entry',mode:'money',sign:1,method:'Cash'};
  const purchase={id:'purchase1',khataEntryIds:['purchase-entry']};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[],bankReconciliations:[],
    activities:[activity],khataEntries:[entry,purchaseEntry],settlements:[settlement],inputPurchases:[purchase]};
  const bank=makeBank(S);
  for(const [record, options] of [
    [activity,{linkType:'activity',amount:40,direction:'out'}],
    [entry,{linkType:'khata',amount:50,direction:'out'}],
    [settlement,{linkType:'settlement',amount:60,direction:'out'}],
    [purchase,{linkType:'inputPurchase',amount:70,direction:'out'}],
  ]) {
    assert.equal(bank.bankApplyOwnerMovement(record,{...options,accountId:'a1',date:'2026-11-01'}).ok,true);
    const tx=bank.bankTransaction(record.bankTransactionId);
    assert.equal(tx.linkMode,'ownerForm');
    bank.bankDeleteTransaction(tx.id);
    assert.equal(S.bankTransactions.includes(tx),false);
  }
  assert.deepEqual(S.activities.map(row=>row.id),['act1']);
  assert.deepEqual(S.khataEntries.map(row=>row.id),['entry1','purchase-entry']);
  assert.deepEqual(S.settlements.map(row=>row.id),['settlement1']);
  assert.deepEqual(S.inputPurchases.map(row=>row.id),['purchase1']);
  assert.equal(entry.method,'Cash');
  assert.equal(purchaseEntry.method,'Cash');
  assert.equal(activity.bankTransactionId,undefined);
  assert.equal(entry.bankTransactionId,undefined);
  assert.equal(settlement.bankTransactionId,undefined);
  assert.equal(purchase.bankTransactionId,undefined);
});

test('switching a form-created bank movement to cash removes its row but an unknown legacy link is kept', () => {
  const activity={id:'act1',bankTransactionId:'tx1',bankAccountId:'a1'};
  const tx={id:'tx1',accountId:'a1',kind:'expense',category:'farm',linkType:'activity',linkId:'act1',amount:40,date:'2026-11-01'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],activities:[activity]};
  const bank=makeBank(S);
  assert.equal(bank.bankApplyOwnerMovement(activity,{linkType:'activity',accountId:'a1',amount:40,date:tx.date,direction:'out'}).ok,true);
  assert.equal(tx.linkMode,'existing');
  assert.equal(bank.bankApplyOwnerMovement(activity,{linkType:'activity',accountId:'',amount:0,date:tx.date,direction:'out'}).ok,true);
  assert.equal(S.bankTransactions.length,1);
  assert.equal(tx.linkType,'');
  assert.equal(activity.bankTransactionId,undefined);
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

test('bank total balance adds opening balances and subtracts expenses across accounts', () => {
  const S={bankAccounts:[{id:'a1'},{id:'a2'}],bankTransactions:[],bankReconciliations:[],khataParties:[],khataEntries:[]};
  const bank=makeBank(S);
  assert.equal(bank.bankTotalBalance(),0);
  S.bankTransactions.push({accountId:'a1',kind:'opening',direction:'in',amount:100},{accountId:'a2',kind:'expense',amount:30});
  assert.equal(bank.bankTotalBalance(),70);
});

test('bank payments and receipts create linked money entries in the selected Khata party ledger', () => {
  const paymentElements={
    'bank-tx-amount':{value:'125'}, 'bank-tx-date':{value:'2026-12-01'},
    'bank-tx-description':{value:'Solar invoice'}, 'bank-tx-kind':{value:'expense'},
    'bank-tx-account':{value:'a1'}, 'bank-tx-category':{value:'khata'},
    'bank-tx-khata-party':{value:'party-1'},
  };
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[],bankReconciliations:[],
    khataParties:[{id:'party-1',name:'Javed Solar'}],khataEntries:[],activities:[]};
  const bank=makeBank(S,paymentElements);
  bank.bankSaveTransaction('');
  assert.equal(S.khataEntries.length,1);
  assert.equal(S.khataEntries[0].partyId,'party-1');
  assert.equal(S.khataEntries[0].sign,1);
  assert.equal(S.khataEntries[0].amount,125);
  assert.equal(S.khataEntries[0].bankTransactionId,S.bankTransactions[0].id);

  paymentElements['bank-tx-kind'].value='income';
  paymentElements['bank-tx-description'].value='Khata repayment';
  bank.bankSaveTransaction('');
  assert.equal(S.khataEntries.length,2);
  assert.equal(S.khataEntries[1].sign,-1);
  assert.equal(S.khataEntries[1].partyId,'party-1');
  assert.equal(S.khataEntries[1].bankTransactionId,S.bankTransactions[1].id);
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

test('bank partner payments reduce the balance through selected items and a balance offset', () => {
  const elements = {
    'bank-tx-amount':{value:'125.50'}, 'bank-tx-date':{value:'2026-12-01'},
    'bank-tx-description':{value:'Partner payment'}, 'bank-tx-kind':{value:'expense'},
    'bank-tx-account':{value:'a1'}, 'bank-tx-category':{value:'partner'},
    'bank-tx-partner':{value:'p1'}, 'bank-tx-allocate-partner':{checked:true},
    selectedSettlementItems:[{value:'activity:e1'}],
  };
  const S={bankAccounts:[{id:'a1',name:'Farm account'}],bankTransactions:[],bankReconciliations:[],
    partners:[{id:'p1',name:'Partner'}],settlements:[],activities:[],khataParties:[],khataEntries:[]};
  const bank=makeBank(S,elements);
  bank.afmSettlementItemsForPartner=()=>[
    {activityId:'e1',settlementFrom:'owner',remainingAmount:80},
    {adjustmentId:'c1',settlementFrom:'owner',remainingAmount:100},
  ];
  bank.afmPlanSettlementAllocations=(_partner, _from, _amount, _exclude, _state, selected)=>({
    allocations:selected.map(item=>({activityId:item.activityId,partnerId:'p1',amount:80})),
    unallocatedAmount:45.5,
  });
  bank.bankSaveTransaction('');
  assert.equal(S.bankTransactions.length,1);
  assert.equal(S.settlements.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(S.settlements[0].allocations)),[{activityId:'e1',partnerId:'p1',amount:80}]);
  assert.equal(S.settlements[0].balanceOffsetAmount,45.5);
  assert.equal(S.settlements[0].unallocatedAmount,0);
  assert.equal(S.settlements[0].bankTransactionId,S.bankTransactions[0].id);
});

test('bank partner receipt records a balance offset that reduces the partner balance', () => {
  const elements = {
    'bank-tx-amount':{value:'75'}, 'bank-tx-date':{value:'2026-12-01'},
    'bank-tx-description':{value:'Partner deposit'}, 'bank-tx-kind':{value:'income'},
    'bank-tx-account':{value:'a1'}, 'bank-tx-category':{value:'partner'},
    'bank-tx-partner':{value:'p1'},
  };
  const S={bankAccounts:[{id:'a1',name:'Farm account'}],bankTransactions:[],bankReconciliations:[],
    partners:[{id:'p1',name:'Partner'}],settlements:[],activities:[],khataParties:[],khataEntries:[]};
  const bank=makeBank(S,elements);
  bank.bankSaveTransaction('');
  assert.equal(S.settlements[0].from,'partner');
  assert.equal(S.settlements[0].balanceOffsetAmount,75);
  assert.equal(S.settlements[0].unallocatedAmount,0);
  assert.equal(S.bankTransactions[0].kind,'income');
});

test('editing a linked settlement synchronizes its bank row and blocks reconciled changes', () => {
  const tx={id:'tx1',accountId:'a1',partnerId:'p1',kind:'expense',category:'partner',
    linkType:'settlement',linkId:'s1',amount:50,date:'2026-11-01'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[]};
  const bank=makeBank(S);
  const updated={id:'s1',partnerId:'p1',from:'owner',amount:60,date:'2026-11-02',bankTransactionId:'tx1'};
  assert.equal(bank.bankSyncLinkedSettlement(updated),true);
  assert.equal(tx.amount,60);
  assert.equal(tx.date,'2026-11-02');
  tx.reconciled=true;
  assert.equal(bank.bankSyncLinkedSettlement({...updated,amount:70}),false);
  assert.equal(tx.amount,60);
});

test('deleting a bank-linked partner payment also deletes its settlement record', () => {
  const tx={id:'tx1',accountId:'a1',kind:'expense',category:'partner',linkType:'settlement',
    linkId:'s1',linkMode:'created',amount:50,date:'2026-11-01'};
  const settlement={id:'s1',bankTransactionId:'tx1',partnerId:'p1',from:'owner',amount:50,source:'bankStatement'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],settlements:[settlement]};
  const bank=makeBank(S);
  bank.bankDeleteTransaction('tx1');
  assert.equal(S.bankTransactions.length,0);
  assert.equal(S.settlements.length,0);
});

test('bank stock purchase creates a linked outgoing statement row and refuses invalid or reconciled edits', () => {
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[],bankReconciliations:[],khataEntries:[]};
  const bank=makeBank(S);
  const purchase={id:'purchase1',status:'complete',total:25000,date:'2026-12-01',
    ownerPaidAmount:25000,ownerCreditAmount:0,itemName:'DAP',khataEntryIds:[]};
  const result=bank.bankCreateInputPurchaseTransaction(purchase,{accountId:'a1',description:'DAP'});
  assert.equal(result.ok,true);
  assert.equal(result.transaction.kind,'expense');
  assert.equal(result.transaction.category,'stock');
  assert.equal(result.transaction.linkId,'purchase1');
  assert.equal(purchase.bankTransactionId,result.transaction.id);
  assert.equal(S.bankTransactions.length,1);
  assert.equal(bank.bankValidateInputPurchaseContext({accountId:'a1'},{...purchase,status:'incomplete'}).ok,false);
  result.transaction.reconciled=true;
  assert.equal(bank.bankCreateInputPurchaseTransaction({...purchase,total:26000},{accountId:'a1'}).ok,false);
  assert.equal(result.transaction.amount,25000);
});

test('deleting a linked bank stock purchase removes the purchase through its inventory cleanup path', () => {
  const purchase={id:'purchase1'};
  let dropped=false;
  const tx={id:'tx1',accountId:'a1',kind:'expense',category:'stock',linkType:'inputPurchase',
    linkId:'purchase1',linkMode:'created',amount:50,date:'2026-11-01'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],inputPurchases:[purchase]};
  const bank=makeBank(S,{inputPurchasesApi:{dropPurchase:id=>{dropped=id==='purchase1';return {ok:true};}}});
  bank.bankDeleteTransaction('tx1');
  assert.equal(dropped,true);
  assert.equal(S.bankTransactions.length,0);
});

test('unlinking a bank-linked stock purchase restores the supplier Khata payment method', () => {
  const purchase={id:'purchase1',bankTransactionId:'tx1',bankAccountId:'a1'};
  const entry={id:'entry1',mode:'money',sign:1,method:'Bank transfer',bankTransactionId:'tx1',bankAccountId:'a1'};
  const tx={id:'tx1',accountId:'a1',kind:'expense',category:'stock',linkType:'inputPurchase',linkId:'purchase1',
    linkMode:'created',relatedKhataEntryId:'entry1',priorKhataMethod:'Cash'};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[tx],bankReconciliations:[],
    inputPurchases:[purchase],khataEntries:[entry]};
  const bank=makeBank(S);
  bank.bankDetachLinkedInputPurchase('purchase1');
  assert.equal(tx.category,'other');
  assert.equal(entry.method,'Cash');
  assert.equal(entry.bankTransactionId,undefined);
  assert.equal(purchase.bankTransactionId,undefined);
});

test('bank stock purchase preserves and restores the original supplier Khata method', () => {
  const entry={id:'entry1',mode:'money',sign:1,method:'Cash'};
  const purchase={id:'purchase1',status:'complete',total:25000,date:'2026-12-01',
    ownerPaidAmount:25000,ownerCreditAmount:0,itemName:'DAP',khataEntryIds:['entry1']};
  const S={bankAccounts:[{id:'a1'}],bankTransactions:[],bankReconciliations:[],khataEntries:[entry],inputPurchases:[purchase]};
  const bank=makeBank(S);
  const result=bank.bankCreateInputPurchaseTransaction(purchase,{accountId:'a1'});
  assert.equal(result.ok,true);
  assert.equal(entry.method,'Bank transfer');
  assert.equal(result.transaction.priorKhataMethod,'Cash');
  bank.bankDetachLinkedInputPurchase('purchase1');
  assert.equal(entry.method,'Cash');
  assert.equal(entry.bankTransactionId,undefined);
  assert.equal(purchase.bankTransactionId,undefined);
});

test('a new farm payment opens Add Activity with the bank context instead of saving an expense directly', () => {
  const S = {bankAccounts:[{id:'a1',name:'Farm account'}],bankTransactions:[],bankReconciliations:[],khataParties:[],khataEntries:[],activities:[]};
  const opened = [];
  const bank = makeBank(S, {
    'bank-tx-category':{value:'farm'}, 'bank-tx-description':{value:'Cheque 114'},
    openAddActivity:(type, opts) => opened.push({type, opts}),
  });
  bank.bankSaveTransaction('');
  assert.equal(S.bankTransactions.length, 0, 'no bank row until the activity is saved');
  assert.equal(S.activities.length, 0, 'no ledger entry until the activity is saved');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].type, '');
  assert.deepEqual({...opened[0].opts.bankContext}, {accountId:'a1',date:'2026-12-01',description:'Cheque 114',amount:125.5,expectedAmount:125.5,expectedDate:'2026-12-01'});
});

test('Add Activity does not open without an amount', () => {
  const S = {bankAccounts:[{id:'a1'}],bankTransactions:[],bankReconciliations:[],activities:[]};
  const opened = [];
  const error = {textContent:''};
  const bank = makeBank(S, {'bank-tx-category':{value:'farm'},'bank-tx-amount':{value:''},'bank-tx-error':error,openAddActivity:() => opened.push(1)});
  bank.bankOpenAddActivity();
  assert.equal(opened.length, 0);
  assert.match(error.textContent, /amount and date/);
});

test('an expense saved from Add Activity creates the linked bank payment', () => {
  const S = {bankAccounts:[{id:'a1',name:'Farm account'}],bankTransactions:[],bankReconciliations:[],activities:[]};
  const bank = makeBank(S);
  const activity = {id:'act1',type:'Expense',unit:'money',isMoney:true,amount:125.5,date:'2026-12-01',itemName:'Diesel',paidBy:'owner',payerContributions:[{type:'owner',amount:125.5}]};
  const context = {accountId:'a1',date:'2026-12-01',description:'Cheque 114',expectedAmount:125.5,expectedDate:'2026-12-01'};
  assert.equal(bank.bankCreateActivityTransaction(activity, context).ok, true);
  const tx = S.bankTransactions[0];
  assert.equal(tx.kind, 'expense'); assert.equal(tx.category, 'farm');
  assert.equal(tx.linkType, 'activity'); assert.equal(tx.linkId, 'act1'); assert.equal(tx.linkMode, 'created');
  assert.equal(tx.amount, 125.5); assert.equal(tx.description, 'Cheque 114');
  assert.equal(activity.bankTransactionId, tx.id);
  assert.equal(bank.bankAccountBalance('a1'), -125.5);
  // the existing ledger-sync rules accept it, so later ledger edits stay in step with the bank row
  assert.equal(bank.bankSyncLinkedActivity({...activity, amount:130,payerContributions:[{type:'owner',amount:130}]}), true);
  assert.equal(tx.amount, 130);
});

test('a bank payment cannot be linked to a bill with a different amount, date, payer or type', () => {
  const S = {bankAccounts:[{id:'a1'}],bankTransactions:[],bankReconciliations:[],activities:[]};
  const bank = makeBank(S);
  const base = {id:'act1',type:'Expense',unit:'money',isMoney:true,amount:100,date:'2026-12-01',paidBy:'owner'};
  const context = {accountId:'a1',expectedAmount:100,expectedDate:'2026-12-01'};
  assert.equal(bank.bankValidateActivityContext(context, base).ok, true);
  assert.match(bank.bankValidateActivityContext(context, {...base,amount:90}).error, /must match|match/);
  assert.match(bank.bankValidateActivityContext(context, {...base,date:'2026-12-02'}).error, /bank payment date/);
  assert.equal(bank.bankValidateActivityContext(context, {...base,paidBy:'partner'}).ok, false);
  assert.equal(bank.bankValidateActivityContext(context, {...base,payerContributions:[{type:'partner',amount:100}]}).ok, false);
  assert.equal(bank.bankValidateActivityContext(context, {...base,type:'Sale'}).ok, false);
  assert.equal(bank.bankValidateActivityContext(context, {...base,inventoryUse:{itemId:'i1'}}).ok, false);
  assert.equal(bank.bankValidateActivityContext({...context,accountId:'missing'}, base).ok, false);
  assert.equal(S.bankTransactions.length, 0, 'validation alone never writes');
});

test('a stock purchase started from a bank payment must match the bank amount and date', () => {
  const S = {bankAccounts:[{id:'a1'}],bankTransactions:[],bankReconciliations:[],activities:[]};
  const bank = makeBank(S);
  const purchase = {total:500,date:'2026-12-01',status:'complete',ownerPaidAmount:500,ownerCreditAmount:0};
  const context = {accountId:'a1',expectedAmount:500,expectedDate:'2026-12-01'};
  assert.equal(bank.bankValidateInputPurchaseContext(context, purchase).ok, true);
  assert.equal(bank.bankValidateInputPurchaseContext(context, {...purchase,total:450,ownerPaidAmount:450}).ok, false);
  assert.equal(bank.bankValidateInputPurchaseContext(context, {...purchase,date:'2026-12-05'}).ok, false);
  // the existing "buy stock from the bank form" path passes no expected values and is unchanged
  assert.equal(bank.bankValidateInputPurchaseContext({accountId:'a1'}, {...purchase,total:450,ownerPaidAmount:450}).ok, true);
});
