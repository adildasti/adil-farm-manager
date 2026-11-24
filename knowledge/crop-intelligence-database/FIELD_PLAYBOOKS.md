# Field playbooks, pest thresholds and lower-cost options

The canonical structured versions are in JSON `decision_playbooks` and `economic_thresholds`; the text here helps people review what the app should display. Each playbook is reference-only and source-linked.

## Ten reusable playbooks

- **Threshold-first IPM:** identify, scout and count; protect natural enemies; allow no treatment below a locally valid trigger; use selective/legal control only after diagnosis, economics, label and safety checks.
- **Disease diagnosis and prevention:** compare affected and healthy plants, distinguish pathogens from water/salt/nutrient lookalikes, use clean planting material, rotation, sanitation, drainage and verified prevention; do not call a fungicide a cure for an unknown wilt.
- **Saline/sodic soil testing:** distinguish soluble salinity from sodium/dispersion, texture, compaction and waterlogging. Use soil and irrigation-water labs before gypsum, leaching or other reclamation.
- **Nutrient budgeting:** soil test, residue/manure credits, viable crop-compatible inoculant, nutrient-per-currency comparison and small response strip. No blanket “always apply” or “never apply” fertilizer rule.
- **Rice residue to wheat, low-capital path:** field-fit check, manual surface seeding where suitable, shared/hired operation, small trial, then ownership only when repeated utilization pays. Sources are Indian Punjab and must be locally tested.
- **Irrigation by stage and field:** use root-zone moisture, crop stage, rainfall, soil infiltration/drainage, source quality, delivery and pumping cost rather than a fixed day interval.
- **Strip trial before scale:** baseline and treatment strip, one change at a time, same soil/crop stage, measured labor/water/input/yield/grade and full margin.
- **Crop-sequence budget:** compare current and proposed rotation with actual windows, water, labor, buyer, cash flow, following crop and downside scenarios.
- **Onion/garlic curing versus immediate sale:** cure and store only if expected price gain exceeds handling, storage, shrink, rot and finance cost; use ventilated shade and local buyer/season conditions.
- **Small-ruminant and livestock efficiency:** weigh, track dry matter offered/refused and cost per gain/milk, reduce wastage, use safe local feed within a balanced ration and get current veterinary guidance; no ration or medication dose is invented.

## Threshold examples: reference values that are not Pakistan triggers

The package deliberately keeps different values separate:

- **Chickpea pod borer:** India's 2014 national IPM package expresses criteria per 10 plants or metre row. PAU Ludhiana's 2016-17/2017-18 PBG 7 trial reports 1.56 larvae per metre row; Anand Gujarat's 2016-17 to 2018-19 trial reports 0.60 larvae per plant. Different units, varieties, sites, sampling and economics mean the values must not be averaged or compared as interchangeable.
- **Rice brown planthopper:** the Indian PPQS package varies by endemicity; an ICAR-NCIPM bulletin gives different thresholds by crop stage. Preserve both source methods. Neither supplies a South Punjab action threshold.
- **Cotton pink bollworm:** Indian north-zone research guidance compares pheromone traps, rosette flowers and destructive green-boll sampling. A threshold is inseparable from its crop stage, trap, sample denominator and local pest context.
- **Wheat, maize and sugarcane:** a past ICAR India wheat advisory gives more than 10 aphids/tiller or 5/earhead; the 2019 PPQS India FAW note gives 5% damaged plants in early whorl, 10% freshly damaged whorls at mid-whorl and 20% whorl damage at late-whorl; TNAU gives 15% early-shoot-borer dead hearts in young cane. Their sample methods and geography differ. The FAW source also describes hand removal, intercropping, trap crops and natural-enemy support; none of the old chemical directions is used. [ICAR Rabi advisory](https://www.icar.org.in/sites/default/files/inline-files/Rabi-Agro-Advisory-2021-22.pdf), [PPQS maize FAW advisory](https://ppqs.gov.in/sites/default/files/faw_do.pdf), [TNAU sugarcane IPM](https://agritech.tnau.ac.in/crop_protection/sugarcane/crop_prot_crop_insectpest%20_sugarcane_1.html).
- **Potato:** an older national IPM package gives 20 aphids/100 leaves, 15-20 potato tuber moths/trap over three consecutive nights and a late-blight leaf-area value worded as “not more than 1%.” A separate 2013 TNAU page lists 5% foliar damage for potato tuber moth without defining the denominator. Keep trap counts, plant counts and disease/foliar percentages separate; the late-blight wording is ambiguous and none is a South Punjab action trigger. [National Potato IPM package](https://agritech.tnau.ac.in/crop_protection/crop_pdf/potato.pdf), [TNAU potato page](https://agritech.tnau.ac.in/horticulture/horti_vegetables_potato.html).
- **Mango and citrus:** Maharashtra's HORTSAP manual (2015) gives 10 mango hoppers per panicle/vegetative flush using a weekly orchard sample, and 6 psylla per citrus leaf; it also gives a 5-10 nymphs/leaf reference for citrus whitefly/blackfly. These are Maharashtra surveillance references, not South Punjab thresholds. [ICAR-NCIPM HORTSAP fruit manual](https://nriipm.res.in/NCIPMPDFs/FOLDERS/PestofFruitFinal_.pdf).
- **Tomato and chilli:** India's national vegetable schedule lists tomato fruit-borer criteria of 8 eggs/15 plants, one larva/plant, or 2% fruit infestation; chilli references are 2 thrips/leaf and one broad mite/leaf. Crop stage and sample design are incomplete in the short table. [National IPM schedule](https://agritech.tnau.ac.in/horticulture/pdf/tech_bulletin/national/IPM-Schedule-for-vegetables.pdf).
- **Onion thrips:** references disagree: the national schedule lists 13-14 thrips/plant at 15 days after transplanting; ICAR-DOGR gives 30/plant without a detailed sample protocol; a Karnal two-season trial reports 7 nymphs/plant ETL and 9.6 EIL at 40 DAT using historical control cost and prices; a Nashik trial reports 13/plant ETL and 17.39 EIL at 50 DAT using a different cultivar and six-spray expenditure. Keep each attached to its source, stage, cultivar, calculation and geography; do not average them. The trial papers' historic prices and pesticide treatments are excluded. [ICAR-DOGR bulletin](https://ns.dogr.res.in/images/TechnicalBulletin/OnionProdTechTSP.pdf), [Karnal study](https://aatcc.peerjournals.net/assessment-of-economic-threshold-level-for-onion-thrips/), [Nashik study](https://aatcc.peerjournals.net/developing-economic-threshold-level-for-thrips-thrips-tabaci-l-in-onion-bulb-crop/).

## How economic thresholds change with price

For an approximately linear injury-response relationship, the theoretical economic injury level is `EIL = C / (V × I × D × K)`: control cost per production unit (`C`), value per saleable-yield unit (`V`), injury per pest (`I`), damage per injury (`D`) and the tactic's proportional reduction in attack (`K`). The operational economic/action threshold is set before projected injury reaches EIL and also depends on pest growth, crop stage, repeated sampling and the time needed for control. [University of Minnesota IPM World Textbook](https://ipmworld.umn.edu/pedigo).

The app's live output and input prices can update `V` and `C` when commodity, grade, currency and units match. They cannot supply missing local injury, damage, efficacy or sampling data. Keep imported thresholds immutable; store a locally calibrated calculation as a new dated record linked to the farm's price-history snapshot. If the model inputs are missing, show the observation method and evidence gap instead of a threshold-triggered spray.

For all thresholds, a quote update may change economic value, but it cannot on its own recalibrate pest density. Recalculation also needs local pest injury, sampling, crop stage, control efficacy, natural enemies and likely yield/quality loss. If those data are missing, display a monitoring reference and explain the gap; do not translate it into a spray.

## Lower-cost first comparison

| Decision | Lower-cost first checks | Higher-cost option when justified |
|---|---|---|
| Residue and sowing | Retain/manage residue; manual method; borrow/share; small plot; custom hire | Specialized drill/seeder after field trial and utilization payback |
| Saline/sodic correction | Correct sampling, water/drainage diagnosis, zone management, a measured strip | Bulk amendments or engineered drainage only after calculated requirement/design |
| Pest/disease | Scouting, correct identification, sanitation, rotation, natural enemy protection, verified biological option | Selective legal pesticide after valid trigger and partial-budget review |
| Nutrients | Soil test, nutrient credits, viable inoculant, field response strip | Larger fertilizer/organic amendment program only where measured response and economics support it |
| Storage | Grade and compare immediate sale; existing shade/ventilation; small trial | Dedicated storage/conditioning after measured lot volume, loss and price window justify it |
| Livestock feed | Weigh, reduce spoilage, measure refusals and dry matter, safe local forage/byproduct | Feed processing or mechanization after cost per usable nutrient/gain is demonstrated |

There is no cost amount in these tables. All cost and sale assumptions must come from the current local Market Prices module or a dated farm quote.
