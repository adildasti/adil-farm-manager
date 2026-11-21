// ================================================================
// VILLICUS — FARM INTELLIGENCE ENGINE v1.0
// engine.js — Event-driven propagation layer
//
// DESIGN RULES:
//   • Pure computation — reads S, never writes S
//   • Attaches to existing save() via ENGINE.recompute()
//   • Emits ENGINE.state — consumed by UI renderers
//   • Zero schema changes to existing S structure
//   • Offline-first: all logic runs locally, weather is enhancement
//   • Lightweight: no frameworks, no enterprise orchestration
// ================================================================

const ENGINE = (() => {

  // ──────────────────────────────────────────────────────────────
  // CONSTANTS
  // ──────────────────────────────────────────────────────────────

  // Crop stage templates — day offsets from sowing
  // Source: verified agronomic calendars for Taunsa Sharif conditions
  const STAGE_TEMPLATES = {
    'Mung Bean': [
      { label:'Land Prep',  start:-7,  end:0,   color:'#8d6e63', icon:'🚜' },
      { label:'Sowing',     start:0,   end:3,   color:'#33691e', icon:'🌱' },
      { label:'Germination',start:3,   end:10,  color:'#558b2f', icon:'🌿' },
      { label:'Vegetative', start:10,  end:40,  color:'#388e3c', icon:'🌿' },
      { label:'Flowering',  start:40,  end:55,  color:'#f57f17', icon:'🌸' },
      { label:'Pod Fill',   start:55,  end:65,  color:'#e65100', icon:'🫘' },
      { label:'Maturity',   start:65,  end:70,  color:'#5d4037', icon:'⏳' },
      { label:'Harvest',    start:70,  end:75,  color:'#2e7d32', icon:'🌾' },
    ],
    'Wheat': [
      { label:'Land Prep',  start:-14, end:0,   color:'#8d6e63', icon:'🚜' },
      { label:'Sowing',     start:0,   end:5,   color:'#33691e', icon:'🌱' },
      { label:'Germination',start:5,   end:15,  color:'#558b2f', icon:'🌿' },
      { label:'Tillering',  start:15,  end:50,  color:'#388e3c', icon:'🌿' },
      { label:'Jointing',   start:50,  end:75,  color:'#f57f17', icon:'🔗' },
      { label:'Heading',    start:75,  end:95,  color:'#e65100', icon:'🌾' },
      { label:'Grain Fill', start:95,  end:115, color:'#5d4037', icon:'🌾' },
      { label:'Maturity',   start:115, end:130, color:'#2e7d32', icon:'⏳' },
      { label:'Harvest',    start:130, end:136, color:'#1b5e20', icon:'🚜' },
    ],
    'Rice': [
      { label:'Land Prep',  start:-10, end:0,   color:'#8d6e63', icon:'🚜' },
      { label:'Nursery',    start:-20, end:0,   color:'#558b2f', icon:'🌱' },
      { label:'Transplant', start:0,   end:7,   color:'#388e3c', icon:'🌿' },
      { label:'Tillering',  start:7,   end:40,  color:'#2e7d32', icon:'🌿' },
      { label:'Panicle Init',start:40, end:65,  color:'#f57f17', icon:'🌸' },
      { label:'Heading',    start:65,  end:80,  color:'#e65100', icon:'🌾' },
      { label:'Grain Fill', start:80,  end:110, color:'#5d4037', icon:'🌾' },
      { label:'Maturity',   start:110, end:120, color:'#1a6fa3', icon:'⏳' },
      { label:'Harvest',    start:120, end:127, color:'#1b5e20', icon:'🚜' },
    ],
    'Cotton': [
      { label:'Land Prep',  start:-14, end:0,   color:'#8d6e63', icon:'🚜' },
      { label:'Sowing',     start:0,   end:7,   color:'#33691e', icon:'🌱' },
      { label:'Emergence',  start:7,   end:20,  color:'#558b2f', icon:'🌿' },
      { label:'Vegetative', start:20,  end:60,  color:'#388e3c', icon:'🌿' },
      { label:'Squaring',   start:60,  end:90,  color:'#f57f17', icon:'🔲' },
      { label:'Flowering',  start:90,  end:110, color:'#e91e63', icon:'🌸' },
      { label:'Boll Dev',   start:110, end:140, color:'#e65100', icon:'🪴' },
      { label:'Boll Opening',start:140,end:165, color:'#5d4037', icon:'🌨️' },
      { label:'Harvest',    start:165, end:175, color:'#1b5e20', icon:'🚜' },
    ],
    'Maize': [
      { label:'Land Prep',  start:-7,  end:0,   color:'#8d6e63', icon:'🚜' },
      { label:'Sowing',     start:0,   end:5,   color:'#33691e', icon:'🌱' },
      { label:'Germination',start:5,   end:12,  color:'#558b2f', icon:'🌿' },
      { label:'Vegetative', start:12,  end:55,  color:'#388e3c', icon:'🌽' },
      { label:'Tasseling',  start:55,  end:70,  color:'#f57f17', icon:'🌸' },
      { label:'Silking',    start:70,  end:80,  color:'#e65100', icon:'🌽' },
      { label:'Grain Fill', start:80,  end:100, color:'#5d4037', icon:'🌽' },
      { label:'Maturity',   start:100, end:110, color:'#2e7d32', icon:'⏳' },
      { label:'Harvest',    start:110, end:116, color:'#1b5e20', icon:'🚜' },
    ],
    'Sesame': [
      { label:'Land Prep',  start:-7,  end:0,   color:'#8d6e63', icon:'🚜' },
      { label:'Sowing',     start:0,   end:3,   color:'#33691e', icon:'🌱' },
      { label:'Germination',start:3,   end:10,  color:'#558b2f', icon:'🌿' },
      { label:'Vegetative', start:10,  end:35,  color:'#388e3c', icon:'🌿' },
      { label:'Flowering',  start:35,  end:60,  color:'#f57f17', icon:'🌸' },
      { label:'Capsule Dev',start:60,  end:80,  color:'#e65100', icon:'🌿' },
      { label:'Maturity',   start:80,  end:90,  color:'#5d4037', icon:'⏳' },
      { label:'Harvest',    start:90,  end:95,  color:'#1b5e20', icon:'🚜' },
    ],
    'Mungbean': [/* alias → Mung Bean */],
    'Sunflower': [
      { label:'Land Prep',  start:-7,  end:0,   color:'#8d6e63', icon:'🚜' },
      { label:'Sowing',     start:0,   end:5,   color:'#33691e', icon:'🌱' },
      { label:'Germination',start:5,   end:12,  color:'#558b2f', icon:'🌿' },
      { label:'Vegetative', start:12,  end:50,  color:'#388e3c', icon:'🌻' },
      { label:'Budding',    start:50,  end:65,  color:'#f57f17', icon:'🌻' },
      { label:'Flowering',  start:65,  end:80,  color:'#fdd835', icon:'🌸' },
      { label:'Seed Fill',  start:80,  end:95,  color:'#e65100', icon:'🌻' },
      { label:'Maturity',   start:95,  end:105, color:'#5d4037', icon:'⏳' },
      { label:'Harvest',    start:105, end:110, color:'#1b5e20', icon:'🚜' },
    ],
    'Canola': [
      { label:'Land Prep',  start:-7,  end:0,   color:'#8d6e63', icon:'🚜' },
      { label:'Sowing',     start:0,   end:5,   color:'#33691e', icon:'🌱' },
      { label:'Germination',start:5,   end:12,  color:'#558b2f', icon:'🌿' },
      { label:'Rosette',    start:12,  end:45,  color:'#388e3c', icon:'🌿' },
      { label:'Bolting',    start:45,  end:65,  color:'#f57f17', icon:'🌸' },
      { label:'Flowering',  start:65,  end:85,  color:'#fdd835', icon:'🌸' },
      { label:'Pod Fill',   start:85,  end:105, color:'#e65100', icon:'🌿' },
      { label:'Maturity',   start:105, end:120, color:'#5d4037', icon:'⏳' },
      { label:'Harvest',    start:120, end:126, color:'#1b5e20', icon:'🚜' },
    ],
    'Onion': [
      { label:'Nursery',    start:-30, end:0,   color:'#8d6e63', icon:'🧅' },
      { label:'Transplant', start:0,   end:10,  color:'#33691e', icon:'🌱' },
      { label:'Vegetative', start:10,  end:70,  color:'#388e3c', icon:'🌿' },
      { label:'Bulbing',    start:70,  end:110, color:'#f57f17', icon:'🧅' },
      { label:'Maturity',   start:110, end:125, color:'#5d4037', icon:'⏳' },
      { label:'Harvest',    start:125, end:132, color:'#1b5e20', icon:'🚜' },
    ],
  };
  STAGE_TEMPLATES['Mungbean'] = STAGE_TEMPLATES['Mung Bean'];
  STAGE_TEMPLATES['Mustard / Canola'] = STAGE_TEMPLATES['Canola'];

  // Irrigation intervals by crop and stage (days between irrigations)
  const IRR_INTERVALS = {
    'Mung Bean': { default:12, Flowering:8,  'Pod Fill':10 },
    'Wheat':     { default:18, Tillering:20, Jointing:16, Heading:14, 'Grain Fill':16 },
    'Rice':      { default:3,  Tillering:4,  'Panicle Init':3, Heading:3, 'Grain Fill':5 },
    'Cotton':    { default:14, Vegetative:16, Squaring:12, Flowering:10, 'Boll Dev':12 },
    'Maize':     { default:10, Vegetative:12, Tasseling:8, Silking:8, 'Grain Fill':10 },
    'Sesame':    { default:12, Vegetative:14, Flowering:10, 'Capsule Dev':12 },
    'Sunflower': { default:12, Vegetative:14, Budding:10, Flowering:10 },
    'Canola':    { default:18, Rosette:20, Flowering:15, 'Pod Fill':16 },
    'Onion':     { default:8,  Vegetative:10, Bulbing:7 },
  };

  // Fertilizer timing by crop — day offsets from sowing + trigger stage
  const FERT_TIMELINE = {
    'Mung Bean': [
      { day:0,  item:'DAP @ sowing (basal)', category:'Phosphorus', critical:true },
      { day:15, item:'Urea split 1 (vegetative boost)', category:'Nitrogen', critical:true },
      { day:38, item:'Zinc Sulfate foliar @ pre-flowering', category:'Micronutrient', critical:false },
    ],
    'Wheat': [
      { day:0,   item:'DAP @ sowing (basal P+N)', category:'Phosphorus', critical:true },
      { day:28,  item:'Urea split 1 (crown root initiation)', category:'Nitrogen', critical:true },
      { day:55,  item:'Urea split 2 (tillering-jointing)', category:'Nitrogen', critical:true },
      { day:80,  item:'SOP potash (flag leaf, grain quality)', category:'Potassium', critical:false },
      { day:88,  item:'Boron foliar (heading, grain set)', category:'Micronutrient', critical:false },
    ],
    'Rice': [
      { day:0,   item:'DAP @ transplant (basal)', category:'Phosphorus', critical:true },
      { day:15,  item:'Urea split 1 (tillering)', category:'Nitrogen', critical:true },
      { day:42,  item:'Urea split 2 (panicle initiation)', category:'Nitrogen', critical:true },
      { day:65,  item:'MOP potash (heading, sterility prevention)', category:'Potassium', critical:false },
      { day:72,  item:'Zinc Sulfate foliar (if deficiency signs)', category:'Micronutrient', critical:false },
    ],
    'Cotton': [
      { day:0,   item:'DAP @ sowing (basal)', category:'Phosphorus', critical:true },
      { day:25,  item:'Urea split 1 (early vegetative)', category:'Nitrogen', critical:true },
      { day:55,  item:'Urea split 2 (squaring stage)', category:'Nitrogen', critical:true },
      { day:85,  item:'SOP potash (boll set)', category:'Potassium', critical:false },
      { day:100, item:'Calcium Boron foliar (boll quality)', category:'Micronutrient', critical:false },
    ],
    'Maize': [
      { day:0,  item:'DAP @ sowing (basal)', category:'Phosphorus', critical:true },
      { day:20, item:'Urea split 1 (V5 — 5-leaf stage)', category:'Nitrogen', critical:true },
      { day:45, item:'Urea split 2 (V10 — pre-tassel)', category:'Nitrogen', critical:true },
      { day:65, item:'Potash SOP (silking)', category:'Potassium', critical:false },
    ],
    'Sesame': [
      { day:0,  item:'DAP @ sowing (basal)', category:'Phosphorus', critical:true },
      { day:20, item:'Urea split 1 (vegetative)', category:'Nitrogen', critical:true },
      { day:40, item:'Borax foliar (pre-flowering)', category:'Micronutrient', critical:false },
    ],
    'Sunflower': [
      { day:0,  item:'DAP @ sowing (basal)', category:'Phosphorus', critical:true },
      { day:25, item:'Urea split 1 (vegetative)', category:'Nitrogen', critical:true },
      { day:55, item:'SOP potash (budding)', category:'Potassium', critical:false },
      { day:65, item:'Boron foliar (flowering, seed set)', category:'Micronutrient', critical:false },
    ],
    'Canola': [
      { day:0,  item:'DAP @ sowing (basal)', category:'Phosphorus', critical:true },
      { day:30, item:'Urea split 1 (rosette)', category:'Nitrogen', critical:true },
      { day:60, item:'Urea split 2 (pre-flowering)', category:'Nitrogen', critical:true },
      { day:70, item:'Boron foliar (flowering, pod set)', category:'Micronutrient', critical:false },
    ],
    'Onion': [
      { day:0,  item:'DAP @ transplant (basal)', category:'Phosphorus', critical:true },
      { day:20, item:'Urea split 1 (establishment)', category:'Nitrogen', critical:true },
      { day:50, item:'Urea split 2 (bulbing initiation)', category:'Nitrogen', critical:true },
      { day:80, item:'Potash SOP (bulb sizing)', category:'Potassium', critical:false },
    ],
  };
  FERT_TIMELINE['Mustard / Canola'] = FERT_TIMELINE['Canola'];
  FERT_TIMELINE['Mungbean'] = FERT_TIMELINE['Mung Bean'];

  // Spray PHI windows (Pre-Harvest Intervals in days) — chemical class → PHI
  const PHI_DAYS = {
    'Imidacloprid':         21,
    'Acetamiprid':          14,
    'Dimethoate':           21,
    'Chlorpyrifos':         28,
    'Lambda-cyhalothrin':   14,
    'Emamectin Benzoate':   7,
    'Chlorantraniliprole':  7,
    'Spinosad':             3,
    'Abamectin':            7,
    'Mancozeb':             3,
    'Propiconazole':        14,
    'Tebuconazole':         21,
    'Carbendazim':          14,
    'Hexaconazole':         21,
    'Copper oxychloride':   3,
    'Sulfur':               3,
    'Spiromesifen':         7,
    'Buprofezin':           21,
    'Fipronil':             30,
    'Indoxacarb':           7,
  };

  // IRAC MoA Groups (simplified for resistance tracking)
  const IRAC_GROUPS = {
    'Imidacloprid': 4, 'Acetamiprid': 4, 'Thiamethoxam': 4, // Neonicotinoids
    'Chlorpyrifos': 1, 'Dimethoate': 1,                      // Organophosphates
    'Lambda-cyhalothrin': 3, 'Cypermethrin': 3,              // Pyrethroids
    'Emamectin Benzoate': 6, 'Spinosad': 5,                  // Macrocyclic lactones / Spinosyns
    'Chlorantraniliprole': 28, 'Rynaxypyr': 28,              // Diamides
    'Spiromesifen': 23, 'Buprofezin': 16,                    // IGRs / lipid inhibitors
    'Fipronil': 2, 'Abamectin': 6,
    'Indoxacarb': 22, 'Flonicamid': 29,
  };

  // FRAC MoA Groups (fungicides)
  const FRAC_GROUPS = {
    'Mancozeb': 'M3', 'Copper oxychloride': 'M1', 'Sulfur': 'M2',
    'Propiconazole': 3, 'Tebuconazole': 3, 'Hexaconazole': 3, 'Triadimefon': 3, // DMIs
    'Carbendazim': 1, 'Thiophanate-methyl': 1,                                    // MBCs
    'Azoxystrobin': 11, 'Trifloxystrobin': 11, 'Pyraclostrobin': 11,             // QoIs
    'Metalaxyl': 4,
  };

  // Heatwave thresholds for South Punjab (Taunsa Sharif)
  const CLIMATE_THRESHOLDS = {
    heatwave:        40,   // °C — crop stress begins
    extremeHeat:     44,   // °C — Loo wind risk, spray prohibited
    frostRisk:       4,    // °C — wheat frost damage window
    highHumidity:    80,   // % — fungal risk threshold
    lowHumidity:     45,   // % — sucking pest risk threshold
    windNoSpray:     20,   // km/h — do not spray
    heavyRain7d:     30,   // mm — waterlogging risk on clay
    droughtInterval: 7,    // days without irrigation = drought stress flag
  };

  // Rice-specific saline water risk — reads from FARM_SETTINGS (configurable in Settings page)
  function getSalineBlendMode() {
    if (typeof FARM_SETTINGS !== 'undefined') return FARM_SETTINGS.get('salineWaterMode') || false;
    return false;
  }

  // ──────────────────────────────────────────────────────────────
  // INTERNAL STATE
  // ──────────────────────────────────────────────────────────────
  let _computed = null;
  let _lastWx   = null; // Reference to last weather snapshot

  // ──────────────────────────────────────────────────────────────
  // UTILITY FUNCTIONS
  // ──────────────────────────────────────────────────────────────

  function today() { return todayStr(); }

  function daysBetween(d1, d2) {
    // Returns d2 - d1 in days (positive = d2 is after d1)
    const t1 = new Date(d1 + 'T00:00:00').getTime();
    const t2 = new Date(d2 + 'T00:00:00').getTime();
    if (!isFinite(t1) || !isFinite(t2)) return null;
    return Math.round((t2 - t1) / 86400000);
  }

  function addDays(dateStr, n) {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() + n);
    return localDateStr(d);
  }

  function fmtShort(dateStr) {
    if (!dateStr) return '—';
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-PK', { day: 'numeric', month: 'short' });
  }

  function isDateInRange(dateStr, start, end) {
    const d = dateStr ? new Date(dateStr + 'T00:00:00').getTime() : null;
    const s = start ? new Date(start + 'T00:00:00').getTime() : null;
    const e = end   ? new Date(end   + 'T00:00:00').getTime() : null;
    if (!d) return false;
    if (s && d < s) return false;
    if (e && d > e) return false;
    return true;
  }

  function parseChemical(note) {
    // Extract chemical name from spray activity note
    if (!note) return null;
    const known = Object.keys(IRAC_GROUPS).concat(Object.keys(FRAC_GROUPS));
    const lower = note.toLowerCase();
    return known.find(c => lower.includes(c.toLowerCase())) || null;
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 1 — CYCLE STAGE COMPUTATION
  // For each active/planned cycle, compute:
  //   - current stage label
  //   - days since sow
  //   - days to harvest
  //   - stage timeline (all stages with absolute dates)
  //   - whether stage is delayed vs plan
  // ──────────────────────────────────────────────────────────────
  function computeCycleStages(cycle) {
    const sowDate    = cycle.start;
    const harvestPlan= cycle.harvest;
    const crop       = cycle.crop;
    const stages     = STAGE_TEMPLATES[crop] || STAGE_TEMPLATES['Mung Bean'];
    const tod        = today();

    if (!sowDate) {
      return { currentStage: 'Not sown', daysSinceSow: null, daysToHarvest: null, stages: [], stageProgress: 0 };
    }

    const daysSinceSow   = daysBetween(sowDate, tod);
    const daysToHarvest  = harvestPlan ? daysBetween(tod, harvestPlan) : null;
    const totalDays      = harvestPlan ? daysBetween(sowDate, harvestPlan) : (stages[stages.length-1]?.end || 90);

    // Map stages to absolute dates based on actual sowing date
    const stageTimeline = stages.map(s => ({
      label:       s.label,
      icon:        s.icon,
      color:       s.color,
      startDate:   addDays(sowDate, s.start),
      endDate:     addDays(sowDate, s.end),
      startDay:    s.start,
      endDay:      s.end,
      isActive:    daysSinceSow !== null && daysSinceSow >= s.start && daysSinceSow < s.end,
      isPast:      daysSinceSow !== null && daysSinceSow >= s.end,
      isFuture:    daysSinceSow !== null && daysSinceSow < s.start,
    }));

    // Current stage
    const activeStage = stageTimeline.find(s => s.isActive);
    const currentStage = activeStage
      ? activeStage.label
      : (daysSinceSow !== null && daysSinceSow >= totalDays ? 'Mature / Ready' : 'Pre-sowing');

    const stageProgress = totalDays > 0 && daysSinceSow !== null
      ? Math.min(100, Math.max(0, Math.round((daysSinceSow / totalDays) * 100)))
      : 0;

    return {
      currentStage,
      daysSinceSow,
      daysToHarvest,
      stageTimeline,
      stageProgress,
      activeStage,
      totalDays,
    };
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 2 — IRRIGATION CALENDAR ENGINE
  // Computes next irrigation date for each cycle based on:
  //   - last actual irrigation (from ledger)
  //   - rainfall correction (from wx cache)
  //   - current stage interval
  //   - clay soil correction (+1 day interval — better water holding)
  //   - saline blending reminder (rice crops with high-EC tubewell)
  // ──────────────────────────────────────────────────────────────
  function computeIrrigationSchedule(cycle, stageData, wxSnapshot) {
    const crop = cycle.crop;
    const intervals = IRR_INTERVALS[crop] || IRR_INTERVALS['Mung Bean'];
    const cycleFieldIds = typeof afmFieldIdsFor === 'function' ? afmFieldIdsFor(cycle) : [];
    const cycleCropId = typeof afmCropIdFor === 'function' ? afmCropIdFor(cycle) : '';

    // Determine current stage interval
    const stageName = stageData.currentStage;
    const interval  = intervals[stageName] || intervals['default'] || 12;

    // Find last irrigation from ledger
    const lastIrrActivity = (typeof S !== 'undefined' ? S.activities : [])
      .filter(a => a.type === 'Irrigation' &&
        (cycleFieldIds.length && typeof afmFieldIdsFor === 'function'
          ? afmFieldIdsFor(a).some(id => cycleFieldIds.includes(id))
          : (a.fields || []).some(fn => (cycle.fields || []).includes(fn))) &&
        (cycleCropId && typeof afmCropIdFor === 'function'
          ? (!afmCropIdFor(a) || afmCropIdFor(a) === cycleCropId)
          : (a.crop === cycle.crop || !a.crop)))
      .sort((a, b) => b.date.localeCompare(a.date))[0];

    const lastIrrDate = lastIrrActivity?.date || cycle.start || today();
    const daysSinceIrr = daysBetween(lastIrrDate, today());

    // Rainfall correction — if >10mm rain in last 7 days, push irrigation by 3 days
    let rainAdjust = 0;
    if (wxSnapshot && wxSnapshot._rain7d > 10) rainAdjust = 3;
    if (wxSnapshot && wxSnapshot._rain7d > 25) rainAdjust = 6; // heavy rain

    // Clay soil correction
    const fieldData = (typeof S !== 'undefined' ? S.fields : [])
      .filter(f => cycleFieldIds.length ? cycleFieldIds.includes(String(f.id)) : (cycle.fields || []).includes(f.name));
    const hasClayField = fieldData.some(f => f.soil === 'clay');
    const clayAdjust   = hasClayField ? 1 : 0;

    const adjustedInterval = interval + rainAdjust + clayAdjust;
    const nextIrrDate = addDays(lastIrrDate, adjustedInterval);
    const daysUntilIrr = daysBetween(today(), nextIrrDate);

    // Saline blending warning for rice
    const salineBlendAlert = crop === 'Rice' && getSalineBlendMode();

    // Drought stress flag
    const isDroughtStressed = daysSinceIrr !== null &&
      daysSinceIrr > adjustedInterval + CLIMATE_THRESHOLDS.droughtInterval;

    return {
      lastIrrDate,
      daysSinceIrr,
      interval: adjustedInterval,
      rainAdjust,
      nextIrrDate,
      daysUntilIrr,
      isDroughtStressed,
      salineBlendAlert,
      alertLevel: daysUntilIrr !== null
        ? (daysUntilIrr < 0 ? 'OVERDUE' : daysUntilIrr <= 1 ? 'DUE_TODAY' : daysUntilIrr <= 3 ? 'DUE_SOON' : 'OK')
        : 'UNKNOWN',
    };
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 3 — FERTILIZER CALENDAR ENGINE
  // Propagates fertilizer schedule from actual sow date.
  // Checks ledger for already-applied fertilizers.
  // Returns pending fertilizer events sorted by urgency.
  // ──────────────────────────────────────────────────────────────
  function computeFertSchedule(cycle) {
    const crop     = cycle.crop;
    const sowDate  = cycle.start;
    if (!sowDate) return [];

    const template  = FERT_TIMELINE[crop] || [];
    const activities = typeof S !== 'undefined' ? S.activities : [];
    const tod        = today();

    return template.map(f => {
      const targetDate = addDays(sowDate, f.day);
      const daysUntil  = daysBetween(tod, targetDate);
      const windowDays = 7; // ±7 day match window

      // Check if already applied (ledger match)
      const alreadyApplied = activities.some(a =>
        a.type === 'Fertilizer' &&
        Math.abs(daysBetween(targetDate, a.date)) <= windowDays &&
        (typeof afmFieldIdsFor === 'function' && afmFieldIdsFor(cycle).length
          ? afmFieldIdsFor(a).some(id => afmFieldIdsFor(cycle).includes(id))
          : (a.fields || []).some(fn => (cycle.fields || []).includes(fn))) &&
        (typeof afmCropIdFor === 'function' && afmCropIdFor(cycle)
          ? (!afmCropIdFor(a) || afmCropIdFor(a) === afmCropIdFor(cycle))
          : (a.crop === cycle.crop || !a.crop))
      );

      return {
        cycleId:       cycle.id,
        cropName:      crop,
        fields:        cycle.fields,
        item:          f.item,
        category:      f.category,
        critical:      f.critical,
        targetDate,
        daysUntil,
        alreadyApplied,
        urgency: alreadyApplied ? 'DONE'
          : daysUntil < -3      ? 'OVERDUE'
          : daysUntil <= 2      ? 'DUE_NOW'
          : daysUntil <= 7      ? 'DUE_SOON'
          : 'UPCOMING',
      };
    }).filter(f => !f.alreadyApplied && f.urgency !== 'DONE');
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 4 — RESISTANCE MEMORY ENGINE
  // Scans spray ledger entries, builds per-field per-crop
  // chemistry history, flags overused MoA groups.
  // ──────────────────────────────────────────────────────────────
  function computeResistanceMemory() {
    const activities = typeof S !== 'undefined' ? S.activities : [];
    const sprayActs  = activities.filter(a => a.type === 'Spray' && a.date);

    const memory = {}; // fieldName → crop → { irac: {group: count}, frac: {group: count}, chemicals: [...], lastSprayDate }

    sprayActs.forEach(a => {
      const chem   = parseChemical(a.note);
      const iracGrp= chem ? IRAC_GROUPS[chem] : null;
      const fracGrp= chem ? FRAC_GROUPS[chem] : null;

      (a.fields || []).forEach(fn => {
        if (!memory[fn]) memory[fn] = {};
        const crop = a.crop || 'Unknown';
        if (!memory[fn][crop]) memory[fn][crop] = { irac: {}, frac: {}, chemicals: [], lastSprayDate: null, sprayCount: 0 };

        const rec = memory[fn][crop];
        if (iracGrp) rec.irac[iracGrp] = (rec.irac[iracGrp] || 0) + 1;
        if (fracGrp) rec.frac[fracGrp] = (rec.frac[fracGrp] || 0) + 1;
        if (chem && !rec.chemicals.includes(chem)) rec.chemicals.push(chem);
        rec.sprayCount++;
        if (!rec.lastSprayDate || a.date > rec.lastSprayDate) rec.lastSprayDate = a.date;
      });
    });

    // Build warnings
    const warnings = [];
    Object.entries(memory).forEach(([field, crops]) => {
      Object.entries(crops).forEach(([crop, rec]) => {
        Object.entries(rec.irac).forEach(([grp, count]) => {
          if (count >= 3) {
            warnings.push({
              field, crop, type: 'IRAC',
              group: grp, count,
              message: `Group ${grp} insecticide used ${count}× on ${field} (${crop}). Rotate MoA now.`,
              severity: count >= 4 ? 'HIGH' : 'MEDIUM',
            });
          }
        });
        Object.entries(rec.frac).forEach(([grp, count]) => {
          if (count >= 3) {
            warnings.push({
              field, crop, type: 'FRAC',
              group: grp, count,
              message: `FRAC Group ${grp} fungicide used ${count}× on ${field} (${crop}). Risk of resistance.`,
              severity: count >= 4 ? 'HIGH' : 'MEDIUM',
            });
          }
        });
      });
    });

    return { memory, warnings };
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 5 — PHI WINDOW ENGINE
  // Checks upcoming harvests against last spray dates.
  // Flags if harvest is within PHI window of a chemical.
  // ──────────────────────────────────────────────────────────────
  function computePHIAlerts(cycles) {
    const activities = typeof S !== 'undefined' ? S.activities : [];
    const alerts     = [];
    const tod        = today();

    cycles.forEach(cycle => {
      if (!cycle.harvest || cycle.status === 'completed') return;
      const daysToHarvest = daysBetween(tod, cycle.harvest);
      if (daysToHarvest === null || daysToHarvest > 45) return;

      // Get last spray for this cycle's fields
      const sprays = activities
        .filter(a => a.type === 'Spray' && (a.fields || []).some(fn => (cycle.fields || []).includes(fn)))
        .sort((a, b) => b.date.localeCompare(a.date));

      sprays.forEach(spray => {
        const chem = parseChemical(spray.note);
        if (!chem) return;
        const phi = PHI_DAYS[chem];
        if (!phi) return;
        const daysSinceSpray = daysBetween(spray.date, tod);
        if (daysSinceSpray === null) return;
        const remainingPHI   = phi - daysSinceSpray;
        if (remainingPHI > 0 && daysToHarvest <= phi) {
          alerts.push({
            cycleId:      cycle.id,
            crop:         cycle.crop,
            fields:       cycle.fields,
            chemical:     chem,
            phi,
            sprayDate:    spray.date,
            harvestDate:  cycle.harvest,
            daysToHarvest,
            remainingPHI,
            severity:     remainingPHI > 7 ? 'HIGH' : 'MEDIUM',
            message:      `⚠️ PHI Alert: ${chem} (PHI ${phi}d) — ${remainingPHI}d remaining. ${cycle.crop} harvest in ${daysToHarvest}d.`,
          });
        }
      });
    });

    return alerts;
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 6 — CLIMATE RISK ENGINE
  // Evaluates current weather against crop vulnerabilities.
  // Returns climate action items.
  // ──────────────────────────────────────────────────────────────
  function computeClimateAlerts(wxSnapshot, cycles) {
    if (!wxSnapshot) return [];
    const alerts = [];
    const temp   = wxSnapshot.temperature_2m;
    const humid  = wxSnapshot.relative_humidity_2m;
    const wind   = wxSnapshot.wind_speed_10m;
    const rain7d = wxSnapshot._rain7d || 0;

    // Global climate events
    if (temp >= CLIMATE_THRESHOLDS.extremeHeat) {
      alerts.push({
        type: 'EXTREME_HEAT', severity: 'HIGH',
        message: `🔥 Extreme heat ${Math.round(temp)}°C — Loo wind risk. Do NOT spray any chemical today. Emergency irrigation required on all crops.`,
        actionRequired: true,
      });
    } else if (temp >= CLIMATE_THRESHOLDS.heatwave) {
      alerts.push({
        type: 'HEATWAVE', severity: 'MEDIUM',
        message: `☀️ Heatwave ${Math.round(temp)}°C — Spray early morning only (before 9 AM). Increase irrigation frequency. Monitor cotton bolls for dropping.`,
        actionRequired: true,
      });
    }

    if (wind >= CLIMATE_THRESHOLDS.windNoSpray) {
      alerts.push({
        type: 'HIGH_WIND', severity: 'MEDIUM',
        message: `💨 Strong wind ${Math.round(wind)} km/h — Do not spray today. Pesticide drift risk. Reschedule to morning calm.`,
        actionRequired: true,
      });
    }

    if (humid >= CLIMATE_THRESHOLDS.highHumidity) {
      alerts.push({
        type: 'HIGH_HUMIDITY', severity: 'MEDIUM',
        message: `💧 High humidity ${Math.round(humid)}% — Fungal disease risk elevated. Scout for rust, blight, mould. Preventive fungicide window open.`,
        actionRequired: false,
      });
    }

    if (humid <= CLIMATE_THRESHOLDS.lowHumidity) {
      alerts.push({
        type: 'LOW_HUMIDITY', severity: 'MEDIUM',
        message: `🏜️ Low humidity ${Math.round(humid)}% — Sucking pest risk (whitefly, jassid, aphid) elevated. Scout all fields within 24h.`,
        actionRequired: false,
      });
    }

    if (rain7d >= CLIMATE_THRESHOLDS.heavyRain7d) {
      alerts.push({
        type: 'WATERLOGGING', severity: 'HIGH',
        message: `🌧️ ${Math.round(rain7d)}mm rain in 7 days — Waterlogging risk on clay fields (Dhori especially). Check drainage. Delay irrigation. Root rot risk active.`,
        actionRequired: true,
      });
    }

    // Frost risk for wheat (Rabi season)
    const riceOrWheatCycles = cycles.filter(c =>
      (c.crop === 'Wheat' || c.crop === 'Rice') && c.status !== 'completed'
    );
    if (temp <= CLIMATE_THRESHOLDS.frostRisk && riceOrWheatCycles.length > 0) {
      alerts.push({
        type: 'FROST_RISK', severity: 'HIGH',
        message: `❄️ Frost risk ${Math.round(temp)}°C — Delay urea application on wheat. Irrigate fields before forecasted frost (irrigation raises soil temp). Monitor jointing wheat.`,
        actionRequired: true,
      });
    }

    return alerts;
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 7 — UNIFIED DAILY OPERATIONS TIMELINE
  // Merges all calendar streams into a single sorted daily feed.
  // Covers: irrigation, fertilizer, pest scouting, climate alerts,
  // crop stage transitions, harvest windows, PHI windows.
  // ──────────────────────────────────────────────────────────────
  function buildDailyTimeline(cycleComputations, wxAlerts, phiAlerts, resistanceData) {
    const events  = [];
    const tod     = today();

    cycleComputations.forEach(cc => {
      const cycle = cc.cycle;

      // Irrigation events
      const irr = cc.irrigation;
      if (irr && irr.alertLevel !== 'OK' && irr.alertLevel !== 'UNKNOWN') {
        const label = irr.alertLevel === 'OVERDUE' ? '🚨 Irrigation OVERDUE'
          : irr.alertLevel === 'DUE_TODAY' ? '💧 Irrigation Due Today'
          : '💧 Irrigation Due Soon';
        events.push({
          date:     irr.nextIrrDate,
          dateSort: irr.nextIrrDate,
          type:     'IRRIGATION',
          severity: irr.alertLevel === 'OVERDUE' ? 'HIGH' : irr.alertLevel === 'DUE_TODAY' ? 'HIGH' : 'MEDIUM',
          cycle:    cycle.id,
          crop:     cycle.crop,
          fields:   cycle.fields,
          title:    label,
          detail:   `${cycle.crop} on ${cycle.fields.join(', ')} — Last: ${fmtShort(irr.lastIrrDate)} (${irr.daysSinceIrr}d ago). Interval: ${irr.interval}d${irr.rainAdjust ? ' (rain-adjusted +' + irr.rainAdjust + 'd)' : ''}.`,
          salineAlert: irr.salineBlendAlert ? '⚠️ Blend tubewell water — EC 3.6 dS/m. Rice sensitive above 2.0 dS/m.' : null,
        });
      }

      // Fertilizer events (pending only)
      cc.fertSchedule.forEach(f => {
        if (f.urgency === 'OVERDUE' || f.urgency === 'DUE_NOW' || f.urgency === 'DUE_SOON') {
          events.push({
            date:     f.targetDate,
            dateSort: f.targetDate,
            type:     'FERTILIZER',
            severity: f.urgency === 'OVERDUE' ? 'HIGH' : f.urgency === 'DUE_NOW' ? 'HIGH' : 'MEDIUM',
            cycle:    cycle.id,
            crop:     cycle.crop,
            fields:   cycle.fields,
            title:    (f.urgency === 'OVERDUE' ? '🚨 Overdue: ' : f.urgency === 'DUE_NOW' ? '🌿 Apply Now: ' : '📅 Upcoming: ') + f.item,
            detail:   `${f.category} — ${cycle.crop} on ${cycle.fields.join(', ')}. Target: ${fmtShort(f.targetDate)} (${f.daysUntil < 0 ? Math.abs(f.daysUntil) + 'd overdue' : f.daysUntil + 'd away'}).`,
          });
        }
      });

      // Stage transitions
      const stages = cc.stages;
      if (stages.stageTimeline) {
        stages.stageTimeline.forEach(s => {
          const daysToStage = daysBetween(tod, s.startDate);
          if (daysToStage !== null && daysToStage >= 0 && daysToStage <= 5) {
            events.push({
              date:     s.startDate,
              dateSort: s.startDate,
              type:     'STAGE_TRANSITION',
              severity: 'INFO',
              cycle:    cycle.id,
              crop:     cycle.crop,
              fields:   cycle.fields,
              title:    `${s.icon} Stage: ${s.label} begins in ${daysToStage}d`,
              detail:   `${cycle.crop} on ${cycle.fields.join(', ')} enters ${s.label} on ${fmtShort(s.startDate)}.`,
            });
          }
        });
      }

      // Harvest window alert
      const stageDat = cc.stages;
      if (stageDat.daysToHarvest !== null) {
        if (stageDat.daysToHarvest <= 14 && stageDat.daysToHarvest > 0) {
          events.push({
            date:     cycle.harvest,
            dateSort: cycle.harvest,
            type:     'HARVEST_WINDOW',
            severity: stageDat.daysToHarvest <= 5 ? 'HIGH' : 'MEDIUM',
            cycle:    cycle.id,
            crop:     cycle.crop,
            fields:   cycle.fields,
            title:    `🌾 Harvest in ${stageDat.daysToHarvest}d`,
            detail:   `${cycle.crop} on ${cycle.fields.join(', ')} — plan labor, machinery, and storage now.`,
          });
        }
        if (stageDat.daysToHarvest < 0) {
          events.push({
            date:     tod,
            dateSort: tod,
            type:     'HARVEST_OVERDUE',
            severity: 'HIGH',
            cycle:    cycle.id,
            crop:     cycle.crop,
            fields:   cycle.fields,
            title:    `🚨 Harvest Overdue by ${Math.abs(stageDat.daysToHarvest)}d`,
            detail:   `${cycle.crop} on ${cycle.fields.join(', ')} — planned harvest was ${fmtShort(cycle.harvest)}. Act now.`,
          });
        }
      }
    });

    // PHI alerts
    phiAlerts.forEach(p => {
      events.push({
        date:     tod,
        dateSort: tod,
        type:     'PHI_ALERT',
        severity: p.severity,
        cycle:    p.cycleId,
        crop:     p.crop,
        fields:   p.fields,
        title:    `⚠️ PHI: ${p.chemical} — ${p.remainingPHI}d remaining`,
        detail:   p.message,
      });
    });

    // Climate alerts (pinned to today)
    wxAlerts.forEach(w => {
      events.push({
        date:     tod,
        dateSort: tod,
        type:     'CLIMATE',
        severity: w.severity,
        crop:     null,
        fields:   [],
        title:    w.message.split(' — ')[0] || w.message.substring(0, 50),
        detail:   w.message,
        actionRequired: w.actionRequired,
      });
    });

    // Resistance warnings (max 2 to avoid noise)
    resistanceData.warnings.slice(0, 2).forEach(w => {
      events.push({
        date:     tod,
        dateSort: tod,
        type:     'RESISTANCE',
        severity: w.severity,
        crop:     w.crop,
        fields:   [w.field],
        title:    `🔄 Resistance Risk: IRAC Group ${w.group}`,
        detail:   w.message,
      });
    });

    // Sort: overdue/today first, then by date, then by severity
    const severityOrder = { HIGH: 0, MEDIUM: 1, INFO: 2 };
    events.sort((a, b) => {
      const aToday = a.dateSort <= tod ? 0 : 1;
      const bToday = b.dateSort <= tod ? 0 : 1;
      if (aToday !== bToday) return aToday - bToday;
      if (a.dateSort !== b.dateSort) return a.dateSort.localeCompare(b.dateSort);
      return (severityOrder[a.severity] || 2) - (severityOrder[b.severity] || 2);
    });

    return events;
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 8 — HARVEST FORECAST ENGINE
  // Computes likely harvest date adjusted for:
  //   - actual sow date (vs planned)
  //   - climate stress delays
  //   - current growth stage vs theoretical
  // ──────────────────────────────────────────────────────────────
  function computeHarvestForecast(cycle, stageData, wxSnapshot) {
    if (!cycle.start) return null;
    const crop      = cycle.crop;
    const stages    = STAGE_TEMPLATES[crop] || [];
    const harvestSt = stages.find(s => s.label === 'Harvest');
    if (!harvestSt) return null;

    const baseHarvestDate = addDays(cycle.start, harvestSt.start);

    // Climate stress adjustments
    let delayDays = 0;
    if (wxSnapshot) {
      const temp = wxSnapshot.temperature_2m;
      if (temp >= CLIMATE_THRESHOLDS.heatwave && (crop === 'Wheat' || crop === 'Canola')) {
        delayDays -= 3; // Heat accelerates grain fill and maturity in wheat
      }
      if (temp <= 15 && crop === 'Rice') {
        delayDays += 5; // Cool temps delay rice maturity
      }
    }

    const forecastDate = addDays(baseHarvestDate, delayDays);
    const plannedDate  = cycle.harvest;
    const daysVariance = plannedDate ? daysBetween(plannedDate, forecastDate) : null;

    return {
      baseHarvestDate,
      forecastDate,
      plannedDate,
      daysVariance,
      climateDelay: delayDays,
      isEarlier:    daysVariance !== null && daysVariance < -3,
      isLater:      daysVariance !== null && daysVariance > 3,
    };
  }

  // ──────────────────────────────────────────────────────────────
  // STEP 9 — MULTI-CALENDAR DATA
  // Returns structured data for the multi-calendar view.
  // Each calendar stream is a sorted list of dated events.
  // ──────────────────────────────────────────────────────────────
  function buildMultiCalendarData(cycleComputations) {
    const irrigationCal  = [];
    const fertilizerCal  = [];
    const stageCal       = [];
    const harvestCal     = [];

    cycleComputations.forEach(cc => {
      const cycle = cc.cycle;

      // Irrigation calendar
      const irr = cc.irrigation;
      if (irr) {
        // Project next 3 irrigation events
        let projDate = irr.nextIrrDate;
        for (let i = 0; i < 3; i++) {
          irrigationCal.push({
            date:   projDate,
            cycle:  cycle.id,
            crop:   cycle.crop,
            fields: cycle.fields,
            label:  `💧 ${cycle.crop} irrigation (${cycle.fields.join(', ')})`,
            detail: `Interval: ${irr.interval}d${irr.rainAdjust ? ' (rain-adjusted)' : ''}`,
            color:  '#1565c0',
            isProjected: i > 0,
          });
          projDate = addDays(projDate, irr.interval);
        }
      }

      // Fertilizer calendar
      cc.fertSchedule.forEach(f => {
        fertilizerCal.push({
          date:   f.targetDate,
          cycle:  cycle.id,
          crop:   cycle.crop,
          fields: cycle.fields,
          label:  `🌿 ${f.item}`,
          detail: f.category,
          color:  f.critical ? '#2e7d32' : '#6a1b9a',
          critical: f.critical,
          urgency:  f.urgency,
        });
      });

      // Stage calendar
      if (cc.stages.stageTimeline) {
        cc.stages.stageTimeline.filter(s => !s.isPast).forEach(s => {
          stageCal.push({
            date:   s.startDate,
            cycle:  cycle.id,
            crop:   cycle.crop,
            fields: cycle.fields,
            label:  `${s.icon} ${cycle.crop}: ${s.label}`,
            detail: `${fmtShort(s.startDate)} → ${fmtShort(s.endDate)}`,
            color:  s.color,
            endDate: s.endDate,
          });
        });
      }

      // Harvest calendar
      if (cycle.harvest && cycle.status !== 'completed') {
        harvestCal.push({
          date:   cycle.harvest,
          cycle:  cycle.id,
          crop:   cycle.crop,
          fields: cycle.fields,
          label:  `🌾 Harvest: ${cycle.crop}`,
          detail: `${cycle.fields.join(', ')}`,
          color:  '#1b5e20',
        });
      }
    });

    // Sort each calendar
    const byDate = (a, b) => a.date.localeCompare(b.date);
    irrigationCal.sort(byDate);
    fertilizerCal.sort(byDate);
    stageCal.sort(byDate);
    harvestCal.sort(byDate);

    return { irrigationCal, fertilizerCal, stageCal, harvestCal };
  }

  // ──────────────────────────────────────────────────────────────
  // MAIN RECOMPUTE — Called after every save()
  // ──────────────────────────────────────────────────────────────
  function recompute() {
    if (typeof S === 'undefined') return;

    // Get weather snapshot if available
    const wxSnapshot = (typeof _wxCache !== 'undefined' && _wxCache?.current)
      ? _wxCache.current
      : null;

    // Process all non-completed cycles
    const activeCycles = (S.cycles || []).filter(c => c.status !== 'completed');

    const cycleComputations = activeCycles.map(cycle => {
      const stageData = computeCycleStages(cycle);
      const irrigation = computeIrrigationSchedule(cycle, stageData, wxSnapshot);
      const fertSchedule = computeFertSchedule(cycle);
      const harvestForecast = computeHarvestForecast(cycle, stageData, wxSnapshot);

      return { cycle, stages: stageData, irrigation, fertSchedule, harvestForecast };
    });

    const climateAlerts  = computeClimateAlerts(wxSnapshot, activeCycles);
    const phiAlerts      = computePHIAlerts(S.cycles || []);
    const resistanceData = computeResistanceMemory();
    const dailyTimeline  = buildDailyTimeline(cycleComputations, climateAlerts, phiAlerts, resistanceData);
    const multiCalendar  = buildMultiCalendarData(cycleComputations);

    _computed = {
      timestamp:        Date.now(),
      cycleComputations,
      climateAlerts,
      phiAlerts,
      resistanceData,
      dailyTimeline,
      multiCalendar,
      activeCycleCount: activeCycles.length,
      urgentCount:      dailyTimeline.filter(e => e.severity === 'HIGH').length,
    };

    return _computed;
  }

  // Public getter
  function getState() {
    if (!_computed) recompute();
    return _computed;
  }

  // Called when weather refreshes
  function onWeatherUpdate() {
    recompute();
    // Re-render engine page if active
    if (document.getElementById('page-engine')?.classList.contains('active')) {
      renderEnginePage();
    }
    // Update dash engine strip
    renderEngineDashStrip();
  }

  // ──────────────────────────────────────────────────────────────
  // UI RENDERERS
  // ──────────────────────────────────────────────────────────────

  const SEVERITY_STYLE = {
    HIGH:   { bg: 'var(--rl)',  border: 'var(--rd)',  text: 'var(--rd)',   dot: '#c0392b' },
    MEDIUM: { bg: 'var(--al)', border: '#d4a017',    text: '#856404',     dot: '#d4a017' },
    INFO:   { bg: 'var(--bll)',border: '#1565c0',    text: 'var(--bl)',   dot: '#1565c0' },
  };

  const TYPE_ICON = {
    IRRIGATION:       '💧',
    FERTILIZER:       '🌿',
    STAGE_TRANSITION: '📍',
    HARVEST_WINDOW:   '🌾',
    HARVEST_OVERDUE:  '🚨',
    PHI_ALERT:        '⚠️',
    CLIMATE:          '🌦️',
    RESISTANCE:       '🔄',
  };

  function renderEngineDashStrip() {
    const el = document.getElementById('engine-dash-strip');
    if (!el) return;
    const state = getState();
    if (!state || !state.dailyTimeline.length) {
      el.innerHTML = '<div style="font-size:12px;color:var(--g4);padding:8px 0">✅ No urgent actions. All systems nominal.</div>';
      return;
    }

    const urgent   = state.dailyTimeline.filter(e => e.severity === 'HIGH').slice(0, 3);
    const upcoming = state.dailyTimeline.filter(e => e.severity !== 'HIGH').slice(0, 2);
    const shown    = [...urgent, ...upcoming].slice(0, 4);

    el.innerHTML = shown.map(ev => {
      const st = SEVERITY_STYLE[ev.severity] || SEVERITY_STYLE.INFO;
      return `<div style="background:${st.bg};border-left:3px solid ${st.border};border-radius:8px;padding:8px 10px;margin-bottom:6px;cursor:pointer" onclick="showPage('engine')">
        <div style="font-size:12px;font-weight:700;color:${st.text}">${TYPE_ICON[ev.type] || '•'} ${ev.title}</div>
        <div style="font-size:10px;color:var(--g4);margin-top:2px;line-height:1.4">${ev.detail.substring(0, 80)}${ev.detail.length > 80 ? '…' : ''}</div>
        ${ev.salineAlert ? `<div style="font-size:10px;color:var(--rd);margin-top:3px;font-weight:600">${ev.salineAlert}</div>` : ''}
      </div>`;
    }).join('');

    if (state.dailyTimeline.length > shown.length) {
      el.innerHTML += `<div style="text-align:center;padding:4px;font-size:11px;color:var(--gl);cursor:pointer;font-weight:600" onclick="showPage('engine')">+ ${state.dailyTimeline.length - shown.length} more actions →</div>`;
    }
  }

  function renderEnginePage() {
    const el = document.getElementById('engine-page-content');
    if (!el) return;

    const state = getState();
    if (!state) {
      el.innerHTML = '<div style="padding:24px;text-align:center;color:var(--g4)">No active cycles. Add a crop cycle to activate farm intelligence.</div>';
      return;
    }

    const tabs = document.querySelectorAll('#engine-tabs .section-tab');
    const active = [...tabs].find(t => t.classList.contains('active'))?.dataset.tab || 'ops';

    if (active === 'ops') renderOpsTab(el, state);
    else if (active === 'calendars') renderCalendarsTab(el, state);
    else if (active === 'cycles') renderCycleStagesTab(el, state);
    else if (active === 'resistance') renderResistanceTab(el, state);
  }

  function renderOpsTab(el, state) {
    const timeline = state.dailyTimeline;
    if (!timeline.length) {
      el.innerHTML = '<div style="padding:40px 16px;text-align:center;color:var(--g4)"><div style="font-size:36px">✅</div><div style="font-size:14px;margin-top:8px;font-weight:600">All clear — no urgent operations.</div><div style="font-size:12px;margin-top:4px">Add active crop cycles and log field events to activate intelligence.</div></div>';
      return;
    }

    const tod = todayStr();
    const todayEvents = timeline.filter(e => e.dateSort <= tod);
    const upcomingEvents = timeline.filter(e => e.dateSort > tod);

    let html = '';

    if (todayEvents.length) {
      html += `<div style="font-size:11px;font-weight:700;color:var(--rd);text-transform:uppercase;letter-spacing:.6px;padding:12px 16px 6px">🔴 Today / Overdue</div>`;
      html += todayEvents.map(ev => renderTimelineCard(ev)).join('');
    }

    if (upcomingEvents.length) {
      html += `<div style="font-size:11px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.6px;padding:12px 16px 6px">📅 Upcoming</div>`;
      html += upcomingEvents.map(ev => renderTimelineCard(ev)).join('');
    }

    // Climate alerts section
    if (state.climateAlerts.length) {
      html += `<div style="font-size:11px;font-weight:700;color:var(--bl);text-transform:uppercase;letter-spacing:.6px;padding:12px 16px 6px">🌦️ Climate Intelligence</div>`;
      html += state.climateAlerts.map(a => {
        const st = SEVERITY_STYLE[a.severity] || SEVERITY_STYLE.MEDIUM;
        return `<div style="background:${st.bg};border-left:3px solid ${st.border};border-radius:10px;padding:11px 12px;margin:0 12px 7px">
          <div style="font-size:12px;font-weight:700;color:${st.text}">${a.message}</div>
        </div>`;
      }).join('');
    }

    el.innerHTML = html || '<div style="padding:20px;text-align:center;color:var(--g4)">No operations data.</div>';
  }

  function renderTimelineCard(ev) {
    const st = SEVERITY_STYLE[ev.severity] || SEVERITY_STYLE.INFO;
    const icon = TYPE_ICON[ev.type] || '•';
    const cropBadge = ev.crop ? `<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--gp);color:var(--gm);margin-left:4px">${ev.crop}</span>` : '';
    const fieldBadge = ev.fields?.length ? `<span style="font-size:10px;color:var(--g4)">${ev.fields.join(', ')}</span>` : '';

    return `<div style="background:${st.bg};border-left:3px solid ${st.border};border-radius:10px;padding:11px 12px;margin:0 12px 7px">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:6px">
        <div style="flex:1">
          <div style="font-size:12px;font-weight:700;color:${st.text}">${icon} ${ev.title}</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:3px">${cropBadge}${fieldBadge}</div>
          <div style="font-size:11px;color:var(--g7);margin-top:4px;line-height:1.5">${ev.detail}</div>
          ${ev.salineAlert ? `<div style="font-size:11px;color:var(--rd);margin-top:3px;font-weight:600">${ev.salineAlert}</div>` : ''}
        </div>
        <div style="font-size:9px;color:var(--g4);text-align:right;flex-shrink:0;margin-top:2px">${ev.date ? new Date(ev.date+'T00:00:00').toLocaleDateString('en-PK',{day:'numeric',month:'short'}) : 'Today'}</div>
      </div>
    </div>`;
  }

  function renderCalendarsTab(el, state) {
    const cal = state.multiCalendar;
    const sections = [
      { key: 'stageCal',      title: '📍 Crop Stage Timeline',   events: cal.stageCal,      color: '#388e3c' },
      { key: 'irrigationCal', title: '💧 Irrigation Calendar',   events: cal.irrigationCal,  color: '#1565c0' },
      { key: 'fertilizerCal', title: '🌿 Fertilizer Calendar',   events: cal.fertilizerCal,  color: '#2e7d32' },
      { key: 'harvestCal',    title: '🌾 Harvest Calendar',      events: cal.harvestCal,     color: '#1b5e20' },
    ];

    el.innerHTML = sections.map(s => {
      if (!s.events.length) return '';
      return `<div style="margin-bottom:6px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;padding:12px 16px 6px;color:var(--g4)">${s.title}</div>
        ${s.events.slice(0, 6).map(ev => {
          const isProjected = ev.isProjected;
          return `<div style="background:#fff;border-left:3px solid ${s.color};border-radius:8px;padding:9px 12px;margin:0 12px 5px;${isProjected ? 'opacity:0.65;' : ''}">
            <div style="display:flex;justify-content:space-between;align-items:flex-start">
              <div style="flex:1">
                <div style="font-size:12px;font-weight:700;color:var(--g7)">${ev.label}${isProjected ? ' <span style="font-size:9px;color:var(--g4)">(forecast)</span>' : ''}</div>
                <div style="font-size:10px;color:var(--g4);margin-top:2px">${ev.detail}</div>
                ${ev.fields?.length ? `<div style="font-size:10px;color:var(--gl);margin-top:2px">${ev.fields.join(', ')}</div>` : ''}
              </div>
              <div style="font-size:11px;font-weight:600;color:${s.color};text-align:right;flex-shrink:0;margin-left:8px">${ev.date ? new Date(ev.date+'T00:00:00').toLocaleDateString('en-PK',{day:'numeric',month:'short'}) : ''}</div>
            </div>
          </div>`;
        }).join('')}
        ${s.events.length > 6 ? `<div style="font-size:11px;color:var(--g4);text-align:center;padding:4px 0">+ ${s.events.length - 6} more events</div>` : ''}
      </div>`;
    }).join('');

    if (!el.innerHTML.trim()) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)">No calendar events. Add active crop cycles.</div>';
    }
  }

  function renderCycleStagesTab(el, state) {
    if (!state.cycleComputations.length) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)">No active cycles.</div>';
      return;
    }

    el.innerHTML = state.cycleComputations.map(cc => {
      const cycle = cc.cycle;
      const s     = cc.stages;
      const irr   = cc.irrigation;
      const hf    = cc.harvestForecast;

      const irrColor = irr?.alertLevel === 'OVERDUE' ? 'var(--rd)'
        : irr?.alertLevel === 'DUE_TODAY' ? 'var(--rd)'
        : irr?.alertLevel === 'DUE_SOON' ? '#856404' : 'var(--gm)';

      // Stage progress bar
      const progressBar = `<div style="background:var(--g2);border-radius:3px;height:6px;margin:8px 0 4px;overflow:hidden">
        <div style="height:100%;background:var(--gl);border-radius:3px;width:${s.stageProgress}%"></div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:9px;color:var(--g4)">
        <span>Sown ${s.daysSinceSow !== null ? s.daysSinceSow + 'd ago' : '—'}</span>
        <span>${s.stageProgress}%</span>
        <span>${s.daysToHarvest !== null ? s.daysToHarvest + 'd to harvest' : '—'}</span>
      </div>`;

      const harvestNote = hf ? (
        hf.isLater ? `<div style="font-size:10px;color:#856404;margin-top:4px">⚠️ Harvest may be ${Math.abs(hf.daysVariance)}d later than planned (climate adjustment).</div>`
        : hf.isEarlier ? `<div style="font-size:10px;color:var(--gm);margin-top:4px">✅ Harvest may be ${Math.abs(hf.daysVariance)}d earlier than planned.</div>`
        : ''
      ) : '';

      const irrNote = irr ? `<div style="font-size:11px;margin-top:8px;padding:6px 8px;background:var(--bll);border-radius:7px;color:${irrColor}">
        💧 Next irrigation: ${irr.daysUntilIrr !== null ? (irr.daysUntilIrr <= 0 ? 'OVERDUE' : 'in ' + irr.daysUntilIrr + 'd') : '—'} (${irr.nextIrrDate ? new Date(irr.nextIrrDate+'T00:00:00').toLocaleDateString('en-PK',{day:'numeric',month:'short'}) : '—'})
        ${irr.salineBlendAlert ? '<br><span style="color:var(--rd)">⚠️ Blend tubewell water for rice.</span>' : ''}
      </div>` : '';

      const upcomingFerts = cc.fertSchedule
        .filter(f => f.urgency !== 'UPCOMING' || f.daysUntil <= 14)
        .slice(0, 2);
      const fertNote = upcomingFerts.length ? `<div style="font-size:11px;margin-top:6px;color:var(--gm)">${upcomingFerts.map(f => `🌿 ${f.item} (${f.daysUntil <= 0 ? 'OVERDUE' : 'in ' + f.daysUntil + 'd'})`).join('<br>')}</div>` : '';

      return `<div class="card" style="margin:0 12px 10px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <div>
            <div style="font-size:15px;font-weight:700">${cycle.emoji || '🌱'} ${cycle.crop}</div>
            <div style="font-size:11px;color:var(--g4)">${cycle.fields.join(', ')}</div>
          </div>
          <div style="text-align:right">
            <div style="font-size:12px;font-weight:700;color:var(--bl)">${s.currentStage}</div>
            <div style="font-size:10px;color:var(--g4)">Day ${s.daysSinceSow ?? '?'} of ${s.totalDays}</div>
          </div>
        </div>
        ${progressBar}
        ${harvestNote}
        ${irrNote}
        ${fertNote}
      </div>`;
    }).join('');
  }

  function renderResistanceTab(el, state) {
    const rd = state.resistanceData;

    if (!rd.warnings.length && !Object.keys(rd.memory).length) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)"><div style="font-size:32px">✅</div><div style="font-size:13px;margin-top:8px">No resistance risk detected.<br>Log spray activities to track chemistry history.</div></div>';
      return;
    }

    let html = '';

    if (rd.warnings.length) {
      html += `<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;padding:12px 16px 6px;color:var(--rd)">⚠️ Resistance Warnings</div>`;
      html += rd.warnings.map(w => {
        const st = SEVERITY_STYLE[w.severity] || SEVERITY_STYLE.MEDIUM;
        return `<div style="background:${st.bg};border-left:3px solid ${st.border};border-radius:8px;padding:10px 12px;margin:0 12px 6px">
          <div style="font-size:12px;font-weight:700;color:${st.text}">${w.type} Group ${w.group}: ${w.count} uses</div>
          <div style="font-size:11px;color:var(--g7);margin-top:3px">${w.message}</div>
        </div>`;
      }).join('');
    }

    // Chemistry history by field
    html += `<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;padding:12px 16px 6px;color:var(--g4)">🔬 Chemistry History</div>`;
    Object.entries(rd.memory).forEach(([field, crops]) => {
      Object.entries(crops).forEach(([crop, rec]) => {
        if (!rec.chemicals.length) return;
        html += `<div class="card-sm" style="margin:0 12px 5px">
          <div style="font-size:12px;font-weight:700">${field} — ${crop}</div>
          <div style="font-size:11px;color:var(--g4);margin-top:2px">${rec.sprayCount} sprays · Last: ${rec.lastSprayDate ? new Date(rec.lastSprayDate+'T00:00:00').toLocaleDateString('en-PK',{day:'numeric',month:'short'}) : '—'}</div>
          <div style="font-size:11px;color:var(--g7);margin-top:4px">Chemicals: ${rec.chemicals.join(', ')}</div>
          ${Object.keys(rec.irac).length ? `<div style="font-size:10px;color:var(--g4);margin-top:2px">IRAC groups used: ${Object.entries(rec.irac).map(([g,c]) => `Gr.${g}×${c}`).join(', ')}</div>` : ''}
        </div>`;
      });
    });

    el.innerHTML = html;
  }

  // Engine tab switcher
  function switchEngineTab(tab) {
    document.querySelectorAll('#engine-tabs .section-tab').forEach(t => t.classList.remove('active'));
    const target = document.querySelector(`#engine-tabs [data-tab="${tab}"]`);
    if (target) target.classList.add('active');
    renderEnginePage();
  }

  // ──────────────────────────────────────────────────────────────
  // PUBLIC API
  // ──────────────────────────────────────────────────────────────
  return {
    recompute,
    getState,
    onWeatherUpdate,
    renderEngineDashStrip,
    renderEnginePage,
    switchEngineTab,
    // Expose stage templates for external use
    STAGE_TEMPLATES,
    IRR_INTERVALS,
    FERT_TIMELINE,
  };

})();

// ================================================================
// INTEGRATION HOOKS — patch into existing app.js functions
// ================================================================

// Patch save() to trigger recompute (non-destructive, additive)
(function patchSave() {
  const _origSave = typeof save !== 'undefined' ? save : null;
  if (!_origSave) return;
  // Debounced recompute — avoids multiple recalculations during rapid saves
  let _recomputeTimer = null;
  window._enginePatchedSave = function() {
    _origSave();
    clearTimeout(_recomputeTimer);
    _recomputeTimer = setTimeout(() => {
      ENGINE.recompute();
      ENGINE.renderEngineDashStrip();
    }, 150);
  };
  // Note: Override is applied via index.html modification to call _enginePatchedSave
})();

// Patch showPage to render engine page
(function patchShowPage() {
  // Applied via index.html: engine page render call added to showPage dispatcher
})();

// Patch fetchWeather success to trigger engine weather update
(function patchWeather() {
  if (typeof window !== 'undefined') {
    window._engineWeatherCallback = function() {
      ENGINE.onWeatherUpdate();
    };
  }
})();

// ================================================================
// FARM INTELLIGENCE ENGINE v2
// Additive override: crop-specific, field-result driven, tick/log UX.
// The original engine remains above; this block replaces public ENGINE
// methods with a richer synchronized implementation without changing the
// existing app storage model.
// ================================================================
(function enhanceFarmEngineV2() {
  if (typeof ENGINE === 'undefined') return;

  const FALLBACK_CROPS = [
    { name:'Cotton', emoji:'🪴', season:'Kharif', days:165 },
    { name:'Wheat', emoji:'🌾', season:'Rabi', days:130 },
    { name:'Rice', emoji:'🍚', season:'Kharif', days:125 },
    { name:'Maize', emoji:'🌽', season:'Kharif', days:110 },
    { name:'Sesame', emoji:'🌿', season:'Kharif', days:90 },
    { name:'Mung Bean', emoji:'🌿', season:'Kharif', days:70 },
    { name:'Sunflower', emoji:'🌻', season:'Kharif/Rabi', days:105 },
    { name:'Mustard / Canola', emoji:'🌼', season:'Rabi', days:120 },
    { name:'Onion', emoji:'🧅', season:'Rabi', days:125 },
  ];

  const ALIASES = {
    'mungbean':'Mung Bean',
    'mung bean':'Mung Bean',
    'canola':'Mustard / Canola',
    'mustard':'Mustard / Canola',
    'mustard / canola':'Mustard / Canola',
    'rapeseed':'Mustard / Canola',
    'cotton (narma)':'Cotton',
    'rice (basmati 1121)':'Rice',
    'corn':'Maize',
    'onion / garlic':'Onion',
  };

  const CROP_PROFILES = {
    'Cotton': {
      scout:5, focus:'Whitefly, jassid, thrips, pink bollworm',
      sensitivities:['Heat above 40C causes square/boll shedding','Dry hot wind increases sucking pests','Avoid repeated pyrethroids'],
      weedWindow:[0,45], sprayRule:'Spray only after leaf counts cross threshold; rotate IRAC groups.',
    },
    'Wheat': {
      scout:7, focus:'Aphid, yellow rust, brown rust',
      sensitivities:['Terminal heat after heading reduces grain fill','Foggy humid mornings raise rust pressure','Do not delay CRI irrigation'],
      weedWindow:[0,50], sprayRule:'Fungicide only at first rust signs or high-risk flag-leaf window.',
    },
    'Rice': {
      scout:5, focus:'Stem borer, BPH, leaf folder, blast',
      sensitivities:['Salinity and stagnant heat stress seedlings','Monsoon humidity raises blast/sheath blight','Drainage matters after heavy rain'],
      weedWindow:[0,35], sprayRule:'Do not spray BPH blindly; check lower canopy and conserve beneficials.',
    },
    'Maize': {
      scout:4, focus:'Fall army worm, stem borer, leaf blights',
      sensitivities:['Heat and moisture stress at tasseling reduce grain set','Whorl scouting is mandatory','Post-rain FAW pressure increases'],
      weedWindow:[0,40], sprayRule:'Directed whorl treatment only when FAW threshold is crossed.',
    },
    'Sesame': {
      scout:6, focus:'Phytophthora, gall midge, whitefly, capsule borer',
      sensitivities:['Very sensitive to waterlogging','Raised beds reduce monsoon losses','Capsules shatter if harvest delayed'],
      weedWindow:[0,35], sprayRule:'Drainage and scouting first; avoid routine high-cost sprays.',
    },
    'Mung Bean': {
      scout:5, focus:'Whitefly/MYMV, thrips, aphid, pod borer',
      sensitivities:['Whitefly vectors MYMV in hot dry spells','Short crop means late sprays have poor ROI','Pod fill moisture is critical'],
      weedWindow:[0,30], sprayRule:'Vector control only after scouting; rogue MYMV plants early.',
    },
    'Sunflower': {
      scout:7, focus:'Aphid, head moth, Alternaria',
      sensitivities:['Moisture stress at flowering reduces seed set','Boron at flowering may help if deficient','Bird/head damage near maturity'],
      weedWindow:[0,35], sprayRule:'Protect flowering/head stage; avoid unnecessary vegetative sprays.',
    },
    'Mustard / Canola': {
      scout:6, focus:'Aphid, diamondback moth, Alternaria',
      sensitivities:['Aphids explode in mild dry flowering weather','Frost at flowering can hurt pods','Sulfur/boron deficiency can reduce set'],
      weedWindow:[0,45], sprayRule:'Aphid spray only at colony threshold; protect pollinators.',
    },
    'Onion': {
      scout:4, focus:'Thrips, purple blotch, downy mildew, cutworm',
      sensitivities:['Thrips pressure in warm dry wind','Humidity/fog triggers fungal leaf diseases','Bulbing needs steady moisture'],
      weedWindow:[0,60], sprayRule:'Rotate chemistry tightly; thrips resistance builds fast.',
    },
  };

  const TYPE_META = {
    IRRIGATION:{icon:'💧', label:'Irrigation'},
    FERTILIZER:{icon:'🌿', label:'Fertilizer'},
    STAGE:{icon:'📍', label:'Stage'},
    SCOUTING:{icon:'🔎', label:'Scouting'},
    DISEASE:{icon:'🧫', label:'Disease'},
    SPRAY:{icon:'🧴', label:'Spray'},
    CLIMATE:{icon:'🌦️', label:'Climate'},
    WEED:{icon:'🌾', label:'Weed'},
    HARVEST:{icon:'🌾', label:'Harvest'},
    PHI:{icon:'⚠️', label:'PHI'},
    RESISTANCE:{icon:'🔄', label:'Resistance'},
    FINANCE:{icon:'💰', label:'Money'},
  };

  const stateBox = { state:null, eventIndex:{} };
  let opsCropFilter = [];
  let opsCycleFilter = [];

  function today() { return todayStr(); }
  function parseDate(d) { return d ? new Date(d + 'T00:00:00') : null; }
  function addDays(d, n) {
    const dt = parseDate(d);
    if(!dt) return '';
    dt.setDate(dt.getDate() + n);
    return localDateStr(dt);
  }
  function daysBetween(a, b) {
    const da = parseDate(a), db = parseDate(b);
    if(!da || !db) return null;
    return Math.round((db - da) / 86400000);
  }
  function fmtDateShort(d) {
    if(!d) return '-';
    return parseDate(d).toLocaleDateString('en-PK', { day:'numeric', month:'short' });
  }
  function escHtml(v) {
    if(typeof esc === 'function') return esc(v);
    return String(v ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  function slug(v) {
    return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 54) || 'event';
  }
  function canonicalCrop(name) {
    if(typeof window !== 'undefined' && typeof window.afmCanonicalCrop === 'function') return window.afmCanonicalCrop(name);
    const raw = String(name || '').trim();
    return ALIASES[raw.toLowerCase()] || raw;
  }
  function supportedCrops() {
    return (typeof window !== 'undefined' && window.AFM_SUPPORTED_CROPS) ? window.AFM_SUPPORTED_CROPS : FALLBACK_CROPS;
  }
  function isSupportedCrop(name) {
    const c = canonicalCrop(name);
    return supportedCrops().some(x => x.name === c);
  }
  function cropEmoji(name) {
    const c = supportedCrops().find(x => x.name === canonicalCrop(name));
    return c?.emoji || '🌱';
  }
  function profile(name) {
    return CROP_PROFILES[canonicalCrop(name)] || { scout:7, focus:'Field scouting', sensitivities:['Use actual field logs'], weedWindow:[0,40], sprayRule:'Scout before intervention.' };
  }
  function getStageTemplates(crop) {
    const c = canonicalCrop(crop);
    return ENGINE.STAGE_TEMPLATES?.[c] || ENGINE.STAGE_TEMPLATES?.[crop] || ENGINE.STAGE_TEMPLATES?.['Mung Bean'] || [];
  }
  function getIrrIntervals(crop) {
    const c = canonicalCrop(crop);
    return ENGINE.IRR_INTERVALS?.[c] || ENGINE.IRR_INTERVALS?.[crop] || ENGINE.IRR_INTERVALS?.['Mung Bean'] || { default:12 };
  }
  function getFertTimeline(crop) {
    const c = canonicalCrop(crop);
    return ENGINE.FERT_TIMELINE?.[c] || ENGINE.FERT_TIMELINE?.[crop] || [];
  }
  function getPestCalendar(crop) {
    const c = canonicalCrop(crop);
    if(typeof PEST_CALENDAR !== 'undefined') return PEST_CALENDAR[c] || PEST_CALENDAR[crop] || [];
    return [];
  }
  function weatherPack() {
    const data = (typeof _wxCache !== 'undefined' && _wxCache) ? _wxCache : null;
    const c = data?.current || null;
    const d = data?.daily || null;
    const rain7 = d?.precipitation_sum ? d.precipitation_sum.reduce((s, v) => s + (Number(v) || 0), 0) : (Number(c?.precipitation) || 0);
    const rain3 = d?.precipitation_sum ? d.precipitation_sum.slice(0, 3).reduce((s, v) => s + (Number(v) || 0), 0) : (Number(c?.precipitation) || 0);
    return {
      raw:data, current:c, daily:d,
      temp:Number(c?.temperature_2m ?? 34),
      humid:Number(c?.relative_humidity_2m ?? 55),
      wind:Number(c?.wind_speed_10m ?? 8),
      rain7, rain3,
    };
  }
  function cycleFields(cycle) { return cycle?.fields || []; }
  function overlaps(aFields, bFields) {
    return (aFields || []).some(f => (bFields || []).includes(f));
  }
  function activityForCycle(a, cycle) {
    if(!a || !cycle) return false;
    if(a.cycleId && a.cycleId === cycle.id) return true;
    if(!overlaps(a.fields, cycle.fields)) return false;
    const ac = canonicalCrop(a.crop);
    const cc = canonicalCrop(cycle.crop);
    if(ac && cc && ac !== cc) return false;
    if(cycle.start && a.date && a.date < addDays(cycle.start, -30)) return false;
    if(cycle.harvest && a.date && a.date > addDays(cycle.harvest, 30)) return false;
    return true;
  }
  function activitiesForCycle(cycle, type) {
    return (S.activities || [])
      .filter(a => activityForCycle(a, cycle) && (!type || a.type === type))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }
  function observationsForCycle(cycle) {
    return (S.fieldObservations || [])
      .filter(o => (o.cycleId && o.cycleId === cycle.id) || (canonicalCrop(o.crop) === canonicalCrop(cycle.crop) && overlaps(o.fields, cycle.fields)))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }
  function latestObs(cycle, predicate) {
    return observationsForCycle(cycle).find(predicate || (() => true));
  }
  function eventKey(seed) {
    return [seed.type, seed.cycle || 'farm', seed.date || today(), slug(seed.title)].join('__');
  }
  function isLogged(key) {
    return (S.fieldObservations || []).some(o => o.eventKey === key) || (S.activities || []).some(a => a.engineEventKey === key);
  }
  function makeEvent(seed) {
    const ev = {
      date:seed.date || today(),
      dateSort:seed.date || today(),
      type:seed.type,
      severity:seed.severity || 'INFO',
      cycle:seed.cycle || '',
      crop:canonicalCrop(seed.crop || ''),
      fields:seed.fields || [],
      title:seed.title || '',
      detail:seed.detail || '',
      actionHint:seed.actionHint || '',
      pest:seed.pest || '',
      threshold:seed.threshold || '',
      source:seed.source || 'engine',
      operation:seed.operation || '',
      pid:seed.pid || '',
    };
    ev.key = eventKey(ev);
    ev.logged = isLogged(ev.key);
    stateBox.eventIndex[ev.key] = ev;
    return ev;
  }

  function computeStages(cycle) {
    const start = cycle.start;
    const stages = getStageTemplates(cycle.crop);
    const tod = today();
    if(!start) return { currentStage:'Not scheduled', daysSinceSow:null, daysToHarvest:null, stageTimeline:[], stageProgress:0, totalDays:cycle.days || 0 };
    const dss = daysBetween(start, tod);
    const total = cycle.harvest ? daysBetween(start, cycle.harvest) : (stages[stages.length - 1]?.end || 100);
    const timeline = stages.map(s => ({
      ...s,
      startDate:addDays(start, s.start),
      endDate:addDays(start, s.end),
      isActive:dss !== null && dss >= s.start && dss < s.end,
      isPast:dss !== null && dss >= s.end,
    }));
    const active = timeline.find(s => s.isActive);
    return {
      currentStage:active?.label || (dss < 0 ? 'Pre-sowing' : 'Mature / Ready'),
      daysSinceSow:dss,
      daysToHarvest:cycle.harvest ? daysBetween(tod, cycle.harvest) : null,
      stageTimeline:timeline,
      activeStage:active,
      totalDays:total,
      stageProgress:total > 0 && dss !== null ? Math.max(0, Math.min(100, Math.round(dss / total * 100))) : 0,
    };
  }

  function fieldAcres(fields) {
    const ids = typeof afmFieldIdsFor === 'function' ? afmFieldIdsFor({fields:fields || []}) : [];
    const rows = ids.length
      ? ids.map(id => (S.fields || []).find(x => String(x.id) === String(id)))
      : (fields || []).map(name => (S.fields || []).find(x => x.name === name));
    return rows.reduce((sum, field) => sum + (Number(field?.acres) || 0), 0);
  }

  function computeIrrigation(cycle, stages, wx) {
    if(!cycle.start) return null;
    const intervals = getIrrIntervals(cycle.crop);
    const base = intervals[stages.currentStage] || intervals.default || 12;
    const fields = cycleFields(cycle);
    const fieldIds = typeof afmFieldIdsFor === 'function' ? afmFieldIdsFor(cycle) : [];
    const fieldData = (S.fields || []).filter(f => fieldIds.length ? fieldIds.includes(String(f.id)) : fields.includes(f.name));
    const clayAdjust = fieldData.some(f => f.soil === 'clay') ? 1 : 0;
    const heatAdjust = wx.temp >= 40 ? -2 : 0;
    const rainAdjust = wx.rain7 >= 25 ? 6 : wx.rain7 >= 10 ? 3 : 0;
    const interval = Math.max(canonicalCrop(cycle.crop) === 'Rice' ? 3 : 5, base + clayAdjust + heatAdjust + rainAdjust);
    const last = activitiesForCycle(cycle, 'Irrigation')[0];
    const lastDate = last?.date || cycle.start;
    const nextDate = addDays(lastDate, interval);
    const daysUntil = daysBetween(today(), nextDate);
    const level = daysUntil < 0 ? 'HIGH' : daysUntil <= 1 ? 'HIGH' : daysUntil <= 3 ? 'MEDIUM' : 'OK';
    const event = level === 'OK' ? null : makeEvent({
      type:'IRRIGATION', severity:level, cycle:cycle.id, crop:cycle.crop, fields,
      date:nextDate, operation:'Irrigation',
      title:daysUntil < 0 ? `Irrigation overdue by ${Math.abs(daysUntil)}d` : `Irrigation due in ${Math.max(0, daysUntil)}d`,
      detail:`${canonicalCrop(cycle.crop)} on ${fields.join(', ')}. Last irrigation ${fmtDateShort(lastDate)}; interval ${interval}d${rainAdjust ? ', rain adjusted +' + rainAdjust + 'd' : ''}${heatAdjust ? ', heat shortened 2d' : ''}.`,
      actionHint:canonicalCrop(cycle.crop) === 'Rice' ? 'Check water depth and blend saline tubewell water where possible.' : 'Check soil moisture before running tubewell.',
    });
    return { base, interval, lastDate, nextDate, daysUntil, rainAdjust, heatAdjust, event };
  }

  function computeFertilizer(cycle) {
    if(!cycle.start) return [];
    const template = getFertTimeline(cycle.crop);
    return template.map(item => {
      const target = addDays(cycle.start, item.day);
      const already = activitiesForCycle(cycle, 'Fertilizer').some(a => Math.abs(daysBetween(target, a.date)) <= 7);
      const days = daysBetween(today(), target);
      const urgency = already ? 'DONE' : days < -3 ? 'OVERDUE' : days <= 2 ? 'DUE_NOW' : days <= 7 ? 'DUE_SOON' : 'UPCOMING';
      const event = already || days > 14 ? null : makeEvent({
        type:'FERTILIZER', severity:urgency === 'OVERDUE' || urgency === 'DUE_NOW' ? 'HIGH' : urgency === 'DUE_SOON' ? 'MEDIUM' : 'INFO',
        cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:target, operation:'Fertilizer',
        title:`${item.item}`,
        detail:`${item.category || 'Fertilizer'} for ${canonicalCrop(cycle.crop)}. Target ${fmtDateShort(target)} (${days < 0 ? Math.abs(days) + 'd overdue' : days + 'd away'}).`,
        actionHint:'Log actual application date and cost so future splits recalculate from field reality.',
      });
      return {...item, targetDate:target, daysUntil:days, alreadyApplied:already, urgency, event};
    });
  }

  function riskForPest(entry, stages, wx, cycle) {
    const dss = stages.daysSinceSow;
    const window = entry.stageDays || [0, 999];
    const inStage = dss !== null && dss >= window[0] - 5 && dss <= window[1] + 5;
    let weatherHit = false;
    try { weatherHit = !!entry.weatherTrigger({ temp:wx.temp, humid:wx.humid, wind:wx.wind, rain7:wx.rain7, rain3:wx.rain3 }); } catch(e) {}
    const recentClear = latestObs(cycle, o =>
      o.kind === 'Scouting' &&
      (!entry.pest || !o.pest || o.pest === entry.pest) &&
      o.thresholdExceeded === false &&
      daysBetween(o.date, today()) <= 5
    );
    if(recentClear && !weatherHit) return 'CLEARED';
    if(inStage && weatherHit) return 'HIGH';
    if(inStage || weatherHit) return 'MEDIUM';
    return 'LOW';
  }

  function computeScouting(cycle, stages, wx) {
    const prof = profile(cycle.crop);
    const entries = getPestCalendar(cycle.crop);
    const events = [];
    const risks = [];
    entries.forEach(entry => {
      const risk = riskForPest(entry, stages, wx, cycle);
      if(risk === 'HIGH' || risk === 'MEDIUM') {
        risks.push({ entry, risk });
        events.push(makeEvent({
          type:entry.type === 'fungal' || entry.type === 'bacterial' ? 'DISEASE' : 'SCOUTING',
          severity:risk === 'HIGH' ? 'HIGH' : 'MEDIUM',
          cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:today(),
          operation:entry.type === 'fungal' || entry.type === 'bacterial' ? 'Disease Check' : 'Scouting',
          pest:entry.pest, threshold:entry.threshold,
          title:`Scout ${entry.pest}`,
          detail:`${entry.stage}. ${entry.weatherNote || ''} Threshold: ${entry.threshold || 'field threshold'}.`,
          actionHint:`No blind spray. ${entry.action || prof.sprayRule}`,
        }));
      }
    });

    const lastScout = latestObs(cycle, o => o.kind === 'Scouting');
    const nextScout = lastScout?.date ? addDays(lastScout.date, prof.scout) : today();
    const due = daysBetween(today(), nextScout);
    if((due === null || due <= 1) && stages.daysSinceSow !== null && stages.daysSinceSow >= 0 && !events.some(e => e.type === 'SCOUTING')) {
      events.push(makeEvent({
        type:'SCOUTING', severity:due < 0 ? 'MEDIUM' : 'INFO', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields,
        date:nextScout, operation:'Scouting', title:`Routine scouting due`,
        detail:`${canonicalCrop(cycle.crop)} focus: ${prof.focus}. Last scout: ${lastScout ? fmtDateShort(lastScout.date) : 'not logged'}.`,
        actionHint:prof.sprayRule,
      }));
    }
    return { risks, events };
  }

  function computeSprayDecisions(cycle) {
    const obs = observationsForCycle(cycle).filter(o => o.thresholdExceeded === true && daysBetween(o.date, today()) <= 7);
    const events = [];
    obs.forEach(o => {
      const already = activitiesForCycle(cycle, 'Spray').some(a => a.date >= o.date && (!o.pest || (a.note || '').toLowerCase().includes(o.pest.toLowerCase().split(' ')[0])));
      if(already) return;
      events.push(makeEvent({
        type:'SPRAY', severity:'HIGH', cycle:cycle.id, crop:cycle.crop, fields:o.fields || cycle.fields, date:today(),
        operation:'Spray', pest:o.pest || '', threshold:o.threshold || '',
        title:`Spray decision unlocked: ${o.pest || 'threshold crossed'}`,
        detail:`Field observation on ${fmtDateShort(o.date)} crossed threshold. Choose chemistry by IRAC/FRAC rotation and record dose/cost.`,
        actionHint:'Spray only affected fields/patches if possible. Log active ingredient for resistance memory.',
      }));
    });
    return events;
  }

  function computeWeed(cycle, stages, wx) {
    const [start, end] = profile(cycle.crop).weedWindow || [0, 40];
    const dss = stages.daysSinceSow;
    if(dss === null || dss < start || dss > end) return [];
    const last = latestObs(cycle, o => o.kind === 'Weed Check');
    if(last && daysBetween(last.date, today()) <= 7) return [];
    const severity = wx.rain7 > 8 ? 'MEDIUM' : 'INFO';
    return [makeEvent({
      type:'WEED', severity, cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:today(),
      operation:'Weed Check', title:'Weed competition check',
      detail:`Critical weed window day ${dss}. ${wx.rain7 > 8 ? 'Recent rain can trigger fresh flush.' : 'Check rows before competition reduces yield.'}`,
      actionHint:'Prefer mechanical/spot control first; herbicide only at correct crop stage and weed size.',
    })];
  }

  function computeHarvest(cycle, stages, wx) {
    const events = [];
    const dth = stages.daysToHarvest;
    if(dth !== null && dth <= 14 && dth >= 0) {
      events.push(makeEvent({
        type:'HARVEST', severity:dth <= 5 ? 'HIGH' : 'MEDIUM', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:cycle.harvest,
        operation:'Harvest', title:`Harvest window in ${dth}d`,
        detail:`Plan labor, bags, transport and mandi timing. Record actual yield by field.`,
      }));
    }
    if(dth !== null && dth < 0) {
      events.push(makeEvent({
        type:'HARVEST', severity:'HIGH', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:today(),
        operation:'Harvest', title:`Harvest overdue by ${Math.abs(dth)}d`,
        detail:`Planned harvest was ${fmtDateShort(cycle.harvest)}. Check crop maturity and log actual harvest.`,
      }));
    }
    const stagesList = getStageTemplates(cycle.crop);
    const harvestStage = stagesList.find(s => s.label === 'Harvest');
    const base = cycle.start && harvestStage ? addDays(cycle.start, harvestStage.start) : cycle.harvest;
    let shift = 0;
    if(canonicalCrop(cycle.crop) === 'Wheat' && wx.temp >= 40) shift -= 3;
    if(canonicalCrop(cycle.crop) === 'Rice' && wx.temp <= 16) shift += 4;
    return { events, forecastDate:base ? addDays(base, shift) : cycle.harvest, climateShift:shift };
  }

  function computeClimate(activeCycles, wx) {
    const events = [];
    if(wx.temp >= 44) events.push(makeEvent({type:'CLIMATE', severity:'HIGH', date:today(), title:`Extreme heat ${Math.round(wx.temp)}C`, detail:'No chemical spray today. Prioritize emergency irrigation and heat-safe labor timing.', actionHint:'Use early morning/evening only.'}));
    else if(wx.temp >= 40) events.push(makeEvent({type:'CLIMATE', severity:'MEDIUM', date:today(), title:`Heatwave ${Math.round(wx.temp)}C`, detail:'Increase moisture monitoring. Spray only before 9am if wind is safe and crop is not stressed.'}));
    if(wx.wind >= 20) events.push(makeEvent({type:'CLIMATE', severity:'MEDIUM', date:today(), title:`High wind ${Math.round(wx.wind)} km/h`, detail:'Hold spray operations to avoid drift and poor coverage.'}));
    if(wx.rain7 >= 25) events.push(makeEvent({type:'CLIMATE', severity:'HIGH', date:today(), title:`Rainfall ${Math.round(wx.rain7)}mm in 7d`, detail:'Delay irrigation. Check drainage, root disease and weed flush on clay/low fields.'}));
    if(wx.humid >= 80) events.push(makeEvent({type:'CLIMATE', severity:'MEDIUM', date:today(), title:`High humidity ${Math.round(wx.humid)}%`, detail:'Disease scouting window active. Fungicide requires disease risk plus field symptoms.'}));
    const d = wx.daily;
    if(d?.time) {
      d.time.slice(0, 5).forEach((date, i) => {
        const tmax = Number(d.temperature_2m_max?.[i] || 0);
        const rain = Number(d.precipitation_sum?.[i] || 0);
        const wind = Number(d.wind_speed_10m_max?.[i] || 0);
        if(i > 0 && (tmax >= 40 || rain >= 10 || wind >= 22)) {
          events.push(makeEvent({
            type:'CLIMATE', severity:tmax >= 44 || rain >= 25 ? 'HIGH' : 'MEDIUM', date,
            title:tmax >= 40 ? `Forecast heat ${Math.round(tmax)}C` : rain >= 10 ? `Forecast rain ${Math.round(rain)}mm` : `Forecast wind ${Math.round(wind)} km/h`,
            detail:'Forecast risk from Open-Meteo cache. Adjust spray, irrigation and labor timing.',
          }));
        }
      });
    }
    return events;
  }

  function parseChemical(note) {
    const n = String(note || '').toLowerCase();
    const names = ['imidacloprid','acetamiprid','thiamethoxam','chlorpyrifos','dimethoate','lambda-cyhalothrin','cypermethrin','emamectin','spinosad','chlorantraniliprole','spiromesifen','buprofezin','abamectin','indoxacarb','mancozeb','propiconazole','tebuconazole','carbendazim','hexaconazole','azoxystrobin','metalaxyl'];
    return names.find(x => n.includes(x)) || '';
  }

  function computeResistance() {
    const groupMap = {imidacloprid:'IRAC 4A',acetamiprid:'IRAC 4A',thiamethoxam:'IRAC 4A',chlorpyrifos:'IRAC 1B',dimethoate:'IRAC 1B','lambda-cyhalothrin':'IRAC 3A',cypermethrin:'IRAC 3A',emamectin:'IRAC 6',spinosad:'IRAC 5',chlorantraniliprole:'IRAC 28',spiromesifen:'IRAC 23',buprofezin:'IRAC 16',abamectin:'IRAC 6',indoxacarb:'IRAC 22A',mancozeb:'FRAC M3',propiconazole:'FRAC 3',tebuconazole:'FRAC 3',carbendazim:'FRAC 1',hexaconazole:'FRAC 3',azoxystrobin:'FRAC 11',metalaxyl:'FRAC 4'};
    const memory = {};
    const warnings = [];
    (S.activities || []).filter(a => a.type === 'Spray').forEach(a => {
      const chem = parseChemical(a.note);
      const group = groupMap[chem] || '';
      (a.fields || []).forEach(field => {
        const crop = canonicalCrop(a.crop || 'Unknown');
        const key = `${field}__${crop}`;
        if(!memory[key]) memory[key] = { field, crop, groups:{}, chemicals:[], sprayCount:0, lastSprayDate:'' };
        const rec = memory[key];
        rec.sprayCount++;
        if(chem && !rec.chemicals.includes(chem)) rec.chemicals.push(chem);
        if(group) rec.groups[group] = (rec.groups[group] || 0) + 1;
        if(!rec.lastSprayDate || a.date > rec.lastSprayDate) rec.lastSprayDate = a.date;
      });
    });
    Object.values(memory).forEach(rec => {
      Object.entries(rec.groups).forEach(([group, count]) => {
        if(count >= 3) warnings.push({ field:rec.field, crop:rec.crop, group, count, severity:count >= 4 ? 'HIGH' : 'MEDIUM', message:`${group} used ${count} times on ${rec.field} (${rec.crop}). Rotate chemistry now.` });
      });
    });
    return { memory, warnings };
  }

  function computePhi(cycles) {
    const phiDays = { imidacloprid:21, acetamiprid:14, chlorpyrifos:28, dimethoate:21, emamectin:7, spinosad:3, chlorantraniliprole:7, abamectin:7, mancozeb:3, propiconazole:14, tebuconazole:21, carbendazim:14, hexaconazole:21 };
    const events = [];
    cycles.forEach(cycle => {
      if(!cycle.harvest || cycle.status === 'completed') return;
      const dth = daysBetween(today(), cycle.harvest);
      if(dth === null || dth > 45) return;
      activitiesForCycle(cycle, 'Spray').forEach(a => {
        const chem = parseChemical(a.note);
        const phi = phiDays[chem];
        if(!phi) return;
        const since = daysBetween(a.date, today());
        const remaining = phi - since;
        if(remaining > 0 && dth <= phi) {
          events.push(makeEvent({
            type:'PHI', severity:remaining > 7 ? 'HIGH' : 'MEDIUM', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:today(),
            title:`PHI active: ${chem}`,
            detail:`${remaining}d PHI remaining. Harvest in ${dth}d. Do not harvest/sell before interval clears.`,
          }));
        }
      });
    });
    return events;
  }

  function buildStageEvents(cycle, stages) {
    const events = [];
    (stages.stageTimeline || []).forEach(s => {
      const d = daysBetween(today(), s.startDate);
      if(d !== null && d >= 0 && d <= 5) {
        events.push(makeEvent({
          type:'STAGE', severity:'INFO', cycle:cycle.id, crop:cycle.crop, fields:cycle.fields, date:s.startDate,
          operation:'Stage Check', title:`${s.label} begins in ${d}d`,
          detail:`Biological timeline shifted from actual sowing date ${fmtDateShort(cycle.start)}.`,
        }));
      }
    });
    return events;
  }

  function recomputeV2() {
    if(typeof S === 'undefined') return null;
    if(typeof window !== 'undefined' && typeof window.afmNormalizeSupportedCrops === 'function') window.afmNormalizeSupportedCrops();
    stateBox.eventIndex = {};
    const wx = weatherPack();
    const cycles = (S.cycles || []).filter(c => c.status !== 'completed' && isSupportedCrop(c.crop));
    const cycleComputations = cycles.map(cycle => {
      cycle.crop = canonicalCrop(cycle.crop);
      cycle.emoji = cycle.emoji || cropEmoji(cycle.crop);
      const stages = computeStages(cycle);
      const irrigation = computeIrrigation(cycle, stages, wx);
      const fertSchedule = computeFertilizer(cycle);
      const scouting = computeScouting(cycle, stages, wx);
      const sprayEvents = computeSprayDecisions(cycle);
      const weedEvents = computeWeed(cycle, stages, wx);
      const harvest = computeHarvest(cycle, stages, wx);
      const stageEvents = buildStageEvents(cycle, stages);
      const actual = {
        lastIrrigation:activitiesForCycle(cycle, 'Irrigation')[0]?.date || '',
        lastSpray:activitiesForCycle(cycle, 'Spray')[0]?.date || '',
        lastFertilizer:activitiesForCycle(cycle, 'Fertilizer')[0]?.date || '',
        lastObservation:observationsForCycle(cycle)[0] || null,
        observations:observationsForCycle(cycle).slice(0, 5),
      };
      return { cycle, stages, irrigation, fertSchedule, scouting, sprayEvents, weedEvents, harvest, stageEvents, actual };
    });

    const climateEvents = computeClimate(cycles, wx);
    const resistanceData = computeResistance();
    const resistanceEvents = resistanceData.warnings.slice(0, 3).map(w => makeEvent({ type:'RESISTANCE', severity:w.severity, crop:w.crop, fields:[w.field], date:today(), title:`Resistance risk: ${w.group}`, detail:w.message }));
    const phiEvents = computePhi(cycles);

    const timeline = [];
    cycleComputations.forEach(cc => {
      if(cc.irrigation?.event) timeline.push(cc.irrigation.event);
      cc.fertSchedule.forEach(f => { if(f.event) timeline.push(f.event); });
      timeline.push(...cc.scouting.events, ...cc.sprayEvents, ...cc.weedEvents, ...cc.harvest.events, ...cc.stageEvents);
    });
    timeline.push(...climateEvents, ...resistanceEvents, ...phiEvents);
    // Money: overdue collections, EMIs, missed promises and cash gaps from the Khata
    try { if(typeof khEngineEvents === 'function') khEngineEvents().forEach(seed => timeline.push(makeEvent(seed))); } catch(err) { console.warn('Khata events skipped', err); }

    const severityOrder = { HIGH:0, MEDIUM:1, INFO:2, OK:3 };
    timeline.sort((a, b) => {
      const at = a.dateSort <= today() ? 0 : 1;
      const bt = b.dateSort <= today() ? 0 : 1;
      if(at !== bt) return at - bt;
      if(a.dateSort !== b.dateSort) return a.dateSort.localeCompare(b.dateSort);
      return (severityOrder[a.severity] ?? 3) - (severityOrder[b.severity] ?? 3);
    });

    const multiCalendar = buildMultiCalendar(cycleComputations, climateEvents, phiEvents, resistanceEvents);
    stateBox.state = {
      timestamp:Date.now(),
      wx,
      activeCycleCount:cycles.length,
      cycleComputations,
      dailyTimeline:timeline,
      multiCalendar,
      climateAlerts:climateEvents,
      resistanceData,
      phiAlerts:phiEvents,
      urgentCount:timeline.filter(e => e.severity === 'HIGH' && !e.logged).length,
      fieldObservations:S.fieldObservations || [],
    };
    return stateBox.state;
  }

  function buildMultiCalendar(comps, climateEvents, phiEvents, resistanceEvents) {
    const cal = { stageCal:[], irrigationCal:[], fertilizerCal:[], sprayCal:[], scoutingCal:[], diseaseCal:[], climateCal:[], weedCal:[], harvestCal:[] };
    comps.forEach(cc => {
      const cycle = cc.cycle;
      (cc.stages.stageTimeline || []).filter(s => !s.isPast).forEach(s => cal.stageCal.push({ date:s.startDate, crop:cycle.crop, fields:cycle.fields, label:`${cycle.crop}: ${s.label}`, detail:`${fmtDateShort(s.startDate)} to ${fmtDateShort(s.endDate)}`, eventKey:'' }));
      if(cc.irrigation) {
        let d = cc.irrigation.nextDate;
        for(let i = 0; i < 3; i++) {
          cal.irrigationCal.push({ date:d, crop:cycle.crop, fields:cycle.fields, label:`Irrigation ${i ? 'forecast' : 'next'}`, detail:`${cc.irrigation.interval}d interval`, eventKey:cc.irrigation.event?.key || '' });
          d = addDays(d, cc.irrigation.interval);
        }
      }
      cc.fertSchedule.forEach(f => cal.fertilizerCal.push({ date:f.targetDate, crop:cycle.crop, fields:cycle.fields, label:f.item, detail:f.urgency, eventKey:f.event?.key || '' }));
      cc.scouting.events.forEach(e => (e.type === 'DISEASE' ? cal.diseaseCal : cal.scoutingCal).push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.threshold || e.detail, eventKey:e.key, logged:e.logged }));
      cc.sprayEvents.forEach(e => cal.sprayCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.actionHint, eventKey:e.key, logged:e.logged }));
      cc.weedEvents.forEach(e => cal.weedCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
      cc.harvest.events.forEach(e => cal.harvestCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
    });
    climateEvents.forEach(e => cal.climateCal.push({ date:e.date, crop:'', fields:[], label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
    phiEvents.forEach(e => cal.sprayCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
    resistanceEvents.forEach(e => cal.sprayCal.push({ date:e.date, crop:e.crop, fields:e.fields, label:e.title, detail:e.detail, eventKey:e.key, logged:e.logged }));
    Object.values(cal).forEach(list => list.sort((a, b) => (a.date || '').localeCompare(b.date || '')));
    return cal;
  }

  function getStateV2() {
    if(!stateBox.state) recomputeV2();
    return stateBox.state;
  }

  const SEV = {
    HIGH:{bg:'var(--rl)', border:'var(--rd)', text:'var(--rd)'},
    MEDIUM:{bg:'var(--al)', border:'#d4a017', text:'#856404'},
    INFO:{bg:'var(--bll)', border:'var(--bl)', text:'var(--bl)'},
  };

  function ensureEngineTabs() {
    const tabs = document.getElementById('engine-tabs');
    if(!tabs) return;
    if(!tabs.querySelector('[data-tab="fieldlog"]')) {
      const tab = document.createElement('div');
      tab.className = 'section-tab';
      tab.dataset.tab = 'fieldlog';
      tab.textContent = '✓ Field Log';
      tab.onclick = () => switchEngineTabV2('fieldlog');
      tabs.appendChild(tab);
    }
    const banner = document.getElementById('engine-status-banner');
    if(banner) banner.innerHTML = 'Crop-specific engine active for Cotton, Wheat, Rice, Maize, Sesame, Mung Bean, Sunflower, Mustard/Canola and Onion. Recommendations change after actual field logs, scouting results, weather and ledger events.';
  }

  function renderEngineDashStripV2() {
    const el = document.getElementById('engine-dash-strip');
    if(!el) return;
    if(typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.get('agronomyRegion') === 'other') {
      el.innerHTML = '<div style="font-size:12px;color:var(--g4);padding:8px 0">Regional crop alerts are paused. Select South Punjab in Settings for local built-in thresholds, or use advice from your local agronomist.</div>';
      return;
    }
    const s = getStateV2();
    const items = s.dailyTimeline.filter(e => !e.logged).slice(0, 4);
    if(!items.length) {
      el.innerHTML = '<div style="font-size:12px;color:var(--g4);padding:8px 0">✓ No urgent engine actions. Log field results to keep recommendations live.</div>';
      return;
    }
    el.innerHTML = items.map(e => {
      const st = SEV[e.severity] || SEV.INFO;
      const meta = TYPE_META[e.type] || {icon:'•'};
      return `<div style="background:${st.bg};border-left:3px solid ${st.border};border-radius:8px;padding:8px 10px;margin-bottom:6px;cursor:pointer" onclick="showPage('engine')">
        <div style="font-size:12px;font-weight:700;color:${st.text}">${meta.icon} ${escHtml(e.title)}</div>
        <div style="font-size:10px;color:var(--g4);margin-top:2px;line-height:1.4">${escHtml(e.crop || 'Farm')}${e.fields.length ? ' · ' + escHtml(e.fields.join(', ')) : ''}</div>
      </div>`;
    }).join('');
  }

  function renderEnginePageV2() {
    ensureEngineTabs();
    const el = document.getElementById('engine-page-content');
    if(!el) return;
    if(typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.get('agronomyRegion') === 'other') {
      const banner = document.getElementById('engine-status-banner');
      if(banner) banner.textContent = 'Regional agronomy is not configured. The crop calendars and thresholds in this intelligence engine apply to South Punjab; no regional recommendation is shown here.';
      el.innerHTML = '<div class="card" style="margin:12px;border-left:4px solid #1570a6"><div style="font-weight:700;color:#145b84">Local crop intelligence is not configured</div><div style="font-size:12px;color:var(--g4);line-height:1.6;margin-top:6px">Use locally verified crop stages, pest thresholds, and treatment guidance for your region. Your farm records and field observations remain available.</div></div>';
      return;
    }
    const s = getStateV2();
    const active = [...document.querySelectorAll('#engine-tabs .section-tab')].find(t => t.classList.contains('active'))?.dataset.tab || 'ops';
    if(active === 'ops') renderOps(el, s);
    else if(active === 'cycles') renderCyclesTab(el, s);
    else if(active === 'calendars') renderCalendars(el, s);
    else if(active === 'resistance') renderResistance(el, s);
    else if(active === 'fieldlog') renderFieldLog(el, s);
  }

  function activeOpsCycles(s) {
    const cropSet = new Set(opsCropFilter);
    const cycleSet = new Set(opsCycleFilter);
    return (s.cycleComputations || []).filter(cc => {
      const c = cc.cycle;
      if(cropSet.size && !cropSet.has(c.crop)) return false;
      if(cycleSet.size && !cycleSet.has(c.id)) return false;
      return true;
    });
  }

  function eventMatchesOpsFilter(e) {
    const cropSet = new Set(opsCropFilter);
    const cycleSet = new Set(opsCycleFilter);
    if(cycleSet.size) return !!e.cycle && cycleSet.has(e.cycle);
    if(cropSet.size) return !!e.crop && cropSet.has(e.crop);
    return true;
  }

  function filteredObservationCount() {
    const cropSet = new Set(opsCropFilter);
    const cycleSet = new Set(opsCycleFilter);
    return (S.fieldObservations || []).filter(o => {
      if(cycleSet.size) return !!o.cycleId && cycleSet.has(o.cycleId);
      if(cropSet.size) return !!o.crop && cropSet.has(canonicalCrop(o.crop));
      return true;
    }).length;
  }

  function renderOpsFilterBar(s, totalOpen, filteredOpen) {
    const crops = [...new Set((s.cycleComputations || []).map(cc => cc.cycle.crop).filter(Boolean))].sort();
    const cropSet = new Set(opsCropFilter);
    const cycleSet = new Set(opsCycleFilter);
    const cycleOptions = (s.cycleComputations || []).filter(cc => !cropSet.size || cropSet.has(cc.cycle.crop));
    const hasFilter = cropSet.size || cycleSet.size;
    const chipStyle = active => `border:1px solid ${active ? 'var(--gl)' : 'var(--g2)'};background:${active ? 'var(--gp)' : '#fff'};color:${active ? 'var(--gm)' : 'var(--g7)'};border-radius:18px;padding:6px 10px;font-size:11px;font-weight:800;font-family:var(--fn);cursor:pointer;white-space:nowrap`;
    return `<div style="background:#fff;border:1px solid var(--g2);border-radius:12px;margin:10px 12px 8px;padding:10px 11px">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;margin-bottom:8px">
        <div style="font-size:12px;font-weight:900;color:var(--g7)">Operations Filter</div>
        <div style="display:flex;gap:6px;align-items:center">
          <span style="font-size:10px;color:var(--g4);font-weight:800">${filteredOpen}/${totalOpen} open</span>
          ${hasFilter ? `<button onclick="ENGINE.clearOpsFilters()" style="border:none;background:var(--rl);color:var(--rd);border-radius:14px;padding:5px 9px;font-size:10px;font-weight:800;font-family:var(--fn);cursor:pointer">Clear</button>` : ''}
        </div>
      </div>
      <div style="font-size:9px;color:var(--g4);text-transform:uppercase;font-weight:900;margin-bottom:5px">Crops</div>
      <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;scrollbar-width:none">
        <button onclick="ENGINE.clearOpsCropFilter()" style="${chipStyle(!cropSet.size)}">All Crops</button>
        ${crops.map(c => `<button onclick="ENGINE.toggleOpsCrop('${encodeURIComponent(c)}')" style="${chipStyle(cropSet.has(c))}">${cropEmoji(c)} ${escHtml(c)}</button>`).join('')}
      </div>
      <div style="font-size:9px;color:var(--g4);text-transform:uppercase;font-weight:900;margin:3px 0 5px">Crop Cycles</div>
      <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:2px;scrollbar-width:none">
        <button onclick="ENGINE.clearOpsCycleFilter()" style="${chipStyle(!cycleSet.size)}">All Cycles</button>
        ${cycleOptions.map(cc => {
          const c = cc.cycle;
          const label = `${cropEmoji(c.crop)} ${c.crop} - ${(c.fields || []).join('+')}`;
          return `<button onclick="ENGINE.toggleOpsCycle('${encodeURIComponent(c.id)}')" style="${chipStyle(cycleSet.has(c.id))}">${escHtml(label)}</button>`;
        }).join('')}
      </div>
    </div>`;
  }

  function renderOps(el, s) {
    const allPending = s.dailyTimeline.filter(e => !e.logged);
    const pending = allPending.filter(eventMatchesOpsFilter);
    const filterHtml = renderOpsFilterBar(s, allPending.length, pending.length);
    if(!allPending.length) {
      el.innerHTML = '<div style="padding:34px 16px;text-align:center;color:var(--g4)"><div style="font-size:34px">✓</div><div style="font-size:14px;margin-top:8px;font-weight:700">No open field actions</div><div style="font-size:12px;margin-top:4px">Use Field Log after scouting, irrigation, fertilizer and spray decisions.</div></div>';
      return;
    }
    if(!pending.length) {
      el.innerHTML = filterHtml + '<div style="padding:30px 16px;text-align:center;color:var(--g4)"><div style="font-size:28px">🔎</div><div style="font-size:14px;margin-top:8px;font-weight:800;color:var(--g7)">No operations match this filter</div><div style="font-size:12px;margin-top:4px">Tap another crop/cycle or Clear to show all engine actions.</div></div>';
      return;
    }
    const todayItems = pending.filter(e => e.dateSort <= today());
    const upcoming = pending.filter(e => e.dateSort > today());
    const urgentFiltered = pending.filter(e => e.severity === 'HIGH').length;
    const cycleCount = activeOpsCycles(s).length;
    let html = filterHtml + `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 12px">
      <div style="background:#fff;border:1px solid var(--g2);border-radius:9px;padding:8px;text-align:center"><div style="font-size:16px;font-weight:800;color:var(--rd)">${urgentFiltered}</div><div style="font-size:9px;color:var(--g4)">Urgent</div></div>
      <div style="background:#fff;border:1px solid var(--g2);border-radius:9px;padding:8px;text-align:center"><div style="font-size:16px;font-weight:800;color:var(--gm)">${cycleCount}</div><div style="font-size:9px;color:var(--g4)">Cycles</div></div>
      <div style="background:#fff;border:1px solid var(--g2);border-radius:9px;padding:8px;text-align:center"><div style="font-size:16px;font-weight:800;color:var(--bl)">${filteredObservationCount()}</div><div style="font-size:9px;color:var(--g4)">Field Logs</div></div>
    </div>`;
    if(todayItems.length) html += '<div style="font-size:11px;font-weight:800;color:var(--rd);text-transform:uppercase;padding:10px 16px 6px">Today / Overdue</div>' + todayItems.map(renderEventCard).join('');
    if(upcoming.length) html += '<div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;padding:10px 16px 6px">Upcoming</div>' + upcoming.slice(0, 20).map(renderEventCard).join('');
    el.innerHTML = html;
  }

  function renderEventCard(e) {
    const st = SEV[e.severity] || SEV.INFO;
    const meta = TYPE_META[e.type] || {icon:'•', label:e.type};
    return `<div style="background:${st.bg};border-left:3px solid ${st.border};border-radius:10px;padding:11px 12px;margin:0 12px 7px">
      <div style="display:flex;gap:8px;align-items:flex-start">
        <div style="flex:1;min-width:0">
          <div style="font-size:12px;font-weight:800;color:${st.text}">${meta.icon} ${escHtml(e.title)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px">
            ${e.crop ? `<span style="font-size:10px;background:var(--gp);color:var(--gm);border-radius:9px;padding:2px 7px">${escHtml(e.crop)}</span>` : ''}
            ${e.fields.length ? `<span style="font-size:10px;color:var(--g4)">${escHtml(e.fields.join(', '))}</span>` : ''}
            ${e.logged ? '<span style="font-size:10px;background:var(--gp);color:var(--gm);border-radius:9px;padding:2px 7px">logged</span>' : ''}
          </div>
          <div style="font-size:11px;color:var(--g7);margin-top:4px;line-height:1.5">${escHtml(e.detail)}</div>
          ${e.actionHint ? `<div style="font-size:10px;color:var(--g4);margin-top:4px;line-height:1.45">${escHtml(e.actionHint)}</div>` : ''}
          ${renderEventButtons(e)}
        </div>
        <div style="font-size:10px;color:var(--g4);font-weight:700;white-space:nowrap">${fmtDateShort(e.date)}</div>
      </div>
    </div>`;
  }

  function renderEventButtons(e) {
    if(e.logged) return '';
    if(e.type === 'FINANCE') return `<div style="display:flex;gap:6px;margin-top:8px"><button onclick="${e.pid ? `khOpenPartyPage('${e.pid}')` : 'khOpenForecast()'}" style="border:1px solid var(--bl);background:var(--bll);color:var(--bl);border-radius:8px;padding:6px 9px;font-size:11px;font-weight:800;font-family:var(--fn);cursor:pointer">${e.pid ? 'Open in Khata' : 'Open forecast'}</button></div>`;
    const quickLabel = e.type === 'IRRIGATION' ? '✓ Done' : (e.type === 'SCOUTING' || e.type === 'DISEASE' || e.type === 'WEED') ? '✓ Clear' : '';
    return `<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">
      ${quickLabel ? `<button onclick="ENGINE.quickTick('${e.key}')" style="border:1px solid var(--gl);background:var(--gp);color:var(--gm);border-radius:8px;padding:6px 9px;font-size:11px;font-weight:800;font-family:var(--fn);cursor:pointer">${quickLabel}</button>` : ''}
      <button onclick="ENGINE.openEventLog('${e.key}')" style="border:1px solid var(--bl);background:var(--bll);color:var(--bl);border-radius:8px;padding:6px 9px;font-size:11px;font-weight:800;font-family:var(--fn);cursor:pointer">Log Result</button>
    </div>`;
  }

  function renderCalendars(el, s) {
    const sections = [
      ['stageCal','Crop Stage Calendar','#388e3c'],
      ['irrigationCal','Irrigation Calendar','#1565c0'],
      ['fertilizerCal','Fertilizer Calendar','#2e7d32'],
      ['sprayCal','Spray / PHI / Resistance Calendar','#880e4f'],
      ['scoutingCal','Pest Scouting Calendar','#6a1b9a'],
      ['diseaseCal','Disease Risk Calendar','#8d6e63'],
      ['climateCal','Climate Risk Calendar','#1976d2'],
      ['weedCal','Weed Management Calendar','#5d4037'],
      ['harvestCal','Harvest Calendar','#1b5e20'],
    ];
    el.innerHTML = sections.map(([key, title, color]) => {
      const list = s.multiCalendar[key] || [];
      if(!list.length) {
        return `<div style="margin-bottom:8px">
          <div style="font-size:11px;font-weight:800;text-transform:uppercase;padding:12px 16px 6px;color:var(--g4)">${title}</div>
          <div style="background:#fff;border-left:3px solid ${color};border-radius:8px;padding:9px 12px;margin:0 12px 5px">
            <div style="font-size:12px;font-weight:700;color:var(--g4)">No active events</div>
            <div style="font-size:10px;color:var(--g4);margin-top:2px">This calendar will populate from crop cycles, field logs, weather, and ledger activity.</div>
          </div>
        </div>`;
      }
      return `<div style="margin-bottom:8px">
        <div style="font-size:11px;font-weight:800;text-transform:uppercase;padding:12px 16px 6px;color:var(--g4)">${title}</div>
        ${list.slice(0, 8).map(item => `<div style="background:#fff;border-left:3px solid ${color};border-radius:8px;padding:9px 12px;margin:0 12px 5px">
          <div style="display:flex;justify-content:space-between;gap:8px">
            <div style="flex:1;min-width:0">
              <div style="font-size:12px;font-weight:800;color:var(--g7)">${escHtml(item.label)}${item.logged ? ' <span style="font-size:9px;color:var(--gm)">logged</span>' : ''}</div>
              <div style="font-size:10px;color:var(--g4);margin-top:2px">${escHtml(item.detail || '')}</div>
              ${item.fields?.length ? `<div style="font-size:10px;color:var(--gl);margin-top:2px">${escHtml(item.fields.join(', '))}</div>` : ''}
            </div>
            <div style="font-size:11px;font-weight:800;color:${color};white-space:nowrap">${fmtDateShort(item.date)}</div>
          </div>
        </div>`).join('')}
      </div>`;
    }).join('') || '<div style="padding:32px;text-align:center;color:var(--g4)">No calendar events yet.</div>';
  }

  function renderCyclesTab(el, s) {
    if(!s.cycleComputations.length) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)">No supported active cycles. Add one of the nine supported crops.</div>';
      return;
    }
    el.innerHTML = s.cycleComputations.map(cc => {
      const c = cc.cycle, st = cc.stages, prof = profile(c.crop), obs = cc.actual.lastObservation;
      return `<div class="card" style="margin:0 12px 10px">
        <div style="display:flex;justify-content:space-between;gap:10px">
          <div><div style="font-size:15px;font-weight:800">${cropEmoji(c.crop)} ${escHtml(c.crop)}</div><div style="font-size:11px;color:var(--g4)">${escHtml(c.fields.join(', '))}</div></div>
          <div style="text-align:right"><div style="font-size:12px;font-weight:800;color:var(--bl)">${escHtml(st.currentStage)}</div><div style="font-size:10px;color:var(--g4)">Day ${st.daysSinceSow ?? '-'}</div></div>
        </div>
        <div style="height:6px;background:var(--g2);border-radius:4px;margin:9px 0 4px;overflow:hidden"><div style="height:100%;width:${st.stageProgress}%;background:var(--gl)"></div></div>
        <div style="display:flex;justify-content:space-between;font-size:9px;color:var(--g4)"><span>${st.stageProgress}% complete</span><span>${st.daysToHarvest !== null ? st.daysToHarvest + 'd to harvest' : 'Harvest not set'}</span></div>
        <div style="font-size:11px;color:var(--g7);line-height:1.5;margin-top:8px"><b>Crop focus:</b> ${escHtml(prof.focus)}<br><b>Rule:</b> ${escHtml(prof.sprayRule)}</div>
        <div style="font-size:10px;color:var(--g4);line-height:1.5;margin-top:5px">${prof.sensitivities.map(escHtml).join(' · ')}</div>
        <div style="font-size:11px;margin-top:8px;background:var(--g1);border-radius:8px;padding:7px 8px;color:var(--g7)">
          Actuals: Irr ${cc.actual.lastIrrigation ? fmtDateShort(cc.actual.lastIrrigation) : '-'} · Fert ${cc.actual.lastFertilizer ? fmtDateShort(cc.actual.lastFertilizer) : '-'} · Spray ${cc.actual.lastSpray ? fmtDateShort(cc.actual.lastSpray) : '-'}<br>
          Last field log: ${obs ? `${escHtml(obs.kind)} ${obs.pest ? '(' + escHtml(obs.pest) + ')' : ''} on ${fmtDateShort(obs.date)}` : 'none'}
        </div>
      </div>`;
    }).join('');
  }

  function renderResistance(el, s) {
    const recs = Object.values(s.resistanceData.memory || {});
    if(!recs.length) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)">No spray history yet. Log active ingredient after every spray.</div>';
      return;
    }
    const warnHtml = s.resistanceData.warnings.length ? '<div style="font-size:11px;font-weight:800;color:var(--rd);text-transform:uppercase;padding:12px 16px 6px">Warnings</div>' + s.resistanceData.warnings.map(w => `<div style="background:var(--rl);border-left:3px solid var(--rd);border-radius:8px;padding:10px 12px;margin:0 12px 6px"><div style="font-size:12px;font-weight:800;color:var(--rd)">${escHtml(w.group)} x${w.count}</div><div style="font-size:11px;color:var(--g7)">${escHtml(w.message)}</div></div>`).join('') : '';
    el.innerHTML = warnHtml + '<div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;padding:12px 16px 6px">Chemistry Memory</div>' + recs.map(r => `<div class="card-sm" style="margin:0 12px 6px"><div style="font-size:12px;font-weight:800">${escHtml(r.field)} · ${escHtml(r.crop)}</div><div style="font-size:11px;color:var(--g4);margin-top:2px">${r.sprayCount} sprays · Last ${r.lastSprayDate ? fmtDateShort(r.lastSprayDate) : '-'}</div><div style="font-size:11px;color:var(--g7);margin-top:4px">${escHtml(r.chemicals.join(', ') || 'No chemical parsed')}</div><div style="font-size:10px;color:var(--g4);margin-top:2px">${escHtml(Object.entries(r.groups).map(([g,c]) => `${g} x${c}`).join(', '))}</div></div>`).join('');
  }

  function renderFieldLog(el, s) {
    const logs = [...(S.fieldObservations || [])].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 60);
    if(!logs.length) {
      el.innerHTML = '<div style="padding:32px;text-align:center;color:var(--g4)"><div style="font-size:32px">✓</div><div style="font-size:13px;margin-top:8px">No field results logged yet.<br>Use Log Result on engine actions after scouting or field work.</div></div>';
      return;
    }
    el.innerHTML = logs.map(o => `<div class="card-sm" style="margin:0 12px 6px;border-left:3px solid ${o.thresholdExceeded ? 'var(--rd)' : 'var(--gl)'}">
      <div style="display:flex;justify-content:space-between;gap:8px">
        <div style="flex:1;min-width:0">
          <div style="font-size:12px;font-weight:800">${escHtml(o.kind || 'Field Log')}${o.pest ? ' · ' + escHtml(o.pest) : ''}</div>
          <div style="font-size:11px;color:var(--g4);margin-top:2px">${escHtml(o.crop || '')}${o.fields?.length ? ' · ' + escHtml(o.fields.join(', ')) : ''}</div>
          ${o.note ? `<div style="font-size:11px;color:var(--g7);line-height:1.45;margin-top:4px">${escHtml(o.note)}</div>` : ''}
          <div style="font-size:10px;color:${o.thresholdExceeded ? 'var(--rd)' : 'var(--gm)'};font-weight:800;margin-top:3px">${o.thresholdExceeded ? 'Threshold exceeded' : 'Below threshold / checked'}</div>
        </div>
        <div style="text-align:right;flex-shrink:0"><div style="font-size:10px;color:var(--g4);font-weight:800">${fmtDateShort(o.date)}</div><button onclick="ENGINE.deleteObservation('${o.id}')" style="margin-top:4px;background:none;border:none;color:var(--rd);font-size:11px;cursor:pointer">Del</button></div>
      </div>
    </div>`).join('');
  }

  function switchEngineTabV2(tab) {
    ensureEngineTabs();
    document.querySelectorAll('#engine-tabs .section-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab));
    renderEnginePageV2();
  }

  function pruneOpsCycleFilter() {
    const cropSet = new Set(opsCropFilter);
    if(!cropSet.size) return;
    const s = getStateV2();
    const allowed = new Set((s.cycleComputations || []).filter(cc => cropSet.has(cc.cycle.crop)).map(cc => cc.cycle.id));
    opsCycleFilter = opsCycleFilter.filter(id => allowed.has(id));
  }

  function toggleOpsCrop(encodedCrop) {
    const crop = decodeURIComponent(encodedCrop || '');
    if(!crop) return;
    opsCropFilter = opsCropFilter.includes(crop)
      ? opsCropFilter.filter(c => c !== crop)
      : [...opsCropFilter, crop];
    pruneOpsCycleFilter();
    renderEnginePageV2();
  }

  function clearOpsCropFilter() {
    opsCropFilter = [];
    renderEnginePageV2();
  }

  function toggleOpsCycle(encodedId) {
    const id = decodeURIComponent(encodedId || '');
    if(!id) return;
    opsCycleFilter = opsCycleFilter.includes(id)
      ? opsCycleFilter.filter(x => x !== id)
      : [...opsCycleFilter, id];
    renderEnginePageV2();
  }

  function clearOpsCycleFilter() {
    opsCycleFilter = [];
    renderEnginePageV2();
  }

  function clearOpsFilters() {
    opsCropFilter = [];
    opsCycleFilter = [];
    renderEnginePageV2();
  }

  function resolveEvent(key) {
    return stateBox.eventIndex[key] || getStateV2().dailyTimeline.find(e => e.key === key) || null;
  }

  function openEventLog(key) {
    const e = resolveEvent(key);
    if(!e) { if(typeof toast === 'function') toast('Event no longer active'); return; }
    const defaultKind = e.operation || (e.type === 'IRRIGATION' ? 'Irrigation' : e.type === 'FERTILIZER' ? 'Fertilizer' : e.type === 'SPRAY' ? 'Spray' : e.type === 'WEED' ? 'Weed Check' : e.type === 'DISEASE' ? 'Disease Check' : 'Scouting');
    const kinds = ['Scouting','Disease Check','Weed Check','Irrigation','Fertilizer','Spray','Weather Action','Stage Check','Harvest'];
    document.getElementById('generic-modal-title').textContent = 'Log Field Result';
    document.getElementById('generic-modal-body').innerHTML = `
      <div style="background:var(--g1);border-radius:10px;padding:10px 12px;margin-bottom:10px">
        <div style="font-size:12px;font-weight:800;color:var(--g7)">${escHtml(e.title)}</div>
        <div style="font-size:11px;color:var(--g4);margin-top:3px;line-height:1.45">${escHtml(e.crop || 'Farm')} ${e.fields.length ? '· ' + escHtml(e.fields.join(', ')) : ''}</div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="eng-log-date" value="${today()}"></div>
        <div class="fg"><label class="fl">Result Type</label><select class="fsel" id="eng-log-kind">${kinds.map(k => `<option ${k === defaultKind ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      </div>
      <div class="fg"><label class="fl">Pest / Disease / Issue</label><input class="fi" id="eng-log-pest" value="${escHtml(e.pest || '')}" placeholder="optional"></div>
      <div class="frow">
        <div class="fg"><label class="fl">Count / Severity</label><input class="fi" id="eng-log-count" placeholder="e.g. 3/leaf, 5%, low"></div>
        <div class="fg"><label class="fl">Cost (Rs)</label><input class="fi" type="number" id="eng-log-cost" placeholder="0"></div>
      </div>
      <label style="display:flex;gap:8px;align-items:center;background:var(--bll);border-radius:9px;padding:9px 10px;color:var(--bl);font-size:12px;font-weight:800;margin-bottom:10px">
        <input type="checkbox" id="eng-log-threshold" style="width:18px;height:18px;accent-color:var(--bl)"> Threshold exceeded / action needed
      </label>
      <div class="fg"><label class="fl">Field Result / Notes</label><textarea class="fi" id="eng-log-note" rows="3" style="resize:none" placeholder="What did you see or do?">${escHtml(e.actionHint || '')}</textarea></div>
      <button class="btn-p mt8" onclick="ENGINE.saveEventLog('${key}')">✓ Save Result</button>
      <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
    document.getElementById('generic-modal').classList.remove('hidden');
  }

  function saveEventLog(key) {
    const e = resolveEvent(key);
    if(!e) return;
    const kind = document.getElementById('eng-log-kind')?.value || 'Scouting';
    const date = document.getElementById('eng-log-date')?.value || today();
    const pest = document.getElementById('eng-log-pest')?.value.trim() || e.pest || '';
    const count = document.getElementById('eng-log-count')?.value.trim() || '';
    const cost = parseFloat(document.getElementById('eng-log-cost')?.value) || 0;
    const thresholdExceeded = !!document.getElementById('eng-log-threshold')?.checked;
    const note = document.getElementById('eng-log-note')?.value.trim() || '';
    if(!S.fieldObservations) S.fieldObservations = [];
    const obs = { id:typeof uid === 'function' ? uid() : 'obs' + Date.now(), eventKey:key, kind, date, crop:e.crop, cycleId:e.cycle || '', fields:e.fields || [], pest, count, threshold:e.threshold || '', thresholdExceeded, note, source:'engine', ts:Date.now() };
    S.fieldObservations.unshift(obs);

    const createsActivity = ['Irrigation','Fertilizer','Spray','Weather Action','Harvest'].includes(kind);
    if(createsActivity) {
      const type = kind === 'Weather Action' ? 'Weather Action' : kind;
      const ownerPct = typeof arrangementOwnerPct === 'function' ? arrangementOwnerPct(e.cycle || '', e.fields || [], e.crop || '', date) : 50;
      const act = {
        id:typeof uid === 'function' ? uid() : 'act' + Date.now(),
        engineEventKey:key,
        fieldObservationId:obs.id,
        type,
        fields:e.fields || [],
        crop:e.crop || '',
        cycleId:e.cycle || '',
        amount:cost,
        unit:type === 'Harvest' ? 'Maund' : 'Rs',
        date,
        note:[e.title, pest, count, note].filter(Boolean).join(' - '),
        ownerPct,
        partnerPct:100 - ownerPct,
        laborPartnerOnly:false, laborOwnerOnly:false,
        paidBy:'owner',
        weatherTrigger:e.type === 'CLIMATE' ? e.title : '',
        weatherActionType:kind,
        weatherConditions:(typeof getCurrentWeatherSnapshot === 'function' ? getCurrentWeatherSnapshot() : ''),
        weatherOutcome:note,
      };
      if(typeof syncCycleFromActivity === 'function') syncCycleFromActivity(act);
      S.activities.unshift(act);
    }
    if(typeof save === 'function') save();
    if(typeof closeGenericModal === 'function') closeGenericModal();
    recomputeV2();
    renderEngineDashStripV2();
    renderEnginePageV2();
    if(typeof renderDash === 'function') renderDash();
    if(typeof toast === 'function') toast('✓ Field result logged');
  }

  function quickTick(key) {
    const e = resolveEvent(key);
    if(!e) return;
    if(e.type === 'FERTILIZER' || e.type === 'SPRAY' || e.type === 'PHI') {
      openEventLog(key);
      return;
    }
    if(!S.fieldObservations) S.fieldObservations = [];
    const kind = e.type === 'IRRIGATION' ? 'Irrigation' : e.type === 'WEED' ? 'Weed Check' : e.type === 'DISEASE' ? 'Disease Check' : e.type === 'STAGE' ? 'Stage Check' : 'Scouting';
    const obs = { id:typeof uid === 'function' ? uid() : 'obs' + Date.now(), eventKey:key, kind, date:today(), crop:e.crop, cycleId:e.cycle || '', fields:e.fields || [], pest:e.pest || '', count:'clear', threshold:e.threshold || '', thresholdExceeded:false, note:'Ticked clear/done from Farm Intelligence.', source:'engine', ts:Date.now() };
    S.fieldObservations.unshift(obs);
    if(kind === 'Irrigation') {
      const date = today();
      const ownerPct = typeof arrangementOwnerPct === 'function' ? arrangementOwnerPct(e.cycle || '', e.fields || [], e.crop || '', date) : 50;
      const act = { id:typeof uid === 'function' ? uid() : 'act' + Date.now(), engineEventKey:key, fieldObservationId:obs.id, type:'Irrigation', fields:e.fields || [], crop:e.crop || '', cycleId:e.cycle || '', amount:0, unit:'money', isMoney:true, date, note:e.title + ' - ticked done from Farm Intelligence', ownerPct, partnerPct:100 - ownerPct, laborPartnerOnly:false, laborOwnerOnly:false, paidBy:'owner' };
      if(typeof syncCycleFromActivity === 'function') syncCycleFromActivity(act);
      S.activities.unshift(act);
    }
    if(typeof save === 'function') save();
    recomputeV2();
    renderEngineDashStripV2();
    renderEnginePageV2();
    if(typeof renderDash === 'function') renderDash();
    if(typeof toast === 'function') toast('✓ Logged');
  }

  function deleteObservation(id) {
    if(!confirm('Delete this field log?')) return;
    S.fieldObservations = (S.fieldObservations || []).filter(o => o.id !== id);
    if(typeof save === 'function') save();
    recomputeV2();
    renderEnginePageV2();
    if(typeof toast === 'function') toast('Field log deleted');
  }

  function onWeatherUpdateV2() {
    recomputeV2();
    renderEngineDashStripV2();
    if(document.getElementById('page-engine')?.classList.contains('active')) renderEnginePageV2();
  }

  Object.assign(ENGINE, {
    recompute:recomputeV2,
    getState:getStateV2,
    onWeatherUpdate:onWeatherUpdateV2,
    renderEngineDashStrip:renderEngineDashStripV2,
    renderEnginePage:renderEnginePageV2,
    switchEngineTab:switchEngineTabV2,
    toggleOpsCrop,
    clearOpsCropFilter,
    toggleOpsCycle,
    clearOpsCycleFilter,
    clearOpsFilters,
    openEventLog,
    saveEventLog,
    quickTick,
    deleteObservation,
  });
})();
