/* Data-driven livestock task scheduler.
   All timing and farmer-facing instructions come from livestock_lifecycle_templates
   in the canonical knowledge database. Adding a schedule to that data needs no UI rewrite. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.LIVESTOCK_INTELLIGENCE = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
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
  return { buildTasks, newTasks, weatherRisks, weightTargetPlan, CLASS_DOMAIN };
});
