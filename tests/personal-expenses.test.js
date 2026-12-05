const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

function makeExpenses() {
  const S = {bankTransactions:[],personalExpenses:[]};
  let nextId = 0;
  const nodes = {
    'generic-modal-title':{textContent:''},
    'generic-modal-body':{innerHTML:''},
    'generic-modal':{classList:{remove(){}}},
  };
  const toasts = [];
  let saves = 0;
  const expenses = load('personal-expenses.js', [
    'personalExpenseForBankTransaction',
    'personalExpenseNormalizeTags',
    'personalExpenseNormalizeCategoryName',
    'personalExpenseCategoryList',
    'personalExpenseEnsureCategories',
    'personalExpenseDefaultCategory',
    'personalExpenseUpsertFromBank',
    'personalExpensesEnsureFromBank',
    'personalExpenseOpenCategoryManager',
    'personalExpenseAddCategory',
    'personalExpenseRenameCategory',
    'personalExpenseDeleteCategory',
  ], {
    globals:{
      S,
      PERSONAL_EXPENSE_CATEGORIES:['Food','Household','Transport','Health','Education','Clothing','Entertainment','Other'],
      uid:()=>`pe${++nextId}`,
      bankTransaction:id=>S.bankTransactions.find(tx=>String(tx.id)===String(id))||null,
      document:{getElementById:id=>nodes[id]||null},
      save:()=>{saves++;},
      toast:message=>toasts.push(message),
      confirm:()=>true,
      renderPersonalExpenses(){},
      esc:value=>String(value||'').replace(/[&<>"']/g,'_'),
    }
  });
  return {S,expenses,nodes,toasts,get saves(){return saves;}};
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

test('personal-expense categories can be added, renamed with their entries, and removed to Other', () => {
  const {S,expenses,nodes} = makeExpenses();
  assert.equal(expenses.personalExpenseEnsureCategories(),true);
  nodes['personal-expense-new-category']={value:'Travel'};
  assert.equal(expenses.personalExpenseAddCategory(),true);
  assert.ok(S.personalExpenseCategories.includes('Travel'));
  S.personalExpenses.push({id:'expense-travel',category:'Travel'});
  const travelIndex=S.personalExpenseCategories.indexOf('Travel');
  nodes[`personal-expense-category-edit-${travelIndex}`]={value:'Trips'};
  assert.equal(expenses.personalExpenseRenameCategory(travelIndex),true);
  assert.ok(S.personalExpenseCategories.includes('Trips'));
  assert.equal(S.personalExpenses[0].category,'Trips');
  const tripsIndex=S.personalExpenseCategories.indexOf('Trips');
  assert.equal(expenses.personalExpenseDeleteCategory(tripsIndex),true);
  assert.ok(!S.personalExpenseCategories.includes('Trips'));
  assert.equal(S.personalExpenses[0].category,'Other');
});

test('category names are unique and the last category cannot be removed', () => {
  const {S,expenses,nodes} = makeExpenses();
  expenses.personalExpenseEnsureCategories();
  nodes['personal-expense-new-category']={value:'food'};
  assert.equal(expenses.personalExpenseAddCategory(),false);
  S.personalExpenseCategories=['Only'];
  assert.equal(expenses.personalExpenseDeleteCategory(0),false);
  assert.deepEqual(Array.from(S.personalExpenseCategories),['Only']);
});
