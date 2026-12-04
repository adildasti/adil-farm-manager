const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

function makeExpenses() {
  const S = {bankTransactions:[],personalExpenses:[]};
  let nextId = 0;
  const expenses = load('personal-expenses.js', [
    'personalExpenseForBankTransaction',
    'personalExpenseNormalizeTags',
    'personalExpenseUpsertFromBank',
    'personalExpensesEnsureFromBank',
  ], {
    globals:{
      S,
      PERSONAL_EXPENSE_CATEGORIES:['Food','Household','Transport','Health','Education','Clothing','Entertainment','Other'],
      uid:()=>`pe${++nextId}`,
      bankTransaction:id=>S.bankTransactions.find(tx=>String(tx.id)===String(id))||null,
    }
  });
  return {S,expenses};
}

test('personal expense entries stay matched to bank data and normalize tags', () => {
  const {S,expenses} = makeExpenses();
  const tx = {id:'tx1',accountId:'a1',date:'2026-12-01',amount:125.5,description:'Groceries'};
  S.bankTransactions.push(tx);
  const record = expenses.personalExpenseUpsertFromBank(tx,{date:tx.date,amount:tx.amount,description:tx.description,category:'Food',tags:'home, monthly, HOME'});
  assert.equal(record.bankTransactionId,'tx1');
  assert.equal(record.accountId,'a1');
  assert.equal(record.category,'Food');
  assert.deepEqual(Array.from(record.tags),['home','monthly']);
  expenses.personalExpenseUpsertFromBank(tx,{date:'2026-12-02',amount:130,description:'Updated groceries',category:'Household',tags:'weekly'});
  assert.equal(S.personalExpenses.length,1);
  assert.equal(record.amount,130);
  assert.equal(record.date,'2026-12-02');
  assert.equal(record.category,'Household');
});

test('legacy personal bank payments are backfilled once into the register', () => {
  const {S,expenses} = makeExpenses();
  S.bankTransactions.push({id:'old-tx',accountId:'a1',kind:'personal',date:'2026-11-30',amount:80,description:'Old personal payment'});
  assert.equal(expenses.personalExpensesEnsureFromBank(),true);
  assert.equal(S.personalExpenses.length,1);
  assert.equal(S.bankTransactions[0].linkType,'personalExpense');
  assert.equal(S.personalExpenses[0].bankTransactionId,'old-tx');
  assert.equal(expenses.personalExpensesEnsureFromBank(),false);
  assert.equal(S.personalExpenses.length,1);
});
