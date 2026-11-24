PRAGMA foreign_keys = ON;
CREATE TABLE metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE dataset_document (
  document_id TEXT PRIMARY KEY,
  document_json TEXT NOT NULL
);
CREATE TABLE regions (
  region_id TEXT PRIMARY KEY,
  parent_region_id TEXT REFERENCES regions(region_id),
  name TEXT NOT NULL,
  country_code TEXT,
  coverage_status TEXT NOT NULL,
  operational_advice_allowed INTEGER NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE crops (
  crop_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scientific_name TEXT,
  category TEXT NOT NULL,
  coverage_status TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE sources (
  source_id TEXT PRIMARY KEY,
  source_group TEXT NOT NULL,
  source_kind TEXT NOT NULL,
  status TEXT,
  file_name TEXT,
  sha256 TEXT,
  url TEXT,
  record_json TEXT NOT NULL
);
CREATE TABLE production_domains (
  domain_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  domain_kind TEXT NOT NULL,
  coverage_status TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE farm_intelligence_guides (
  guide_id TEXT PRIMARY KEY,
  scope_type TEXT NOT NULL,
  crop_id TEXT REFERENCES crops(crop_id),
  domain_id TEXT REFERENCES production_domains(domain_id),
  region_id TEXT NOT NULL REFERENCES regions(region_id),
  status TEXT NOT NULL,
  evidence_grade TEXT NOT NULL,
  record_json TEXT NOT NULL,
  CHECK ((scope_type = 'crop' AND crop_id IS NOT NULL AND domain_id IS NULL)
      OR (scope_type = 'production_domain' AND domain_id IS NOT NULL AND crop_id IS NULL))
);
CREATE TABLE guide_sources (
  guide_id TEXT NOT NULL REFERENCES farm_intelligence_guides(guide_id),
  source_id TEXT NOT NULL REFERENCES sources(source_id),
  PRIMARY KEY (guide_id, source_id)
);
CREATE TABLE source_documents (
  source_id TEXT PRIMARY KEY REFERENCES sources(source_id),
  title TEXT NOT NULL,
  content_kind TEXT NOT NULL,
  source_status TEXT NOT NULL,
  extraction_status TEXT NOT NULL,
  page_count INTEGER,
  content_text TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE source_document_crops (
  source_id TEXT NOT NULL REFERENCES source_documents(source_id),
  crop_id TEXT NOT NULL REFERENCES crops(crop_id),
  PRIMARY KEY (source_id, crop_id)
);
CREATE TABLE source_document_domains (
  source_id TEXT NOT NULL REFERENCES source_documents(source_id),
  domain_id TEXT NOT NULL REFERENCES production_domains(domain_id),
  PRIMARY KEY (source_id, domain_id)
);
CREATE TABLE source_claims (
  claim_id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(source_id),
  crop_id TEXT REFERENCES crops(crop_id),
  claim_type TEXT NOT NULL,
  status TEXT NOT NULL,
  geography TEXT,
  period TEXT,
  statement TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE entries (
  entry_id TEXT PRIMARY KEY,
  entry_type TEXT NOT NULL,
  title TEXT NOT NULL,
  region_id TEXT NOT NULL REFERENCES regions(region_id),
  crop_id TEXT REFERENCES crops(crop_id),
  status TEXT NOT NULL,
  valid_from TEXT,
  valid_until TEXT,
  evidence_grade TEXT,
  measure TEXT,
  value REAL,
  unit TEXT,
  record_json TEXT NOT NULL
);
CREATE TABLE practice_cards (
  card_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  region_id TEXT NOT NULL REFERENCES regions(region_id),
  scope TEXT NOT NULL,
  priority TEXT NOT NULL,
  evidence_grade TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE crop_sources (
  crop_id TEXT NOT NULL REFERENCES crops(crop_id),
  source_id TEXT NOT NULL REFERENCES sources(source_id),
  PRIMARY KEY (crop_id, source_id)
);
CREATE INDEX idx_source_documents_kind ON source_documents(content_kind, extraction_status);
CREATE INDEX idx_source_claims_crop_status ON source_claims(crop_id, status);
CREATE INDEX idx_source_claims_source ON source_claims(source_id);
CREATE INDEX idx_guides_crop_region ON farm_intelligence_guides(crop_id, region_id, status);
CREATE INDEX idx_guides_domain_region ON farm_intelligence_guides(domain_id, region_id, status);
CREATE TABLE entry_sources (
  entry_id TEXT NOT NULL REFERENCES entries(entry_id),
  source_id TEXT NOT NULL REFERENCES sources(source_id),
  PRIMARY KEY (entry_id, source_id)
);
CREATE TABLE practice_sources (
  card_id TEXT NOT NULL REFERENCES practice_cards(card_id),
  source_id TEXT NOT NULL REFERENCES sources(source_id),
  PRIMARY KEY (card_id, source_id)
);
CREATE TABLE decision_playbooks (
  playbook_id TEXT PRIMARY KEY,
  region_id TEXT NOT NULL REFERENCES regions(region_id),
  status TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE playbook_sources (
  playbook_id TEXT NOT NULL REFERENCES decision_playbooks(playbook_id),
  source_id TEXT NOT NULL REFERENCES sources(source_id),
  PRIMARY KEY (playbook_id, source_id)
);
CREATE TABLE economic_thresholds (
  threshold_id TEXT PRIMARY KEY,
  crop_id TEXT NOT NULL REFERENCES crops(crop_id),
  region_id TEXT NOT NULL REFERENCES regions(region_id),
  pest_id TEXT NOT NULL,
  status TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE threshold_sources (
  threshold_id TEXT NOT NULL REFERENCES economic_thresholds(threshold_id),
  source_id TEXT NOT NULL REFERENCES sources(source_id),
  PRIMARY KEY (threshold_id, source_id)
);
CREATE TABLE plan_lessons (
  lesson_id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  record_json TEXT NOT NULL
);
CREATE TABLE plan_lesson_sources (
  lesson_id TEXT NOT NULL REFERENCES plan_lessons(lesson_id),
  source_id TEXT NOT NULL REFERENCES sources(source_id),
  PRIMARY KEY (lesson_id, source_id)
);
CREATE TABLE price_key_catalog (
  price_key_id TEXT PRIMARY KEY,
  price_kind TEXT NOT NULL,
  crop_id TEXT REFERENCES crops(crop_id),
  domain_id TEXT REFERENCES production_domains(domain_id),
  app_item_id TEXT,
  record_json TEXT NOT NULL
);
CREATE TABLE playbook_price_keys (
  playbook_id TEXT NOT NULL REFERENCES decision_playbooks(playbook_id),
  price_key_id TEXT NOT NULL REFERENCES price_key_catalog(price_key_id),
  PRIMARY KEY (playbook_id, price_key_id)
);
CREATE TABLE guide_playbooks (
  guide_id TEXT NOT NULL REFERENCES farm_intelligence_guides(guide_id),
  playbook_id TEXT NOT NULL REFERENCES decision_playbooks(playbook_id),
  PRIMARY KEY (guide_id, playbook_id)
);
CREATE TABLE guide_price_keys (
  guide_id TEXT NOT NULL REFERENCES farm_intelligence_guides(guide_id),
  price_key_id TEXT NOT NULL REFERENCES price_key_catalog(price_key_id),
  PRIMARY KEY (guide_id, price_key_id)
);
CREATE VIRTUAL TABLE knowledge_search USING fts5(
  record_id UNINDEXED,
  record_type UNINDEXED,
  status UNINDEXED,
  source_id UNINDEXED,
  title,
  body
);
CREATE INDEX idx_entries_crop_region ON entries(crop_id, region_id, status);
CREATE INDEX idx_entries_validity ON entries(valid_from, valid_until);
CREATE INDEX idx_sources_status ON sources(status, source_group);
CREATE INDEX idx_thresholds_crop_pest ON economic_thresholds(crop_id, pest_id, status);
CREATE INDEX idx_playbooks_status ON decision_playbooks(status, region_id);
