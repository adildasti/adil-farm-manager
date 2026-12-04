const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

test('partner-to-owner settlement records an incoming owner bank movement', () => {
  const calls = [];
  const elements = {
    'pco-partner':{value:'p1'},
    'pco-method':{value:'cash'},
    'pco-from':{value:'partner'},
    'pco-amount':{value:'100'},
    'pco-date':{value:'2026-12-01'},
    'pco-note':{value:'Deposit'},
    'pco-bank-account':{value:'a1'},
  };
  const ctx=load('partner-reconciliation.js',['pcoSaveSettlement'],{globals:{
    S:{partners:[{id:'p1',name:'Partner'}],settlements:[],partnerAdjustments:[]},
    document:{getElementById:id=>elements[id] || null,querySelectorAll:()=>[]},
    _pcoPendingCorrectionId:'',
    pcoMoneyBalance:()=>100,
    afmSettlementItemsForPartner:()=>[],
    pcoSelectedSettlementItems:()=>[],
    afmPlanSettlementAllocations:()=>({allocations:[]}),
    pcoMoney:value=>Math.round(Number(value)*100)/100,
    uid:()=> 'settlement-1',
    bankApplyOwnerMovement:(record,options)=>{calls.push({record,options});return {ok:true,transaction:{id:'bank-1'}};},
    pcoMarkReconciled(){}, save(){}, closeGenericModal(){}, renderSettlementPage(){}, renderDash(){}, toast(){},
    afmRoundMoney:value=>Math.round(Number(value)*100)/100,
    fmtRs:value=>`PKR ${value}`,
  }});

  ctx.pcoSaveSettlement();

  assert.equal(calls.length,2,'validate first, then commit the bank movement');
  assert.equal(calls[0].options.dryRun,true);
  assert.equal(calls[1].options.confirmed,true);
  assert.equal(calls[1].options.accountId,'a1');
  assert.equal(calls[1].options.direction,'in');
  assert.equal(ctx.S.settlements[0].from,'partner');
  assert.equal(ctx.S.settlements[0].method,'Cash / bank');
});

test('settlement account choice labels partner receipts as deposits into the owner account', () => {
  const wrap={innerHTML:''};
  const ctx=load('partner-reconciliation.js',['pcoRefreshOwnerBankAccountField'],{globals:{
    document:{getElementById:id=>id==='pco-bank-account-wrap'?wrap:id==='pco-amount'?{value:'25'}:null},
    bankOwnerMovementField:(_id,label)=>label,
  }});
  ctx.pcoRefreshOwnerBankAccountField('cash','partner');
  assert.equal(wrap.innerHTML,'Deposited into');
  ctx.pcoRefreshOwnerBankAccountField('cash','owner');
  assert.equal(wrap.innerHTML,'Paid from');
});
