// ================================================================
// VILLICUS — crop-tracker.js v1.0
// Dynamic Crop Execution Tracker
//
// Architecture:
//   plans-v2.js  → static cost planner (what you PLAN to spend)
//   crop-tracker → execution layer (what ACTUALLY happened, variance,
//                  downstream date ripple, alerts → ENGINE)
//
// Key features:
//   • Taunsa-specific knowledge DB for Mung, Rice, Wheat, Cotton
//   • Links saved season plans to active S.cycles
//   • Per-stage actual logging: date, qty, cost, notes
//   • Variance engine: planned vs actual (date slip, cost overrun)
//   • Downstream date ripple: if nursery late → transplant shifts → alert
//   • Hard deadline enforcement (Taunsa audit rules)
//   • Feeds alerts back to ENGINE for dashboard display
// ================================================================

function afmMigrateCropTrackerReferences(trackerState, farmState) {
  if(!trackerState || trackerState.referenceSchemaV1) return false;
  farmState = farmState || {fields:[],crops:[],cycles:[]};
  const fields = farmState.fields || [];
  const crops = farmState.crops || [];
  trackerState.migrationWarnings = Array.isArray(trackerState.migrationWarnings) ? trackerState.migrationWarnings : [];
  const warn = (tracker, entity, label) => {
    const warning = {trackerId:tracker.id || '', entity, label:String(label || ''), reason:`Could not uniquely match this saved ${entity} name to a farm record. Review the tracker against its saved name.`};
    if(!trackerState.migrationWarnings.some(w => w.trackerId === warning.trackerId && w.entity === warning.entity && w.label === warning.label)) trackerState.migrationWarnings.push(warning);
  };
  Object.values(trackerState.trackers || {}).forEach(tracker => {
    if(!tracker || typeof tracker !== 'object') return;
    const names = Array.isArray(tracker.fields) ? tracker.fields : typeof tracker.fields === 'string' ? tracker.fields.split(',').map(x=>x.trim()).filter(Boolean) : [];
    const previousIds = Array.isArray(tracker.fieldIds) ? tracker.fieldIds : [];
    const fieldIds = [];
    for(let i=0;i<Math.max(names.length,previousIds.length);i++) {
      const savedId = String(previousIds[i] || '');
      const byId = fields.find(f => String(f.id) === savedId);
      if(byId) { if(!fieldIds.includes(String(byId.id))) fieldIds.push(String(byId.id)); names[i] = byId.name; continue; }
      if(savedId) { warn(tracker,'field',names[i] || savedId); continue; }
      const matches = fields.filter(f => afmRefKey(f.name) === afmRefKey(names[i]));
      if(matches.length === 1) { fieldIds.push(String(matches[0].id)); names[i] = matches[0].name; }
      else if(names[i]) warn(tracker,'field',names[i]);
    }
    tracker.fields = names;
    tracker.fieldIds = fieldIds;
    const savedCropId = String(tracker.cropId || '');
    const byCropId = crops.find(c => String(c.id) === savedCropId);
    if(byCropId) tracker.crop = byCropId.name;
    else if(savedCropId) warn(tracker,'crop',tracker.crop || savedCropId);
    else {
      const matches = crops.filter(c => afmRefKey(c.name) === afmRefKey(tracker.crop));
      if(matches.length === 1) { tracker.cropId = String(matches[0].id); tracker.crop = matches[0].name; }
      else if(tracker.crop) warn(tracker,'crop',tracker.crop);
    }
    if(tracker.cycleId && !(farmState.cycles || []).some(c => String(c.id) === String(tracker.cycleId))) warn(tracker,'cycle',tracker.cycleId);
  });
  trackerState.referenceSchemaV1 = true;
  return true;
}

const CROP_TRACKER = (() => {

  const STORAGE_KEY = 'afm_crop_tracker_v1';

  function _hasMatchingRegionalProfile() {
    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    return (settings.agronomyRegion || 'south-punjab') !== 'other'
      && (settings.marketCountry || 'Pakistan') === 'Pakistan'
      && (settings.currency || 'PKR') === 'PKR'
      && (typeof MARKET_INTEL === 'undefined' || MARKET_INTEL.isSouthPunjabMarket());
  }

  // ── 1. TAUNSA-SPECIFIC KNOWLEDGE DATABASE ──────────────────────────────────
  // Each crop defines:
  //   stages[]      : ordered execution milestones (maps to plans-v2 stages)
  //   hardDeadlines : date rules that must not be violated — failure = alert
  //   durationRules : heat-adjusted duration logic (Taunsa vs textbook)
  //   auditRules    : non-negotiable agronomic rules for alert generation
  // -----------------------------------------------------------------------

  const TAUNSA_KB = {

    // ════════════════════════════════════════════════════════════
    // MUNG BEAN — Taunsa clay, ridge sowing recommended
    // Varieties: Azri 2021, Azri 2018, NM-2021, PRI-NIAB Mung
    // System advises on best practice — user decides.
    // ════════════════════════════════════════════════════════════
    'Mung Bean': {
      varieties: {
        'Azri 2021':    { days: 62, fieldDays: '55–62 (Taunsa heat)', note: 'Best for Taunsa heat and saline clay. Partially resistant to Yellow Mosaic Virus. Ripens fast in April–May heat — do not wait for textbook 65 days.' },
        'Azri 2018':    { days: 65, fieldDays: '58–65 (Taunsa heat)', note: 'Predecessor of Azri 2021. Good heat tolerance, similar management.' },
        'NM-2021':      { days: 68, fieldDays: '62–68',               note: 'Higher yield potential under optimal conditions. Slightly longer duration.' },
        'PRI-NIAB Mung':{ days: 70, fieldDays: '65–70',               note: 'Standard variety. Suitable for normal temperature seasons.' },
      },
      defaultVariety: 'Azri 2021',
      fieldDaysNote: 'At Taunsa April–May temperatures (38–45°C), mung ripens significantly faster than textbook duration. Monitor from Day 52 onwards — do not count days mechanically.',
      seedingMethod: 'Ridge sowing (کٹے) strongly recommended for Taunsa heavy clay — reduces root rot risk by ~80%. Ridge height 15–20 cm, spacing 50–60 cm.',
      seedingMethodNote: 'Flat sowing on Taunsa clay causes waterlogging at root zone. Ridge sowing keeps roots above water table.',
      sowingWindow: 'Apr 15 – May 10 (optimal Apr 18–25 for wheat-mung-paddy rotation; adjust based on your actual rotation and target)',
      sowingTimeNote: 'Sow 5–9 AM — afternoon heat above 40°C significantly reduces germination rate.',
      ureaAdvisory: 'Urea on mung is not recommended — mung fixes its own nitrogen via Rhizobium. Urea typically increases vegetative growth, extends duration, and reduces pod-to-leaf ratio. However, if Rhizobium inoculation was skipped, a small dose at vegetative stage may prevent N deficiency.',

      milestones: [
        { key: 'land_prep',       label: 'Land Preparation + Ridging', dayFromSow: -2 },
        { key: 'sowing',          label: 'Mung Sowing',                 dayFromSow: 0,  critical: true, criticalNote: 'Sow early morning (5–9 AM). Apply Rhizobium seed treatment before sowing for best results.' },
        { key: 'germination_irr', label: 'Germination Irrigation',      dayFromSow: 2,  criticalNote: 'Light water in furrows only — 2 days after sowing. Do not let water reach ridge top on clay soil.' },
        { key: 'veg_irr1',        label: 'Vegetative Irrigation 1',     dayFromSow: 10 },
        { key: 'veg_irr2',        label: 'Vegetative Irrigation 2',     dayFromSow: 20 },
        { key: 'whitefly_spray',  label: 'Whitefly Scout / Spray',      dayFromSow: 15, criticalNote: 'MYMV (Yellow Mosaic Virus) spreads via whitefly. Scout every 5 days — spray imidacloprid at first sighting.' },
        { key: 'pre_flower_irr',  label: 'Pre-Flower Irrigation',       dayFromSow: 30, critical: true, criticalNote: 'Do not skip — moisture stress before flowering causes bud drop.' },
        { key: 'flowering_irr',   label: 'Flowering Irrigation',        dayFromSow: 38, critical: true, criticalNote: 'Most critical stage. Irrigate every 5–6 days. Drought during flowering = permanent yield loss — no recovery.' },
        { key: 'pod_fill_irr',    label: 'Pod Fill Irrigation',         dayFromSow: 48, criticalNote: 'One more irrigation improves grain weight.' },
        { key: 'stop_irr',        label: 'Stop Irrigation (pods blackening)', dayFromSow: 52, criticalNote: 'Stop all water when pods start blackening. Continued irrigation causes pod splitting and grain loss.' },
        { key: 'monitor',         label: 'Start Daily Monitoring',      dayFromSow: 52, criticalNote: 'Begin monitoring from Day 52 regardless of variety textbook duration. Taunsa heat accelerates maturity.' },
        { key: 'harvest',         label: 'Mung Harvest',                dayFromSow: 58, critical: true, criticalNote: 'Harvest at 80% black pods — early morning to reduce pod shattering. Do not wait for 100%.' },
      ],

      hardDeadlines: [], // No fixed-date enforcement — sow date drives all calculations

      auditRules: [
        { rule: 'rhizobium_advisory',
          test: (log) => log.some(e => /rhizobium|inoculant/i.test(e.item || '')),
          alertTitle: '💡 Rhizobium Inoculant Not Logged',
          alertBody: 'Rhizobium seed treatment not yet logged. Strongly recommended — fixes nitrogen, reduces need for urea, improves pod set. Log it when applied.',
          level: 'info' },
        { rule: 'urea_advisory',
          test: (log) => !log.some(e => /urea/i.test(e.item || '')),
          alertTitle: '💡 Urea Applied to Mung',
          alertBody: 'Urea application logged. Note: mung fixes its own N via Rhizobium — urea typically extends duration and increases leaf growth at expense of pods. If used, keep dose minimal and avoid at flowering stage.',
          level: 'info' },
      ],

      contingency: {
        trigger: 'Harvest delayed relative to rotation target',
        action: 'Assess downstream crop window — paddy transplant, maize sowing, or other rotation crop.',
        note: 'System shows your calculated harvest date. If this conflicts with your next crop target, review whether to proceed or adjust.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // RICE — Basmati varieties: 1509, PB-1885, 1847, 1121
    // System recommends, user decides. Each variety carries its
    // own duration and timing profile — shown as advisory, not enforcement.
    // ════════════════════════════════════════════════════════════
    'Rice': {
      varieties: {
        '1509':    { days: 115, harvestWindow: 'Oct 5–15',  stemBorerRisk: 'Low (harvests before cold)',   note: 'Best fit for Jun 25–28 transplant. Finishes before cold-weather stem borer 2nd generation.' },
        'PB-1885': { days: 120, harvestWindow: 'Oct 10–20', stemBorerRisk: 'Low-Medium',                   note: 'Good yield, slightly longer than 1509. Transplant by Jun 20 for safe harvest.' },
        '1847':    { days: 148, harvestWindow: 'Nov 1–15',  stemBorerRisk: 'High (harvests in cold)',      note: 'Long-duration variety. If transplanted late June, harvest falls in cold weather — monitor stem borer carefully. Requires careful timing management.' },
        '1121':    { days: 130, harvestWindow: 'Oct 20–Nov 1', stemBorerRisk: 'Medium',                   note: 'Premium aromatic, longer duration than 1509. Transplant by Jun 15 for Oct harvest.' },
      },
      defaultVariety: '1509',
      fieldDaysNote: 'Duration and harvest window depend on variety and transplant date. System calculates from your actual transplant date.',
      nurseryDurationDays: 45,
      nurseryNote: 'Nursery starts 45 days before transplant target. Earlier transplant = earlier harvest = lower stem borer and cold-weather risk.',
      optimalTransplantWindow: 'Jun 20 – Jul 1 (earlier = safer for all varieties)',
      zincNote: 'Taunsa clay is zinc-deficient. Zinc sulphate 5 kg/ac at puddling is strongly recommended for all varieties — stunted growth without it.',

      milestones: [
        { key: 'nursery_start',   label: 'Paddy Nursery Start',            dayFromTransplant: -45, critical: true,  criticalNote: 'Nursery starts 45 days before your target transplant date. Adjust your transplant target to set this date correctly.' },
        { key: 'nursery_ready',   label: 'Nursery Ready',                  dayFromTransplant: -1,  dependsOn: 'nursery_start' },
        { key: 'moong_cleared',   label: 'Previous Crop Field Cleared',    dayFromTransplant: -7 },
        { key: 'puddling',        label: 'Main Field Puddling + Zinc',     dayFromTransplant: -4,  critical: true,  criticalNote: 'Apply zinc sulphate 5 kg/ac during puddling — strongly recommended for Taunsa clay.' },
        { key: 'transplant',      label: 'Paddy Transplant',               dayFromTransplant: 0,   critical: true,  criticalNote: 'Transplant in evening to reduce wilting. 2–3 seedlings/hill, 20×15 cm spacing.' },
        { key: 'standing_water',  label: 'Standing Water Established',     dayFromTransplant: 1,   criticalNote: 'Maintain 5 cm standing water for 7 days post-transplant.' },
        { key: 'urea_td1',        label: 'Urea Top Dress 1 (Day 25)',     dayFromTransplant: 25 },
        { key: 'stem_borer_sp1',  label: 'Stem Borer Spray 1 (Day 25)',   dayFromTransplant: 25,  critical: true,  criticalNote: 'Chlorpyrifos 40EC — 2.5 ml/L. Earlier transplant means this spray is in warm weather before 2nd-generation borer pressure.' },
        { key: 'stem_borer_sp2',  label: 'Stem Borer Spray 2 (Day 50)',   dayFromTransplant: 50 },
        { key: 'urea_td2',        label: 'Urea Top Dress 2 (Day 55–60)', dayFromTransplant: 58,  criticalNote: 'Panicle initiation — last recommended urea timing. Urea after heading reduces grain quality.' },
        { key: 'blast_spray',     label: 'Preventive Blast Spray (Booting)', dayFromTransplant: 60, critical: true, criticalNote: 'Tricyclazole 75WP 1 g/L at booting. Preventive is far better than curative — neck blast is very hard to recover from.' },
        { key: 'booting_water',   label: 'Booting Water (No Gap)',         dayFromTransplant: 60,  critical: true,  criticalNote: 'Water shortage at booting = fewer grains per panicle.' },
        { key: 'flower_water',    label: 'Flowering Water (No Gap)',       dayFromTransplant: 75,  critical: true,  criticalNote: 'Most sensitive period. Drought during anthesis = sterile flowers = empty grains.' },
        { key: 'stop_irr',        label: 'Stop Irrigation (10d pre-harvest)', dayFromTransplant: -999, criticalNote: 'Stop 10 days before planned harvest. Hardens grain, reduces lodging.' },
        { key: 'harvest',         label: 'Paddy Harvest',                  dayFromTransplant: 115, critical: true,  criticalNote: 'Target 80% golden panicles. Harvest timing relative to cold weather depends on your variety and transplant date — system shows calculated harvest window.' },
      ],

      hardDeadlines: [], // No fixed-date enforcement — dates are calculated from user's transplant date

      auditRules: [
        { rule: 'zinc_advisory', test: (log) => log.some(e => /zinc/i.test(e.item || '')),
          alertTitle: '💡 Zinc Sulphate Not Yet Logged',
          alertBody: 'Zinc sulphate at puddling not logged yet. Taunsa clay is zinc-deficient — strongly recommended 5 kg/ac. Log it when applied.',
          level: 'info' },
        { rule: 'urea_after_heading_advisory', test: (log) => !log.some(e => /urea/i.test(e.item || '') && (e.dayFromTransplant || 0) > 80),
          alertTitle: '💡 Urea After Heading Note',
          alertBody: 'Urea after heading/flowering reduces grain quality (chalky, hollow). If applied, consider reducing dose.',
          level: 'warning' },
      ],

      contingency: {
        trigger: 'Late transplant relative to variety duration',
        action: 'Check calculated harvest date vs expected cold-weather onset for your area.',
        note: 'System automatically recalculates harvest window from your actual transplant date and chosen variety. Review harvest timing if transplant was delayed.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // WHEAT — Taunsa (Rabi, harvest April, feeds into mung rotation)
    // ════════════════════════════════════════════════════════════
    'Wheat': {
      variety: 'NARC-2009 / Akbar-2019 / PB-1885',
      textbookDays: 130,
      fieldDays: { min: 120, max: 135 },
      fieldDaysNote: 'Taunsa April heat can accelerate maturity. Monitor grain hardness from Day 115.',
      harvestWindow: 'Apr 14–16 (optimal under 36–38°C, zero rain)',
      harvestTimeOfDay: '09:00–18:00 only — morning dew raises grain moisture.',
      postHarvestRules: ['Do NOT burn stubble — kills Rhizobium and soil microbes needed for mung inoculation.', 'Rotavate stubble into soil immediately after harvest.', 'Book combine harvester 2–3 days in advance.'],

      milestones: [
        { key: 'sowing',      label: 'Wheat Sowing',           dayFromSow: 0,   hardDeadline: 'Nov 30' },
        { key: 'irr1',        label: 'Germination Irrigation', dayFromSow: 5 },
        { key: 'urea_cri',    label: 'Urea CRI Stage',         dayFromSow: 21,  critical: true, criticalNote: 'Crown Root Initiation — most responsive N timing.' },
        { key: 'irr2',        label: 'Tillering Irrigation',   dayFromSow: 21 },
        { key: 'weedicide',   label: 'Weedicide (IPU+2,4-D)', dayFromSow: 28,  criticalNote: 'Apply 25–35 DAS; do not apply during frost.' },
        { key: 'irr3',        label: 'Jointing Irrigation',    dayFromSow: 52 },
        { key: 'irr4',        label: 'Flag Leaf Irrigation',   dayFromSow: 78,  critical: true },
        { key: 'irr5',        label: 'Grain Fill Irrigation',  dayFromSow: 95,  critical: true },
        { key: 'harvest',     label: 'Wheat Harvest',          dayFromSow: 128, critical: true, criticalNote: 'Harvest when grain hard and golden. Thresh immediately. Dry to 14% before bagging.' },
      ],

      hardDeadlines: [
        { key: 'sowing_rabi',  milestone: 'sowing',  latestDate: 'Nov 30', consequence: 'Late sowing = reduced tillering, lower yield.' },
        { key: 'harvest_mung', milestone: 'harvest', latestDate: 'Apr 20', consequence: 'Wheat harvest after Apr 20 → mung sowing after Apr 25 → harvest after Jun 28 → paddy window lost.' },
      ],

      auditRules: [
        { rule: 'no_stubble_burn', test: (log) => !log.some(e => /burn|jala/i.test(e.notes || '')), alertTitle: '⛔ Stubble Burning Detected', alertBody: 'Burning kills Rhizobium bacteria — destroys N-fixation for following mung crop. Rotavate stubble instead.' },
      ],
    },

    // ════════════════════════════════════════════════════════════
    // COTTON — South Punjab BT varieties (Kharif)
    // ════════════════════════════════════════════════════════════
    'Cotton': {
      variety: 'BT Cotton (CIM-573 / CIM-632 / IUB-13)',
      textbookDays: 165,
      fieldDays: { min: 155, max: 175 },
      sowingWindow: 'Apr 15 – May 15 (earlier = better for bollworm pressure)',
      peakIrrigations: ['Flowering (Day 90–110)', 'Boll Development (Day 110–140)'],

      milestones: [
        { key: 'sowing',       label: 'Cotton Sowing',           dayFromSow: 0,   hardDeadline: 'May 15' },
        { key: 'emergence_irr',label: 'Emergence Irrigation',    dayFromSow: 8 },
        { key: 'veg_urea1',    label: 'Urea Split 1 (Veg)',      dayFromSow: 30,  critical: true },
        { key: 'squaring_irr', label: 'Squaring Irrigation',     dayFromSow: 65,  critical: true },
        { key: 'flower_irr',   label: 'Flowering Irrigation',    dayFromSow: 95,  critical: true, criticalNote: 'Most critical irrigation — never skip.' },
        { key: 'pbw_spray',    label: 'Pink Bollworm Spray',     dayFromSow: 95,  critical: true, criticalNote: 'Emamectin Benzoate at 5% open flowers.' },
        { key: 'boll_irr',     label: 'Boll Development Irr',   dayFromSow: 115, critical: true },
        { key: 'harvest',      label: 'Cotton Picking Start',    dayFromSow: 150, criticalNote: 'Multiple pickings; harvest open bolls every 15–20 days.' },
      ],

      hardDeadlines: [
        { key: 'sow_deadline', milestone: 'sowing', latestDate: 'May 15', consequence: 'Late sowing reduces bollworm-free early boll period.' },
      ],

      auditRules: [
        { rule: 'flower_irr_done', test: (log) => log.some(e => e.milestone === 'flower_irr' && e.actual), alertTitle: '🔴 Flowering Irrigation Overdue', alertBody: 'Cotton flowering irrigation not logged. This is the most critical irrigation — yield directly at risk.' },
      ],
    },

    // ════════════════════════════════════════════════════════════
    // MAIZE KHARIF GRAIN — YH-5427 / FH-1046
    // Jul 15–Nov 10 | Taunsa heavy clay, ridge system mandatory
    // ════════════════════════════════════════════════════════════
    'Maize Kharif': {
      varieties: {
        'YH-5427 (MMRI)':  { days: 100, fieldDays: '95–105', note: 'PRIMARY. South Punjab heat-bred. Confirmed stalk rot resistance. Green stalk at maturity = bonus fodder Rs.3,000–5,000/acre. Buy certified F1 only — saved seed yields 30–50% less.' },
        'FH-1046 (AARI)':  { days: 105, fieldDays: '100–110', note: 'SECONDARY when YH-5427 unavailable. Avoid for sowing after Aug 1 — 110-day duration hits Nov cold at grain fill.' },
        'DK-9108 (Dekalb)':{ days: 100, fieldDays: '95–105', note: 'High yield ceiling but 50% seed cost premium. Avoid post-Aug 1 sowing.' },
      },
      defaultVariety: 'YH-5427 (MMRI)',
      sowingWindow: 'Jul 15 – Aug 10 (HARD DEADLINE Aug 10 for grain crop)',
      sowingWindowNote: 'After Aug 10: abandon grain plan, switch to Maize Fodder. Beyond Aug 10, pollination hits November cold — grain fill fails.',
      fieldDaysNote: 'Harvest before sustained night temp <15°C (approx Nov 15 Taunsa). Target Oct 10–Nov 10.',

      milestones: [
        { key: 'ridge_prep',    label: 'Ridge Preparation (20–25 cm)',    dayFromSow: -2,  critical: true, criticalNote: 'MANDATORY before sowing. 20–25 cm ridges, 60 cm row spacing, exit drains open. Cannot be fixed post-germination. Flat clay + monsoon = Fusarium stalk rot in 48 hrs.' },
        { key: 'sowing',        label: 'Maize Sowing',                    dayFromSow: 0,   critical: true, criticalNote: 'Seed treatment: Imidacloprid 70WS 5g/kg + Thiram 2g/kg. Basal: DAP 1 bag + SOP 25 kg + ZnSO₄ 5 kg in ridge furrow. ZERO urea at sowing. 3–4 cm depth on ridge slope.' },
        { key: 'germination',   label: 'Germination Check',               dayFromSow: 7,   criticalNote: 'Target ≥90% emergence. If <70% by Day 7: gap-fill with nursery seedlings immediately.' },
        { key: 'irr1_urea1',    label: '1st Irrigation + 1st Urea',       dayFromSow: 22,  critical: true, criticalNote: 'First furrow irrigation at knee height. Apply Urea 1 bag in standing water. Begin FAW whorl check.' },
        { key: 'earthing_urea2',label: 'Earthing Up + 2nd Urea',          dayFromSow: 37,  critical: true, criticalNote: 'Hill soil to plant base. Apply 2nd Urea 1 bag before tassel emergence. LAST nitrogen — zero fertilizer after this.' },
        { key: 'faw_scout',     label: 'FAW Weekly Scout (starts Day 10)',dayFromSow: 10,  criticalNote: 'Open whorl manually — check for sawdust-like frass. FAW is invisible on leaf surface. Spray Chlorantraniliprole 18.5SC 60mL/acre at first larva or frass.' },
        { key: 'silking_irr',   label: 'Silking Irrigation Window',        dayFromSow: 57,  critical: true, criticalNote: 'IRRIGATE EVERY 6–7 DAYS from Day 55–70 WITHOUT EXCEPTION. Single drought event = 20–35% permanent kernel loss. Check silk daily — fresh green = adequate moisture.' },
        { key: 'grain_fill_irr',label: 'Grain Fill Irrigation',           dayFromSow: 78,  criticalNote: 'Every 8 days. Monitor stalk push test — soft = rot. Stop 10 days before harvest.' },
        { key: 'stop_irr',      label: 'Stop Irrigation (10d pre-harvest)',dayFromSow: 90,  criticalNote: 'Stop 10 days before harvest. Field must be firm for combine.' },
        { key: 'harvest',       label: 'Maize Harvest',                   dayFromSow: 100, critical: true, criticalNote: 'Harvest before Nov 10. Husk brown, grain hard, black layer at kernel base. Dry grain in sun 3–4 days to 14% moisture. Do NOT bag wet grain — aflatoxin in 2 weeks.' },
      ],

      hardDeadlines: [
        { key: 'sow_deadline',  milestone: 'sowing',  latestDate: 'Aug 10', consequence: 'After Aug 10 for grain crop: pollination hits November cold, grain fill fails. Switch to Maize Fodder plan.' },
        { key: 'harvest_dl',    milestone: 'harvest', latestDate: 'Nov 10', consequence: 'Cold nights post-Nov 15 cause grain moisture uptake, weight loss, and mold.' },
      ],

      auditRules: [
        { rule: 'zinc_check', test: (log) => log.some(e => /zinc|zn/i.test(e.item || '')),
          alertTitle: '⚠️ ZnSO₄ Not Logged',
          alertBody: 'ZnSO₄ 5 kg/acre not yet logged. Taunsa clay universally zinc-deficient — 15–25% yield loss if skipped. Log at sowing.',
          level: 'warning' },
        { rule: 'ridge_check', test: (log) => log.some(e => e.milestone === 'ridge_prep' && e.actual),
          alertTitle: '🔴 Ridge Preparation Not Logged',
          alertBody: 'Ridge system (20–25 cm) must be built before sowing on clay. Waterlogging without ridges causes 50–100% yield loss in first monsoon rain.',
          level: 'warning' },
        { rule: 'saved_seed_advisory', test: (log) => !log.some(e => /saved|ghar|second.gen/i.test(e.notes || '')),
          alertTitle: '💡 Verify Certified F1 Seed',
          alertBody: 'Ensure certified F1 hybrid seed (not saved). Second-generation hybrid seed collapses yield 30–50% — most common avoidable failure at Taunsa.',
          level: 'info' },
      ],

      contingency: {
        trigger: 'Sowing forced after Aug 10',
        action: 'Switch to Maize Fodder plan — do not attempt grain crop after Aug 10.',
        note: 'Grain crop after Aug 10 pollination hits November cold. Fodder harvest at Day 60–75 remains viable.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // MAIZE SPRING (BAHARIA) — YH-5427 / FH-1046
    // Feb 15–Jun 15 | 20–25% higher yield than Kharif
    // ════════════════════════════════════════════════════════════
    'Maize Spring': {
      varieties: {
        'YH-5427 (MMRI)': { days: 90, fieldDays: '85–95', note: 'PRIMARY. Heat-tolerant at April pollination (38–40°C). Sow Feb 15–Mar 5 for silking in late April. Buy certified F1 — saved seed loses 40–60% heat tolerance.' },
        'FH-1046 (AARI)': { days: 95, fieldDays: '90–100', note: 'SECONDARY. Good heat tolerance. Sow Feb 15–Mar 5.' },
        'PMH-2 (PAU)':    { days: 83, fieldDays: '80–88', note: 'SHORT DURATION — use ONLY if sowing forced to Mar 10+. 83-day duration ensures silking before May peak heat (42–45°C).' },
      },
      defaultVariety: 'YH-5427 (MMRI)',
      sowingWindow: 'Feb 15 – Mar 5 (HARD LIMIT Mar 5 for YH-5427; switch to PMH-2 if Mar 10+)',
      sowingWindowNote: 'Each week of delay after Mar 5 moves silking 7 days deeper into May heat. Mar 5→Mar 12: silking April 28 vs May 5 — yield difference 15–25 maund/acre on same inputs.',
      fieldDaysNote: 'Harvest May 15–Jun 15. MUST clear land by Jun 20 before monsoon for paddy transplant rotation.',

      milestones: [
        { key: 'ridge_prep',    label: 'Ridge Preparation (20–25 cm)',    dayFromSow: -2,  critical: true, criticalNote: 'Identical to Kharif maize — ridges 20–25 cm before sowing. Spring clay drainage not optional.' },
        { key: 'sowing',        label: 'Spring Maize Sowing',             dayFromSow: 0,   critical: true, criticalNote: 'Sow morning (soil >12°C). Imidacloprid + Thiram seed treatment. DAP 1 bag + SOP 25 kg + ZnSO₄ 5 kg. ZERO urea at sowing. 60×20 cm on ridges.' },
        { key: 'germination',   label: 'Germination Check',               dayFromSow: 7,   criticalNote: '≥90% emergence target. Gap-fill immediately if <70%.' },
        { key: 'irr1_urea1',    label: '1st Irrigation + 1st Urea',       dayFromSow: 22,  critical: true, criticalNote: 'Urea 1 bag at knee height with furrow irrigation.' },
        { key: 'urea2_pretassel',label: '2nd Urea (pre-tassel)',           dayFromSow: 42,  critical: true, criticalNote: 'Urea 1 bag before tassel emergence. LAST nitrogen — this determines grain number per cob. ZERO after tasseling.' },
        { key: 'faw_scout',     label: 'FAW Scout (weekly from Day 10)',  dayFromSow: 10,  criticalNote: 'Open whorl, check for frass. Chlorantraniliprole 60mL/acre at first detection.' },
        { key: 'silking_irr',   label: 'Silking Irrigation Window',       dayFromSow: 52,  critical: true, criticalNote: 'EVERY 5–6 DAYS during silking (May heat — 8–10mm/day evaporation from clay). Single missed irrigation = 25–35% kernel loss. Fresh green silk = adequate moisture.' },
        { key: 'grain_fill_irr',label: 'Grain Fill Irrigation',           dayFromSow: 70,  criticalNote: 'Every 7 days. Reduce if pre-monsoon rain arrives.' },
        { key: 'stop_irr',      label: 'Stop Irrigation',                 dayFromSow: 82,  criticalNote: 'Stop 7–10 days before harvest. Wet clay = combine cannot work.' },
        { key: 'harvest',       label: 'Spring Maize Harvest',            dayFromSow: 90,  critical: true, criticalNote: 'Harvest May 15–Jun 15. MUST be done before Jun 20 (monsoon pre-rains waterlog clay within 24 hrs). Dry grain — May 40°C achieves 14% in 2 days.' },
      ],

      hardDeadlines: [
        { key: 'sow_deadline', milestone: 'sowing',  latestDate: 'Mar 10', consequence: 'Sowing after Mar 10 moves silking into May 42–45°C zone. Use PMH-2 (83 days) if forced after Mar 10.' },
        { key: 'harvest_dl',   milestone: 'harvest', latestDate: 'Jun 20', consequence: 'Monsoon pre-rains in late June waterlog clay fields within 24 hours, blocking combine access.' },
      ],

      auditRules: [
        { rule: 'zinc_check', test: (log) => log.some(e => /zinc|zn/i.test(e.item || '')),
          alertTitle: '⚠️ ZnSO₄ Not Logged',
          alertBody: 'ZnSO₄ 5 kg/acre mandatory. Spring soil is warmer — zinc deficiency symptoms appear earlier than Kharif.',
          level: 'warning' },
        { rule: 'paddy_nursery_reminder', test: () => true,
          alertTitle: '💡 Paddy Nursery Reminder',
          alertBody: 'Start paddy 1509 nursery May 10–12 regardless of spring maize harvest status. Rotation window does not wait.',
          level: 'info' },
      ],

      contingency: {
        trigger: 'Harvest delayed past Jun 20',
        action: 'Monitor monsoon onset — if pre-rain arrives, harvest immediately regardless of maturity to prevent field waterlogging.',
        note: 'Partial grain maturity is preferable to combine stuck in wet clay.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // MAIZE FODDER — Contingency / standalone green forage
    // Jul 1–Sep 15 | harvest at Day 60–75 (dough/milky stage)
    // ════════════════════════════════════════════════════════════
    'Maize Fodder': {
      varieties: {
        'YH-5427 (MMRI)': { days: 68, fieldDays: '60–75 (green)', note: 'RECOMMENDED for contingency. Can be upgraded to grain crop if held to Day 95–105 and temperatures allow. Green stalk highly palatable.' },
        'Gohar-19 (OPV)': { days: 75, fieldDays: '70–80 (green)', note: 'DEDICATED FODDER — lower seed cost, seed saveable. Use for standalone fodder enterprise.' },
      },
      defaultVariety: 'YH-5427 (MMRI)',
      sowingWindow: 'Jul 1 – Aug 10',
      sowingWindowNote: 'Primary use: contingency when paddy window is missed (moong harvest after Jun 28). Sow Jul 1–10 for contingency.',
      fieldDaysNote: 'Harvest green at dough/milky stage (Day 60–75). Palatability drops fast after Day 80 as stalks lignify.',

      milestones: [
        { key: 'ridge_prep',    label: 'Ridge Preparation (15–20 cm)',    dayFromSow: -2,  criticalNote: 'Ridges 15–20 cm even for fodder. July–Aug monsoon waterlogging reduces biomass quality — ridges prevent root rot.' },
        { key: 'sowing',        label: 'Maize Fodder Sowing',             dayFromSow: 0,   criticalNote: '20 kg/acre (higher than grain — more tillers = more biomass). 30×10 cm on ridges. Basal: DAP half bag + Urea half bag + ZnSO₄ 3 kg.' },
        { key: 'irr1_urea2',    label: '1st Irrigation + 2nd Urea',       dayFromSow: 20,  criticalNote: 'Half bag Urea with irrigation. N drives biomass — fodder needs it more per unit land than grain.' },
        { key: 'irr2_faw',      label: '2nd Irrigation + FAW Check',      dayFromSow: 40,  criticalNote: 'FAW control essential even in fodder — damaged plants yield 30–40% less biomass. Chlorantraniliprole 60mL/acre at first frass.' },
        { key: 'harvest',       label: 'Green Fodder Harvest',            dayFromSow: 68,  critical: true, criticalNote: 'Harvest at dough/milky stage (80–100 cm height, Day 60–75). Chop immediately for fresh feeding. For silage: chop to 1–2 cm, pack airtight — fermentation complete in 45 days. DO NOT delay past Day 80.' },
      ],

      hardDeadlines: [
        { key: 'harvest_dl', milestone: 'harvest', latestDate: 'Sep 15', consequence: 'Palatability drops rapidly after Day 80 as stalks lignify. Animals refuse overmature fodder.' },
      ],

      auditRules: [
        { rule: 'faw_check', test: (log) => log.some(e => e.milestone === 'irr2_faw' && e.actual),
          alertTitle: '⚠️ FAW Check Not Logged at Day 40',
          alertBody: 'FAW causes 30–40% biomass loss if uncontrolled. Open whol and check for frass — even in fodder crop.',
          level: 'warning' },
      ],

      contingency: {
        trigger: 'Paddy window definitively missed (moong harvest after Jun 28)',
        action: 'Sow Maize Fodder Jul 1–10. If temperatures allow, YH-5427 can be converted to grain crop by holding past Day 75.',
        note: 'Fodder harvest saves otherwise idle land. Net profit Rs.3,000–26,000/acre on contingency land.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // SESAME TH-6 — Kharif oilseed
    // Jun 15–Oct 10 | highest ROI crop in Kharif at Taunsa
    // ════════════════════════════════════════════════════════════
    'Sesame': {
      varieties: {
        'TH-6 (ORI Faisalabad)': { days: 95, fieldDays: '90–100', note: 'PRIMARY. 32% yield advantage over TS-3 in National Uniform Sesame Trials. Single-stem architecture = all energy to pods. AARI-recommended for Punjab. Seed cost Rs.600–900/acre — lowest of any crop.' },
        'TS-5 (ORI Faisalabad)': { days: 100, fieldDays: '95–105', note: 'SECONDARY. Multi-branching, similar disease profile. Higher oil% (56–58%).' },
        'TC-289':                { days: 86, fieldDays: '84–88',  note: 'Use ONLY if Macrophomina root rot (white mycelium at stem base) was observed in your specific fields in previous seasons. Limited Pakistan availability.' },
      },
      defaultVariety: 'TH-6 (ORI Faisalabad)',
      sowingWindow: 'Jun 15 – Jul 10 (HARD DEADLINE Jul 10)',
      sowingWindowNote: 'Sow as early as possible. Each week delay past Jul 10 increases harvest-into-wet-October risk. Harvest after Oct 10 risks cold+humidity = charcoal rot and capsule shattering.',
      fieldDaysNote: 'Harvest at 50–60% capsule yellowing EARLY MORNING ONLY. Each day past 80% yellowing = 8–12% shattering loss on ground.',

      milestones: [
        { key: 'ridge_prep',   label: 'Ridge + Exit Drain Preparation',  dayFromSow: -3,  critical: true, criticalNote: 'EXISTENTIAL STEP. Ridges 15–20 cm + exit drain channels dug at field boundary. Must exist before any seed goes in. Flat heavy clay + first monsoon rain = Pythium/Macrophomina root rot, 100% crop loss within 72 hours. No retrofit possible.' },
        { key: 'sowing',       label: 'Sesame Sowing',                   dayFromSow: 0,   critical: true, criticalNote: '45 cm rows, 2 kg/acre, 2–2.5 cm deep ON RIDGE SLOPE (not top — wind; not furrow — waterlogging). Seed treatment: Thiram 2g/kg + Carbendazim 1g/kg. Basal in ridge furrow: DAP 1 bag + Urea half bag + Gypsum 25 kg.' },
        { key: 'thinning',     label: 'Thinning (MANDATORY)',            dayFromSow: 12,  critical: true, criticalNote: 'MANDATORY — reduce to 1 plant per 10 cm in row. Dense sesame in clay amplifies all diseases simultaneously (Phyllody, Cercospora, Charcoal Rot). Do NOT skip — 20–30% yield loss if skipped.' },
        { key: 'weeding',      label: '1st Weeding (manual only)',       dayFromSow: 18,  criticalNote: 'Manual only — NO herbicide on clay (phytotoxicity risk). 2nd weeding at Day 30–35.' },
        { key: 'irr1_urea2',   label: '1st Irrigation + 2nd Urea',      dayFromSow: 30,  criticalNote: 'LIGHT furrow irrigation only. Apply remaining half Urea bag. Do NOT flood ridges — water in furrows only.' },
        { key: 'flowering_irr',label: 'Flowering Irrigation + Phyllody Watch', dayFromSow: 52, critical: true, criticalNote: 'One irrigation at flowering onset. DAILY inspection for leafy flowers (Phyllody = incurable — rogue infected plants immediately, spray Imidacloprid for leafhopper vector). Drought at flowering = 30–40% capsule count loss.' },
        { key: 'capsule_irr',  label: 'Capsule Fill Irrigation',        dayFromSow: 67,  criticalNote: '1 irrigation if no monsoon rain in 15 days. Stop all irrigation when 50% capsules yellow-brown.' },
        { key: 'stop_irr',     label: 'Stop Irrigation',                dayFromSow: 82,  criticalNote: 'Stop when lower capsules begin yellowing. Continued watering = capsule splitting before harvest.' },
        { key: 'harvest',      label: 'Sesame Harvest',                 dayFromSow: 92,  critical: true, criticalNote: 'Harvest at 50–60% capsule yellowing. EARLY MORNING ONLY (dew prevents shattering). Sickle, bundle upright, dry in field 5–7 days. NEVER wait for 100% yellowing. Dry seed to 8% before storage.' },
      ],

      hardDeadlines: [
        { key: 'sow_deadline', milestone: 'sowing', latestDate: 'Jul 10', consequence: 'After Jul 10: harvest falls into cold+humid October — charcoal rot and capsule shattering increase sharply.' },
      ],

      auditRules: [
        { rule: 'ridge_check', test: (log) => log.some(e => e.milestone === 'ridge_prep' && e.actual),
          alertTitle: '🔴 Ridge/Drain Preparation Not Logged',
          alertBody: 'Sesame on flat undrained clay = 100% crop loss in first heavy monsoon rain. Exit drain channels must exist before sowing.',
          level: 'warning' },
        { rule: 'thinning_check', test: (log) => log.some(e => e.milestone === 'thinning' && e.actual),
          alertTitle: '⚠️ Thinning Not Logged',
          alertBody: 'Thinning to 1 plant per 10 cm is mandatory on clay — dense sesame amplifies Phyllody, Cercospora, and Charcoal Rot simultaneously.',
          level: 'warning' },
        { rule: 'gypsum_check', test: (log) => log.some(e => /gypsum|sulphur/i.test(e.item || '')),
          alertTitle: '⚠️ Gypsum (Sulphur) Not Logged',
          alertBody: 'Gypsum 25 kg/acre mandatory for sesame oil content. Rs.375 input — highest ROI single input in sesame plan. Sulphur raises oil% from ~50% to 54–58%.',
          level: 'warning' },
      ],

      contingency: {
        trigger: 'Late sowing forced past Jul 10',
        action: 'Reassess — harvest after Oct 10 brings exponentially higher Charcoal Rot and capsule shattering risk. Consider Maize Fodder for July-sown contingency instead.',
        note: 'Sesame profitability depends on drainage management and harvest timing. Late sowing undermines both.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // SUNFLOWER SPRING — NK 6240 / Hysun-33
    // Jan 15–Jun 10 | primary commercial sunflower season
    // ════════════════════════════════════════════════════════════
    'Sunflower Spring': {
      varieties: {
        'NK 6240 (Syngenta)': { days: 108, fieldDays: '100–115', note: 'PRIMARY. Best yield-oil combination in DG Khan/Layyah markets. Syngenta dealer network in south Punjab is reliable.' },
        'Hysun-33':           { days: 105, fieldDays: '100–110', note: 'SECONDARY. Government-recommended, widely available, lower seed cost. Use when NK 6240 unavailable.' },
        'US-666':             { days: 100, fieldDays: '95–105',  note: 'Shorter duration — good for Feb 1+ sowing. Heading avoids peak May heat.' },
      },
      defaultVariety: 'NK 6240 (Syngenta)',
      sowingWindow: 'Jan 15 – Feb 15 (optimal Jan 15–Feb 1)',
      sowingWindowNote: 'Each week delay past Feb 1 moves heading into hotter May temperatures. Spring harvest (May–Jun) consistently gets Rs.200–400/40kg more from mills than Kharif harvest.',
      fieldDaysNote: 'Harvest May 10–Jun 10. Must clear land before monsoon onset for paddy rotation.',

      milestones: [
        { key: 'ridge_prep',    label: 'Ridge Preparation (20–25 cm)',   dayFromSow: -2,  criticalNote: 'Ridges 20–25 cm. Exit drains. Deep rip pass optional to break clay pan for taproot penetration.' },
        { key: 'sowing',        label: 'Spring Sunflower Sowing',        dayFromSow: 0,   critical: true, criticalNote: '2 kg certified hybrid/acre. 60×20 cm, 3–4 cm depth, morning. Basal: DAP 1 bag + SOP 25 kg + Gypsum 25 kg + ZnSO₄ 4 kg. ZERO urea at sowing. NEVER flood crown area — furrow irrigation only.' },
        { key: 'irr1_urea',     label: '1st Irrigation + Urea',          dayFromSow: 22,  criticalNote: 'Urea 1 bag at rosette stage. SINGLE nitrogen application — zero after heading.' },
        { key: 'aphid_watch',   label: 'Aphid Watch (STARTS Day 35)',    dayFromSow: 35,  critical: true, criticalNote: 'ZERO TOLERANCE from Day 35. Inspect under leaves AND terminal bud EVERY 5 DAYS. Spray Imidacloprid 20SL 100mL/acre at FIRST COLONY (even 10–15 aphids). 3-week undetected colony = 30–45% yield loss. Colony doubles every 3–4 days.' },
        { key: 'heading_irr',   label: 'Heading Irrigation + Boron',     dayFromSow: 57,  critical: true, criticalNote: 'Two irrigations at 10–12 day interval. Boron foliar 0.3g/L at first head emergence — pollen viability requires boron, which Taunsa clay locks. Continue aphid inspection.' },
        { key: 'seed_fill_irr', label: 'Seed Fill Irrigation',           dayFromSow: 78,  criticalNote: 'Every 12 days. Manual cross-pollination if bee activity low (rub 2 heads together) — adds 8–12% seed set in hot May.' },
        { key: 'stop_irr',      label: 'Stop Irrigation',                dayFromSow: 98,  criticalNote: 'Stop 10 days before harvest. Wet heads at cutting = seed loss and rancidity.' },
        { key: 'harvest',       label: 'Spring Sunflower Harvest',       dayFromSow: 108, critical: true, criticalNote: 'Head back yellow-brown, stem drying. Cut with 25 cm stem. Dry heads 5–7 days. Thresh. Dry seed to 8%. Before Jun 10 — monsoon pre-rains cause head rot on standing crop.' },
      ],

      hardDeadlines: [
        { key: 'harvest_dl', milestone: 'harvest', latestDate: 'Jun 10', consequence: 'Monsoon pre-rains cause Sclerotinia head rot on standing unharvested crop.' },
      ],

      auditRules: [
        { rule: 'gypsum_check', test: (log) => log.some(e => /gypsum|sulphur/i.test(e.item || '')),
          alertTitle: '⚠️ Gypsum Not Logged',
          alertBody: 'Gypsum 25 kg/acre mandatory for sunflower oil content. Rs.375 for 3–5% oil% improvement = Rs.2,000+ revenue uplift at mill. Oil% drop = mill price reduction + grade downgrade.',
          level: 'warning' },
        { rule: 'aphid_logged', test: (log) => log.some(e => e.milestone === 'aphid_watch' && e.actual),
          alertTitle: '🔴 Aphid Watch Not Logged from Day 35',
          alertBody: 'Aphid scouting must begin Day 35. A 3-week undetected colony = 30–45% permanent yield loss. Spray at first colony — not after infestation is visible.',
          level: 'warning' },
      ],

      contingency: {
        trigger: 'Sowing forced after Feb 15',
        action: 'Switch to shorter-duration variety (US-666, 95–105 days) to keep heading in cool April.',
        note: 'Do not use long-duration variety (Pioneer P-64, 115+ days) if sowing after Feb 1 — pollination hits May 42°C.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // SUNFLOWER KHARIF — NK 6240 / Hysun-33
    // Jul 15–Oct 31 | secondary season, head rot risk higher
    // ════════════════════════════════════════════════════════════
    'Sunflower Kharif': {
      varieties: {
        'NK 6240 (Syngenta)': { days: 108, fieldDays: '100–115', note: 'PRIMARY for Jul 15–Aug 1 sowing.' },
        'US-444':             { days: 95,  fieldDays: '90–100',  note: 'SHORTER DURATION — for Aug 5–10 sowing. Harvest before Nov cold.' },
        'Hysun-33':           { days: 105, fieldDays: '100–110', note: 'Widest availability. Avoid if sowing after Aug 1.' },
      },
      defaultVariety: 'NK 6240 (Syngenta)',
      sowingWindow: 'Jul 15 – Aug 10',
      sowingWindowNote: 'STRATEGIC RULE: Never displace paddy land for Kharif sunflower — paddy is the higher-value crop. Kharif sunflower occupies land NOT in the paddy/moong rotation. Head rot (Sclerotinia) is substantially higher risk than spring due to September monsoon humidity.',
      fieldDaysNote: 'Harvest before Oct 31 — November cold nights cause seed moisture uptake and oil rancidity. Kharif harvest catches Oct mill price gap (+Rs.200–400/40kg vs spring).',

      milestones: [
        { key: 'ridge_prep',    label: 'Ridge Preparation (20–25 cm)',    dayFromSow: -2,  critical: true, criticalNote: 'Site selection is pre-condition: ONLY well-drained, ridged fields. Head rot (Sclerotinia) destroys 15–40% of heads on undrained clay in September monsoon. Do NOT sow on low-lying fields — use Kharif Maize there instead.' },
        { key: 'sowing',        label: 'Kharif Sunflower Sowing',         dayFromSow: 0,   critical: true, criticalNote: '2 kg/acre. 60×20 cm. Ridges 20–25 cm. Basal: DAP 1 bag + SOP 25 kg + Gypsum 25 kg + ZnSO₄ 4 kg. ZERO urea at sowing. Morning sowing.' },
        { key: 'irr1_urea',     label: '1st Irrigation + Urea',           dayFromSow: 22,  criticalNote: 'Urea 1 bag at first furrow irrigation. Monsoon rain may substitute — check soil first.' },
        { key: 'aphid_watch',   label: 'Aphid Watch (STARTS Day 35)',     dayFromSow: 35,  critical: true, criticalNote: 'ZERO TOLERANCE. Kharif aphid colony build-up is FASTER than spring due to warmer nights. Spray Imidacloprid at first colony (10–15 aphids). Rotate with Dimethoate on 2nd spray.' },
        { key: 'heading_irr',   label: 'Heading Irrigation + Boron',      dayFromSow: 45,  critical: true, criticalNote: '1–2 irrigations if monsoon inadequate. Boron 0.3g/L at first head emergence. Check head back for ANY soft spot = head rot onset.' },
        { key: 'drain_check',   label: 'Post-Rain Drain Check',           dayFromSow: 50,  criticalNote: 'Inspect exit drains after every monsoon rain event throughout September. Head rot (Sclerotinia) spreads from wet crown in September humidity — no curative fungicide.' },
        { key: 'stop_irr',      label: 'Stop Irrigation',                 dayFromSow: 97,  criticalNote: 'Stop 10 days before harvest.' },
        { key: 'harvest',       label: 'Kharif Sunflower Harvest',        dayFromSow: 108, critical: true, criticalNote: 'Harvest before Oct 31. Head back yellow-brown. Remove any Sclerotinia-infected heads — do NOT include in mill delivery (rancid heads contaminate batch). Dry seed to 8%.' },
      ],

      hardDeadlines: [
        { key: 'harvest_dl', milestone: 'harvest', latestDate: 'Oct 31', consequence: 'November cold nights cause seed moisture uptake and oil rancidity.' },
      ],

      auditRules: [
        { rule: 'gypsum_check', test: (log) => log.some(e => /gypsum|sulphur/i.test(e.item || '')),
          alertTitle: '⚠️ Gypsum Not Logged',
          alertBody: 'Gypsum 25 kg/acre mandatory — oil content requirement is season-independent.',
          level: 'warning' },
        { rule: 'drain_check', test: (log) => log.some(e => e.milestone === 'drain_check' && e.actual),
          alertTitle: '⚠️ Post-Rain Drain Check Not Logged',
          alertBody: 'Kharif head rot risk is high. Inspect exit drains after every September rain event — Sclerotinia spreads from wet crown.',
          level: 'warning' },
      ],

      contingency: {
        trigger: 'Heavy September head rot outbreak',
        action: 'Remove infected heads at harvest. Do not include in mill delivery — rancid heads cause price deduction on entire batch.',
        note: 'Well-managed Kharif field with ridges: 5–15% head rot acceptable. >20%: drainage infrastructure inadequate for next season.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // CANOLA (SUPER CANOLA / RBN-13018) — Rabi oilseed
    // Oct 20–Mar 20 | double-zero premium, 237% base ROI
    // ════════════════════════════════════════════════════════════
    'Canola': {
      varieties: {
        'Super Canola (RBN-13018)': { days: 105, fieldDays: '100–110', note: 'PRIMARY. Highest yield ceiling, lodging-resistant, double-zero quality. Tested at Bahawalpur RRS — closest AARI thermal analog to Taunsa. Specify "double-zero canola quality" to mill buyers BEFORE harvest — Rs.1,500–2,000/40kg price premium.' },
        'AARI Canola (ZBJ-06012)':  { days: 95,  fieldDays: '90–100',  note: 'SECONDARY. 10-day shorter duration for tighter rotations. Canola-quality B. juncea — better local adaptation than B. napus. More water/saline stress tolerant.' },
        'Faisal Canola':            { days: 105, fieldDays: '100–110', note: 'Double-zero B. napus. Alternative when RBN-13018 unavailable.' },
      },
      defaultVariety: 'Super Canola (RBN-13018)',
      sowingWindow: 'Oct 20 – Nov 10 (immediately post-paddy harvest)',
      sowingWindowNote: 'Subsoil plow mandatory in first year after paddy — puddled clay hardpan blocks canola taproot, causing 30–40% yield loss. Late sowing (after Nov 20) = flowering in February cold + reduced pod fill.',
      fieldDaysNote: 'Harvest Feb 20–Mar 20. Harvest at 75% pod yellowing, EARLY MORNING ONLY — afternoon pod shattering causes 15–25% seed loss on ground. NEVER grow Pakola variety within 30 km of double-zero oil mill.',

      milestones: [
        { key: 'subsoil_prep',  label: 'Subsoil Plow + Ridge + Gypsum',  dayFromSow: -5,  critical: true, criticalNote: 'MANDATORY on first-year post-paddy land: subsoiler/chisel plow to break clay hardpan. Ridges 15 cm. Gypsum 50 kg/acre (clay flocculation + sulphur for oil). ZnSO₄ 4 kg/acre. Skipping subsoil plow on post-paddy field = 30–40% yield loss from shallow roots regardless of other management.' },
        { key: 'sowing',        label: 'Canola Sowing',                  dayFromSow: 0,   critical: true, criticalNote: '1.5–2 kg seed/acre. 45 cm rows. 2–3 cm depth. Ridges on clay. Basal: DAP 1 bag + Gypsum 25 kg + ZnSO₄ 4 kg in furrow. ZERO urea at sowing — seedling nitrogen burn risk in cold clay (November).' },
        { key: 'irr1_urea',     label: '1st Irrigation + Urea (rosette)', dayFromSow: 22, critical: true, criticalNote: 'Urea 1 bag at rosette stage with furrow irrigation. SINGLE main nitrogen dose. Moist but not flooded.' },
        { key: 'aphid_watch',   label: 'Aphid Watch (STARTS Day 35)',    dayFromSow: 35,  critical: true, criticalNote: 'MOST CRITICAL MANAGEMENT ACTION. Inspect terminal shoots EVERY 5 DAYS from Day 35. SPRAY AT FIRST COLONY — even 10–15 aphids. Mustard aphid colonies double every 3–4 days in warm January (18–22°C). 10 aphids → 640 aphids in 8 days → total flower-stem collapse by Day 12 of infestation. Rotate: Imidacloprid → Flonicamid → Acetamiprid — never same active ingredient twice in row.' },
        { key: 'flowering_irr', label: 'Flowering Irrigation + Boron',   dayFromSow: 57,  critical: true, criticalNote: '1 irrigation at 15-day interval at full flowering (bright yellow field). Boron 0.3g/L foliar for pod set. Aphid scouting DAILY during flowering. Keep plant hydrated — drought makes aphid infestation exponentially worse (stressed phloem = aphid magnet).' },
        { key: 'urea2_cond',    label: 'Conditional 2nd Urea (Day 45)',  dayFromSow: 45,  criticalNote: 'CONDITIONAL ONLY: half bag Urea if crop looks pale. Skip if green and healthy. Excess N increases lodging and aphid susceptibility.' },
        { key: 'pod_fill_irr',  label: 'Pod Fill Irrigation',            dayFromSow: 77,  criticalNote: '1 irrigation if no rain in 15 days. Pods filling green — do not stress.' },
        { key: 'stop_irr',      label: 'Stop Irrigation (15d pre-harvest)', dayFromSow: 90, criticalNote: 'Stop 15 days before harvest. Combine cannot work on wet clay.' },
        { key: 'harvest',       label: 'Canola Harvest',                 dayFromSow: 105, critical: true, criticalNote: 'Harvest at 75% pod yellowing. EARLY MORNING ONLY — afternoon pod shattering causes 15–25% loss on ground. Sickle+bundle OR canola-adjusted combine. Dry seed to 8% (10% for direct mill delivery).' },
      ],

      hardDeadlines: [
        { key: 'sow_deadline', milestone: 'sowing', latestDate: 'Nov 10', consequence: 'After Nov 20: flowering in February cold, reduced pod fill, shifted aphid management window. Yield drops 15–25% per week of delay.' },
      ],

      auditRules: [
        { rule: 'subsoil_check', test: (log) => log.some(e => e.milestone === 'subsoil_prep' && e.actual),
          alertTitle: '🔴 Subsoil Plow Not Logged',
          alertBody: 'Subsoil plow on post-paddy clay is mandatory. Puddled clay hardpan blocks canola taproot = 30–40% yield loss from shallow roots. All other management is undermined without this step.',
          level: 'warning' },
        { rule: 'aphid_start', test: (log) => log.some(e => e.milestone === 'aphid_watch' && e.actual),
          alertTitle: '🔴 Aphid Scouting Not Started',
          alertBody: 'Aphid scouting from Day 35 is the single most critical canola action. One missed weekly inspection at warm January temperatures = total flower-stem collapse.',
          level: 'warning' },
        { rule: 'gypsum_check', test: (log) => log.some(e => /gypsum|sulphur/i.test(e.item || '')),
          alertTitle: '⚠️ Gypsum/Sulphur Not Logged',
          alertBody: 'Gypsum mandatory — without sulphur, oil content drops from 40% to 30–32%. Mill downgrade + direct price deduction. Rs.375 input = Rs.2,000+ revenue protection.',
          level: 'warning' },
        { rule: 'dbm_advisory', test: () => true,
          alertTitle: '💡 DBM Reminder: Use Spinosad, NOT Pyrethroids',
          alertBody: 'Diamondback Moth is fully pyrethroid-resistant throughout Punjab since 2015. Only Spinosad 45SC 30mL/acre is effective. Pyrethroids are a complete waste at any dose.',
          level: 'info' },
      ],

      contingency: {
        trigger: 'No double-zero oil mill buyer within 30 km',
        action: 'Switch to Mustard Tohfan (Section 8) — lower input cost, standard mustard oil price, same agronomic management.',
        note: 'Canola price premium (Rs.1,500–2,000/40kg) is conditional on certified double-zero variety AND confirmed mill buyer relationship. Without a buyer, grow Tohfan mustard.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // MUSTARD (TOHFAN) — Rabi oilseed
    // Oct 20–Mar 10 | lower capital alternative to canola
    // ════════════════════════════════════════════════════════════
    'Mustard': {
      varieties: {
        'Tohfan (NARC)':     { days: 105, fieldDays: '100–110', note: 'PRIMARY. NARC-improved Brassica juncea — 20–30% yield advantage over local Raya in NARC National Yield Trials. Better disease tolerance. Source from NARC Islamabad or certified dealers.' },
        'Local Raya':        { days: 105, fieldDays: '100–110', note: 'AVOID for commercial planting — 20–30% lower yield ceiling than Tohfan on identical inputs. Seed cost difference Rs.300–500/acre is recovered by first 2 extra maund of Tohfan yield.' },
        'Toria (catch crop)':{ days: 75,  fieldDays: '70–80',   note: 'USE ONLY for extremely tight rotations where nothing else fits. Very short duration, lower yield.' },
      },
      defaultVariety: 'Tohfan (NARC)',
      sowingWindow: 'Oct 20 – Nov 10',
      sowingWindowNote: 'USE MUSTARD WHEN: (1) no double-zero oil mill within 30 km, (2) limited capital, (3) more saline/marginal fields (EC 4–5 dS/m) where canola yield is suppressed. Mustard is slightly more EC-tolerant than canola. Aphid management is equally critical — do not treat as a low-management crop.',
      fieldDaysNote: 'Harvest Feb 20–Mar 10. At 75–80% pod yellowing, EARLY MORNING ONLY — afternoon shattering causes 15–20% loss on ground.',

      milestones: [
        { key: 'field_prep',    label: 'Field Prep + Ridges + Gypsum',  dayFromSow: -5,  criticalNote: 'Same as canola: subsoil plow if first year post-paddy. Ridges 15 cm. Gypsum 50 kg/acre. Assign mustard to more saline plots (EC 4–5 dS/m) — it handles salinity better than canola.' },
        { key: 'sowing',        label: 'Mustard Sowing',                dayFromSow: 0,   critical: true, criticalNote: '2 kg/acre. 45 cm rows. 2–3 cm depth. Ridges on clay. Basal: DAP 1 bag + Gypsum 25 kg. ZERO urea at sowing.' },
        { key: 'irr1_urea',     label: '1st Irrigation + Urea (rosette)',dayFromSow: 22, critical: true, criticalNote: 'Urea 1 bag at rosette stage. One dose only — excess N increases lodging and aphid susceptibility (soft phloem = aphid magnet).' },
        { key: 'aphid_watch',   label: 'Aphid Watch (STARTS Day 35)',   dayFromSow: 35,  critical: true, criticalNote: 'IDENTICAL urgency to canola. ZERO TOLERANCE from Day 35. Mustard aphid (Lipaphis erysimi) causes total flower-stem collapse in 7 days of undetected colony at flowering. Spray Imidacloprid at first colony. Rotate actives: Imidacloprid → Flonicamid → Acetamiprid.' },
        { key: 'flowering_irr', label: 'Flowering Irrigation + Boron',  dayFromSow: 57,  critical: true, criticalNote: '1 irrigation at 15-day interval at flowering. Boron 0.3g/L foliar for pod set. Aphid scouting continues.' },
        { key: 'pod_fill_irr',  label: 'Pod Fill Irrigation',           dayFromSow: 77,  criticalNote: '1 irrigation if no rain in 15 days.' },
        { key: 'stop_irr',      label: 'Stop Irrigation',               dayFromSow: 90,  criticalNote: 'Stop 15 days before harvest.' },
        { key: 'harvest',       label: 'Mustard Harvest',               dayFromSow: 105, critical: true, criticalNote: 'At 75–80% pod yellowing. EARLY MORNING ONLY — afternoon shattering causes 15–20% loss on ground. Bundle, dry, thresh. Dry seed to 8%.' },
      ],

      hardDeadlines: [
        { key: 'sow_deadline', milestone: 'sowing', latestDate: 'Nov 10', consequence: 'Same as canola — late sowing shifts flowering into cold period, reducing pod fill.' },
      ],

      auditRules: [
        { rule: 'aphid_start', test: (log) => log.some(e => e.milestone === 'aphid_watch' && e.actual),
          alertTitle: '🔴 Aphid Scouting Not Started',
          alertBody: "Mustard aphid management is equally critical as canola — not a 'low-management' crop. Total flower-stem collapse in 7 days if undetected. Start scouting Day 35.",
          level: 'warning' },
        { rule: 'gypsum_check', test: (log) => log.some(e => /gypsum|sulphur/i.test(e.item || '')),
          alertTitle: '⚠️ Gypsum Not Logged',
          alertBody: 'Mustard oil content requires sulphur exactly as canola. Rs.375 gypsum = 5–8% oil% improvement. Never omit.',
          level: 'warning' },
        { rule: 'tohfan_check', test: (log) => !log.some(e => /raya|local/i.test(e.notes || '')),
          alertTitle: '💡 Verify Tohfan (Not Local Raya)',
          alertBody: 'Tohfan yields 20–30% more than local Raya on identical inputs. Seed cost difference is Rs.300–500/acre — recovered by 2 extra maund. Do not substitute local Raya.',
          level: 'info' },
        { rule: 'dbm_advisory', test: () => true,
          alertTitle: '💡 DBM: Spinosad Only, NOT Pyrethroids',
          alertBody: 'Diamondback Moth is fully pyrethroid-resistant in Punjab. Use Spinosad 45SC 30mL/acre only.',
          level: 'info' },
      ],

      contingency: {
        trigger: 'Double-zero oil mill buyer available within 30 km',
        action: 'Switch to Canola (Super Canola) — Rs.1,500–2,000/40kg price premium over mustard justifies higher input cost.',
        note: 'Mustard straw (press cake) = Rs.2,000–4,000/acre byproduct from local ghani mills. Log this as additional revenue.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // ONION RABI (NASARPURI) — primary commercial plan
    // Oct nursery → Dec transplant → Mar–Apr harvest
    // Highest gross revenue crop in good price years
    // ════════════════════════════════════════════════════════════
    'Onion Rabi': {
      varieties: {
        'Nasarpuri / NP-84':      { days: 120, fieldDays: '110–130 (DAT)', note: 'PRIMARY. Indigenous to DG Khan belt. 10–20% price premium at Layyah/Muzaffargarh mandis — buyers ask for it by name. High TSS (13–14%), 5–6 month storage, deep red tight skin. Seed Rs.2,500–3,500/500g. Never substitute with hybrid expecting same buyer reception.' },
        'Punjab Naroya (PAU)':    { days: 138, fieldDays: '130–145 (DAT)', note: 'SECONDARY when Purple Blotch is recurrent in your specific fields — its tolerance is the only reason to choose it over Nasarpuri.' },
        'Hybrid GAD HY-IMP':      { days: 110, fieldDays: '100–120 (DAT)', note: 'HIGH-INVESTMENT ONLY (2–3 acres max) — highest yield ceiling but seed Rs.3,000–5,000/500g. Requires intensive management and reliable daily irrigation.' },
      },
      defaultVariety: 'Nasarpuri / NP-84',
      sowingWindow: 'Nursery: Oct 15–Nov 10 | Transplant: Dec 10–Jan 15',
      sowingWindowNote: 'Milestones run from TRANSPLANT DATE (DAT = Days After Transplant). PENCIL-THICKNESS seedlings only at transplant — larger bolts, smaller fails. Transplant IN THE EVENING. Irrigate WITHIN 1 HOUR.',
      fieldDaysNote: 'Harvest Mar 1–Apr 20. Stagger over 3–4 weeks — single-week mandi saturation crashes price 40–50%. Cure 7–10 days in windrows before bagging.',

      milestones: [
        { key: 'nursery_start',   label: 'Nursery Raising (5 marla/acre)', dayFromTransplant: -60, critical: true, criticalNote: 'Well-drained raised nursery bed. 500–600g Nasarpuri seed per transplant acre. Line sow 10 cm apart. Water DAILY — nursery dries fast in October heat. Test seed viability: 10 seeds on wet cotton → ≥8 germinate in 7 days. If <7: reject seed lot and source fresh.' },
        { key: 'nursery_thin',    label: 'Nursery Thinning + DAP',         dayFromTransplant: -30, criticalNote: 'Thin to 2–3 cm spacing. Apply DAP 100g/marla nursery. Remove diseased/weak seedlings.' },
        { key: 'bed_prep',        label: 'Main Field Raised Beds + Basal', dayFromTransplant: -5,  criticalNote: 'Raised beds 15–20 cm (60–75 cm wide for 2 onion rows). Gypsum 50 kg/acre + FYM 2–3 ton/acre pre-transplant. Basal: DAP 25 kg + SOP 25 kg + ZnSO₄ 5 kg. CRITICAL: Use SOP not MOP — chloride causes internal browning on cut face, Grade C rejection at mandi.' },
        { key: 'transplant',      label: 'Onion Transplant',               dayFromTransplant: 0,   critical: true, criticalNote: 'EVENING ONLY. Pencil-thickness stems (10–15 cm height) — no exceptions. 15 cm row × 7.5 cm plant spacing. IRRIGATE WITHIN 1 HOUR. Clay dries hard around roots within 2 hours. December sun transplanting causes immediate wilting and 10–20% stand loss.' },
        { key: 'est_irr',         label: 'Establishment Irrigation',       dayFromTransplant: 5,   criticalNote: 'Every 5–6 days for Days 1–20. Check 5 cm depth before re-irrigating. Waterlogging at this stage: Pythium damping-off and basal rot begins immediately.' },
        { key: 'urea1',           label: '1st Urea Top Dress + Hilling',   dayFromTransplant: 27,  critical: true, criticalNote: 'Urea 25 kg (half bag) in standing water. Hill soil around plant base — cover any exposed bulb to prevent greening.' },
        { key: 'thrips_watch',    label: 'Thrips Scouting (DAILY from Day 30)', dayFromTransplant: 30, critical: true, criticalNote: 'Inspect leaf AXILS not just leaf surface. Threshold: 10 thrips per plant on 20% of plants. Spinosad 45SC 30mL/acre. ROTATE every spray: Spinosad → Imidacloprid 75mL → Flonicamid 60g. NEVER pyrethroids — fully resistant throughout Punjab. 3-week uncontrolled outbreak = 25–35% permanent yield loss.' },
        { key: 'urea2',           label: '2nd Urea Top Dress',             dayFromTransplant: 52,  critical: true, criticalNote: 'Urea 25 kg (half bag). LAST NITROGEN DOSE — ABSOLUTE. STOP ALL NITROGEN AFTER DAY 70. Most common onion crop failure at Taunsa: nitrogen after Day 70 = soft bulbs, loose necks, storage rot within 4–6 weeks.' },
        { key: 'n_cutoff',        label: 'NITROGEN CUTOFF — Day 70',       dayFromTransplant: 70,  critical: true, criticalNote: 'ZERO nitrogen from this point. No exceptions. Late nitrogen = soft bulbs with loose necks that rot in storage within 4–6 weeks.' },
        { key: 'bulb_irr',        label: 'Bulb Enlargement Irrigation',    dayFromTransplant: 82,  critical: true, criticalNote: 'Every 7–8 days, Days 70–100. Check at 10 cm depth. Drought at bulb swell = permanently small bulb. Primary yield driver. Calcium nitrate foliar 2g/L at Day 80 — reduces soft rot in storage (critical if targeting cold storage).' },
        { key: 'neck_fall',       label: 'Neck Fall — Phased Harvest',     dayFromTransplant: 115, critical: true, criticalNote: 'When 50–60% tops bend over: BEGIN PHASED HARVEST over 3–4 weeks. Stop irrigation 10 days before first harvest date. Grade A (>5 cm, clean) gets Rs.200–400/40kg premium. Cure in windrows 7–10 days with tops intact before cutting tops and bagging.' },
        { key: 'harvest',         label: 'Onion Harvest Complete',         dayFromTransplant: 125, criticalNote: 'Windrow 7–10 days. Cut tops. Dry further 3–5 days. Grade. Bag dry cured bulbs only. Cold storage option: Rs.30–50/bag converts April Rs.900/40kg return into June Rs.2,500/40kg.' },
      ],

      hardDeadlines: [
        { key: 'transplant_dl', milestone: 'transplant', latestDate: 'Jan 15', consequence: 'Late transplant compresses bulb development period and delays harvest into warmer weather, reducing storage quality.' },
      ],

      auditRules: [
        { rule: 'n_cutoff_check', test: (log) => !log.some(e => /urea|nitrogen/i.test(e.item || '') && (e.dayFromTransplant || 0) > 70),
          alertTitle: '🔴 Nitrogen After Day 70 Detected',
          alertBody: 'Nitrogen after Day 70 is the single most common cause of mandi rejection and storage loss in onion. Soft bulbs with loose necks rot within 4–6 weeks. No exceptions.',
          level: 'warning' },
        { rule: 'thrips_start', test: (log) => log.some(e => e.milestone === 'thrips_watch' && e.actual),
          alertTitle: '🔴 Thrips Scouting Not Logged',
          alertBody: 'Thrips scouting from Day 30 is critical. Inspect leaf axils (not surface). 3-week uncontrolled outbreak = 25–35% permanent yield loss. Use Spinosad — never pyrethroids.',
          level: 'warning' },
        { rule: 'mop_check', test: (log) => !log.some(e => /MOP|muriate/i.test(e.item || '')),
          alertTitle: '⚠️ MOP Detected in Log',
          alertBody: 'Use SOP (not MOP) for onion. Chloride from MOP causes internal browning on cut face — Grade C rejection at mandi. Replace with SOP 0-0-50.',
          level: 'warning' },
        { rule: 'seed_viability', test: () => true,
          alertTitle: '💡 Verify Seed Viability Before Nursery',
          alertBody: 'Onion seed viability drops sharply after 1 year. Test: 10 seeds on wet cotton — ≥8 must germinate in 7 days. If <7: reject lot and source fresh.',
          level: 'info' },
      ],

      contingency: {
        trigger: 'April mandi price crash (Rs.840–900/40kg)',
        action: 'Cold storage: Rs.30–50/bag holds cured onion 4–6 months. June price Rs.2,500–3,500/40kg. Stagger harvest over 3–4 weeks for price averaging.',
        note: 'Do NOT plant >25% of total farm acreage in onion. Price crash risk is extreme and cannot be hedged by management.',
      },
    },

    // ════════════════════════════════════════════════════════════
    // ONION LATE KHARIF — price-diversification secondary season
    // Jun nursery → Aug transplant → Sep–Oct harvest
    // 30–40% less yield than Rabi but catches Oct price gap
    // ════════════════════════════════════════════════════════════
    'Onion Kharif': {
      varieties: {
        'Nasarpuri / NP-84': { days: 90, fieldDays: '80–100 (DAT)', note: 'PRIMARY. Same seed lot as Rabi — one purchase serves both seasons. Same buyer relationships.' },
        'Bhima Shakti (DOGR)':{ days: 95, fieldDays: '90–105 (DAT)', note: 'Switch to Bhima Shakti ONLY if bolting rate exceeded 15% in late Kharif transplanting history — it has better heat bolting tolerance.' },
      },
      defaultVariety: 'Nasarpuri / NP-84',
      sowingWindow: 'Nursery: Jun 1–Jul 1 | Transplant: Aug 1–15 (NOT BEFORE AUG 1)',
      sowingWindowNote: 'July transplanting at 42–44°C causes 30–40% bolting — affected plants are total losses. Aug 1 threshold is firm. Shade net (50%) mandatory in nursery during Jun–Jul peak heat — without shade, seedling mortality exceeds 30%.',
      fieldDaysNote: 'Harvest Sep 20–Oct 20. October–November mandi price Rs.1,500–3,500/40kg vs April Rs.840–1,840/40kg. Even at 40% lower yield, Kharif can match Rabi profitability in a good October price year. Use for 1–2 acres only as price diversification — not as replacement for Rabi.',

      milestones: [
        { key: 'nursery_start',   label: 'Nursery (Shade Net MANDATORY)', dayFromTransplant: -50, critical: true, criticalNote: '50% shade net mandatory first 2–3 weeks — Jun heat causes >30% seedling mortality without shade. Same 5 marla/acre. Water DAILY. Same seed viability test as Rabi.' },
        { key: 'bed_prep',        label: 'Raised Beds + Basal',           dayFromTransplant: -5,  critical: true, criticalNote: 'Raised beds 15–20 cm MANDATORY — monsoon waterlogging = Fusarium basal rot colony-wide within 72 hours. Exit drains open and inspected after every rain event. Basal: DAP 25 kg + SOP 25 kg + ZnSO₄ 5 kg.' },
        { key: 'transplant',      label: 'Kharif Onion Transplant',       dayFromTransplant: 0,   critical: true, criticalNote: 'AFTER AUGUST 1 ONLY. Pencil-thickness seedlings. Evening. Irrigate within 1 hour. July transplanting: 30–40% bolting at 42°C. Aug transplanting: <5% bolting.' },
        { key: 'urea1',           label: '1st Urea (Day 25)',             dayFromTransplant: 25,  criticalNote: 'Half bag Urea. Same management as Rabi.' },
        { key: 'thrips_watch',    label: 'Thrips Scouting (DAILY)',       dayFromTransplant: 25,  critical: true, criticalNote: 'Higher thrips pressure than Rabi — Kharif warm temperatures. Inspect axils every 5 days. Spinosad → Imidacloprid → Flonicamid rotation. Kharif thrips resistance development is faster — never repeat same active twice in a row.' },
        { key: 'urea2',           label: '2nd Urea (Day 50)',             dayFromTransplant: 50,  critical: true, criticalNote: 'Half bag Urea. LAST NITROGEN DOSE. Same absolute cutoff at Day 70 as Rabi — no exceptions.' },
        { key: 'n_cutoff',        label: 'NITROGEN CUTOFF — Day 70',      dayFromTransplant: 70,  critical: true, criticalNote: 'ZERO nitrogen from this point. Same rule as Rabi — soft bulbs and storage rot result from N after Day 70.' },
        { key: 'drain_monsoon',   label: 'Post-Rain Drain Inspection',   dayFromTransplant: 30,  critical: true, criticalNote: 'Open exit drains after EVERY monsoon rain event (July–September). Standing water >6 hours = Fusarium basal rot risk. Standing water 48 hrs = colony-wide basal rot. Inspect furrow drainage every time it rains.' },
        { key: 'purple_blotch',   label: 'Purple Blotch Prevention (Sep 1)', dayFromTransplant: 32, critical: true, criticalNote: 'Purple Blotch is 3–4× more severe in Kharif due to September monsoon humidity. Preventive spray from Sep 1 — do NOT wait for symptoms. Mancozeb 350g + Iprodione 200g/acre every 10 days. Budget 4–5 sprays in Kharif vs 2–3 in Rabi.' },
        { key: 'bulb_irr',        label: 'Bulb Enlargement Irrigation',  dayFromTransplant: 55,  criticalNote: 'Every 5–7 days — respond to actual monsoon rainfall. Monsoon drainage check every irrigation.' },
        { key: 'harvest',         label: 'Kharif Onion Harvest',         dayFromTransplant: 90,  critical: true, criticalNote: 'When 50–60% tops fall (Sep 20–Oct 20). Earlier than Rabi — warm Kharif soil accelerates maturity. Stop irrigation 7–10 days before harvest. Cure and grade same as Rabi.' },
      ],

      hardDeadlines: [
        { key: 'transplant_dl', milestone: 'transplant', latestDate: 'Aug 15', consequence: 'After Aug 15, harvest window narrows and overlaps with October cold nights which accelerate storage breakdown.' },
      ],

      auditRules: [
        { rule: 'shade_net_check', test: (log) => log.some(e => /shade|net|jali/i.test(e.notes || '') || e.milestone === 'nursery_start'),
          alertTitle: '⚠️ Shade Net for Nursery Not Confirmed',
          alertBody: 'Shade net (50%) mandatory in June–July nursery. Without shade, seedling mortality exceeds 30% in June heat.',
          level: 'warning' },
        { rule: 'aug1_gate', test: (log) => !log.some(e => e.milestone === 'transplant' && new Date(e.actual) < new Date(new Date().getFullYear() + '-08-01')),
          alertTitle: '🔴 Transplant Before Aug 1 Detected',
          alertBody: 'Kharif onion transplanting before Aug 1 at Taunsa temperatures causes 30–40% bolting. Bolted plants are total losses — unmarketable.',
          level: 'warning' },
        { rule: 'n_cutoff_check', test: (log) => !log.some(e => /urea|nitrogen/i.test(e.item || '') && (e.dayFromTransplant || 0) > 70),
          alertTitle: '🔴 Nitrogen After Day 70',
          alertBody: 'Same absolute rule as Rabi — soft bulbs, storage rot. No exceptions in Kharif.',
          level: 'warning' },
        { rule: 'purple_blotch_reminder', test: () => true,
          alertTitle: '💡 Purple Blotch: More Sprays Than Rabi',
          alertBody: 'Kharif requires 4–5 Purple Blotch fungicide sprays vs 2–3 for Rabi. September monsoon humidity amplifies risk 3–4×. Start preventive from Sep 1.',
          level: 'info' },
      ],

      contingency: {
        trigger: 'October mandi price below Rs.1,200/40kg',
        action: 'Cure and hold in cool dry storage (not cold chain needed for 4–6 weeks). November prices often Rs.500–800 higher than October peak-supply.',
        note: 'Kharif onion is a 1–2 acre price-diversification tool. Never expand Kharif onion beyond 15% of total farm acreage.',
      },
    },

  };

  // ── 2. STORAGE — load/save tracker state ──────────────────────────────────

  function _loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : { trackers: {} };
      return parsed && typeof parsed === 'object' && parsed.trackers && typeof parsed.trackers === 'object' ? parsed : {trackers:{}};
    } catch(e) { return { trackers: {} }; }
  }

  function _saveState(state) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch(e) { if(typeof toast === 'function') toast('⚠️ Crop tracker could not be saved (' + (e && e.name || 'error') + '). Export a backup.'); }
    if(typeof AFM_CLOUD !== 'undefined' && typeof S !== 'undefined') AFM_CLOUD.scheduleSync(S);
  }

  let _state = _loadState();

  // Older tracker records kept only field/crop names. Preserve those snapshots and add canonical IDs.
  function migrateReferences() {
    if(!afmMigrateCropTrackerReferences(_state, typeof S !== 'undefined' ? S : null)) return false;
    _saveState(_state);
    return true;
  }

  function getStateSnapshot() { return JSON.parse(JSON.stringify(_state)); }
  function replaceStateSnapshot(value) {
    _state = value && typeof value === 'object' && value.trackers && typeof value.trackers === 'object' ? value : {trackers:{}};
    if(!_state.referenceSchemaV1) migrateReferences();
    _saveState(_state);
    renderDashStrip();
    if(document.getElementById('page-tracker')?.classList.contains('active')) renderTrackerPage();
  }

  // ── 3. TRACKER LIFECYCLE ──────────────────────────────────────────────────
  // A tracker = one active instance of a crop plan attached to a cycle.
  // tracker = {
  //   id, cycleId, planId, crop, variety, fields, totalAcres,
  //   sowDate (or transplantDate), milestones[], log[], alerts[],
  //   status: 'active' | 'completed' | 'abandoned', createdAt
  // }

  function createTracker(planId, cycleId, crop, fields, totalAcres, startDate, fieldIds, cropId) {
    if(!_hasMatchingRegionalProfile()) { if(typeof toast === 'function') toast('This crop tracker uses South Punjab guidance. Select a matching South Punjab, Pakistan, PKR profile to use it.'); return null; }
    const kb = TAUNSA_KB[crop];
    if (!kb) { if (typeof toast === 'function') toast('No KB for crop: ' + crop); return null; }

    const milestones = (kb.milestones || []).map(m => ({
      ...m,
      plannedDate: _calcDate(startDate, m.dayFromSow ?? m.dayFromTransplant ?? 0),
      actualDate:  null,
      done:        false,
      skipped:     false,
      notes:       '',
    }));

    const tracker = {
      id:          uid(),
      cycleId:     cycleId || null,
      planId:      planId  || null,
      crop,
      cropId:      cropId || (S.crops || []).find(c => afmRefKey(c.name) === afmRefKey(crop))?.id || '',
      fields,
      fieldIds:    Array.isArray(fieldIds) ? fieldIds.map(String) : [],
      totalAcres,
      startDate,   // sow date or transplant date depending on crop
      milestones,
      log:         [],    // actual activity entries
      alerts:      [],    // generated alerts
      status:      'active',
      createdAt:   new Date().toISOString(),
    };

    if (!_state.trackers) _state.trackers = {};
    _state.trackers[tracker.id] = tracker;
    _saveState(_state);
    return tracker;
  }

  function getTracker(id) { return _state.trackers?.[id] || null; }
  function getAllTrackers() { return Object.values(_state.trackers || {}); }
  function getActiveTrackers() { return getAllTrackers().filter(t => t.status === 'active'); }

  function deleteTracker(id) {
    if (!confirm('Delete this crop tracker? Logged data will be lost.')) return;
    delete _state.trackers[id];
    _saveState(_state);
    renderTrackerPage();
  }

  // ── 4. ACTIVITY LOGGING ───────────────────────────────────────────────────

  function logActivity(trackerId, entry) {
    // entry = { milestone, item, actualDate, actualQty, actualUnit, actualCostPerUnit, notes, variety }
    const t = getTracker(trackerId);
    if (!t) return;

    const logEntry = {
      id: uid(),
      ...entry,
      loggedAt: new Date().toISOString(),
    };
    t.log.push(logEntry);

    // Mark milestone done if matching
    if (entry.milestone) {
      const ms = t.milestones.find(m => m.key === entry.milestone);
      if (ms) {
        ms.done       = true;
        ms.actualDate = entry.actualDate;
        ms.notes      = entry.notes || '';
      }
    }

    _saveState(_state);
    _runVarianceEngine(t);
    _runAuditRules(t);
    renderTrackerDetail(trackerId);
  }

  // ── 5. VARIANCE ENGINE ────────────────────────────────────────────────────
  // When a milestone is logged, recalculate all downstream planned dates.
  // If slip > threshold, generate an alert.

  function _runVarianceEngine(tracker) {
    if(!_hasMatchingRegionalProfile()) return;
    const kb = TAUNSA_KB[tracker.crop];
    if (!kb) return;

    tracker.alerts = tracker.alerts.filter(a => a.source !== 'variance'); // clear old

    // Find all done milestones and their date slippage
    tracker.milestones.forEach((ms, idx) => {
      if (!ms.done || !ms.actualDate || !ms.plannedDate) return;

      const planned = new Date(ms.plannedDate);
      const actual  = new Date(ms.actualDate);
      const slipDays = Math.round((actual - planned) / 86400000);

      if (slipDays === 0) return;

      // Ripple slip to all downstream milestones
      const downstream = tracker.milestones.slice(idx + 1);
      downstream.forEach(ds => {
        if (!ds.done) {
          const old = new Date(ds.plannedDate);
          old.setDate(old.getDate() + slipDays);
          ds.plannedDate = localDateStr(old);
        }
      });

      // Check if any hard deadline is now violated
      const hdl = (kb.hardDeadlines || []).find(h => h.milestone === ms.key);
      if (hdl && hdl.latestDate) {
        const latestYear = new Date().getFullYear();
        const latestParts = hdl.latestDate.split(' ');
        const months = { Jan:0,Feb:1,Mar:2,Apr:3,May:4,Jun:5,Jul:6,Aug:7,Sep:8,Oct:9,Nov:10,Dec:11 };
        const deadline = new Date(latestYear, months[latestParts[0]], parseInt(latestParts[1]));
        if (actual > deadline) {
          tracker.alerts.push({
            source:  'variance',
            level:   'critical',
            title:   `⛔ Hard Deadline Missed: ${ms.label}`,
            body:    `${ms.label} completed ${slipDays > 0 ? slipDays + ' days LATE' : ''}. ${hdl.consequence}`,
            ms:      ms.key,
            ts:      Date.now(),
          });
        }
      }

      // Soft slip warning (>3 days)
      if (Math.abs(slipDays) >= 3 && slipDays > 0) {
        tracker.alerts.push({
          source: 'variance',
          level:  slipDays >= 7 ? 'critical' : 'warning',
          title:  `⚠️ ${ms.label} — ${slipDays}d slip`,
          body:   `Planned: ${ms.plannedDate}. Actual: ${ms.actualDate}. Downstream dates adjusted by +${slipDays} days.`,
          ms:     ms.key,
          ts:     Date.now(),
        });
      }
    });

    _saveState(_state);
    _pushAlertsToEngine(tracker);
  }

  // ── 6. AUDIT RULES ENGINE ─────────────────────────────────────────────────

  function _runAuditRules(tracker) {
    if(!_hasMatchingRegionalProfile()) return;
    const kb = TAUNSA_KB[tracker.crop];
    if (!kb?.auditRules) return;

    tracker.alerts = tracker.alerts.filter(a => a.source !== 'audit');

    kb.auditRules.forEach(rule => {
      const pass = rule.test(tracker.log);
      // Advisory rules: fire when test FAILS (condition not met)
      // Exception: urea_advisory fires when urea IS present — test returns false when no urea
      if (!pass) {
        tracker.alerts.push({
          source: 'audit',
          level:  rule.level || 'warning',
          title:  rule.alertTitle,
          body:   rule.alertBody,
          rule:   rule.rule,
          ts:     Date.now(),
        });
      }
    });

    _saveState(_state);
    _pushAlertsToEngine(tracker);
  }

  // ── 7. PUSH ALERTS TO ENGINE ──────────────────────────────────────────────

  function _pushAlertsToEngine(tracker) {
    if(!_hasMatchingRegionalProfile()) return;
    if (typeof ENGINE === 'undefined' || !ENGINE.injectAlerts) return;
    const engineAlerts = tracker.alerts.map(a => ({
      id:    'ct_' + tracker.id + '_' + (a.rule || a.ms || a.ts),
      level: a.level === 'critical' ? 'high' : 'medium',
      title: a.title,
      body:  a.body,
      src:   'crop-tracker',
    }));
    ENGINE.injectAlerts?.(engineAlerts);
  }

  // ── 8. DATE UTILITIES ─────────────────────────────────────────────────────

  function _calcDate(baseDate, offsetDays) {
    if (!baseDate) return null;
    const d = new Date(baseDate);
    d.setDate(d.getDate() + offsetDays);
    return localDateStr(d);
  }

  function _daysFromNow(dateStr) {
    if (!dateStr) return null;
    return Math.round((new Date(dateStr) - new Date()) / 86400000);
  }

  function _fmtDate(d) {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('en-PK', { day:'numeric', month:'short' });
  }

  function _variance(planned, actual) {
    if (!planned || !actual) return null;
    return Math.round((new Date(actual) - new Date(planned)) / 86400000);
  }

  // ── 9. DASHBOARD STRIP ────────────────────────────────────────────────────

  function renderDashStrip() {
    const el = document.getElementById('tracker-dash-strip');
    if (!el) return;
    if(!_hasMatchingRegionalProfile()) {
      el.innerHTML = '<div style="font-size:11px;color:var(--g4);padding:6px 0">Taunsa crop guidance is paused for this profile. Choose South Punjab, Pakistan, and PKR to use the regional tracker.</div>';
      return;
    }

    const active = getActiveTrackers();
    if (!active.length) {
      el.innerHTML = `<div style="font-size:12px;color:var(--g4);padding:8px 0">No active crop trackers. <a href="#" onclick="showPage('tracker')" style="color:var(--bl)">Start one →</a></div>`;
      return;
    }

    const today = todayStr();
    let html = '';
    active.forEach(t => {
      const kb = TAUNSA_KB[t.crop];
      // Next pending milestone
      const next = t.milestones.find(m => !m.done && !m.skipped);
      const critAlerts = t.alerts.filter(a => a.level === 'critical').length;
      const daysToNext = next ? _daysFromNow(next.plannedDate) : null;
      const urgency = daysToNext !== null && daysToNext <= 3;

      html += `
        <div onclick="showPage('tracker')" style="background:${critAlerts ? 'var(--rl)' : 'var(--gp)'};border-radius:10px;padding:10px 12px;margin-bottom:8px;cursor:pointer;border:1.5px solid ${critAlerts ? 'var(--rd)' : urgency ? '#ff9800' : 'var(--g2)'}">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <div style="font-size:13px;font-weight:700;color:${critAlerts ? 'var(--rd)' : 'var(--gm)'}">${t.crop} — ${(t.fields||[]).join(', ')}</div>
            ${critAlerts ? `<span style="font-size:10px;background:var(--rd);color:#fff;padding:2px 7px;border-radius:10px;font-weight:700">${critAlerts} ALERT${critAlerts>1?'S':''}</span>` : ''}
          </div>
          <div style="font-size:11px;color:var(--g4);margin-top:3px">${t.totalAcres} ac · Started ${_fmtDate(t.startDate)}</div>
          ${next ? `<div style="font-size:12px;margin-top:5px;color:${urgency ? '#e65100' : 'var(--g7)'}">
            ⏭ <strong>${next.label}</strong>
            ${daysToNext !== null ? `<span style="margin-left:6px;font-size:11px;color:${daysToNext<0?'var(--rd)':urgency?'#e65100':'var(--g4)'}">${daysToNext < 0 ? Math.abs(daysToNext)+'d OVERDUE' : daysToNext === 0 ? 'TODAY' : 'in '+daysToNext+'d'}</span>` : ''}
          </div>` : `<div style="font-size:12px;color:var(--gl);margin-top:5px">✅ All milestones complete</div>`}
        </div>`;
    });

    el.innerHTML = html;
  }

  // ── 10. FULL TRACKER PAGE ─────────────────────────────────────────────────

  function renderTrackerPage() {
    const el = document.getElementById('tracker-page-body');
    if (!el) return;
    if(!_hasMatchingRegionalProfile()) {
      const warningCount = (_state.migrationWarnings || []).length;
      el.innerHTML = `<div class="card" style="margin:12px;border-left:4px solid #1570a6"><div style="font-size:15px;font-weight:700;color:#145b84">Regional crop tracker paused</div><div style="font-size:12px;color:var(--g4);line-height:1.6;margin-top:6px">This tracker contains Taunsa and South Punjab dates, crop advice, and PKR price examples. Its saved records remain on this device. Select the matching South Punjab, Pakistan, PKR profile to view or update them.${warningCount ? ` ${warningCount} saved link(s) need review after migration.` : ''}</div></div>`;
      return;
    }

    const active   = getActiveTrackers();
    const all      = getAllTrackers();
    const completed = all.filter(t => t.status !== 'active');

    // ── Start new tracker panel ──
    let cropOptions = Object.keys(TAUNSA_KB).map(c =>
      `<option value="${c}">${CROP_SEASON_DATA?.[c]?.emoji || '🌱'} ${c}</option>`
    ).join('');

    const fieldOptions = (typeof S !== 'undefined' ? S.fields || [] : []).map(f =>
      `<option value="${f.id}">${f.name} (${f.acres}ac)</option>`
    ).join('');

    const cycleOptions = (typeof S !== 'undefined' ? (S.cycles || []).filter(c => !['completed','cancelled'].includes(c.status)) : []).map(c =>
      `<option value="${c.id}">${c.emoji||''} ${c.crop} — ${(c.fields||[]).join(', ')}</option>`
    ).join('');

    let html = (_state.migrationWarnings || []).length
      ? `<div class="card" style="margin:12px;border-left:4px solid #d97706"><div style="font-size:13px;font-weight:700;color:#9a5b0a">Review migrated tracker links</div><div style="font-size:12px;color:var(--g4);line-height:1.5;margin-top:4px">${_state.migrationWarnings.length} saved field, crop, or cycle link(s) could not be matched automatically. Original names and logs are preserved; check them before relying on those links.</div></div>`
      : '';
    html += `
      <!-- ── NEW TRACKER FORM ── -->
      <div style="background:var(--gp);border-radius:12px;padding:14px;margin:12px 12px 0">
        <div style="font-size:13px;font-weight:700;color:var(--gm);margin-bottom:10px">🌱 Start New Crop Tracker</div>
        <select id="ct-crop" class="fi" style="margin-bottom:8px" onchange="CROP_TRACKER.onCropChange()">
          ${cropOptions}
        </select>
        <div id="ct-kb-note" style="font-size:11px;color:#856404;background:var(--al);border-radius:7px;padding:7px 9px;margin-bottom:8px;line-height:1.6"></div>
        <label class="fl">Start Date <span style="font-size:10px;color:var(--g4)">(sow date or transplant date)</span></label>
        <input type="date" id="ct-start-date" class="fi" value="${todayStr()}" style="margin-bottom:8px">
        <label class="fl">Fields (hold Ctrl/tap for multi)</label>
        <select id="ct-fields" class="fi" multiple size="3" style="margin-bottom:8px">${fieldOptions}</select>
        <label class="fl">Link to Active Cycle (optional)</label>
        <select id="ct-cycle" class="fi" style="margin-bottom:10px">
          <option value="">— none —</option>${cycleOptions}
        </select>
        <button class="btn-p" onclick="CROP_TRACKER.startTracker()" style="width:100%">▶ Start Tracker</button>
      </div>`;

    // ── Active trackers ──
    if (active.length) {
      html += `<div class="st" style="padding:14px 12px 6px">Active Trackers</div>`;
      active.forEach(t => {
        html += _renderTrackerCard(t, true);
      });
    }

    // ── Completed / Abandoned ──
    if (completed.length) {
      html += `<div class="st" style="padding:14px 12px 6px">Completed / Abandoned</div>`;
      completed.forEach(t => {
        html += _renderTrackerCard(t, false);
      });
    }

    el.innerHTML = html;
    _renderKBNote(); // fill knowledge note for default crop
  }

  function _renderTrackerCard(t, expanded) {
    const kb = TAUNSA_KB[t.crop];
    const done = t.milestones.filter(m => m.done).length;
    const total = t.milestones.length;
    const pct = total ? Math.round(done / total * 100) : 0;
    const critAlerts = t.alerts.filter(a => a.level === 'critical');
    const warnAlerts = t.alerts.filter(a => a.level === 'warning');

    // Milestones
    let msHtml = '';
    t.milestones.forEach(ms => {
      const dfn  = _daysFromNow(ms.plannedDate);
      const vari  = ms.done ? _variance(ms.plannedDate, ms.actualDate) : null;
      const overdue = !ms.done && dfn !== null && dfn < 0;
      const today   = !ms.done && dfn === 0;
      const upcoming = !ms.done && dfn !== null && dfn <= 5 && dfn > 0;

      msHtml += `
        <div style="display:flex;align-items:flex-start;gap:8px;padding:7px 0;border-bottom:1px solid var(--g1)">
          <div style="flex-shrink:0;width:20px;height:20px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;margin-top:1px;
            background:${ms.done ? 'var(--gl)' : overdue ? 'var(--rd)' : today ? '#ff9800' : 'var(--g2)'};
            color:${ms.done ? '#fff' : overdue ? '#fff' : today ? '#fff' : 'var(--g4)'}">
            ${ms.done ? '✓' : overdue ? '!' : today ? '!' : '○'}
          </div>
          <div style="flex:1;min-width:0">
            <div style="font-size:12px;font-weight:${ms.critical ? '700' : '500'};color:${ms.done ? 'var(--g4)' : overdue ? 'var(--rd)' : today ? '#e65100' : 'var(--g7)'};
              ${ms.done ? 'text-decoration:line-through;opacity:.6' : ''}">
              ${ms.label}${ms.critical ? ' <span style="font-size:9px;background:var(--rd);color:#fff;padding:1px 5px;border-radius:8px">CRITICAL</span>' : ''}
            </div>
            <div style="font-size:10px;color:var(--g4);margin-top:2px">
              Planned: ${_fmtDate(ms.plannedDate)}
              ${ms.done ? `· Done: ${_fmtDate(ms.actualDate)} ${vari !== null ? `<span style="color:${vari>0?'var(--rd)':vari<0?'var(--gl)':'var(--g4)'}">(${vari > 0 ? '+' : ''}${vari}d)</span>` : ''}` : dfn !== null ? `<span style="color:${overdue?'var(--rd)':today?'#e65100':upcoming?'#ef6c00':'var(--g4)'}">${overdue ? Math.abs(dfn)+'d overdue' : today ? 'TODAY' : 'in '+dfn+'d'}</span>` : ''}
            </div>
            ${ms.criticalNote ? `<div style="font-size:10px;color:#856404;margin-top:2px">⚠️ ${ms.criticalNote}</div>` : ''}
            ${ms.done && ms.notes ? `<div style="font-size:10px;color:var(--g4);margin-top:2px">📝 ${esc(ms.notes)}</div>` : ''}
          </div>
          ${!ms.done ? `<button onclick="CROP_TRACKER.openLogModal('${t.id}','${ms.key}')"
            style="flex-shrink:0;background:${overdue||today?'var(--gm)':'var(--g1)'};color:${overdue||today?'#fff':'var(--g7)'};border:none;border-radius:7px;padding:5px 9px;font-size:11px;cursor:pointer;font-family:var(--fn);font-weight:600">
            ${overdue||today ? '✓ Log Now' : 'Log'}
          </button>` : ''}
        </div>`;
    });

    return `
      <div style="margin:0 12px 10px;background:#fff;border-radius:12px;border:1.5px solid ${critAlerts.length ? 'var(--rd)' : 'var(--g2)'};overflow:hidden">
        <!-- Header -->
        <div style="padding:12px 14px;background:${critAlerts.length ? 'var(--rl)' : 'var(--gp)'}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start">
            <div>
              <div style="font-size:14px;font-weight:700;color:${critAlerts.length ? 'var(--rd)' : 'var(--gm)'}">
                ${CROP_SEASON_DATA?.[t.crop]?.emoji||'🌱'} ${t.crop}
              </div>
              <div style="font-size:11px;color:var(--g4);margin-top:2px">
                ${(t.fields||[]).join(', ')} · ${t.totalAcres} ac · Started ${_fmtDate(t.startDate)}
              </div>
              ${kb?.variety ? `<div style="font-size:10px;color:var(--g4);margin-top:1px">Variety: ${kb.variety}</div>` : ''}
            </div>
            <div style="display:flex;gap:6px">
              ${t.status === 'active' ? `<button onclick="CROP_TRACKER.markComplete('${t.id}')" style="background:var(--gl);color:#fff;border:none;border-radius:7px;padding:5px 9px;font-size:11px;cursor:pointer;font-family:var(--fn);font-weight:600">✓ Done</button>` : ''}
              <button onclick="CROP_TRACKER.deleteTracker('${t.id}')" style="background:var(--rl);color:var(--rd);border:none;border-radius:7px;padding:5px 9px;font-size:11px;cursor:pointer;font-family:var(--fn);font-weight:600">🗑</button>
            </div>
          </div>
          <!-- Progress bar -->
          <div style="margin-top:9px">
            <div style="display:flex;justify-content:space-between;margin-bottom:3px">
              <span style="font-size:10px;color:var(--g4)">${done}/${total} milestones done</span>
              <span style="font-size:10px;font-weight:700;color:var(--gm)">${pct}%</span>
            </div>
            <div style="background:var(--g2);border-radius:10px;height:6px">
              <div style="background:var(--gl);border-radius:10px;height:100%;width:${pct}%;transition:width .3s"></div>
            </div>
          </div>
        </div>

        <!-- Alerts -->
        ${critAlerts.map(a => `
          <div style="padding:8px 14px;background:#fff3e0;border-bottom:1px solid var(--g1)">
            <div style="font-size:11px;font-weight:700;color:#c62828">${a.title}</div>
            <div style="font-size:11px;color:#e65100;margin-top:2px">${a.body}</div>
          </div>`).join('')}
        ${warnAlerts.map(a => `
          <div style="padding:8px 14px;background:var(--al);border-bottom:1px solid var(--g1)">
            <div style="font-size:11px;font-weight:700;color:#856404">${a.title}</div>
            <div style="font-size:11px;color:#a05e00;margin-top:2px">${a.body}</div>
          </div>`).join('')}

        <!-- Milestones -->
        <div style="padding:4px 14px 10px">${msHtml}</div>

        <!-- Contingency note -->
        ${TAUNSA_KB[t.crop]?.contingency ? `
          <div style="padding:8px 14px;background:#e8f5e9;border-top:1px solid var(--g1)">
            <div style="font-size:10px;font-weight:700;color:var(--gm)">🔀 CONTINGENCY PLAN</div>
            <div style="font-size:10px;color:#2e7d32;margin-top:2px">${TAUNSA_KB[t.crop].contingency.note}</div>
          </div>` : ''}
      </div>`;
  }

  // ── 11. LOG MODAL ─────────────────────────────────────────────────────────

  function openLogModal(trackerId, milestoneKey) {
    if(!_hasMatchingRegionalProfile()) return;
    const t = getTracker(trackerId);
    if (!t) return;
    const ms = t.milestones.find(m => m.key === milestoneKey);
    if (!ms) return;

    const modal = document.getElementById('ct-log-modal');
    if (!modal) return;

    modal.innerHTML = `
      <div style="background:#fff;border-radius:16px 16px 0 0;padding:20px 16px 32px;max-height:80vh;overflow-y:auto">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
          <div style="font-size:15px;font-weight:700;color:var(--gm)">✓ Log: ${ms.label}</div>
          <button onclick="CROP_TRACKER.closeLogModal()" style="background:var(--g1);border:none;border-radius:50%;width:28px;height:28px;font-size:16px;cursor:pointer;color:var(--g4)">×</button>
        </div>
        ${ms.criticalNote ? `<div style="background:var(--al);border-radius:8px;padding:8px 10px;margin-bottom:12px;font-size:11px;color:#856404;line-height:1.5">⚠️ ${ms.criticalNote}</div>` : ''}
        <label class="fl">Actual Date Done</label>
        <input type="date" id="ct-log-date" class="fi" value="${todayStr()}" style="margin-bottom:10px">
        <label class="fl">Item / Input Used (optional)</label>
        <input type="text" id="ct-log-item" class="fi" placeholder="e.g. DAP 1 bag, Chlorpyrifos 500ml…" style="margin-bottom:10px">
        <div style="display:flex;gap:8px;margin-bottom:10px">
          <div style="flex:1">
            <label class="fl">Actual Qty / Acre</label>
            <input type="number" id="ct-log-qty" class="fi" inputmode="decimal" step="0.01" placeholder="0">
          </div>
          <div style="flex:1">
            <label class="fl">Rate / Unit (Rs)</label>
            <input type="number" id="ct-log-rate" class="fi" inputmode="decimal" step="1" placeholder="0">
          </div>
        </div>
        <label class="fl">Notes / Observations</label>
        <textarea id="ct-log-notes" class="fi" rows="2" placeholder="Field conditions, problems seen, deviations from plan…" style="margin-bottom:14px;resize:none"></textarea>
        <button class="btn-p" style="width:100%" onclick="CROP_TRACKER.submitLog('${trackerId}','${milestoneKey}')">✓ Save Log Entry</button>
      </div>`;

    modal.style.display = 'block';
  }

  function closeLogModal() {
    const modal = document.getElementById('ct-log-modal');
    if (modal) modal.style.display = 'none';
  }

  function submitLog(trackerId, milestoneKey) {
    if(!_hasMatchingRegionalProfile()) return;
    const date  = document.getElementById('ct-log-date')?.value;
    const item  = document.getElementById('ct-log-item')?.value?.trim();
    const qty   = parseFloat(document.getElementById('ct-log-qty')?.value) || null;
    const rate  = parseFloat(document.getElementById('ct-log-rate')?.value) || null;
    const notes = document.getElementById('ct-log-notes')?.value?.trim();

    if (!date) { if (typeof toast === 'function') toast('⚠️ Select a date'); return; }

    logActivity(trackerId, {
      milestone:     milestoneKey,
      item:          item || milestoneKey,
      actualDate:    date,
      actualQty:     qty,
      actualRate:    rate,
      actualCost:    qty && rate ? qty * rate : null,
      notes:         notes,
    });

    closeLogModal();
    if (typeof toast === 'function') toast('✅ Logged');
    renderTrackerPage();
    renderDashStrip();
  }

  // ── 12. START TRACKER from UI ─────────────────────────────────────────────

  function startTracker() {
    if(!_hasMatchingRegionalProfile()) return;
    const crop      = document.getElementById('ct-crop')?.value;
    const startDate = document.getElementById('ct-start-date')?.value;
    const fieldSel  = document.getElementById('ct-fields');
    const cycleId   = document.getElementById('ct-cycle')?.value || null;

    if (!crop || !startDate) { if (typeof toast === 'function') toast('⚠️ Select crop and date'); return; }

    const selectedFields = fieldSel ? Array.from(fieldSel.selectedOptions).map(o => {
      const f = (typeof S !== 'undefined' ? S.fields || [] : []).find(f => f.id === o.value);
      return f ? f.name : o.value;
    }) : [];
    const selectedFieldIds = fieldSel ? Array.from(fieldSel.selectedOptions).map(o => String(o.value)) : [];
    const cropId = (typeof S !== 'undefined' ? S.crops || [] : []).find(c => afmRefKey(c.name) === afmRefKey(crop))?.id || '';

    const totalAcres = fieldSel ? Array.from(fieldSel.selectedOptions).reduce((s, o) => {
      const f = (typeof S !== 'undefined' ? S.fields || [] : []).find(f => f.id === o.value);
      return s + (parseFloat(f?.acres) || 0);
    }, 0) : 0;

    const t = createTracker(null, cycleId, crop, selectedFields, totalAcres.toFixed(2), startDate, selectedFieldIds, cropId);
    if (!t) return;

    // Run initial audit rules on empty log
    _runAuditRules(t);

    if (typeof toast === 'function') toast(`✅ ${crop} tracker started`);
    renderTrackerPage();
    renderDashStrip();
  }

  function markComplete(trackerId) {
    const t = getTracker(trackerId);
    if (!t || !confirm('Mark this tracker as completed?')) return;
    t.status = 'completed';
    _saveState(_state);
    renderTrackerPage();
  }

  function onCropChange() {
    const crop = document.getElementById('ct-crop')?.value;
    if (!crop) return;
    // Update default start date based on crop sowing window
    _renderKBNote(crop);
  }

  function _renderKBNote(crop) {
    const el = document.getElementById('ct-kb-note');
    if (!el) return;
    if(!_hasMatchingRegionalProfile()) { el.innerHTML = ''; return; }
    const c = crop || document.getElementById('ct-crop')?.value;
    const kb = TAUNSA_KB[c];
    if (!kb) { el.innerHTML = ''; return; }

    let note = `<strong>${c}</strong>`;
    if (kb.fieldDaysNote) note += `<br>⏱ ${kb.fieldDaysNote}`;
    if (kb.seedingMethod) note += `<br>🌱 ${kb.seedingMethod}`;
    if (kb.sowingWindow)  note += `<br>📅 Sowing window: ${kb.sowingWindow}`;
    if (kb.zincNote)      note += `<br>🧪 ${kb.zincNote}`;
    if (kb.ureaAdvisory)  note += `<br>💡 ${kb.ureaAdvisory}`;

    // Show variety options if available
    if (kb.varieties) {
      note += `<br><strong>Varieties available:</strong><br>`;
      note += Object.entries(kb.varieties).map(([v, d]) =>
        `• <strong>${v}</strong> — ${d.fieldDays || d.days+'d'} — ${d.note}`
      ).join('<br>');
    }

    el.innerHTML = note;
  }

  // ── 13. INTEGRATE WITH plans-v2: link saved plan → tracker ───────────────
  // Call this from cspSavePlan() after a plan is saved.

  function linkPlanToTracker(plan) {
    if(!_hasMatchingRegionalProfile()) return;
    // Find any tracker for same crop that is active and has no planId
    const match = getActiveTrackers().find(t => t.crop === plan.crop && !t.planId);
    if (match) {
      match.planId = plan.id;
      _saveState(_state);
    }
  }

  // ── 14. PUBLIC API ────────────────────────────────────────────────────────

  return {
    // Knowledge access
    getKB:           (crop) => _hasMatchingRegionalProfile() ? TAUNSA_KB[crop] || null : null,
    getAllCrops:      () => _hasMatchingRegionalProfile() ? Object.keys(TAUNSA_KB) : [],
    migrateReferences,
    getStateSnapshot,
    replaceStateSnapshot,

    // Tracker lifecycle
    createTracker,
    getTracker,
    getAllTrackers,
    getActiveTrackers,
    deleteTracker,
    markComplete,
    linkPlanToTracker,

    // UI
    renderTrackerPage,
    renderTrackerDetail: renderTrackerPage, // alias
    renderDashStrip,
    onCropChange,
    openLogModal,
    closeLogModal,
    submitLog,
    startTracker,

    // Engines (exposed for ENGINE.injectAlerts integration testing)
    runVariance: _runVarianceEngine,
    runAudit:    _runAuditRules,
  };

})();
