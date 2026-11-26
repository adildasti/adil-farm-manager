/* ================================================================
   VILLICUS LIVESTOCK CORE  (pure logic, no DOM)
   ----------------------------------------------------------------
   Model:   Class -> Group (batch / herd / flock) -> Animal (optional)
   Truth:   S.livestock.events is the only source of truth for counts,
            money and history. Animal status / group are caches that
            rebuild() recomputes from events after every change.
   Money:   Livestock keeps its own books here. It is NOT posted into
            S.activities, because that ledger splits every money row
            between owner and partners.
   Medical: this module records what was done; it never recommends a
            drug, dose or treatment. Guidance comes from the knowledge
            base (Step 2).
   Phase boundaries below are structural defaults, not sourced advice.
   ================================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.LIVESTOCK_CORE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------- dates
  const MS_DAY = 86400000;
  const pad = n => String(n).padStart(2, '0');
  const isISO = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
    && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
  const dayNum = s => Math.floor(Date.parse(s + 'T00:00:00Z') / MS_DAY);
  const dayStr = n => new Date(n * MS_DAY).toISOString().slice(0, 10);
  const diffDays = (a, b) => dayNum(b) - dayNum(a);
  const addDays = (s, n) => dayStr(dayNum(s) + n);
  let clock = () => new Date();
  function setClock(fn) { clock = fn || (() => new Date()); }
  function todayISO() { const d = clock(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }

  let idGen = null, idSeq = 0;
  function setIdGenerator(fn) { idGen = fn || null; }
  function newId() {
    if (idGen) return String(idGen());
    idSeq++;
    return 'ls' + Date.now().toString(36) + idSeq.toString(36) + Math.random().toString(36).slice(2, 6);
  }
  const nowStamp = () => clock().toISOString();
  const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const sum = (arr, f) => arr.reduce((t, x) => t + (Number(f ? f(x) : x) || 0), 0);

  // ----------------------------------------------------- class templates
  // Midpoints keep older screens compatible; the range is what farmers should plan around.
  // Values are approximate and vary by breed, sire, parity and management.
  const GESTATION = { cow: 283, buffalo: 310, goat: 150, sheep: 147 };
  const GESTATION_RANGE = { cow: [280, 290], buffalo: [305, 318], goat: [145, 155], sheep: [144, 150] };
  const MODES = {
    headcount: { name: 'Headcount', note: 'Counts only. Best for poultry flocks.' },
    sampled: { name: 'Group with sample weights', note: 'Counts and sampled weights. Best for fattening batches.' },
    individual: { name: 'Individual animals', note: 'Each animal has its own tag and history. Best for milkers and breeders.' }
  };
  const COST_CATS = ['labour', 'transport', 'shelter', 'utilities', 'other'];
  const COST_CAT_LABEL = { labour: 'Labour', transport: 'Transport', shelter: 'Shelter / bedding', utilities: 'Water / electricity', other: 'Other' };
  const PRODUCTS = ['milk', 'eggs', 'manure', 'other'];
  const PRODUCT_LABEL = { milk: 'Milk', eggs: 'Eggs', manure: 'Manure', other: 'Other product' };

  const AGE_SMALL = [
    { id: 'newborn', name: 'Newborn', from: 0, to: 7 },
    { id: 'prewean', name: 'Pre-weaning', from: 8, to: 90 },
    { id: 'grower', name: 'Weaned grower', from: 91, to: 240 },
    { id: 'young', name: 'Young stock', from: 241, to: 540 },
    { id: 'adult', name: 'Adult', from: 541, to: null }
  ];
  const AGE_CATTLE_YOUNG = [
    { id: 'newborn', name: 'Newborn', from: 0, to: 7 },
    { id: 'prewean', name: 'Pre-weaning', from: 8, to: 90 },
    { id: 'grower', name: 'Growing calf', from: 91, to: 365 },
    { id: 'older', name: 'Over 12 months', from: 366, to: null }
  ];
  const AGE_DAIRY = [
    { id: 'newborn', name: 'Newborn', from: 0, to: 7 },
    { id: 'prewean', name: 'Pre-weaning', from: 8, to: 90 },
    { id: 'grower', name: 'Growing calf', from: 91, to: 365 },
    { id: 'heifer', name: 'Heifer', from: 366, to: 730 },
    { id: 'adult', name: 'Adult', from: 731, to: null }
  ];
  const AGE_POULTRY = [
    { id: 'brooding', name: 'Brooding', from: 0, to: 28 },
    { id: 'growing', name: 'Growing', from: 29, to: 149 },
    { id: 'laying', name: 'Laying age', from: 150, to: null }
  ];

  const RUMINANT_FEEDS = ['Concentrate / wanda', 'Green fodder', 'Silage', 'Wheat straw (bhusa)', 'Cottonseed cake (khal)', 'Grain / maize', 'Minerals', 'Other'];
  const POULTRY_FEEDS = ['Bagged feed', 'Home-mix', 'Grain', 'Kitchen / farm scraps', 'Other'];

  const CLASSES = {
    goat: { id: 'goat', name: 'Goats', emoji: '🐐', species: [['goat', 'Goat']], defaultMode: 'individual', modes: ['individual', 'sampled', 'headcount'],
      agePhases: AGE_SMALL, adaptDays: 21, maxKg: 200, maxMilkSession: 6, feeds: RUMINANT_FEEDS, repro: true, milk: true, eggs: false, fattening: true,
      events: ['arrival', 'purchasecheck', 'birth', 'weigh', 'feed', 'health', 'breed', 'pregcheck', 'dryoff', 'milk', 'productsale', 'cost', 'sale', 'mortality', 'transfer', 'note'] },
    sheep: { id: 'sheep', name: 'Sheep', emoji: '🐑', species: [['sheep', 'Sheep']], defaultMode: 'individual', modes: ['individual', 'sampled', 'headcount'],
      agePhases: AGE_SMALL, adaptDays: 21, maxKg: 200, maxMilkSession: 4, feeds: RUMINANT_FEEDS, repro: true, milk: false, eggs: false, fattening: true,
      events: ['arrival', 'purchasecheck', 'birth', 'weigh', 'feed', 'health', 'breed', 'pregcheck', 'productsale', 'cost', 'sale', 'mortality', 'transfer', 'note'] },
    calf: { id: 'calf', name: 'Calves (rearing / fattening)', emoji: '🐂', species: [['cow', 'Cattle'], ['buffalo', 'Buffalo']], defaultMode: 'sampled', modes: ['sampled', 'individual', 'headcount'],
      agePhases: AGE_CATTLE_YOUNG, adaptDays: 21, maxKg: 900, maxMilkSession: 0, feeds: RUMINANT_FEEDS, repro: false, milk: false, eggs: false, fattening: true,
      events: ['arrival', 'purchasecheck', 'birth', 'weigh', 'feed', 'health', 'productsale', 'cost', 'sale', 'mortality', 'transfer', 'note'] },
    dairy: { id: 'dairy', name: 'Milking cows & buffalo', emoji: '🐄', species: [['cow', 'Cow'], ['buffalo', 'Buffalo']], defaultMode: 'individual', modes: ['individual'],
      agePhases: AGE_DAIRY, adaptDays: 21, maxKg: 1100, maxMilkSession: 40, feeds: RUMINANT_FEEDS, repro: true, milk: true, eggs: false, fattening: false,
      events: ['arrival', 'purchasecheck', 'birth', 'weigh', 'feed', 'health', 'breed', 'pregcheck', 'dryoff', 'milk', 'productsale', 'cost', 'sale', 'mortality', 'transfer', 'note'] },
    poultry: { id: 'poultry', name: 'Poultry', emoji: '🐔', species: [['desi', 'Desi / rural'], ['layer', 'Layer'], ['broiler', 'Broiler'], ['other', 'Other birds']], defaultMode: 'headcount', modes: ['headcount', 'sampled'],
      agePhases: AGE_POULTRY, adaptDays: 0, maxKg: 12, maxMilkSession: 0, feeds: POULTRY_FEEDS, repro: false, milk: false, eggs: true, fattening: false,
      events: ['arrival', 'purchasecheck', 'weigh', 'feed', 'health', 'eggs', 'productsale', 'cost', 'sale', 'mortality', 'note'] }
  };

  // ------------------------------------------------------- event specs
  // flow: money direction. sign: effect on head count. Fields with `modes`
  // apply only to groups in those tracking modes.
  const MORTALITY_REASONS = ['Died', 'Emergency slaughter', 'Lost / stolen', 'Used at home'];
  const HEALTH_KINDS = ['Vaccination', 'Treatment', 'Deworming', 'Examination', 'Other'];
  const ORIGINS = ['Mandi / market', 'Farm', 'Dealer', 'Neighbour', 'Other'];
  const WEIGH_METHODS = ['Scale', 'Weight tape', 'Estimate'];

  const EVENT_TYPES = {
    arrival: { label: 'Arrival', icon: '🚚', flow: 'cost', sign: 1, fields: [
      { k: 'count', l: 'Number of animals', t: 'int', min: 1, req: true, modes: ['headcount', 'sampled'] },
      { k: 'amount', l: 'Purchase cost, total', t: 'num', min: 0, req: true, money: true },
      { k: 'avgWeightKg', l: 'Average weight (kg)', t: 'num', min: 0 },
      { k: 'ageDays', l: 'Age at arrival', t: 'age' },
      { k: 'origin', l: 'Bought from', t: 'select', opts: ORIGINS },
      { k: 'seller', l: 'Seller name / place', t: 'text' },
      { k: 'note', l: 'Note', t: 'text' }] },
    purchasecheck: { label: 'Seller claim check', icon: '🔎', flow: null, sign: 0, fields: [
      { k: 'seller', l: 'Seller / source', t: 'text', req: true },
      { k: 'ageClaim', l: 'Age claimed by seller', t: 'text' },
      { k: 'ageCheck', l: 'Teeth / age clues observed', t: 'text' },
      { k: 'claimedWeightKg', l: 'Weight claimed (kg)', t: 'num', min: 0 },
      { k: 'weighedKg', l: 'Weight measured (kg)', t: 'num', min: 0 },
      { k: 'weighMethod', l: 'Weight method', t: 'select', opts: WEIGH_METHODS },
      { k: 'milkClaim', l: 'Milk claim (if relevant)', t: 'text' },
      { k: 'milkObserved', l: 'Observed milking(s)', t: 'text' },
      { k: 'pregnancyClaim', l: 'Pregnancy claim', t: 'select', opts: ['Not claimed', 'Seller says pregnant', 'Seller says open', 'Unknown'] },
      { k: 'pregnancyCheck', l: 'Independent check', t: 'select', opts: ['Not checked', 'Vet confirmed pregnant', 'Vet found not pregnant', 'Inconclusive'] },
      { k: 'healthSigns', l: 'Health, feet, mouth, dung, udder or breathing observations', t: 'text', max: 400 },
      { k: 'sourceRisk', l: 'Source / quarantine plan', t: 'text' },
      { k: 'note', l: 'Decision notes', t: 'text', max: 400 }] },
    birth: { label: 'Birth', icon: '🍼', flow: null, sign: 1, fields: [
      { k: 'animalId', l: 'Mother', t: 'animal', modes: ['individual'] },
      { k: 'alive', l: 'Born alive', t: 'int', min: 0, req: true },
      { k: 'females', l: 'Females', t: 'int', min: 0, modes: ['individual'] },
      { k: 'males', l: 'Males', t: 'int', min: 0, modes: ['individual'] },
      { k: 'stillborn', l: 'Stillborn', t: 'int', min: 0 },
      { k: 'avgBirthKg', l: 'Average birth weight (kg)', t: 'num', min: 0 },
      { k: 'note', l: 'Note', t: 'text' }] },
    weigh: { label: 'Weighing', icon: '⚖️', flow: null, sign: 0, fields: [
      { k: 'animalId', l: 'Animal (blank = group sample)', t: 'animal', modes: ['individual'] },
      { k: 'sampleN', l: 'Animals weighed', t: 'int', min: 1, modes: ['headcount', 'sampled'] },
      { k: 'avgKg', l: 'Average weight (kg)', t: 'num', min: 0, req: true },
      { k: 'method', l: 'How weighed', t: 'select', opts: WEIGH_METHODS },
      { k: 'note', l: 'Note', t: 'text' }] },
    feed: { label: 'Feed', icon: '🌾', flow: 'cost', sign: 0, fields: [
      { k: 'feedItem', l: 'Feed', t: 'select', opts: 'feeds', req: true },
      { k: 'qtyKg', l: 'Quantity (kg)', t: 'num', min: 0 },
      { k: 'amount', l: 'Cost (blank if not known)', t: 'num', min: 0, money: true },
      { k: 'note', l: 'Note', t: 'text' }] },
    health: { label: 'Health record', icon: '💉', flow: 'cost', sign: 0, fields: [
      { k: 'animalId', l: 'Animal (blank = whole group)', t: 'animal', modes: ['individual'] },
      { k: 'kind', l: 'Type', t: 'select', opts: HEALTH_KINDS, req: true },
      { k: 'what', l: 'Vaccine / product / problem', t: 'text', req: true },
      { k: 'headCount', l: 'Animals covered', t: 'int', min: 1, modes: ['headcount', 'sampled'] },
      { k: 'dose', l: 'Dose given (as instructed by vet or label)', t: 'text' },
      { k: 'vet', l: 'Vet / who advised', t: 'text' },
      { k: 'withdrawalUntil', l: 'Withdrawal ends on (from label or vet)', t: 'date' },
      { k: 'amount', l: 'Cost (blank if not known)', t: 'num', min: 0, money: true },
      { k: 'note', l: 'Note', t: 'text' }] },
    breed: { label: 'Breeding / service', icon: '💞', flow: null, sign: 0, fields: [
      { k: 'animalId', l: 'Female', t: 'animal', req: true, modes: ['individual'] },
      { k: 'method', l: 'Method', t: 'select', opts: ['Natural', 'Artificial insemination'] },
      { k: 'sire', l: 'Sire / semen', t: 'text' },
      { k: 'note', l: 'Note', t: 'text' }] },
    pregcheck: { label: 'Pregnancy check', icon: '🔍', flow: null, sign: 0, fields: [
      { k: 'animalId', l: 'Female', t: 'animal', req: true, modes: ['individual'] },
      { k: 'result', l: 'Result', t: 'select', opts: ['Pregnant', 'Not pregnant', 'Unsure'], req: true },
      { k: 'method', l: 'How checked', t: 'select', opts: ['Vet', 'Observation', 'Other'] },
      { k: 'note', l: 'Note', t: 'text' }] },
    dryoff: { label: 'Dry-off', icon: '🛑', flow: null, sign: 0, fields: [
      { k: 'animalId', l: 'Animal', t: 'animal', req: true, modes: ['individual'] },
      { k: 'note', l: 'Note', t: 'text' }] },
    milk: { label: 'Milk', icon: '🥛', flow: null, sign: 0, fields: [
      { k: 'animalId', l: 'Animal (blank = group total)', t: 'animal', modes: ['individual'] },
      { k: 'am', l: 'Morning (litres)', t: 'num', min: 0 },
      { k: 'pm', l: 'Evening (litres)', t: 'num', min: 0 },
      { k: 'note', l: 'Note', t: 'text' }] },
    eggs: { label: 'Eggs', icon: '🥚', flow: null, sign: 0, fields: [
      { k: 'collected', l: 'Eggs collected', t: 'int', min: 0, req: true },
      { k: 'broken', l: 'Broken / unsaleable', t: 'int', min: 0 },
      { k: 'note', l: 'Note', t: 'text' }] },
    productsale: { label: 'Product sale', icon: '🧺', flow: 'revenue', sign: 0, fields: [
      { k: 'product', l: 'Product', t: 'select', opts: PRODUCTS, req: true },
      { k: 'qty', l: 'Quantity', t: 'num', min: 0 },
      { k: 'unit', l: 'Unit (litres, dozen, kg ...)', t: 'text' },
      { k: 'amount', l: 'Amount received', t: 'num', min: 0, req: true, money: true },
      { k: 'buyer', l: 'Buyer', t: 'text' },
      { k: 'note', l: 'Note', t: 'text' }] },
    cost: { label: 'Other cost', icon: '🧾', flow: 'cost', sign: 0, fields: [
      { k: 'category', l: 'Category', t: 'select', opts: COST_CATS, req: true },
      { k: 'amount', l: 'Amount', t: 'num', min: 0, req: true, money: true },
      { k: 'note', l: 'Note', t: 'text' }] },
    sale: { label: 'Animal sale', icon: '💰', flow: 'revenue', sign: -1, fields: [
      { k: 'animalId', l: 'Animal sold', t: 'animal', req: true, modes: ['individual'] },
      { k: 'count', l: 'Number sold', t: 'int', min: 1, req: true, modes: ['headcount', 'sampled'] },
      { k: 'avgWeightKg', l: 'Average weight when sold (kg)', t: 'num', min: 0 },
      { k: 'amount', l: 'Amount received, total', t: 'num', min: 0, req: true, money: true },
      { k: 'buyer', l: 'Buyer', t: 'text' },
      { k: 'note', l: 'Note', t: 'text' }] },
    mortality: { label: 'Death / loss', icon: '✝️', flow: null, sign: -1, fields: [
      { k: 'animalId', l: 'Animal', t: 'animal', req: true, modes: ['individual'] },
      { k: 'count', l: 'Number', t: 'int', min: 1, req: true, modes: ['headcount', 'sampled'] },
      { k: 'reason', l: 'What happened', t: 'select', opts: MORTALITY_REASONS, req: true },
      { k: 'signs', l: 'Signs seen before (for your records)', t: 'text' },
      { k: 'note', l: 'Note', t: 'text' }] },
    transferin: { label: 'Moved in', icon: '📥', flow: 'cost', sign: 1, internal: true, fields: [] },
    transferout: { label: 'Moved out', icon: '📤', flow: 'revenue', sign: -1, internal: true, fields: [] },
    note: { label: 'Note', icon: '📝', flow: null, sign: 0, fields: [
      { k: 'note', l: 'Note', t: 'text', req: true, max: 600 }] }
  };
  const ADD_TYPES = new Set(['arrival', 'birth', 'transferin']);
  const SIGN = {}; Object.keys(EVENT_TYPES).forEach(k => { SIGN[k] = EVENT_TYPES[k].sign; });

  // ------------------------------------------------------------ state
  function ensure(state) {
    if (!state.livestock || typeof state.livestock !== 'object' || Array.isArray(state.livestock)) state.livestock = { v: 1, groups: [], animals: [], events: [] };
    const ls = state.livestock;
    ['groups', 'animals', 'events'].forEach(k => { if (!Array.isArray(ls[k])) ls[k] = []; });
    // Older livestock records have no ownership field; preserve them as owner-only.
    ls.groups.forEach(group => { if (!Array.isArray(group.partnerShares)) group.partnerShares = []; });
    ls.v = 1;
    return ls;
  }
  const getGroup = (state, id) => ensure(state).groups.find(g => g.id === id) || null;
  const getAnimal = (state, id) => ensure(state).animals.find(a => a.id === id) || null;
  const getEvent = (state, id) => ensure(state).events.find(e => e.id === id) || null;
  const classOf = g => CLASSES[g && g.classId] || null;

  function normalizePartnerShares(state, input) {
    if (!Array.isArray(input)) return { ok: false, errors: ['Group partner shares must be a list.'] };
    const rows = [], seen = new Set(), partners = Array.isArray(state.partners) ? state.partners : [];
    let total = 0;
    for (const row of input) {
      const partnerId = String(row?.partnerId || ''), pct = Number(row?.pct);
      if (!partnerId || seen.has(partnerId)) return { ok: false, errors: ['Choose each livestock partner only once.'] };
      if (!partners.some(partner => String(partner.id) === partnerId)) return { ok: false, errors: [`Livestock share references unknown partner ${partnerId}.`] };
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return { ok: false, errors: ['Partner shares must be above zero and at most 100%.'] };
      seen.add(partnerId); total += pct; rows.push({ partnerId, pct: round2(pct) });
    }
    if (total > 100.0001) return { ok: false, errors: ['Partner shares cannot total more than 100%; the remaining share belongs to the owner.'] };
    return { ok: true, rows };
  }
  function normalizeFinancialPlan(input) {
    if (input == null) return { ok: true, plan: null };
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['Livestock financial plan is invalid.'] };
    const errors = [], plan = {};
    const positive = ['heads', 'entryWeightKg', 'targetWeightKg', 'expectedAdg', 'holdDays'];
    const nonnegative = ['purchasePricePerHead', 'otherCostPerHeadDay', 'salePriceOverridePerKg', 'futureSalePriceOverridePerKg', 'expectedLossPct', 'sellingCostPerHead'];
    for (const key of [...positive, ...nonnegative]) {
      const raw = input[key];
      if (raw == null || raw === '') { plan[key] = null; continue; }
      const value = Number(raw);
      if (!Number.isFinite(value) || (positive.includes(key) && value <= 0) || (nonnegative.includes(key) && value < 0) || (key === 'expectedLossPct' && value > 100) || (key === 'heads' && !Number.isInteger(value)) || (key === 'holdDays' && !Number.isInteger(value))) errors.push(`${key} is not a valid livestock planning value.`);
      else plan[key] = key === 'expectedLossPct' ? round2(value) : value;
    }
    if (input.targetDate && !isISO(input.targetDate)) errors.push('Livestock plan target date is not valid.');
    plan.targetDate = input.targetDate ? String(input.targetDate) : '';
    const items = Array.isArray(input.feedItems) ? input.feedItems : [];
    const seen = new Set();
    plan.feedItems = items.map(item => {
      const priceKeyId = String(item?.priceKeyId || ''), kgPerHeadDay = item?.kgPerHeadDay == null || item.kgPerHeadDay === '' ? null : Number(item.kgPerHeadDay), priceOverridePerKg = item?.priceOverridePerKg == null || item.priceOverridePerKg === '' ? null : Number(item.priceOverridePerKg);
      if (!/^input\.livestock\.feed(?:\.|$)/.test(priceKeyId) || seen.has(priceKeyId)) errors.push('Livestock feed plan uses a missing or duplicate Market Prices key.');
      seen.add(priceKeyId);
      if (kgPerHeadDay != null && (!Number.isFinite(kgPerHeadDay) || kgPerHeadDay < 0)) errors.push('Feed quantity must be zero or more kg per head per day.');
      if (priceOverridePerKg != null && (!Number.isFinite(priceOverridePerKg) || priceOverridePerKg < 0)) errors.push('A plan-only feed price must be zero or more per kg.');
      return { priceKeyId, kgPerHeadDay, priceOverridePerKg };
    });
    return errors.length ? { ok: false, errors } : { ok: true, plan };
  }

  function sortedEvents(state, pred) {
    const ls = ensure(state);
    return ls.events.map((e, i) => ({ e, i })).filter(x => !pred || pred(x.e)).sort((a, b) => {
      if (a.e.date !== b.e.date) return a.e.date < b.e.date ? -1 : 1;
      const ca = a.e.createdAt || '', cb = b.e.createdAt || '';
      if (ca !== cb) return ca < cb ? -1 : 1;
      return a.i - b.i;
    }).map(x => x.e);
  }
  const groupEvents = (state, groupId, asOf) => sortedEvents(state, e => e.groupId === groupId && (!asOf || e.date <= asOf));

  function countDelta(e) {
    const s = SIGN[e.type] || 0;
    if (!s) return 0;
    const n = e.type === 'birth' ? (Number(e.alive) || 0) : (e.count == null ? 1 : Number(e.count) || 0);
    return s * n;
  }
  // Running head count. Additions are applied before removals on the same date.
  function countSeries(events) {
    const byDate = new Map();
    events.forEach(e => { const d = countDelta(e); if (d) byDate.set(e.date, (byDate.get(e.date) || 0) + d); });
    return [...byDate.keys()].sort().map(date => ({ date, delta: byDate.get(date) }));
  }
  function countOn(state, groupId, date) {
    let n = 0;
    groupEvents(state, groupId).forEach(e => { if (e.date <= date) n += countDelta(e); });
    return n;
  }
  // True when no day in the series dips below zero.
  function seriesNeverNegative(events) {
    let n = 0;
    for (const p of countSeries(events)) { n += p.delta; if (n < 0) return false; }
    return true;
  }
  function headDays(state, groupId, from, to) {
    const series = countSeries(groupEvents(state, groupId)); let n = 0, t = 0, cursor = null;
    // count at start of window
    series.forEach(p => { if (p.date < from) n += p.delta; });
    cursor = from;
    series.filter(p => p.date >= from && p.date <= to).forEach(p => {
      t += n * Math.max(0, diffDays(cursor, p.date)); n += p.delta; cursor = p.date;
    });
    t += n * Math.max(0, diffDays(cursor, to) + 1);
    return t;
  }

  // ---------------------------------------------------- field coercion
  function coerce(f, raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    if (f.t === 'int') { const n = Number(raw); return Number.isFinite(n) ? Math.floor(n) : NaN; }
    if (f.t === 'num' || f.t === 'age') { const n = Number(raw); return Number.isFinite(n) ? n : NaN; }
    if (f.t === 'date') return isISO(String(raw)) ? String(raw) : NaN;
    return String(raw).trim().slice(0, f.max || 300);
  }
  function fieldsFor(type, group) {
    const spec = EVENT_TYPES[type]; if (!spec) return [];
    const cls = classOf(group);
    return spec.fields.filter(f => !f.modes || !group || f.modes.includes(group.mode))
      .map(f => f.opts === 'feeds' ? Object.assign({}, f, { opts: (cls && cls.feeds) || RUMINANT_FEEDS }) : f);
  }
  function allowedTypes(group) {
    const cls = classOf(group); if (!cls) return [];
    return cls.events.filter(t => {
      if (t === 'transfer') return group.mode === 'individual';
      if (['breed', 'pregcheck', 'dryoff'].includes(t)) return group.mode === 'individual';
      if (t === 'arrival' && group.mode === 'individual') return false;   // animals are added one by one
      return true;
    });
  }

  // ------------------------------------------------------------ groups
  function addGroup(state, input) {
    const ls = ensure(state), errors = [], today = todayISO();
    const cls = CLASSES[input.classId];
    if (!cls) errors.push('Choose an animal class.');
    const name = String(input.name || '').trim().slice(0, 60);
    if (!name) errors.push('Give the group a name.');
    else if (ls.groups.some(g => g.status === 'active' && g.name.toLowerCase() === name.toLowerCase())) errors.push('An active group already has this name.');
    const species = input.species || (cls && cls.species[0][0]);
    if (cls && !cls.species.some(s => s[0] === species)) errors.push('Species does not belong to this class.');
    const mode = input.mode || (cls && cls.defaultMode);
    if (cls && !cls.modes.includes(mode)) errors.push('This class cannot use that tracking mode.');
    const openedOn = input.openedOn || today;
    if (!isISO(openedOn)) errors.push('Opening date is not valid.');
    else if (openedOn > addDays(today, 1)) errors.push('Opening date is in the future.');
    const target = input.targetSaleDate || '';
    if (target && !isISO(target)) errors.push('Target sale date is not valid.');
    const tw = input.targetWeightKg == null || input.targetWeightKg === '' ? null : Number(input.targetWeightKg);
    if (tw !== null && !(tw > 0)) errors.push('Target weight must be above zero.');
    const shares = normalizePartnerShares(state, input.partnerShares || []);
    if (!shares.ok) errors.push(...shares.errors);
    if (errors.length) return { ok: false, errors };
    const group = { id: newId(), name, classId: cls.id, species, mode, openedOn, status: 'active', closedOn: null,
      targetSaleDate: target, targetWeightKg: tw, stockValuePerHead: null, stockValueDate: null,
      partnerShares: shares.rows, financialPlan: null,
      notes: String(input.notes || '').trim().slice(0, 600), createdAt: nowStamp() };
    ls.groups.push(group);
    return { ok: true, group };
  }
  function updateGroup(state, id, patch) {
    const g = getGroup(state, id); if (!g) return { ok: false, errors: ['Group not found.'] };
    const errors = [];
    let shares = null, financialPlan = null;
    if (patch.partnerShares !== undefined) { shares = normalizePartnerShares(state, patch.partnerShares); if (!shares.ok) errors.push(...shares.errors); }
    if (patch.financialPlan !== undefined) { financialPlan = normalizeFinancialPlan(patch.financialPlan); if (!financialPlan.ok) errors.push(...financialPlan.errors); }
    if (patch.name !== undefined) {
      const name = String(patch.name).trim().slice(0, 60);
      if (!name) errors.push('Give the group a name.');
      else if (ensure(state).groups.some(x => x.id !== id && x.status === 'active' && x.name.toLowerCase() === name.toLowerCase())) errors.push('An active group already has this name.');
      else g.name = name;
    }
    if (patch.targetSaleDate !== undefined) { if (patch.targetSaleDate && !isISO(patch.targetSaleDate)) errors.push('Target sale date is not valid.'); else g.targetSaleDate = patch.targetSaleDate || ''; }
    if (patch.targetWeightKg !== undefined) {
      const v = patch.targetWeightKg === '' || patch.targetWeightKg == null ? null : Number(patch.targetWeightKg);
      if (v !== null && !(v > 0)) errors.push('Target weight must be above zero.'); else g.targetWeightKg = v;
    }
    if (patch.notes !== undefined) g.notes = String(patch.notes).trim().slice(0, 600);
    if (errors.length) return { ok: false, errors };
    if (shares?.ok) g.partnerShares = shares.rows;
    if (financialPlan?.ok) g.financialPlan = financialPlan.plan;
    return { ok: true, group: g };
  }
  // Manual estimate of what one remaining head is worth today. Clearly an estimate in the UI.
  function setStockValue(state, id, perHead, date) {
    const g = getGroup(state, id); if (!g) return { ok: false, errors: ['Group not found.'] };
    if (perHead === '' || perHead == null) { g.stockValuePerHead = null; g.stockValueDate = null; return { ok: true, group: g }; }
    const v = Number(perHead);
    if (!Number.isFinite(v) || v < 0) return { ok: false, errors: ['Value per head must be zero or more.'] };
    g.stockValuePerHead = v; g.stockValueDate = date && isISO(date) ? date : todayISO();
    return { ok: true, group: g };
  }
  function closeGroup(state, id, date) {
    const g = getGroup(state, id); if (!g) return { ok: false, errors: ['Group not found.'] };
    date = date || todayISO();
    if (!isISO(date)) return { ok: false, errors: ['Close date is not valid.'] };
    const n = countOn(state, id, '9999-12-31');
    if (n !== 0) return { ok: false, errors: [`${n} head are still in this group. Record their sale, death or move first.`] };
    const evs = groupEvents(state, id);
    const last = evs.length ? evs[evs.length - 1].date : g.openedOn;
    if (date < last) return { ok: false, errors: [`Close date cannot be before the last record (${last}).`] };
    g.status = 'closed'; g.closedOn = date; g.stockValuePerHead = null; g.stockValueDate = null;
    return { ok: true, group: g };
  }
  function reopenGroup(state, id) {
    const g = getGroup(state, id); if (!g) return { ok: false, errors: ['Group not found.'] };
    const dup = ensure(state).groups.some(x => x.id !== id && x.status === 'active' && x.name.toLowerCase() === g.name.toLowerCase());
    if (dup) return { ok: false, errors: ['Another active group has this name. Rename one first.'] };
    g.status = 'active'; g.closedOn = null;
    return { ok: true, group: g };
  }
  function deleteGroup(state, id) {
    const ls = ensure(state);
    if (ls.events.some(e => e.groupId === id) || ls.animals.some(a => a.groupId === id)) return { ok: false, errors: ['This group has records. Close it instead of deleting it.'] };
    ls.groups = ls.groups.filter(g => g.id !== id);
    return { ok: true };
  }

  // ----------------------------------------------------------- animals
  const activeAnimals = (state, groupId) => ensure(state).animals.filter(a => a.groupId === groupId && a.status === 'active');
  const groupAnimals = (state, groupId) => ensure(state).animals.filter(a => a.groupId === groupId);
  function tagTaken(state, tag, exceptId) {
    const t = String(tag).trim().toLowerCase();
    return ensure(state).animals.some(a => a.id !== exceptId && String(a.tag).toLowerCase() === t);
  }
  function suggestTag(state, prefix) {
    let i = 1; const p = String(prefix || 'A').trim() || 'A';
    while (tagTaken(state, `${p}${i}`)) i++;
    return `${p}${i}`;
  }
  function ageToDays(value, unit) {
    const n = Number(value); if (!Number.isFinite(n) || n < 0) return null;
    return Math.round(n * ({ days: 1, weeks: 7, months: 30.4, years: 365 }[unit] || 1));
  }

  function validateCommon(state, input, group, type, excludeId) {
    const errors = [], today = todayISO();
    if (!group) return ['Group not found.'];
    if (group.status !== 'active') return ['This group is closed. Reopen it to add records.'];
    if (!isISO(input.date)) errors.push('Date is not valid.');
    else if (input.date > addDays(today, 1)) errors.push('Date is in the future.');
    else if (input.date < group.openedOn && type !== 'arrival' && type !== 'note') errors.push(`Date is before the group opened (${group.openedOn}).`);
    return errors;
  }

  function addAnimal(state, input) {
    const ls = ensure(state), group = getGroup(state, input.groupId);
    const errors = validateCommon(state, input.entryDate ? { date: input.entryDate } : { date: '' }, group, 'arrival');
    if (group && group.mode !== 'individual') errors.push('This group does not track individual animals.');
    const tag = String(input.tag || '').trim().slice(0, 30);
    if (!tag) errors.push('Enter a tag or name for the animal.');
    else if (tagTaken(state, tag)) errors.push('Another animal already has this tag.');
    const sex = input.sex === 'M' || input.sex === 'F' ? input.sex : '';
    if (!sex) errors.push('Choose male or female.');
    const existing = input.entryType === 'existing';
    let amount = input.amount === '' || input.amount == null ? (existing ? 0 : null) : Number(input.amount);
    if (amount === null || !Number.isFinite(amount) || amount < 0) errors.push(existing ? 'Opening value must be zero or more.' : 'Enter the purchase price (0 if it was free).');
    let birthDate = null, estimated = false;
    if (input.birthDate) { if (!isISO(input.birthDate)) errors.push('Birth date is not valid.'); else { birthDate = input.birthDate; estimated = !!input.birthDateEstimated; } }
    else if (input.ageDays != null && input.ageDays !== '' && isISO(input.entryDate)) {
      const ad = Number(input.ageDays);
      if (!Number.isFinite(ad) || ad < 0) errors.push('Age is not valid.'); else { birthDate = addDays(input.entryDate, -Math.round(ad)); estimated = true; }
    }
    if (birthDate && isISO(input.entryDate) && birthDate > input.entryDate) errors.push('Birth date is after the entry date.');
    const w = input.avgWeightKg === '' || input.avgWeightKg == null ? null : Number(input.avgWeightKg);
    const cls = classOf(group);
    if (w !== null && (!(w > 0) || (cls && w > cls.maxKg))) errors.push('Weight looks wrong for this class.');
    if (errors.length) return { ok: false, errors };
    const animal = { id: newId(), groupId: group.id, tag, sex, species: input.species || group.species, breed: String(input.breed || '').trim().slice(0, 60),
      birthDate, birthDateEstimated: estimated, damId: null, entryDate: input.entryDate, entryType: existing ? 'existing' : 'purchase',
      status: 'active', exitDate: null, exitType: null, entryEventId: null, notes: String(input.note || '').trim().slice(0, 300), createdAt: nowStamp() };
    const ev = { id: newId(), type: 'arrival', groupId: group.id, animalId: animal.id, date: input.entryDate, count: 1, amount,
      avgWeightKg: w, ageDays: birthDate ? diffDays(birthDate, input.entryDate) : null, origin: input.origin || '', seller: String(input.seller || '').trim().slice(0, 120),
      existing, note: '', flow: 'cost', partnerSharesSnapshot: (group.partnerShares || []).map(row => ({ partnerId: row.partnerId, pct: row.pct })), createdAt: nowStamp() };
    animal.entryEventId = ev.id;
    ls.animals.push(animal); ls.events.push(ev);
    rebuild(state);
    return { ok: true, animal, event: ev };
  }
  function updateAnimal(state, id, patch) {
    const a = getAnimal(state, id); if (!a) return { ok: false, errors: ['Animal not found.'] };
    const errors = [];
    if (patch.tag !== undefined) { const t = String(patch.tag).trim().slice(0, 30); if (!t) errors.push('Enter a tag or name.'); else if (tagTaken(state, t, id)) errors.push('Another animal already has this tag.'); else a.tag = t; }
    if (patch.breed !== undefined) a.breed = String(patch.breed).trim().slice(0, 60);
    if (patch.notes !== undefined) a.notes = String(patch.notes).trim().slice(0, 300);
    if (patch.sex !== undefined) { if (patch.sex === 'M' || patch.sex === 'F') a.sex = patch.sex; else errors.push('Choose male or female.'); }
    if (patch.birthDate !== undefined) {
      if (patch.birthDate && !isISO(patch.birthDate)) errors.push('Birth date is not valid.');
      else if (patch.birthDate && patch.birthDate > a.entryDate && a.entryType !== 'born') errors.push('Birth date is after the entry date.');
      else { a.birthDate = patch.birthDate || null; a.birthDateEstimated = !!patch.birthDateEstimated; }
    }
    return errors.length ? { ok: false, errors } : { ok: true, animal: a };
  }

  // ------------------------------------------------------------ events
  // Recompute every animal's group, status and exit from the event log.
  function rebuild(state) {
    const ls = ensure(state);
    const evs = sortedEvents(state), evById = new Map(ls.events.map(e => [e.id, e]));
    ls.animals.forEach(a => {
      const entry = evById.get(a.entryEventId); if (entry) a.groupId = entry.groupId;
      a.status = 'active'; a.exitDate = null; a.exitType = null;
    });
    const byId = new Map(ls.animals.map(a => [a.id, a]));
    evs.forEach(e => {
      if (!e.animalId) return;
      const a = byId.get(e.animalId); if (!a) return;
      if (e.type === 'transferin') a.groupId = e.groupId;
      else if (e.type === 'sale') { a.status = 'sold'; a.exitDate = e.date; a.exitType = 'Sold'; }
      else if (e.type === 'mortality') { a.status = 'gone'; a.exitDate = e.date; a.exitType = e.reason || 'Died'; }
    });
  }

  function normalizeEvent(state, input, group, type) {
    const spec = EVENT_TYPES[type], out = { type }, errors = [];
    fieldsFor(type, group).forEach(f => {
      let raw = input[f.k];
      if (f.t === 'age') { out.ageDays = input.ageDays != null && input.ageDays !== '' ? coerce({ t: 'num' }, input.ageDays) : null; if (Number.isNaN(out.ageDays) || (out.ageDays !== null && out.ageDays < 0)) errors.push(`${f.l} is not valid.`); return; }
      const v = coerce(f, raw);
      if (Number.isNaN(v)) { errors.push(`${f.l} is not valid.`); return; }
      if (v === null) { if (f.req) errors.push(`${f.l} is required.`); out[f.k] = null; return; }
      if ((f.t === 'int' || f.t === 'num') && f.min != null && v < f.min) { errors.push(`${f.l} must be ${f.min} or more.`); return; }
      if (f.t === 'select' && Array.isArray(f.opts) && !f.opts.includes(v)) { errors.push(`${f.l}: choose one of the listed options.`); return; }
      out[f.k] = v;
    });
    out.flow = spec.flow;
    return { out, errors };
  }

  function addEvent(state, input) {
    const ls = ensure(state), type = input.type, spec = EVENT_TYPES[type];
    if (!spec || spec.internal) return { ok: false, errors: ['Unknown record type.'] };
    const group = getGroup(state, input.groupId);
    let errors = validateCommon(state, input, group, type);
    if (errors.length) return { ok: false, errors };
    const cls = classOf(group);
    if (!allowedTypes(group).includes(type)) return { ok: false, errors: [`${spec.label} cannot be recorded for this group.`] };
    const norm = normalizeEvent(state, input, group, type);
    errors = norm.errors;
    const ev = Object.assign({ id: newId(), groupId: group.id, date: input.date, createdAt: nowStamp() }, norm.out);
    if (errors.length) return { ok: false, errors };
    const individual = group.mode === 'individual';
    ev.partnerSharesSnapshot = spec.flow ? (group.partnerShares || []).map(row => ({ partnerId: row.partnerId, pct: row.pct })) : [];
    let animal = null;
    if (ev.animalId) {
      animal = getAnimal(state, ev.animalId);
      if (!animal || animal.groupId !== group.id) errors.push('That animal is not in this group.');
      else if (ev.date < animal.entryDate && type !== 'birth') errors.push(`Date is before this animal arrived (${animal.entryDate}).`);
      else if (animal.exitDate && ev.date > animal.exitDate && type !== 'note') errors.push(`This animal left the farm on ${animal.exitDate}.`);
      else if (animal.status !== 'active' && ['sale', 'mortality', 'breed', 'pregcheck', 'dryoff', 'birth'].includes(type)) errors.push('That animal is no longer in the group.');
      if (animal && (type === 'breed' || type === 'pregcheck' || type === 'dryoff' || type === 'birth') && animal.sex !== 'F') errors.push('This record is only for female animals.');
    }
    if (individual && ['sale', 'mortality'].includes(type)) ev.count = 1;
    if (!individual && ['sale', 'mortality'].includes(type) && ev.count == null) errors.push('Enter how many.');
    if (type === 'weigh') { if (ev.avgKg != null && (!(ev.avgKg > 0) || ev.avgKg > cls.maxKg)) errors.push('Weight looks wrong for this class.'); if (individual && ev.animalId) ev.sampleN = 1; else if (ev.sampleN == null) ev.sampleN = 1; }
    if (type === 'arrival' && ev.avgWeightKg != null && ev.avgWeightKg > cls.maxKg) errors.push('Weight looks wrong for this class.');
    if (type === 'sale' && ev.avgWeightKg != null && ev.avgWeightKg > cls.maxKg) errors.push('Weight looks wrong for this class.');
    if (type === 'milk') {
      if (ev.am == null && ev.pm == null) errors.push('Enter morning or evening litres.');
      [ev.am, ev.pm].forEach(v => { if (v != null && v > cls.maxMilkSession) errors.push(`Milk of ${v} L in one milking looks wrong for this class.`); });
      const sameDay = ls.events.filter(e => e.type === 'milk' && e.groupId === group.id && e.date === ev.date);
      if (sameDay.some(e => (e.animalId || null) === (ev.animalId || null))) errors.push('Milk is already recorded for this date. Edit that record instead.');
      else if (sameDay.some(e => !!e.animalId !== !!ev.animalId)) errors.push('This date already has ' + (ev.animalId ? 'a group total' : 'per-animal records') + '. Use one style per day to avoid counting milk twice.');
    }
    if (type === 'eggs') {
      if (ls.events.some(e => e.type === 'eggs' && e.groupId === group.id && e.date === ev.date)) errors.push('Eggs are already recorded for this date. Edit that record instead.');
      if (ev.collected != null && ev.collected > countOn(state, group.id, ev.date)) errors.push('More eggs than birds on that date. Check the number.');
      if (ev.broken != null && ev.broken > (ev.collected || 0)) errors.push('Broken eggs cannot exceed eggs collected.');
    }
    if (type === 'health') {
      if (ev.withdrawalUntil && ev.withdrawalUntil < ev.date) errors.push('Withdrawal end date is before the treatment date.');
      if (ev.headCount != null && ev.headCount > Math.max(1, countOn(state, group.id, ev.date))) errors.push('More animals covered than are in the group.');
    }
    if (type === 'birth') {
      const alive = ev.alive || 0, f = ev.females || 0, m = ev.males || 0;
      if (individual && !ev.animalId) errors.push('Choose the mother.');
      if (individual && f + m > alive) errors.push('Females plus males cannot exceed the number born alive.');
      if (alive + (ev.stillborn || 0) < 1) errors.push('Enter how many were born.');
      if (ev.avgBirthKg != null && ev.avgBirthKg > cls.maxKg) errors.push('Birth weight looks wrong.');
    }
    if (type === 'pregcheck' || type === 'dryoff') {
      const prior = ls.events.some(e => e.animalId === ev.animalId && e.type === 'breed' && e.date <= ev.date);
      if (type === 'pregcheck' && !prior) errors.push('Record the breeding / service first.');
    }
    if (errors.length) return { ok: false, errors };

    // Count safety: tentative series must never go below zero.
    if (spec.sign < 0 || type === 'eggs') {
      const tentative = groupEvents(state, group.id).concat([ev]);
      if (!seriesNeverNegative(tentative)) return { ok: false, errors: ['Not enough animals in the group on that date.'] };
    }
    const created = [];
    if (type === 'birth' && individual) {
      const dam = animal, base = dam.tag + '-';
      const kids = [];
      for (let i = 0; i < (ev.alive || 0); i++) kids.push(i < (ev.females || 0) ? 'F' : i < (ev.females || 0) + (ev.males || 0) ? 'M' : '');
      ev.offspringIds = [];
      kids.forEach(sex => {
        const tag = suggestTag(state, base);
        const kid = { id: newId(), groupId: group.id, tag, sex, species: dam.species, breed: dam.breed, birthDate: ev.date, birthDateEstimated: false, damId: dam.id,
          entryDate: ev.date, entryType: 'born', status: 'active', exitDate: null, exitType: null, entryEventId: ev.id, birthKg: ev.avgBirthKg || null, notes: '', createdAt: nowStamp() };
        ls.animals.push(kid); ev.offspringIds.push(kid.id); created.push(kid);
      });
    }
    ls.events.push(ev);
    rebuild(state);
    return { ok: true, event: ev, created };
  }

  // Move one animal to another group. Writes a matched pair so both groups' books stay balanced.
  function transferAnimal(state, input) {
    const ls = ensure(state), from = getGroup(state, input.groupId), to = getGroup(state, input.toGroupId), a = getAnimal(state, input.animalId);
    const errors = validateCommon(state, input, from, 'transfer');
    if (!to || to.status !== 'active') errors.push('Choose an open group to move to.');
    else if (to.mode !== 'individual') errors.push('The other group must track individual animals.');
    else if (from && to.id === from.id) errors.push('Choose a different group.');
    if (!a || !from || a.groupId !== from.id || a.status !== 'active') errors.push('Animal is not in this group.');
    else if (input.date < a.entryDate) errors.push(`Date is before this animal arrived (${a.entryDate}).`);
    if (a && from && to) {
      const sourceSpecies = (classOf(from)?.species || []).map(row => row[0]);
      const targetSpecies = (classOf(to)?.species || []).map(row => row[0]);
      if (!sourceSpecies.includes(a.species) || !targetSpecies.includes(a.species) || String(to.species) !== String(a.species)) {
        errors.push('Move the animal only to a group for the same species.');
      }
    }
    const value = input.value === '' || input.value == null ? 0 : Number(input.value);
    if (!Number.isFinite(value) || value < 0) errors.push('Transfer value must be zero or more.');
    if (to && input.date < to.openedOn) errors.push(`Date is before the other group opened (${to.openedOn}).`);
    if (errors.length) return { ok: false, errors };
    const pairId = newId(), stamp = nowStamp();
    const out = { id: newId(), type: 'transferout', groupId: from.id, animalId: a.id, date: input.date, count: 1, amount: value, flow: 'revenue', partnerSharesSnapshot: (from.partnerShares || []).map(row => ({ partnerId: row.partnerId, pct: row.pct })), pairId, toGroupId: to.id, note: String(input.note || '').trim().slice(0, 300), createdAt: stamp };
    const inn = { id: newId(), type: 'transferin', groupId: to.id, animalId: a.id, date: input.date, count: 1, amount: value, flow: 'cost', partnerSharesSnapshot: (to.partnerShares || []).map(row => ({ partnerId: row.partnerId, pct: row.pct })), pairId, fromGroupId: from.id, note: out.note, createdAt: stamp };
    ls.events.push(out, inn); rebuild(state);
    return { ok: true, events: [out, inn] };
  }

  const STRUCTURAL = e => e.type === 'transferin' || e.type === 'transferout' || (e.animalId && e.type === 'arrival') || (e.type === 'birth' && Array.isArray(e.offspringIds) && e.offspringIds.length);

  function updateEvent(state, id, patch) {
    const ls = ensure(state), ev = getEvent(state, id); if (!ev) return { ok: false, errors: ['Record not found.'] };
    const group = getGroup(state, ev.groupId);
    if (!group || group.status !== 'active') return { ok: false, errors: ['This group is closed. Reopen it to edit records.'] };
    const structural = STRUCTURAL(ev);
    // Structural records only allow their note and money to change.
    const spec = EVENT_TYPES[ev.type];
    const editable = structural ? ['note', 'amount'] : fieldsFor(ev.type, group).map(f => f.k).concat(['date']);
    const merged = Object.assign({}, ev, { groupId: ev.groupId });
    Object.keys(patch).forEach(k => { if (editable.includes(k)) merged[k] = patch[k]; });
    if (structural && (ev.type === 'transferin' || ev.type === 'transferout')) {
      const pair = ls.events.find(x => x.pairId === ev.pairId && x.id !== ev.id);
      if (patch.amount !== undefined) { const v = Number(patch.amount); if (!Number.isFinite(v) || v < 0) return { ok: false, errors: ['Transfer value must be zero or more.'] }; ev.amount = v; if (pair) pair.amount = v; }
      if (patch.note !== undefined) { ev.note = String(patch.note).trim().slice(0, 300); if (pair) pair.note = ev.note; }
      return { ok: true, event: ev };
    }
    // Validate by temporarily removing the event and re-adding the merged copy.
    const idx = ls.events.indexOf(ev), snapshot = ls.events.slice(), animalSnap = ls.animals.map(a => Object.assign({}, a));
    ls.events.splice(idx, 1); rebuild(state);
    const res = structural
      ? (() => { const copy = Object.assign({}, ev); if (patch.note !== undefined) copy.note = String(patch.note).trim().slice(0, 300);
          if (patch.amount !== undefined) { const v = Number(patch.amount); if (!Number.isFinite(v) || v < 0) return { ok: false, errors: ['Amount must be zero or more.'] }; copy.amount = v; }
          ls.events.splice(idx, 0, copy); return { ok: true, event: copy }; })()
      : (() => {
          const r = addEvent(state, Object.assign({}, merged, { type: ev.type, groupId: ev.groupId, date: merged.date }));
          if (r.ok) { r.event.id = ev.id; r.event.createdAt = ev.createdAt; r.event.partnerSharesSnapshot = Array.isArray(ev.partnerSharesSnapshot) ? ev.partnerSharesSnapshot.map(row => ({ partnerId: row.partnerId, pct: row.pct })) : []; ls.events.splice(ls.events.indexOf(r.event), 1); ls.events.splice(idx, 0, r.event); }
          return r;
        })();
    if (!res.ok) { ls.events = snapshot; ls.animals = animalSnap; rebuild(state); return res; }
    rebuild(state);
    return res;
  }

  function deleteEvent(state, id) {
    const ls = ensure(state), ev = getEvent(state, id); if (!ev) return { ok: false, errors: ['Record not found.'] };
    const group = getGroup(state, ev.groupId);
    if (!group || group.status !== 'active') return { ok: false, errors: ['This group is closed. Reopen it to delete records.'] };
    const remove = new Set([ev.id]);
    if (ev.pairId) ls.events.filter(x => x.pairId === ev.pairId).forEach(x => remove.add(x.id));
    const dropAnimals = new Set();
    if (ev.type === 'arrival' && ev.animalId) dropAnimals.add(ev.animalId);
    if (ev.type === 'birth' && Array.isArray(ev.offspringIds)) ev.offspringIds.forEach(x => dropAnimals.add(x));
    for (const aid of dropAnimals) {
      if (ls.events.some(x => x.animalId === aid && !remove.has(x.id) && x.id !== ev.id)) return { ok: false, errors: ['This animal has other records. Delete those first, or record a sale or death instead.'] };
      if (ls.animals.some(x => x.damId === aid)) return { ok: false, errors: ['This animal has offspring on record. Delete their records first.'] };
    }
    const snapshot = ls.events.slice(), animalSnap = ls.animals.slice();
    ls.events = ls.events.filter(x => !remove.has(x.id));
    ls.animals = ls.animals.filter(x => !dropAnimals.has(x.id));
    // Removing an addition must not leave the head count below zero.
    const affected = new Set(snapshot.filter(x => remove.has(x.id)).map(x => x.groupId));
    for (const gid of affected) {
      if (!seriesNeverNegative(groupEvents(state, gid))) { ls.events = snapshot; ls.animals = animalSnap; rebuild(state); return { ok: false, errors: ['Deleting this would leave later sales or deaths without animals. Delete those first.'] }; }
    }
    rebuild(state);
    return { ok: true };
  }

  // -------------------------------------------------------- phase / age
  function agePhase(cls, ageDays) {
    if (ageDays == null || ageDays < 0) return null;
    return cls.agePhases.find(p => ageDays >= p.from && (p.to == null || ageDays <= p.to)) || null;
  }
  function animalAgeDays(a, asOf) { return a.birthDate ? Math.max(0, diffDays(a.birthDate, asOf)) : null; }
  function groupAvgAgeDays(state, groupId, asOf) {
    const evs = groupEvents(state, groupId, asOf);
    const additions = evs.filter(e => e.type === 'arrival' || e.type === 'birth');
    if (!additions.length) return null;
    const removals = evs.filter(e => e.type === 'sale' || e.type === 'mortality' || e.type === 'transferout');
    // A count-only removal does not say which age cohort left. Never average the
    // historical entrants as if sold/dead animals were still present.
    if (removals.length && additions.length > 1) return null;
    let w = 0, t = 0, unknown = false;
    additions.forEach(e => {
      const n = e.type === 'birth' ? Number(e.alive) || 0 : Number(e.count) || 1;
      const entryAge = e.type === 'arrival' ? (e.ageDays == null ? null : Number(e.ageDays) + diffDays(e.date, asOf)) : diffDays(e.date, asOf);
      if (n > 0 && (entryAge == null || !Number.isFinite(entryAge))) unknown = true;
      else if (n > 0) { w += n; t += n * entryAge; }
    });
    return w && !unknown ? Math.round(t / w) : null;
  }
  function phasesFor(state, groupId, animalId, asOf) {
    asOf = asOf || todayISO();
    const g = getGroup(state, groupId), cls = classOf(g); if (!g) return [];
    const out = [];
    let ageDays;
    if (animalId) { const a = getAnimal(state, animalId); ageDays = a ? animalAgeDays(a, asOf) : null; }
    else {
      const evs = groupEvents(state, groupId, asOf);
      ageDays = groupAvgAgeDays(state, groupId, asOf);
      const recentArrivals = evs.filter(e => e.type === 'arrival' && diffDays(e.date, asOf) >= 0 && diffDays(e.date, asOf) < cls.adaptDays);
      recentArrivals.forEach(e => out.push({ kind: 'arrival', name: 'Arrival adaptation', day: diffDays(e.date, asOf) + 1, of: cls.adaptDays }));
      const additions = evs.filter(e => e.type === 'arrival' || e.type === 'birth');
      const hasUnassignedRemoval = additions.length > 1 && evs.some(e => ['sale', 'mortality', 'transferout'].includes(e.type));
      const hasUnknownAge = additions.some(e => e.type === 'arrival' && e.ageDays == null);
      if (!hasUnassignedRemoval && additions.length > 1) {
        const phaseIds = new Map();
        additions.forEach(e => {
          const n = e.type === 'birth' ? Number(e.alive) || 0 : Number(e.count) || 1;
          const a = e.type === 'arrival' ? (e.ageDays == null ? null : Number(e.ageDays) + diffDays(e.date, asOf)) : diffDays(e.date, asOf);
          const phase = a == null ? null : agePhase(cls, a);
          if (n > 0 && phase) phaseIds.set(phase.id, phase);
        });
        if (phaseIds.size > 1) out.push({ kind: 'age-mix', name: `Mixed ages: ${[...phaseIds.values()].map(p => p.name).join(', ')}` });
      }
      if (hasUnknownAge || hasUnassignedRemoval) out.push({ kind: 'age-unknown', name: hasUnassignedRemoval ? 'Mixed cohorts; group age cannot be estimated' : 'Age stage unclear; record sample age or weight' });
    }
    const p = agePhase(cls, ageDays);
    if (p && !out.some(x => x.kind === 'age-mix')) out.push({ kind: 'age', id: p.id, name: p.name, ageDays });
    else if (!animalId && ageDays == null && !out.some(x => x.kind === 'age-unknown') && groupEvents(state, groupId, asOf).some(e => ['arrival','birth'].includes(e.type))) out.push({ kind: 'age-unknown', name: 'Age stage unclear; record sample age or weight' });
    return out;
  }

  // -------------------------------------------------------- reproduction
  function reproStatus(state, animalId, asOf) {
    asOf = asOf || todayISO();
    const a = getAnimal(state, animalId); if (!a || a.sex !== 'F') return null;
    const g = getGroup(state, a.groupId), cls = classOf(g); if (!cls || !cls.repro) return null;
    const evs = sortedEvents(state, e => e.animalId === a.id && e.date <= asOf);
    const lastBirth = [...evs].reverse().find(e => e.type === 'birth') || null;
    const sinceBirth = e => !lastBirth || e.date >= lastBirth.date;
    const breeds = evs.filter(e => e.type === 'breed' && sinceBirth(e));
    const lastBreed = breeds.length ? breeds[breeds.length - 1] : null;
    const checks = lastBreed ? evs.filter(e => e.type === 'pregcheck' && e.date >= lastBreed.date) : [];
    const lastCheck = checks.length ? checks[checks.length - 1] : null;
    const gest = GESTATION[a.species] || GESTATION[g.species] || null;
    const gestRange = GESTATION_RANGE[a.species] || GESTATION_RANGE[g.species] || null;
    const out = { lastBirthDate: lastBirth ? lastBirth.date : null, lactation: null, pregnancy: null };
    if (lastBirth && cls.milk) {
      const dry = evs.find(e => e.type === 'dryoff' && e.date >= lastBirth.date);
      out.lactation = dry ? { state: 'dry', since: dry.date, days: diffDays(dry.date, asOf) } : { state: 'lactating', dim: diffDays(lastBirth.date, asOf) };
    }
    if (lastBreed && !(lastCheck && lastCheck.result === 'Not pregnant')) {
      const due = gest ? addDays(lastBreed.date, gest) : null;
      const dueStart = gestRange ? addDays(lastBreed.date, gestRange[0]) : due;
      const dueEnd = gestRange ? addDays(lastBreed.date, gestRange[1]) : due;
      out.pregnancy = { status: lastCheck && lastCheck.result === 'Pregnant' ? 'confirmed' : 'unconfirmed', bredOn: lastBreed.date, daysPregnant: diffDays(lastBreed.date, asOf),
        expectedDue: due, expectedDueStart: dueStart, expectedDueEnd: dueEnd, daysToDue: due ? diffDays(asOf, due) : null, method: lastBreed.method || '', breedEventId: lastBreed.id };
    } else if (lastCheck && lastCheck.result === 'Not pregnant') out.pregnancy = { status: 'open', checkedOn: lastCheck.date };
    return out;
  }

  // ------------------------------------------------------------ weights
  function animalWeightSeries(state, animalId, asOf) {
    asOf = asOf || todayISO();
    const a = getAnimal(state, animalId); if (!a) return [];
    const pts = [];
    sortedEvents(state, e => e.date <= asOf).forEach(e => {
      if (e.type === 'arrival' && e.animalId === a.id && e.avgWeightKg) pts.push({ date: e.date, kg: e.avgWeightKg });
      else if (e.type === 'birth' && (e.offspringIds || []).includes(a.id) && e.avgBirthKg) pts.push({ date: e.date, kg: e.avgBirthKg });
      else if (e.type === 'weigh' && e.animalId === a.id && e.avgKg) pts.push({ date: e.date, kg: e.avgKg });
    });
    return pts;
  }
  function groupWeightSeries(state, groupId, asOf) {
    asOf = asOf || todayISO();
    const g = getGroup(state, groupId), pts = [];
    groupEvents(state, groupId, asOf).forEach(e => {
      if (e.type === 'arrival' && !e.animalId && e.avgWeightKg) pts.push({ date: e.date, kg: e.avgWeightKg });
      else if (e.type === 'weigh' && !e.animalId && e.avgKg) pts.push({ date: e.date, kg: e.avgKg });
    });
    return pts;
  }
  function adgOf(series) {
    if (series.length < 2) return null;
    const first = series[0], last = series[series.length - 1], days = diffDays(first.date, last.date);
    if (days < 1) return null;
    return { kgPerDay: (last.kg - first.kg) / days, gainKg: last.kg - first.kg, days, points: series.length, fromDate: first.date, toDate: last.date, firstKg: first.kg, lastKg: last.kg };
  }

  // --------------------------------------------------------- P&L / KPIs
  const RUN_BUCKETS = ['feed', 'health', 'labour', 'transport', 'shelter', 'utilities', 'other'];
  function costBucket(e) {
    if (e.type === 'arrival') return 'purchase';
    if (e.type === 'transferin') return 'transferIn';
    if (e.type === 'feed') return 'feed';
    if (e.type === 'health') return 'health';
    if (e.type === 'cost') return COST_CATS.includes(e.category) ? e.category : 'other';
    return null;
  }
  function revenueBucket(e) {
    if (e.type === 'sale') return 'animals';
    if (e.type === 'transferout') return 'transferOut';
    if (e.type === 'productsale') return e.product === 'milk' ? 'milk' : e.product === 'eggs' ? 'eggs' : e.product === 'manure' ? 'manure' : 'otherProducts';
    return null;
  }
  function groupPnL(state, groupId, asOf) {
    const g = getGroup(state, groupId); if (!g) return null;
    asOf = asOf || (g.closedOn || todayISO());
    const evs = groupEvents(state, groupId, asOf);
    const costs = { purchase: 0, feed: 0, health: 0, labour: 0, transport: 0, shelter: 0, utilities: 0, other: 0, transferIn: 0 };
    const revenue = { animals: 0, milk: 0, eggs: 0, manure: 0, otherProducts: 0, transferOut: 0 };
    let missing = 0;
    const realizedAllocation = new Map();
    const addAllocation = (amount, shares) => {
      const rows = Array.isArray(shares) ? shares : [], totalPct = rows.reduce((sum, row) => sum + (Number(row.pct) > 0 ? Number(row.pct) : 0), 0);
      const ownerPct = Math.max(0, 100 - totalPct);
      realizedAllocation.set('owner', (realizedAllocation.get('owner') || 0) + amount * ownerPct / 100);
      rows.forEach(row => { const partnerId = String(row.partnerId || ''); if (partnerId && Number(row.pct) > 0) realizedAllocation.set(partnerId, (realizedAllocation.get(partnerId) || 0) + amount * Number(row.pct) / 100); });
    };
    evs.forEach(e => {
      const cb = costBucket(e), rb = revenueBucket(e);
      if (cb) { if (e.amount == null) { if (e.type === 'feed' || e.type === 'health') missing++; } else costs[cb] += Number(e.amount) || 0; }
      if (rb && e.amount != null) revenue[rb] += Number(e.amount) || 0;
      if (e.amount != null && (cb || rb)) addAllocation((cb ? -1 : 1) * (Number(e.amount) || 0), e.partnerSharesSnapshot || []);
    });
    const totalCost = sum(Object.values(costs)), totalRevenue = sum(Object.values(revenue));
    const count = countOn(state, groupId, asOf);
    const from = g.openedOn, to = asOf >= from ? asOf : from;
    const days = diffDays(from, to) + 1, hd = headDays(state, groupId, from, to);
    const stockKnown = g.stockValuePerHead != null && count > 0;
    const stockValue = stockKnown ? g.stockValuePerHead * count : 0;
    const net = totalRevenue - totalCost;
    const netWithStock = net + stockValue;
    const basis = g.status === 'closed' || count === 0 ? net : (stockKnown ? netWithStock : null);
    const lastKgSeries = groupWeightSeries(state, groupId, asOf);
    const lastKg = lastKgSeries.length ? lastKgSeries[lastKgSeries.length - 1].kg : null;
    const needed = totalCost - totalRevenue;
    const breakEvenPerHead = count > 0 && g.status === 'active' ? round2(needed / count) : null;
    const partners = Array.isArray(state.partners) ? state.partners : [];
    const rowsFromMap = map => ({ owner: round2(map.get('owner') || 0), partners: [...map.entries()].filter(([id]) => id !== 'owner').map(([partnerId, amount]) => ({ partnerId, name: partners.find(partner => String(partner.id) === String(partnerId))?.name || 'Partner', amount: round2(amount) })) });
    const realized = rowsFromMap(realizedAllocation), stockAllocation = new Map();
    const stockShares = Array.isArray(g.partnerShares) ? g.partnerShares : [], stockPartnerPct = stockShares.reduce((sum, row) => sum + (Number(row.pct) > 0 ? Number(row.pct) : 0), 0);
    stockAllocation.set('owner', stockValue * Math.max(0, 100 - stockPartnerPct) / 100);
    stockShares.forEach(row => { if (row.partnerId && Number(row.pct) > 0) stockAllocation.set(String(row.partnerId), stockValue * Number(row.pct) / 100); });
    const stockSplit = rowsFromMap(stockAllocation), resultSplitMap = new Map(realizedAllocation);
    if (stockKnown) { resultSplitMap.set('owner', (resultSplitMap.get('owner') || 0) + stockAllocation.get('owner')); stockAllocation.forEach((amount, id) => { if (id !== 'owner') resultSplitMap.set(id, (resultSplitMap.get(id) || 0) + amount); }); }
    const resultSplit = basis === null ? null : rowsFromMap(resultSplitMap);
    return { costs, revenue, totalCost: round2(totalCost), totalRevenue: round2(totalRevenue), net: round2(net),
      count, stock: { known: stockKnown, perHead: g.stockValuePerHead, date: g.stockValueDate, value: round2(stockValue) },
      netWithStock: stockKnown ? round2(netWithStock) : null, resultBasis: basis === null ? null : round2(basis),
      days, headDays: hd, resultPerHeadMonth: basis !== null && hd > 0 ? round2(basis / (hd / 30.4)) : null,
      breakEvenPerHead, breakEvenPerKg: breakEvenPerHead != null && lastKg ? round2(breakEvenPerHead / lastKg) : null,
      missingCostRecords: missing,
      allocations: { realized, stock: stockSplit, result: resultSplit, note: 'Money events retain the group ownership percentages recorded when entered. Older events without a saved split remain owner-only; stock estimates use the group shares currently set.' } };
  }

  function runningCostBetween(evs, from, to) {
    return sum(evs.filter(e => e.date >= from && e.date <= to && RUN_BUCKETS.includes(costBucket(e))), e => e.amount || 0);
  }
  function groupKPIs(state, groupId, asOf) {
    const g = getGroup(state, groupId); if (!g) return null;
    const cls = classOf(g);
    asOf = asOf || (g.closedOn || todayISO());
    const evs = groupEvents(state, groupId, asOf), k = {};
    const entered = sum(evs.filter(e => ['arrival', 'birth', 'transferin'].includes(e.type)), e => countDelta(e));
    const deaths = sum(evs.filter(e => e.type === 'mortality'), e => e.count || 1);
    k.entered = entered; k.deaths = deaths;
    k.mortalityPct = entered > 0 ? round2(deaths / entered * 100) : null;
    // Growth
    let series;
    if (g.mode === 'individual') {
      const adgs = groupAnimals(state, groupId).filter(a => a.status === 'active').map(a => adgOf(animalWeightSeries(state, a.id, asOf))).filter(Boolean);
      k.adg = adgs.length ? { kgPerDay: sum(adgs, x => x.kgPerDay) / adgs.length, animals: adgs.length, basis: 'average of animals with 2+ weights' } : null;
    } else {
      series = groupWeightSeries(state, groupId, asOf);
      const r = adgOf(series);
      if (r) {
        const headNow = Math.max(0, countOn(state, groupId, asOf));
        const feeds = evs.filter(e => e.type === 'feed' && e.date >= r.fromDate && e.date <= r.toDate);
        const feedKg = sum(feeds, e => e.qtyKg || 0), feedCost = sum(feeds, e => e.amount || 0);
        const gainTotal = r.gainKg * headNow;
        k.adg = { kgPerDay: r.kgPerDay, days: r.days, points: r.points, basis: 'group sample weights' };
        if (gainTotal > 0) {
          k.gainKgTotal = round2(gainTotal);
          if (feedKg > 0) k.fcr = round2(feedKg / gainTotal);
          if (feedCost > 0) k.feedCostPerKgGain = round2(feedCost / gainTotal);
          const run = runningCostBetween(evs, r.fromDate, r.toDate);
          if (run > 0) k.runningCostPerKgGain = round2(run / gainTotal);
        }
      } else k.adg = null;
    }
    // Milk
    if (cls.milk) {
      const ms = evs.filter(e => e.type === 'milk');
      if (ms.length) {
        const litres = sum(ms, e => (e.am || 0) + (e.pm || 0)), first = ms[0].date, last = ms[ms.length - 1].date;
        const perAnimalDays = new Set(ms.map(e => (e.animalId || 'group') + '|' + e.date)).size;
        k.milk = { litres: round2(litres), records: ms.length, firstDate: first, lastDate: last };
        if (g.mode === 'individual') { const dailyPerAnimal = new Map(); ms.forEach(e => { if (e.animalId) dailyPerAnimal.set(e.animalId + '|' + e.date, (e.am || 0) + (e.pm || 0)); });
          if (dailyPerAnimal.size) k.milk.avgLitresPerAnimalDay = round2(sum([...dailyPerAnimal.values()]) / dailyPerAnimal.size); }
        const run = runningCostBetween(evs, first, last), feed = sum(evs.filter(e => e.type === 'feed' && e.date >= first && e.date <= last), e => e.amount || 0);
        if (litres > 0 && run > 0) k.milk.runningCostPerLitre = round2(run / litres);
        if (litres > 0 && feed > 0) k.milk.feedCostPerLitre = round2(feed / litres);
        void perAnimalDays;
      }
    }
    // Eggs
    if (cls.eggs) {
      const es = evs.filter(e => e.type === 'eggs');
      if (es.length) {
        const eggs = sum(es, e => e.collected || 0), broken = sum(es, e => e.broken || 0), first = es[0].date, last = es[es.length - 1].date;
        const hd = headDays(state, groupId, first, last), run = runningCostBetween(evs, first, last);
        k.eggs = { total: eggs, broken, saleable: eggs - broken, records: es.length, firstDate: first, lastDate: last };
        // Lay rate counts only days with a record: eggs per bird on recorded days.
        const recordedBirdDays = sum(es, e => countOn(state, groupId, e.date));
        if (recordedBirdDays > 0) k.eggs.layRatePct = round2(eggs / recordedBirdDays * 100);
        if (eggs - broken > 0 && run > 0) k.eggs.runningCostPerEgg = round2(run / (eggs - broken));
        void hd;
      }
    }
    return k;
  }

  // Per-animal view: age, phase, weight, reproduction, milk, and an estimated P&L.
  function animalSummary(state, animalId, asOf) {
    asOf = asOf || todayISO();
    const a = getAnimal(state, animalId); if (!a) return null;
    const g = getGroup(state, a.groupId), cls = classOf(g);
    const own = sortedEvents(state, e => e.animalId === a.id && e.date <= asOf);
    const series = animalWeightSeries(state, a.id, asOf);
    const out = { animal: a, ageDays: animalAgeDays(a, asOf), phases: phasesFor(state, a.groupId, a.id, asOf), lastWeight: series.length ? series[series.length - 1] : null, adg: adgOf(series), repro: reproStatus(state, a.id, asOf), milk: null, pnl: null };
    if (cls && cls.milk) {
      const ms = own.filter(e => e.type === 'milk');
      if (ms.length) {
        const total = e => (e.am || 0) + (e.pm || 0);
        const last = ms[ms.length - 1], recent = ms.filter(e => diffDays(e.date, asOf) <= 7);
        out.milk = { lastDate: last.date, lastLitres: round2(total(last)), avg7: recent.length ? round2(sum(recent, total) / recent.length) : null, totalLitres: round2(sum(ms, total)) };
      }
    }
    out.pnl = animalPnL(state, a.id, asOf);
    return out;
  }
  function animalPnL(state, animalId, asOf) {
    asOf = asOf || todayISO();
    const a = getAnimal(state, animalId); if (!a) return null;
    const ls = ensure(state);
    const end = a.exitDate && a.exitDate < asOf ? a.exitDate : asOf;
    const gid = a.groupId;
    let purchase = 0, direct = 0, shared = 0, sale = 0, milk = 0;
    const mine = sortedEvents(state, e => e.animalId === a.id && e.date <= asOf);
    mine.forEach(e => {
      if (e.type === 'arrival' && e.amount != null) purchase += e.amount;
      if (e.type === 'transferin' && e.amount != null) purchase += e.amount;
      if (e.type === 'health' && e.amount != null) direct += e.amount;
      if (e.type === 'sale' && e.amount != null) sale += e.amount;
      if (e.type === 'transferout' && e.amount != null) sale += e.amount;
    });
    // Shared group costs: split by who was in the group on the day each cost was recorded.
    ls.events.filter(e => e.groupId === gid && !e.animalId && e.date <= end && RUN_BUCKETS.includes(costBucket(e)) && e.amount != null).forEach(e => {
      const present = ls.animals.filter(x => animalPresentOn(state, x, gid, e.date)).length;
      if (present > 0 && animalPresentOn(state, a, gid, e.date)) shared += e.amount / present;
    });
    // Group milk revenue: share by litres produced.
    const gm = ls.events.filter(e => e.type === 'milk' && e.groupId === gid && e.animalId && e.date <= asOf);
    const gLitres = sum(gm, e => (e.am || 0) + (e.pm || 0)), myLitres = sum(gm.filter(e => e.animalId === a.id), e => (e.am || 0) + (e.pm || 0));
    if (gLitres > 0 && myLitres > 0) {
      const milkRev = sum(ls.events.filter(e => e.type === 'productsale' && e.product === 'milk' && e.groupId === gid && !e.animalId && e.date <= asOf && e.amount != null), e => e.amount);
      milk = milkRev * myLitres / gLitres;
    }
    const cost = purchase + direct + shared, rev = sale + milk;
    return { purchase: round2(purchase), directHealth: round2(direct), sharedCosts: round2(shared), saleValue: round2(sale), milkShare: round2(milk),
      totalCost: round2(cost), totalRevenue: round2(rev), net: round2(rev - cost), estimated: true };
  }
  // Was the animal in this group on the date? Arrivals count from their date; departures
  // (sale, death, move out) take effect the day after, so the animal still ate that day.
  function animalPresentOn(state, a, groupId, date) {
    if (date < a.entryDate) return false;
    let inGroup = null;
    const entry = getEvent(state, a.entryEventId);
    if (a.entryType === 'born' && entry) inGroup = entry.groupId;
    sortedEvents(state, e => e.animalId === a.id).forEach(e => {
      if ((e.type === 'arrival' || e.type === 'transferin') && e.date <= date) inGroup = e.groupId;
      else if ((e.type === 'transferout' || e.type === 'sale' || e.type === 'mortality') && e.date < date) inGroup = null;
    });
    return inGroup === groupId;
  }

  // ------------------------------------------------------------ alerts
  function groupAlerts(state, groupId, asOf) {
    asOf = asOf || todayISO();
    const g = getGroup(state, groupId); if (!g || g.status !== 'active') return [];
    const cls = classOf(g), out = [], evs = groupEvents(state, groupId, asOf);
    const nameOf = e => e.animalId ? ((getAnimal(state, e.animalId) || {}).tag || 'animal') : 'the whole group';
    evs.filter(e => e.type === 'health' && e.withdrawalUntil && e.withdrawalUntil >= asOf).forEach(e => {
      if (e.animalId) { const a = getAnimal(state, e.animalId); if (!a || a.status !== 'active') return; }
      out.push({ level: 'warn', code: 'withdrawal', groupId, text: `Withdrawal period recorded until ${e.withdrawalUntil} for ${nameOf(e)} (${e.what}). Check before selling milk, eggs or meat.` });
    });
    if (g.mode === 'individual') {
      activeAnimals(state, groupId).forEach(a => {
        const r = reproStatus(state, a.id, asOf);
        if (r && r.pregnancy && r.pregnancy.expectedDueEnd) {
          const p = r.pregnancy;
          if (asOf > p.expectedDueEnd) out.push({ level: 'warn', code: 'due-window-passed', groupId, animalId: a.id, text: `${a.tag}'s typical due window (${p.expectedDueStart} to ${p.expectedDueEnd}) has passed. Check the animal and contact your vet if there is concern.` });
          else if (asOf >= addDays(p.expectedDueStart, -14)) out.push({ level: 'info', code: 'due-window', groupId, animalId: a.id, text: `${a.tag} may calve/kid/lamb between ${p.expectedDueStart} and ${p.expectedDueEnd}; prepare the clean, dry area and check her regularly.` });
        }
      });
    }
    if (cls.fattening && g.mode !== 'individual' && countOn(state, groupId, asOf) > 0) {
      const arrivals = evs.filter(e => e.type === 'arrival');
      const lastWeigh = [...evs].reverse().find(e => e.type === 'weigh');
      const ref = lastWeigh ? lastWeigh.date : (arrivals.length ? arrivals[0].date : null);
      if (ref && diffDays(ref, asOf) > 30) out.push({ level: 'info', code: 'stale-weigh', groupId, text: `No sample weighing for ${diffDays(ref, asOf)} days. Growth cannot be judged without it.` });
    }
    if (g.targetSaleDate) {
      const d = diffDays(asOf, g.targetSaleDate);
      if (d >= 0 && d <= 30) out.push({ level: 'info', code: 'target-near', groupId, text: `Target sale date ${g.targetSaleDate} is ${d} day${d === 1 ? '' : 's'} away.` });
    }
    return out;
  }
  function farmAlerts(state, asOf) {
    return ensure(state).groups.filter(g => g.status === 'active').flatMap(g => groupAlerts(state, g.id, asOf).map(a => Object.assign({ groupName: g.name }, a)));
  }
  function farmSummary(state, asOf) {
    const ls = ensure(state), active = ls.groups.filter(g => g.status === 'active');
    let head = 0, running = 0, net = 0;
    active.forEach(g => { const p = groupPnL(state, g.id, asOf); head += p.count; running += p.totalCost; net += p.net; });
    return { activeGroups: active.length, closedGroups: ls.groups.length - active.length, head, totalCost: round2(running), net: round2(net) };
  }

  // One-line, human description of a record for timelines.
  function describeEvent(state, e) {
    const spec = EVENT_TYPES[e.type] || { label: e.type }, a = e.animalId ? getAnimal(state, e.animalId) : null, who = a ? a.tag : '';
    const bits = [];
    switch (e.type) {
      case 'arrival': bits.push(`${e.count || 1} arrived`); if (who) bits.push(who); if (e.avgWeightKg) bits.push(`${round2(e.avgWeightKg)} kg`); break;
      case 'purchasecheck': bits.push(`Seller/source ${e.seller || 'not recorded'}`); if (e.ageClaim) bits.push(`age claim ${e.ageClaim}`); if (e.weighedKg) bits.push(`${round2(e.weighedKg)} kg checked`); if (e.pregnancyCheck && e.pregnancyCheck !== 'Not checked') bits.push(e.pregnancyCheck); break;
      case 'birth': bits.push(`${e.alive || 0} born alive`); if (e.stillborn) bits.push(`${e.stillborn} stillborn`); if (who) bits.push(`mother ${who}`); break;
      case 'weigh': bits.push(`${round2(e.avgKg)} kg${e.sampleN > 1 ? ` (avg of ${e.sampleN})` : ''}`); if (who) bits.push(who); if (e.method) bits.push(e.method); break;
      case 'feed': bits.push(e.feedItem || 'Feed'); if (e.qtyKg) bits.push(`${round2(e.qtyKg)} kg`); break;
      case 'health': bits.push(`${e.kind}: ${e.what}`); if (who) bits.push(who); if (e.withdrawalUntil) bits.push(`withdrawal to ${e.withdrawalUntil}`); break;
      case 'breed': bits.push(`${who} bred${e.method ? ' (' + e.method + ')' : ''}`); break;
      case 'pregcheck': bits.push(`${who}: ${e.result}`); break;
      case 'dryoff': bits.push(`${who} dried off`); break;
      case 'milk': bits.push(`${round2((e.am || 0) + (e.pm || 0))} L`); if (who) bits.push(who); break;
      case 'eggs': bits.push(`${e.collected} eggs`); if (e.broken) bits.push(`${e.broken} broken`); break;
      case 'productsale': bits.push(`${PRODUCT_LABEL[e.product] || 'Product'} sold`); if (e.qty) bits.push(`${round2(e.qty)} ${e.unit || ''}`.trim()); break;
      case 'cost': bits.push(COST_CAT_LABEL[e.category] || 'Cost'); break;
      case 'sale': bits.push(a ? `${who} sold` : `${e.count} sold`); if (e.avgWeightKg) bits.push(`${round2(e.avgWeightKg)} kg`); break;
      case 'mortality': bits.push(`${e.reason}${a ? ': ' + who : ' (' + (e.count || 1) + ')'}`); break;
      case 'transferin': bits.push(`${who} moved in`); break;
      case 'transferout': bits.push(`${who} moved out`); break;
      case 'note': bits.push(e.note); break;
      default: break;
    }
    return { label: spec.label, icon: spec.icon, text: bits.filter(Boolean).join(' · '), amount: e.amount == null ? null : e.amount, flow: e.flow || spec.flow || null };
  }

  return {
    CLASSES, MODES, EVENT_TYPES, GESTATION, GESTATION_RANGE, COST_CATS, COST_CAT_LABEL, PRODUCTS, PRODUCT_LABEL, MORTALITY_REASONS,
    isISO, addDays, diffDays, todayISO, setClock, setIdGenerator, round2,
    ensure, getGroup, getAnimal, getEvent, classOf, sortedEvents, groupEvents, countOn, headDays, countDelta,
    fieldsFor, allowedTypes, ageToDays, suggestTag, tagTaken,
    addGroup, updateGroup, setStockValue, closeGroup, reopenGroup, deleteGroup,
    addAnimal, updateAnimal, activeAnimals, groupAnimals,
    addEvent, updateEvent, deleteEvent, transferAnimal, rebuild,
    phasesFor, groupAvgAgeDays, animalAgeDays, reproStatus, animalWeightSeries, groupWeightSeries, adgOf,
    groupPnL, groupKPIs, animalSummary, animalPnL, groupAlerts, farmAlerts, farmSummary, describeEvent
  };
});
