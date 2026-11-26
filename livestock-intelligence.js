/* Data-driven livestock task scheduler.
   All timing and farmer-facing instructions come from livestock_lifecycle_templates
   in the canonical knowledge database. Adding a schedule to that data needs no UI rewrite. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.LIVESTOCK_INTELLIGENCE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const C = typeof LIVESTOCK_CORE !== 'undefined' ? LIVESTOCK_CORE : globalThis.LIVESTOCK_CORE;
  const CLASS_DOMAIN = { goat: 'goat-farming', sheep: 'sheep-farming', calf: 'calf-fattening', dairy: 'dairy-farming', poultry: 'desi-poultry' };
  const DAY_MS = 86400000;

  function hash(value) {
    let h = 2166136261;
    for (let i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  }
  function templatesFrom(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.livestockSchedules)) return data.livestockSchedules;
    const kb = typeof FARM_KB !== 'undefined' ? FARM_KB : globalThis.FARM_KB;
    return kb?.DATA?.livestockSchedules || [];
  }
  function withinWindow(date, asOf, pastDays, futureDays) {
    const delta = Date.parse(date + 'T00:00:00Z') - Date.parse(asOf + 'T00:00:00Z');
    return Number.isFinite(delta) && delta >= -pastDays * DAY_MS && delta <= futureDays * DAY_MS;
  }
  function scheduleApplies(group, schedule) {
    const domains = [CLASS_DOMAIN[group.classId], ...(schedule.related_domain_ids || [])];
    const linked = [...(schedule.domain_ids || []), ...(schedule.related_domain_ids || [])];
    return (schedule.class_ids || []).includes(group.classId) && domains.some(id => linked.includes(id));
  }
  function buildTasks(state, groupId, asOf, data) {
    const C = typeof LIVESTOCK_CORE !== 'undefined' ? LIVESTOCK_CORE : globalThis.LIVESTOCK_CORE;
    const g = C?.getGroup(state, groupId);
    if (!g || g.status !== 'active') return [];
    asOf = asOf || C.todayISO();
    if (C.countOn(state, g.id, asOf) <= 0) return [];
    const cls = C.CLASSES[g.classId], domainId = CLASS_DOMAIN[g.classId];
    const out = [];
    const add = (schedule, task, dueDate, anchorKey, anchorDate, animal, anchorEventId) => {
      if (!C.isISO(dueDate) || !withinWindow(dueDate, asOf, 7, 45)) return;
      const key = [g.id, schedule.id, anchorKey, task.id, dueDate].join('|');
      out.push({
        id: 'ls-t-' + hash(key), livestockPlanKey: key, taskType: 'livestock',
        livestockGroupId: g.id, livestockGroupName: g.name, livestockAnimalId: animal?.id || null,
        livestockAnimalName: animal?.tag || '', livestockScheduleId: schedule.id,
        livestockTemplateTaskId: task.id, livestockAnchorEventId: anchorEventId || (anchorKey.startsWith('rolling:') ? null : anchorKey),
        livestockAnchorDate: anchorDate, cycleId: null, crop: `Livestock · ${cls.name}`,
        fields: [], fieldIds: [], stage: task.stage || schedule.id, title: task.title,
        cat: 'Livestock', assignTo: 'Both', dueDate, status: 'pending', cost: 0,
        costType: 'flat', days: 1, laborType: '', note: g.name,
        action: task.action, check: task.check, avoid: task.avoid, smallWin: task.small_win,
        trigger: schedule.transferability_note || '', sourceStatus: schedule.status || 'active_reference',
        sourceIds: task.source_ids || [], relativeDay: C.diffDays(anchorDate, dueDate),
      });
    };
    const events = C.groupEvents(state, g.id, asOf);
    const schedules = templatesFrom(data).filter(s => scheduleApplies(g, s));
    schedules.forEach(schedule => {
      if (schedule.schedule_type === 'event') {
        const anchors = events.filter(e => e.type === schedule.anchor_event_type);
        anchors.forEach(event => {
          const age = C.diffDays(event.date, asOf);
          if (age < 0 || age > Number(schedule.max_anchor_age_days || 45)) return;
          if (schedule.anchor_event_type === 'birth' && C.countOn(state, g.id, asOf) <= 0) return;
          const linkedAnimals = schedule.anchor_animal_role === 'offspring' && event.offspringIds?.length
            ? event.offspringIds.map(id => C.getAnimal(state, id)).filter(Boolean)
            : [event.animalId ? C.getAnimal(state, event.animalId) : null];
          const subjects = linkedAnimals.length ? linkedAnimals : [null];
          subjects.forEach(animal => {
            const anchorKey = animal && schedule.anchor_animal_role === 'offspring' ? `${event.id}:${animal.id}` : event.id;
            (schedule.tasks || []).forEach(task => add(schedule, task, C.addDays(event.date, Number(task.offset_days) || 0), anchorKey, event.date, animal, event.id));
          });
        });
      } else if (schedule.schedule_type === 'rolling') {
        const anchorDate = C.isISO(g.openedOn) ? g.openedOn : (events[0]?.date || asOf);
        (schedule.tasks || []).forEach(task => {
          const count = 12, every = Math.max(1, Number(task.repeat_every_days) || 1);
          const firstDue = C.addDays(anchorDate, Number(task.offset_days) || 0);
          const elapsed = C.diffDays(firstDue, asOf);
          const startIndex = elapsed > 0 ? Math.max(0, Math.floor(elapsed / every) - 1) : 0;
          for (let i = startIndex; i < startIndex + count; i++) {
            const due = C.addDays(firstDue, i * every);
            add(schedule, task, due, `rolling:${anchorDate}`, anchorDate, null, null);
          }
        });
      } else if (schedule.schedule_type === 'confirmed_pregnancy' && g.mode === 'individual') {
        C.activeAnimals(state, g.id).filter(a => a.sex === 'F').forEach(animal => {
          const status = C.reproStatus(state, animal.id, asOf)?.pregnancy;
          if (!status || status.status !== 'confirmed' || !status.expectedDueStart) return;
          const anchorKey = status.breedEventId || `${animal.id}:${status.expectedDueStart}`;
          (schedule.tasks || []).forEach(task => {
            const due = C.addDays(status.expectedDueStart, -Number(task.days_before_window_start || 0));
            add(schedule, task, due, anchorKey, status.bredOn, animal);
          });
        });
      }
    });
    return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
  }
  function newTasks(state, groupId, asOf, data) {
    const existing = new Set((state.tasks || []).map(task => task.livestockPlanKey).filter(Boolean));
    return buildTasks(state, groupId, asOf, data).filter(task => !existing.has(task.livestockPlanKey));
  }
  function weatherRisks(group, wx, hasRecentBirth) {
    if (!group || !wx || !wx.ok) return [];
    const risks = [], temp = Number(wx.temp), rh = Number(wx.rh);
    if (group.classId === 'dairy' && group.species === 'cow' && Number.isFinite(temp) && Number.isFinite(rh)) {
      const thi = 0.8 * temp + (rh / 100) * (temp - 14.4) + 46.4;
      if (thi >= 68) risks.push({ type: 'dairy-thi', value: Math.round(thi * 10) / 10 });
    }
    if (wx.hotSoon) risks.push({ type: 'high-heat-forecast', max: Number(wx.maxNext3) });
    if (hasRecentBirth && wx.frost) risks.push({ type: 'cold-newborn-check', min: Number(wx.minNext3) });
    if (Number(wx.rainNext3) > 0 && ['goat', 'sheep', 'poultry'].includes(group.classId)) risks.push({ type: 'wet-housing-check', rain: Number(wx.rainNext3) });
    return risks;
  }
  function weightTargetPlan(input) {
    const currentKg = Number(input?.currentKg), targetKg = Number(input?.targetKg), days = Number(input?.days);
    if (!Number.isFinite(currentKg) || currentKg <= 0) return { ok: false, reason: 'record_current_weight' };
    if (!Number.isFinite(targetKg) || targetKg <= 0) return { ok: false, reason: 'set_target_weight' };
    if (!Number.isFinite(days) || days <= 0) return { ok: false, reason: 'target_date_not_future' };
    const requiredAdg = (targetKg - currentKg) / days;
    const observedRaw = input.observedAdg;
    const observedAdg = observedRaw == null || observedRaw === '' ? null : Number.isFinite(Number(observedRaw)) ? Number(observedRaw) : null;
    const q = input.quote || {};
    const perKg = q.status === 'current' && Number(q.price) > 0 && /kg/i.test(String(q.unit || '')) && !/head|animal/i.test(String(q.unit || ''));
    return {
      ok: true, currentKg, targetKg, days, requiredAdg,
      observedAdg,
      paceMet: observedAdg == null ? null : observedAdg >= requiredAdg,
      grossAtTarget: perKg && requiredAdg >= 0 ? targetKg * Number(q.price) : null,
      quotePerKg: perKg,
    };
  }
  function marketPerKg(quote) {
    return !!quote && quote.status === 'current' && Number.isFinite(Number(quote.price)) && Number(quote.price) > 0 && /kg/i.test(String(quote.unit || '')) && !/head|animal/i.test(String(quote.unit || ''));
  }
  function marketPerHead(quote) {
    return !!quote && quote.status === 'current' && Number.isFinite(Number(quote.price)) && Number(quote.price) > 0 && /head|animal/i.test(String(quote.unit || '')) && !/kg/i.test(String(quote.unit || ''));
  }
  function feedCostPerHeadDay(feedItems, quotes) {
    const items = Array.isArray(feedItems) ? feedItems : [], priceBook = quotes || {}, active = items.filter(item => Number(item?.kgPerHeadDay) > 0);
    if (!active.length) return { ok: false, reason: 'enter_feed_quantities', dailyCost: null, missingPrices: [] };
    const missingPrices = [], priced = [];
    active.forEach(item => {
      const qty = Number(item.kgPerHeadDay), override = item.priceOverridePerKg == null || item.priceOverridePerKg === '' ? null : Number(item.priceOverridePerKg), quote = priceBook[item.priceKeyId];
      const price = Number.isFinite(override) && override >= 0 ? override : marketPerKg(quote) ? Number(quote.price) : null;
      if (price == null) missingPrices.push(item.priceKeyId);
      else priced.push({ priceKeyId: item.priceKeyId, kgPerHeadDay: qty, pricePerKg: price, source: override != null ? 'plan_override' : 'market_price' });
    });
    if (missingPrices.length) return { ok: false, reason: 'missing_feed_prices', dailyCost: null, missingPrices, priced };
    return { ok: true, dailyCost: priced.reduce((sum, row) => sum + row.kgPerHeadDay * row.pricePerKg, 0), priced, missingPrices: [] };
  }
  function buildBuyBudgetPlan(input) {
    const p = input || {}, heads = Number(p.heads), entryWeightKg = Number(p.entryWeightKg), targetWeightKg = Number(p.targetWeightKg);
    const adgRaw = p.expectedAdg == null || p.expectedAdg === '' ? p.observedAdg : p.expectedAdg, adg = Number(adgRaw);
    const asOf = p.asOf || C.todayISO(), targetDate = String(p.targetDate || ''), errors = [];
    if (!Number.isInteger(heads) || heads <= 0) errors.push('Set a whole planned head count above zero.');
    if (!Number.isFinite(entryWeightKg) || entryWeightKg <= 0) errors.push('Enter the entry weight per head.');
    if (!Number.isFinite(targetWeightKg) || targetWeightKg <= 0 || targetWeightKg < entryWeightKg) errors.push('Target weight must be at least the entry weight.');
    if (!Number.isFinite(adg) || adg <= 0) errors.push('Enter a positive observed or planned daily gain.');
    if (!C.isISO(targetDate) || C.diffDays(asOf, targetDate) <= 0) errors.push('Choose a future target sale date.');
    if (errors.length) return { ok: false, errors };
    const gainKg = targetWeightKg - entryWeightKg, days = gainKg <= 0 ? 0 : Math.ceil(gainKg / adg), buyDate = C.addDays(targetDate, -days);
    const feed = feedCostPerHeadDay(p.feedItems, p.feedQuotes);
    const perHeadDayOther = Number(p.otherCostPerHeadDay) || 0;
    const purchaseOverride = p.purchasePricePerHead == null || p.purchasePricePerHead === '' ? null : Number(p.purchasePricePerHead);
    const purchaseQuote = p.purchaseQuote || {}, purchasePrice = Number.isFinite(purchaseOverride) && purchaseOverride >= 0 ? purchaseOverride : marketPerHead(purchaseQuote) ? Number(purchaseQuote.price) : null;
    const purchaseBudget = Number.isFinite(purchasePrice) && purchasePrice >= 0 ? purchasePrice * heads : null;
    const feedBudget = feed.ok ? feed.dailyCost * heads * days : null;
    const otherBudget = perHeadDayOther * heads * days;
    const lossPct = Math.max(0, Math.min(100, Number(p.expectedLossPct) || 0)), saleOverride = p.salePriceOverridePerKg == null || p.salePriceOverridePerKg === '' ? null : Number(p.salePriceOverridePerKg);
    const quote = p.saleQuote || {}, salePrice = Number.isFinite(saleOverride) && saleOverride > 0 ? saleOverride : marketPerKg(quote) ? Number(quote.price) : null;
    const survivingHeads = heads * (1 - lossPct / 100), sellingCost = Math.max(0, Number(p.sellingCostPerHead) || 0);
    const grossAtTarget = salePrice == null ? null : survivingHeads * targetWeightKg * salePrice;
    const totalBudget = purchaseBudget != null && feedBudget != null ? purchaseBudget + feedBudget + otherBudget : null;
    const saleFees = survivingHeads * sellingCost;
    const netScenario = totalBudget != null && grossAtTarget != null ? grossAtTarget - saleFees - totalBudget : null;
    const missing = [];
    if (purchaseBudget == null) missing.push('current Market Prices purchase quote or plan-only purchase price override per head');
    if (!feed.ok) missing.push(feed.reason === 'enter_feed_quantities' ? 'feed quantities' : `current Market Prices or plan-only feed prices for ${feed.missingPrices.join(', ')}`);
    if (salePrice == null) missing.push('current liveweight quote or plan-only sale price');
    return { ok: true, heads, entryWeightKg, targetWeightKg, gainKg, adg, days, targetDate, buyDate,
      feedDailyCostPerHead: feed.ok ? feed.dailyCost : null, feedBudget, purchasePricePerHead: purchasePrice,
      purchasePriceSource: purchaseOverride != null ? 'plan_override' : purchasePrice != null ? 'market_price_quote' : null, purchaseBudget, otherBudget, totalBudget,
      grossAtTarget, netScenario, breakEvenPricePerKg: totalBudget != null && survivingHeads > 0 && targetWeightKg > 0 ? (totalBudget + saleFees) / (survivingHeads * targetWeightKg) : null,
      salePricePerKg: salePrice, salePriceSource: saleOverride != null ? 'plan_override' : salePrice != null ? 'market_price_quote' : null,
      projectedSurvivingHeads: survivingHeads, expectedLossPct: lossPct, missing, feed,
      assumptions: ['All planned head-days are costed for the full duration even if expected losses occur.', 'Future sale uses the entered future target date and the stated price assumption.', 'No ration is prescribed; enter the actual planned kg as-fed per head per day and verify nutrition locally.'] };
  }
  function sellVsKeep(input) {
    const p = input || {}, errors = [], heads = Number(p.heads), currentWeightKg = Number(p.currentWeightKg), days = Number(p.days);
    const adg = Number(p.expectedAdg == null || p.expectedAdg === '' ? p.observedAdg : p.expectedAdg);
    if (!Number.isInteger(heads) || heads <= 0) errors.push('Record the current head count.');
    if (!Number.isFinite(currentWeightKg) || currentWeightKg <= 0) errors.push('Record a recent current weight.');
    if (!Number.isInteger(days) || days <= 0) errors.push('Choose positive whole days to keep.');
    if (!Number.isFinite(adg) || adg <= 0) errors.push('Enter observed or planned daily gain.');
    if (errors.length) return { ok: false, errors };
    const quote = p.saleQuote || {}, currentOverride = p.salePriceOverridePerKg == null || p.salePriceOverridePerKg === '' ? null : Number(p.salePriceOverridePerKg);
    const futureOverride = p.futureSalePriceOverridePerKg == null || p.futureSalePriceOverridePerKg === '' ? null : Number(p.futureSalePriceOverridePerKg);
    const currentPrice = Number.isFinite(currentOverride) && currentOverride > 0 ? currentOverride : marketPerKg(quote) ? Number(quote.price) : null;
    const futurePrice = Number.isFinite(futureOverride) && futureOverride > 0 ? futureOverride : currentPrice;
    const feed = feedCostPerHeadDay(p.feedItems, p.feedQuotes), other = Number(p.otherCostPerHeadDay) || 0;
    const lossPct = Math.max(0, Math.min(100, Number(p.expectedLossPct) || 0)), saleCost = Math.max(0, Number(p.sellingCostPerHead) || 0);
    const missing = [];
    if (currentPrice == null) missing.push('fresh per-kg Market Price quote or plan-only current sale price');
    if (futurePrice == null) missing.push('future sale price');
    if (!feed.ok) missing.push(feed.reason === 'enter_feed_quantities' ? 'feed quantities' : `current Market Prices or plan-only feed prices for ${feed.missingPrices.join(', ')}`);
    if (missing.length) return { ok: false, errors: missing, heads, currentWeightKg, days, adg, feed };
    const currentGross = heads * currentWeightKg * currentPrice, sellNowNet = currentGross - heads * saleCost;
    const futureWeightKg = currentWeightKg + adg * days, survivors = heads * (1 - lossPct / 100);
    const futureGross = survivors * futureWeightKg * futurePrice, holdingCost = heads * (feed.dailyCost + other) * days;
    const keepNet = futureGross - survivors * saleCost - holdingCost, incremental = keepNet - sellNowNet;
    return { ok: true, heads, currentWeightKg, futureWeightKg, expectedAdg: adg, days, expectedLossPct: lossPct,
      currentPricePerKg: currentPrice, futurePricePerKg: futurePrice, futurePriceAssumesCurrent: futureOverride == null,
      currentGross, sellNowNet, futureGross, holdingCost, keepNet, incremental,
      scenario: incremental > 0 ? 'keep_scenario_higher' : incremental < 0 ? 'sell_scenario_higher' : 'approximately_even',
      assumptions: ['Purchase cost already spent is excluded as a sunk cost.', 'All current head-days are charged feed and other running costs for the full holding period.', 'Current price is assumed to hold in the future unless a plan-only future price is entered.', 'Expected deaths are not a forecast; the loss percentage is a user scenario.', 'Financing cost, price volatility, health changes, and changing grade or deductions are not included.'] };
  }
  return { buildTasks, newTasks, weatherRisks, weightTargetPlan, feedCostPerHeadDay, buildBuyBudgetPlan, sellVsKeep, CLASS_DOMAIN };
});
