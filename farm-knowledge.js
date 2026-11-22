/* ================================================================
   FARM KNOWLEDGE BASE  (in-house, offline, no AI)
   Source documents (all supplied by the farm):
     PA-WHEAT  Punjab Agriculture Dept, Wheat Production Plan 2026-27
     PA-RICE   Punjab Agriculture Dept, Rice Production Plan 2025
     PA-MAIZE  Punjab Agriculture Dept, Maize Production Plan 2025
     PA-OIL    Punjab Agriculture Dept, Oilseed Production Plan 2025-26
     PA-ONION  Punjab Agriculture Dept, Onion Production Plan 2019-20
     TAUNSA    Taunsa Sharif Agricultural Plan 2026 (Wheat > Moong > Paddy), 12 Apr 2026
   Every rule carries its source so the advice can be traced and edited.
   Dates are month-day ("11-01"). Day counts are days after sowing (DAS) or
   after transplanting (DAT).
   ================================================================ */

const FARM_KB = (() => {

  // ---- nutrient conversion: department recommendations are kg N-P2O5-K2O per acre.
  // DAP 18-46-0, Urea 46-0-0, SOP 0-0-50, 50 kg bags. This reproduces the bag
  // recipes printed in the department tables (e.g. wheat medium soil = 1.5 DAP + 1.75 urea + 1 SOP).
  function bagsFromNPK(n, p, k) {
    const dap = p / 23;                 // 23 kg P2O5 per bag
    const nFromDap = dap * 9;           // 9 kg N per bag
    const urea = Math.max(0, (n - nFromDap) / 23);
    const sop = k / 25;                 // 25 kg K2O per bag
    const q = x => Math.round(x * 4) / 4;   // nearest quarter bag, as the tables do
    return {dap: q(dap), urea: q(urea), sop: q(sop)};
  }

  const SOIL = {weak: 'Weak soil', medium: 'Medium fertility', fertile: 'Fertile soil'};

  const CROPS = {

    // ------------------------------------------------------------ WHEAT
    'Wheat': {
      emoji: '🌾', season: 'Rabi', sources: ['PA-WHEAT', 'TAUNSA'],
      match: ['wheat', 'gandum'],
      sowing: {
        irrigated: [
          {from: '11-01', to: '11-20', grade: 'best', seedKg: 40, note: 'Timely sowing'},
          {from: '11-21', to: '11-30', grade: 'ok', seedKg: 45, note: 'Late: raise seed rate'},
          {from: '12-01', to: '12-10', grade: 'late', seedKg: 50, note: 'Very late: only if forced, yield falls daily'},
        ],
        barani: [
          {from: '10-15', to: '11-15', grade: 'best', seedKg: 50, note: 'Rain-fed best window'},
          {from: '11-16', to: '11-30', grade: 'ok', seedKg: 50, note: 'Late rain-fed'},
        ],
      },
      soilNote: 'Raise seed rate if germination is below 85%.',
      npk: {weak: [64, 46, 25], medium: [54, 34, 25], fertile: [46, 30, 25]},
      // urea split: basal DAP+SOP (+ part urea), rest with irrigations
      fertNote: 'DAP and SOP at sowing. Urea in two or three splits with the first and second irrigation.',
      duration: {min: 130, max: 160},
      stages: [
        {label: 'Germination & tillering', from: 0, to: 40},
        {label: 'Crown root to jointing', from: 40, to: 80},
        {label: 'Booting & heading', from: 80, to: 110},
        {label: 'Grain filling', from: 110, to: 140},
        {label: 'Ripening', from: 140, to: 170},
      ],
      tasks: [
        // irrigation after cotton / maize / sugarcane
        {id: 'w-i1', kind: 'irrigation', title: '1st irrigation (crown root stage)', from: 20, to: 25, critical: true, src: 'PA-WHEAT', detail: 'Water at crown root initiation. Delay cuts tillers.'},
        {id: 'w-i2', kind: 'irrigation', title: '2nd irrigation (booting)', from: 80, to: 90, critical: true, src: 'PA-WHEAT', detail: 'Shoots are coming out of the leaf. A missed or late irrigation gives small heads and fewer grains.'},
        {id: 'w-i3', kind: 'irrigation', title: '3rd irrigation (dough stage)', from: 125, to: 130, critical: true, src: 'PA-WHEAT', detail: 'Start of grain filling. Skipping it shrivels the grain and lowers weight.'},
        {id: 'w-f1', kind: 'fertilizer', title: 'First urea dose', from: 20, to: 28, src: 'PA-WHEAT', detail: 'Put urea in with the first irrigation.'},
        {id: 'w-f2', kind: 'fertilizer', title: 'Second urea dose', from: 80, to: 90, src: 'PA-WHEAT', detail: 'Remaining urea with the second irrigation.'},
        {id: 'w-s1', kind: 'spray', title: 'Rust watch (yellow and leaf rust)', from: 60, to: 120, src: 'PA-WHEAT', detail: 'Check weekly. If rust appears: Tebuconazole + Trifloxystrobin 75WG 65 g per acre, or Propiconazole 25EC 200 ml, or Azoxystrobin + Difenoconazole 325SC 200 ml per acre.'},
      ],
      // irrigation timing differs by sowing situation (DAS)
      irrigationProfiles: {
        'after-rice': [[35, 45], [80, 90], [125, 130]],
        'late-sown': [[25, 30], [70, 80], [110, 115]],
      },
      harvest: {
        cues: ['Plant golden, grain hard and dry', 'Press the grain: hard, no soft or green patch', 'Soil in the rows crumbles when a stick is pushed 3 inches in (harvester check)'],
        moisturePct: 14,
        rules: ['Combine between 9 AM and 6 PM. Night dew makes the grain wet.', 'Thresh at once. Dry in the sun 2-3 days to 14% moisture before bagging.', 'Do not burn the straw. Rotavate the stubble into the soil.'],
      },
      pests: [
        {name: 'Yellow rust / leaf rust', when: 'cool humid weather, Jan-Mar', signs: 'Yellow or brown pustules in rows on the leaves', action: 'Grow rust-tolerant varieties. Do not over-apply nitrogen. Spray Tebuconazole + Trifloxystrobin 75WG at 65 g per acre, or Propiconazole 25EC at 200 ml per acre.', src: 'PA-WHEAT', weather: {tmin: [5, 20], humid: true}},
        {name: 'Aphid (sust tela)', when: 'Jan-Mar', signs: 'Colonies on leaves and heads', action: 'Protect friendly insects. 20-25 Chrysoperla (Trichogramma) cards per acre. Sow 2 lines of mustard / canola every 100 ft in wheat as a trap crop.', src: 'PA-WHEAT'},
      ],
    },

    // ------------------------------------------------------------ RICE / PADDY
    'Rice': {
      emoji: '🌾', season: 'Kharif', sources: ['PA-RICE', 'TAUNSA'],
      match: ['rice', 'paddy', 'basmati', 'dhaan', 'dhan', '1509'],
      anchor: 'transplant',
      sowing: {
        // nursery sowing windows; transplant follows 25-30 days (coarse/fine) after nursery
        irrigated: [
          {from: '05-20', to: '06-07', grade: 'best', variety: 'Coarse (IRRI-6, KS-282, NIAB IRRI-9 ...)', transplant: ['06-20', '07-07'], note: 'Coarse varieties nursery'},
          {from: '06-10', to: '06-25', grade: 'best', variety: 'Coarse (NIAB IRRI-9 types) later group / NJGS-R', transplant: ['07-10', '07-25'], note: 'Later coarse group'},
          {from: '05-25', to: '06-10', grade: 'best', variety: 'Basmati: Al-Khalid Rice type', transplant: ['06-20', '07-10'], note: 'Fine group A'},
          {from: '06-07', to: '06-25', grade: 'best', variety: 'Basmati: Super Basmati, Basmati-515, PK-1121, Punjab Basmati, Super Gold, Basmati-2016 ...', transplant: ['07-07', '07-25'], note: 'Fine group B'},
          {from: '06-15', to: '06-30', grade: 'best', variety: 'Shaheen Basmati', transplant: ['07-15', '07-31'], note: 'Late fine group'},
        ],
      },
      taunsaNote: 'TAUNSA plan (clay, hot, rotation after moong): nursery 10-12 May only variety 1509, transplant 25-28 Jun, hard limit 1 Jul. Variety 1847 is banned: 150 days means November harvest in cold, stem borer and immature grain.',
      npk: {coarse: [69, 40, 25], fine: [55, 35, 25], hybridCoarse: [81, 46, 25], hybridFine: [69, 40, 25]},
      npkDefault: 'fine',
      fertNote: 'All DAP and SOP and a quarter bag urea at last puddling. Remaining urea in two equal doses, first 30-35 days after transplant.',
      zinc: 'Zinc sulphate 5 kg per acre at puddling (Taunsa clay is zinc deficient).',
      duration: {min: 100, max: 125},       // days after transplant (1509 in Taunsa: ~102-109)
      stages: [
        {label: 'Tillering', from: 0, to: 30},
        {label: 'Vegetative (alternate wet-dry)', from: 30, to: 55},
        {label: 'Booting', from: 55, to: 65},
        {label: 'Flowering', from: 65, to: 85},
        {label: 'Grain filling & ripening', from: 85, to: 110},
      ],
      tasks: [
        {id: 'r-i1', kind: 'irrigation', title: 'Keep 2-3 inch standing water', from: 0, to: 30, critical: true, src: 'TAUNSA', detail: 'First 30 days after transplanting: water never to run out.'},
        {id: 'r-f1', kind: 'fertilizer', title: '1st urea top dressing', from: 25, to: 35, src: 'TAUNSA / PA-RICE', detail: 'Apply into standing water. Tillering stage.'},
        {id: 'r-s1', kind: 'spray', title: 'Stem borer spray 1', from: 25, to: 28, src: 'TAUNSA', detail: 'Chlorpyrifos 40EC 2.5 ml per litre or Fipronil 5SC 1 ml per litre.'},
        {id: 'r-s2', kind: 'spray', title: 'Stem borer spray 2', from: 50, to: 52, src: 'TAUNSA', detail: 'Second borer spray.'},
        {id: 'r-f2', kind: 'fertilizer', title: '2nd urea top dressing', from: 55, to: 60, src: 'TAUNSA / PA-RICE', detail: 'Panicle initiation. No urea after flowering: hollow, chalky grain.'},
        {id: 'r-s3', kind: 'spray', title: 'Blast preventive spray (booting)', from: 55, to: 60, critical: true, src: 'TAUNSA', detail: 'Tricyclazole 75WP 1 g per litre. Mandatory at booting.'},
        {id: 'r-i2', kind: 'irrigation', title: 'Booting: water mandatory', from: 55, to: 65, critical: true, src: 'TAUNSA', detail: 'Shortage cuts grains per panicle.'},
        {id: 'r-i3', kind: 'irrigation', title: 'Flowering: never let water run out', from: 65, to: 85, critical: true, src: 'TAUNSA', detail: 'Drought at flowering gives sterile, empty grains.'},
      ],
      harvest: {
        cues: ['80% of panicles golden', 'Top grains slightly under-ripe is correct timing'],
        moisturePct: 14,
        rules: ['Stop irrigation 10 days before harvest.', 'No chemical spray in the last 14 days before harvest.', 'Combine harvest 1-2 days. Dry to 14% before storage or sale.'],
        targetMaund: '35-45 maund per acre',
      },
      pests: [
        {name: 'Blast', when: 'booting, humid', signs: 'Brown-edged leaf spots, neck rot of the panicle', action: 'Tricyclazole 75WP 1 g per litre. Preventive spray at booting (day 55-60) is mandatory.', src: 'TAUNSA'},
        {name: 'Bacterial blight (BLB)', when: 'after storms', signs: 'Leaf edges yellow then dry, water-soaked margin', action: 'Copper oxychloride 3 g per litre at first symptom. Do not over-apply urea.', src: 'TAUNSA'},
        {name: 'Stem borer', when: 'July and August; late crop in cold weather', signs: 'Dead heart (early) or white ear (late)', action: 'Chlorpyrifos 40EC 2.5 ml/L or Fipronil 5SC 1 ml/L at day 25 and day 50 after transplant.', src: 'TAUNSA'},
        {name: 'Brown planthopper', when: 'dense, over-fertilised crop', signs: 'Circular burnt patches (hopper burn) at the base', action: 'Buprofezin or Imidacloprid at the first symptom. A 48 hour delay causes irreversible damage.', src: 'TAUNSA'},
      ],
    },

    // ------------------------------------------------------------ MUNG / MOONG
    'Mung Bean': {
      emoji: '🫘', season: 'Zaid (summer)', sources: ['TAUNSA'],
      match: ['mung', 'moong', 'mash'],
      sowing: {
        irrigated: [
          {from: '04-18', to: '04-20', grade: 'best', seedKg: 13.5, note: 'Right after wheat harvest. After 25 Apr is late.'},
          {from: '04-21', to: '04-25', grade: 'ok', seedKg: 15, note: 'Late: monitor the paddy window'},
        ],
      },
      variety: 'Azri Moong 2021',
      npk: null,
      fixedFert: [
        {item: 'DAP', bags: 1, when: 'At sowing', note: 'Phosphorus for roots and pod set'},
        {item: 'SOP', bags: 0.5, when: 'At sowing', note: 'Heavier grain in mildly saline clay'},
      ],
      noGo: ['Urea: extends duration, pods fall, paddy window is lost', 'Boosters, humic acid, foliar nitrogen, plasma', 'Seed without Rhizobium inoculation', 'Sowing in the afternoon heat', 'Flat sowing on clay (use ridges)'],
      fertNote: 'DAP + SOP at sowing only. Rhizobium supplies the nitrogen. Never urea.',
      duration: {min: 55, max: 62, textbook: '65-70'},
      stages: [
        {label: 'Germination', from: 0, to: 7},
        {label: 'Early growth', from: 7, to: 22},
        {label: 'Pre-flowering', from: 22, to: 28},
        {label: 'Flowering', from: 28, to: 40},
        {label: 'Pod fill', from: 40, to: 52},
        {label: 'Ripening: watch for black pods', from: 52, to: 62},
      ],
      tasks: [
        {id: 'm-i0', kind: 'irrigation', title: 'First light irrigation (furrows only)', from: 2, to: 3, src: 'TAUNSA', detail: 'Soil moist, not saturated. Water in the furrows, not over the ridge.'},
        {id: 'm-i1', kind: 'irrigation', title: 'Early-growth irrigation (every 7-10 days)', from: 9, to: 21, src: 'TAUNSA', detail: 'If temperature is over 40 C, make it every 5-6 days.', repeatEvery: 8},
        {id: 'm-i2', kind: 'irrigation', title: 'Pre-flowering irrigation (every 7-8 days)', from: 22, to: 28, critical: true, src: 'TAUNSA', detail: 'Moisture stress now causes bud drop. Do not skip.', repeatEvery: 7},
        {id: 'm-i3', kind: 'irrigation', title: 'Flowering irrigation (every 5-6 days)', from: 28, to: 40, critical: true, src: 'TAUNSA', detail: 'MOST CRITICAL. Drought in flowering is a permanent yield loss.', repeatEvery: 5},
        {id: 'm-i4', kind: 'irrigation', title: 'Pod-fill irrigation (every 8 days)', from: 40, to: 52, src: 'TAUNSA', detail: 'One more water for heavier grain.', repeatEvery: 8},
        {id: 'm-s1', kind: 'spray', title: 'Whitefly and yellow mosaic watch', from: 10, to: 55, src: 'TAUNSA', detail: 'Check weekly. At first whitefly: Imidacloprid 0.5 g per litre.'},
        {id: 'm-s2', kind: 'spray', title: 'Pod borer spray (after flowering only)', from: 38, to: 50, src: 'TAUNSA', detail: 'Chlorpyrifos 2 ml per litre. A spray before flowering kills pollinators.'},
        {id: 'm-h1', kind: 'harvest', title: 'Start daily pod check', from: 52, to: 62, critical: true, src: 'TAUNSA', detail: 'In 38-42 C heat Azri 2021 ripens in 55-62 days, not the textbook 65-70. Harvest at 80% black pods.'},
      ],
      stopWater: 'Stop all irrigation when pods turn black, otherwise pods split.',
      harvest: {
        cues: ['80% of pods black or dark brown. Do not wait for 100%: late pods shatter'],
        rules: ['Cut early morning. Dew keeps the pods from splitting.', 'Bundle at once and spread in the sun for 2 days before threshing.', 'Remove the straw at once: paddy land preparation starts within 24-48 hours.'],
      },
      pests: [
        {name: 'Yellow mosaic virus (whitefly)', when: 'hot, dry weather', signs: 'Yellow mottled leaves, stunted plant', action: 'Imidacloprid 0.5 g per litre at the first whitefly. Azri 2021 is partly resistant.', src: 'TAUNSA', weather: {tmaxMin: 35}},
        {name: 'Root rot', when: 'waterlogging on clay', signs: 'Yellow plant, black root', action: 'Copper oxychloride + Carbendazim. Never let water stand more than 24 hours. Ridges cut the risk by about 80%.', src: 'TAUNSA'},
        {name: 'Aphid / sucking insects', when: 'intense heat', signs: 'Small dark insects under the leaves', action: 'Emamectin benzoate 0.5 g per litre. Weekly visual check.', src: 'TAUNSA', weather: {tmaxMin: 38}},
        {name: 'Pod borer', when: 'after flowering', signs: 'Holes in pods, larvae inside', action: 'Chlorpyrifos 2 ml per litre, after flowering only.', src: 'TAUNSA'},
        {name: 'Leaf blight (jhulas)', when: 'cloudy weather', signs: 'Brown patches on the leaves, dry crust', action: 'Mancozeb 2 g per litre.', src: 'TAUNSA', weather: {cloudy: true}},
      ],
    },

    // ------------------------------------------------------------ MAIZE
    'Maize': {
      emoji: '🌽', season: 'Spring and Kharif', sources: ['PA-MAIZE', 'TAUNSA'],
      match: ['maize', 'corn', 'makai'],
      sowing: {
        irrigated: [
          {from: '01-25', to: '02-28', grade: 'best', note: 'Spring maize: end of January to 28 Feb', spacingIn: 6},
          {from: '07-15', to: '08-15', grade: 'best', note: 'Kharif / monsoon maize', spacingIn: 7},
          {from: '07-01', to: '07-10', grade: 'ok', note: 'TAUNSA contingency when paddy is not possible (hybrid, harvest October)'},
        ],
      },
      method: 'Ridge sowing, rows 2.5 ft apart. Plant on the south side of the ridge in spring and the north side in kharif. Hybrids 6 inch apart in spring, 7 inch in kharif.',
      npk: {weak: [92, 58, 37], medium: [92, 58, 37], fertile: [75, 46, 25]},
      fertNote: 'Basal DAP + SOP, then urea three times: 5-6 leaf, 8-10 leaf and about 15 days before tasseling.',
      stages: [
        {label: 'Establishment', from: 0, to: 25},
        {label: 'Vegetative (knee high)', from: 25, to: 55},
        {label: 'Tasselling & silking', from: 55, to: 75},
        {label: 'Grain filling', from: 75, to: 105},
      ],
      tasks: [
        {id: 'x-f1', kind: 'fertilizer', title: 'Urea at 5-6 leaf stage', from: 20, to: 28, src: 'PA-MAIZE', detail: 'First urea dose.'},
        {id: 'x-f2', kind: 'fertilizer', title: 'Urea at 8-10 leaf stage', from: 35, to: 45, src: 'PA-MAIZE', detail: 'Second urea dose.'},
        {id: 'x-f3', kind: 'fertilizer', title: 'Urea about 15 days before tasseling', from: 45, to: 55, src: 'PA-MAIZE', detail: 'Third urea dose.'},
      ],
      harvest: {cues: ['Husk dry, black layer at the grain base'], rules: ['Dry grain before storage.']},
      pests: [
        {name: 'Head smut and leaf blight', when: 'humid weather', signs: 'Smutted cobs; leaf lesions', action: 'Use seed treated by a registered company; destroy affected plants. Follow Agriculture Department advice for the spray.', src: 'PA-MAIZE'},
      ],
    },

    // ------------------------------------------------------------ ONION
    'Onion': {
      emoji: '🧅', season: 'Rabi', sources: ['PA-ONION'],
      match: ['onion', 'pyaz', 'piyaz'],
      sowing: {
        irrigated: [
          {from: '11-08', to: '11-30', grade: 'best', seedKg: 2.5, note: 'Nursery sowing (2-3 kg seed, 4-5 marla nursery per acre). Transplant after about 45 days.'},
        ],
      },
      variety: 'Phulkara (Punjab), Dark Red',
      npk: {all: [50, 35, 35]},
      npkDefault: 'all',
      fertNote: 'N-P-K 50-35-35 kg per acre. Apply all P and K and part of the nitrogen at transplant, rest with irrigations.',
      stages: [
        {label: 'Nursery', from: -45, to: 0},
        {label: 'Establishment', from: 0, to: 30},
        {label: 'Vegetative', from: 30, to: 75},
        {label: 'Bulbing', from: 75, to: 120},
        {label: 'Maturity', from: 120, to: 150},
      ],
      tasks: [
        {id: 'o-i1', kind: 'irrigation', title: 'Irrigation every 7-8 days at first', from: 0, to: 40, src: 'PA-ONION', detail: 'First three irrigations at 7-8 day gaps; then stretch the interval.', repeatEvery: 8},
        {id: 'o-w1', kind: 'field', title: 'Hoe and weed 2-3 times', from: 20, to: 45, src: 'PA-ONION', detail: 'After 45 days of transplant, 2-3 hoeings control weeds.'},
        {id: 'o-s1', kind: 'spray', title: 'Thrips and caterpillar scouting', from: 20, to: 120, src: 'PA-ONION', detail: 'Scout weekly; spray in the evening. Use a fine-nozzle sprayer and wet the leaf folds.'},
      ],
      harvest: {cues: ['15-20% of tops have fallen and bulbs are firm'], rules: ['Dry for 1-2 days in shade with air before storing.', 'Cure well; late harvest cracks bulbs.']},
      pests: [
        {name: 'Purple blotch (Alternaria)', when: 'humid, rainy spells', signs: 'Purple, sunken spots with yellow edge on leaves and stalks', action: 'Treat seed; clean fields of debris; spray a registered fungicide on the first symptoms and repeat every 5-7 days in heavy rain.', src: 'PA-ONION', weather: {humid: true}},
        {name: 'Downy mildew (Peronospora)', when: 'cool, foggy, humid', signs: 'Pale/yellow patches with grey-purple growth on leaves; field looks scorched', action: 'Spray a registered fungicide at the first sign; repeat every 7 days; 60-75% yield loss is possible if neglected.', src: 'PA-ONION', weather: {tmax: [10, 24], humid: true}},
        {name: 'Stemphylium blight', when: '20-24 C with humidity above 70%', signs: 'Yellow-brown spots on 3-4 leaf stage leaves', action: 'Use only recommended fungicides; destroy debris.', src: 'PA-ONION', weather: {tmax: [20, 24], humid: true}},
        {name: 'Thrips', when: 'dry warm weather', signs: 'Silvery streaks, curled leaf tips', action: 'Evening spray with a registered insecticide; target the leaf folds.', src: 'PA-ONION', weather: {tmaxMin: 28}},
      ],
    },

    // ------------------------------------------------------------ OILSEEDS
    'Canola': {
      emoji: '🌼', season: 'Rabi', sources: ['PA-OIL'],
      match: ['canola', 'rapeseed'],
      varieties: 'TM, Rachna, Khanpur, Barani, Super and Sandal canola; Ari canola',
      sowing: {
        irrigated: [
          {from: '09-20', to: '10-20', grade: 'best', seedKg: 1.75, note: 'TM, Rachna, Khanpur, Barani, Super, Sandal canola: north and central Punjab. South Punjab: 1-31 Oct'},
          {from: '10-21', to: '10-31', grade: 'ok', seedKg: 1.75, note: 'South Punjab window continues to 31 Oct'},
          {from: '09-01', to: '09-30', grade: 'best', seedKg: 1.75, note: 'Ari canola: 1-15 Sep north; 1-30 Sep central/south'},
        ],
        barani: [{from: '09-15', to: '10-15', grade: 'best', seedKg: 2.25, note: 'Rain-fed'}],
      },
      npk: {all: [35, 35, 25]},
      npkDefault: 'all',
      fertNote: 'All DAP and SOP at sowing; urea in two splits with the 2nd and 3rd waterings. Boron improves flowering and pod set.',
      row: '1.5 ft rows, 9-12 inch plant spacing after thinning, 66-70 thousand plants per acre, seed depth under 1.5 inch.',
      duration: {min: 130, max: 140},
      stages: [
        {label: 'Seedling', from: 0, to: 25},
        {label: 'Rosette & stem growth', from: 25, to: 60},
        {label: 'Flowering', from: 60, to: 90},
        {label: 'Pod fill', from: 90, to: 120},
        {label: 'Ripening', from: 120, to: 140},
      ],
      tasks: [
        {id: 'c-i1', kind: 'irrigation', title: '1st irrigation', from: 25, to: 30, critical: true, src: 'PA-OIL', detail: '25-30 days after sowing.'},
        {id: 'c-t1', kind: 'field', title: 'Thin the plants', from: 18, to: 28, src: 'PA-OIL', detail: 'At 4 leaves thin to 9-12 inch spacing; remove weak and diseased plants. Thin before the first irrigation.'},
        {id: 'c-i2', kind: 'irrigation', title: '2nd irrigation (flower start)', from: 55, to: 70, critical: true, src: 'PA-OIL', detail: 'When flowers begin.'},
        {id: 'c-i3', kind: 'irrigation', title: '3rd irrigation (pod set), light', from: 85, to: 100, src: 'PA-OIL', detail: 'Light water as pods form. Add a light irrigation if severe frost is forecast.'},
        {id: 'c-s1', kind: 'spray', title: 'Aphid (sust tela) watch', from: 60, to: 140, src: 'PA-OIL', detail: 'Peaks mid-Jan to March. Use Chrysoperla cards first; spray only at economic threshold.'},
      ],
      harvest: {cues: ['70% of pods turn brown (canola / mustard)', 'Leaves yellow and fall, grains turn reddish'], rules: ['Harvest on time. Early cutting gives weak seed; late cutting shatters pods.', 'Stack on a high dry spot and sun-dry 6-10 days before threshing.', 'Store seed at 8% moisture or less.']},
      pests: [
        {name: 'Aphid (sust tela, mustard aphid)', when: 'mid-Jan to March', signs: 'Dense colonies on flowering tips', action: 'Chrysoperla cards (free from the Agriculture Dept); spray evening only when needed.', src: 'PA-OIL'},
        {name: 'Alternaria blight', when: 'humid, cool weather', signs: 'Black rings on leaves, pods and stems', action: 'Healthy seed, treat seed; remove debris; Propiconazole or Difenoconazole 1.25 ml per litre at symptoms.', src: 'PA-OIL', weather: {humid: true}},
        {name: 'White rust', when: 'cool, foggy weather', signs: 'White blisters on leaves; thick, bent flower stalks', action: 'Remove infected plants; Propiconazole or Difenoconazole at first signs.', src: 'PA-OIL', weather: {tmax: [10, 22], humid: true}},
        {name: 'Termite', when: 'dry soil', signs: 'Plants wilt and pull out easily', action: 'Soil-applied termiticide as per label (Fipronil 5SC 1 litre per acre in irrigation).', src: 'PA-OIL'},
      ],
    },

    'Mustard': {
      emoji: '🌼', season: 'Rabi', sources: ['PA-OIL'],
      match: ['mustard', 'sarson', 'raya', 'toria', 'rocket'],
      sowing: {
        irrigated: [
          {from: '08-15', to: '09-30', grade: 'best', seedKg: 1.75, note: 'Toria-A'},
          {from: '09-01', to: '10-15', grade: 'best', seedKg: 1.75, note: 'UAF-11 / Cholistan raya / Super raya / Khanpur raya / Kyzola'},
          {from: '10-01', to: '10-31', grade: 'best', seedKg: 1.75, note: 'Sarson DGL, Rohi sarson'},
        ],
        barani: [{from: '09-15', to: '10-15', grade: 'best', seedKg: 2.25, note: 'Barani Star, Chakwal raya, Barani sarson'}],
      },
      npk: {all: [35, 30, 12]},
      npkDefault: 'all',
      fertNote: 'N-P-K 35-30-12 kg per acre for raya, canola-type; toria and UAF-11 use 23-23-12.',
      duration: {min: 90, max: 130},
      stages: [
        {label: 'Seedling', from: 0, to: 25},
        {label: 'Rosette & stem growth', from: 25, to: 55},
        {label: 'Flowering', from: 55, to: 85},
        {label: 'Pod fill', from: 85, to: 110},
        {label: 'Ripening', from: 110, to: 130},
      ],
      tasks: [
        {id: 'y-i1', kind: 'irrigation', title: '1st irrigation', from: 25, to: 30, critical: true, src: 'PA-OIL', detail: '25-30 days after sowing.'},
        {id: 'y-t1', kind: 'field', title: 'Thin the plants', from: 18, to: 28, src: 'PA-OIL', detail: 'At 4 leaves thin to 9-12 inch spacing.'},
        {id: 'y-i2', kind: 'irrigation', title: '2nd irrigation (flower start)', from: 55, to: 70, critical: true, src: 'PA-OIL', detail: 'When flowers begin.'},
        {id: 'y-i3', kind: 'irrigation', title: '3rd irrigation (pod set), light', from: 80, to: 95, src: 'PA-OIL', detail: 'Light water as pods form.'},
      ],
      harvest: {cues: ['80% of pods brown (raya)', '70% (sarson / canola types)'], rules: ['Cut and keep on a high spot, sun-dry 6-10 days, then thresh.']},
      pests: [
        {name: 'Mustard aphid (sust tela)', when: 'mid-Jan to March', signs: 'Colonies on flowering tips', action: 'Chrysoperla cards, then spray only at threshold.', src: 'PA-OIL'},
        {name: 'Painted bug / mustard sawfly', when: 'Oct-Nov', signs: 'Defoliation of seedlings', action: 'Spray at first signs.', src: 'PA-OIL'},
      ],
    },

    'Linseed': {
      emoji: '🌱', season: 'Rabi', sources: ['PA-OIL'],
      match: ['linseed', 'alsi', 'flax'],
      sowing: {irrigated: [{from: '10-15', to: '11-15', grade: 'best', seedKg: 6, note: 'Rain-fed uses 8 kg'}]},
      npk: {all: [23, 23, 12]},
      npkDefault: 'all',
      fertNote: 'Drill sowing, 1 ft rows. 1 bag DAP + 2/3 bag urea + 1/2 bag SOP/MOP per acre.',
      duration: {min: 160, max: 190},
      stages: [{label: 'Growth', from: 0, to: 90}, {label: 'Flowering & pods', from: 90, to: 140}, {label: 'Ripening', from: 140, to: 190}],
      tasks: [
        {id: 'l-i1', kind: 'irrigation', title: '1st irrigation', from: 25, to: 30, src: 'PA-OIL', detail: 'After the first light.'},
        {id: 'l-i2', kind: 'irrigation', title: '2nd irrigation', from: 70, to: 90, src: 'PA-OIL', detail: 'Before flowering.'},
        {id: 'l-i3', kind: 'irrigation', title: '3rd irrigation', from: 110, to: 130, src: 'PA-OIL', detail: 'After flowering, at pod formation.'},
      ],
      harvest: {cues: ['Ready late April to early May', 'Leaves fall and plant turns golden'], rules: []},
      pests: [{name: 'Linseed rust', when: 'humid weather', signs: 'Orange powder spots on leaves and stems', action: 'Propiconazole 2 ml per litre or Tebuconazole + Trifloxystrobin 1 g per litre at first symptoms.', src: 'PA-OIL', weather: {humid: true}}],
    },
  };

  // ---- Season calendar: what to prepare in each month (generic, Punjab)
  const MONTH_FOCUS = {
    1: 'Wheat: watch rust and aphid. Spring maize sowing begins (end of Jan). Onion transplanting. Mustard and canola: aphid peak.',
    2: 'Spring maize sowing until 28 Feb. Wheat: 2nd irrigation at booting. Watch for aphid and rust.',
    3: 'Wheat: heading and grain fill; 3rd irrigation. Canola and mustard harvest.',
    4: 'Wheat harvest (book the combine early). Mung sowing 18-20 Apr after wheat. Linseed harvest late April.',
    5: 'Mung flowering. Paddy nursery 10-12 May (Taunsa plan). Extreme heat: no moisture stress at flowering.',
    6: 'Mung harvest. Paddy land prep and transplant 25-28 Jun. 1 July is the last date.',
    7: 'Kharif maize sowing from 15 Jul. Paddy tillering: standing water, stem borer sprays.',
    8: 'Kharif maize sowing to 15 Aug. Paddy: alternate wetting and drying. Toria-A sowing from 15 Aug.',
    9: 'Paddy booting and flowering: no water stress, blast spray. Mustard/canola sowing begins.',
    10: 'Paddy harvest 5-12 Oct (Taunsa). Wheat barani from 15 Oct. Canola, mustard, linseed sowing.',
    11: 'Wheat sowing 1-20 Nov (best). Onion nursery. Linseed to 15 Nov.',
    12: 'Wheat: very late sowing to 10 Dec only if forced. Watch for frost on canola and mustard.',
  };

  const LOCAL_RULES = [
    {id: 'borer-cold', title: 'Late paddy meets cold stem borer', test: 'transplant-after-jul1', src: 'TAUNSA', text: 'Paddy transplanted after 1 July matures in cold weather and stem borer attack is near certain. Switch to hybrid maize.'},
    {id: 'no-urea-mung', title: 'No urea in mung', src: 'TAUNSA', text: 'Urea, boosters, humic acid and foliar nitrogen extend mung maturity by 7-14 days and cost the paddy window.'},
    {id: 'no-burn', title: 'Do not burn straw', src: 'TAUNSA', text: 'Burning kills soil microbes and clay structure. Remove the straw or rotavate the stubble in.'},
  ];

  // ---- helpers ---------------------------------------------------
  function canonical(cropName) {
    const n = String(cropName || '').toLowerCase();
    for (const key of Object.keys(CROPS)) {
      if (CROPS[key].match.some(m => n.includes(m))) return key;
    }
    return null;
  }
  function get(cropName) { const k = canonical(cropName); return k ? Object.assign({name: k}, CROPS[k]) : null; }
  function npkFor(crop, soil, variety) {
    const c = CROPS[crop]; if(!c || !c.npk) return null;
    const keys = Object.keys(c.npk);
    let v = c.npk[soil] || null;
    if(!v) v = c.npk[c.npkDefault] || c.npk[keys[0]];
    if(variety && c.npk[variety]) v = c.npk[variety];
    return v;
  }
  function fertilizerPlan(crop, soil, variety) {
    const c = CROPS[crop]; if(!c) return null;
    if(c.fixedFert) return {fixed: c.fixedFert, note: c.fertNote};
    const v = npkFor(crop, soil, variety); if(!v) return null;
    const bags = bagsFromNPK(v[0], v[1], v[2]);
    return {npk: v, bags, note: c.fertNote, zinc: c.zinc || ''};
  }
  // month-day compare helpers; handle windows that cross year end
  function md(dateStr) { return String(dateStr).slice(5, 10); }
  function inWindow(mdStr, from, to) {
    if(from <= to) return mdStr >= from && mdStr <= to;
    return mdStr >= from || mdStr <= to;
  }
  function sowingStatus(cropName, dateStr, mode) {
    const c = CROPS[canonical(cropName)]; if(!c) return null;
    const wins = (c.sowing && (c.sowing[mode] || c.sowing.irrigated)) || [];
    const m = md(dateStr);
    const hit = wins.filter(w => inWindow(m, w.from, w.to));
    if(hit.length) { const best = hit.find(w => w.grade === 'best') || hit[0]; return Object.assign({open: true}, best); }
    return {open: false, windows: wins};
  }
  function dayOfYear(dateStr) { const d = new Date(dateStr + 'T00:00:00'); return Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 86400000); }
  function nextWindow(cropName, dateStr, mode) {
    const c = CROPS[canonical(cropName)]; if(!c) return null;
    const wins = (c.sowing && (c.sowing[mode] || c.sowing.irrigated)) || [];
    const y = new Date(dateStr + 'T00:00:00').getFullYear();
    let best = null;
    wins.forEach(w => [y, y + 1].forEach(yy => {
      const start = new Date(`${yy}-${w.from}T00:00:00`); const d = Math.ceil((start - new Date(dateStr + 'T00:00:00')) / 86400000);
      if(d > 0 && (!best || d < best.inDays)) best = {inDays: d, window: w};
    }));
    return best;
  }

  return {CROPS, SOIL, MONTH_FOCUS, LOCAL_RULES, canonical, get, npkFor, fertilizerPlan, bagsFromNPK, sowingStatus, nextWindow, md, inWindow};
})();
