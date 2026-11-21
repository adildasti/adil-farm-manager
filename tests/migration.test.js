const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers');

const ctx = load('app.js', [
  'afmDefaultSeason','defaultState','normalizeStateShape','uid','afmRefKey','afmCloneState',
  'afmRepairDuplicateIds','afmAddMigrationWarning','afmEnsureFieldPlaceholder','afmEnsureCropPlaceholder',
  'afmRepairReferencesToDuplicateIds',
  'afmNormalizeRecordReferences','afmNormalizeReferences','afmRepairLinkedCycleIds','afmFieldIdsFor','afmCropIdFor',
  'afmRepairInventedFieldDefaults','afmMigrateInventedFieldDefaults','afmClampPct','afmIsMoneyActivity','pctVal','shareAmount',
  'afmPartnerShareRows','afmPartnerShareAmount','afmPrimaryPartnerId','afmPartnerLabel','afmSettlementPartnerId','afmSettlementPartnerLabel','afmActivityBalanceContribution','afmYieldPartnerRatio','afmSettlementAllocatedAmount',
  'afmAllocatedToActivity','afmSettlementItemsForPartner','afmPlanSettlementAllocations','afmMigrateSettlementAllocations','activityHasFieldOverlap','cycleMatchesActivity',
  'afmNormalizePartnerShares','afmNormalizePartnerFieldAssignments','afmPrepareFarmState','afmApplyIdentityMigration',
  'afmCollectIntegrityIssues'
], { statements:[/const AFM_ARRAY_KEYS = \[/,/let _uidSeq = 0;/] });

function populatedLegacyFarm() {
  return {
    fields:[
      {id:'field-1',name:'North Block',location:'River side',acres:12,costPerAcre:25000,yieldPerAcre:7,profitPerAcre:20000},
      {id:'field-1',name:'West Block',location:'Canal side',acres:8,costPerAcre:31000,yieldPerAcre:9.5,profitPerAcre:42000},
      {id:'field-3',name:'East Block',location:'Canal side',acres:5,costPerAcre:null,yieldPerAcre:null,profitPerAcre:null}
    ],
    crops:[
      {id:'crop-1',name:'Wheat',season:'Rabi',days:130},
      {id:'crop-1',name:'Cotton',season:'Kharif',days:165}
    ],
    partners:[{id:'partner-1',name:'Amina',share:60,assignedFields:['field-1']},{id:'partner-2',name:'Bilal',share:40,assignedFields:['field-3']}],
    cycles:[
      {id:'cycle-1',crop:'Wheat',fields:['North Block'],start:'2025-11-01',harvest:'2026-03-15'},
      {id:'cycle-1',crop:'Cotton',fields:['West Block'],start:'2026-04-15',harvest:'2026-10-01'}
    ],
    activities:[
      {id:'activity-1',type:'Fertilizer',fields:['North Block'],crop:'Wheat',cycleId:'cycle-1',date:'2026-01-12',amount:42000,unit:'Rs',ownerPct:50,partnerPct:50,paidBy:'owner'},
      {id:'activity-2',type:'Spray',fields:['West Block'],crop:'Cotton',cycleId:'cycle-1',date:'2026-07-10',amount:18000,unit:'Rs',ownerPct:50,partnerPct:50,paidBy:'partner'}
    ],
    tasks:[{id:'task-1',fields:['East Block'],crop:'Wheat',cycleId:'cycle-1'}],
    settlements:[{id:'payment-1',from:'partner',amount:10000,date:'2026-02-01'}],
    dataMeta:{migrations:{}}
  };
}

test('populated legacy farm migrates name links to IDs and retains every transaction', () => {
  const state = populatedLegacyFarm();
  ctx.afmApplyIdentityMigration(state);
  const north = state.fields.find(f => f.name === 'North Block');
  const west = state.fields.find(f => f.name === 'West Block');
  const wheat = state.crops.find(c => c.name === 'Wheat');
  const cotton = state.crops.find(c => c.name === 'Cotton');
  const northAct = state.activities.find(a => a.id === 'activity-1');
  const westAct = state.activities.find(a => a.id === 'activity-2');

  assert.equal(state.activities.length, 2);
  assert.equal(state.cycles.length, 2);
  assert.equal(northAct.fieldIds[0], north.id);
  assert.equal(westAct.fieldIds[0], west.id);
  assert.equal(northAct.cropId, wheat.id);
  assert.equal(westAct.cropId, cotton.id);
  assert.equal(northAct.cycleId, state.cycles.find(c => c.crop === 'Wheat').id);
  assert.equal(westAct.cycleId, state.cycles.find(c => c.crop === 'Cotton').id);
  assert.equal(northAct.unit, 'money');
  assert.equal(northAct.isMoney, true);
  assert.deepEqual(JSON.parse(JSON.stringify([north.costPerAcre,north.yieldPerAcre,north.profitPerAcre])),[null,null,null]);
  assert.deepEqual(JSON.parse(JSON.stringify([state.fields.find(f=>f.name==='East Block').costPerAcre,state.fields.find(f=>f.name==='East Block').yieldPerAcre])),[null,null]);
  assert.ok(state.dataMeta.repairLog.some(x => x.fieldId === north.id));
  assert.notEqual(state.fields[0].id,state.fields[1].id);
  assert.notEqual(state.crops[0].id,state.crops[1].id);
  assert.notEqual(state.cycles[0].id,state.cycles[1].id);
  assert.deepEqual(JSON.parse(JSON.stringify(state.partners[0].assignedFields)),[north.id]);
  assert.deepEqual(JSON.parse(JSON.stringify(state.partners[1].assignedFields)),[state.fields.find(f=>f.name==='East Block').id]);
  assert.equal(state.settlements.length,1);
  ctx.S = state;
  assert.equal(ctx.afmMigrateSettlementAllocations(state),true);
  assert.deepEqual(JSON.parse(JSON.stringify(state.settlements[0].allocations)),[]);
  assert.equal(state.settlements[0].unallocatedAmount,10000);
  assert.match(state.dataMeta.migrationWarnings.find(w=>w.settlementId==='payment-1').reason,/assign it to the correct partner/);
  const issues = [...ctx.afmCollectIntegrityIssues(state)];
  assert.equal(issues.filter(x=>!x.startsWith('Migration review')).length,0);
  assert.ok(issues.some(x=>/Migration review.*settlements.*assign it to the correct partner/.test(x)));
});

test('single-partner legacy payments migrate into item allocations', () => {
  const state = {
    partners:[{id:'p1',name:'Amina',share:100}],
    activities:[{id:'a1',type:'Fertilizer',amount:200,unit:'money',ownerPct:50,partnerPct:50,paidBy:'owner',date:'2026-01-01'}],
    settlements:[{id:'s1',from:'partner',amount:75,date:'2026-02-01'}],dataMeta:{migrations:{}}
  };
  ctx.S = state;
  assert.equal(ctx.afmMigrateSettlementAllocations(state),true);
  assert.deepEqual(JSON.parse(JSON.stringify(state.settlements[0].allocations)),[{activityId:'a1',partnerId:'p1',amount:75}]);
  assert.equal(state.settlements[0].unallocatedAmount,0);
  const item = ctx.afmSettlementItemsForPartner('p1','',state)[0];
  assert.equal(item.settledAmount,75);
  assert.equal(item.remainingAmount,25);
  assert.equal(ctx.afmSettlementAllocatedAmount(state.settlements[0],'p1',state),75);
});

test('partner balances split across all partners and partial settlements close only allocated amounts', () => {
  const state = {
    fields:[{id:'f1',name:'North'}],
    partners:[{id:'p1',name:'Amina',share:75},{id:'p2',name:'Bilal',share:25}],
    activities:[{id:'a1',type:'Fertilizer',fieldIds:['f1'],fields:['North'],amount:100,unit:'money',ownerPct:60,partnerPct:40,paidBy:'owner',date:'2026-01-01'}],
    settlements:[{id:'s1',partnerId:'p1',from:'partner',amount:12,allocations:[{activityId:'a1',partnerId:'p1',amount:12}],unallocatedAmount:0}],
    dataMeta:{migrations:{}}
  };
  const prepared = ctx.afmPrepareFarmState(state);
  const activity = prepared.activities[0];
  assert.equal(ctx.afmPartnerShareAmount(activity,'p1',prepared),30);
  assert.equal(ctx.afmPartnerShareAmount(activity,'p2',prepared),10);
  const a1 = ctx.afmSettlementItemsForPartner('p1','',prepared)[0];
  const a2 = ctx.afmSettlementItemsForPartner('p2','',prepared)[0];
  assert.equal(a1.settledAmount,12);
  assert.equal(a1.remainingAmount,18);
  assert.equal(a1.settlementStatus,'partial');
  assert.equal(a2.settledAmount,0);
  assert.equal(a2.remainingAmount,10);
  assert.equal(ctx.afmSettlementAllocatedAmount(prepared.settlements[0],'p1',prepared),12);
  assert.equal(ctx.afmSettlementAllocatedAmount(prepared.settlements[0],'p2',prepared),0);
});

test('cycle and activity matching uses field and crop IDs before names', () => {
  const state = {fields:[{id:'f1',name:'North'},{id:'f2',name:'North'}],crops:[{id:'c1',name:'Wheat'},{id:'c2',name:'Wheat'}],cycles:[]};
  ctx.S = state;
  const activity = {fieldIds:['f1'],fields:['North'],cropId:'c1',crop:'Wheat'};
  const cycle = {fieldIds:['f1'],fields:['North'],cropId:'c1',crop:'Wheat'};
  assert.equal(ctx.activityHasFieldOverlap(activity,cycle),true);
  assert.equal(ctx.cycleMatchesActivity(cycle,activity,false),true);
  assert.equal(ctx.activityHasFieldOverlap(activity,{fieldIds:['f2'],fields:['North']}),false);
  assert.equal(ctx.cycleMatchesActivity({...cycle,cropId:'c2'},activity,false),false);
});

test('invented per-acre defaults are removed individually without clearing edited values', () => {
  const state = {fields:[
    {id:'f1',name:'North',costPerAcre:25000,yieldPerAcre:9,profitPerAcre:20000},
    {id:'f2',name:'South',costPerAcre:31000,yieldPerAcre:7,profitPerAcre:22000}
  ],dataMeta:{}};
  const repaired = ctx.afmRepairInventedFieldDefaults(state);
  assert.deepEqual([state.fields[0].costPerAcre,state.fields[0].yieldPerAcre,state.fields[0].profitPerAcre],[null,9,null]);
  assert.deepEqual([state.fields[1].costPerAcre,state.fields[1].yieldPerAcre,state.fields[1].profitPerAcre],[31000,null,22000]);
  assert.deepEqual(JSON.parse(JSON.stringify(repaired.map(x=>x.cleared))),[['costPerAcre','profitPerAcre'],['yieldPerAcre']]);
});

test('invented-default migration repairs old data even when earlier migration markers are already set', () => {
  const state = {fields:[{id:'f1',name:'North',costPerAcre:25000,yieldPerAcre:7,profitPerAcre:20000}],dataMeta:{migrations:{fieldCropIdsV1:true,inventedFieldDefaultsV1:true}}};
  assert.equal(ctx.afmMigrateInventedFieldDefaults(state),true);
  assert.deepEqual([state.fields[0].costPerAcre,state.fields[0].yieldPerAcre,state.fields[0].profitPerAcre],[null,null,null]);
  assert.equal(ctx.afmMigrateInventedFieldDefaults(state),false);
});

test('crop tracker records migrate legacy field and crop names to IDs and retain snapshots', () => {
  const trackerCtx = load('crop-tracker.js',['afmMigrateCropTrackerReferences'],{globals:{afmRefKey:ctx.afmRefKey}});
  const farm = {fields:[{id:'f1',name:'North'}],crops:[{id:'c1',name:'Wheat'}],cycles:[{id:'cy1'}]};
  const saved = {trackers:{t1:{id:'t1',crop:'Wheat',fields:['North'],cycleId:'cy1',log:[{item:'seed'}]}}};
  assert.equal(trackerCtx.afmMigrateCropTrackerReferences(saved,farm),true);
  assert.equal(saved.trackers.t1.fieldIds[0],'f1');
  assert.equal(saved.trackers.t1.cropId,'c1');
  assert.equal(saved.trackers.t1.fields[0],'North');
  assert.equal(saved.trackers.t1.log[0].item,'seed');
  assert.equal(trackerCtx.afmMigrateCropTrackerReferences(saved,farm),false);
});

test('ambiguous duplicate ID references stay intact and create a review warning', () => {
  const state = {
    fields:[{id:'f1',name:'North'},{id:'f1',name:'West'}],
    activities:[{id:'a1',fieldIds:['f1'],amount:100,unit:'money'}],
    dataMeta:{migrations:{}}
  };
  ctx.afmApplyIdentityMigration(state);
  assert.equal(state.activities[0].fieldIds[0],state.fields[0].id);
  assert.ok(state.dataMeta.migrationWarnings.some(w=>w.recordId==='a1' && w.entity==='field'));
});

test('duplicate activity IDs remain unique and ambiguous settlement allocation links are flagged', () => {
  const state = {
    activities:[{id:'a1',type:'Fertilizer'},{id:'a1',type:'Sale'}],
    settlements:[{id:'s1',amount:10,allocations:[{activityId:'a1',amount:10}]}],
    dataMeta:{migrations:{}}
  };
  const repairs = ctx.afmRepairDuplicateIds(state);
  ctx.afmRepairReferencesToDuplicateIds(state,repairs);
  assert.notEqual(state.activities[0].id,state.activities[1].id);
  assert.equal(state.settlements[0].allocations[0].activityId,'a1');
  assert.ok(state.dataMeta.migrationWarnings.some(w=>w.recordId==='s1'&&w.entity==='activity'));
});

test('ambiguous duplicate cycle references are surfaced rather than assigned by array order', () => {
  const state = {
    cycles:[{id:'c1',crop:'Wheat',fieldIds:[]},{id:'c1',crop:'Wheat',fieldIds:[]}],
    tasks:[{id:'t1',cycleId:'c1'}],dataMeta:{migrations:{}}
  };
  const repairs = ctx.afmRepairDuplicateIds(state);
  ctx.afmRepairLinkedCycleIds(state,repairs);
  assert.equal(state.tasks[0].cycleId,'c1');
  assert.ok(state.dataMeta.migrationWarnings.some(w=>w.recordId==='t1'&&w.entity==='cycle'));
});

test('scalar field snapshots migrate to field IDs, and yield partner portions follow field assignments', () => {
  const state = {
    fields:[{id:'f1',name:'North'},{id:'f2',name:'South'}],
    crops:[{id:'c1',name:'Wheat'}],
    partners:[{id:'p1',name:'Amina',share:75,assignedFields:['f1']},{id:'p2',name:'Bilal',share:25,assignedFields:['f2']}],
    wxActionLog:[{id:'w1',fields:'North, South',crop:'Wheat'}],
    harvestDist:[{id:'h1',fieldIds:['f1','f2'],fields:['North','South'],ownerPct:60,partnerTakes:40}],
    dataMeta:{migrations:{}}
  };
  ctx.S = state;
  const prepared = ctx.afmPrepareFarmState(state);
  assert.deepEqual(JSON.parse(JSON.stringify(prepared.wxActionLog[0].fieldIds)),['f1','f2']);
  assert.equal(prepared.wxActionLog[0].fields,'North, South');
  assert.equal(prepared.wxActionLog[0].cropId,'c1');
  assert.equal(ctx.afmYieldPartnerRatio(prepared.harvestDist[0],'p1',prepared),0.75);
  assert.equal(ctx.afmYieldPartnerRatio(prepared.harvestDist[0],'p2',prepared),0.25);
});

test('migration is repeatable and does not duplicate or rewrite the repaired data', () => {
  const state = populatedLegacyFarm();
  ctx.afmApplyIdentityMigration(state);
  const first = JSON.stringify(state);
  assert.equal(ctx.afmApplyIdentityMigration(state),false);
  assert.equal(JSON.stringify(state),first);
});

test('crop catalogue normalization preserves custom records and existing crop IDs', () => {
  const cropCtx = load('app.js', ['afmNormalizeSupportedCrops'], {
    globals:{S:{crops:[{id:'saved-crop-id',name:'Local Sorghum',days:95}],fieldObservations:[]},save(){},FARM_SETTINGS:{get:k=>k==='agronomyRegion'?'other':''}}
  });
  cropCtx.afmNormalizeSupportedCrops();
  assert.equal(cropCtx.S.crops.length,1);
  assert.equal(cropCtx.S.crops[0].id,'saved-crop-id');
  assert.equal(cropCtx.S.crops[0].name,'Local Sorghum');
});

test('manual mandi prices stay isolated by region and currency profile', () => {
  const settings = {marketCountry:'Pakistan',marketRegion:'Multan',currency:'PKR',agronomyRegion:'south-punjab'};
  const state = {mandiOverrides:{},mandiOverridesByProfile:{},dataMeta:{}};
  const marketCtx = load('app.js',['afmCurrencyLabel','afmMandiProfileKey','afmMandiOverridesForProfile','afmSetMandiOverride','afmHasBuiltInMandiPrices'],{
    globals:{S:state,FARM_SETTINGS:{get:key=>key?settings[key]:settings},MARKET_INTEL:{isSouthPunjabMarket:()=>settings.agronomyRegion==='south-punjab' && settings.marketCountry==='Pakistan'},save(){}}
  });
  assert.equal(marketCtx.afmSetMandiOverride('Wheat',4100),true);
  settings.marketRegion='Lahore';
  assert.equal(Object.keys(marketCtx.afmMandiOverridesForProfile()).length,0);
  assert.equal(marketCtx.afmSetMandiOverride('Wheat',4500),true);
  settings.marketRegion='Multan';
  assert.equal(marketCtx.afmMandiOverridesForProfile().Wheat,4100);
  assert.equal(marketCtx.afmHasBuiltInMandiPrices(),true);
  settings.currency='USD';
  assert.equal(marketCtx.afmHasBuiltInMandiPrices(),false);
  settings.currency='PKR'; settings.agronomyRegion='other';
  assert.equal(marketCtx.afmHasBuiltInMandiPrices(),false);
});
