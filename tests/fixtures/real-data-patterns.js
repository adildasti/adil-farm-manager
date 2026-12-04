// Shapes copied from a real backup (ids shortened, names anonymised). Used by tests that must behave like real data:
// Khata payments already marked "Bank transfer" but never linked to a bank row, a waiver, partner settlements, and
// bank accounts that so far only hold opening balances.
module.exports = function realDataPatterns() {
  return {
    bankAccounts:[{id:'acc-main',name:'Main account',bankName:'UBL'},{id:'acc-wife',name:'Family account',bankName:'UBL'},{id:'acc-cash',name:'Cash',bankName:''}],
    bankTransactions:[
      {id:'open-main',accountId:'acc-main',kind:'opening',direction:'in',amount:110175,date:'2026-12-03',description:'Opening balance',category:'opening',reconciled:false},
      {id:'open-wife',accountId:'acc-wife',kind:'opening',direction:'in',amount:68000,date:'2026-12-03',description:'Opening balance',category:'opening',reconciled:false},
    ],
    bankReconciliations:[],
    partners:[{id:'p1',name:'Partner One'}],
    khataParties:[{id:'party-bore',name:'Bore contractor'},{id:'party-solar',name:'Solar supplier'},{id:'party-fuel',name:'Fuel account'}],
    khataEntries:[
      {id:'k135',partyId:'party-bore',date:'2026-12-03',sign:1,mode:'money',amount:135000,method:'Bank transfer',note:''},
      {id:'k62',partyId:'party-solar',date:'2026-12-03',sign:1,mode:'money',amount:62000,method:'Bank transfer',note:'Online transfer'},
      {id:'k900',partyId:'party-fuel',date:'2026-12-02',sign:1,mode:'money',amount:900,method:'Bank transfer',note:'Mobile package'},
      {id:'kwaive',partyId:'party-bore',date:'2026-12-03',sign:1,mode:'adjust',amount:4000,method:'',writeoff:true,note:'Balance waived by party'},
    ],
    settlements:[
      {id:'s-in',from:'partner',partnerId:'p1',amount:55800,date:'2026-12-01',allocations:[]},
      {id:'s-out',from:'owner',partnerId:'p1',amount:30000,date:'2026-03-31',allocations:[]},
      {id:'s-grain',from:'partner',partnerId:'p1',amount:0,date:'2026-05-01',harvestTransfer:{kg:100}},
    ],
    activities:[], inputPurchases:[],
  };
};
