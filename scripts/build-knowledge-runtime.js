const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const knowledgePath = path.join(root, 'knowledge', 'crop-intelligence-database', 'villicus-crop-knowledge.json');
const outputPath = path.join(root, 'farm-knowledge-data.js');

function buildKnowledgeRuntime() {
  const db = JSON.parse(fs.readFileSync(knowledgePath, 'utf8'));
  const unique = (items, key, label) => {
    const seen = new Set();
    for (const item of items || []) {
      const value = item && item[key];
      if (!value || seen.has(value)) throw new Error(`Invalid or duplicate ${label} ID: ${value}`);
      seen.add(value);
    }
  };

  unique(db.crops, 'id', 'crop');
  unique(db.production_domains, 'id', 'production domain');
  unique(db.farm_intelligence_guides, 'id', 'guide');
  unique(db.decision_playbooks, 'id', 'playbook');
  unique(db.economic_thresholds, 'id', 'threshold');
  unique(db.price_key_catalog, 'id', 'price key');

  const sourceDocs = (db.source_documents || []).map(({ content_text, ...doc }) => doc);
  const payload = {
    schemaVersion: db.schema_version,
    dataset: db.dataset,
    ontology: db.ontology,
    regions: db.regions,
    crops: db.crops,
    productionDomains: db.production_domains,
    guides: db.farm_intelligence_guides,
    playbooks: db.decision_playbooks,
    thresholds: db.economic_thresholds,
    planLessons: db.plan_lessons,
    priceKeys: db.price_key_catalog,
    priceContract: db.market_price_contract,
    retrievalContract: db.retrieval_contract,
    thresholdModel: db.economic_threshold_model,
    entries: db.entries,
    calendarRules: db.calendar_rules,
    practiceCards: db.practice_cards,
    sourceDocuments: sourceDocs,
    externalSources: db.external_sources,
    knownGaps: db.known_gaps,
    fullTextUrl: 'knowledge/crop-intelligence-database/villicus-crop-knowledge.json',
  };

  const json = JSON.stringify(payload).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const code = `/* GENERATED from knowledge/crop-intelligence-database/villicus-crop-knowledge.json. Do not edit by hand. */\nwindow.VILLICUS_KNOWLEDGE_DATA = ${json};\n`;
  fs.writeFileSync(outputPath, code, 'utf8');
  return { crops: db.crops.length, domains: db.production_domains.length, guides: db.farm_intelligence_guides.length, bytes: Buffer.byteLength(code) };
}

if (require.main === module) {
  try {
    const result = buildKnowledgeRuntime();
    console.log(`Generated Farm Knowledge runtime: ${result.crops} crops, ${result.domains} domains, ${result.guides} guides (${(result.bytes / 1024).toFixed(0)} KB)`);
  } catch (err) {
    console.error('Farm Knowledge generation failed:', err && err.message || err);
    process.exitCode = 1;
  }
}

module.exports = buildKnowledgeRuntime;
