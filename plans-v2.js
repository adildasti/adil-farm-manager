// ================================================================
// VILLICUS — UNIFIED CROP SEASON PLANNER v1.0
// plans-v2.js — Drop-in replacement for the Plans page logic
//
// Features:
//   • Multi-field selector with live total-acres calculation
//   • 10 crops: Cotton, Wheat, Rice, Maize, Sesame, Sunflower,
//     Canola, Mustard, Onion, Mung Bean
//   • Every crop fully staged from land prep → harvest
//   • Each stage row: input, dose/ac (editable), rate/ac (editable),
//     total quantity, total cost — all auto-calculated
//   • "0 qty" checkbox to skip an application
//   • Running per-acre and total cost summaries
//   • Save plans to localStorage via S.cropSeasonPlans
//   • Backward compatible — old Fertilizer/Irrigation/Pest tabs kept
// ================================================================

// ----------------------------------------------------------------
// MASTER CROP STAGE DEFINITIONS
// Each stage entry:
//   stage      : crop growth stage label
//   activity   : type of operation (Land Prep, Seed, Fertilizer,
//                Irrigation, Spray/Pesticide, Weedicide, Labor, Harvest)
//   item       : product / operation name
//   unit       : unit of dose (bag, kg, ml, litre, count, hr, -)
//   dosePerAc  : default dose / qty per acre (number)
//   ratePerUnit: default price per unit in Rs (number)
//   note       : agronomic tip
//   critical   : boolean — highlight as must-not-skip
// ----------------------------------------------------------------
const CROP_SEASON_DATA = {

  // ════════════════════════════════════════════════════════════
  // COTTON  (Kharif · Sow Apr-May · Harvest Oct-Nov · ~165 days)
  // ════════════════════════════════════════════════════════════
  'Cotton': {
    emoji: '🪴', season: 'Kharif', days: 165, sowWindow: 'Apr 15 – May 15',
    stages: [
      // ── LAND PREPARATION ──
      { stage:'Land Prep', activity:'Land Prep', item:'Deep ploughing (chisel plow)', unit:'acre', dosePerAc:1, ratePerUnit:1800, note:'Break hardpan. Aim 25–30 cm depth.', critical:true },
      { stage:'Land Prep', activity:'Land Prep', item:'Rotavation × 2 passes', unit:'acre', dosePerAc:1, ratePerUnit:1200, note:'Fine tilth; moisture retention.', critical:false },
      { stage:'Land Prep', activity:'Land Prep', item:'Bed forming / ridging', unit:'acre', dosePerAc:1, ratePerUnit:800, note:'Ridge spacing 75–90 cm for plant density.', critical:false },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal, pre-sowing)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'Incorporate before bed forming.', critical:true },
      { stage:'Land Prep', activity:'Irrigation', item:'Pre-sowing irrigation (rauni)', unit:'acre', dosePerAc:1, ratePerUnit:400, note:'Wet soil to 15 cm before sowing.', critical:true },
      // ── SEED & SOWING ──
      { stage:'Sowing', activity:'Seed', item:'BT Cotton seed (CIM-573/CIM-632)', unit:'kg', dosePerAc:2.5, ratePerUnit:3200, note:'Treated seed; 2–3 seeds/hill at 30 cm spacing.', critical:true },
      { stage:'Sowing', activity:'Spray', item:'Imidacloprid 70WG (seed treatment)', unit:'g', dosePerAc:5, ratePerUnit:40, note:'Systemic seed treatment against early whitefly and jassid.', critical:true },
      // ── EMERGENCE (7–20 d) ──
      { stage:'Emergence', activity:'Irrigation', item:'Emergence irrigation (light)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Furrow irrigate; avoid flooding hills.', critical:true },
      { stage:'Emergence', activity:'Labor', item:'Gap filling / re-sowing', unit:'acre', dosePerAc:1, ratePerUnit:600, note:'Fill gaps within 10 days of sowing.', critical:false },
      { stage:'Emergence', activity:'Weedicide', item:'Pendimethalin 33EC (pre-emergence)', unit:'litre', dosePerAc:1, ratePerUnit:900, note:'Apply within 3 days of sowing before emergence.', critical:false },
      // ── VEGETATIVE (20–60 d) ──
      { stage:'Vegetative', activity:'Fertilizer', item:'Urea (split 1)', unit:'bag', dosePerAc:1, ratePerUnit:5500, note:'Side dress at knee-high with 2nd irrigation.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'2nd irrigation (vegetative)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Every 14–16 days depending on heat.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'3rd irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Monitor soil moisture; avoid wilting.', critical:false },
      { stage:'Vegetative', activity:'Spray', item:'Imidacloprid 200SL (whitefly/jassid)', unit:'ml', dosePerAc:200, ratePerUnit:5, note:'Scout first — apply if >10 whitefly/leaf or EIL reached.', critical:false },
      { stage:'Vegetative', activity:'Spray', item:'Spinosad 45SC (thrips)', unit:'ml', dosePerAc:100, ratePerUnit:15, note:'Apply if thrips >5/growing tip on 20% plants.', critical:false },
      { stage:'Vegetative', activity:'Weedicide', item:'MSMA 72SL or Haloxyfop (grass weeds)', unit:'ml', dosePerAc:500, ratePerUnit:2.5, note:'Apply at 4–6 leaf stage of weeds.', critical:false },
      // ── SQUARING (60–90 d) ──
      { stage:'Squaring', activity:'Irrigation', item:'4th irrigation (squaring)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Critical: do not stress at square initiation.', critical:true },
      { stage:'Squaring', activity:'Fertilizer', item:'Urea (split 2)', unit:'bag', dosePerAc:0.75, ratePerUnit:5500, note:'At squaring with irrigation.', critical:true },
      { stage:'Squaring', activity:'Spray', item:'Acetamiprid 20SP (jassid/whitefly)', unit:'g', dosePerAc:100, ratePerUnit:7.5, note:'Rotate MoA from imidacloprid.', critical:false },
      { stage:'Squaring', activity:'Spray', item:'Buprofezin 25WP (mealy bug / BPH)', unit:'g', dosePerAc:400, ratePerUnit:2.5, note:'Scout mealybug colonies on stems.', critical:false },
      { stage:'Squaring', activity:'Irrigation', item:'5th irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Every 12 days at squaring stage.', critical:false },
      // ── FLOWERING (90–110 d) ──
      { stage:'Flowering', activity:'Irrigation', item:'6th irrigation (flowering)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Most critical irrigation; never skip.', critical:true },
      { stage:'Flowering', activity:'Spray', item:'Emamectin Benzoate 19EC (pink bollworm)', unit:'ml', dosePerAc:150, ratePerUnit:8, note:'First spray at 5% open flowers.', critical:true },
      { stage:'Flowering', activity:'Spray', item:'Lambda-cyhalothrin 2.5EC (spodoptera)', unit:'ml', dosePerAc:200, ratePerUnit:4, note:'Check for FAW egg masses on lower leaves.', critical:false },
      { stage:'Flowering', activity:'Fertilizer', item:'SOP (Potassium sulfate)', unit:'bag', dosePerAc:0.5, ratePerUnit:6000, note:'Improves fiber quality and boll retention.', critical:false },
      { stage:'Flowering', activity:'Irrigation', item:'7th irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'10–12 day interval at peak flowering.', critical:false },
      // ── BOLL DEVELOPMENT (110–140 d) ──
      { stage:'Boll Dev', activity:'Irrigation', item:'8th irrigation (boll development)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Critical for boll sizing and lint %.', critical:true },
      { stage:'Boll Dev', activity:'Spray', item:'Chlorpyrifos 40EC + Cypermethrin (boll complex)', unit:'ml', dosePerAc:500, ratePerUnit:2.5, note:'Mix if pink bollworm + spodoptera co-present.', critical:false },
      { stage:'Boll Dev', activity:'Spray', item:'Profenofos 50EC (mites + bollworm)', unit:'ml', dosePerAc:500, ratePerUnit:3, note:'Apply if mite infestation > threshold.', critical:false },
      { stage:'Boll Dev', activity:'Fertilizer', item:'MOP (Muriate of Potash) — maturity fert', unit:'bag', dosePerAc:0.5, ratePerUnit:2800, note:'Supports final boll fill; optional if SOP already applied.', critical:false },
      { stage:'Boll Dev', activity:'Irrigation', item:'9th irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Last heavy irrigation before boll opening.', critical:false },
      // ── BOLL OPENING (140–165 d) ──
      { stage:'Boll Opening', activity:'Irrigation', item:'10th irrigation (light — if dry)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Light watering only; excess moisture causes staining.', critical:false },
      { stage:'Boll Opening', activity:'Spray', item:'Ethephon 39SL (boll opener)', unit:'ml', dosePerAc:300, ratePerUnit:4, note:'Optional — use to push opening if monsoon delays.', critical:false },
      // ── HARVEST ──
      { stage:'Harvest', activity:'Labor', item:'First picking (hand harvest)', unit:'acre', dosePerAc:1, ratePerUnit:3500, note:'Pick open bolls; 2–3 pickings typical.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Second picking', unit:'acre', dosePerAc:1, ratePerUnit:3000, note:'2–3 weeks after first picking.', critical:false },
      { stage:'Harvest', activity:'Labor', item:'Third picking + stubble clearing', unit:'acre', dosePerAc:1, ratePerUnit:2500, note:'Clear stalks promptly — IPM hygiene for next crop.', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // WHEAT  (Rabi · Sow Nov · Harvest Apr · ~130 days)
  // ════════════════════════════════════════════════════════════
  'Wheat': {
    emoji: '🌾', season: 'Rabi', days: 130, sowWindow: 'Nov 1 – Nov 30',
    stages: [
      { stage:'Land Prep', activity:'Land Prep', item:'Ploughing + rotavation', unit:'acre', dosePerAc:1, ratePerUnit:2000, note:'Fine seedbed; 15 cm depth optimal.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'Broadcast and incorporate before sowing.', critical:true },
      { stage:'Land Prep', activity:'Spray', item:'Chlorpyrifos 40EC (termite/soil pest)', unit:'litre', dosePerAc:2, ratePerUnit:700, note:'Soil drench; apply pre-sowing if termite history.', critical:false },
      { stage:'Sowing', activity:'Seed', item:'Wheat seed (NARC-2009/Akbar-2019)', unit:'kg', dosePerAc:50, ratePerUnit:80, note:'Treated; drill at 2–3 cm depth. 50 kg/ac for timely sow.', critical:true },
      { stage:'Sowing', activity:'Spray', item:'Thiram 75WP (seed treatment / smut)', unit:'g', dosePerAc:125, ratePerUnit:3.2, note:'2.5 g/kg seed to prevent loose smut.', critical:true },
      { stage:'Germination', activity:'Irrigation', item:'1st irrigation (germination / emergence)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Light irrigation 4–5 days after sowing.', critical:true },
      { stage:'Tillering', activity:'Fertilizer', item:'Urea (split 1 — CRI stage)', unit:'bag', dosePerAc:1, ratePerUnit:5500, note:'Crown Root Initiation ~21 days; most responsive nitrogen timing.', critical:true },
      { stage:'Tillering', activity:'Irrigation', item:'2nd irrigation (tillering)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 21; synchronize with urea application.', critical:true },
      { stage:'Tillering', activity:'Weedicide', item:'Isoproturon 50WP + 2,4-D (narrow + broad weeds)', unit:'kg', dosePerAc:0.75, ratePerUnit:1200, note:'Apply 25–35 DAS; do not apply during frost.', critical:true },
      { stage:'Tillering', activity:'Spray', item:'Imidacloprid 200SL (aphid early control)', unit:'ml', dosePerAc:150, ratePerUnit:5, note:'Scout at tillering; apply if >10 aphid/tiller.', critical:false },
      { stage:'Jointing', activity:'Irrigation', item:'3rd irrigation (jointing)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 50–55.', critical:true },
      { stage:'Jointing', activity:'Fertilizer', item:'Urea (split 2 — jointing)', unit:'bag', dosePerAc:0.5, ratePerUnit:5500, note:'Apply with 3rd irrigation.', critical:true },
      { stage:'Jointing', activity:'Spray', item:'Propiconazole 25EC (yellow rust)', unit:'ml', dosePerAc:200, ratePerUnit:4.75, note:'Preventive at jointing if rust-prone season.', critical:false },
      { stage:'Heading', activity:'Irrigation', item:'4th irrigation (flag leaf / boot stage)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 75–80; critical for spike development.', critical:true },
      { stage:'Heading', activity:'Spray', item:'Lambda-cyhalothrin 2.5EC (aphid peak)', unit:'ml', dosePerAc:150, ratePerUnit:4, note:'Apply if >20 aphid/spike at heading.', critical:false },
      { stage:'Heading', activity:'Spray', item:'Tebuconazole 25WG (loose smut / Karnal bunt)', unit:'g', dosePerAc:250, ratePerUnit:6, note:'Curative if smut symptoms appear at heading.', critical:false },
      { stage:'Grain Fill', activity:'Irrigation', item:'5th irrigation (grain fill)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 90–100; last major irrigation.', critical:true },
      { stage:'Grain Fill', activity:'Fertilizer', item:'SOP foliar 0-0-50 (potash)', unit:'kg', dosePerAc:0.5, ratePerUnit:2000, note:'Optional; improves grain weight if soil K is low.', critical:false },
      { stage:'Maturity', activity:'Irrigation', item:'6th irrigation (optional — dry spring)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Only if April temperatures >38°C and rainfall absent.', critical:false },
      { stage:'Harvest', activity:'Labor', item:'Combine harvesting', unit:'acre', dosePerAc:1, ratePerUnit:2200, note:'Harvest at 20% grain moisture; avoid shattering.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Bagging and weighing', unit:'maund', dosePerAc:30, ratePerUnit:30, note:'Estimated 28–35 Mnd/ac depending on variety.', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // RICE  (Kharif · Transplant Jun-Jul · Harvest Oct · ~125 days)
  // ════════════════════════════════════════════════════════════
  'Rice': {
    emoji: '🍚', season: 'Kharif', days: 115, sowWindow: 'Nursery: May 10–12 · Transplant: Jun 25–28 · HARD DEADLINE: Jul 1',
    stages: [
      // ── NURSERY — starts May 10–12, HARD DEADLINE ──
      { stage:'Nursery', activity:'Seed', item:'Rice nursery seed — select variety (1509 / PB-1885 / 1847 / 1121)', unit:'kg', dosePerAc:8, ratePerUnit:180, note:'Variety duration guide: 1509 = 115d (harvest Oct 5–15), PB-1885 = 120d (harvest Oct 10–20), 1121 = 130d (harvest Oct 20–Nov 1), 1847 = 148d (harvest Nov 1–15). Earlier transplant = earlier harvest = lower cold-weather and stem-borer risk for all varieties. Soak seed overnight, keep in wet sack 24h, then broadcast.', critical:true },
      { stage:'Nursery', activity:'Land Prep', item:'Nursery bed prep — 5 marla per acre (puddled)', unit:'acre', dosePerAc:0.05, ratePerUnit:3000, note:'5 marla nursery per acre of paddy. Nursery takes 45 days — work backwards from your transplant target to set the nursery start date. Near water source essential — May/June heat demands daily watering. Rotavate, flood, puddle to mud, level perfectly.', critical:true },
      { stage:'Nursery', activity:'Irrigation', item:'Nursery water maintenance — 2–3 inches standing', unit:'acre', dosePerAc:1, ratePerUnit:200, note:'Maintain 2–3 inches standing water continuously — May heat evaporates water rapidly. Check DAILY. Nursery drying = seedling death.', critical:true },
      { stage:'Nursery', activity:'Fertilizer', item:'DAP — nursery top dress (500g per marla)', unit:'kg', dosePerAc:3, ratePerUnit:140, note:'3 kg/nursery area at 10 DAS. Do not over-fertilize — thick seedlings are harder to transplant.', critical:false },
      // ── MOONG FIELD CLEARANCE ──
      { stage:'Land Prep', activity:'Labor', item:'Remove moong straw — field clear for paddy', unit:'acre', dosePerAc:1, ratePerUnit:600, note:'Remove moong straw IMMEDIATELY after harvest. Paddy land prep must begin within 24–48 hours. Window between moong harvest and transplant deadline is narrow — every day counts.', critical:true },
      // ── MAIN FIELD PREP ──
      { stage:'Land Prep', activity:'Land Prep', item:'First flood + puddling (2–3 tractor passes)', unit:'acre', dosePerAc:1, ratePerUnit:2500, note:'Deep irrigation immediately after moong harvest. Allow 24h standing water. Puddle 2–3 passes in wet mud. Level surface precisely — high spots dry out, low spots drown plants.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'Zinc Sulphate — 5 kg/ac at puddling (MANDATORY)', unit:'kg', dosePerAc:5, ratePerUnit:120, note:'MANDATORY — Taunsa clay is zinc-deficient. Paddy without zinc shows stunted growth and pale leaves regardless of other fertilization. Apply during puddling into standing water.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal — pre-transplant)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'Broadcast into 5 cm standing water before transplant — incorporates into mud.', critical:true },
      // ── TRANSPLANT — Jun 25–28, HARD DEADLINE Jul 1 ──
      { stage:'Transplant', activity:'Labor', item:'Transplanting — evening preferred', unit:'acre', dosePerAc:1, ratePerUnit:3500, note:'Transplant in evening to reduce wilting. 2–3 seedlings per hill, 20×15 cm spacing. 45-day nursery ready. Earlier transplant gives all varieties more time before cold weather — aim for June if rotation allows.', critical:true },
      { stage:'Transplant', activity:'Irrigation', item:'Maintain 5 cm standing water (7 days post-transplant)', unit:'acre', dosePerAc:1, ratePerUnit:400, note:'Keep flooded 7 days for establishment. Tillering requires constant moisture — maintain 2–3 inches.', critical:true },
      // ── TILLERING ──
      { stage:'Tillering', activity:'Fertilizer', item:'Urea Split 1 — Day 25 post-transplant', unit:'bag', dosePerAc:1, ratePerUnit:5500, note:'Apply into standing water at Day 25 (tillering stage). Critical for tiller number.', critical:true },
      { stage:'Tillering', activity:'Spray', item:'Stem Borer Spray 1 — Chlorpyrifos 40EC (Day 25)', unit:'ml', dosePerAc:250, ratePerUnit:2.5, note:'Day 25 post-transplant. On-time Jun transplanting means harvest before cold-weather stem borer 2nd generation. This spray handles 1st generation.', critical:true },
      { stage:'Tillering', activity:'Weedicide', item:'Pretilachlor 5G (in standing water)', unit:'kg', dosePerAc:5, ratePerUnit:220, note:'Apply 4–5 DAT in standing water. Most effective rice herbicide. Do not drain field after application.', critical:true },
      { stage:'Tillering', activity:'Irrigation', item:'Flood irrigation cycle (tillering)', unit:'acre', dosePerAc:1, ratePerUnit:400, note:'Maintain 5–8 cm water; top up every 3–4 days. Use monsoon water where available.', critical:true },
      // ── PANICLE INITIATION ──
      { stage:'Panicle Init', activity:'Fertilizer', item:'Urea Split 2 — Day 55–60 (panicle stage)', unit:'bag', dosePerAc:1, ratePerUnit:5500, note:'Apply at panicle initiation — needed for grain filling. NO urea after this point — causes hollow/chalky grain.', critical:true },
      { stage:'Panicle Init', activity:'Spray', item:'Stem Borer Spray 2 — Day 50', unit:'ml', dosePerAc:250, ratePerUnit:2.5, note:'Second stem borer spray at Day 50. After this, on-time harvest eliminates cold-weather borer risk entirely.', critical:true },
      { stage:'Panicle Init', activity:'Spray', item:'Buprofezin 25WP (BPH — brown planthopper)', unit:'g', dosePerAc:400, ratePerUnit:2.25, note:'Scout base stems; act immediately at first hopper burn sign — delay of 48h causes irreversible damage.', critical:false },
      // ── BOOTING / HEADING ──
      { stage:'Heading', activity:'Spray', item:'Tricyclazole 75WP — PREVENTIVE blast spray (booting)', unit:'g', dosePerAc:200, ratePerUnit:3.75, note:'MANDATORY preventive at booting/panicle emergence. Neck blast = total crop failure. Do not skip even if no symptoms visible.', critical:true },
      { stage:'Heading', activity:'Irrigation', item:'Booting water — mandatory (Day 55–65)', unit:'acre', dosePerAc:1, ratePerUnit:400, note:'Water shortage at booting = fewer grains per panicle. Never let field dry at heading — spikelet sterility risk.', critical:true },
      // ── FLOWERING ──
      { stage:'Flowering', activity:'Irrigation', item:'Flowering water — MUST NEVER RUN OUT', unit:'acre', dosePerAc:1, ratePerUnit:400, note:'Water must NEVER run out at flowering — drought stress during anthesis = sterile flowers = empty grains. Most critical single stage in paddy.', critical:true },
      // ── GRAIN FILL ──
      { stage:'Grain Fill', activity:'Irrigation', item:'Alternate wetting-drying (AWD) grain fill', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'AWD: irrigate, let soil crack slightly, re-irrigate. Saves water, deepens roots. Days 30–90 post-transplant.', critical:true },
      // ── MATURITY ──
      { stage:'Maturity', activity:'Irrigation', item:'Stop irrigation — 10 days before harvest (Oct 1–3)', unit:'acre', dosePerAc:1, ratePerUnit:0, note:'Stop Oct 1–3 (10 days before harvest). Grain hardens faster, lodging risk drops, combine can access field.', critical:true },
      // ── HARVEST — Oct 5–12, before cold weather ──
      { stage:'Harvest', activity:'Labor', item:'Combine harvest — timing depends on variety + transplant date', unit:'acre', dosePerAc:1, ratePerUnit:2800, note:'Harvest window is calculated from your transplant date + variety duration. 1509 transplanted Jun 25 → harvest ~Oct 5–15. 1847 transplanted Jun 25 → harvest ~Nov 15. Earlier transplant shifts all these earlier. Harvest at 80% golden panicles. Target 35–45 maund/ac.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Drying to 14% moisture — bagging', unit:'maund', dosePerAc:40, ratePerUnit:40, note:'Dry grain to 14% before storage or sale. No spray within 14 days of harvest — residues remain in grain.', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // MAIZE  (Kharif/Spring · Sow Feb-Mar or Jul-Aug · ~110 days)
  // ════════════════════════════════════════════════════════════
  'Maize': {
    emoji: '🌽', season: 'Kharif', days: 110, sowWindow: 'Feb 15–Mar 31 (spring) or Jul 15–Aug 10 (kharif)',
    stages: [
      { stage:'Land Prep', activity:'Land Prep', item:'Ploughing + rotavation', unit:'acre', dosePerAc:1, ratePerUnit:2000, note:'Well-drained seedbed; ridges 75 cm apart.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'Broadcast and incorporate pre-sowing.', critical:true },
      { stage:'Land Prep', activity:'Irrigation', item:'Pre-sowing irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Bring soil to field capacity.', critical:true },
      { stage:'Sowing', activity:'Seed', item:'Hybrid maize seed (Pioneer/FH-949)', unit:'kg', dosePerAc:8, ratePerUnit:700, note:'Plant at 25 cm spacing on ridge; 1–2 seeds/hill.', critical:true },
      { stage:'Germination', activity:'Irrigation', item:'1st irrigation (germination)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Light irrigation 5–6 DAS.', critical:true },
      { stage:'Germination', activity:'Weedicide', item:'Atrazine 50WP (pre-emergence)', unit:'kg', dosePerAc:0.6, ratePerUnit:900, note:'Apply within 3 days of sowing before germination.', critical:false },
      { stage:'Vegetative', activity:'Fertilizer', item:'Urea (split 1 — knee-high V5)', unit:'bag', dosePerAc:1, ratePerUnit:5500, note:'Side dress at V5 (knee-high) with 2nd irrigation.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'2nd irrigation (knee-high)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 20–25.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'3rd irrigation (whorl)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 35.', critical:false },
      { stage:'Vegetative', activity:'Spray', item:'Emamectin Benzoate 19EC (fall army worm)', unit:'ml', dosePerAc:150, ratePerUnit:8, note:'MANDATORY — scout whorl from Day 10. Apply at first damage.', critical:true },
      { stage:'Vegetative', activity:'Spray', item:'Chlorantraniliprole 18.5SC (stem borer)', unit:'ml', dosePerAc:100, ratePerUnit:18, note:'Apply at 4–6 leaf stage if borer damage seen.', critical:false },
      { stage:'Tasseling', activity:'Fertilizer', item:'Urea (split 2 — pre-tassel)', unit:'bag', dosePerAc:0.75, ratePerUnit:5500, note:'Most critical N timing for grain yield.', critical:true },
      { stage:'Tasseling', activity:'Irrigation', item:'4th irrigation (tasseling — critical)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Never miss — pollen shed requires adequate moisture.', critical:true },
      { stage:'Silking', activity:'Irrigation', item:'5th irrigation (silking)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Within 3 days of silk emergence.', critical:true },
      { stage:'Silking', activity:'Spray', item:'Mancozeb 80WP (leaf blight / gray leaf spot)', unit:'g', dosePerAc:500, ratePerUnit:0.8, note:'Apply at silking if blight lesions appear.', critical:false },
      { stage:'Grain Fill', activity:'Irrigation', item:'6th irrigation (grain fill)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 75–80.', critical:true },
      { stage:'Grain Fill', activity:'Irrigation', item:'7th irrigation (late grain fill)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 90; skip if monsoon adequate.', critical:false },
      { stage:'Maturity', activity:'Irrigation', item:'Final irrigation (optional)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Only if very dry; stop 15 days before harvest.', critical:false },
      { stage:'Harvest', activity:'Labor', item:'Ear picking + husking', unit:'acre', dosePerAc:1, ratePerUnit:2500, note:'Harvest at 30–35% moisture; dry to 14%.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Shelling + bagging', unit:'maund', dosePerAc:55, ratePerUnit:30, note:'Expected 45–65 Mnd/ac for hybrid varieties.', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // SESAME  (Kharif · Sow Jun-Jul · Harvest Sep · ~90 days)
  // ════════════════════════════════════════════════════════════
  'Sesame': {
    emoji: '🌿', season: 'Kharif', days: 90, sowWindow: 'Jun 15 – Jul 10',
    stages: [
      { stage:'Land Prep', activity:'Land Prep', item:'Light ploughing + levelling', unit:'acre', dosePerAc:1, ratePerUnit:1500, note:'Sesame needs well-drained, fine seedbed. Avoid waterlogging.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal)', unit:'bag', dosePerAc:0.75, ratePerUnit:6200, note:'0.75 bag/ac; sesame is moderate feeder.', critical:true },
      { stage:'Land Prep', activity:'Irrigation', item:'Pre-sowing light irrigation', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Moist tilth; do not over-wet — sesame hates standing water.', critical:true },
      { stage:'Sowing', activity:'Seed', item:'Sesame seed (TH-6 / TS-5)', unit:'kg', dosePerAc:2, ratePerUnit:400, note:'2 kg/ac; mix with sand for even broadcast. Thin to 15 cm later.', critical:true },
      { stage:'Germination', activity:'Irrigation', item:'Germination irrigation (very light)', unit:'acre', dosePerAc:1, ratePerUnit:200, note:'Light sprinkle 5 DAS; heavy water kills seedlings.', critical:true },
      { stage:'Seedling', activity:'Labor', item:'Thinning to 15 cm spacing', unit:'acre', dosePerAc:1, ratePerUnit:800, note:'10–14 DAS; leave 1 strong plant per 15 cm.', critical:true },
      { stage:'Vegetative', activity:'Fertilizer', item:'Urea (split 1)', unit:'bag', dosePerAc:0.5, ratePerUnit:5500, note:'At 20–25 DAS with 2nd irrigation.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'2nd irrigation (vegetative)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 18–22; furrow irrigate only.', critical:true },
      { stage:'Vegetative', activity:'Spray', item:'Acetamiprid 20SP (whitefly / aphid)', unit:'g', dosePerAc:100, ratePerUnit:7.5, note:'Scout from Day 15; apply if >10 insects/growing tip.', critical:false },
      { stage:'Flowering', activity:'Irrigation', item:'3rd irrigation (flowering)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 38–42; most critical for capsule set.', critical:true },
      { stage:'Flowering', activity:'Fertilizer', item:'Borax foliar spray (boron deficiency)', unit:'g', dosePerAc:250, ratePerUnit:2.4, note:'Prevents flower drop; 250 g in 100L water.', critical:false },
      { stage:'Flowering', activity:'Spray', item:'Dimethoate 40EC (gall midge / thrips)', unit:'ml', dosePerAc:400, ratePerUnit:1.75, note:'Apply if flower damage or gall midge infestation seen.', critical:false },
      { stage:'Capsule Dev', activity:'Irrigation', item:'4th irrigation (capsule fill)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 60–65; light irrigation only — avoid lodging.', critical:true },
      { stage:'Capsule Dev', activity:'Spray', item:'Chlorpyrifos 40EC (capsule borer)', unit:'ml', dosePerAc:400, ratePerUnit:1.8, note:'Apply only if borer damage > 5% capsules.', critical:false },
      { stage:'Maturity', activity:'Irrigation', item:'Final irrigation stop (7 days pre-harvest)', unit:'acre', dosePerAc:0, ratePerUnit:0, note:'Stop all irrigation; let crop dry. Risk: capsule shattering if delayed.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Manual harvest (cut & bundle)', unit:'acre', dosePerAc:1, ratePerUnit:2500, note:'Harvest when 75% capsules turn yellow-brown. Stack upright to dry.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Threshing + cleaning', unit:'maund', dosePerAc:6, ratePerUnit:150, note:'5–8 Mnd/ac expected. Dry to <8% moisture before storage.', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // SUNFLOWER  (Spring: Feb-Mar or Kharif: Jul-Aug · ~105 days)
  // ════════════════════════════════════════════════════════════
  'Sunflower': {
    emoji: '🌻', season: 'Kharif/Spring', days: 105, sowWindow: 'Feb 15–Mar 20 (spring) or Jul 15–Aug 5 (kharif)',
    stages: [
      { stage:'Land Prep', activity:'Land Prep', item:'Ploughing + rotavation', unit:'acre', dosePerAc:1, ratePerUnit:1800, note:'Medium-depth seedbed; ridges 60–75 cm.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'Broadcast and incorporate.', critical:true },
      { stage:'Land Prep', activity:'Irrigation', item:'Pre-sowing irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Adequate soil moisture for germination.', critical:true },
      { stage:'Sowing', activity:'Seed', item:'Sunflower hybrid seed (Hysun-33/Parsun-3)', unit:'kg', dosePerAc:2, ratePerUnit:1800, note:'2 kg/ac; plant 1 seed/hill at 30 cm × 60 cm.', critical:true },
      { stage:'Germination', activity:'Irrigation', item:'1st irrigation (germination)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Light irrigation 5–6 DAS.', critical:true },
      { stage:'Vegetative', activity:'Fertilizer', item:'Urea (split 1 — V4 stage)', unit:'bag', dosePerAc:1, ratePerUnit:5500, note:'At 4-leaf stage with 2nd irrigation.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'2nd irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 18–22.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'3rd irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 35.', critical:false },
      { stage:'Vegetative', activity:'Spray', item:'Imidacloprid 200SL (aphids early)', unit:'ml', dosePerAc:150, ratePerUnit:5, note:'Apply if aphid colonies on growing tips.', critical:false },
      { stage:'Budding', activity:'Fertilizer', item:'Urea (split 2 — budding)', unit:'bag', dosePerAc:0.5, ratePerUnit:5500, note:'Last N application; do not apply after bud stage.', critical:true },
      { stage:'Budding', activity:'Irrigation', item:'4th irrigation (budding)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Critical for head size development.', critical:true },
      { stage:'Flowering', activity:'Irrigation', item:'5th irrigation (flowering — critical)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Most critical irrigation; never miss at full bloom.', critical:true },
      { stage:'Flowering', activity:'Spray', item:'Mancozeb 80WP (Alternaria blight)', unit:'g', dosePerAc:500, ratePerUnit:0.8, note:'Preventive if humid; blight spreads fast at flowering.', critical:false },
      { stage:'Flowering', activity:'Spray', item:'Lambda-cyhalothrin 2.5EC (head moth)', unit:'ml', dosePerAc:200, ratePerUnit:4, note:'Apply if moths laying on heads; protect seed fill.', critical:false },
      { stage:'Seed Fill', activity:'Irrigation', item:'6th irrigation (seed fill)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 80–85; last major irrigation.', critical:true },
      { stage:'Maturity', activity:'Irrigation', item:'Stop irrigation (15 days pre-harvest)', unit:'acre', dosePerAc:0, ratePerUnit:0, note:'Allow natural drying; head should turn brown-yellow.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Head cutting + threshing', unit:'acre', dosePerAc:1, ratePerUnit:2800, note:'Harvest when back of head is yellow; 12–14% seed moisture.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Bagging and drying', unit:'maund', dosePerAc:15, ratePerUnit:50, note:'Expected 12–18 Mnd/ac for irrigated hybrid.', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // CANOLA  (Rabi · Sow Oct · Harvest Feb-Mar · ~120 days)
  // ════════════════════════════════════════════════════════════
  'Canola': {
    emoji: '🛢️', season: 'Rabi', days: 120, sowWindow: 'Oct 1 – Nov 10',
    stages: [
      { stage:'Land Prep', activity:'Land Prep', item:'Ploughing + fine tilth (rotavation)', unit:'acre', dosePerAc:1, ratePerUnit:1800, note:'Fine seedbed critical — tiny canola seed needs good contact.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'Incorporate before sowing.', critical:true },
      { stage:'Land Prep', activity:'Irrigation', item:'Pre-sowing irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Moist seedbed for canola germination.', critical:true },
      { stage:'Sowing', activity:'Seed', item:'Canola/Rapeseed seed (Dunkeld/Faisal Canola)', unit:'kg', dosePerAc:1.5, ratePerUnit:600, note:'1.5 kg/ac; drill or broadcast at 1–2 cm depth.', critical:true },
      { stage:'Germination', activity:'Irrigation', item:'1st irrigation (germination)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Light irrigation 5–6 DAS.', critical:true },
      { stage:'Rosette', activity:'Fertilizer', item:'Urea (split 1 — rosette)', unit:'bag', dosePerAc:0.75, ratePerUnit:5500, note:'At 4–6 leaf rosette stage.', critical:true },
      { stage:'Rosette', activity:'Irrigation', item:'2nd irrigation (rosette)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 25–30.', critical:true },
      { stage:'Rosette', activity:'Spray', item:'Dimethoate 40EC (aphid — early rosette)', unit:'ml', dosePerAc:400, ratePerUnit:1.75, note:'Scout aphids on leaves; apply if colony forming.', critical:false },
      { stage:'Bolting', activity:'Irrigation', item:'3rd irrigation (bolting)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 45–50; canola prone to drought at bolting.', critical:true },
      { stage:'Bolting', activity:'Spray', item:'Spinosad 45SC (diamond back moth)', unit:'ml', dosePerAc:100, ratePerUnit:15, note:'DBM damages bolts and buds; apply if defoliation >25%.', critical:false },
      { stage:'Flowering', activity:'Irrigation', item:'4th irrigation (flowering — critical)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Never miss; canola loses pods if water-stressed at bloom.', critical:true },
      { stage:'Flowering', activity:'Fertilizer', item:'Urea (split 2 — flowering)', unit:'bag', dosePerAc:0.5, ratePerUnit:5500, note:'Last N split; with 4th irrigation.', critical:true },
      { stage:'Flowering', activity:'Spray', item:'Mancozeb 80WP (Alternaria pod canker)', unit:'g', dosePerAc:500, ratePerUnit:0.8, note:'Preventive if humid spells during flowering.', critical:false },
      { stage:'Pod Fill', activity:'Irrigation', item:'5th irrigation (pod fill)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 85–90; critical for seed weight.', critical:true },
      { stage:'Pod Fill', activity:'Spray', item:'Lambda-cyhalothrin (pod midge / aphid peak)', unit:'ml', dosePerAc:150, ratePerUnit:4, note:'Scout aphid surge at pod stage; avoid late-season contact.', critical:false },
      { stage:'Maturity', activity:'Irrigation', item:'Stop irrigation (12 days pre-harvest)', unit:'acre', dosePerAc:0, ratePerUnit:0, note:'Stop water early; canola shatters if over-dried by machine.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Swathing (cut and windrow)', unit:'acre', dosePerAc:1, ratePerUnit:1500, note:'Swath at 30–40% green pods; combine after 7–10 days.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Combine threshing + bagging', unit:'maund', dosePerAc:10, ratePerUnit:80, note:'Expected 8–14 Mnd/ac. Dry to <8% for storage.', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // MUSTARD  (Rabi · Sow Oct-Nov · Harvest Feb-Mar · ~120 days)
  // ════════════════════════════════════════════════════════════
  'Mustard': {
    emoji: '🌼', season: 'Rabi', days: 120, sowWindow: 'Oct 1 – Nov 10',
    stages: [
      { stage:'Land Prep', activity:'Land Prep', item:'Ploughing + rotavation', unit:'acre', dosePerAc:1, ratePerUnit:1800, note:'Fine tilth; mustard germinates from small seed.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'Broadcast and incorporate.', critical:true },
      { stage:'Land Prep', activity:'Irrigation', item:'Pre-sowing irrigation', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Moist seedbed.', critical:true },
      { stage:'Sowing', activity:'Seed', item:'Mustard seed (Desi Sarson/Tohfan)', unit:'kg', dosePerAc:2, ratePerUnit:280, note:'2 kg/ac broadcast or drill at 1–2 cm.', critical:true },
      { stage:'Germination', activity:'Irrigation', item:'1st irrigation (germination)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Light; day 5–6.', critical:true },
      { stage:'Rosette', activity:'Fertilizer', item:'Urea (split 1 — rosette)', unit:'bag', dosePerAc:0.75, ratePerUnit:5500, note:'At 4–5 leaf stage.', critical:true },
      { stage:'Rosette', activity:'Irrigation', item:'2nd irrigation', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 25–30.', critical:true },
      { stage:'Rosette', activity:'Spray', item:'Dimethoate 40EC (aphid — early)', unit:'ml', dosePerAc:400, ratePerUnit:1.75, note:'Mustard aphid peaks at rosette → flowering.', critical:false },
      { stage:'Bolting', activity:'Irrigation', item:'3rd irrigation (bolting)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 40–45.', critical:true },
      { stage:'Bolting', activity:'Spray', item:'Spinosad 45SC (diamond back moth)', unit:'ml', dosePerAc:100, ratePerUnit:15, note:'DBM causes major damage to bolts.', critical:false },
      { stage:'Flowering', activity:'Irrigation', item:'4th irrigation (flowering — critical)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Critical for silique set.', critical:true },
      { stage:'Flowering', activity:'Fertilizer', item:'Urea (split 2 — flowering)', unit:'bag', dosePerAc:0.5, ratePerUnit:5500, note:'With 4th irrigation.', critical:true },
      { stage:'Flowering', activity:'Spray', item:'Imidacloprid 200SL (aphid peak at flowering)', unit:'ml', dosePerAc:150, ratePerUnit:5, note:'Aphid peak at flowering; apply only if >10 aphid/tip.', critical:false },
      { stage:'Pod Fill', activity:'Irrigation', item:'5th irrigation (pod fill)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Day 80–85.', critical:true },
      { stage:'Pod Fill', activity:'Spray', item:'Mancozeb 80WP (Alternaria)', unit:'g', dosePerAc:500, ratePerUnit:0.8, note:'Preventive spray if humid cold weather persists.', critical:false },
      { stage:'Maturity', activity:'Irrigation', item:'Stop irrigation (12 days pre-harvest)', unit:'acre', dosePerAc:0, ratePerUnit:0, note:'Stop water. Mustard shatters — monitor closely.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Cutting + bundling (manual)', unit:'acre', dosePerAc:1, ratePerUnit:2000, note:'Cut at 80% pod yellowing; stack and dry 5–7 days.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Threshing + bagging', unit:'maund', dosePerAc:10, ratePerUnit:80, note:'Expected 8–14 Mnd/ac. Rs 5,500/Mnd typical price.', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // ONION  (Rabi · Nursery Oct · Transplant Nov-Dec · ~150 days)
  // ════════════════════════════════════════════════════════════
  'Onion': {
    emoji: '🧅', season: 'Rabi', days: 150, sowWindow: 'Nursery: Oct · Transplant: Nov 1 – Dec 15',
    stages: [
      // ── NURSERY (–30 d) ──
      { stage:'Nursery', activity:'Seed', item:'Onion seed (Phulkara/Swat-1)', unit:'g', dosePerAc:300, ratePerUnit:0.8, note:'300 g/ac raises enough transplants. Nursery on 1/20 area.', critical:true },
      { stage:'Nursery', activity:'Land Prep', item:'Nursery bed preparation (raised beds)', unit:'acre', dosePerAc:0.05, ratePerUnit:3000, note:'Raised beds 1m wide; well-drained.', critical:true },
      { stage:'Nursery', activity:'Fertilizer', item:'DAP (nursery basal)', unit:'kg', dosePerAc:3, ratePerUnit:140, note:'3 kg/nursery area.', critical:false },
      { stage:'Nursery', activity:'Spray', item:'Carbendazim 50WP (damping off)', unit:'g', dosePerAc:50, ratePerUnit:3, note:'Drench nursery to prevent seedling damping off.', critical:true },
      // ── MAIN FIELD PREP ──
      { stage:'Land Prep', activity:'Land Prep', item:'Main field ploughing + raised bed formation', unit:'acre', dosePerAc:1, ratePerUnit:2200, note:'Raised beds 1.5m wide; deep plough 25 cm.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal — pre-transplant)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'Incorporate before transplanting.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'FYM / farmyard manure', unit:'trolley', dosePerAc:4, ratePerUnit:2500, note:'4 trolleys/ac of well-composted FYM.', critical:false },
      // ── TRANSPLANT ──
      { stage:'Transplant', activity:'Labor', item:'Transplanting labor (30–35d seedlings)', unit:'acre', dosePerAc:1, ratePerUnit:5000, note:'Manual transplant at 10×15 cm; 30-day seedlings. High labor cost.', critical:true },
      { stage:'Transplant', activity:'Irrigation', item:'1st irrigation (transplant establishment)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Immediately after transplanting.', critical:true },
      // ── ESTABLISHMENT (0–25 d) ──
      { stage:'Establishment', activity:'Labor', item:'Gap filling (7–10 DAT)', unit:'acre', dosePerAc:1, ratePerUnit:1200, note:'Replace dead transplants within 10 days.', critical:false },
      { stage:'Establishment', activity:'Irrigation', item:'2nd irrigation (establishment)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 8–10.', critical:true },
      { stage:'Establishment', activity:'Spray', item:'Spinosad 48SC (thrips — first scout)', unit:'ml', dosePerAc:100, ratePerUnit:15, note:'Scout from Day 10; onion thrips critical from establishment.', critical:false },
      // ── VEGETATIVE (25–70 d) ──
      { stage:'Vegetative', activity:'Fertilizer', item:'Urea (split 1 — vegetative)', unit:'bag', dosePerAc:0.5, ratePerUnit:5500, note:'Day 25 DAT with 3rd irrigation.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'3rd irrigation (vegetative start)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 20–25.', critical:true },
      { stage:'Vegetative', activity:'Weedicide', item:'Oxyfluorfen 23.5EC (pre-em weed)', unit:'ml', dosePerAc:400, ratePerUnit:3, note:'Apply 3–5 DAT in standing soil moisture.', critical:false },
      { stage:'Vegetative', activity:'Irrigation', item:'4th irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 40.', critical:true },
      { stage:'Vegetative', activity:'Spray', item:'Abamectin 1.8EC (thrips rotation)', unit:'ml', dosePerAc:200, ratePerUnit:8, note:'Rotate from Spinosad for MoA resistance management.', critical:false },
      { stage:'Vegetative', activity:'Spray', item:'Mancozeb 80WP (purple blotch prevention)', unit:'g', dosePerAc:500, ratePerUnit:0.8, note:'Preventive if humid/foggy nights; onion purple blotch.', critical:false },
      { stage:'Vegetative', activity:'Irrigation', item:'5th irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 55.', critical:false },
      // ── BULBING (70–110 d) ──
      { stage:'Bulbing', activity:'Fertilizer', item:'SOP (split 2 — bulbing)', unit:'bag', dosePerAc:0.5, ratePerUnit:6000, note:'SOP at bulbing promotes size and sulfur content. Do not use MOP.', critical:true },
      { stage:'Bulbing', activity:'Irrigation', item:'6th irrigation (bulbing)', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 70. Every 7–8 days at bulbing.', critical:true },
      { stage:'Bulbing', activity:'Irrigation', item:'7th irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 80.', critical:true },
      { stage:'Bulbing', activity:'Irrigation', item:'8th irrigation', unit:'acre', dosePerAc:1, ratePerUnit:350, note:'Day 90.', critical:false },
      { stage:'Bulbing', activity:'Spray', item:'Tebuconazole 25WG (downy mildew / purple blotch)', unit:'g', dosePerAc:200, ratePerUnit:6, note:'Apply if humidity > 80% for 3+ consecutive nights.', critical:false },
      { stage:'Bulbing', activity:'Spray', item:'Emamectin Benzoate 19EC (thrips at bulbing peak)', unit:'ml', dosePerAc:150, ratePerUnit:8, note:'Last resort; use only if threshold exceeded and other MoA failed.', critical:false },
      // ── MATURITY ──
      { stage:'Maturity', activity:'Irrigation', item:'Stop irrigation (10 days before harvest)', unit:'acre', dosePerAc:0, ratePerUnit:0, note:'Stop all water for neck fall and curing.', critical:true },
      // ── HARVEST ──
      { stage:'Harvest', activity:'Labor', item:'Lifting + neck cutting', unit:'acre', dosePerAc:1, ratePerUnit:4500, note:'High labor. Harvest when 50% necks have fallen.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Field curing (7 days) + grading', unit:'acre', dosePerAc:1, ratePerUnit:2000, note:'Cure in windrows; grade A/B/C for market pricing.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Bagging + transport to mandi', unit:'maund', dosePerAc:80, ratePerUnit:30, note:'Expected 60–100 Mnd/ac. Price Rs 400–1,200/Mnd (variable).', critical:false },
    ]
  },

  // ════════════════════════════════════════════════════════════
  // MUNG BEAN  (Kharif · Sow Apr-May · Harvest Jul · ~70 days)
  // ════════════════════════════════════════════════════════════
  'Mung Bean': {
    emoji: '🌿', season: 'Kharif', days: 62, sowWindow: 'Apr 18–25 (Taunsa: Apr 18–20 ideal)',
    stages: [
      // ── LAND PREP — ridge sowing mandatory for Taunsa clay ──
      { stage:'Land Prep', activity:'Land Prep', item:'Rotavation (1 pass) + stubble cut', unit:'acre', dosePerAc:1, ratePerUnit:1200, note:'ONE rotavator pass only. Deep tillage on Taunsa clay = moisture loss + surface crust. Cut wheat stubble first.', critical:true },
      { stage:'Land Prep', activity:'Land Prep', item:'Ridge forming (کٹے بنانا) — ridger/maltan hil', unit:'acre', dosePerAc:1, ratePerUnit:600, note:'MANDATORY on Taunsa clay. Ridge 15–20 cm high, 50–60 cm ridge-to-ridge. Sow on ridge top. Flat sowing = root rot guaranteed.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'DAP (basal only — at sowing)', unit:'bag', dosePerAc:1, ratePerUnit:6200, note:'ONE bag DAP only. DAP strengthens root nodules and pod set. No other fertilizer at this stage.', critical:true },
      { stage:'Land Prep', activity:'Fertilizer', item:'SOP — Potassium Sulphate (basal)', unit:'bag', dosePerAc:0.5, ratePerUnit:6000, note:'Half bag SOP/ac. Increases grain weight and disease resistance in Taunsa saline clay. No urea — ever.', critical:false },
      // ── SOWING — early morning, ridge top only ──
      { stage:'Sowing', activity:'Seed', item:'Azri Mung 2021 seed (Azri Mung 2018)', unit:'kg', dosePerAc:12, ratePerUnit:250, note:'12–15 kg/ac for ridge sowing (slightly more than flat). Sow on ridge top/slope at 3–4 cm depth. Sow 5–9 AM ONLY.', critical:true },
      { stage:'Sowing', activity:'Spray', item:'Rhizobium inoculant — seed treatment (MANDATORY)', unit:'pack', dosePerAc:1, ratePerUnit:200, note:'MANDATORY. Wet seed, coat with Rhizobium culture, dry in shade, then sow. Eliminates all urea need. Without this — mung starves or needs banned urea.', critical:true },
      // ── GERMINATION ──
      { stage:'Germination', activity:'Irrigation', item:'1st irrigation — light, furrows only (Day 2)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Give LIGHT water in furrows between ridges — 2 days after sowing. Water must NOT reach ridge top. Clay holds moisture; over-irrigation = seed rot.', critical:true },
      // ── VEGETATIVE ──
      { stage:'Vegetative', activity:'Irrigation', item:'2nd irrigation (Day 7–10)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'If temp >40°C, irrigate every 5–6 days. Water in furrows only — ridges keep roots above waterlogging.', critical:true },
      { stage:'Vegetative', activity:'Irrigation', item:'3rd irrigation (Day 18–22)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Reduce interval to 7 days if temperature exceeds 40°C consistently.', critical:false },
      { stage:'Vegetative', activity:'Spray', item:'Imidacloprid 200SL (whitefly / MYMV vector)', unit:'ml', dosePerAc:200, ratePerUnit:5, note:'Critical: Mung Yellow Mosaic Virus spreads via whitefly. Azri 2021 is partially resistant but scout every 5 days — spray at first sighting.', critical:true },
      { stage:'Vegetative', activity:'Weedicide', item:'Imazethapyr 10SL', unit:'ml', dosePerAc:600, ratePerUnit:2.5, note:'Apply 15–20 DAS. Hand-weed if visible before this — weeds compete aggressively in April heat.', critical:false },
      // ── PRE-FLOWER ──
      { stage:'Pre-Flower', activity:'Irrigation', item:'Pre-flower irrigation (Day 28–32)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Every 7–8 days. Critical preparation — moisture stress before flowering causes bud drop. Do not skip.', critical:true },
      // ── FLOWERING — most critical stage ──
      { stage:'Flowering', activity:'Irrigation', item:'Flowering irrigation (Day 35–40) — CRITICAL', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'MOST CRITICAL STAGE. Irrigate every 5–6 days during flowering. Drought during flowering = permanent yield loss. No recovery possible after flower drop.', critical:true },
      { stage:'Flowering', activity:'Irrigation', item:'2nd flowering irrigation (Day 42–45)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'Keep every 5–6 days through entire flowering period. No exceptions.', critical:true },
      { stage:'Flowering', activity:'Spray', item:'Emamectin Benzoate 0.5 g/L (aphid / pod borer prevention)', unit:'ml', dosePerAc:150, ratePerUnit:8, note:'Spray AFTER flowering begins — not before (kills pollinators). Apply at first pest sign.', critical:false },
      // ── POD FILL ──
      { stage:'Pod Fill', activity:'Irrigation', item:'Pod fill irrigation (Day 48–52)', unit:'acre', dosePerAc:1, ratePerUnit:300, note:'One more irrigation at pod fill — heavier grain weight at harvest. Last irrigation before stop.', critical:true },
      { stage:'Pod Fill', activity:'Spray', item:'Chlorpyrifos 2 mL/L (pod borer active)', unit:'ml', dosePerAc:400, ratePerUnit:1.8, note:'Apply only if pod borer above threshold. Scout for holes in pods.', critical:false },
      // ── MATURITY — monitor from Day 52, NOT Day 65 ──
      { stage:'Maturity', activity:'Irrigation', item:'STOP irrigation — pods blackening', unit:'acre', dosePerAc:0, ratePerUnit:0, note:'STOP all irrigation when pods start blackening (Day 52–55). Continued water = pod splitting and grain loss. In Taunsa heat, crop matures 55–62 days — NOT textbook 65–70.', critical:true },
      // ── HARVEST ──
      { stage:'Harvest', activity:'Labor', item:'Mung harvest — early morning (80% pods black)', unit:'acre', dosePerAc:1, ratePerUnit:3000, note:'Harvest when 80% pods are black/dark brown. Do NOT wait for 100% — late pods shatter, grain lost. Harvest in early morning — dew reduces pod shattering. Sickle or combine.', critical:true },
      { stage:'Harvest', activity:'Labor', item:'Drying + threshing + bagging', unit:'maund', dosePerAc:7, ratePerUnit:100, note:'Spread in sun 2 days before threshing. Expected 6–10 Mnd/ac. Remove straw IMMEDIATELY — paddy land prep must begin within 24–48 hours.', critical:false },
    ]
  },
};

// ---- State for the active season plan ----
let _csp = {
  selectedFields: {},    // fid → true
  crop: 'Cotton',
  sowDate: '',
  rows: [],             // working copy of stages with edits
  savedPlans: [],
};

// ---- Computed total acres ----
function _cspTotalAcres() {
  return S.fields
    .filter(f => _csp.selectedFields[f.id])
    .reduce((s, f) => s + (parseFloat(f.acres) || 0), 0);
}

// ---- Build rows from crop master data ----
// Enriches _ratePerUnit from MARKET_INTEL live data where a match exists.
// Hardcoded ratePerUnit from CROP_SEASON_DATA is always the fallback.
// User can still edit any rate manually after render.
function _cspLoadCrop(cropName) {
  if(typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.get('agronomyRegion') === 'other') return [];
  const data = CROP_SEASON_DATA[cropName];
  if (!data) return [];
  return data.stages.map((s, i) => {
    let liveRate = null;
    if (typeof MARKET_INTEL !== 'undefined') {
      try { liveRate = MARKET_INTEL.enrichPlanRow(s.item || ''); } catch(e) {}
    }
    return {
      ...s,
      id: i,
      skip: false,
      _dosePerAc: s.dosePerAc,
      _ratePerUnit: liveRate !== null ? liveRate : s.ratePerUnit,
      _rateIsLive: liveRate !== null,
    };
  });
}

// ---- Render ----
function renderCropSeasonPlan() {
  const el = document.getElementById('csp-page-content');
  if (!el) return;

  const southPunjabProfile = typeof MARKET_INTEL !== 'undefined' && !!MARKET_INTEL.isSouthPunjabMarket?.();
  if(!southPunjabProfile || afmCurrencyLabel() !== 'PKR') {
    el.innerHTML = `<div class="card" style="margin:12px;border-left:4px solid #1570a6"><div style="font-size:15px;font-weight:700;color:#145b84">Regional templates are paused</div><div style="font-size:12px;color:var(--g4);line-height:1.6;margin-top:6px">These crop plans contain South Punjab sowing dates, PKR rates, and agronomy. Use a matching South Punjab market profile with PKR to load them, or enter local advice and costs in a farm specific plan before planning field work.</div></div>`;
    return;
  }

  const totalAcres = _cspTotalAcres();
  const cropData = CROP_SEASON_DATA[_csp.crop] || {};

  // Field chips
  const fieldChips = S.fields.map(f => {
    const sel = _csp.selectedFields[f.id];
    return `<div class="fchip${sel ? ' selected' : ''}" onclick="cspToggleField('${f.id}')" style="margin-bottom:5px">
      <span class="fchn">${esc(f.name)}</span>
      <span class="fchm">${f.acres}ac · ${esc(f.location)}</span>
    </div>`;
  }).join('');

  // Crop selector
  const cropOpts = Object.keys(CROP_SEASON_DATA).map(c =>
    `<option value="${c}" ${c === _csp.crop ? 'selected' : ''}>${CROP_SEASON_DATA[c].emoji} ${c}</option>`
  ).join('');

  // Group rows by stage
  const stageGroups = {};
  _csp.rows.forEach(r => {
    if (!stageGroups[r.stage]) stageGroups[r.stage] = [];
    stageGroups[r.stage].push(r);
  });

  // Build stage sections
  const ACTIVITY_COLORS = {
    'Land Prep':  '#8d6e63',
    'Seed':       '#2e7d32',
    'Fertilizer': '#1565c0',
    'Irrigation': '#0277bd',
    'Spray':      '#c62828',
    'Weedicide':  '#6a1b9a',
    'Labor':      '#ef6c00',
    'Harvest':    '#1b5e20',
  };

  // Build mobile card list grouped by stage
  let cardRows = '';
  let prevStage = '';
  _csp.rows.forEach((r, i) => {
    const isNewStage = r.stage !== prevStage;
    const dose = parseFloat(r._dosePerAc) || 0;
    const rate = parseFloat(r._ratePerUnit) || 0;
    const costPerAc = dose * rate;
    const totalCost = costPerAc * totalAcres;
    const totalQty = dose * totalAcres;
    const actColor = ACTIVITY_COLORS[r.activity] || '#555';

    if (isNewStage) {
      if (prevStage !== '') cardRows += `</div>`; // close prev stage group
      cardRows += `
        <div class="csp-stage-label">
          <span>${esc(r.stage)}</span>
        </div>
        <div class="csp-stage-group">`;
      prevStage = r.stage;
    }

    cardRows += `
      <div class="csp-card${r.skip ? ' csp-card-skip' : ''}${r.critical ? ' csp-card-critical' : ''}">

        <!-- TOP ROW: activity badge + item name + skip toggle -->
        <div class="csp-card-top">
          <div class="csp-card-meta">
            <span class="csp-act-badge" style="background:${actColor}22;color:${actColor}">${esc(r.activity)}</span>
            ${r.critical ? `<span class="csp-critical-dot">●</span>` : ''}
          </div>
          <!-- Skip toggle -->
          <label class="csp-skip-toggle" title="Skip this input">
            <input type="checkbox" ${r.skip ? 'checked' : ''} onchange="cspToggleSkip(${i},this.checked)">
            <span class="csp-skip-track"><span class="csp-skip-thumb"></span></span>
            <span class="csp-skip-label">${r.skip ? 'Skipped' : 'Skip'}</span>
          </label>
        </div>

        <div class="csp-card-item${r.skip ? ' csp-item-muted' : ''}">${esc(r.item)}</div>
        <div class="csp-card-note">${esc(r.note)}</div>

        <!-- EDIT ROW: dose + rate inputs side by side -->
        <div class="csp-edit-row${r.skip ? ' csp-edit-disabled' : ''}">
          <div class="csp-edit-field">
            <label class="csp-edit-label">Dose / Ac</label>
            <div class="csp-edit-input-wrap">
              <input type="number" inputmode="decimal" class="csp-num-input"
                value="${r._dosePerAc}" min="0" step="0.01"
                oninput="cspUpdateRow(${i},'_dosePerAc',this.value)"
                ${r.skip ? 'disabled' : ''}>
              <span class="csp-edit-unit">${esc(r.unit)}</span>
            </div>
          </div>
          <div class="csp-edit-sep">×</div>
          <div class="csp-edit-field">
            <label class="csp-edit-label">Rate / Unit (Rs) ${r._rateIsLive ? '<span style="font-size:9px;background:#e3f2fd;color:#1565c0;padding:1px 5px;border-radius:8px;font-weight:700;vertical-align:middle">📊 Live</span>' : ''}</label>
            <div class="csp-edit-input-wrap">
              <input type="number" inputmode="decimal" class="csp-num-input"
                value="${r._ratePerUnit}" min="0" step="1"
                oninput="cspUpdateRow(${i},'_ratePerUnit',this.value)"
                ${r.skip ? 'disabled' : ''}>
            </div>
          </div>
        </div>

        <!-- COST ROW: computed outputs -->
        ${r.skip ? `
          <div class="csp-cost-row csp-cost-skipped">— skipped —</div>
        ` : `
          <div class="csp-cost-row">
            <div class="csp-cost-cell">
              <span class="csp-cost-label">Cost/Ac</span>
              <span class="csp-cost-val" id="csp-cpa-${i}">${fmtRs(costPerAc)}</span>
            </div>
            <div class="csp-cost-divider"></div>
            <div class="csp-cost-cell">
              <span class="csp-cost-label">Total Qty</span>
              <span class="csp-cost-val csp-qty" id="csp-qty-${i}">${totalQty > 0 ? totalQty.toFixed(1) + ' ' + r.unit : '—'}</span>
            </div>
            <div class="csp-cost-divider"></div>
            <div class="csp-cost-cell">
              <span class="csp-cost-label">Total Cost</span>
              <span class="csp-cost-val csp-total" id="csp-tot-${i}">${fmtRs(totalCost)}</span>
            </div>
          </div>
        `}
      </div>`;
  });
  if (prevStage !== '') cardRows += `</div>`; // close last stage group

  // Summary
  const activeRows = _csp.rows.filter(r => !r.skip);
  const totalCostPerAc = activeRows.reduce((s, r) => s + (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0), 0);
  const grandTotal = totalCostPerAc * totalAcres;

  // By category summary
  const byCat = {};
  activeRows.forEach(r => {
    const cat = r.activity;
    const cost = (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0);
    byCat[cat] = (byCat[cat] || 0) + cost;
  });
  const catSummary = Object.entries(byCat)
    .sort((a, b) => b[1] - a[1])
    .map(([cat, cost]) => {
      const pct = totalCostPerAc > 0 ? Math.round(cost / totalCostPerAc * 100) : 0;
      const color = ACTIVITY_COLORS[cat] || '#555';
      return `<div style="display:flex;align-items:center;gap:6px;margin-bottom:5px">
        <div style="width:10px;height:10px;border-radius:50%;background:${color};flex-shrink:0"></div>
        <div style="flex:1;font-size:12px;color:var(--gl)">${cat}</div>
        <div style="font-size:12px;font-weight:700;color:var(--gl)">${fmtRs(cost)}/ac</div>
        <div style="font-size:11px;color:var(--g4);width:32px;text-align:right">${pct}%</div>
      </div>`;
    }).join('');

  el.innerHTML = `
    <div style="padding:0 12px 24px">

      <!-- CROP SELECTOR -->
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Step 1 · Select Crop</div>
        <select class="fsel" id="csp-crop" onchange="cspChangeCrop(this.value)" style="font-size:15px;font-weight:700">${cropOpts}</select>
        <div style="font-size:11px;color:var(--g4);margin-top:6px">
          ${cropData.emoji || ''} <strong>${_csp.crop}</strong> · ${cropData.season || ''} · ${cropData.days || 0} days · Sow: ${cropData.sowWindow || '—'}
        </div>
      </div>

      <!-- FIELD SELECTOR -->
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Step 2 · Select Fields</div>
          <div style="font-size:13px;font-weight:800;color:var(--gm)">
            ${totalAcres > 0 ? totalAcres.toFixed(2) + ' acres selected' : 'No fields selected'}
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">${fieldChips}</div>
        ${totalAcres > 0 ? `<div style="margin-top:8px;padding:8px 10px;background:var(--gll);border-radius:8px;font-size:12px;color:var(--gm);font-weight:700">
          ✓ ${totalAcres.toFixed(2)} acres · All costs calculated for this total area
        </div>` : ''}
      </div>

      <!-- SOW DATE -->
      <div style="display:flex;gap:8px;margin-bottom:10px">
        <div class="fg" style="flex:1">
          <label class="fl">Sow / Start Date</label>
          <input class="fi" type="date" id="csp-sow-date" value="${_csp.sowDate}" oninput="_csp.sowDate=this.value">
        </div>
      </div>

      <!-- CARD LIST -->
      <div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px">Step 3 · Review & Adjust Stage-wise Plan</div>
      <div style="font-size:11px;color:var(--g4);margin-bottom:10px;line-height:1.5">
        💡 Tap any number to edit dose or rate. Toggle <strong>Skip</strong> to exclude. Costs update live.
      </div>

      ${(typeof MARKET_INTEL !== 'undefined' && !MARKET_INTEL.isCacheStale())
        ? `<div style="background:#e3f2fd;border-radius:9px;padding:9px 12px;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div style="font-size:11px;color:#1565c0">📊 Price book rates applied · ${MARKET_INTEL.getCacheAge()} · Rates marked <strong>Live</strong> come from your price book</div>
            <button onclick="cspRefreshMarketRates()" style="background:#1976d2;color:#fff;border:none;border-radius:7px;padding:5px 10px;font-size:11px;font-weight:700;cursor:pointer;font-family:var(--fn);white-space:nowrap">🔄 Refresh</button>
          </div>`
        : `<div style="background:var(--al);border-radius:9px;padding:9px 12px;margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div style="font-size:11px;color:#856404">📊 Using default rates. Add your prices in the Market page to update costs</div>
            <button onclick="cspRefreshMarketRates()" style="background:#e65100;color:#fff;border:none;border-radius:7px;padding:5px 10px;font-size:11px;font-weight:700;cursor:pointer;font-family:var(--fn);white-space:nowrap">📡 Fetch</button>
          </div>`
      }

      <div id="csp-tbody">${cardRows}</div>

      <!-- SUMMARY CARDS -->
      <div style="margin-top:14px;display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div style="background:var(--g1);border-radius:12px;padding:14px">
          <div style="font-size:11px;color:var(--g4);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Cost per Acre</div>
          <div style="font-size:26px;font-weight:800;color:var(--gm)" id="csp-val-cpa">${fmtRs(totalCostPerAc)}</div>
          <div style="font-size:11px;color:var(--g4);margin-top:2px">${activeRows.length} active inputs / ${_csp.rows.length} total</div>
        </div>
        <div style="background:var(--gll);border-radius:12px;padding:14px;border:1.5px solid var(--gm)">
          <div style="font-size:11px;color:var(--gm);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Total Season Cost</div>
          <div style="font-size:26px;font-weight:800;color:var(--gm)" id="csp-val-gt">${fmtRs(grandTotal)}</div>
          <div style="font-size:11px;color:var(--gm);margin-top:2px">${totalAcres.toFixed(2)} acres</div>
        </div>
      </div>

      <!-- CATEGORY BREAKDOWN -->
      ${catSummary ? `<div style="background:var(--g1);border-radius:12px;padding:14px;margin-top:8px">
        <div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Cost Breakdown by Category</div>
        ${catSummary}
      </div>` : ''}

      <!-- ACTIONS -->
      <div style="display:flex;gap:8px;margin-top:14px">
        <button class="btn-p" style="flex:1" onclick="cspSavePlan()">💾 Save Plan</button>
        <button class="btn-s" style="flex:1" onclick="cspShareWhatsApp()">📤 WhatsApp</button>
      </div>

    </div>`;
}

function cspChangeCrop(crop) {
  _csp.crop = crop;
  _csp.rows = _cspLoadCrop(crop);
  renderCropSeasonPlan();
}

// Fetch fresh market prices then re-apply to current plan rows
async function cspRefreshMarketRates() {
  if (typeof MARKET_INTEL === 'undefined') { toast('⚠️ Market intelligence not loaded'); return; }
  toast('Reloading your price book…');
  try {
    await MARKET_INTEL.forceRefresh('market-page-body');
    // Re-apply live rates to current rows without resetting user-edited doses
    _csp.rows = _csp.rows.map(r => {
      let liveRate = null;
      try { liveRate = MARKET_INTEL.enrichPlanRow(r.item || ''); } catch(e) {}
      return {
        ...r,
        _ratePerUnit: liveRate !== null ? liveRate : r._ratePerUnit,
        _rateIsLive: liveRate !== null,
      };
    });
    renderCropSeasonPlan();
    // Also update mandi prices in analytics
    if (typeof window.renderMandiPricesLive === 'function') window.renderMandiPricesLive();
    toast('✅ Plan rates updated from live market data');
  } catch(err) {
    toast('⚠️ Market fetch failed: ' + err.message);
  }
}

function cspToggleField(fid) {
  if (_csp.selectedFields[fid]) delete _csp.selectedFields[fid];
  else _csp.selectedFields[fid] = true;
  renderCropSeasonPlan();
}

function cspUpdateRow(i, key, val) {
  // Preserve empty string during typing; compute numerics from stored value safely
  _csp.rows[i][key] = (val === '' || val === null || val === undefined) ? '' : (isNaN(parseFloat(val)) ? 0 : parseFloat(val));
  cspRecalcTotals();
}

function cspRecalcTotals() {
  const totalAcres = _cspTotalAcres();
  const activeRows = _csp.rows.filter(r => !r.skip);
  const totalCostPerAc = activeRows.reduce((s, r) => s + (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0), 0);
  const grandTotal = totalCostPerAc * totalAcres;

  // Update summary card values
  const elCpa = document.getElementById('csp-val-cpa');
  const elGt  = document.getElementById('csp-val-gt');
  if (elCpa) elCpa.textContent = fmtRs(totalCostPerAc);
  if (elGt)  elGt.textContent  = fmtRs(grandTotal);

  // Update per-row card cost cells (avoid full re-render on every keystroke)
  _csp.rows.forEach((r, i) => {
    if (r.skip) return;
    const dose      = parseFloat(r._dosePerAc)   || 0;
    const rate      = parseFloat(r._ratePerUnit)  || 0;
    const costPerAc = dose * rate;
    const totalCost = costPerAc * totalAcres;
    const totalQty  = dose * totalAcres;
    const elC = document.getElementById('csp-cpa-' + i);
    const elQ = document.getElementById('csp-qty-' + i);
    const elT = document.getElementById('csp-tot-' + i);
    if (elC) elC.textContent = fmtRs(costPerAc);
    if (elQ) elQ.textContent = totalQty > 0 ? totalQty.toFixed(1) + ' ' + r.unit : '—';
    if (elT) elT.textContent = fmtRs(totalCost);
  });
}

function cspToggleSkip(i, val) {
  _csp.rows[i].skip = val;
  renderCropSeasonPlan();
}

function cspSavePlan() {
  const fields = Object.keys(_csp.selectedFields);
  if (!fields.length) { toast('⚠️ Select at least one field'); return; }
  if (!S.cropSeasonPlans) S.cropSeasonPlans = [];
  const fieldNames = fields.map(fid => S.fields.find(f => f.id === fid)?.name || fid);
  const totalAcres = _cspTotalAcres();
  const activeRows = _csp.rows.filter(r => !r.skip);
  const costPerAc = activeRows.reduce((s, r) => s + (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0), 0);
  const plan = {
    id: uid(),
    crop: _csp.crop,
    emoji: CROP_SEASON_DATA[_csp.crop]?.emoji || '🌱',
    fields: fieldNames,
    totalAcres,
    sowDate: _csp.sowDate,
    rows: _csp.rows.map(r => ({ ...r })),
    costPerAc,
    grandTotal: costPerAc * totalAcres,
    date: todayStr(),
  };
  S.cropSeasonPlans.push(plan);
  save();
  // Link to any active tracker for this crop
  if (typeof CROP_TRACKER !== 'undefined') CROP_TRACKER.linkPlanToTracker(plan);
  toast('✅ Season plan saved');
  renderSavedCspPlans();
}

function cspShareWhatsApp() {
  const fields = Object.keys(_csp.selectedFields);
  const fieldNames = fields.map(fid => S.fields.find(f => f.id === fid)?.name || fid);
  const totalAcres = _cspTotalAcres();
  const activeRows = _csp.rows.filter(r => !r.skip);
  const costPerAc = activeRows.reduce((s, r) => s + (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0), 0);
  const grandTotal = costPerAc * totalAcres;

  let msg = `🌾 *${_csp.crop} Season Plan*\n`;
  msg += `Fields: ${fieldNames.join(', ')} (${totalAcres.toFixed(2)} ac)\n`;
  msg += `Sow date: ${_csp.sowDate || 'TBD'}\n\n`;

  let prevStage = '';
  activeRows.forEach(r => {
    if (r.stage !== prevStage) { msg += `\n*${r.stage}*\n`; prevStage = r.stage; }
    const cost = (parseFloat(r._dosePerAc) || 0) * (parseFloat(r._ratePerUnit) || 0);
    msg += `• ${r.item}: ${r._dosePerAc} ${r.unit}/ac × Rs${r._ratePerUnit} = *${fmtRs(cost)}/ac*\n`;
  });

  msg += `\n──────────────\n`;
  msg += `💰 Total Cost/Acre: *${fmtRs(costPerAc)}*\n`;
  msg += `🌾 Grand Total (${totalAcres.toFixed(2)} ac): *${fmtRs(grandTotal)}*`;

  window.open('https://wa.me/?text=' + encodeURIComponent(msg), '_blank');
}

function renderSavedCspPlans() {
  const el = document.getElementById('saved-csp-plans');
  if (!el) return;
  const plans = (S.cropSeasonPlans || []).slice().reverse();
  if (!plans.length) { el.innerHTML = ''; return; }
  el.innerHTML = '<div class="st" style="padding:10px 12px 4px">Saved Season Plans</div>'
    + plans.map(p => `
      <div class="card-sm" style="margin:0 12px 8px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start">
          <div style="flex:1">
            <div style="font-size:14px;font-weight:700">${p.emoji} ${esc(p.crop)} — ${esc((p.fields || []).join(', '))}</div>
            <div style="font-size:11px;color:var(--g4);margin-top:2px">
              ${fmtDate(p.date)} · ${p.totalAcres?.toFixed(2)} ac · ${(p.rows || []).filter(r => !r.skip).length} inputs
            </div>
            <div style="display:flex;gap:10px;margin-top:5px">
              <div style="font-size:12px;color:var(--g4)">Per acre: <strong style="color:var(--gl)">${fmtRs(p.costPerAc)}</strong></div>
              <div style="font-size:12px;color:var(--g4)">Total: <strong style="color:var(--gm)">${fmtRs(p.grandTotal)}</strong></div>
            </div>
          </div>
          <button onclick="deleteCspPlan('${p.id}')" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:5px 9px;font-size:11px;cursor:pointer;font-family:var(--fn);font-weight:600;flex-shrink:0;margin-left:8px">🗑</button>
        </div>
      </div>`).join('');
}

function deleteCspPlan(id) {
  if (!confirm('Delete this season plan?')) return;
  S.cropSeasonPlans = (S.cropSeasonPlans || []).filter(p => p.id !== id);
  save();
  renderSavedCspPlans();
  toast('Plan deleted');
}

// ---- Tab switcher for Plans page ----
function switchPlansTab(el, tab) {
  document.querySelectorAll('[id^="plans-tab-"]').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  ['csp', 'fert', 'irr', 'pest'].forEach(t => {
    const s = document.getElementById('plans-section-' + t);
    if (s) s.classList.toggle('hidden', t !== tab);
  });
  if (tab === 'csp') {
    if (_csp.rows.length === 0) {
      _csp.rows = _cspLoadCrop(_csp.crop);
    }
    renderCropSeasonPlan();
    renderSavedCspPlans();
  }
  if (tab === 'fert') { renderFertPage(); renderSavedFertPlans(); }
  if (tab === 'irr')  { renderIrrPage(); renderSavedIrrPlans(); }
  if (tab === 'pest') { renderPestPage(); renderSavedPestPlans(); }
}

// ---- Initialize CSP on plans page open ----
document.addEventListener('DOMContentLoaded', () => {
  if (!S.cropSeasonPlans) S.cropSeasonPlans = [];
  // Pre-load cotton on first open
  _csp.rows = _cspLoadCrop('Cotton');
});
