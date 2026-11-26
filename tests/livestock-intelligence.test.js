const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../livestock-core.js');
globalThis.LIVESTOCK_CORE = L;
const LI = require('../livestock-intelligence.js');
const DB = require('../knowledge/crop-intelligence-database/villicus-crop-knowledge.json');
const SCHEDULES = DB.livestock_lifecycle_templates;

const TODAY = '2026-11-25';
L.setClock(() => new Date(2026, 10, 25, 12, 0, 0));
const ok = result => { assert.equal(result.ok, true, JSON.stringify(result.errors)); return result; };
const group = (state, name, classId, species, openedOn, mode) => ok(L.addGroup(state, { name, classId, species, openedOn, mode })).group;
const event = (state, g, type, date, extra = {}) => ok(L.addEvent(state, Object.assign({ type, groupId: g.id, date }, extra)));

test('arrival and rolling care tasks use the canonical schedule data and stable dates', () => {
  const state = { livestock: null, tasks: [] };
  const g = group(state, 'Calves', 'calf', 'cow', '2026-11-01', 'sampled');
  event(state, g, 'arrival', '2026-11-20', { count: 5, amount: 500000, avgWeightKg: 110, ageDays: 220 });

  const tasks = LI.buildTasks(state, g.id, TODAY, SCHEDULES);
  assert.ok(tasks.some(t => t.livestockTemplateTaskId === 'arrival-baseline' && t.dueDate === '2026-11-20'));
  assert.ok(tasks.some(t => t.livestockTemplateTaskId === 'arrival-day3' && t.dueDate === '2026-11-23'));
  assert.ok(tasks.some(t => t.livestockTemplateTaskId === 'arrival-day7' && t.dueDate === '2026-11-27'));
  assert.ok(tasks.some(t => t.livestockScheduleId === 'calf-weekly-review' && t.dueDate === '2026-11-30'));
  assert.ok(tasks.every(t => t.taskType === 'livestock' && t.cat === 'Livestock' && t.sourceIds.length));

  state.tasks.push(...LI.newTasks(state, g.id, TODAY, SCHEDULES));
  assert.equal(LI.newTasks(state, g.id, '2026-11-26', SCHEDULES).length, 0, 'reopening the screen tomorrow does not shift and duplicate weekly reminders');
});

test('newborn tasks attach to offspring, while post-calving reminders attach to the dam', () => {
  const state = { livestock: null, tasks: [] };
  const g = group(state, 'Milkers', 'dairy', 'cow', '2026-01-01');
  const dam = ok(L.addAnimal(state, { groupId: g.id, tag: 'C1', sex: 'F', entryType: 'existing', entryDate: '2026-01-01', amount: 0 })).animal;
  event(state, g, 'birth', TODAY, { animalId: dam.id, alive: 1, females: 1, males: 0 });

  const tasks = LI.buildTasks(state, g.id, TODAY, SCHEDULES);
  const newborn = tasks.find(t => t.livestockScheduleId === 'calf-newborn-care');
  const postpartum = tasks.find(t => t.livestockScheduleId === 'dairy-post-calving-care');
  assert.equal(newborn.livestockAnimalName, 'C1-1');
  assert.equal(postpartum.livestockAnimalName, 'C1');
  assert.equal(newborn.livestockAnchorEventId, postpartum.livestockAnchorEventId);
});

test('pre-calving tasks wait for confirmed pregnancy and use a due window', () => {
  const state = { livestock: null, tasks: [] };
  const g = group(state, 'Cow herd', 'dairy', 'cow', '2026-01-01');
  const cow = ok(L.addAnimal(state, { groupId: g.id, tag: 'C2', sex: 'F', entryType: 'existing', entryDate: '2026-01-01', amount: 0 })).animal;
  event(state, g, 'breed', '2026-01-15', { animalId: cow.id, method: 'Natural' });
  assert.equal(LI.buildTasks(state, g.id, '2026-09-25', SCHEDULES).some(t => t.livestockScheduleId === 'dairy-pre-calving-window'), false);
  event(state, g, 'pregcheck', '2026-02-15', { animalId: cow.id, result: 'Pregnant', method: 'Vet' });
  const tasks = LI.buildTasks(state, g.id, '2026-09-25', SCHEDULES).filter(t => t.livestockScheduleId === 'dairy-pre-calving-window');
  assert.deepEqual(tasks.map(t => t.dueDate).sort(), ['2026-10-01', '2026-10-15', '2026-10-22']);
  assert.ok(tasks.every(t => t.livestockAnimalName === 'C2'));
});

test('closed groups and empty groups create no new reminders; schedule expansion stays data-driven', () => {
  const state = { livestock: null, tasks: [] };
  const g = group(state, 'Flock', 'sheep', 'sheep', '2026-11-01', 'headcount');
  assert.deepEqual(LI.buildTasks(state, g.id, TODAY, SCHEDULES), []);
  event(state, g, 'arrival', '2026-11-20', { count: 3, amount: 30000, avgWeightKg: 30, ageDays: 200 });
  const extra = { id: 'test-extra-weekly', class_ids: ['sheep'], domain_ids: ['sheep-farming'], schedule_type: 'rolling', status: 'active_reference', tasks: [{ id: 'test-extra-task', offset_days: 2, repeat_every_days: 7, repeat_count: 3, title: 'Added from data', action: 'Observe the group.', check: 'Record what you see.', avoid: 'Do not guess.', small_win: 'Use a notebook.', source_ids: ['fao-farm-business-school-budgeting'] }] };
  const all = LI.buildTasks(state, g.id, TODAY, [...SCHEDULES, extra]);
  assert.ok(all.some(t => t.title === 'Added from data'));
  event(state, g, 'sale', TODAY, { count: 3, amount: 36000 });
  ok(L.closeGroup(state, g.id, TODAY));
  assert.deepEqual(LI.buildTasks(state, g.id, TODAY, [...SCHEDULES, extra]), []);
});

test('weather checks use a sourced dairy-cow THI screen and behavior-first prompts for other species', () => {
  const wx = { ok: true, temp: 30, rh: 80, hotSoon: false, maxNext3: 34, minNext3: 2, frost: true, rainNext3: 12 };
  const cow = { classId: 'dairy', species: 'cow' };
  const buffalo = { classId: 'dairy', species: 'buffalo' };
  const goat = { classId: 'goat', species: 'goat' };
  assert.equal(LI.weatherRisks(cow, wx, false).find(r => r.type === 'dairy-thi').value, 82.9);
  assert.equal(LI.weatherRisks({ classId: 'dairy', species: 'cow' }, { ...wx, temp: 20, rh: 50 }, false).some(r => r.type === 'dairy-thi'), false);
  assert.equal(LI.weatherRisks(buffalo, wx, false).some(r => r.type === 'dairy-thi'), false, 'cow THI cutoff is not applied to buffalo');
  assert.ok(LI.weatherRisks(buffalo, { ...wx, hotSoon: true, maxNext3: 41 }, false).some(r => r.type === 'high-heat-forecast'));
  assert.ok(LI.weatherRisks(goat, wx, false).some(r => r.type === 'wet-housing-check'));
  assert.ok(LI.weatherRisks(goat, wx, true).some(r => r.type === 'cold-newborn-check'));
  assert.deepEqual(LI.weatherRisks(cow, { ok: false }, false), []);
});

test('weight target shows a required gain pace and uses only a current per-kg Market Prices quote', () => {
  const quote = { status: 'current', price: 500, unit: 'PKR/kg liveweight' };
  const plan = LI.weightTargetPlan({ currentKg: 110, targetKg: 200, days: 90, observedAdg: 0.9, quote });
  assert.equal(plan.ok, true);
  assert.equal(plan.requiredAdg, 1);
  assert.equal(plan.paceMet, false);
  assert.equal(plan.grossAtTarget, 100000);
  assert.equal(LI.weightTargetPlan({ currentKg: 110, targetKg: 200, days: 90, quote: { ...quote, status: 'stale' } }).grossAtTarget, null);
  assert.equal(LI.weightTargetPlan({ currentKg: 110, targetKg: 200, days: 90, quote: { ...quote, unit: 'per head' } }).grossAtTarget, null);
  assert.equal(LI.weightTargetPlan({ currentKg: 200, targetKg: 180, days: 30, quote }).grossAtTarget, null, 'does not value a target weight below the current measured weight');
  assert.equal(LI.weightTargetPlan({ targetKg: 200, days: 30 }).reason, 'record_current_weight');
});

test('reverse buy plan computes buy date, itemized feed budget and missing prices without zero-filling', () => {
  const quote = { status: 'current', price: 500, unit: 'PKR/kg liveweight' };
  const feedKey = 'input.livestock.feed.concentrate';
  const plan = LI.buildBuyBudgetPlan({
    asOf: TODAY, heads: 10, entryWeightKg: 100, targetWeightKg: 200, targetDate: '2027-05-01', expectedAdg: 1,
    purchaseQuote: { status: 'current', price: 30000, unit: 'PKR/head by class' }, otherCostPerHeadDay: 10, expectedLossPct: 10,
    feedItems: [{ priceKeyId: feedKey, kgPerHeadDay: 5 }], feedQuotes: { [feedKey]: { status: 'current', price: 20, unit: 'PKR/kg as-fed' } }, saleQuote: quote
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.days, 100);
  assert.equal(plan.buyDate, '2027-01-21');
  assert.equal(plan.feedDailyCostPerHead, 100);
  assert.equal(plan.feedBudget, 100000);
  assert.equal(plan.purchaseBudget, 300000);
  assert.equal(plan.purchasePriceSource, 'market_price_quote');
  assert.equal(plan.totalBudget, 410000);
  assert.equal(plan.grossAtTarget, 900000);
  assert.equal(plan.netScenario, 490000);
  const missing = LI.buildBuyBudgetPlan({ asOf: TODAY, heads: 2, entryWeightKg: 100, targetWeightKg: 150, targetDate: '2027-02-01', expectedAdg: 0.5,
    purchasePricePerHead: 1000, feedItems: [{ priceKeyId: feedKey, kgPerHeadDay: 2 }], feedQuotes: {}, saleQuote: { ...quote, status: 'stale' } });
  assert.equal(missing.feedBudget, null);
  assert.equal(missing.totalBudget, null);
  assert.match(missing.missing.join(' '), /Market Prices/);
  assert.match(missing.missing.join(' '), /sale price/);
});

test('sell-or-keep compares incremental scenarios and requires priced feed', () => {
  const feedKey = 'input.livestock.feed.green_fodder';
  const input = { heads: 2, currentWeightKg: 100, days: 30, expectedAdg: 0.8, saleQuote: { status: 'current', price: 500, unit: 'PKR/kg liveweight' },
    futureSalePriceOverridePerKg: 520, expectedLossPct: 5, sellingCostPerHead: 1000, otherCostPerHeadDay: 20,
    feedItems: [{ priceKeyId: feedKey, kgPerHeadDay: 10 }], feedQuotes: { [feedKey]: { status: 'current', price: 20, unit: 'PKR/kg as-fed' } } };
  const result = LI.sellVsKeep(input);
  assert.equal(result.ok, true);
  assert.equal(result.sellNowNet, 98000);
  assert.equal(result.futureWeightKg, 124);
  assert.equal(result.holdingCost, 13200);
  assert.equal(result.keepNet, 107412);
  assert.equal(result.incremental, 9412);
  assert.equal(result.futurePriceAssumesCurrent, false);
  const missing = LI.sellVsKeep({ ...input, feedQuotes: {} });
  assert.equal(missing.ok, false);
  assert.match(missing.errors.join(' '), /feed prices/);
});
