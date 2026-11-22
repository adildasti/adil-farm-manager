// ================================================================
// VILLICUS — local-first farm operations
// ================================================================

// ================================================================
// DEFAULT DATA
// ================================================================
// Pakistan cropping seasons: Kharif = Apr-Sep, Rabi = Oct-Mar. Rabi is labelled by its sowing year.
function afmDefaultSeason(d) {
  d = d || new Date();
  const m = d.getMonth(), y = d.getFullYear();
  if(m >= 3 && m <= 8) return 'Kharif ' + y;
  return 'Rabi ' + (m >= 9 ? y : y - 1);
}

function defaultState() {
  return {
    fields: [],
    partners: [],
    crops: [
      {id:'c1',name:'Mung Bean',emoji:'🌿',season:'Kharif',days:70,notes:'Fast-growing summer legume'},
      {id:'c2',name:'Wheat',emoji:'🌾',season:'Rabi',days:130,notes:'Winter staple grain'},
      {id:'c3',name:'Cotton',emoji:'🪴',season:'Kharif',days:165,notes:'Cash crop'},
      {id:'c4',name:'Rice',emoji:'🍚',season:'Kharif',days:125,notes:'Paddy / transplanted'},
      {id:'c5',name:'Sunflower',emoji:'🌻',season:'Kharif',days:100,notes:'Saline-tolerant option'},
      {id:'c6',name:'Canola',emoji:'🛢️',season:'Rabi',days:120,notes:'Good rotation after legumes'},
      {id:'c7',name:'Maize',emoji:'🌽',season:'Kharif',days:110,notes:'Versatile cereal'},
      {id:'c8',name:'Onion',emoji:'🧅',season:'Rabi',days:130,notes:'High-value vegetable'},
      {id:'c9',name:'Sesame',emoji:'🌿',season:'Kharif',days:90,notes:'Drought-tolerant oil seed'},
      {id:'crop-mustard-canola',name:'Mustard / Canola',emoji:'🌼',season:'Rabi',days:120,notes:'Oilseed rotation after mungbean'},
    ],
    activities: [],
    cycles: [],
    fertPlans: [],
    irrPlans: [],
    pestPlans: [],
    cropSeasonPlans: [],
    loans: [],
    repayments: [],
    receivables: [],
    receivablePayments: [],
    khataParties: [],
    khataEntries: [],
    settlements: [],
    notes: [],
    reminders: [],
    tasks: [],
    inventory: [],
    tubewells: [],
    tubewellLogs: [],
    harvestLogs: [],
    harvestDist: [],
    harvestSacLogs: [],
    harvestSacSeq: {prefixA:'FARM', prefixB:'FARM', nextNo:1},
    cottonPickings: [],
    cottonPickerPayments: [],
    harvestSales: [],
    harvestLots: [],
    mandiOverrides: {},
    wxActionLog: [],
    cropCalendarEvents: [],
    cycleCostLog: [],
    fieldObservations: [],
    auditTrail: [],
    season: afmDefaultSeason(),
    mandiOverridesByProfile: {},
  };
}

// ================================================================
// STATE
// ================================================================
const AFM_STORAGE_KEY = 'afm2';
const AFM_DB_NAME = 'adil_farm_manager_db';
const AFM_DB_VERSION = 1;
const AFM_STATE_STORE = 'state';
const AFM_STATE_ID = 'farm';
const AFM_ARRAY_KEYS = ['activities','cycles','fields','partners','crops','fertPlans','irrPlans',
  'pestPlans','cropSeasonPlans','loans','repayments','receivables','receivablePayments','settlements','notes',
  'reminders','tasks','inventory','tubewells','tubewellLogs','harvestLogs','harvestDist',
  'harvestSacLogs','cottonPickings','cottonPickerPayments','harvestSales','harvestLots','khataParties','khataEntries',
  'wxActionLog','cycleCostLog','cropCalendarEvents','fieldObservations','auditTrail'];
let _afmDbPromise = null;
let _afmStorageReady = false;
let _afmStorageProblem = '';
let _afmSaveTimer = null;

function normalizeStateShape(data) {
  const defaults = defaultState();
  const next = Object.assign({}, defaults, data || {});
  AFM_ARRAY_KEYS.forEach(k => { if(!Array.isArray(next[k])) next[k] = []; });
  if(typeof next.mandiOverrides !== 'object' || Array.isArray(next.mandiOverrides) || !next.mandiOverrides) next.mandiOverrides = {};
  if(typeof next.mandiOverridesByProfile !== 'object' || Array.isArray(next.mandiOverridesByProfile) || !next.mandiOverridesByProfile) next.mandiOverridesByProfile = {};
  if(!next.harvestSacSeq || typeof next.harvestSacSeq !== 'object') next.harvestSacSeq = {prefixA:'ABCD', prefixB:'ABCD', nextNo:1};
  if(!next.dataMeta || typeof next.dataMeta !== 'object' || Array.isArray(next.dataMeta)) next.dataMeta = {};
  if(!next.grainRates || typeof next.grainRates !== 'object' || Array.isArray(next.grainRates)) next.grainRates = {};
  if(!next.dataMeta.migrations || typeof next.dataMeta.migrations !== 'object') next.dataMeta.migrations = {};
  return next;
}

function afmRefKey(value) { return String(value == null ? '' : value).trim().replace(/\s+/g, ' ').toLocaleLowerCase(); }
function afmCloneState(value) { try { return JSON.parse(JSON.stringify(value)); } catch(_) { return null; } }

// One-time repair for duplicate primary keys. Records are retained; only later duplicates receive new IDs.
function afmRepairDuplicateIds(state) {
  const repairs = [];
  (AFM_ARRAY_KEYS || []).forEach(key => {
    const rows = state[key];
    if(!Array.isArray(rows)) return;
    const seen = new Set();
    rows.forEach((row, index) => {
      if(!row || typeof row !== 'object') return;
      const oldId = String(row.id || '').trim();
      if(!oldId || seen.has(oldId)) {
        const newId = uid();
        row.id = newId;
        repairs.push({collection:key, index, oldId, newId, label:String(row.name || row.crop || row.type || '')});
        seen.add(newId);
      } else seen.add(oldId);
    });
  });
  if(repairs.length) {
    state.dataMeta = state.dataMeta || {};
    state.dataMeta.idRepairLog = (state.dataMeta.idRepairLog || []).concat(repairs).slice(-1000);
  }
  return repairs;
}

function afmAddMigrationWarning(state, warning) {
  state.dataMeta = state.dataMeta || {};
  state.dataMeta.migrationWarnings = state.dataMeta.migrationWarnings || [];
  const same = w => w && w.recordId === warning.recordId && w.collection === warning.collection && w.entity === warning.entity && String(w.oldId || '') === String(warning.oldId || '');
  if(!state.dataMeta.migrationWarnings.some(same)) state.dataMeta.migrationWarnings.push(warning);
}

// When the duplicate ID is the only old link, recover its intended target from the stored name snapshot.
function afmRepairReferencesToDuplicateIds(state, repairs) {
  const fieldRepairs = (repairs || []).filter(r => r.collection === 'fields' && r.oldId);
  const cropRepairs = (repairs || []).filter(r => r.collection === 'crops' && r.oldId);
  const partnerRepairs = (repairs || []).filter(r => r.collection === 'partners' && r.oldId);
  const activityRepairs = (repairs || []).filter(r => r.collection === 'activities' && r.oldId);
  const resolveDuplicateTarget = (rows, collection, oldId, label) => {
    const duplicates = rows.filter(r => String(r.oldId) === String(oldId));
    if(!duplicates.length) return {target:null, ambiguous:false};
    const ids = new Set([String(oldId), ...duplicates.map(r=>String(r.newId))]);
    const candidates = (state[collection] || []).filter(r => ids.has(String(r.id)));
    const matches = label ? candidates.filter(r => afmRefKey(r.name || r.crop || r.label) === afmRefKey(label)) : [];
    if(matches.length === 1) return {target:String(matches[0].id) === String(oldId) ? null : String(matches[0].id), ambiguous:false};
    return {target:null, ambiguous:true};
  };
  const warnAmbiguous = (record, collection, entity, oldId) => {
    const warning = {recordId:record.id || '', collection, entity, oldId:String(oldId), reason:`Ambiguous duplicate ${entity} ID; review this record against the pre-repair snapshot.`};
    afmAddMigrationWarning(state, warning);
  };
  const resolve = (record, rows, collection, entity, oldId, label) => {
    const result = resolveDuplicateTarget(rows, collection, oldId, label);
    if(result.ambiguous) warnAmbiguous(record, collection, entity, oldId);
    return result.target;
  };
  const visit = (record, collection, inheritedPartnerName, rootRecord) => {
    if(!record || typeof record !== 'object') return;
    rootRecord = rootRecord || record;
    const fieldIds = Array.isArray(record.fieldIds) ? record.fieldIds : [];
    const fieldNames = Array.isArray(record.fields) ? record.fields : typeof record.fields === 'string' ? record.fields.split(',').map(x=>x.trim()) : (Array.isArray(record.assignedFieldNames) ? record.assignedFieldNames : []);
    fieldIds.forEach((id, i) => {
      const repaired = resolve(rootRecord, fieldRepairs, 'fields', 'field', id, fieldNames[i]);
      if(repaired) fieldIds[i] = repaired;
    });
    if(Array.isArray(record.assignedFields)) record.assignedFields = record.assignedFields.map((id, i) => resolve(rootRecord, fieldRepairs, 'fields', 'field', id, record.assignedFieldNames?.[i]) || id);
    if(record.fieldId) {
      const repaired = resolve(rootRecord, fieldRepairs, 'fields', 'field', record.fieldId, record.field);
      if(repaired) record.fieldId = repaired;
    }
    if(record.cropId) {
      const repaired = resolve(rootRecord, cropRepairs, 'crops', 'crop', record.cropId, record.crop);
      if(repaired) record.cropId = repaired;
    }
    if(record.partnerId) {
      const repaired = resolve(rootRecord, partnerRepairs, 'partners', 'partner', record.partnerId, record.partnerName || inheritedPartnerName);
      if(repaired) record.partnerId = repaired;
    }
    if(record.paidByPartnerId) {
      const repaired = resolve(rootRecord, partnerRepairs, 'partners', 'partner', record.paidByPartnerId, record.partnerName || inheritedPartnerName);
      if(repaired) record.paidByPartnerId = repaired;
    }
    if(Array.isArray(record.partnerIds)) record.partnerIds = record.partnerIds.map(id => resolve(rootRecord, partnerRepairs, 'partners', 'partner', id, record.partnerName || inheritedPartnerName) || id);
    if(record.activityId) {
      const activityLabel = record.activityType || record.activityName || record.activity || (collection === 'activities' ? record.type : '');
      const repaired = resolve(rootRecord, activityRepairs, 'activities', 'activity', record.activityId, activityLabel);
      if(repaired) record.activityId = repaired;
    }
    Object.keys(record).forEach(key => {
      if(['fields','fieldIds','assignedFields','assignedFieldNames','field','fieldId','crop','cropId','partnerId','paidByPartnerId','partnerIds'].includes(key)) return;
      const value = record[key];
      const partnerName = record.partnerName || inheritedPartnerName;
      if(Array.isArray(value)) value.forEach(item => { if(item && typeof item === 'object') visit(item, collection, partnerName, rootRecord); });
      else if(value && typeof value === 'object') visit(value, collection, partnerName, rootRecord);
    });
  };
  (AFM_ARRAY_KEYS || []).filter(k => !['fields','crops'].includes(k)).forEach(k => (state[k] || []).forEach(record=>visit(record,k,'')));
  return state;
}

function afmEnsureFieldPlaceholder(state, label) {
  const name = String(label || '').trim();
  if(!name) return null;
  const key = afmRefKey(name);
  let field = (state.fields || []).find(f => afmRefKey(f.name) === key);
  if(!field) {
    field = {id:uid(), name, location:'', acres:null, soil:'', costPerAcre:null, yieldPerAcre:null, profitPerAcre:null, migrationPlaceholder:true};
    state.fields.push(field);
  }
  return field;
}

function afmEnsureCropPlaceholder(state, label) {
  const name = String(label || '').trim();
  if(!name) return null;
  const key = afmRefKey(name);
  let crop = (state.crops || []).find(c => afmRefKey(c.name) === key);
  if(!crop) {
    crop = {id:uid(), name, emoji:'🌱', season:'', days:null, notes:'Imported reference; edit crop details for your region.', migrationPlaceholder:true};
    state.crops.push(crop);
  }
  return crop;
}

// Keep the human-readable names as snapshots for display and exports. fieldIds/cropId are the canonical links.
function afmNormalizeRecordReferences(record, state) {
  if(!record || typeof record !== 'object') return;
  const fields = Array.isArray(record.fields) ? record.fields : null;
  const fieldText = typeof record.fields === 'string' ? record.fields : null;
  const fieldIds = Array.isArray(record.fieldIds) ? record.fieldIds : [];
  if(fields || fieldText || fieldIds.length) {
    const refs = fields || (fieldText ? fieldText.split(',').map(x=>x.trim()).filter(Boolean) : fieldIds);
    const ids = [];
    const labels = [];
    refs.forEach((ref, i) => {
      const byId = (state.fields || []).find(f => String(f.id) === String(fieldIds[i] || ref));
      const byName = (state.fields || []).find(f => afmRefKey(f.name) === afmRefKey(ref));
      // Once an ID exists it is authoritative. Names remain snapshots for display and legacy import only.
      let field = byId || byName;
      if(!field) field = afmEnsureFieldPlaceholder(state, fields ? ref : `Recovered field ${String(ref)}`);
      if(field && !ids.includes(field.id)) { ids.push(field.id); labels.push(field.name); }
    });
    record.fieldIds = ids;
    if(fields) record.fields = labels;
    else if(fieldText !== null) record.fields = labels.join(', ');
  }
  if(typeof record.field === 'string' || record.fieldId) {
    const byId = (state.fields || []).find(f => String(f.id) === String(record.fieldId || record.field));
    const byName = (state.fields || []).find(f => afmRefKey(f.name) === afmRefKey(record.field));
    const field = byId || byName || (record.field ? afmEnsureFieldPlaceholder(state, record.field) : (record.fieldId ? afmEnsureFieldPlaceholder(state, `Recovered field ${record.fieldId}`) : null));
    if(field) { record.fieldId = field.id; if(typeof record.field === 'string') record.field = field.name; }
  }
  if(typeof record.crop === 'string' || record.cropId) {
    const byId = (state.crops || []).find(c => String(c.id) === String(record.cropId || record.crop));
    const byName = (state.crops || []).find(c => afmRefKey(c.name) === afmRefKey(record.crop));
    const crop = byId || byName || (record.crop ? afmEnsureCropPlaceholder(state, record.crop) : (record.cropId ? afmEnsureCropPlaceholder(state, `Recovered crop ${record.cropId}`) : null));
    if(crop) { record.cropId = crop.id; record.crop = crop.name; }
  }
  Object.keys(record).forEach(key => {
    const value = record[key];
    if(key === 'fields' || key === 'fieldIds' || key === 'field' || key === 'fieldId' || key === 'crop' || key === 'cropId') return;
    if(Array.isArray(value)) value.forEach(item => { if(item && typeof item === 'object') afmNormalizeRecordReferences(item, state); });
    else if(value && typeof value === 'object') afmNormalizeRecordReferences(value, state);
  });
}

function afmNormalizeReferences(state) {
  (AFM_ARRAY_KEYS || []).forEach(key => {
    if(key === 'fields' || key === 'crops') return;
    (state[key] || []).forEach(row => afmNormalizeRecordReferences(row, state));
  });
}

function afmNormalizePartnerFieldAssignments(state) {
  (state.partners || []).forEach(partner => {
    const source = Array.isArray(partner.assignedFields) ? partner.assignedFields : (Array.isArray(partner.assignedFieldIds) ? partner.assignedFieldIds : []);
    const snapshots = Array.isArray(partner.assignedFieldNames) ? partner.assignedFieldNames : [];
    const ids = [], names = [];
    source.forEach((value, index) => {
      const byId = (state.fields || []).find(field => String(field.id) === String(value));
      const byName = (state.fields || []).find(field => afmRefKey(field.name) === afmRefKey(snapshots[index] || value));
      const field = byId || byName;
      if(field && !ids.includes(String(field.id))) { ids.push(String(field.id)); names.push(field.name); }
      else if(!field && String(value || '').trim() && !ids.includes(String(value))) { ids.push(String(value)); names.push(String(snapshots[index] || '')); }
    });
    partner.assignedFields = ids;
    partner.assignedFieldNames = names;
  });
}

function afmFieldIdsFor(record, state) {
  state = state || (typeof S !== 'undefined' ? S : {fields:[]});
  const fieldLabels = Array.isArray(record?.fields) ? record.fields : typeof record?.fields === 'string' ? record.fields.split(',').map(x=>x.trim()).filter(Boolean) : [];
  const refs = Array.isArray(record?.fieldIds) && record.fieldIds.length
    ? record.fieldIds
    : fieldLabels;
  const fields = state.fields || [];
  return [...new Set(refs.map(ref => {
    const byId = fields.find(field => String(field.id) === String(ref));
    const byName = fields.find(field => afmRefKey(field.name) === afmRefKey(ref));
    return String((byId || byName)?.id || '');
  }).filter(Boolean))];
}

function afmCropIdFor(record, state) {
  state = state || (typeof S !== 'undefined' ? S : {crops:[]});
  if(record?.cropId && (state.crops || []).some(crop => String(crop.id) === String(record.cropId))) return String(record.cropId);
  return String((state.crops || []).find(crop => afmRefKey(crop.name) === afmRefKey(record?.crop))?.id || '');
}

function afmRepairLinkedCycleIds(state, repairs) {
  const dupes = (repairs || []).filter(r => r.collection === 'cycles' && r.oldId);
  if(!dupes.length) return;
  const grouped = new Map();
  dupes.forEach(r => { if(!grouped.has(r.oldId)) grouped.set(r.oldId, []); grouped.get(r.oldId).push(state.cycles[r.index]); });
  const refLists = ['activities','tasks','fieldObservations','harvestLogs','harvestSacLogs','cottonPickings','cycleCostLog'];
  refLists.forEach(key => (state[key] || []).forEach(record => {
    const candidates = grouped.get(String(record.cycleId || ''));
    if(!candidates?.length) return;
    const all = [...(state.cycles || []).filter(c => String(c.id) === String(record.cycleId)), ...candidates].filter(Boolean);
    const scored = all.map(c => {
      let score = 0;
      if(record.cropId && c.cropId && String(record.cropId) === String(c.cropId)) score += 8;
      else if(record.crop && c.crop && afmRefKey(record.crop) === afmRefKey(c.crop)) score += 8;
      const common = (record.fieldIds || []).filter(id => (c.fieldIds || []).includes(id)).length;
      score += common * 4;
      if(record.date && c.start && c.harvest && record.date >= c.start && record.date <= c.harvest) score += 2;
      return {c, score};
    }).sort((a,b) => b.score-a.score);
    const highest = scored[0]?.score || 0;
    const winners = scored.filter(x => x.score === highest);
    if(highest > 0 && winners.length === 1) record.cycleId = winners[0].c.id;
    else afmAddMigrationWarning(state, {recordId:record.id || '',collection:'cycles',entity:'cycle',oldId:String(record.cycleId),reason:'Ambiguous duplicate cycle ID; review this record against the pre-repair snapshot.'});
  }));
}

function afmRepairInventedFieldDefaults(state) {
  const repaired = [];
  (state.fields || []).forEach(f => {
    const previous = {}, cleared = [];
    [['costPerAcre',25000],['yieldPerAcre',7],['profitPerAcre',20000]].forEach(([key,value]) => {
      if(f[key] !== null && f[key] !== '' && Number(f[key]) === value) { previous[key] = f[key]; f[key] = null; cleared.push(key); }
    });
    if(cleared.length) repaired.push({fieldId:f.id, fieldName:f.name, previous, cleared});
  });
  if(repaired.length) {
    state.dataMeta = state.dataMeta || {};
    state.dataMeta.repairLog = (state.dataMeta.repairLog || []).concat(repaired).slice(-500);
  }
  return repaired;
}

function afmMigrateInventedFieldDefaults(state) {
  state = state || S;
  state.dataMeta = state.dataMeta || {};
  state.dataMeta.migrations = state.dataMeta.migrations || {};
  if(state.dataMeta.migrations.inventedFieldDefaultsV2) return false;
  afmRepairInventedFieldDefaults(state);
  state.dataMeta.migrations.inventedFieldDefaultsV2 = true;
  return true;
}

// Imported backups and all local commits pass through this normalizer, so linked entities stay addressable by ID.
function afmPrepareFarmState(state) {
  state = normalizeStateShape(state);
  const idRepairs = afmRepairDuplicateIds(state);
  afmRepairReferencesToDuplicateIds(state, idRepairs);
  (state.activities || []).forEach(a => {
    if(a && a.unit === 'Rs') { a.isMoney = true; a.unit = 'money'; }
  });
  afmNormalizeReferences(state);
  afmNormalizePartnerFieldAssignments(state);
  afmRepairLinkedCycleIds(state, idRepairs);
  afmNormalizePartnerShares(state);
  afmMigrateSettlementAllocations(state);
  return state;
}

function afmPartnerShareRows(activity, state) {
  state = state || (typeof S !== 'undefined' ? S : null) || {partners:[]};
  const partners = state.partners || [];
  const totalPct = afmClampPct(activity?.partnerPct, 100 - afmClampPct(activity?.ownerPct, 50));
  const rows = (activity?.partnerShares || []).filter(x => x && partners.some(p => String(p.id) === String(x.partnerId)) && Number(x.pct) > 0);
  if(rows.length && !activity?.partnerSharesAuto) {
    const byPartner = new Map();
    rows.forEach(x => byPartner.set(String(x.partnerId), (byPartner.get(String(x.partnerId)) || 0) + Math.max(0, Number(x.pct) || 0)));
    const validRows = [...byPartner].map(([partnerId,pct]) => ({partnerId,pct}));
    const sum = validRows.reduce((n,x)=>n+x.pct,0);
    let used = 0;
    return validRows.map((x,i) => {
      const pct = i === validRows.length - 1 ? Math.max(0,totalPct-used) : Math.round(totalPct*x.pct/sum*10000)/10000;
      used += pct;
      return {partnerId:x.partnerId,pct};
    });
  }
  if(totalPct <= 0 || !partners.length) return [];
  let selectedIds = Array.isArray(activity?.partnerIds) ? activity.partnerIds.map(String) : [];
  if(activity?.partnerId) selectedIds = [String(activity.partnerId)];
  if(!selectedIds.length && Array.isArray(activity?.fieldIds) && activity.fieldIds.length) {
    selectedIds = partners.filter(p => (p.assignedFields || []).some(id => activity.fieldIds.includes(id))).map(p => String(p.id));
  }
  if(!selectedIds.length) selectedIds = partners.map(p => String(p.id));
  const selected = partners.filter(p => selectedIds.includes(String(p.id)));
  if(!selected.length) return [];
  const rawWeights = selected.map(p => Math.max(0, Number(p.share) || 0));
  const weightSum = rawWeights.reduce((sum, n) => sum + n, 0) || selected.length;
  let used = 0;
  return selected.map((p, i) => {
    const pct = i === selected.length - 1 ? Math.max(0, totalPct - used) : Math.round(totalPct * ((rawWeights[i] || (weightSum === selected.length ? 1 : 0)) / weightSum) * 10000) / 10000;
    used += pct;
    return {partnerId:String(p.id), pct};
  });
}

function afmNormalizePartnerShares(state) {
  if(!state?.partners?.length) return;
  (state.activities || []).forEach(a => {
    if(!a || !afmIsMoneyActivity(a)) return;
    const valid = (a.partnerShares || []).filter(x => x && state.partners.some(p => String(p.id) === String(x.partnerId)) && Number(x.pct) > 0);
    if(valid.length && !a.partnerSharesAuto) a.partnerShares = afmPartnerShareRows(a, state);
    else {
      a.partnerShares = afmPartnerShareRows({...a,partnerShares:[],partnerSharesAuto:false}, state);
      a.partnerSharesAuto = true;
    }
  });
}

function afmPartnerShareAmount(activity, partnerId, state) {
  if(!partnerId) return shareAmount(activity, 'partner');
  const row = afmPartnerShareRows(activity, state).find(x => String(x.partnerId) === String(partnerId));
  return row ? Math.round((Number(activity?.amount) || 0) * Number(row.pct) / 100) : 0;
}

function afmPrimaryPartnerId(state) { return (state?.partners || (typeof S !== 'undefined' ? S.partners : []) || [])[0]?.id || ''; }
function afmPartnerLabel(partnerId) {
  const partners = (typeof S !== 'undefined' ? S.partners : []) || [];
  if(partnerId) return partners.find(p => String(p.id) === String(partnerId))?.name || 'Partner';
  return partners.length === 1 ? partners[0].name : partners.length > 1 ? 'All Partners' : 'Partner';
}
function afmSettlementPartnerLabel(settlement, state) {
  const partners = state?.partners || (typeof S !== 'undefined' ? S.partners : []) || [];
  const partnerId = afmSettlementPartnerId(settlement, state);
  if(partnerId) return partners.find(p => String(p.id) === String(partnerId))?.name || 'Partner';
  return partners.length > 1 ? 'Needs partner assignment' : afmPartnerLabel();
}
function afmSettlementPartnerId(settlement, state) {
  const partners = state?.partners || (typeof S !== 'undefined' ? S.partners : []) || [];
  return settlement?.partnerId || settlement?.allocations?.find(a => a?.partnerId)?.partnerId || (partners.length === 1 ? partners[0].id : '');
}

function afmActivityBalanceContribution(activity, partnerId, state) {
  if(!afmIsMoneyActivity(activity) || !(Number(activity.amount) > 0) || !activity.paidBy || activity.paidBy === 'split') return 0;
  const ownerAmt = shareAmount(activity, 'owner');
  const partnerAmt = afmPartnerShareAmount(activity, partnerId, state);
  if(activity.paidBy === 'owner') return activity.type === 'Sale' ? -partnerAmt : partnerAmt;
  const payerId = String(activity.paidByPartnerId || activity.partnerId || '');
  if(payerId) {
    if(partnerId && payerId !== String(partnerId)) return 0;
    return activity.type === 'Sale' ? ownerAmt : -ownerAmt;
  }
  if(!partnerId) return activity.type === 'Sale' ? ownerAmt : -ownerAmt;
  const rows = afmPartnerShareRows(activity, state);
  const share = rows.find(row => String(row.partnerId) === String(partnerId));
  const partnerTotal = rows.reduce((sum, row) => sum + Number(row.pct || 0), 0);
  if(!share || partnerTotal <= 0) return 0;
  const amount = ownerAmt * Number(share.pct) / partnerTotal;
  return activity.type === 'Sale' ? amount : -amount;
}

function afmYieldPartnerRatio(distribution, partnerId, state) {
  state = state || S;
  const ownerPct = afmClampPct(distribution?.ownerPct, 50);
  if(ownerPct >= 100) return 0;
  const row = afmPartnerShareRows({partnerPct:100-ownerPct, ownerPct, fieldIds:distribution?.fieldIds,
    fields:distribution?.fields, partnerIds:distribution?.partnerIds}, state).find(x => String(x.partnerId) === String(partnerId));
  return row ? Math.max(0, Math.min(1, Number(row.pct) / (100-ownerPct))) : 0;
}

function afmSettlementAllocatedAmount(payment, partnerId, state) {
  state = state || S;
  if(!Array.isArray(payment?.allocations)) {
    const pid = afmSettlementPartnerId(payment, state);
    return !partnerId || String(pid) === String(partnerId) ? Number(payment?.amount) || 0 : 0;
  }
  if(!partnerId) return payment.allocations.reduce((sum, allocation) => sum + (Number(allocation.amount) || 0), 0);
  return payment.allocations.filter(a => String(a.partnerId || afmSettlementPartnerId(payment, state) || '') === String(partnerId || ''))
    .reduce((sum, allocation) => sum + (Number(allocation.amount) || 0), 0);
}

function afmAllocatedToActivity(activityId, partnerId, from, excludePaymentId, state) {
  state = state || S;
  return (state.settlements || []).reduce((sum, payment) => sum + (payment.id !== excludePaymentId && payment.from === from
    ? (payment.allocations || []).filter(a => String(a.activityId) === String(activityId) && String(a.partnerId || afmSettlementPartnerId(payment, state)) === String(partnerId || '')).reduce((n, a) => n + (Number(a.amount) || 0), 0)
    : 0), 0);
}

function afmSettlementItemsForPartner(partnerId, excludePaymentId, state) {
  state = state || S;
  const ids = partnerId ? [String(partnerId)] : [''];
  const result = [];
  (state.activities || []).forEach(activity => {
    if(!afmIsMoneyActivity(activity) || !(Number(activity.amount) > 0) || !activity.paidBy || activity.paidBy === 'split') return;
    ids.forEach(pid => {
      const contribution = afmActivityBalanceContribution(activity, pid || undefined, state);
      if(Math.abs(contribution) < 0.005) return;
      const from = contribution > 0 ? 'partner' : 'owner';
      const settledAmount = afmAllocatedToActivity(activity.id, pid, from, excludePaymentId, state);
      const remainingAmount = Math.max(0, Math.abs(contribution) - settledAmount);
      result.push({...activity, activityId:activity.id, partnerId:pid, partnerName:(state.partners||[]).find(p => String(p.id) === pid)?.name || 'Partner', contribution,
        settledAmount, remainingAmount, settlementFrom:from, settlementStatus:remainingAmount < 0.005 ? 'settled' : settledAmount > 0 ? 'partial' : 'open'});
    });
  });
  return result.sort((a,b) => (b.date || '').localeCompare(a.date || '') || String(a.id).localeCompare(String(b.id)));
}

function afmPlanSettlementAllocations(partnerId, from, amount, excludePaymentId, state) {
  state = state || S;
  let left = Math.max(0, Number(amount) || 0);
  const candidates = afmSettlementItemsForPartner(partnerId, excludePaymentId, state).filter(r => r.settlementFrom === from && r.remainingAmount > 0).sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const allocations = [];
  candidates.forEach(row => {
    if(left <= 0.005) return;
    const applied = Math.min(left, row.remainingAmount);
    allocations.push({activityId:row.activityId, partnerId:row.partnerId || partnerId || '', amount:Math.round(applied * 100) / 100});
    left = Math.round((left - applied) * 100) / 100;
  });
  return {allocations, unallocatedAmount:Math.max(0, Math.round(left * 100) / 100)};
}

function afmMigrateSettlementAllocations(state) {
  state = state || S;
  state.dataMeta = state.dataMeta || {};
  let changed = false;
  (state.settlements || []).forEach(payment => {
    if(!payment.partnerId && state.partners?.length === 1) { payment.partnerId = state.partners[0].id; changed = true; }
    if(!Array.isArray(payment.allocations)) {
      if(!payment.partnerId && state.partners?.length > 1) {
        payment.allocations = [];
        payment.unallocatedAmount = Math.max(0, Number(payment.amount) || 0);
        state.dataMeta.migrationWarnings = state.dataMeta.migrationWarnings || [];
        const warning = {collection:'settlements', settlementId:payment.id, reason:'Legacy settlement has no partner ID; assign it to the correct partner before applying it.'};
        if(!state.dataMeta.migrationWarnings.some(w => w && w.settlementId === warning.settlementId)) state.dataMeta.migrationWarnings.push(warning);
      } else {
        const pid = payment.partnerId || '';
        const plan = afmPlanSettlementAllocations(pid, payment.from || 'partner', payment.amount, payment.id, state);
        payment.allocations = plan.allocations;
        payment.unallocatedAmount = plan.unallocatedAmount;
      }
      changed = true;
    } else if(payment.unallocatedAmount === undefined || payment.unallocatedAmount === null || payment.unallocatedAmount === '') {
      const allocated = payment.allocations.reduce((sum, allocation) => sum + (Number(allocation.amount) || 0), 0);
      payment.unallocatedAmount = Math.max(0, Math.round(((Number(payment.amount) || 0) - allocated) * 100) / 100);
      changed = true;
    }
  });
  return changed;
}

function afmApplyIdentityMigration(state) {
  state = normalizeStateShape(state);
  const migrations = state.dataMeta.migrations;
  if(migrations.fieldCropIdsV1) return false;
  const idRepairs = afmRepairDuplicateIds(state);
  afmRepairReferencesToDuplicateIds(state, idRepairs);
  afmRepairInventedFieldDefaults(state);
  (state.activities || []).forEach(a => {
    if(a && a.unit === 'Rs') { a.isMoney = true; a.unit = 'money'; }
  });
  afmNormalizeReferences(state);
  afmNormalizePartnerFieldAssignments(state);
  afmRepairLinkedCycleIds(state, idRepairs);
  afmNormalizePartnerShares(state);
  migrations.fieldCropIdsV1 = true;
  migrations.inventedFieldDefaultsV1 = true;
  return true;
}

async function afmSavePreIdentityMigrationCopy(state) {
  const copy = {at:new Date().toISOString(), state:afmCloneState(state)};
  try { await afmDbSet('pre-field-crop-id-v1', copy); return true; } catch(_) {}
  try { localStorage.setItem('afm_pre_field_crop_id_v1', JSON.stringify(copy)); return true; } catch(_) {}
  return false;
}

async function afmSavePreCanonicalRepairCopy(state) {
  const copy = {at:new Date().toISOString(), state:afmCloneState(state)};
  try { await afmDbSet('pre-canonical-repair-latest', copy); return true; } catch(_) {}
  try { localStorage.setItem('afm_pre_canonical_repair_v1', JSON.stringify(copy)); return true; } catch(_) {}
  return false;
}

function readLegacyState() {
  try {
    const r = localStorage.getItem(AFM_STORAGE_KEY);
    if(r) return normalizeStateShape(JSON.parse(r));
  } catch(e) {
    _afmStorageProblem = 'Old browser storage is corrupted. I kept it untouched and loaded a clean default state; restore a JSON backup if needed.';
  }
  return null;
}

function openAfmDb() {
  if(!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB is not available'));
  if(_afmDbPromise) return _afmDbPromise;
  _afmDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(AFM_DB_NAME, AFM_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if(!db.objectStoreNames.contains(AFM_STATE_STORE)) db.createObjectStore(AFM_STATE_STORE, { keyPath:'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
  });
  return _afmDbPromise;
}

function afmDbGet(id) {
  return openAfmDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(AFM_STATE_STORE, 'readonly');
    const req = tx.objectStore(AFM_STATE_STORE).get(id);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
  }));
}

function afmDbSet(id, value) {
  return openAfmDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(AFM_STATE_STORE, 'readwrite');
    tx.objectStore(AFM_STATE_STORE).put({ id, value, updatedAt:new Date().toISOString() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
  }));
}

function loadState() {
  return readLegacyState() || defaultState();
}
let S = loadState();
function save() {
  try {
    localStorage.setItem('afm2', JSON.stringify(S));
  } catch(e) {
    if(e.name==='QuotaExceededError'||e.name==='NS_ERROR_DOM_QUOTA_REACHED') {
      toast('⚠️ Storage full — data not saved. Export your data to avoid loss.');
    } else {
      toast('⚠️ Save failed: '+e.message);
    }
  }
}

const AFM_MIRROR_MAX_CHARS = 3500000; // stay well under the ~5MB localStorage quota
function _afmStamp(st) { return Date.parse(st && st.dataMeta && st.dataMeta.lastSavedAt) || 0; }

async function initStateStorage() {
  try {
    const dbState = await afmDbGet(AFM_STATE_ID);
    if(dbState) {
      S = normalizeStateShape(dbState);
      // The localStorage mirror is written on every save. If it is NEWER than the database, a save reached
      // the mirror but not IndexedDB (database was unavailable or the write failed) - adopt it, but keep the old copy.
      const mirror = readLegacyState();
      if(mirror && _afmStamp(mirror) > _afmStamp(S)) {
        try { await afmDbSet('recovery-before-mirror-adopt', S); } catch(_) {}
        S = mirror;
        await afmDbSet(AFM_STATE_ID, S);
        _afmStorageProblem = 'Recovered newer entries that were saved while the database was unavailable.';
      }
    } else {
      const legacy = readLegacyState();
      S = normalizeStateShape(legacy || S || defaultState());
      if(legacy) {
        try { localStorage.setItem('afm2_migrated_to_indexeddb', new Date().toISOString()); } catch(_) {}
      }
    }
    const beforeCanonicalization = afmCloneState(S);
    if(!S.dataMeta?.migrations?.fieldCropIdsV1) {
      const snapshotSaved = await afmSavePreIdentityMigrationCopy(S);
      if(!snapshotSaved && (S.fields?.length || S.activities?.length)) {
        _afmStorageProblem = 'The ID migration could not make an automatic recovery copy; export a backup before continuing.';
      }
    }
    const identityChanged = afmApplyIdentityMigration(S);
    const beforeCanonicalize = JSON.stringify(S);
    S = afmPrepareFarmState(S);
    const canonicalChanged = JSON.stringify(S) !== beforeCanonicalize;
    _afmStorageReady = true;
    if(canonicalChanged && !identityChanged && !await afmSavePreCanonicalRepairCopy(beforeCanonicalization)) {
      _afmStorageProblem = 'A data consistency repair was needed but its recovery copy could not be saved.';
    }
    // Use the same commit path as normal edits. This persists repairs even when a database
    // already carries an old migration marker, and keeps the mirror from reviving old IDs.
    if(identityChanged || canonicalChanged || !dbState) {
      save();
      await _afmFlushPendingSave();
    }
  } catch(e) {
    _afmStorageReady = false;
    _afmStorageProblem = 'IndexedDB storage is unavailable, so this session is using the smaller legacy fallback.';
    S = normalizeStateShape(S || readLegacyState() || defaultState());
  }
  updateStorageStatusUI();
  if(_afmStorageProblem) setTimeout(() => toast('Warning: '+_afmStorageProblem), 400);
}

async function _afmWriteNow() {
  try {
    if(_afmStorageReady) {
      await afmDbSet(AFM_STATE_ID, S);
      // Write-through mirror: keeps the fallback copy current (never stale) while the state fits in localStorage.
      try {
        const json = JSON.stringify(S);
        if(json.length <= AFM_MIRROR_MAX_CHARS) localStorage.setItem(AFM_STORAGE_KEY, json);
        else localStorage.removeItem(AFM_STORAGE_KEY); // too big to mirror: remove rather than leave a stale copy
      } catch(_) { try { localStorage.removeItem(AFM_STORAGE_KEY); } catch(__) {} }
    } else {
      localStorage.setItem(AFM_STORAGE_KEY, JSON.stringify(S));
    }
    updateStorageStatusUI();
  } catch(e) {
    try {
      localStorage.setItem(AFM_STORAGE_KEY, JSON.stringify(S));
    } catch(_) {
      if(e.name==='QuotaExceededError'||e.name==='NS_ERROR_DOM_QUOTA_REACHED') {
        toast('Storage full - data not saved. Export your data to avoid loss.');
      } else {
        toast('Save failed: '+e.message);
      }
    }
  }
}

let _afmSavePending = false;
function saveIndexedDbBackedState() {
  S = afmPrepareFarmState(S);
  S.dataMeta.lastSavedAt = new Date().toISOString();
  if(typeof _cycleMatchCache !== 'undefined') _cycleMatchCache.clear();
  _afmSavePending = true;
  clearTimeout(_afmSaveTimer);
  _afmSaveTimer = setTimeout(() => { _afmSavePending = false; _afmWriteNow(); }, 120);
  if(typeof AFM_CLOUD !== 'undefined') AFM_CLOUD.scheduleSync(S);
}
save = saveIndexedDbBackedState;

// Flush a pending debounced save the moment the app is hidden or closed, so the last entry is never lost
function _afmFlushPendingSave() {
  if(!_afmSavePending) return Promise.resolve();
  clearTimeout(_afmSaveTimer);
  _afmSavePending = false;
  return _afmWriteNow();
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden') _afmFlushPendingSave(); });
window.addEventListener('pagehide', _afmFlushPendingSave);

function setLastBackupDate(iso) {
  S = normalizeStateShape(S);
  S.dataMeta.lastBackupAt = iso;
  try { localStorage.setItem('afm_last_backup_at', iso); } catch(_) {}
  updateStorageStatusUI();
  save();
}

function getLastBackupDate() {
  if(S?.dataMeta?.lastBackupAt) return S.dataMeta.lastBackupAt;
  try { return localStorage.getItem('afm_last_backup_at') || ''; } catch(_) { return ''; }
}

function backupAgeLabel(iso) {
  if(!iso) return 'No backup recorded yet';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if(!Number.isFinite(days) || days < 0) return 'Backup date unknown';
  if(days === 0) return 'Backed up today';
  if(days === 1) return 'Last backup: yesterday';
  return 'Last backup: '+days+' days ago';
}

function updateStorageStatusUI() {
  const storageEl = document.getElementById('storage-engine-status');
  if(storageEl) storageEl.textContent = _afmStorageReady ? 'IndexedDB local database active' : 'Legacy storage fallback';
  const backupEl = document.getElementById('last-backup-status');
  if(backupEl) backupEl.textContent = backupAgeLabel(getLastBackupDate());
  if(typeof renderBackupSettings === 'function' && S && S.dataMeta) renderBackupSettings();
  updateNetworkStatusUI();
}

function updateNetworkStatusUI() {
  const online = navigator.onLine !== false;
  const el = document.getElementById('net-status');
  if(el) {
    el.textContent = online ? 'Online' : 'Offline';
    el.classList.toggle('offline', !online);
  }
  document.body?.classList.toggle('is-offline', !online);
}

function applyNumberInputGuards(root) {
  (root || document).querySelectorAll('input[type="number"]').forEach(input => {
    if(!input.hasAttribute('min')) input.setAttribute('min', '0');
  });
}

function cloneForAudit(value) {
  try { return JSON.parse(JSON.stringify(value || null)); } catch(_) { return null; }
}

function recordAuditTrail(entity, recordId, action, before, after) {
  if(!S.auditTrail) S.auditTrail = [];
  S.auditTrail.unshift({
    id: uid(),
    entity,
    recordId,
    action,
    at: new Date().toISOString(),
    before: cloneForAudit(before),
    after: cloneForAudit(after)
  });
  if(S.auditTrail.length > 1500) S.auditTrail.length = 1500;
}

// ================================================================
// EXPORT / IMPORT
// ================================================================
function buildBackupBlob() {
  // Include GeoMeasure saved plots so the backup is truly complete
  let geoMeasureSaved = [];
  try {
    const gmpRaw = localStorage.getItem('gmp_v4');
    if(gmpRaw) geoMeasureSaved = JSON.parse(gmpRaw);
  } catch(_) {}
  let cropTracker = null, settingsCopy = null;
  try { const r = localStorage.getItem('afm_crop_tracker_v1'); if(r) cropTracker = JSON.parse(r); } catch(_) {}
  try {
    const r = localStorage.getItem('afm_settings');
    if(r) { settingsCopy = JSON.parse(r); delete settingsCopy.aiApiKey; delete settingsCopy.anthropicKey; }
  } catch(_) {}
  const backupIso = new Date().toISOString();
  const backup = Object.assign({}, S, {
    _geoMeasureSaved: geoMeasureSaved,
    _cropTracker: cropTracker,
    _settings: settingsCopy,
    _backupVersion: 5,
    _backupDate: backupIso,
    _appVersion: 'Villicus v2',
    _storageEngine: _afmStorageReady ? 'IndexedDB' : 'Legacy fallback',
  });
  return {blob: new Blob([JSON.stringify(backup, null, 2)], {type: 'application/json'}), backupIso, geoCount: geoMeasureSaved.length};
}

// Save the file AND open the share sheet (WhatsApp, Drive, email...). A backup only counts once the file was really written.
async function exportData() {
  try {
    const {blob, backupIso, geoCount} = buildBackupBlob();
    const ok = await saveFileToDevice(blob, `afm-backup-${todayStr()}.json`, '✅ Backup saved - farm data + ' + geoCount + ' GeoMeasure plot' + (geoCount!==1?'s':''));
    if(ok) { setLastBackupDate(backupIso); S.dataMeta.backupSnoozeUntil = ''; save(); renderBackupBanner(); renderBackupSettings(); }
    return ok;
  } catch(e) {
    toast('⚠️ Export failed: ' + e.message);
    return false;
  }
}

// ---------- Backup reminders + automatic copy on the phone ----------
function backupReminderDays() {
  const v = S?.dataMeta?.backupReminderDays;
  return Number.isFinite(Number(v)) && v !== undefined && v !== null && v !== '' ? Number(v) : 7;
}
function autoBackupEnabled() { return S?.dataMeta?.autoBackup !== false; }
function isNativeApp() { const c = window.Capacitor; return !!(c && c.isNativePlatform && c.isNativePlatform()); }

function daysSinceBackup() {
  const iso = getLastBackupDate();
  if(!iso) return Infinity;
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return Number.isFinite(d) ? Math.max(0, d) : Infinity;
}

function backupIsDue() {
  const days = backupReminderDays();
  if(!days) return false;
  const snooze = S?.dataMeta?.backupSnoozeUntil;
  if(snooze && new Date(snooze) > new Date()) return false;
  return daysSinceBackup() >= days;
}

function snoozeBackupReminder() {
  const t = new Date(); t.setDate(t.getDate() + 1);
  S.dataMeta.backupSnoozeUntil = t.toISOString();
  save(); renderBackupBanner();
}

function renderBackupBanner() {
  const el = document.getElementById('dash-backup-banner'); if(!el) return;
  if(!backupIsDue()) { el.innerHTML = ''; return; }
  const d = daysSinceBackup();
  const stale = d === Infinity || d >= backupReminderDays() * 2;
  const auto = S?.dataMeta?.lastAutoBackupAt ? `<div style="font-size:11px;margin-top:3px;opacity:.85">An automatic copy is on this phone, but it is lost if the phone is.</div>` : '';
  el.innerHTML = `<div style="background:${stale ? 'var(--rl)' : 'var(--al)'};border:1px solid ${stale ? '#f5c6cb' : '#fde68a'};border-radius:12px;padding:11px 14px;margin:8px 0">
    <div style="font-size:13px;font-weight:700;color:${stale ? 'var(--rd)' : '#856404'}">💾 Back up your farm data</div>
    <div style="font-size:12px;color:var(--g7);margin-top:2px">${esc(d === Infinity ? 'No backup has been shared yet.' : backupAgeLabel(getLastBackupDate()) + '.')} Send a copy to WhatsApp or Google Drive.</div>${auto}
    <div style="display:flex;gap:8px;margin-top:8px"><button class="btn-p" style="padding:8px 14px;font-size:13px;margin:0" onclick="exportData()">📤 Share backup now</button><button class="btn-s" style="padding:8px 14px;font-size:13px;margin:0" onclick="snoozeBackupReminder()">Later</button></div>
  </div>`;
}

function setBackupReminderDays(v) { S.dataMeta.backupReminderDays = parseInt(v, 10) || 0; save(); renderBackupBanner(); }
function setAutoBackup(on) { S.dataMeta.autoBackup = !!on; save(); renderBackupSettings(); if(on) autoBackupIfDue(true); }

function renderBackupSettings() {
  const sel = document.getElementById('bk-days'); if(sel) sel.value = String(backupReminderDays());
  const chk = document.getElementById('bk-auto'); if(chk) { chk.checked = autoBackupEnabled(); chk.disabled = !isNativeApp(); }
  const st = document.getElementById('bk-auto-status');
  if(st) {
    const m = S?.dataMeta || {};
    st.textContent = !isNativeApp() ? 'Automatic phone copies work in the installed Android app only.'
      : m.autoBackupError ? 'Last automatic copy failed: ' + m.autoBackupError
      : m.lastAutoBackupAt ? 'Last automatic copy: ' + new Date(m.lastAutoBackupAt).toLocaleString() + ' (' + (m.autoBackupWhere || 'Documents/AdilFarm') + ')'
      : 'No automatic copy yet. The first one is made the next time the app opens.';
  }
}

// Writes Documents/AdilFarm/AFM_AutoBackup_1.json or _2.json (alternating, so only the last two stay)
async function autoBackupIfDue(force) {
  try {
    if(!isNativeApp() || !autoBackupEnabled()) return false;
    const FS = window.Capacitor.Plugins && window.Capacitor.Plugins.Filesystem;
    if(!FS) return false;
    const last = S.dataMeta.lastAutoBackupAt ? new Date(S.dataMeta.lastAutoBackupAt).getTime() : 0;
    const everyMs = Math.max(1, Math.min(7, backupReminderDays() || 7)) * 86400000;
    if(!force && Date.now() - last < everyMs) return false;
    const {blob, backupIso} = buildBackupBlob();
    const data = await blobToBase64(blob);
    const slot = (S.dataMeta.autoBackupSlot === 1) ? 2 : 1;
    // Preferred: public Documents/AdilFarm (visible in the Files app). Android 10 without legacy storage
    // access can refuse that, so fall back to the app's own storage rather than failing silently.
    let where = 'Documents/AdilFarm';
    try {
      await FS.writeFile({path: `AdilFarm/AFM_AutoBackup_${slot}.json`, data, directory: 'DOCUMENTS', recursive: true});
    } catch(docErr) {
      await FS.writeFile({path: `AFM_AutoBackup_${slot}.json`, data, directory: 'EXTERNAL', recursive: true});
      where = 'app storage - Android/data (removed if the app is uninstalled; use Backup > Export for a safe copy)';
    }
    S.dataMeta.autoBackupWhere = where;
    S.dataMeta.autoBackupSlot = slot;
    S.dataMeta.lastAutoBackupAt = backupIso;
    S.dataMeta.autoBackupError = '';
    save(); renderBackupSettings();
    return true;
  } catch(e) {
    S.dataMeta.autoBackupError = (e && e.message) || String(e);
    save(); renderBackupSettings();
    return false;
  }
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'visible') { try { renderBackupBanner(); autoBackupIfDue(); } catch(_) {} } });

// Structural check so a damaged or foreign file cannot replace good data.
function afmValidateBackup(parsed) {
  if(!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'File is not a farm backup.';
  if(!Array.isArray(parsed.fields)) return 'Not an AFM backup (no fields list).';
  for(const k of AFM_ARRAY_KEYS) {
    if(parsed[k] === undefined) continue;
    if(!Array.isArray(parsed[k])) return `Backup is damaged: "${k}" should be a list.`;
    const bad = parsed[k].findIndex(r => r === null || typeof r !== 'object' || Array.isArray(r));
    if(bad !== -1) return `Backup is damaged: "${k}" has an invalid record at position ${bad + 1}.`;
  }
  if(typeof parsed._backupVersion === 'number' && parsed._backupVersion > 5) return 'This backup comes from a newer version of the app. Update the app first.';
  return '';
}

// Keeps the data that is about to be replaced, so a wrong import can be undone.
async function afmSnapshotBeforeImport() {
  const snap = JSON.parse(JSON.stringify(S));
  try { await afmDbSet('pre-import-snapshot', { at: new Date().toISOString(), state: snap }); return true; } catch(_) {}
  try { localStorage.setItem('afm_pre_import', JSON.stringify({ at: new Date().toISOString(), state: snap })); return true; } catch(_) {}
  return false;
}
async function afmRestorePreImportSnapshot() {
  let rec = null;
  try { rec = await afmDbGet('pre-import-snapshot'); } catch(_) {}
  if(!rec) { try { rec = JSON.parse(localStorage.getItem('afm_pre_import') || 'null'); } catch(_) {} }
  if(!rec || !rec.state) { toast('No pre-import copy found'); return; }
  if(!confirm('Restore the data you had before the last import ('+String(rec.at||'').split('T')[0]+')?\n\nThis replaces what is in the app now.')) return;
  S = normalizeStateShape(rec.state);
  save(); await _afmWriteNow();
  location.reload();
}

function importData() {
  const input = document.createElement('input');
  input.type  = 'file';
  input.accept = '.json,application/json';
  input.onchange = function(e) {
    const file = e.target.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = async function(ev) {
      try {
        const parsed = JSON.parse(ev.target.result);
        const problem = afmValidateBackup(parsed);
        if(problem) { toast('⚠️ ' + problem); return; }
        const geoCount = Array.isArray(parsed._geoMeasureSaved) ? parsed._geoMeasureSaved.length : 0;
        const confirm1 = confirm(
          'Import this backup?\n\n' +
          'Fields: ' + (parsed.fields||[]).length + '\n' +
          'Activities: ' + (parsed.activities||[]).length + '\n' +
          'Cycles: ' + (parsed.cycles||[]).length + '\n' +
          'GeoMeasure plots: ' + geoCount + '\n' +
          (parsed._backupDate ? 'Backup date: ' + parsed._backupDate.split('T')[0] + '\n' : '') +
          '\nThis will REPLACE all current data. Continue?'
        );
        if(!confirm1) return;
        const snapped = await afmSnapshotBeforeImport();
        if(!snapped && !confirm('Could not keep a safety copy of your current data. Import anyway?')) return;

        // Restore GeoMeasure saved plots (gmp_v4) if present in backup
        if(Array.isArray(parsed._geoMeasureSaved) && parsed._geoMeasureSaved.length > 0) {
          try { localStorage.setItem('gmp_v4', JSON.stringify(parsed._geoMeasureSaved)); } catch(_) {}
        }

        // Strip backup-only metadata keys before loading into S
        const { _geoMeasureSaved, _cropTracker, _settings, _backupVersion, _backupDate, _appVersion, _storageEngine, ...farmData } = parsed;
        // Crop tracker + settings live outside the main store; restore them too (API keys are never in a backup, current ones are kept)
        let needsReload = false;
        if(_cropTracker && typeof _cropTracker === 'object') { try { localStorage.setItem('afm_crop_tracker_v1', JSON.stringify(_cropTracker)); needsReload = true; } catch(_) {} }
        if(_settings && typeof _settings === 'object') {
          try {
            const cur = JSON.parse(localStorage.getItem('afm_settings') || '{}');
            localStorage.setItem('afm_settings', JSON.stringify(Object.assign({}, _settings, { aiApiKey: cur.aiApiKey || '', anthropicKey: cur.anthropicKey || '' })));
            needsReload = true;
          } catch(_) {}
        }

        // Merge with defaultState to ensure ALL keys exist (handles old backups missing newer keys)
        const defaults = defaultState();
        S = normalizeStateShape(Object.assign({}, defaults, farmData));

        // Ensure all array-type keys exist (belt-and-suspenders for very old backups)
        const arrayKeys = ['activities','cycles','fields','partners','crops','fertPlans','irrPlans',
          'pestPlans','cropSeasonPlans','loans','repayments','receivables','receivablePayments','settlements','notes',
          'reminders','tasks','inventory','tubewells','tubewellLogs','harvestLogs','harvestDist',
          'harvestSacLogs','cottonPickings','cottonPickerPayments','harvestSales','harvestLots',
          'wxActionLog','cycleCostLog','cropCalendarEvents','fieldObservations','auditTrail','khataParties','khataEntries'];
        arrayKeys.forEach(k => { if(!Array.isArray(S[k])) S[k] = []; });
        if(typeof S.mandiOverrides !== 'object' || Array.isArray(S.mandiOverrides)) S.mandiOverrides = {};
        if(typeof S.mandiOverridesByProfile !== 'object' || Array.isArray(S.mandiOverridesByProfile)) S.mandiOverridesByProfile = {};
        if(!S.harvestSacSeq || typeof S.harvestSacSeq !== 'object') S.harvestSacSeq = {prefixA:'ABCD', prefixB:'ABCD', nextNo:1};

        // Re-run migration so old backup data is normalized into current schema
        S.singleEntryLedgerV1 = false; // allow migration to re-check for un-migrated entries
        migrateAuxiliaryLogsToLedger();
        await runAfmMigrations();

        // Normalize crop names to canonical list
        if(typeof afmInstallCropDefaults === 'function') afmInstallCropDefaults();
        if(typeof afmNormalizeSupportedCrops === 'function') afmNormalizeSupportedCrops();

        save();
        // Re-render whichever page is active
        const activePage = document.querySelector('.page.active');
        if(activePage) {
          const pid = activePage.id.replace('page-','');
          showPage(pid);
        } else {
          showPage('dash');
        }
        toast('✅ Imported — ' + (parsed.fields||[]).length + ' fields, ' + geoCount + ' GeoMeasure plots');
        if(needsReload) { await _afmWriteNow(); setTimeout(() => location.reload(), 900); }
      } catch(err) {
        toast('⚠️ Import failed: ' + err.message);
      }
    };
    reader.readAsText(file);
  };
  document.body.appendChild(input);
  input.click();
  document.body.removeChild(input);
}

function resetToDefault() {
  if(!confirm('Reset ALL data to factory defaults?\n\nThis cannot be undone. Export first if you want a backup.')) return;
  S = defaultState();
  save();
  showPage('dash');
  toast('🔄 Reset to default data');
}

function afmCollectIntegrityIssues(state) {
  state = state || S;
  const problems = [];
  const fields = new Set((state.fields||[]).map(f => String(f.id)));
  const crops = new Set((state.crops||[]).map(c => String(c.id)));
  const cycles = new Set((state.cycles||[]).map(c => String(c.id)));
  const partners = new Set((state.partners||[]).map(p => String(p.id)));
  const checkNames = (rows, label) => {
    const seen = new Set();
    (rows||[]).forEach(r => {
      const key = afmRefKey(r.name);
      if(key && seen.has(key)) problems.push(`${label}: duplicate name "${r.name}"`);
      if(key) seen.add(key);
    });
  };
  checkNames(state.fields, 'Field');
  checkNames(state.crops, 'Crop');
  const visited = new Set();
  const checkRecordLinks = (record, key) => {
    if(!record || typeof record !== 'object' || visited.has(record)) return;
    visited.add(record);
    const fieldLabels = Array.isArray(record.fields) ? record.fields : [];
    const fieldIds = Array.isArray(record.fieldIds) ? record.fieldIds : [];
    if(fieldLabels.length && fieldIds.length !== fieldLabels.length) problems.push(`${key} ${record.id||''}: field labels are not linked to field IDs`);
    fieldIds.forEach(id => { if(!fields.has(String(id))) problems.push(`${key} ${record.id||''}: missing field ID "${id}"`); });
    if(record.fieldId && !fields.has(String(record.fieldId))) problems.push(`${key} ${record.id||''}: missing field ID "${record.fieldId}"`);
    if(record.crop && !record.cropId) problems.push(`${key} ${record.id||''}: crop is not linked to a crop ID`);
    if(record.cropId && !crops.has(String(record.cropId))) problems.push(`${key} ${record.id||''}: missing crop ID "${record.cropId}"`);
    if(record.cycleId && record.cycleId !== 'all' && !cycles.has(String(record.cycleId))) problems.push(`${key} ${record.id||''}: linked cycle not found`);
    if(record.partnerId && !partners.has(String(record.partnerId))) problems.push(`${key} ${record.id||''}: linked partner not found`);
    if(record.paidByPartnerId && !partners.has(String(record.paidByPartnerId))) problems.push(`${key} ${record.id||''}: payer partner not found`);
    (Array.isArray(record.partnerIds) ? record.partnerIds : []).forEach(id => { if(!partners.has(String(id))) problems.push(`${key} ${record.id||''}: linked partner not found "${id}"`); });
    (Array.isArray(record.partnerShares) ? record.partnerShares : []).forEach(x => { if(x?.partnerId && !partners.has(String(x.partnerId))) problems.push(`${key} ${record.id||''}: share partner not found "${x.partnerId}"`); });
    (Array.isArray(record.assignedFields) ? record.assignedFields : []).forEach(id => { if(!fields.has(String(id))) problems.push(`Partner ${record.id||''}: assigned field not found "${id}"`); });
    Object.values(record).forEach(value => {
      if(Array.isArray(value)) value.forEach(item => { if(item && typeof item === 'object') checkRecordLinks(item, key); });
      else if(value && typeof value === 'object') checkRecordLinks(value, key);
    });
  };
  (AFM_ARRAY_KEYS||[]).forEach(key => {
    const ids = new Set();
    (state[key]||[]).forEach(r => {
      if(!r || typeof r !== 'object') return;
      if(!r.id) problems.push(`${key}: record has no ID`);
      else if(ids.has(String(r.id))) problems.push(`${key}: duplicate ID "${r.id}"`);
      else ids.add(String(r.id));
      checkRecordLinks(r, key);
    });
  });
  (state.settlements||[]).forEach(s => {
    if(s.partnerId && !partners.has(String(s.partnerId))) problems.push(`Settlement ${s.id}: linked partner not found`);
    let allocated = 0;
    (s.allocations||[]).forEach(a => {
      if(!(state.activities||[]).some(act => String(act.id) === String(a.activityId))) problems.push(`Settlement ${s.id}: allocated activity not found`);
      if(a.partnerId && !partners.has(String(a.partnerId))) problems.push(`Settlement ${s.id}: allocation partner not found`);
      if(!(Number(a.amount) > 0) || !Number.isFinite(Number(a.amount))) problems.push(`Settlement ${s.id}: invalid allocation amount`);
      allocated += Number(a.amount) || 0;
    });
    const unallocated = Number(s.unallocatedAmount) || 0;
    if(allocated - (Number(s.amount)||0) > 0.01) problems.push(`Settlement ${s.id}: allocations exceed payment amount`);
    if(Array.isArray(s.allocations) && Math.abs(allocated + unallocated - (Number(s.amount)||0)) > 0.01) problems.push(`Settlement ${s.id}: allocation total does not match payment amount`);
  });
  (state.dataMeta?.migrationWarnings||[]).forEach(w => {
    if(w?.reason) problems.push(`Migration review${w.collection ? ` · ${w.collection}` : ''}${w.recordId ? ` ${w.recordId}` : w.settlementId ? ` ${w.settlementId}` : ''}: ${w.reason}`);
  });
  return [...new Set(problems)];
}

function runDataIntegrityCheck() {
  const problems = afmCollectIntegrityIssues(S);
  const title = problems.length ? 'Data Integrity Issues' : 'Data Integrity OK';
  document.getElementById('generic-modal-title').textContent = title;
  document.getElementById('generic-modal-body').innerHTML = problems.length
    ? `<div style="font-size:12px;color:var(--g4);line-height:1.6;margin-bottom:10px">${problems.length} issue(s) found.</div>` +
      problems.slice(0,80).map(p => `<div style="font-size:12px;padding:7px 0;border-bottom:1px solid var(--g1);color:var(--rd)">${esc(p)}</div>`).join('') +
      `${problems.length>80?`<div style="font-size:11px;color:var(--g4);margin-top:8px">Showing first 80 issues.</div>`:''}<button class="btn-s" onclick="closeGenericModal()">Close</button>`
    : `<div style="background:var(--gp);border:1px solid var(--gl);border-radius:10px;padding:12px;font-size:13px;color:var(--gm);line-height:1.6">All record IDs and field, crop, cycle, partner, and settlement links are valid.</div><button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

// ================================================================
// LEDGER EXPORTS
// ================================================================

// --- Shared helper: build flat activity rows for current ledger filter ---
function _ledgerRows() {
  const acts = S.activities.filter(a => a.type !== 'Harvest').sort((a,b) => b.date.localeCompare(a.date));
  const filtered = (typeof ledgerFilter !== 'undefined' && ledgerFilter !== 'all')
    ? acts.filter(a => a.type.toLowerCase().includes(ledgerFilter))
    : acts;
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  return filtered.map(a => {
    const isYield = a.unit === 'Maund';
    const ownerAmt = shareAmount(a, 'owner');
    const partnerAmt = shareAmount(a, 'partner');
    return {
      Date: a.date,
      Type: a.type,
      Fields: (a.fields||[]).join(', '),
      Crop: a.crop || '',
      Amount: a.amount,
      Unit: afmActivityUnitLabel(a),
      [`Owner Share (${currency})`]: isYield ? '' : ownerAmt,
      [`${partnerName} Share (${currency})`]: isYield ? '' : partnerAmt,
      'Paid By': a.paidBy || '',
      Attachments: attachmentList(a).length,
      Note: a.note || '',
    };
  });
}

function csvEscape(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function exportLedgerCSV() {
  const rows = _ledgerRows();
  if(!rows.length) { toast('No ledger entries to export'); return; }
  const headers = Object.keys(rows[0]);
  const csv = [headers.join(',')]
    .concat(rows.map(row => headers.map(h => csvEscape(row[h])).join(',')))
    .join('\r\n');
  const blob = new Blob([csv], { type:'text/csv;charset=utf-8' });
  saveFileToDevice(blob, `afm-ledger-${todayStr()}.csv`);
}

function printLedger() {
  showPage('ledger');
  setTimeout(() => window.print(), 80);
}

function exportLedgerExcel() {
  if(typeof XLSX === 'undefined') { toast('⚠️ Excel library not loaded yet — try again'); return; }
  const rows = _ledgerRows();
  if(!rows.length) { toast('⚠️ No ledger entries to export'); return; }
  const ws = XLSX.utils.json_to_sheet(rows);
  // Column widths
  ws['!cols'] = [
    {wch:12},{wch:16},{wch:28},{wch:14},{wch:12},{wch:8},
    {wch:16},{wch:18},{wch:12},{wch:30}
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Ledger');
  // Summary sheet
  const fin = farmFinancialSummary();
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const summaryRows = [
    {Item:'Season', Value: S.season||''},
    {Item:`Total Revenue (${currency})`, Value: fin.rev},
    {Item:`Shared Expenses (${currency})`, Value: fin.sharedExp},
    {Item:`Owner-only Labor (${currency})`, Value: fin.oLab},
    {Item:`${partnerName} Labor (${currency})`, Value: fin.pLab},
    {Item:`Owner Net Share (${currency})`, Value: fin.ownerNet},
    {Item:`${partnerName} Net Share (${currency})`, Value: fin.partnerNet},
    {Item:'Export Date', Value: new Date().toLocaleDateString('en-PK')},
  ];
  const ws2 = XLSX.utils.json_to_sheet(summaryRows);
  ws2['!cols'] = [{wch:28},{wch:20}];
  XLSX.utils.book_append_sheet(wb, ws2, 'Summary');
  const date = todayStr();
  const wbout = XLSX.write(wb, {bookType:'xlsx', type:'array'});
  const blob = new Blob([wbout], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  saveFileToDevice(blob, `afm-ledger-${date}.xlsx`);
}

function exportLedgerPDF() {
  if(typeof window.jspdf === 'undefined') { toast('⚠️ PDF library not loaded yet — try again'); return; }
  const rows = _ledgerRows();
  if(!rows.length) { toast('⚠️ No ledger entries to export'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation:'landscape', unit:'mm', format:'a4' });
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const date = todayStr();
  // Header
  doc.setFillColor(26,58,26);
  doc.rect(0, 0, 297, 18, 'F');
  doc.setTextColor(255,255,255);
  doc.setFontSize(13); doc.setFont('helvetica','bold');
  doc.text((typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')+' — Farm Ledger', 10, 11);
  doc.setFontSize(9); doc.setFont('helvetica','normal');
  doc.text(`Season: ${S.season||''}   Exported: ${date}`, 200, 11);
  // Table headers
  const headers = ['Date','Type','Fields','Crop','Amount','Unit',`Owner ${currency}`,`${partnerName} ${currency}`,'Paid By','Note'];
  const colW    = [22, 22, 42, 22, 20, 12, 20, 22, 18, 0]; // 0 = remaining
  const remaining = 277 - colW.slice(0,-1).reduce((a,b)=>a+b,0);
  colW[colW.length-1] = remaining;
  let y = 24;
  doc.setFillColor(46,125,50);
  doc.rect(10, y-5, 277, 7, 'F');
  doc.setTextColor(255,255,255);
  doc.setFontSize(7.5); doc.setFont('helvetica','bold');
  let x = 10;
  headers.forEach((h,i) => { doc.text(h, x+1, y); x += colW[i]; });
  y += 5;
  doc.setFont('helvetica','normal');
  const rowColors = ['#ffffff','#f1f8e9'];
  rows.forEach((r,idx) => {
    if(y > 188) { doc.addPage(); y = 15; }
    const vals = [r.Date, r.Type, r.Fields, r.Crop,
      r.Amount ? String(Math.round(r.Amount)) : '',
      r.Unit,
      r[`Owner Share (${currency})`] !== '' ? String(r[`Owner Share (${currency})`]) : '',
      r[`${partnerName} Share (${currency})`] !== '' ? String(r[`${partnerName} Share (${currency})`]) : '',
      r['Paid By'], r.Note];
    // Row bg
    if(idx%2===0) { doc.setFillColor(248,255,248); doc.rect(10, y-4.5, 277, 6.5, 'F'); }
    // Colour-code type
    const typeColors = {Sale:'#1b5e20',Harvest:'#33691e',Spray:'#880e4f',Fertilizer:'#1a237e',Irrigation:'#0d47a1'};
    x = 10;
    vals.forEach((v,i) => {
      if(i===1 && typeColors[v]) {
        doc.setTextColor(...hexToRGB(typeColors[v]));
      } else {
        doc.setTextColor(40,40,40);
      }
      doc.setFontSize(7);
      const cell = String(v||'').substring(0,i===2?28:i===9?22:18);
      doc.text(cell, x+1, y);
      x += colW[i];
    });
    y += 6.5;
  });
  // Footer totals
  y += 4;
  if(y > 188) { doc.addPage(); y = 15; }
  doc.setFillColor(200,230,201);
  doc.rect(10, y-4, 277, 8, 'F');
  doc.setTextColor(27,94,32); doc.setFontSize(8); doc.setFont('helvetica','bold');
  const fin = farmFinancialSummary();
  doc.text(`Revenue: ${currency} ${Math.round(fin.rev).toLocaleString()}   Shared Exp: ${currency} ${Math.round(fin.sharedExp).toLocaleString()}   Owner Net: ${currency} ${Math.round(fin.ownerNet).toLocaleString()}   ${partnerName} Net: ${currency} ${Math.round(fin.partnerNet).toLocaleString()}`, 12, y+1);
  saveFileToDevice(doc.output('blob'), `afm-ledger-${date}.pdf`);
}

async function exportLedgerJPEG() {
  if(typeof html2canvas === 'undefined') { toast('⚠️ Image library not loaded yet — try again'); return; }
  const el = document.getElementById('timeline-feed');
  if(!el) return;
  toast('📸 Capturing ledger…');
  try {
    const canvas = await html2canvas(el, { backgroundColor:'#f7fbf5', scale:2, useCORS:true, logging:false });
    const date = todayStr();
    canvas.toBlob(blob => {
      if(blob) saveFileToDevice(blob, `afm-ledger-${date}.jpg`);
      else toast('⚠️ JPEG export failed');
    }, 'image/jpeg', 0.92);
  } catch(e) { toast('⚠️ JPEG export failed: '+e.message); }
}

// ================================================================
// SETTLEMENT EXPORTS
// ================================================================

function _settlementRows() {
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const rows = [];
  // Unsettled transactions
  (S.activities||[]).filter(a => a.paidBy && afmIsMoneyActivity(a) && a.amount>0).forEach(a => {
    const ownerAmt = shareAmount(a, 'owner');
    const partnerAmt = shareAmount(a, 'partner');
    const balanceCandidate = a.paidBy === 'owner' ? partnerAmt : ownerAmt;
    if(balanceCandidate <= 0) return;
    let balDir = '', balAmt = 0;
    if(a.type==='Sale') {
      if(a.paidBy==='owner') { balDir=`You owe ${partnerName}`; balAmt=partnerAmt; }
      else { balDir='Partner owes you'; balAmt=ownerAmt; }
    } else {
      if(a.paidBy==='owner') { balDir=`${partnerName} owes you`; balAmt=partnerAmt; }
      else { balDir=`You owe ${partnerName}`; balAmt=ownerAmt; }
    }
    rows.push({
      Date: a.date, Type: a.type, Fields:(a.fields||[]).join(', '),
      [`Total (${currency})`]: a.amount, 'Paid By': a.paidBy,
      'Owner Share': ownerAmt, [`${partnerName} Share`]: partnerAmt,
      'Balance Direction': balDir, 'Balance Amount': balAmt, Note: a.note||''
    });
  });
  return rows;
}

function _settlementPayRows() {
  return (S.settlements||[]).slice().reverse().map(s => {
    const partnerName = afmSettlementPartnerLabel(s);
    return {
      Date: s.date,
      From: s.from==='owner'?`You → ${partnerName}`:`${partnerName} → You`,
      ['Amount ('+afmCurrencyLabel()+')']: s.amount,
      ['Allocated ('+afmCurrencyLabel()+')']: afmSettlementAllocatedAmount(s, afmSettlementPartnerId(s), S),
      ['Unallocated ('+afmCurrencyLabel()+')']: Number(s.unallocatedAmount) || 0,
      Note: s.note||''
    };
  });
}

function _settlementYieldRows() {
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const rows = [];
  (S.harvestDist || []).slice().sort((a,b) => b.date.localeCompare(a.date)).forEach(d => {
    const op = pctVal(d.ownerPct, 50);
    const my = d.mainYield || {};
    // Main yield row
    let balImpact = 0;
    if(d.offsetBalance && my.total > 0 && my.agreedPrice > 0 && !my.priceDisputed) {
      const pEnt = my.total * (100-op)/100;
      balImpact = Math.round(((my.partnerTakes||0) - pEnt) * my.agreedPrice);
    }
    const balDir = balImpact > 0 ? `${partnerName} owes extra`
                 : balImpact < 0 ? 'You owe extra'
                 : 'Balanced';
    rows.push({
      Date: d.date,
      Crop: d.crop||'',
      Fields: (d.fields||[]).join(', '),
      Unit: my.unit||'Maund',
      'Total Yield': my.total||0,
      'Owner Takes': my.ownerTakes||0,
      [`${partnerName} Takes`]: my.partnerTakes||0,
      [`Agreed Rate (${currency})`]: my.agreedPrice||0,
      'Balance Impact': d.offsetBalance ? (balImpact !== 0 ? fmtRs(Math.abs(balImpact)) : 'Balanced') : 'Excluded',
      'Balance Direction': d.offsetBalance ? balDir : '—',
      Notes: d.notes||'',
    });
    // Byproduct rows
    (d.byproducts||[]).forEach(bp => {
      let bpBal = 0;
      if(d.offsetBalance && bp.total > 0 && bp.agreedPrice > 0 && !bp.priceDisputed) {
        const pEnt2 = bp.total * (100-op)/100;
        bpBal = Math.round(((bp.partnerTakes||0) - pEnt2) * bp.agreedPrice);
      }
      rows.push({
        Date: d.date,
        Crop: `  By-product: ${bp.name||''}`,
        Fields: (d.fields||[]).join(', '),
        Unit: bp.unit||'',
        'Total Yield': bp.total||0,
        'Owner Takes': bp.ownerTakes||0,
        [`${partnerName} Takes`]: bp.partnerTakes||0,
        [`Agreed Rate (${currency})`]: bp.agreedPrice||0,
        'Balance Impact': d.offsetBalance ? (bpBal !== 0 ? fmtRs(Math.abs(bpBal)) : 'Balanced') : 'Excluded',
        'Balance Direction': d.offsetBalance ? (bpBal > 0 ? `${partnerName} owes extra` : bpBal < 0 ? 'You owe extra' : 'Balanced') : '—',
        Notes: bp.priceDisputed ? 'Rate disputed' : '',
      });
    });
  });
  return rows;
}

function exportSettlementExcel() {
  if(typeof XLSX==='undefined') { toast('⚠️ Excel library not loaded yet — try again'); return; }
  const wb = XLSX.utils.book_new();
  const partnerName = afmPartnerLabel();

  // Sheet 1: transactions
  const txRows = _settlementRows();
  if(txRows.length) {
    const ws1 = XLSX.utils.json_to_sheet(txRows);
    ws1['!cols'] = [{wch:12},{wch:16},{wch:28},{wch:12},{wch:12},{wch:14},{wch:18},{wch:22},{wch:14},{wch:24}];
    XLSX.utils.book_append_sheet(wb, ws1, 'Transactions');
  }

  // Sheet 2: yield distributions
  const yieldRows = _settlementYieldRows();
  if(yieldRows.length) {
    const ws2 = XLSX.utils.json_to_sheet(yieldRows);
    ws2['!cols'] = [{wch:12},{wch:18},{wch:22},{wch:10},{wch:12},{wch:12},{wch:12},{wch:16},{wch:20},{wch:28}];
    XLSX.utils.book_append_sheet(wb, ws2, 'Yield Distributions');
  }

  // Sheet 3: settlement payments
  const payRows = _settlementPayRows();
  if(payRows.length) {
    const ws3 = XLSX.utils.json_to_sheet(payRows);
    ws3['!cols'] = [{wch:12},{wch:24},{wch:14},{wch:24}];
    XLSX.utils.book_append_sheet(wb, ws3, 'Payments');
  }

  // Sheet 4: balance summary
  const balance = calcPartnerBalance();
  const summaryRows = [
    {Item:'Season', Value: S.season||''},
    {Item:'Net Balance', Value: Math.abs(balance)},
    {Item:'Direction', Value: balance>0?`${partnerName} owes you`: balance<0?`You owe ${partnerName}`:'Settled'},
    {Item:'Export Date', Value: new Date().toLocaleDateString('en-PK')},
  ];
  const ws4 = XLSX.utils.json_to_sheet(summaryRows);
  ws4['!cols'] = [{wch:24},{wch:24}];
  XLSX.utils.book_append_sheet(wb, ws4, 'Balance Summary');

  const date = todayStr();
  const wbout = XLSX.write(wb, {bookType:'xlsx', type:'array'});
  const blob = new Blob([wbout], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  saveFileToDevice(blob, `afm-settlement-${date}.xlsx`);
}

function exportSettlementPDF() {
  if(typeof window.jspdf==='undefined') { toast('⚠️ PDF library not loaded yet — try again'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation:'portrait', unit:'mm', format:'a4' });
  const partnerName = afmPartnerLabel();
  const currency = afmCurrencyLabel();
  const date = todayStr();
  const balance = calcPartnerBalance();
  const absBalance = Math.abs(balance);
  const balDir = balance>0?`${partnerName} owes you ${currency} ${Math.round(absBalance).toLocaleString()}`:balance<0?`You owe ${partnerName} ${currency} ${Math.round(absBalance).toLocaleString()}`:'Fully Settled ✅';

  // Header
  doc.setFillColor(26,58,26);
  doc.rect(0,0,210,20,'F');
  doc.setTextColor(255,255,255);
  doc.setFontSize(13); doc.setFont('helvetica','bold');
  doc.text((typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')+' — Partner Settlement', 10, 10);
  doc.setFontSize(9); doc.setFont('helvetica','normal');
  doc.text(`Season: ${S.season||''}   Exported: ${date}`, 10, 16);

  // Balance box
  let y = 28;
  const balColor = balance>0?[21,101,192]:balance<0?[136,14,79]:[27,94,32];
  doc.setFillColor(...balColor);
  doc.rect(10,y,190,10,'F');
  doc.setTextColor(255,255,255); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text(`Net Balance: ${balDir}`, 14, y+7);
  y += 16;

  // Transactions table
  doc.setTextColor(27,94,32); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text('Unsettled Transactions', 10, y); y += 6;
  const txHeaders = ['Date','Type','Fields',`Total ${currency}`,'Paid By','Balance'];
  const txColW = [22,22,52,22,22,50];
  doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  doc.setTextColor(255,255,255); doc.setFontSize(7.5); doc.setFont('helvetica','bold');
  let x=10; txHeaders.forEach((h,i)=>{doc.text(h,x+1,y);x+=txColW[i];}); y+=5;
  doc.setFont('helvetica','normal');
  const txRows = _settlementRows();
  txRows.forEach((r,idx)=>{
    if(y>270){doc.addPage();y=15;}
    if(idx%2===0){doc.setFillColor(248,255,248);doc.rect(10,y-4.5,190,6.5,'F');}
    doc.setTextColor(40,40,40); doc.setFontSize(7);
    x=10;
    const vals=[r.Date,r.Type,r.Fields.substring(0,30),
      String(Math.round(r[`Total (${currency})`]||0)),r['Paid By'],
      `${r['Balance Direction']} ${Math.round(r['Balance Amount']||0)}`];
    vals.forEach((v,i)=>{doc.text(String(v||''),x+1,y);x+=txColW[i];});
    y+=6.5;
  });
  if(!txRows.length){doc.setTextColor(120,120,120);doc.setFontSize(8);doc.text('No transactions recorded.',12,y);y+=8;}

  // Yield Distributions table
  y+=8;
  if(y>250){doc.addPage();y=15;}
  doc.setTextColor(27,94,32); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text('Yield Distributions', 10, y); y+=6;
  const yldHeaders = ['Date','Crop','Fields','Total','You Take',`${partnerName} Take`,`Rate ${currency}`,'Balance'];
  const yldColW = [22,22,38,16,16,20,18,38];
  doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  doc.setTextColor(255,255,255); doc.setFontSize(7.5); doc.setFont('helvetica','bold');
  x=10; yldHeaders.forEach((h,i)=>{doc.text(h,x+1,y);x+=yldColW[i];}); y+=5;
  doc.setFont('helvetica','normal');
  const yldRows = _settlementYieldRows();
  yldRows.forEach((r,idx)=>{
    if(y>270){doc.addPage();y=15;}
    if(idx%2===0){doc.setFillColor(248,255,248);doc.rect(10,y-4.5,190,6.5,'F');}
    doc.setTextColor(40,40,40); doc.setFontSize(7);
    x=10;
    [r.Date,String(r.Crop||'').substring(0,14),String(r.Fields||'').substring(0,22),
     String(r['Total Yield']||0),String(r['Owner Takes']||0),
     String(r[`${partnerName} Takes`]||0),String(r[`Agreed Rate (${currency})`]||0),
     (r['Balance Direction']||'').substring(0,24)].forEach((v,i)=>{
      doc.text(String(v||''),x+1,y);x+=yldColW[i];
    });
    y+=6.5;
  });
  if(!yldRows.length){doc.setTextColor(120,120,120);doc.setFontSize(8);doc.text('No yield distributions recorded.',12,y);y+=8;}

  // Payments table
  y+=8;
  if(y>250){doc.addPage();y=15;}
  doc.setTextColor(27,94,32); doc.setFontSize(10); doc.setFont('helvetica','bold');
  doc.text('Settlement Payments', 10, y); y+=6;
  const pyHeaders = ['Date','Direction',`Amount ${currency}`,'Note'];
  const pyColW = [26,60,28,76];
  doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  doc.setTextColor(255,255,255); doc.setFontSize(7.5); doc.setFont('helvetica','bold');
  x=10; pyHeaders.forEach((h,i)=>{doc.text(h,x+1,y);x+=pyColW[i];}); y+=5;
  doc.setFont('helvetica','normal');
  const payRows = _settlementPayRows();
  payRows.forEach((r,idx)=>{
    if(y>270){doc.addPage();y=15;}
    if(idx%2===0){doc.setFillColor(248,255,248);doc.rect(10,y-4.5,190,6.5,'F');}
    doc.setTextColor(40,40,40); doc.setFontSize(7);
    x=10;
    [r.Date,r.From,String(Math.round(r[`Amount (${currency})`]||0)),r.Note.substring(0,40)].forEach((v,i)=>{
      doc.text(String(v||''),x+1,y);x+=pyColW[i];
    });
    y+=6.5;
  });
  if(!payRows.length){doc.setTextColor(120,120,120);doc.setFontSize(8);doc.text('No settlement payments recorded.',12,y);}

  saveFileToDevice(doc.output('blob'), `afm-settlement-${date}.pdf`);
}

async function exportSettlementJPEG() {
  if(typeof html2canvas==='undefined') { toast('⚠️ Image library not loaded yet — try again'); return; }
  const el = document.getElementById('page-settlement');
  if(!el) return;
  toast('📸 Capturing settlement…');
  try {
    const canvas = await html2canvas(el, { backgroundColor:'#f7fbf5', scale:2, useCORS:true, logging:false });
    const date = todayStr();
    canvas.toBlob(blob => {
      if(blob) saveFileToDevice(blob, `afm-settlement-${date}.jpg`);
      else toast('⚠️ JPEG export failed');
    }, 'image/jpeg', 0.92);
  } catch(e) { toast('⚠️ JPEG export failed: '+e.message); }
}

// Hex colour to [r,g,b] for jsPDF
function hexToRGB(hex) {
  const r = parseInt(hex.slice(1,3),16);
  const g = parseInt(hex.slice(3,5),16);
  const b = parseInt(hex.slice(5,7),16);
  return [r,g,b];
}

// ================================================================
// ROUTING
// ================================================================
function renderDashIfActive() {
  if(document.getElementById('page-dash')?.classList.contains('active')) renderDash();
}

function showPage(p) {
  if(p === 'liab' || p === 'receivables') p = 'khata';
  // Legacy field links now open the single field management surface in Master Data.
  if(p === 'fields') p = 'mgmt';
  document.querySelectorAll('.page').forEach(e => e.classList.remove('active'));
  document.querySelectorAll('.nb').forEach(e => e.classList.remove('active'));
  const pg = document.getElementById('page-'+p);
  if(pg) pg.classList.add('active');
  const navParent = {
    ledger:'operations', cycles:'operations', tasks:'operations', plans:'operations',
    tracker:'operations', 'harvest-register':'operations', 'harvest-ledger':'operations', inventory:'admin',
    analytics:'intelligence', weather:'intelligence', market:'intelligence',
    engine:'intelligence', 'crop-calendar':'intelligence', 'wx-action-log':'intelligence',
    cashflow:'finance', receivables:'finance', liab:'finance', khata:'finance', 'khata-party':'finance', settlement:'finance',
    'cycle-analytics':'finance', 'cycle-cost-log':'finance',
    crops:'admin', mgmt:'admin', tubewell:'admin',
    datasync:'admin', settings:'admin', nb:'admin'
  };
  const _fab = document.querySelector('.fab'); if(_fab) _fab.style.display = (p === 'khata' || p === 'khata-party') ? 'none' : '';
  const nb = document.getElementById('nav-'+(navParent[p] || p));
  if(nb) nb.classList.add('active');
  window.scrollTo(0,0);
  if(p==='dash') renderDash();
  if(p==='operations') renderOperationsHub();
  if(p==='finance') renderFinanceHub();
  if(p==='intelligence') renderIntelligenceHub();
  if(p==='admin') renderAdminHub();
  if(p==='ledger') renderLedger();
  if(p==='cycles') renderCycles();
  if(p==='tasks') renderTasksPage();
  if(p==='analytics') { renderAnalytics(); renderAnalyticsEnhanced(); }
  if(p==='mgmt') renderMgmt('fields');
  if(p==='crops') renderCropSuggestions('kharif');
  if(p==='plans') {
    // Default open to Crop Season Plan tab; switchPlansTab defined in plans-v2.js
    if(typeof switchPlansTab === 'function') {
      setTimeout(()=>switchPlansTab(document.getElementById('plans-tab-csp'),'csp'),0);
    } else {
      renderFertPage(); renderSavedFertPlans();
    }
  }
  if(p==='nb') { renderNotes(); renderReminders(); }
  if(p==='cycle-analytics') renderCycleAnalyticsPage();
  if(p==='inventory') renderInventory();
  if(p==='tubewell') renderTubewellPage();
  if(p==='cashflow') renderCashflow();
  if(p==='settlement') renderSettlementPage();
  if(p==='harvest-register') renderHarvestRegister();
  if(p==='harvest-ledger') renderHarvestLedger();
  if(p==='khata' && typeof renderKhata==='function') renderKhata();
  if(p==='khata-party' && typeof renderKhataParty==='function') renderKhataParty();
  if(p==='weather') fetchWeather(false);
  if(p==='datasync') { /* static page, no render needed */ }
  if(p==='settings') { if(typeof FARM_SETTINGS !== 'undefined') FARM_SETTINGS.renderSettingsPage(); }
  if(p==='cycle-cost-log') {
    // Populate cycle dropdown
    const sel = document.getElementById('ccl-cycle-sel');
    if(sel) {
      const prev = sel.value || 'all';
      sel.innerHTML = '<option value="all">All Cycles</option>' +
        S.cycles.map(c=>`<option value="${c.id}">${c.emoji} ${esc(c.crop)} (${esc(c.fields.join('+'))})</option>`).join('');
      sel.value = [...sel.options].some(o=>o.value===prev) ? prev : 'all';
    }
    renderCycleCostLog();
  }
  if(p==='wx-action-log') renderWxActionLog();
  if(p==='crop-calendar') renderCropCalendar();
}

// ================================================================
// HTML ESCAPE — FIX #26: prevent stored XSS in all innerHTML renders
// ================================================================
function esc(str) {
  if(str===null||str===undefined) return '';
  return String(str)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}

let activityAttachmentDraft = [];
let editActivityAttachmentDraft = [];

function attachmentList(item) {
  return Array.isArray(item?.attachments) ? item.attachments : [];
}

function attachmentPreviewHtml(list, removeFn, activityId) {
  if(!list.length) return '<div style="font-size:11px;color:var(--g4);padding:4px 0">No photo attached.</div>';
  return list.map(att => `
    <div class="attachment-chip">
      <img class="attachment-thumb" src="${esc(att.dataUrl)}" alt="${esc(att.name||'Attachment')}" onclick="event.stopPropagation();viewActivityAttachment('${activityId||''}','${att.id}')">
      ${removeFn ? `<button class="attachment-remove" onclick="event.preventDefault();event.stopPropagation();${removeFn}('${att.id}')">x</button>` : ''}
    </div>`).join('');
}

function renderActivityAttachmentDraft() {
  const el = document.getElementById('act-attachment-preview');
  if(el) el.innerHTML = attachmentPreviewHtml(activityAttachmentDraft, 'removeActivityAttachmentDraft', '');
}

function renderEditActivityAttachmentDraft() {
  const el = document.getElementById('ea-attachment-preview');
  if(el) el.innerHTML = attachmentPreviewHtml(editActivityAttachmentDraft, 'removeEditActivityAttachmentDraft', '');
}

function removeActivityAttachmentDraft(id) {
  activityAttachmentDraft = activityAttachmentDraft.filter(a => a.id !== id);
  renderActivityAttachmentDraft();
}

function removeEditActivityAttachmentDraft(id) {
  editActivityAttachmentDraft = editActivityAttachmentDraft.filter(a => a.id !== id);
  renderEditActivityAttachmentDraft();
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read image'));
    reader.readAsDataURL(file);
  });
}

function resizeImageDataUrl(dataUrl, maxSide, quality) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const ratio = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function imageFileToAttachment(file) {
  if(!file || !file.type?.startsWith('image/')) throw new Error('Select an image file');
  const raw = await fileToDataUrl(file);
  const dataUrl = await resizeImageDataUrl(raw, 1600, 0.76);
  return {
    id: uid(),
    name: file.name || 'ledger-photo.jpg',
    type: 'image/jpeg',
    size: Math.round((dataUrl.length * 3) / 4),
    dataUrl,
    createdAt: new Date().toISOString()
  };
}

async function handleActivityPhotoFiles(files) {
  try {
    const selected = Array.from(files || []);
    for(const file of selected) activityAttachmentDraft.push(await imageFileToAttachment(file));
    renderActivityAttachmentDraft();
  } catch(e) { toast('Photo attach failed: '+e.message); }
}

async function handleEditActivityPhotoFiles(files) {
  try {
    const selected = Array.from(files || []);
    for(const file of selected) editActivityAttachmentDraft.push(await imageFileToAttachment(file));
    renderEditActivityAttachmentDraft();
  } catch(e) { toast('Photo attach failed: '+e.message); }
}

async function captureWithCapacitorCamera() {
  const camera = window.Capacitor?.Plugins?.Camera;
  if(!camera?.getPhoto) return null;
  const photo = await camera.getPhoto({
    quality: 72,
    allowEditing: false,
    resultType: 'dataUrl',
    source: 'CAMERA',
    width: 1600
  });
  if(!photo?.dataUrl) return null;
  const dataUrl = await resizeImageDataUrl(photo.dataUrl, 1600, 0.76);
  return {
    id: uid(),
    name: 'ledger-photo-'+todayStr()+'.jpg',
    type: 'image/jpeg',
    size: Math.round((dataUrl.length * 3) / 4),
    dataUrl,
    createdAt: new Date().toISOString()
  };
}

async function captureActivityPhoto(event) {
  event?.preventDefault();
  try {
    const att = await captureWithCapacitorCamera();
    if(att) {
      activityAttachmentDraft.push(att);
      renderActivityAttachmentDraft();
      return;
    }
  } catch(e) {
    toast('Camera unavailable - choose an image instead.');
  }
  document.getElementById('act-photo-input')?.click();
}

async function captureEditActivityPhoto(event) {
  event?.preventDefault();
  try {
    const att = await captureWithCapacitorCamera();
    if(att) {
      editActivityAttachmentDraft.push(att);
      renderEditActivityAttachmentDraft();
      return;
    }
  } catch(e) {
    toast('Camera unavailable - choose an image instead.');
  }
  document.getElementById('ea-photo-input')?.click();
}

function activityAttachmentStrip(a) {
  const atts = attachmentList(a);
  if(!atts.length) return '';
  return `<div class="activity-attachments">${atts.slice(0,4).map(att => `
    <img class="attachment-thumb" src="${esc(att.dataUrl)}" alt="${esc(att.name||'Attachment')}" onclick="event.stopPropagation();viewActivityAttachment('${a.id}','${att.id}')">
  `).join('')}${atts.length>4?`<span style="font-size:11px;color:var(--g4);align-self:center">+${atts.length-4}</span>`:''}</div>`;
}

function viewActivityAttachment(activityId, attachmentId) {
  const a = (S.activities||[]).find(x => x.id === activityId);
  const att = attachmentList(a).find(x => x.id === attachmentId);
  if(!att) return;
  document.getElementById('generic-modal-title').textContent = att.name || 'Ledger Photo';
  document.getElementById('generic-modal-body').innerHTML = `
    <img src="${esc(att.dataUrl)}" alt="${esc(att.name||'Ledger photo')}" style="width:100%;border-radius:10px;border:1px solid var(--g2);display:block">
    <div style="font-size:11px;color:var(--g4);margin-top:8px">${att.createdAt ? new Date(att.createdAt).toLocaleString('en-PK') : ''}</div>
    <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  renderEditActivityAttachmentDraft();
}

function renderOperationsHub() {
  renderDashboardOps();
}

function renderFinanceHub() {
  const fin = farmFinancialSummary();
  const rev = document.getElementById('fin-hub-revenue');
  const profit = document.getElementById('fin-hub-profit');
  if(rev) rev.textContent = fmtRs(fin.rev || 0);
  if(profit) profit.textContent = fmtRs((fin.rev || 0) - (fin.exp || 0));
}

function renderIntelligenceHub() {
  if(typeof ENGINE !== 'undefined') ENGINE.recompute();
}

function renderAdminHub() {
  // Master-data pages render themselves when opened; the hub is static by design.
}

function renderDashboardOps() {
  const el = document.getElementById('dash-today-ops');
  if(!el) return;
  const today = todayStr();
  const items = [];
  const fieldText = value => Array.isArray(value) ? value.join(', ') : (value || '');

  (S.tasks || [])
    .filter(t => (t.status || 'pending') !== 'done')
    .filter(t => !t.dueDate || t.dueDate <= today)
    .slice(0,3)
    .forEach(t => items.push({
      title: t.title || 'Pending task',
      meta: [t.crop, fieldText(t.fields), t.dueDate ? 'Due '+fmtDate(t.dueDate) : 'No due date'].filter(Boolean).join(' · '),
      chip: 'Task',
      page: 'tasks'
    }));

  (S.cycles || [])
    .filter(c => c.status !== 'completed' && c.status !== 'planned')
    .slice(0,2)
    .forEach(c => items.push({
      title: `${c.emoji || ''} ${c.crop || 'Crop cycle'}`.trim(),
      meta: `${(c.fields || []).join(', ')} · ${STATUS_LABEL[c.status] || c.status || 'Active'}`,
      chip: 'Cycle',
      page: 'cycles'
    }));

  if(!items.length) {
    el.innerHTML = '<div class="erp-list-item" onclick="showPage(\'operations\')"><div><div class="erp-list-title">No urgent operations</div><div class="erp-list-meta">Add an activity or open Operations to plan today.</div></div><div class="erp-list-chip">Open</div></div>';
    return;
  }

  el.innerHTML = items.slice(0,4).map(item => `
    <div class="erp-list-item" onclick="showPage('${item.page}')">
      <div>
        <div class="erp-list-title">${esc(item.title)}</div>
        <div class="erp-list-meta">${esc(item.meta || '')}</div>
      </div>
      <div class="erp-list-chip">${esc(item.chip)}</div>
    </div>
  `).join('');
}

// ================================================================
// TOAST
// ================================================================
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(window._tt);
  window._tt = setTimeout(() => t.classList.remove('show'), 2800);
}

// ================================================================
// HELPERS
// ================================================================
function fmtDate(s) {
  if(!s) return '—';
  const d = new Date(s+'T00:00:00');
  return d.toLocaleDateString('en-PK',{day:'numeric',month:'short',year:'numeric'});
}
function afmCurrencyLabel() {
  try { const c = (typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.get('currency')) || 'PKR'; return String(c).trim().slice(0,6) || 'PKR'; }
  catch(_) { return 'PKR'; }
}
function afmIsMoneyActivity(a) { return !!(a && (a.isMoney === true || a.unit === 'money')); }
function afmActivityUnitLabel(a) { return afmIsMoneyActivity(a) ? afmCurrencyLabel() : String(a?.unit || ''); }
// Money classification is stored separately from the selected display currency.
function fmtRs(n) { return afmCurrencyLabel()+' '+(Math.round(Number(n)||0)).toLocaleString('en-US'); }
let _uidSeq = 0;
function uid() {
  // Date.now() alone repeats inside tight loops (imports, migrations); the counter makes IDs unique within a session
  // and the random tail keeps two devices apart.
  let rnd;
  try { const a = new Uint32Array(1); crypto.getRandomValues(a); rnd = a[0].toString(36).padStart(6,'0').slice(-6); }
  catch(_) { rnd = Math.random().toString(36).slice(2,8).padEnd(6,'0'); }
  _uidSeq = (_uidSeq + 1) % 1679616;
  return 'x' + Date.now() + _uidSeq.toString(36).padStart(4,'0') + rnd;
}
function getField(name) { return S.fields.find(f => f.name === name); }
function getFieldById(id) { return S.fields.find(f => f.id === id); }

// Owner share is always a number between 0 and 100; blank/garbage falls back to `fallback` (0 is a valid value).
function afmClampPct(v, fallback) {
  const n = parseFloat(v);
  if(!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(0, n));
}
// Money amounts must be finite and above zero.
function afmValidAmount(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function pctVal(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function shareAmount(a, side) {
  const amount = Number(a?.amount) || 0;
  if(side === 'owner') {
    if(a?.laborPartnerOnly) return 0;
    if(a?.laborOwnerOnly) return amount;
  } else {
    if(a?.laborOwnerOnly) return 0;
    if(a?.laborPartnerOnly) return amount;
  }
  const op = pctVal(a?.ownerPct, 50);
  const pp = pctVal(a?.partnerPct, 100 - op);
  const ownerPart = Math.round(amount * op / 100);
  if(side === 'owner') return ownerPart;
  // When the two percentages cover 100%, partner takes the remainder so owner + partner always equals the total
  if(Math.abs(op + pp - 100) < 0.0001) return Math.round(amount) - ownerPart;
  return Math.round(amount * pp / 100);
}

function farmFinancialSummary(activities) {
  const rows = activities || S.activities || [];
  const out = {
    rev: 0, sharedExp: 0, exp: 0, pLab: 0, oLab: 0,
    ownerRev: 0, partnerRev: 0, ownerExp: 0, partnerExp: 0,
    ownerNet: 0, partnerNet: 0, totalExp: 0, net: 0
  };
  rows.forEach(a => {
    if(!afmIsMoneyActivity(a)) return;
    const amount = Number(a.amount) || 0;
    if(a.type === 'Sale') {
      out.rev += amount;
      out.ownerRev += shareAmount(a, 'owner');
      out.partnerRev += shareAmount(a, 'partner');
      return;
    }
    if(a.laborPartnerOnly) {
      out.pLab += amount;
      out.partnerExp += amount;
      return;
    }
    if(a.laborOwnerOnly) {
      out.oLab += amount;
      out.ownerExp += amount;
      return;
    }
    out.sharedExp += amount;
    out.ownerExp += shareAmount(a, 'owner');
    out.partnerExp += shareAmount(a, 'partner');
  });
  out.exp = out.sharedExp;
  out.totalExp = out.sharedExp + out.pLab + out.oLab;
  out.ownerNet = out.ownerRev - out.ownerExp;
  out.partnerNet = out.partnerRev - out.partnerExp;
  out.net = out.rev - out.totalExp;
  return out;
}

// ================================================================
// LEDGER AS SINGLE SOURCE
// ================================================================
const LEDGER_COST_TYPES = ['Seed','Fertilizer','Spray','Irrigation','Labor (Shared)','Labor (Partner)','Labor (Owner)','Expense','Weather Action'];
const LEDGER_ACT_TYPES = ['Spray','Fertilizer','Irrigation','Harvest','Seed','Labor (Shared)','Labor (Partner)','Labor (Owner)','Sale','Expense','Weather Action'];
const COST_CATEGORY_BY_TYPE = {
  Seed:'Seed',
  Fertilizer:'Fertilizer',
  Spray:'Spray',
  Irrigation:'Irrigation',
  'Labor (Shared)':'Labor',
  'Labor (Partner)':'Labor',
  'Labor (Owner)':'Labor',
  'Weather Action':'Other',
  Expense:'Other'
};

function dateValue(s) {
  if(!s) return null;
  const t = new Date(s+'T00:00:00').getTime();
  return Number.isFinite(t) ? t : null;
}

function activityHasFieldOverlap(a, cycle) {
  const aIds = afmFieldIdsFor(a);
  const cIds = afmFieldIdsFor(cycle);
  if(aIds.length && cIds.length) return aIds.some(id => cIds.includes(id));
  return !!(a?.fields||[]).some(fn => (cycle.fields||[]).includes(fn));
}

function activityMatchesCycleDate(a, cycle) {
  const d = dateValue(a?.date);
  if(!d) return true;
  const start = dateValue(cycle.start);
  const end = Math.max(dateValue(cycle.harvest) || 0, dateValue(cycle.harvestLast) || 0) || null;
  const grace = 45 * 86400000;
  if(start && d < start - grace) return false;
  if(end && d > end + grace) return false;
  return true;
}

function cycleMatchesActivity(cycle, a, requireDate) {
  if(!cycle || !a) return false;
  if(!activityHasFieldOverlap(a, cycle)) return false;
  const activityCropId = afmCropIdFor(a);
  const cycleCropId = afmCropIdFor(cycle);
  if(activityCropId && cycleCropId ? activityCropId !== cycleCropId
    : a.crop && cycle.crop && a.crop.toLowerCase() !== cycle.crop.toLowerCase()) return false;
  if(requireDate && !activityMatchesCycleDate(a, cycle)) return false;
  return true;
}

const _cycleMatchCache = new Map();
function findCycleForActivity(a) {
  if(!a) return null;
  if(a.id) {
    const sig = [a.cycleId||'', afmCropIdFor(a), afmFieldIdsFor(a).join('|'), a.date||''].join('~');
    const hit = _cycleMatchCache.get(a.id);
    if(hit && hit.sig === sig) return hit.cycleId ? ((S.cycles||[]).find(c => c.id === hit.cycleId) || null) : null;
    const found = _findCycleForActivityUncached(a);
    _cycleMatchCache.set(a.id, {sig, cycleId: found ? found.id : ''});
    return found;
  }
  return _findCycleForActivityUncached(a);
}
function _findCycleForActivityUncached(a) {
  if(!a) return null;
  if(a.cycleId) {
    const explicit = (S.cycles||[]).find(c => c.id === a.cycleId);
    if(explicit) return explicit;
  }
  let candidates = (S.cycles||[]).filter(c => cycleMatchesActivity(c, a, true));
  if(!candidates.length) candidates = (S.cycles||[]).filter(c => cycleMatchesActivity(c, a, false));
  if(!candidates.length) return null;
  const d = dateValue(a.date) || Date.now();
  candidates.sort((aC,bC) => {
    const aExact = activityMatchesCycleDate(a, aC) ? 1 : 0;
    const bExact = activityMatchesCycleDate(a, bC) ? 1 : 0;
    if(aExact !== bExact) return bExact - aExact;
    const aFields = afmFieldIdsFor(a).filter(id => afmFieldIdsFor(aC).includes(id)).length;
    const bFields = afmFieldIdsFor(a).filter(id => afmFieldIdsFor(bC).includes(id)).length;
    if(aFields !== bFields) return bFields - aFields;
    const aStart = dateValue(aC.start) || 0;
    const bStart = dateValue(bC.start) || 0;
    return Math.abs(d-aStart) - Math.abs(d-bStart);
  });
  return candidates[0];
}

function activityBelongsToCycle(a, cycle) {
  if(!a || !cycle) return false;
  if(a.cycleId) return a.cycleId === cycle.id;
  const inferred = findCycleForActivity(a);
  return inferred?.id === cycle.id;
}

function isLedgerCostActivity(a) {
  return !!(a && afmIsMoneyActivity(a) && a.type !== 'Sale' && LEDGER_COST_TYPES.includes(a.type) && Number(a.amount) > 0);
}

function costCategoryForActivity(a) {
  if(a && a.finance === 'interest') return 'Financing';
  if(a && a.finance === 'baddebt') return 'Bad debt';
  return COST_CATEGORY_BY_TYPE[a?.type] || 'Other';
}

function getLedgerCycleCostRows(cycleId) {
  return (S.activities||[])
    .filter(isLedgerCostActivity)
    .map(a => {
      const cycle = findCycleForActivity(a);
      return {
        id: a.id,
        activity: a,
        date: a.date,
        amount: Number(a.amount)||0,
        category: costCategoryForActivity(a),
        item: a.note || a.type,
        qty: a.qty || null,
        unit: a.itemUnit || '',
        supplier: a.supplier || '',
        note: a.note || '',
        fields: (a.fields||[]).join(', '),
        crop: a.crop || '',
        cycleId: cycle?.id || '',
        cycle,
      };
    })
    .filter(row => cycleId === 'all' || row.cycleId === cycleId)
    .sort((a,b) => b.date.localeCompare(a.date));
}

function getLedgerWeatherRows() {
  return (S.activities||[])
    .filter(a => a.type === 'Weather Action' || a.weatherTrigger || a.weatherActionType || a.weatherConditions || a.weatherOutcome)
    .map(a => ({
      id: a.id,
      activity: a,
      date: a.date,
      trigger: a.weatherTrigger || 'Field decision',
      actionType: a.weatherActionType || (a.type === 'Weather Action' ? 'Field note' : a.type + ' logged'),
      crop: a.crop || '',
      fields: (a.fields||[]).join(', '),
      conditions: a.weatherConditions || '',
      action: a.note || '',
      cost: afmIsMoneyActivity(a) ? Number(a.amount)||0 : 0,
      outcome: a.weatherOutcome || '',
    }))
    .sort((a,b) => b.date.localeCompare(a.date));
}

function getCurrentWeatherSnapshot() {
  if(!_wxCache?.current) return '';
  const c = _wxCache.current;
  return `${Math.round(c.temperature_2m)}C, Humidity ${Math.round(c.relative_humidity_2m)}%, Wind ${Math.round(c.wind_speed_10m)} km/h, ${wxDecode(c.weather_code).label}`;
}

function cycleOptionText(c) {
  return `${c.emoji} ${c.crop} - ${(c.fields||[]).join('+')} - ${STATUS_LABEL[c.status]||c.status}`;
}

function cycleOptionsHtml(selectedId, opts) {
  const cycles = opts || (S.cycles||[]);
  return '<option value="">Auto match from crop/fields/date</option>' +
    cycles.map(c=>`<option value="${c.id}" ${selectedId===c.id?'selected':''}>${esc(cycleOptionText(c))}</option>`).join('');
}

function matchingCyclesForEntry(fields, crop, date) {
  const refs = fields || [];
  const fieldIds = refs.map(ref => {
    const field = (S.fields||[]).find(f => String(f.id) === String(ref)) || (S.fields||[]).find(f => afmRefKey(f.name) === afmRefKey(ref));
    return field?.id;
  }).filter(Boolean).map(String);
  const cropRecord = (S.crops||[]).find(c => String(c.id) === String(crop)) || (S.crops||[]).find(c => afmRefKey(c.name) === afmRefKey(crop));
  const probe = {fieldIds, fields: refs.map(ref => (S.fields||[]).find(f => String(f.id) === String(ref))?.name || ref), crop:cropRecord?.name || crop || '', cropId:cropRecord?.id || '', date:date||''};
  return (S.cycles||[]).filter(c => cycleMatchesActivity(c, probe, true));
}

function syncCycleFromActivity(a) {
  const cycle = findCycleForActivity(a);
  if(!cycle) return;
  if(a.type === 'Seed') {
    if(a.date && (!cycle.start || a.date < cycle.start)) cycle.start = a.date;
    if(['planned','land_prep'].includes(cycle.status)) cycle.status = 'sowed';
  }
  if(a.type === 'Harvest') {
    // Planned harvest date (cycle.harvest) is left alone; actual harvest span is tracked separately
    if(a.date && (!cycle.harvestFirst || a.date < cycle.harvestFirst)) cycle.harvestFirst = a.date;
    if(a.date && (!cycle.harvestLast || a.date > cycle.harvestLast)) cycle.harvestLast = a.date;
    if(STATUS_ORDER.indexOf(cycle.status) < STATUS_ORDER.indexOf('harvesting')) {
      cycle._statusBeforeHarvest = cycle.status;
      cycle.autoHarvesting = true;
      cycle.status = 'harvesting';
    }
  }
}

// Recompute actual harvest span / auto status from the activities that really exist (call after deletes)
function refreshCycleHarvestState() {
  (S.cycles || []).forEach(c => {
    const dates = (S.activities || []).filter(a => a.type === 'Harvest' && activityBelongsToCycle(a, c) && a.date).map(a => a.date).sort();
    c.harvestFirst = dates[0] || '';
    c.harvestLast = dates[dates.length - 1] || '';
    if(c.autoHarvesting && c.status !== 'harvesting') c.autoHarvesting = false;
    if(!dates.length && c.autoHarvesting) {
      c.status = c._statusBeforeHarvest || 'sowed';
      c.autoHarvesting = false;
      delete c._statusBeforeHarvest;
    }
  });
}

// Owner share % agreed for a cycle (defaults to 50/50)
function arrangementOwnerPct(cycleId, fields, crop, date) {
  const cyc = cycleId ? (S.cycles || []).find(c => c.id === cycleId) : findCycleForActivity({fields, crop, date});
  const v = Number(cyc?.ownerPct);
  return Number.isFinite(v) && v >= 0 && v <= 100 ? v : 50;
}

function renderLedgerDerivedViewsIfActive() {
  if(document.getElementById('page-harvest-ledger')?.classList.contains('active')) renderHarvestLedger();
  if(document.getElementById('page-cycle-cost-log')?.classList.contains('active')) renderCycleCostLog();
  if(document.getElementById('page-wx-action-log')?.classList.contains('active')) renderWxActionLog();
  if(document.getElementById('page-cycle-analytics')?.classList.contains('active')) renderCycleAnalyticsPage();
  if(document.getElementById('page-cycles')?.classList.contains('active')) renderCycles();
}

function activityTypeFromCostCategory(cat) {
  if(cat === 'Labor') return 'Labor (Shared)';
  if(['Seed','Fertilizer','Spray','Irrigation'].includes(cat)) return cat;
  return 'Expense';
}

function activityTypeFromWeatherAction(actionType) {
  const t = (actionType||'').toLowerCase();
  if(t.includes('spray')) return 'Spray';
  if(t.includes('irrigation')) return 'Irrigation';
  if(t.includes('fertilizer')) return 'Fertilizer';
  if(t.includes('harvest')) return 'Harvest';
  return 'Weather Action';
}

function splitFieldText(text) {
  return String(text||'').split(',').map(x=>x.trim()).filter(Boolean);
}

function hasLedgerSource(source, sourceId) {
  return (S.activities||[]).some(a => a.source === source && a.sourceId === sourceId);
}

function hasSimilarLedgerActivity(type, date, amount, crop, fields, noteNeedle) {
  const fset = new Set(fields||[]);
  return (S.activities||[]).some(a => {
    if(a.type !== type || a.date !== date || Number(a.amount||0) !== Number(amount||0)) return false;
    if(crop && a.crop && a.crop !== crop) return false;
    const af = a.fields||[];
    if(fset.size && !af.some(fn => fset.has(fn))) return false;
    if(noteNeedle && a.note && !String(a.note).includes(noteNeedle)) return false;
    return true;
  });
}

// One-time data repairs. Each runs once per device/backup and is recorded in S.dataMeta.migrations.
async function runAfmMigrations() {
  if(!S.dataMeta || typeof S.dataMeta !== 'object') S.dataMeta = {};
  const m = S.dataMeta.migrations = S.dataMeta.migrations || {};
  let changed = false;
  let khataChanged = false;
  if(!m.fieldCropIdsV1) { afmApplyIdentityMigration(S); changed = true; }
  else { S = afmPrepareFarmState(S); }
  if(afmMigrateInventedFieldDefaults(S)) { m.inventedFieldDefaultsV1 = true; changed = true; }
  if(!m.settlementAllocationV1) { afmMigrateSettlementAllocations(S); m.settlementAllocationV1 = true; changed = true; }
  if(!m.sacEntitlementV2) {
    // Yield entitlement now follows the cycle arrangement (50/50 by default); who physically holds the grain is custody, not ownership.
    const fix = (l, up) => {
      const inferred = findCycleForActivity({fields:l.fields, crop:l.crop, date:l.date});
      l.cycleAuto = !l.cycleId || !!(inferred && inferred.id === l.cycleId);
      if(l.cycleAuto) l.cycleId = '';
      up(l);
    };
    (S.harvestSacLogs || []).forEach(l => fix(l, upsertHarvestActivityForSac));
    (S.cottonPickings || []).forEach(l => fix(l, upsertHarvestActivityForCotton));
    m.sacEntitlementV2 = true; changed = true;
  }
  if(!m.tubewellPaidByV1) {
    // Tubewell costs had no payer, so they never reached the partner balance
    (S.activities || []).forEach(a => { if(a.source === 'tubewellLog' && !a.paidBy) a.paidBy = 'owner'; });
    m.tubewellPaidByV1 = true; changed = true;
  }
  if((!m.khataV1 || !m.khataV2 || !m.khataPartyDirectionsV3) && typeof khRunMigration === 'function') {
    const beforeKhata = JSON.stringify(S);
    await khRunMigration();
    khataChanged = JSON.stringify(S) !== beforeKhata;
  }
  if(!m.harvestSpanV1) {
    refreshCycleHarvestState();
    m.harvestSpanV1 = true; changed = true;
  }
  if(changed || khataChanged) { save(); if(typeof _afmFlushPendingSave === 'function') await _afmFlushPendingSave(); }
}

function migrateAuxiliaryLogsToLedger() {
  if(S.singleEntryLedgerV1) return;
  let changed = false;
  (S.cycleCostLog||[]).forEach(l => {
    if(hasLedgerSource('cycleCostLog', l.id)) return;
    const cycle = (S.cycles||[]).find(c => c.id === l.cycleId);
    const type = activityTypeFromCostCategory(l.category);
    const fields = cycle ? [...cycle.fields] : [];
    const note = [l.item, l.supplier, l.note].filter(Boolean).join(' - ');
    if(hasSimilarLedgerActivity(type, l.date, Number(l.amount)||0, cycle?.crop || '', fields, l.item)) return;
    S.activities.unshift({
      id: uid(),
      type,
      fields,
      crop: cycle?.crop || '',
      cycleId: cycle?.id || '',
      amount: Number(l.amount)||0,
      unit: 'money', isMoney: true,
      date: l.date || todayStr(),
      note,
      ownerPct: 50,
      partnerPct: 50,
      laborPartnerOnly: false,
      laborOwnerOnly: false,
      paidBy: 'owner',
      source: 'cycleCostLog',
      sourceId: l.id,
    });
    changed = true;
  });
  (S.wxActionLog||[]).forEach(l => {
    if(hasLedgerSource('wxActionLog', l.id)) return;
    const type = activityTypeFromWeatherAction(l.actionType);
    const fields = splitFieldText(l.fields);
    if(hasSimilarLedgerActivity(type, l.date, Number(l.cost)||0, l.crop || '', fields, l.action || l.actionType || l.trigger || '')) return;
    S.activities.unshift({
      id: uid(),
      type,
      fields,
      crop: l.crop || '',
      amount: Number(l.cost)||0,
      unit: 'money', isMoney: true,
      date: l.date || todayStr(),
      note: l.action || l.actionType || l.trigger || '',
      ownerPct: 50,
      partnerPct: 50,
      laborPartnerOnly: false,
      laborOwnerOnly: false,
      paidBy: 'owner',
      weatherTrigger: l.trigger || '',
      weatherActionType: l.actionType || '',
      weatherConditions: l.conditions || '',
      weatherOutcome: l.outcome || '',
      source: 'wxActionLog',
      sourceId: l.id,
    });
    changed = true;
  });
  S.singleEntryLedgerV1 = true;
  if(changed) save();
}

// ================================================================
// DASHBOARD — live from ledger data
// ================================================================
function renderDash() {
  const fin = farmFinancialSummary();

  const el = id => document.getElementById(id);
  if(el('dash-season-label')) el('dash-season-label').textContent = 'Season Overview — '+S.season;
  if(el('dash-total-rev')) el('dash-total-rev').textContent = fin.rev>0 ? fmtRs(fin.rev) : fmtRs(0);
  if(el('dash-owner-share')) el('dash-owner-share').textContent = fmtRs(fin.ownerNet);
  if(el('dash-partner-share')) el('dash-partner-share').textContent = fmtRs(fin.partnerNet);
  renderDashboardOps();

  renderBackupBanner();
  if(typeof renderKhataDashCard === 'function') renderKhataDashCard();
  // Alerts — dynamic
  const alertEl = el('dash-alerts');
  if(alertEl) {
    const alerts = [];
    const today = new Date(); today.setHours(0,0,0,0);

    // Last irrigation per field
    S.fields.forEach(f => {
      const irrActs = S.activities.filter(a => a.type==='Irrigation' && a.fields.includes(f.name)).sort((a,b)=>b.date.localeCompare(a.date));
      if(irrActs.length) {
        const last = new Date(irrActs[0].date+'T00:00:00');
        const days = Math.round((today-last)/(1000*60*60*24));
        if(days>=8) alerts.push({type:days>=10?'danger':'', text:`No irrigation in ${days} days`, sub:`${esc(f.name)} · ${f.saline?'Saline — critical':'check soil moisture'}`, page:'ledger', filter:'irrigation'});
      }
    });

    // Last spray
    const sprayActs = S.activities.filter(a=>a.type==='Spray').sort((a,b)=>b.date.localeCompare(a.date));
    if(sprayActs.length) {
      const last = new Date(sprayActs[0].date+'T00:00:00');
      const days = Math.round((today-last)/(1000*60*60*24));
      if(days>=10) alerts.push({type:'', text:`Spray overdue — ${days} days since last`, sub:`${esc(sprayActs[0].fields.join(', '))} · ${esc(sprayActs[0].note||'check pest plan')}`, page:'plans', filter:''});
    }

    // Harvest-ready cycles
    S.cycles.filter(c=>c.status==='harvesting').forEach(c => {
      const harvestDate = c.harvest ? new Date(c.harvest+'T00:00:00') : null;
      const daysLeft = harvestDate ? Math.round((harvestDate-today)/(1000*60*60*24)) : null;
      alerts.push({type:'info', text:`${esc(c.emoji)} ${esc(c.crop)} — harvest window${daysLeft!==null?' in '+daysLeft+' days':''}`, sub:`${esc(c.fields.join(', '))} · Est. ${c.targetYield} Maund`, page:'cycles', filter:''});
    });

    // Planned cycles starting soon
    S.cycles.filter(c=>c.status==='planned'&&c.start).forEach(c => {
      const startDate = new Date(c.start+'T00:00:00');
      const daysLeft = Math.round((startDate-today)/(1000*60*60*24));
      if(daysLeft>=0 && daysLeft<=14) alerts.push({type:'info', text:`${esc(c.emoji)} ${esc(c.crop)} planting in ${daysLeft} days`, sub:`${esc(c.fields.join(', '))} · Plan fertilizer & seed`, page:'cycles', filter:''});
    });

    // Overdue & due-soon reminders
    (S.reminders||[]).filter(r=>!r.done&&r.dueDate).forEach(r => {
      const due = new Date(r.dueDate+'T00:00:00');
      const daysLeft = Math.round((due-today)/(1000*60*60*24));
      if(daysLeft<=3) alerts.push({type:daysLeft<0?'danger':'', text:`⏰ ${esc(r.title)}`, sub:daysLeft<0?`Overdue by ${Math.abs(daysLeft)} day(s)`:`Due in ${daysLeft} day(s)`, page:'nb', filter:''});
    });

    // Khata: overdue parties, EMIs and loan due dates
    if(typeof khAlertItems === 'function') khAlertItems().forEach(x => alerts.push(x));

    // Inventory — expiry alerts (within 30 days) and low stock
    (S.inventory||[]).filter(i=>i.status!=='finished').forEach(i => {
      if(i.expiry) {
        const exp = new Date(i.expiry+'T00:00:00');
        const days = Math.round((exp-today)/(1000*60*60*24));
        if(days<=30) alerts.push({type:days<0?'danger':'', text:`🧴 ${esc(i.name)} ${days<0?'EXPIRED':'expiring in '+days+'d'}`, sub:`${esc(i.category)} · ${i.qty} ${esc(i.unit||'')} remaining`, page:'inventory', filter:''});
      }
      if(i.qty!==null&&i.minQty&&i.qty<=i.minQty) alerts.push({type:'', text:`📦 Low stock: ${esc(i.name)}`, sub:`${i.qty} ${esc(i.unit||'')} left (min: ${i.minQty})`, page:'inventory', filter:''});
    });

    if(!alerts.length) {
      alertEl.innerHTML = '<div style="padding:10px 4px;font-size:13px;color:var(--g4)">✅ No alerts — all fields up to date.</div>';
    } else {
      const dotColor = {danger:'var(--rd)', '':'var(--am)', info:'var(--bl)'};
      alertEl.innerHTML = alerts.map(a => `<div class="alert-item ${a.type}" style="cursor:pointer" onclick="applyAlertFilter('${a.page}','${a.filter}')"><div style="width:8px;height:8px;border-radius:50%;background:${dotColor[a.type]||dotColor['']};flex-shrink:0;margin-top:3px"></div><div><div class="alert-text">${a.text}</div><div class="alert-field">${a.sub}</div></div></div>`).join('');
    }
  }

  // Partner balance widget
  const balWidget = el('dash-balance-widget');
  if(balWidget) {
    const partners = S.partners || [];
    if(partners.length > 1) {
      const rows = partners.map(p => {
        const balance = calcPartnerBalance(p.id), abs = Math.abs(balance);
        const label = abs < 1 ? 'Settled' : balance > 0 ? `Owes you ${fmtRs(abs)}` : `You owe ${fmtRs(abs)}`;
        const color = abs < 1 ? 'var(--gm)' : balance > 0 ? 'var(--bl)' : 'var(--rd)';
        return `<div onclick="event.stopPropagation();setSettlementPartner('${esc(p.id)}');showPage('settlement')" style="display:flex;justify-content:space-between;gap:8px;padding:5px 0;color:${color};font-size:12px"><b>${esc(p.name)}</b><span>${label}</span></div>`;
      }).join('');
      balWidget.innerHTML = `<div style="background:var(--bll);border-radius:12px;padding:11px 14px"><div style="font-size:11px;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Partner Balances · tap a partner to settle</div>${rows}</div>`;
    } else {
      const partnerId = partners[0]?.id;
      const balance = calcPartnerBalance(partnerId || undefined);
      const absBalance = Math.abs(balance);
      const partnerName = afmPartnerLabel(partnerId);
      if(absBalance < 1) {
        balWidget.innerHTML = `<div style="background:var(--gp);border-radius:12px;padding:11px 14px;display:flex;align-items:center;justify-content:space-between"><div><div style="font-size:11px;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Partner Balance</div><div style="font-size:15px;font-weight:700;color:var(--gm);margin-top:2px">✅ Fully Settled</div></div><div style="font-size:12px;color:var(--gl)">View →</div></div>`;
      } else if(balance > 0) {
        balWidget.innerHTML = `<div style="background:var(--bll);border-radius:12px;padding:11px 14px;display:flex;align-items:center;justify-content:space-between"><div><div style="font-size:11px;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Partner Balance</div><div style="font-size:15px;font-weight:700;color:var(--bl);margin-top:2px">🤝 ${esc(partnerName)} owes you <span style="color:var(--gd)">${fmtRs(absBalance)}</span></div></div><div style="font-size:12px;color:var(--bl)">Settle →</div></div>`;
      } else {
        balWidget.innerHTML = `<div style="background:var(--rl);border-radius:12px;padding:11px 14px;display:flex;align-items:center;justify-content:space-between"><div><div style="font-size:11px;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Partner Balance</div><div style="font-size:15px;font-weight:700;color:var(--rd);margin-top:2px">🧑 You owe ${esc(partnerName)} <span style="color:var(--gd)">${fmtRs(absBalance)}</span></div></div><div style="font-size:12px;color:var(--rd)">Settle →</div></div>`;
      }
    }
  }

  // Active cycles
  const cycleEl = el('dash-active-cycles');
  if(cycleEl) {
    const active = S.cycles.filter(c=>c.status!=='completed'&&c.status!=='planned');
    if(!active.length) {
      cycleEl.innerHTML = '<div style="text-align:center;padding:16px;color:var(--g4);font-size:13px">No active crops. <span style="color:var(--gl);cursor:pointer" onclick="showPage(\'cycles\')">Add a cycle →</span></div>';
    } else {
      cycleEl.innerHTML = active.map(c => {
        const s=new Date(c.start+'T00:00:00'),e2=new Date(c.harvest+'T00:00:00'),now=new Date();
        const pct=(c.start&&c.harvest)
          ? Math.max(0,Math.min(100,Math.round((now-s)/(e2-s)*100)))
          : 0;
        const live = getCycleProfitability(c);
        const hasLedger = live.rev > 0 || live.exp > 0 || live.harvestMnd > 0;
        const displayCost = hasLedger ? live.exp : c.totalCost;
        const displayOwnerNet = hasLedger ? live.ownerNet : c.ownerProfit;
        return `<div class="cycle-card" style="margin-bottom:8px"><div class="cc-head"><div><div class="cc-crop">${c.emoji} ${c.crop}</div><div class="cc-field">${c.fields.join(', ')}</div></div><div class="cc-status ${STATUS_CLASS[c.status]}">${STATUS_LABEL[c.status]}</div></div><div class="pdates"><span>${fmtDate(c.start)}</span><span>Est. ${fmtDate(c.harvest)}</span></div><div class="pbar"><div class="pf" style="width:${pct}%"></div></div><div class="cc-meta"><div><div class="cmv">${hasLedger&&live.harvestMnd?live.harvestMnd:c.targetYield} Mnd</div><div class="cml">${hasLedger&&live.harvestMnd?'Ledger':'Est.'} Yield</div></div><div><div class="cmv">${fmtRs(displayCost||0)}</div><div class="cml">Ledger Cost</div></div><div><div class="cmv">${fmtRs(displayOwnerNet||0)}</div><div class="cml">Owner Net</div></div></div></div>`;
      }).join('');
    }
  }
}


// ================================================================
// GRAIN STOCK + CUSTODY (who holds the harvested grain)
// ================================================================
const GRAIN_HELD_OWNER = ['Owner/Home','Send Home Pending'];

// Split one Harvest entry (in Maund) into where the grain is now
function grainBucket(a) {
  const total = Number(a.amount) || 0;
  const sold = Math.min(total, Number(a.soldQty) || 0);
  const rest = total - sold;
  const al = a.allocation || 'Unassigned';
  const out = {total, sold, ownerHeld:0, partnerHeld:0, stored:0, unassigned:0};
  if(GRAIN_HELD_OWNER.includes(al)) out.ownerHeld = rest;
  else if(al === 'Partner') out.partnerHeld = rest;
  else if(al === 'Store') out.stored = rest;
  else out.unassigned = rest;
  return out;
}

// One row per crop cycle (or per crop when there is no cycle)
function grainStockRows() {
  const map = {};
  (S.activities || []).filter(a => a.type === 'Harvest' && a.unit === 'Maund' && Number(a.amount) > 0).forEach(a => {
    const cyc = findCycleForActivity(a);
    const key = cyc ? 'c:' + cyc.id : 'k:' + (a.crop || 'Unknown');
    if(!map[key]) map[key] = {
      key, cycle: cyc || null, crop: cyc ? cyc.crop : (a.crop || 'Unknown'),
      label: cyc ? `${cyc.emoji || ''} ${cyc.crop} - ${(cyc.fields || []).join('+')}`.trim() : (a.crop || 'Unknown'),
      total:0, sold:0, ownerHeld:0, partnerHeld:0, stored:0, unassigned:0,
      ownerPct: cyc ? arrangementOwnerPct(cyc.id) : 50,
    };
    const b = grainBucket(a);
    ['total','sold','ownerHeld','partnerHeld','stored','unassigned'].forEach(k => { map[key][k] += b[k]; });
  });
  return Object.values(map).sort((x, y) => y.total - x.total);
}

function grainRateFor(row) {
  const manual = Number(S.grainRates && S.grainRates[row.key]);
  if(manual > 0) return {rate: manual, src: 'set by you'};
  if(row.cycle && row.sold > 0) {
    const rev = getCycleProfitability(row.cycle).rev;
    if(rev > 0) return {rate: Math.round(rev / row.sold), src: 'average sale rate'};
  }
  return {rate: 0, src: 'none'};
}

// Grain that one side holds beyond its entitlement, valued in rupees (positive = partner holds more than their share)
function registerCustodyItems() {
  const dists = (S.harvestDist || []).filter(d => d.offsetBalance);
  return grainStockRows().map(r => {
    const distributed = r.ownerHeld + r.partnerHeld;
    const partnerEnt = distributed * (100 - r.ownerPct) / 100;
    const excess = r.partnerHeld - partnerEnt;
    const rr = grainRateFor(r);
    const covered = dists.some(d => d.crop === r.crop && (!r.cycle || !(d.fields || []).length || (d.fields || []).some(f => (r.cycle.fields || []).includes(f))));
    const rawValue = Math.round(excess * rr.rate);
    return {...r, distributed, partnerEnt, excess, rate: rr.rate, rateSrc: rr.src, covered, rawValue, value: (covered || !rr.rate) ? 0 : rawValue};
  }).filter(r => r.distributed > 0);
}

function setGrainRate(keyEnc, v) {
  if(!S.grainRates) S.grainRates = {};
  S.grainRates[decodeURIComponent(keyEnc)] = parseFloat(v) || 0;
  save(); renderSettlementPage(); renderDashIfActive();
}

function renderSettlementGrain() {
  const el = document.getElementById('settlement-grain-list');
  if(!el) return;
  const items = registerCustodyItems();
  const pn = esc(afmPartnerLabel());
  if(!items.length) {
    el.innerHTML = '<div style="text-align:center;padding:12px;font-size:13px;color:var(--g4)">No grain handed over yet. Set a sac allocation (Owner/Home or Partner) in the Harvest Register and it shows here.</div>';
    return;
  }
  el.innerHTML = items.map(r => {
    const note = r.covered
      ? '<div style="font-size:11px;color:#856404;margin-top:4px">A Partner Split already covers this crop, so it is not counted a second time.</div>'
      : (!r.rate ? '<div style="font-size:11px;color:#856404;margin-top:4px">Enter a rate per Maund to include this in the balance.</div>'
        : (Math.abs(r.value) < 1 ? '<div style="font-size:12px;color:var(--g4);margin-top:4px">Balanced: both sides hold their share.</div>'
          : r.value > 0 ? `<div style="font-size:12px;color:var(--bl);margin-top:4px">${pn} holds ${round1(r.excess)} Mnd extra = <b>${fmtRs(r.value)}</b> owed to you</div>`
          : `<div style="font-size:12px;color:var(--rd);margin-top:4px">You hold ${round1(-r.excess)} Mnd extra = <b>${fmtRs(-r.value)}</b> owed to ${pn}</div>`));
    return `<div class="settlement-item">
      <div style="font-weight:600;font-size:13px">🌾 ${esc(r.label)}</div>
      <div style="font-size:11px;color:var(--g4);margin-top:2px">Harvested ${round1(r.total)} Mnd - Sold ${round1(r.sold)} - Stored ${round1(r.stored)} - Unassigned ${round1(r.unassigned)}</div>
      <div style="font-size:12px;margin-top:4px">You hold <b>${round1(r.ownerHeld)}</b> Mnd - ${pn} holds <b>${round1(r.partnerHeld)}</b> Mnd - ${pn} is entitled to ${round1(r.partnerEnt)} of the ${round1(r.distributed)} handed out (${100 - r.ownerPct}%)</div>
      <div style="display:flex;gap:8px;align-items:center;margin-top:6px"><label style="font-size:11px;color:var(--g4)">Rate Rs/Mnd</label><input class="fi" type="number" style="max-width:110px;padding:6px 8px" value="${r.rate || ''}" placeholder="0" onchange="setGrainRate('${argEnc(r.key)}', this.value)"><span style="font-size:10px;color:var(--g4)">${r.rate ? r.rateSrc : ''}</span></div>
      ${note}
    </div>`;
  }).join('');
}

function grainStockPanelHtml(cropFilter) {
  const rows = grainStockRows().filter(r => cropFilter === 'all' || r.crop === cropFilter);
  if(!rows.length) return '';
  const cell = v => `<td style="padding:6px 5px;text-align:right">${v ? round1(v) : '-'}</td>`;
  return `<div style="font-size:12px;font-weight:700;color:var(--g7);margin:6px 0">📦 Grain Stock (Maund)</div>
    <div style="overflow-x:auto;border:1px solid var(--g2);border-radius:10px;margin-bottom:10px">
    <table style="width:100%;border-collapse:collapse;font-size:11px">
      <thead><tr style="background:var(--g1);color:var(--g4)"><th style="padding:6px 8px;text-align:left">Crop / Cycle</th><th style="padding:6px 5px;text-align:right">Total</th><th style="padding:6px 5px;text-align:right">Sold</th><th style="padding:6px 5px;text-align:right">Stored</th><th style="padding:6px 5px;text-align:right">You</th><th style="padding:6px 5px;text-align:right">Partner</th><th style="padding:6px 5px;text-align:right">Open</th></tr></thead>
      <tbody>${rows.map(r => `<tr style="border-top:1px solid var(--g1)"><td style="padding:6px 8px;font-weight:600">${esc(r.label)}</td>${cell(r.total)}${cell(r.sold)}${cell(r.stored)}${cell(r.ownerHeld)}${cell(r.partnerHeld)}${cell(r.unassigned)}</tr>`).join('')}</tbody>
    </table></div>
    <div style="font-size:10px;color:var(--g4);margin-bottom:8px">Open = not yet allocated to You, Partner, Store or Sale. Allocate sacs in the register to close the gap.</div>`;
}

function hdPrefillFromRegister() {
  const cropId = document.getElementById('hd-crop')?.value || '';
  const fieldIds = [...(document.getElementById('hd-fields')?.selectedOptions || [])].map(o => o.value);
  let own = 0, par = 0;
  (S.activities || []).filter(a => a.type === 'Harvest' && a.unit === 'Maund' && (!cropId || afmCropIdFor(a,S) === cropId) && (!fieldIds.length || activityHasFieldOverlap(a,{fieldIds}))).forEach(a => {
    const b = grainBucket(a); own += b.ownerHeld; par += b.partnerHeld;
  });
  if(!own && !par) { toast('No allocated sacs found for this crop/field in the register'); return; }
  document.getElementById('hd-unit').value = 'Maund';
  document.getElementById('hd-total').value = Math.round((own + par) * 100) / 100;
  document.getElementById('hd-owner').value = Math.round(own * 100) / 100;
  document.getElementById('hd-partner').value = Math.round(par * 100) / 100;
  hdCalcShares();
  toast('Filled from the Harvest Register (grain handed out only)');
}

// ================================================================
// PARTNER BALANCE ENGINE
// ================================================================
// Returns positive = partner owes owner; negative = owner owes partner
function calcPartnerBalance(partnerId) {
  const partnerIds = partnerId ? [String(partnerId)] : (S.partners || []).map(p => String(p.id));
  let balance = 0;
  if(partnerIds.length) {
    partnerIds.forEach(pid => {
      (S.activities || []).forEach(a => { balance += afmActivityBalanceContribution(a, pid); });
      (S.harvestDist || []).forEach(d => {
        if(!d.offsetBalance) return;
        const op = pctVal(d.ownerPct, 50);
        const sideRatio = afmYieldPartnerRatio(d, pid, S);
        if(d.mainYield && d.mainYield.total > 0 && d.mainYield.agreedPrice > 0 && !d.mainYield.priceDisputed) {
          const partnerEntitled = d.mainYield.total * (100-op) / 100;
          balance += Math.round(((d.mainYield.partnerTakes || 0) - partnerEntitled) * d.mainYield.agreedPrice * sideRatio);
        }
        (d.byproducts || []).forEach(bp => {
          if(bp.total > 0 && bp.agreedPrice > 0 && !bp.priceDisputed) {
            const partnerEntitled = bp.total * (100-op) / 100;
            balance += Math.round(((bp.partnerTakes || 0) - partnerEntitled) * bp.agreedPrice * sideRatio);
          }
        });
      });
      if(typeof hfGrainPairBalance === 'function') balance += hfGrainPairBalance(pid);
      else registerCustodyItems().forEach(r => {
        const shares = afmPartnerShareRows({partnerPct:100-r.ownerPct, ownerPct:r.ownerPct, fieldIds:r.cycle?.fieldIds, fields:r.cycle?.fields}, S);
        const pct = shares.find(x => x.partnerId === pid)?.pct || 0;
        balance += r.value * (100-r.ownerPct > 0 ? pct / (100-r.ownerPct) : 0);
      });
      (S.settlements || []).forEach(s => {
        if(String(afmSettlementPartnerId(s) || '') !== pid) return;
        const applied = afmSettlementAllocatedAmount(s, pid, S);
        if(s.from === 'partner') balance -= applied;
        else if(s.from === 'owner') balance += applied;
      });
    });
    return Math.round(balance * 100) / 100;
  }

  // Compatibility for farms without a configured partner record.
  (S.activities || []).forEach(a => { balance += afmActivityBalanceContribution(a); });
  (S.harvestDist || []).forEach(d => {
    if(!d.offsetBalance) return;
    const op = pctVal(d.ownerPct, 50);
    if(d.mainYield && d.mainYield.total > 0 && d.mainYield.agreedPrice > 0 && !d.mainYield.priceDisputed) balance += Math.round(((d.mainYield.partnerTakes || 0) - d.mainYield.total * (100-op)/100) * d.mainYield.agreedPrice);
    (d.byproducts || []).forEach(bp => { if(bp.total > 0 && bp.agreedPrice > 0 && !bp.priceDisputed) balance += Math.round(((bp.partnerTakes || 0) - bp.total * (100-op)/100) * bp.agreedPrice); });
  });
  registerCustodyItems().forEach(r => { balance += r.value; });
  (S.settlements || []).forEach(s => {
    const applied = afmSettlementAllocatedAmount(s, '', S);
    if(s.from === 'partner') balance -= applied;
    else if(s.from === 'owner') balance += applied;
  });
  return Math.round(balance * 100) / 100;
}

function getUnsettledItems(partnerId) {
  const selectedId = partnerId || (S.partners || [])[0]?.id || '';
  return afmSettlementItemsForPartner(selectedId).filter(r => r.remainingAmount > 0.005);
}
let _settShowAll = false;
let _settlePartnerId = '';
function setSettlementPartner(id) { _settlePartnerId = id || ''; _settShowAll = false; renderSettlementPage(); }
function toggleSettleItems() { _settShowAll = !_settShowAll; renderSettlementPage(); }

function renderSettlementPage() {
  if(_settlePartnerId && !(S.partners||[]).some(p => String(p.id) === String(_settlePartnerId))) _settlePartnerId = '';
  if(!_settlePartnerId) _settlePartnerId = afmPrimaryPartnerId();
  const selectedPartnerId = _settlePartnerId;
  const balance = calcPartnerBalance(selectedPartnerId || undefined);
  const absBalance = Math.abs(balance);
  const partnerName = (S.partners||[]).find(p => String(p.id) === String(selectedPartnerId))?.name || 'Partner';
  const partnerSelect = (S.partners||[]).length > 1
    ? `<label style="display:flex;align-items:center;gap:8px;margin:10px 0 0;color:#fff;font-size:12px">Partner <select class="fsel" style="max-width:220px" onchange="setSettlementPartner(this.value)">${S.partners.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(selectedPartnerId)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>` : '';

  // Balance card
  const balCard = document.getElementById('settlement-balance-card');
  if(balCard) {
    if(absBalance < 1) {
      balCard.style.background = 'linear-gradient(135deg,#1a3a1a,#2d5a27)';
      balCard.innerHTML = `<div style="color:#fff;font-size:13px;opacity:.7">Net Balance · ${esc(partnerName)}</div><div style="color:#fff;font-size:26px;font-weight:700;margin-top:4px">✅ Settled</div><div style="color:rgba(255,255,255,.6);font-size:12px;margin-top:2px">No outstanding balance with ${esc(partnerName)}</div>${partnerSelect}`;
    } else if(balance > 0) {
      balCard.style.background = 'linear-gradient(135deg,#1565c0,#1976d2)';
      balCard.innerHTML = `<div style="color:rgba(255,255,255,.7);font-size:13px">Net Balance · ${esc(partnerName)}</div><div style="color:#fff;font-size:26px;font-weight:700;margin-top:4px">${fmtRs(absBalance)}</div><div style="color:rgba(255,255,255,.8);font-size:13px;margin-top:3px">🤝 ${esc(partnerName)} owes <b>you</b></div>${partnerSelect}`;
    } else {
      balCard.style.background = 'linear-gradient(135deg,#6a1a1a,#b71c1c)';
      balCard.innerHTML = `<div style="color:rgba(255,255,255,.7);font-size:13px">Net Balance · ${esc(partnerName)}</div><div style="color:#fff;font-size:26px;font-weight:700;margin-top:4px">${fmtRs(absBalance)}</div><div style="color:rgba(255,255,255,.8);font-size:13px;margin-top:3px">🧑 <b>You</b> owe ${esc(partnerName)}</div>${partnerSelect}`;
    }
  }

  // Unsettled items
  const itemsEl = document.getElementById('settlement-items-list');
  if(itemsEl) {
    const allItems = getUnsettledItems(selectedPartnerId);
    const items = allItems;
    if(!items.length) {
      itemsEl.innerHTML = '<div style="text-align:center;padding:20px;font-size:13px;color:var(--g4)">No tracked transactions yet.<br>Add "Paid By" when recording expenses.</div>';
    } else {
      itemsEl.innerHTML = items.map(a => {
        const ownerAmt = shareAmount(a, 'owner');
        const partnerAmt = afmPartnerShareAmount(a, selectedPartnerId);
        let balanceNote = '';
        if(a.type === 'Sale') {
           if(a.paidBy === 'owner') balanceNote = `<span style="color:var(--rd)">You hold ${esc(partnerName)}'s ${fmtRs(partnerAmt)}</span>`;
          else balanceNote = `<span style="color:var(--bl)">${esc(partnerName)} holds your ${fmtRs(ownerAmt)}</span>`;
        } else {
          if(a.paidBy === 'owner') balanceNote = `<span style="color:var(--bl)">${esc(a.partnerName)} owes you ${fmtRs(partnerAmt)}</span>`;
          else balanceNote = `<span style="color:var(--rd)">You owe ${esc(partnerName)} ${fmtRs(ownerAmt)}</span>`;
        }
        const badge = a.paidBy === 'owner' ? '<span class="paid-badge paid-you">You paid</span>' : '<span class="paid-badge paid-partner">Partner paid</span>';
        const settled = a.settledAmount > 0 ? `<div style="font-size:11px;color:var(--gm);margin-top:4px">${a.settlementStatus==='settled'?'✅ Settled':'◐ Partially settled'} · ${fmtRs(a.settledAmount)} applied</div>` : '';
        return `<div class="settlement-item"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-weight:600;font-size:13px">${esc(a.type)}${badge}</span><span style="font-size:13px;font-weight:700">Open ${fmtRs(a.remainingAmount)}</span></div><div style="font-size:11px;color:var(--g4);margin-top:2px">${esc((a.fields||[]).join(', '))} · ${fmtDate(a.date)} · ${esc(a.partnerName)}</div><div style="font-size:12px;margin-top:5px">${balanceNote}</div>${settled}</div>`;
      }).join('');
    }
  }

  renderSettlementGrain();

  // Yield Distributions
  const yieldEl = document.getElementById('settlement-yield-list');
  if(yieldEl) {
    const dists = (S.harvestDist || []).slice().sort((a,b) => b.date.localeCompare(a.date));
    if(!dists.length) {
      yieldEl.innerHTML = '<div style="text-align:center;padding:12px;font-size:13px;color:var(--g4)">No yield distributions logged yet.</div>';
    } else {
      yieldEl.innerHTML = dists.map(d => {
        const op = pctVal(d.ownerPct, 50);
        const my = d.mainYield || {};
        const partnerRatio = selectedPartnerId ? afmYieldPartnerRatio(d, selectedPartnerId, S) : 1;
        const selectedPartnerTakes = Math.round((Number(my.partnerTakes)||0) * partnerRatio * 100) / 100;
        let balImpact = 0;
        let balLine = '';
        if(d.offsetBalance && my.total > 0 && my.agreedPrice > 0 && !my.priceDisputed) {
          const pEnt = my.total * (100-op)/100;
          const pExcess = (my.partnerTakes||0) - pEnt;
          balImpact += Math.round(pExcess * my.agreedPrice * partnerRatio);
        }
        (d.byproducts||[]).forEach(bp => {
          if(d.offsetBalance && bp.total > 0 && bp.agreedPrice > 0 && !bp.priceDisputed) {
            const pEnt = bp.total*(100-op)/100;
            balImpact += Math.round(((bp.partnerTakes||0)-pEnt)*bp.agreedPrice*partnerRatio);
          }
        });
        if(d.offsetBalance && balImpact !== 0) {
          balLine = balImpact > 0
            ? `<div style="font-size:12px;color:var(--bl);margin-top:4px">⚖️ Balance: ${esc(partnerName)} owes extra <b>${fmtRs(balImpact)}</b> (took more)</div>`
            : `<div style="font-size:12px;color:var(--rd);margin-top:4px">⚖️ Balance: You owe ${esc(partnerName)} <b>${fmtRs(Math.abs(balImpact))}</b> (you took more)</div>`;
        } else if(d.offsetBalance) {
          balLine = `<div style="font-size:12px;color:var(--g4);margin-top:4px">⚖️ Balanced (equal shares taken)</div>`;
        } else if(my.priceDisputed) {
          balLine = `<div style="font-size:12px;color:#856404;margin-top:4px">⚠️ Price disputed — not in balance calculation</div>`;
        }
        const bpLine = (d.byproducts||[]).length > 0
          ? `<div style="font-size:11px;color:var(--g4);margin-top:2px">By-products: ${d.byproducts.map(bp=>`${esc(bp.name)} ${bp.ownerTakes||0}+${Math.round((Number(bp.partnerTakes)||0)*partnerRatio*100)/100} ${esc(bp.unit||'')}`).join(', ')}</div>` : '';
        return `<div class="settlement-item"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-weight:600;font-size:13px">🌾 ${esc(d.crop||'Harvest')} · ${esc((d.fields||[]).join(', '))}</span><button onclick="deleteHarvestDist('${d.id}')" style="background:none;border:none;color:var(--rd);font-size:16px;cursor:pointer;padding:2px">🗑</button></div><div style="font-size:11px;color:var(--g4);margin-top:2px">${fmtDate(d.date)} · Total: ${my.total||0} ${esc(my.unit||'Maund')}</div><div style="font-size:12px;margin-top:4px">You took <b>${my.ownerTakes||0}</b> · ${esc(partnerName)} took <b>${selectedPartnerTakes}</b>${my.agreedPrice?` · Rate: ${fmtRs(my.agreedPrice)}/${esc(my.unit||'Mnd')}`:''}${my.priceDisputed?' <span style="color:#856404">(disputed)</span>':''}</div>${bpLine}${balLine}${d.notes?`<div style="font-size:11px;color:var(--g4);margin-top:3px">${esc(d.notes)}</div>`:''}</div>`;
      }).join('');
    }
  }

  // Settlement payments
  const paymentsEl = document.getElementById('settlement-payments-list');
  if(paymentsEl) {
    const pays = (S.settlements || []).slice().reverse();
    if(!pays.length) {
      paymentsEl.innerHTML = '<div style="text-align:center;padding:12px;font-size:13px;color:var(--g4)">No settlement payments recorded.</div>';
    } else {
      paymentsEl.innerHTML = pays.map(s => {
        const paymentPartner = afmSettlementPartnerLabel(s);
        const fromLabel = s.from === 'owner' ? `You → ${esc(paymentPartner)}` : `${esc(paymentPartner)} → You`;
        const allocations = (s.allocations || []).filter(a => Number(a.amount) > 0);
        const detail = `${allocations.length} item${allocations.length===1?'':'s'} allocated${Number(s.unallocatedAmount)>0?` · ${fmtRs(s.unallocatedAmount)} unallocated`:''}`;
        return `<div class="sett-pay-card"><div><div style="font-size:13px;font-weight:600">${fromLabel} · ${fmtRs(s.amount)}</div><div style="font-size:11px;color:var(--g4)">${fmtDate(s.date)} · ${detail}${s.note?' · '+esc(s.note):''}</div></div><button onclick="deleteSettlement('${s.id}')" style="background:none;border:none;color:var(--rd);font-size:18px;cursor:pointer;padding:4px">🗑</button></div>`;
      }).join('');
    }
  }
}

let _editSettId = null;
function openSettlementModal(id) {
  _editSettId = id || null;
  const s = id ? (S.settlements||[]).find(x=>x.id===id) : null;
  const partnerId = s ? (s.partnerId || '') : (_settlePartnerId || afmPrimaryPartnerId());
  const balance = calcPartnerBalance(partnerId || undefined);
  const defaultFrom = balance < 0 ? 'owner' : 'partner';
  const partnerName = (S.partners||[]).find(p => String(p.id) === String(partnerId))?.name || 'Partner';
  const balanceStr = balance > 0
    ? `${esc(partnerName)} owes you ${fmtRs(Math.abs(balance))}`
    : balance < 0
    ? `You owe ${esc(partnerName)} ${fmtRs(Math.abs(balance))}`
    : 'No outstanding balance';
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Settlement' : 'Record Settlement Payment';
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--bll);border-radius:8px;padding:9px 12px;margin-bottom:12px;font-size:13px;color:var(--bl)">
      Current balance: <b>${balanceStr}</b>
    </div>
    <div class="fg"><label class="fl">Partner account</label><select class="fsel" id="sett-partner" onchange="updateSettlementAllocationPreview()">${(S.partners||[]).length>1?`<option value="" ${partnerId?'':'selected'} disabled>Choose the partner this payment belongs to</option>`:''}${(S.partners||[]).map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(partnerId)?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div>
    <div class="fg"><label class="fl">Who paid?</label>
      <select class="fsel" id="sett-from" onchange="updateSettlementAllocationPreview()">
        <option value="partner" ${(s?.from||defaultFrom)==='partner'?'selected':''}>🤝 ${esc(partnerName)} paid you</option>
        <option value="owner" ${(s?.from||defaultFrom)==='owner'?'selected':''}>🧑 You paid ${esc(partnerName)}</option>
      </select>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Amount (${esc(afmCurrencyLabel())})</label><input class="fi" type="number" id="sett-amount" value="${s?.amount||''}" placeholder="${Math.abs(balance)||'0'}" oninput="updateSettlementAllocationPreview()"></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="sett-date" value="${s?.date||todayStr()}"></div>
    </div>
    <div id="sett-allocation-preview" style="background:var(--g1);border-radius:8px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:var(--g7)"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="sett-note" value="${esc(s?.note||'')}" placeholder="Cash / Transfer / Partial..."></div>
    <button class="btn-p mt8" onclick="saveSettlement()">💾 ${id?'Update':'Save Payment'}</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  updateSettlementAllocationPreview();
}

function updateSettlementAllocationPreview() {
  const el = document.getElementById('sett-allocation-preview');
  if(!el) return;
  const partnerSelect = document.getElementById('sett-partner');
  const partnerId = partnerSelect ? partnerSelect.value : (_settlePartnerId || afmPrimaryPartnerId());
  if(!partnerId && (S.partners||[]).length > 1) { el.textContent = 'Choose which partner this payment belongs to before allocating it.'; return; }
  const from = document.getElementById('sett-from')?.value || 'partner';
  const amount = Math.max(0, Number(document.getElementById('sett-amount')?.value) || 0);
  const open = afmSettlementItemsForPartner(partnerId, _editSettId).filter(r => r.settlementFrom === from && r.remainingAmount > 0.005);
  const plan = afmPlanSettlementAllocations(partnerId, from, amount, _editSettId);
  const allocated = plan.allocations.reduce((sum, a) => sum + a.amount, 0);
  el.textContent = `${open.length} open item(s). This payment will apply ${fmtRs(allocated)} from oldest first${plan.unallocatedAmount ? `; ${fmtRs(plan.unallocatedAmount)} will remain unallocated` : ''}. Partial payments are supported.`;
}

function saveSettlement() {
  const amount = afmValidAmount(document.getElementById('sett-amount').value);
  if(!amount) { toast('⚠️ Enter an amount above zero'); return; }
  const selectedPartner = document.getElementById('sett-partner')?.value || '';
  const partnerId = selectedPartner || ((S.partners||[]).length === 1 ? afmPrimaryPartnerId() : '');
  if(!partnerId && (S.partners||[]).length > 1) { toast('⚠️ Choose the partner for this payment'); return; }
  const from = document.getElementById('sett-from').value;
  const planned = afmPlanSettlementAllocations(partnerId, from, amount, _editSettId);
  const rec = {
    id: _editSettId || uid(),
    partnerId,
    from,
    amount,
    date: document.getElementById('sett-date').value || todayStr(),
    note: document.getElementById('sett-note').value.trim(),
    allocations: planned.allocations,
    unallocatedAmount: planned.unallocatedAmount,
  };
  if(!S.settlements) S.settlements = [];
  if(_editSettId) S.settlements = S.settlements.map(x=>x.id===_editSettId?rec:x);
  else S.settlements.push(rec);
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  toast(`✅ Payment recorded · ${planned.allocations.length} item(s) allocated`); _editSettId = null;
}

function deleteSettlement(id) {
  if(!confirm('Delete this settlement record?')) return;
  S.settlements = (S.settlements||[]).filter(x=>x.id!==id);
  save(); renderSettlementPage(); renderDash(); toast('Deleted');
}

// ================================================================
// YIELD DISTRIBUTION
// ================================================================
let _hdBpCount = 0;

function openHarvestDistModal() {
  _hdBpCount = 0;
  const partnerName = afmPartnerLabel();
  const today = todayStr();
  const cropOpts = S.crops.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  const fieldOpts = S.fields.map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');
  document.getElementById('generic-modal-title').textContent = '🌾 Log Yield Distribution';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="hd-crop" onchange="hdCalcShares()">${cropOpts}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="hd-date" value="${today}"></div>
    </div>
    <div class="fg"><label class="fl">Field(s)</label><select class="fsel" id="hd-fields" multiple style="height:72px" onchange="hdCalcShares()">${fieldOpts}</select></div>
    <button class="btn-s" style="width:100%;margin:0 0 6px" onclick="hdPrefillFromRegister()">⬇ Fill from Harvest Register</button>
    <div style="background:var(--gp);border-radius:9px;padding:12px;margin:10px 0 4px">
      <div style="font-weight:700;font-size:13px;color:var(--gm);margin-bottom:8px">📦 Main Yield</div>
      <div class="frow">
        <div class="fg"><label class="fl">Total Yield</label><input class="fi" type="number" id="hd-total" placeholder="0" oninput="hdCalcShares()"></div>
        <div class="fg"><label class="fl">Unit</label><select class="fsel" id="hd-unit"><option>Maund</option><option>Kg</option><option>Bag</option></select></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">🧑 You take</label><input class="fi" type="number" id="hd-owner" placeholder="0" oninput="hdCalcShares()"></div>
        <div class="fg"><label class="fl">🤝 ${esc(partnerName)} takes</label><input class="fi" type="number" id="hd-partner" placeholder="0" oninput="hdCalcShares()"></div>
      </div>
      <div id="hd-share-info" style="font-size:12px;color:var(--g4);margin-top:3px"></div>
      <div class="frow" style="margin-top:8px">
        <div class="fg"><label class="fl">Agreed Rate (Rs/unit)</label><input class="fi" type="number" id="hd-price" placeholder="0" oninput="hdCalcShares()"></div>
        <div class="fg" style="display:flex;align-items:flex-end;padding-bottom:4px"><label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12px"><input type="checkbox" id="hd-disputed" style="width:16px;height:16px" onchange="hdCalcShares()"> Price disputed?</label></div>
      </div>
      <div id="hd-balance-preview" style="font-size:12px;margin-top:6px;padding:7px 10px;border-radius:7px;display:none"></div>
    </div>
    <div style="font-weight:700;font-size:13px;color:var(--g5);margin:8px 0 4px">🌿 By-products (straw / husk / stalks)</div>
    <div id="hd-bp-list"></div>
    <button class="btn-s" style="width:100%;margin-bottom:10px" onclick="hdAddByproduct()">+ Add By-product</button>
    <div class="fg" style="margin-bottom:4px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer">
        <input type="checkbox" id="hd-offset" checked style="width:18px;height:18px;accent-color:var(--gm)">
        <span style="font-size:13px">Include in partner balance calculation</span>
      </label>
    </div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="hd-notes" placeholder="Any disagreement, arrangement..."></div>
    <button class="btn-p mt8" onclick="saveHarvestDist()">💾 Save Distribution</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function hdCalcShares() {
  const total = parseFloat(document.getElementById('hd-total')?.value)||0;
  const ownerT = parseFloat(document.getElementById('hd-owner')?.value)||0;
  const partnerT = parseFloat(document.getElementById('hd-partner')?.value)||0;
  const price = parseFloat(document.getElementById('hd-price')?.value)||0;
  const disputed = document.getElementById('hd-disputed')?.checked;
  const unit = document.getElementById('hd-unit')?.value||'Maund';
  const partnerName = afmPartnerLabel();
  const fieldIds = [...(document.getElementById('hd-fields')?.selectedOptions || [])].map(o => o.value);
  const fields = fieldIds.map(id => S.fields.find(f => String(f.id) === String(id))?.name).filter(Boolean);
  const cropId = document.getElementById('hd-crop')?.value || '';
  const crop = S.crops.find(c => String(c.id) === String(cropId))?.name || '';
  const date = document.getElementById('hd-date')?.value || todayStr();
  const cycle = findCycleForActivity({fieldIds, fields, cropId, crop, date});
  const ownerPct = arrangementOwnerPct(cycle?.id, fields, crop, date);
  const infoEl = document.getElementById('hd-share-info');
  const prevEl = document.getElementById('hd-balance-preview');
  if(infoEl && total > 0) {
    const sum = ownerT + partnerT;
    const diff = +(total - sum).toFixed(2);
    infoEl.textContent = diff === 0 ? '✅ Accounts for full yield' : diff > 0 ? `⚠️ ${diff} ${unit} unaccounted` : `⚠️ ${Math.abs(diff)} ${unit} over-allocated`;
  }
  if(prevEl && price > 0 && total > 0 && !disputed) {
    const pEnt = total * (100-ownerPct) / 100;
    const pExcess = partnerT - pEnt;
    const impact = Math.round(pExcess * price);
    prevEl.style.display = 'block';
    if(Math.abs(impact) < 1) {
      prevEl.style.background = 'var(--gp)'; prevEl.style.color = 'var(--gm)';
      prevEl.textContent = '✅ Equal shares — no balance impact';
    } else if(impact > 0) {
      prevEl.style.background = 'var(--bll)'; prevEl.style.color = 'var(--bl)';
      prevEl.textContent = `→ ${partnerName} took ${(pExcess).toFixed(1)} extra ${unit} → owes you ${fmtRs(impact)}`;
    } else {
      prevEl.style.background = 'var(--rl)'; prevEl.style.color = 'var(--rd)';
      prevEl.textContent = `→ You took ${(-pExcess).toFixed(1)} extra ${unit} → you owe ${partnerName} ${fmtRs(Math.abs(impact))}`;
    }
  } else if(prevEl) { prevEl.style.display = 'none'; }
}

function hdAddByproduct() {
  _hdBpCount++;
  const i = _hdBpCount;
  const partnerName = afmPartnerLabel();
  const div = document.createElement('div');
  div.id = `hd-bp-${i}`;
  div.style.cssText = 'background:var(--g1);border-radius:9px;padding:10px;margin-bottom:8px;position:relative';
  div.innerHTML = `
    <button onclick="document.getElementById('hd-bp-${i}').remove()" style="position:absolute;top:6px;right:8px;background:none;border:none;color:var(--rd);font-size:16px;cursor:pointer">✕</button>
    <div class="frow">
      <div class="fg"><label class="fl">By-product</label><input class="fi" id="hd-bp-name-${i}" placeholder="Wheat Straw / Mung Husk..."></div>
      <div class="fg"><label class="fl">Unit</label><select class="fsel" id="hd-bp-unit-${i}"><option>Trolley</option><option>Bundle</option><option>Maund</option><option>Kg</option><option>Bag</option></select></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Total</label><input class="fi" type="number" id="hd-bp-total-${i}" placeholder="0"></div>
      <div class="fg"><label class="fl">🧑 You take</label><input class="fi" type="number" id="hd-bp-owner-${i}" placeholder="0"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">🤝 ${esc(partnerName)} takes</label><input class="fi" type="number" id="hd-bp-partner-${i}" placeholder="0"></div>
      <div class="fg"><label class="fl">Rate (Rs/unit)</label><input class="fi" type="number" id="hd-bp-price-${i}" placeholder="0 if given free"></div>
    </div>
    <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12px;margin-top:4px"><input type="checkbox" id="hd-bp-disputed-${i}" style="width:15px;height:15px"> Rate disputed?</label>`;
  document.getElementById('hd-bp-list').appendChild(div);
}

function saveHarvestDist() {
  const total = parseFloat(document.getElementById('hd-total').value)||0;
  if(!total) { toast('⚠️ Enter total yield'); return; }
  const fieldIds = Array.from(document.getElementById('hd-fields').selectedOptions).map(o=>o.value);
  const fields = fieldIds.map(id => S.fields.find(f => String(f.id) === String(id))?.name).filter(Boolean);
  const cropId = document.getElementById('hd-crop').value || '';
  const crop = S.crops.find(c => String(c.id) === String(cropId))?.name || '';
  const date = document.getElementById('hd-date').value||todayStr();
  const cycle = findCycleForActivity({fieldIds, fields, cropId, crop, date});
  // Collect byproducts
  const byproducts = [];
  for(let i=1; i<=_hdBpCount; i++) {
    const nameEl = document.getElementById(`hd-bp-name-${i}`);
    if(!nameEl) continue;
    byproducts.push({
      id: uid(),
      name: nameEl.value.trim()||'By-product',
      unit: document.getElementById(`hd-bp-unit-${i}`)?.value||'Bundle',
      total: parseFloat(document.getElementById(`hd-bp-total-${i}`)?.value)||0,
      ownerTakes: parseFloat(document.getElementById(`hd-bp-owner-${i}`)?.value)||0,
      partnerTakes: parseFloat(document.getElementById(`hd-bp-partner-${i}`)?.value)||0,
      agreedPrice: parseFloat(document.getElementById(`hd-bp-price-${i}`)?.value)||0,
      priceDisputed: document.getElementById(`hd-bp-disputed-${i}`)?.checked||false,
    });
  }
  const rec = {
    id: uid(),
    date,
    cropId,
    crop,
    fieldIds,
    fields,
    cycleId:cycle?.id || '',
    ownerPct: arrangementOwnerPct(cycle?.id, fields, crop, date),
    mainYield: {
      total,
      unit: document.getElementById('hd-unit').value,
      ownerTakes: parseFloat(document.getElementById('hd-owner').value)||0,
      partnerTakes: parseFloat(document.getElementById('hd-partner').value)||0,
      agreedPrice: parseFloat(document.getElementById('hd-price').value)||0,
      priceDisputed: document.getElementById('hd-disputed').checked,
    },
    byproducts,
    offsetBalance: document.getElementById('hd-offset').checked,
    notes: document.getElementById('hd-notes').value.trim(),
  };
  if(!S.harvestDist) S.harvestDist=[];
  S.harvestDist.push(rec);
  save(); closeGenericModal(); renderSettlementPage(); renderDash();
  toast('✅ Yield distribution saved');
}

function deleteHarvestDist(id) {
  if(!confirm('Delete this yield distribution?')) return;
  S.harvestDist = (S.harvestDist||[]).filter(x=>x.id!==id);
  save(); renderSettlementPage(); renderDash(); toast('Deleted');
}

// ================================================================
// HARVEST REGISTER - crop-neutral work, picker, sack and movement log
// ================================================================
let _editHarvestLogId = null;

const HARVEST_MODES = [
  'Sack / bag movement',
  'Picking / team weight',
  'Cutting / weighing',
  'Transport load',
  'Storage receipt',
  'Sale dispatch',
  'Other'
];
const HARVEST_UNITS = ['kg','maund','sac','bag','load','trolley','acre','day'];

function harvestDefaultMode(crop) {
  const c = String(crop||'').toLowerCase();
  if(c.includes('cotton')) return 'Picking / team weight';
  if(c.includes('maize')) return 'Cutting / weighing';
  if(c.includes('onion')) return 'Sack / bag movement';
  if(c.includes('wheat') || c.includes('rice') || c.includes('mung') || c.includes('mustard') || c.includes('canola') || c.includes('sesame') || c.includes('sunflower')) return 'Sack / bag movement';
  return 'Picking / team weight';
}

function harvestSacRange(log) {
  const prefix = String(log?.sacPrefix||'').trim().toUpperCase();
  const start = parseInt(log?.sacFrom, 10);
  const end = parseInt(log?.sacTo, 10);
  if(!prefix || !Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return {prefix, start, end};
}

function harvestSacCount(log) {
  const explicit = parseFloat(log?.sacCount);
  if(explicit > 0) return explicit;
  const r = harvestSacRange(log);
  return r ? (r.end - r.start + 1) : 0;
}

function harvestTotalKg(log) {
  const explicit = parseFloat(log?.totalWeightKg);
  if(explicit > 0) return explicit;
  const sacs = harvestSacCount(log);
  const avg = parseFloat(log?.avgWeightKg) || 0;
  if(sacs > 0 && avg > 0) return sacs * avg;
  const qty = parseFloat(log?.quantity) || 0;
  const unit = String(log?.unit||'').toLowerCase();
  if(unit === 'kg') return qty;
  if(unit === 'maund') return qty * 40;
  return 0;
}

function harvestMaund(log) {
  return harvestTotalKg(log) / 40;
}

function harvestLaborCost(log) {
  const explicit = parseFloat(log?.laborCost);
  if(explicit > 0) return explicit;
  return (parseFloat(log?.quantity)||0) * (parseFloat(log?.rate)||0);
}

function harvestRangeOverlaps(a, b) {
  return a && b && a.prefix === b.prefix && a.start <= b.end && b.start <= a.end;
}

function findHarvestSacDuplicate(log) {
  const range = harvestSacRange(log);
  if(!range) return null;
  const fields = new Set(log.fields||[]);
  return (S.harvestLogs||[]).find(x => {
    if(x.id === log.id) return false;
    if((x.crop||'') !== (log.crop||'')) return false;
    const xr = harvestSacRange(x);
    if(!harvestRangeOverlaps(range, xr)) return false;
    const xFields = x.fields||[];
    return !fields.size || !xFields.length || xFields.some(f => fields.has(f));
  });
}

function harvestLedgerNote(log) {
  const bits = [`Harvest Register: ${log.mode}`];
  if(log.team) bits.push(log.team);
  if(log.quantity) bits.push(`${log.quantity} ${log.unit||''}`.trim());
  if(log.rate) bits.push(`@ ${fmtRs(log.rate)}/${log.unit||'unit'}`);
  const sacs = harvestSacCount(log);
  const range = harvestSacRange(log);
  if(sacs) bits.push(`${sacs} sacks${range?` ${range.prefix}-${String(range.start).padStart(3,'0')} to ${range.prefix}-${String(range.end).padStart(3,'0')}`:''}`);
  if(log.destination) bits.push(`to ${log.destination}`);
  if(log.slipNo) bits.push(`ref ${log.slipNo}`);
  if(log.note) bits.push(log.note);
  return bits.filter(Boolean).join(' - ');
}

function renderHarvestRegister() {
  if(!S.harvestLogs) S.harvestLogs = [];
  const listEl = document.getElementById('hr-list');
  if(!listEl) return;

  const cropSel = document.getElementById('hr-crop-filter');
  const fieldSel = document.getElementById('hr-field-filter');
  const prevCrop = cropSel?.value || 'all';
  const prevField = fieldSel?.value || 'all';
  if(cropSel) {
    const crops = [...new Set([...(S.crops||[]).map(c=>c.name), ...(S.harvestLogs||[]).map(l=>l.crop).filter(Boolean)])].sort();
    cropSel.innerHTML = '<option value="all">All crops</option>' + crops.map(c=>`<option value="${esc(c)}">${esc(c)}</option>`).join('');
    cropSel.value = [...cropSel.options].some(o=>o.value===prevCrop) ? prevCrop : 'all';
  }
  if(fieldSel) {
    fieldSel.innerHTML = '<option value="all">All fields</option>' + (S.fields||[]).map(f=>`<option value="${esc(f.name)}">${esc(f.name)}</option>`).join('');
    fieldSel.value = [...fieldSel.options].some(o=>o.value===prevField) ? prevField : 'all';
  }

  const cropFilter = cropSel?.value || 'all';
  const fieldFilter = fieldSel?.value || 'all';
  let logs = [...(S.harvestLogs||[])];
  if(cropFilter !== 'all') logs = logs.filter(l=>l.crop===cropFilter);
  if(fieldFilter !== 'all') logs = logs.filter(l=>(l.fields||[]).includes(fieldFilter));
  logs.sort((a,b)=>(b.date||'').localeCompare(a.date||''));

  const summaryEl = document.getElementById('hr-summary');
  if(summaryEl) {
    const totalKg = logs.reduce((s,l)=>s+harvestTotalKg(l),0);
    const totalSacs = logs.reduce((s,l)=>s+harvestSacCount(l),0);
    const labor = logs.reduce((s,l)=>s+harvestLaborCost(l),0);
    const openMoves = logs.filter(l=>l.destination && !l.receivedBy).length;
    summaryEl.innerHTML = `
      <div class="hr-stat"><div class="hr-stat-val">${logs.length}</div><div class="hr-stat-lbl">Entries</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg/40*10)/10}</div><div class="hr-stat-lbl">Maund</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${totalSacs||0}</div><div class="hr-stat-lbl">Sacks</div></div>
      <div class="hr-stat ${openMoves?'hr-warn':''}"><div class="hr-stat-val">${openMoves}</div><div class="hr-stat-lbl">Open</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${fmtRs(labor).replace(afmCurrencyLabel()+' ','')}</div><div class="hr-stat-lbl">Labor Rs</div></div>`;
  }

  if(!logs.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:36px 16px;color:var(--g4)"><div style="font-size:36px">🌾</div><div style="font-size:14px;margin-top:8px">No harvest register entries yet.<br>Log daily picking, sacks, cutting, transport or storage movement.</div></div>';
    return;
  }

  listEl.innerHTML = logs.map(l => {
    const kg = harvestTotalKg(l);
    const mnd = kg ? Math.round(kg/40*10)/10 : 0;
    const sacs = harvestSacCount(l);
    const range = harvestSacRange(l);
    const rangeText = range ? `${range.prefix}-${String(range.start).padStart(3,'0')} to ${range.prefix}-${String(range.end).padStart(3,'0')}` : '';
    const labor = harvestLaborCost(l);
    const moveText = [l.sourceLocation||'Field', l.destination].filter(Boolean).join(' → ');
    const handoff = [l.carriedBy?`Taken by ${l.carriedBy}`:'', l.receivedBy?`Received by ${l.receivedBy}`:''].filter(Boolean).join(' · ');
    const openBadge = l.destination && !l.receivedBy ? '<span class="hr-badge hr-badge-warn">Not received</span>' : '';
    const ledgerBadge = l.ledgerActivityId ? '<span class="hr-badge hr-badge-ledger">Ledger</span>' : '';
    return `<div class="hr-card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:800;color:var(--g7)">${esc(l.crop||'Harvest')} <span style="font-weight:600;color:var(--g4)">· ${fmtDate(l.date)}</span></div>
          <div style="font-size:11px;color:var(--g4);margin-top:2px">${esc((l.fields||[]).join(', '))}</div>
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">${openBadge}${ledgerBadge}</div>
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:7px">
        <span class="hr-badge">${esc(l.mode||'Harvest')}</span>
        ${l.team?`<span class="hr-badge">${esc(l.team)}</span>`:''}
        ${kg?`<span class="hr-badge hr-badge-kg">${Math.round(kg).toLocaleString()} kg · ${mnd} mnd</span>`:''}
        ${sacs?`<span class="hr-badge hr-badge-sac">${sacs} sacks${rangeText?' · '+esc(rangeText):''}</span>`:''}
        ${labor?`<span class="hr-badge hr-badge-cost">${fmtRs(labor)}</span>`:''}
      </div>
      ${(moveText||handoff||l.vehicle||l.slipNo)?`<div style="font-size:11px;color:var(--g7);background:var(--g1);border-radius:7px;padding:7px 9px;margin-top:7px;line-height:1.5">${moveText?`<b>${esc(moveText)}</b>`:''}${handoff?`<br>${esc(handoff)}`:''}${l.vehicle?`<br>Vehicle: ${esc(l.vehicle)}`:''}${l.slipNo?` · Ref: ${esc(l.slipNo)}`:''}</div>`:''}
      ${l.note?`<div style="font-size:11px;color:var(--g4);margin-top:5px">${esc(l.note)}</div>`:''}
      <div style="display:flex;gap:6px;margin-top:8px">
        <button class="edit-btn" onclick="openHarvestLogModal('${l.id}')">Edit</button>
        <button class="del-btn" onclick="deleteHarvestLog('${l.id}')">Del</button>
      </div>
    </div>`;
  }).join('');
}

function openHarvestLogModal(id) {
  _editHarvestLogId = id || null;
  const l = id ? (S.harvestLogs||[]).find(x=>x.id===id) : null;
  const today = todayStr();
  const cropDefault = l?.crop || (S.crops?.[0]?.name || 'Cotton');
  const modeDefault = l?.mode || harvestDefaultMode(cropDefault);
  const cropOpts = (S.crops||[]).map(c=>`<option value="${esc(c.name)}" ${cropDefault===c.name?'selected':''}>${esc(c.name)}</option>`).join('');
  const fieldOpts = (S.fields||[]).map(f=>`<option value="${esc(f.name)}" ${(l?.fields||[]).includes(f.name)?'selected':''}>${esc(f.name)}</option>`).join('');
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Harvest Register' : 'Log Harvest Work';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="hr-crop" onchange="hrApplyCropPreset()">${cropOpts}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="hr-date" value="${l?.date||today}"></div>
    </div>
    <div class="fg"><label class="fl">Field(s)</label><select class="fsel" id="hr-fields" multiple style="height:76px">${fieldOpts}</select></div>
    <div class="frow">
      <div class="fg"><label class="fl">Work / Movement Type</label><select class="fsel" id="hr-mode" onchange="this.dataset.touched='1'">${HARVEST_MODES.map(m=>`<option ${modeDefault===m?'selected':''}>${m}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl">Team / Picker / Contractor</label><input class="fi" id="hr-team" value="${esc(l?.team||'')}" placeholder="e.g. Ashraf team"></div>
    </div>
    <div style="background:var(--gp);border-radius:9px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:800;color:var(--gm);margin-bottom:7px">Labor quantity and payable</div>
      <div class="frow">
        <div class="fg"><label class="fl">Quantity for labor</label><input class="fi" type="number" id="hr-qty" value="${l?.quantity||''}" placeholder="e.g. 520"></div>
        <div class="fg"><label class="fl">Unit</label><select class="fsel" id="hr-unit">${HARVEST_UNITS.map(u=>`<option ${((l?.unit)||'kg')===u?'selected':''}>${u}</option>`).join('')}</select></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Rate (Rs/unit)</label><input class="fi" type="number" id="hr-rate" value="${l?.rate||''}" placeholder="e.g. 12"></div>
        <div class="fg"><label class="fl">Labor Cost Override</label><input class="fi" type="number" id="hr-labor-cost" value="${l?.laborCost||''}" placeholder="auto"></div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px;color:var(--gm)"><input type="checkbox" id="hr-ledger" ${l?.ledgerActivityId?'checked':''} style="width:17px;height:17px;accent-color:var(--gm)"> Add/update labor cost in Ledger</label>
    </div>
    <div style="background:var(--g1);border-radius:9px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:800;color:var(--g7);margin-bottom:7px">Sack / weight register</div>
      <div class="frow">
        <div class="fg"><label class="fl">Sack Prefix</label><input class="fi" id="hr-sac-prefix" value="${esc(l?.sacPrefix||'')}" placeholder="e.g. WH"></div>
        <div class="fg"><label class="fl">Sack Count</label><input class="fi" type="number" id="hr-sac-count" value="${l?.sacCount||''}" placeholder="auto from range"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">From #</label><input class="fi" type="number" id="hr-sac-from" value="${l?.sacFrom||''}" placeholder="1"></div>
        <div class="fg"><label class="fl">To #</label><input class="fi" type="number" id="hr-sac-to" value="${l?.sacTo||''}" placeholder="25"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Avg kg / sack</label><input class="fi" type="number" id="hr-avg-kg" value="${l?.avgWeightKg||''}" placeholder="50"></div>
        <div class="fg"><label class="fl">Total weight kg</label><input class="fi" type="number" id="hr-total-kg" value="${l?.totalWeightKg||''}" placeholder="weighbridge / scale"></div>
      </div>
    </div>
    <div style="background:var(--bll);border-radius:9px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:800;color:var(--bl);margin-bottom:7px">Movement and handover</div>
      <div class="frow">
        <div class="fg"><label class="fl">From</label><input class="fi" id="hr-source" value="${esc(l?.sourceLocation||'Field')}" placeholder="Field / dera / store"></div>
        <div class="fg"><label class="fl">Destination</label><input class="fi" id="hr-destination" value="${esc(l?.destination||'')}" placeholder="Mandi / store / partner"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Taken / Carried By</label><input class="fi" id="hr-carried" value="${esc(l?.carriedBy||'')}" placeholder="Partner / driver / team"></div>
        <div class="fg"><label class="fl">Received By</label><input class="fi" id="hr-received" value="${esc(l?.receivedBy||'')}" placeholder="Who confirmed receipt"></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Vehicle</label><input class="fi" id="hr-vehicle" value="${esc(l?.vehicle||'')}" placeholder="tractor / loader / plate"></div>
        <div class="fg"><label class="fl">Slip / Ref #</label><input class="fi" id="hr-slip" value="${esc(l?.slipNo||'')}" placeholder="scale slip / gate pass"></div>
      </div>
    </div>
    <div class="fg"><label class="fl">Notes / promise / dispute</label><input class="fi" id="hr-note" value="${esc(l?.note||'')}" placeholder="e.g. Partner took 12 sacks, receipt pending"></div>
    <button class="btn-p mt8" onclick="saveHarvestLog()">Save Harvest Log</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function hrApplyCropPreset() {
  const mode = document.getElementById('hr-mode');
  if(!mode || mode.dataset.touched === '1') return;
  mode.value = harvestDefaultMode(document.getElementById('hr-crop')?.value || '');
}

function saveHarvestLog() {
  const prev = _editHarvestLogId ? (S.harvestLogs||[]).find(x=>x.id===_editHarvestLogId) : null;
  const fields = Array.from(document.getElementById('hr-fields').selectedOptions).map(o=>o.value);
  if(!fields.length) { toast('Select at least one field'); return; }
  const rec = {
    id: _editHarvestLogId || uid(),
    date: document.getElementById('hr-date').value || todayStr(),
    crop: document.getElementById('hr-crop').value,
    fields,
    mode: document.getElementById('hr-mode').value,
    team: document.getElementById('hr-team').value.trim(),
    quantity: parseFloat(document.getElementById('hr-qty').value)||0,
    unit: document.getElementById('hr-unit').value,
    rate: parseFloat(document.getElementById('hr-rate').value)||0,
    laborCost: parseFloat(document.getElementById('hr-labor-cost').value)||0,
    sacPrefix: document.getElementById('hr-sac-prefix').value.trim().toUpperCase(),
    sacFrom: document.getElementById('hr-sac-from').value,
    sacTo: document.getElementById('hr-sac-to').value,
    sacCount: parseFloat(document.getElementById('hr-sac-count').value)||0,
    avgWeightKg: parseFloat(document.getElementById('hr-avg-kg').value)||0,
    totalWeightKg: parseFloat(document.getElementById('hr-total-kg').value)||0,
    sourceLocation: document.getElementById('hr-source').value.trim(),
    destination: document.getElementById('hr-destination').value.trim(),
    carriedBy: document.getElementById('hr-carried').value.trim(),
    receivedBy: document.getElementById('hr-received').value.trim(),
    vehicle: document.getElementById('hr-vehicle').value.trim(),
    slipNo: document.getElementById('hr-slip').value.trim(),
    note: document.getElementById('hr-note').value.trim(),
    ledgerActivityId: prev?.ledgerActivityId || '',
    createdAt: prev?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const dup = findHarvestSacDuplicate(rec);
  if(dup) { toast('Duplicate sack range overlaps an existing harvest log'); return; }

  const addLedger = document.getElementById('hr-ledger').checked;
  const laborCost = harvestLaborCost(rec);
  if(addLedger && laborCost > 0) {
    const ledgerId = rec.ledgerActivityId || uid();
    const actType = rec.mode === 'Transport load' ? 'Expense' : 'Labor (Shared)';
    const act = {
      id: ledgerId,
      type: actType,
      fields: rec.fields,
      crop: rec.crop,
      amount: Math.round(laborCost),
      unit: 'money', isMoney: true,
      date: rec.date,
      note: harvestLedgerNote(rec),
      ownerPct: 50,
      partnerPct: 50,
      laborPartnerOnly: false,
      laborOwnerOnly: false,
      paidBy: 'owner',
      source: 'harvestLog',
      sourceId: rec.id,
    };
    const exists = (S.activities||[]).some(a=>a.id===ledgerId);
    if(exists) S.activities = S.activities.map(a=>a.id===ledgerId?act:a);
    else S.activities.unshift(act);
    rec.ledgerActivityId = ledgerId;
  }

  if(!S.harvestLogs) S.harvestLogs = [];
  if(_editHarvestLogId) S.harvestLogs = S.harvestLogs.map(x=>x.id===_editHarvestLogId?rec:x);
  else S.harvestLogs.unshift(rec);
  save(); closeGenericModal(); renderHarvestRegister(); renderDashIfActive(); renderLedgerDerivedViewsIfActive();
  toast(_editHarvestLogId?'Harvest log updated':'Harvest log saved');
  _editHarvestLogId = null;
}

function deleteHarvestLog(id) {
  if(!confirm('Delete this harvest register entry? Linked ledger costs are left untouched.')) return;
  S.harvestLogs = (S.harvestLogs||[]).filter(x=>x.id!==id);
  save(); renderHarvestRegister(); renderDashIfActive(); toast('Harvest log deleted');
}

function copyHarvestRegisterSummary() {
  const logs = (S.harvestLogs||[]).slice().sort((a,b)=>(b.date||'').localeCompare(a.date||'')).slice(0, 40);
  if(!logs.length) { toast('No harvest logs to copy'); return; }
  let text = `Harvest Register - ${S.season||''}\n\n`;
  logs.forEach(l => {
    const kg = harvestTotalKg(l);
    const sacs = harvestSacCount(l);
    const move = [l.sourceLocation||'Field', l.destination].filter(Boolean).join(' -> ');
    text += `${fmtDate(l.date)} | ${l.crop} | ${(l.fields||[]).join(', ')}\n`;
    text += `${l.mode}${l.team?' | '+l.team:''}${kg?' | '+Math.round(kg)+' kg ('+(Math.round(kg/40*10)/10)+' mnd)':''}${sacs?' | '+sacs+' sacks':''}\n`;
    if(move) text += `Movement: ${move}\n`;
    if(l.carriedBy || l.receivedBy) text += `Taken by: ${l.carriedBy||'-'} | Received by: ${l.receivedBy||'-'}\n`;
    if(l.note) text += `Note: ${l.note}\n`;
    text += '\n';
  });
  if(navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(()=>toast('Harvest summary copied')).catch(()=>fbCopy(text));
  else fbCopy(text);
}

// ================================================================
// HARVEST ANALYTICS TAB
// ================================================================
function renderHarvestAnalytics() {
  const el = document.getElementById('hr-analytics-body');
  if(!el) return;

  // Single source of truth: Harvest entries in the activity ledger (sac register, cotton picking and manual entries).
  // Legacy "Other Logs" are movement/labour records (transport, storage...) and would double-count the same grain, so they are not yield.
  const yieldActs = (S.activities||[]).filter(a => a.type === 'Harvest' && a.unit === 'Maund' && Number(a.amount) > 0);
  const allLogs = yieldActs;

  if(!yieldActs.length) {
    el.innerHTML = '<div style="text-align:center;padding:36px 16px;color:var(--g4)"><div style="font-size:36px">📊</div><div style="font-size:13px;margin-top:8px">Log harvest entries first to see analytics.</div></div>';
    return;
  }

  const byCrop = {};
  const byField = {};
  yieldActs.forEach(a => {
    const mnd = Number(a.amount) || 0;
    const crop = a.crop || 'Unknown';
    byCrop[crop] = (byCrop[crop]||0) + mnd;
    const fns = a.fields || [];
    const acresList = fns.map(fn => (S.fields.find(x => x.name === fn) || {}).acres || 0);
    const totAcres = acresList.reduce((t, v) => t + v, 0);
    fns.forEach((fn, i) => {
      const w = totAcres > 0 ? acresList[i] / totAcres : 1 / fns.length;   // multi-field entries are split by acreage
      if(!byField[fn]) byField[fn] = {};
      byField[fn][crop] = (byField[fn][crop]||0) + mnd * w;
    });
  });

  // Cycle target vs actual: uses the same cycle link as the ledger (no date-window guessing)
  const cycleRows = (S.cycles||[]).map(c => {
    const target = parseFloat(c.targetYield)||0;
    const actual = Math.round(yieldActs.filter(a => activityBelongsToCycle(a, c)).reduce((t, a) => t + (Number(a.amount)||0), 0) * 10) / 10;
    const pct = target>0 && actual>0 ? Math.round((actual-target)/target*100) : null;
    const acres = (c.fields||[]).reduce((t,fn)=>{const f=S.fields.find(x=>x.name===fn);return t+(f?f.acres:0);},0);
    return { c, target, actual, pct, acres, yieldPerAcre: acres>0?Math.round(actual/acres*10)/10:0 };
  }).filter(r => r.target>0 || r.actual>0);

  const fieldRows = Object.entries(byField).map(([fn, crops]) => {
    const f = S.fields.find(x=>x.name===fn);
    const acres = f?.acres || 0;
    const totalMnd = Object.values(crops).reduce((t,v)=>t+v,0);
    const mndPerAcre = acres>0 ? Math.round(totalMnd/acres*10)/10 : 0;
    return { fn, crops, totalMnd: Math.round(totalMnd*10)/10, acres, mndPerAcre };
  }).sort((x,y)=>y.totalMnd-x.totalMnd);

  const cropEntries = Object.entries(byCrop).sort((a,b)=>b[1]-a[1]);
  const grandMnd = cropEntries.reduce((s,[,v])=>s+v,0);

  el.innerHTML = `
    <!-- Grand Total Banner -->
    <div style="background:var(--gp);border-radius:12px;padding:14px 16px;margin-bottom:14px;display:flex;gap:20px;flex-wrap:wrap">
      <div><div style="font-size:22px;font-weight:800;color:var(--gm)">${Math.round(grandMnd*10)/10}</div><div style="font-size:11px;color:var(--gm);font-weight:600">Total Maund</div></div>
      <div><div style="font-size:22px;font-weight:800;color:var(--gm)">${Math.round(grandMnd*40).toLocaleString()}</div><div style="font-size:11px;color:var(--gm);font-weight:600">Kg</div></div>
      <div><div style="font-size:22px;font-weight:800;color:var(--gm)">${Object.keys(byCrop).length}</div><div style="font-size:11px;color:var(--gm);font-weight:600">Crops</div></div>
      <div><div style="font-size:22px;font-weight:800;color:var(--gm)">${allLogs.length}</div><div style="font-size:11px;color:var(--gm);font-weight:600">Yield Entries</div></div>
    </div>

    <!-- Yield by Crop -->
    <div style="font-size:13px;font-weight:700;color:var(--g7);margin-bottom:8px">🌾 Yield by Crop</div>
    <div style="border:1px solid var(--g2);border-radius:10px;overflow:hidden;margin-bottom:14px">
      ${cropEntries.map(([crop,mnd],i)=>{
        const pct = grandMnd>0?Math.round(mnd/grandMnd*100):0;
        return `<div style="padding:9px 12px;${i>0?'border-top:1px solid var(--g1)':''}">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
            <div style="font-size:12px;font-weight:700;color:var(--g7)">${esc(crop)}</div>
            <div style="font-size:12px;font-weight:700;color:var(--gm)">${Math.round(mnd*10)/10} Mnd <span style="font-size:10px;color:var(--g4);font-weight:400">(${Math.round(mnd*40).toLocaleString()} kg)</span></div>
          </div>
          <div style="height:5px;background:var(--g1);border-radius:3px"><div style="height:5px;background:var(--gm);border-radius:3px;width:${pct}%"></div></div>
        </div>`;
      }).join('')}
    </div>

    <!-- Per-field yield -->
    ${fieldRows.length ? `
    <div style="font-size:13px;font-weight:700;color:var(--g7);margin-bottom:8px">📍 Yield by Field</div>
    <div style="border:1px solid var(--g2);border-radius:10px;overflow:hidden;margin-bottom:14px">
      <table style="width:100%;border-collapse:collapse;font-size:11px">
        <thead><tr style="background:var(--g1)">
          <th style="padding:6px 10px;text-align:left;font-size:10px;color:var(--g4)">Field</th>
          <th style="padding:6px 6px;text-align:right;font-size:10px;color:var(--g4)">Acres</th>
          <th style="padding:6px 6px;text-align:right;font-size:10px;color:var(--g4)">Total Mnd</th>
          <th style="padding:6px 10px;text-align:right;font-size:10px;color:var(--g4)">Mnd/Acre</th>
        </tr></thead>
        <tbody>
          ${fieldRows.map(r=>`
            <tr style="border-top:1px solid var(--g1)">
              <td style="padding:8px 10px;font-weight:700;color:var(--g7)">${esc(r.fn)}<div style="font-size:9px;color:var(--g4);font-weight:400">${Object.keys(r.crops).join(', ')}</div></td>
              <td style="padding:8px 6px;text-align:right;color:var(--g4)">${r.acres}</td>
              <td style="padding:8px 6px;text-align:right;font-weight:700;color:var(--bl)">${r.totalMnd}</td>
              <td style="padding:8px 10px;text-align:right;color:var(--gm);font-weight:600">${r.mndPerAcre||'—'}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>` : ''}

    <!-- Cycle target vs actual -->
    ${cycleRows.length ? `
    <div style="font-size:13px;font-weight:700;color:var(--g7);margin-bottom:8px">🎯 Target vs Actual by Cycle</div>
    <div style="border:1px solid var(--g2);border-radius:10px;overflow:hidden;margin-bottom:14px">
      ${cycleRows.map((r,i)=>{
        const bar = r.target>0 ? Math.min(100,Math.round((r.actual||0)/r.target*100)) : 0;
        const colorBar = r.actual >= r.target ? 'var(--gm)' : (r.actual > r.target*0.8 ? 'var(--am)' : 'var(--rd)');
        const pctBadge = r.pct!==null ? `<span style="font-size:9px;padding:2px 5px;border-radius:8px;background:${r.pct>=0?'#e8f5e9':'#ffebee'};color:${r.pct>=0?'#2e7d32':'#c62828'};margin-left:6px">${r.pct>0?'+':''}${r.pct}%</span>` : '';
        return `<div style="padding:10px 12px;${i>0?'border-top:1px solid var(--g1)':''}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:5px">
            <div>
              <div style="font-size:12px;font-weight:700;color:var(--g7)">${r.c.emoji} ${esc(r.c.crop)}</div>
              <div style="font-size:10px;color:var(--g4)">${esc((r.c.fields||[]).join(', '))} · ${r.acres}ac</div>
            </div>
            <div style="text-align:right">
              <div style="font-size:13px;font-weight:800;color:${colorBar}">${r.actual} Mnd${pctBadge}</div>
              <div style="font-size:9px;color:var(--g4)">Target: ${r.target} Mnd · ${r.yieldPerAcre} Mnd/ac</div>
            </div>
          </div>
          ${r.target>0?`<div style="height:6px;background:var(--g1);border-radius:3px"><div style="height:6px;background:${colorBar};border-radius:3px;width:${bar}%;transition:width .4s"></div></div>`:''}
        </div>`;
      }).join('')}
    </div>` : ''}
  `;
}

const _legacyHarvestRegisterRenderer = renderHarvestRegister;
const _legacyHarvestRegisterSummary = copyHarvestRegisterSummary;
let harvestRegisterTab = 'sacs';
let _editSacHarvestId = null;
let _editCottonPickingId = null;

const SAC_ALLOCATIONS = ['Unassigned','Owner/Home','Partner','Store','Sale','Send Home Pending'];

function harvestEnsureStorage() {
  if(!S.harvestSacLogs) S.harvestSacLogs = [];
  if(!S.harvestSacSeq || typeof S.harvestSacSeq !== 'object') S.harvestSacSeq = {prefixA:'ABCD', prefixB:'ABCD', nextNo:1};
  S.harvestSacSeq.prefixA = cleanSacPart(S.harvestSacSeq.prefixA || 'ABCD', 'ABCD');
  S.harvestSacSeq.prefixB = cleanSacPart(S.harvestSacSeq.prefixB || 'ABCD', 'ABCD');
  S.harvestSacSeq.nextNo = Math.max(1, parseInt(S.harvestSacSeq.nextNo, 10) || 1);
  if(!S.cottonPickings) S.cottonPickings = [];
  if(!S.cottonPickerPayments) S.cottonPickerPayments = [];
}

function localDateStr(d) {
  d = d instanceof Date ? d : new Date(d);
  if(isNaN(d)) return '';
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
function todayStr() {
  return localDateStr(new Date());
}

function cleanSacPart(value, fallback) {
  const v = String(value || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  return v || fallback || '';
}

function validSacPart(value) {
  return /^[A-Z]{4}$/.test(String(value || ''));
}

function sacNoText(n) {
  return String(Math.max(1, parseInt(n, 10) || 1)).padStart(4, '0');
}

function sacCode(prefixA, prefixB, seqNo) {
  return `${prefixA}-${prefixB}-${sacNoText(seqNo)}`;
}

function kgToMaund(kg) {
  return (Number(kg) || 0) / 40;
}

function roundMaund(kg) {
  return Math.round(kgToMaund(kg) * 1000) / 1000;
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function argEnc(v) {
  return encodeURIComponent(String(v || ''));
}

function selectedValues(id) {
  const el = document.getElementById(id);
  return el ? Array.from(el.selectedOptions).map(o => o.value) : [];
}

function optionList(items, selected) {
  const sel = new Set(selected || []);
  return (items || []).map(v => `<option value="${esc(v)}" ${sel.has(v) ? 'selected' : ''}>${esc(v)}</option>`).join('');
}

function fieldOptions(selected) {
  return optionList((S.fields || []).map(f => f.name), selected);
}

function cropOptions(selected) {
  return (S.crops || []).map(c => `<option value="${esc(c.name)}" ${selected === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}

function defaultCottonCrop() {
  return (S.crops || []).find(c => String(c.name).toLowerCase().includes('cotton'))?.name || 'Cotton';
}

function defaultSacCrop() {
  const active = (S.cycles || []).find(c => !String(c.crop || '').toLowerCase().includes('cotton') && ['harvesting','fruiting','completed'].includes(c.status));
  if(active?.crop) return active.crop;
  return (S.crops || []).find(c => !String(c.name || '').toLowerCase().includes('cotton'))?.name || (S.crops?.[0]?.name || 'Wheat');
}

function harvestFilterValues() {
  return {
    crop: document.getElementById('hr-crop-filter')?.value || 'all',
    field: document.getElementById('hr-field-filter')?.value || 'all',
  };
}

function updateHarvestFilters() {
  const cropSel = document.getElementById('hr-crop-filter');
  const fieldSel = document.getElementById('hr-field-filter');
  const prevCrop = cropSel?.value || 'all';
  const prevField = fieldSel?.value || 'all';
  if(cropSel) {
    const crops = [...new Set([
      ...(S.crops || []).map(c => c.name),
      ...(S.harvestSacLogs || []).map(l => l.crop).filter(Boolean),
      ...(S.cottonPickings || []).map(l => l.crop).filter(Boolean),
      ...(S.harvestLogs || []).map(l => l.crop).filter(Boolean),
    ])].sort();
    cropSel.innerHTML = '<option value="all">All crops</option>' + crops.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    cropSel.value = [...cropSel.options].some(o => o.value === prevCrop) ? prevCrop : 'all';
  }
  if(fieldSel) {
    fieldSel.innerHTML = '<option value="all">All fields</option>' + (S.fields || []).map(f => `<option value="${esc(f.name)}">${esc(f.name)}</option>`).join('');
    fieldSel.value = [...fieldSel.options].some(o => o.value === prevField) ? prevField : 'all';
  }
}

function filterByHarvestSelectors(rows) {
  const {crop, field} = harvestFilterValues();
  return (rows || []).filter(r => {
    if(crop !== 'all' && r.crop !== crop) return false;
    if(field !== 'all' && !(r.fields || []).includes(field)) return false;
    return true;
  });
}

function setHarvestTabButtons() {
  ['sacs','totals','cotton','legacy','analytics'].forEach(t => {
    const el = document.getElementById('hr-tab-' + t);
    if(el) el.classList.toggle('active', harvestRegisterTab === t);
  });
}

function setHarvestRegisterTab(tab) {
  harvestRegisterTab = tab || 'sacs';
  renderHarvestRegister();
}


// ================================================================
// HARVEST TOTALS (per crop / per sac code series / field / allocation)
// ================================================================
let harvestTotalsGroup = 'crop';
function setHarvestTotalsGroup(g) { harvestTotalsGroup = g; renderHarvestTotals(); }

function renderHarvestTotals() {
  const listEl = document.getElementById('hr-list');
  const summaryEl = document.getElementById('hr-summary');
  const seqEl = document.getElementById('hr-seq-strip');
  if(!listEl) return;
  const sacs = filterByHarvestSelectors(S.harvestSacLogs || []);
  const cotton = filterByHarvestSelectors(S.cottonPickings || []);
  const g = harvestTotalsGroup;
  const rows = {};
  const add = (key, kg, o) => {
    const k = key || '(none)';
    if(!rows[k]) rows[k] = {key:k, sacs:0, sacKg:0, cottonKg:0, kg:0, min:Infinity, max:0, owner:0, partner:0, first:'', last:'', codes:[]};
    const r = rows[k];
    r.kg += kg;
    if(o.sac) {
      r.sacs++; r.sacKg += kg;
      r.min = Math.min(r.min, kg); r.max = Math.max(r.max, kg);
      if(o.code) r.codes.push({no:o.no||0, code:o.code});
      if(o.allocation === 'Partner') r.partner += kg;
      else if(o.allocation === 'Owner/Home' || o.allocation === 'Send Home Pending') r.owner += kg;
    } else r.cottonKg += kg;
    if(o.date) { if(!r.first || o.date < r.first) r.first = o.date; if(!r.last || o.date > r.last) r.last = o.date; }
  };
  sacs.forEach(l => {
    const kg = Number(l.weightKg) || 0;
    const o = {sac:true, code:l.seq, no:l.seqNo, allocation:l.allocation, date:l.date};
    if(g === 'crop') add(l.crop, kg, o);
    else if(g === 'series') add(`${l.seqPrefixA || '----'}-${l.seqPrefixB || '----'}`, kg, o);
    else if(g === 'field') (l.fields && l.fields.length ? l.fields : ['(none)']).forEach(f => add(f, kg / (l.fields?.length || 1), o));
    else add(l.allocation || 'Unassigned', kg, o);
  });
  if(g === 'crop' || g === 'field') cotton.forEach(l => {
    const kg = Number(l.weightKg) || 0;
    if(g === 'crop') add(l.crop, kg, {date:l.date});
    else (l.fields && l.fields.length ? l.fields : ['(none)']).forEach(f => add(f, kg / (l.fields?.length || 1), {date:l.date}));
  });
  const list = Object.values(rows).sort((a,b) => b.kg - a.kg);
  const totalKg = list.reduce((s,r) => s + r.kg, 0);
  const totalSacs = list.reduce((s,r) => s + r.sacs, 0);
  if(summaryEl) summaryEl.innerHTML = `
    <div class="hr-stat"><div class="hr-stat-val">${list.length}</div><div class="hr-stat-lbl">Groups</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${totalSacs}</div><div class="hr-stat-lbl">Sacs</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${round1(kgToMaund(totalKg))}</div><div class="hr-stat-lbl">Maund</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${totalSacs ? round1(list.reduce((s,r)=>s+r.sacKg,0) / totalSacs) : 0}</div><div class="hr-stat-lbl">Avg Kg / Sac</div></div>`;
  const tabs = [['crop','Per Crop'],['series','Per Sac Code'],['field','Per Field'],['allocation','Per Allocation']];
  if(seqEl) seqEl.innerHTML = `<div class="hr-tabs" style="padding-top:0">${tabs.map(([k,l]) => `<button class="hr-tab ${g===k?'active':''}" onclick="setHarvestTotalsGroup('${k}')">${l}</button>`).join('')}</div>`;
  if(!list.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:34px 16px;color:var(--g4)">No weights to total yet.</div>';
    return;
  }
  const unitNote = g === 'series' ? 'Sac code series = first two 4-letter parts (e.g. ABCD-WXYZ). Numbers run inside each series.' : (g === 'field' ? 'Weights of entries on several fields are split equally between them.' : '');
  listEl.innerHTML = (unitNote ? `<div style="font-size:11px;color:var(--g4);margin:0 2px 8px">${unitNote}</div>` : '') + list.map(r => {
    const pct = totalKg ? Math.round(r.kg / totalKg * 100) : 0;
    const avg = r.sacs ? round1(r.sacKg / r.sacs) : 0;
    let range = '';
    if(g === 'series' && r.codes.length) {
      const nums = r.codes.map(c => c.no).filter(Boolean).sort((a,b) => a - b);
      if(nums.length) range = `${sacNoText(nums[0])} to ${sacNoText(nums[nums.length-1])}`;
    }
    return `<div class="hr-card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="min-width:0"><div class="hr-code">${esc(r.key)}</div>
        <div style="font-size:11px;color:var(--g4);margin-top:2px">${r.first ? fmtDate(r.first) + (r.last !== r.first ? ' to ' + fmtDate(r.last) : '') : ''}${range ? ' - sac ' + range : ''}</div></div>
        <span class="hr-badge hr-badge-kg">${pct}% of total</span>
      </div>
      <div class="hr-card-grid" style="grid-template-columns:repeat(3,1fr)">
        <div class="hr-mini"><div class="hr-mini-val">${Math.round(r.kg).toLocaleString()} kg</div><div class="hr-mini-lbl">Total Weight</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${round1(kgToMaund(r.kg))} mnd</div><div class="hr-mini-lbl">Maund</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${r.sacs}</div><div class="hr-mini-lbl">Sacs</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${avg || '-'}</div><div class="hr-mini-lbl">Avg Kg/Sac</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${r.sacs ? round1(r.min) + ' / ' + round1(r.max) : '-'}</div><div class="hr-mini-lbl">Min / Max Sac</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${r.cottonKg ? round1(r.cottonKg) + ' kg' : '-'}</div><div class="hr-mini-lbl">Cotton Picked</div></div>
      </div>
      ${r.sacs ? `<div style="font-size:11px;color:var(--g7);margin-top:6px">Owner/Home ${Math.round(r.owner)} kg - Partner ${Math.round(r.partner)} kg - Other ${Math.round(Math.max(0, r.sacKg - r.owner - r.partner))} kg</div>` : ''}
    </div>`;
  }).join('');
}

// ================================================================
// HARVEST LEDGER (separate from the activity ledger, same underlying data)
// ================================================================
function harvestLedgerSource(a) {
  return a.source === 'harvestSac' || a.source === 'cottonPicking' ? a.source : 'manual';
}

function renderHarvestLedger() {
  const feed = document.getElementById('hl-feed');
  const sumEl = document.getElementById('hl-summary');
  if(!feed) return;
  const all = (S.activities || []).filter(a => a.type === 'Harvest');
  const cropSel = document.getElementById('hl-crop-filter');
  if(cropSel) {
    const prev = cropSel.value || 'all';
    const crops = [...new Set(all.map(a => a.crop).filter(Boolean))].sort();
    cropSel.innerHTML = '<option value="all">All crops</option>' + crops.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    cropSel.value = crops.includes(prev) ? prev : 'all';
  }
  const crop = cropSel?.value || 'all';
  const src = document.getElementById('hl-source-filter')?.value || 'all';
  const rows = all.filter(a => (crop === 'all' || a.crop === crop) && (src === 'all' || harvestLedgerSource(a) === src))
    .sort((x, y) => (y.date || '').localeCompare(x.date || ''));
  const mnd = a => Number(a.unit === 'Maund' ? a.amount : 0) || 0;
  const total = rows.reduce((s, a) => s + mnd(a), 0);
  const ownerM = rows.reduce((s, a) => s + mnd(a) * pctVal(a.ownerPct, 50) / 100, 0);
  const partnerM = rows.reduce((s, a) => s + mnd(a) * pctVal(a.partnerPct, 100 - pctVal(a.ownerPct, 50)) / 100, 0);
  const byCrop = {};
  rows.forEach(a => { const k = a.crop || '(no crop)'; byCrop[k] = (byCrop[k] || 0) + mnd(a); });
  const partnerName = esc(afmPartnerLabel());
  const dists = (S.harvestDist || []).length;
  if(sumEl) sumEl.innerHTML = `
    <div class="hr-summary" style="padding:0 0 8px">
      <div class="hr-stat"><div class="hr-stat-val">${rows.length}</div><div class="hr-stat-lbl">Entries</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${round1(total)}</div><div class="hr-stat-lbl">Total Maund</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${Math.round(total * 40).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${round1(ownerM)}</div><div class="hr-stat-lbl">Your Share Mnd</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${round1(partnerM)}</div><div class="hr-stat-lbl">${partnerName} Mnd</div></div>
      <div class="hr-stat"><div class="hr-stat-val">${dists}</div><div class="hr-stat-lbl">Splits Logged</div></div>
    </div>
    ${grainStockPanelHtml(crop)}
    ${Object.keys(byCrop).length > 1 ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${Object.entries(byCrop).sort((a,b)=>b[1]-a[1]).map(([k,v]) => `<span class="hr-badge hr-badge-kg">${esc(k)}: ${round1(v)} mnd</span>`).join('')}</div>` : ''}`;
  if(!rows.length) {
    feed.innerHTML = '<div style="text-align:center;padding:40px 20px;color:var(--g4)"><div style="font-size:40px">🌾</div><div style="font-size:14px;margin-top:8px">No harvest entries. Add sacs in Harvest Register or tap + here.</div></div>';
    return;
  }
  const groups = {};
  rows.forEach(a => { (groups[a.date] = groups[a.date] || []).push(a); });
  let html = '';
  Object.keys(groups).sort((a,b) => b.localeCompare(a)).forEach(date => {
    const dayTotal = groups[date].reduce((s, a) => s + mnd(a), 0);
    html += `<div class="day-label">${fmtDate(date)} - ${round1(dayTotal)} Mnd</div>`;
    groups[date].forEach(a => {
      const s = harvestLedgerSource(a);
      const srcBadge = s === 'harvestSac' ? 'Sac register' : s === 'cottonPicking' ? 'Cotton picking' : 'Manual';
      const oY = Math.round(mnd(a) * pctVal(a.ownerPct, 50)) / 100;
      const pY = Math.round(mnd(a) * pctVal(a.partnerPct, 100 - pctVal(a.ownerPct, 50))) / 100;
      const cyc = findCycleForActivity(a);
      html += `<div class="card-sm" onclick="openHarvestLedgerEntry('${a.id}')">
        <div class="act-header"><span class="act-badge bh">Harvest</span><span class="act-fields">${esc((a.fields||[]).join(', '))}</span>${a.crop ? `<span style="font-size:11px;color:var(--g4)">${esc(a.crop)}</span>` : ''}${cyc ? `<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--gp);color:var(--gm)">${esc(cyc.crop)} cycle</span>` : ''}</div>
        <div class="act-amounts"><span class="act-total yield">${a.amount} ${esc(a.unit || 'Maund')}</span><div class="act-shares"><span class="sc2 so2">You ${oY} Mnd</span><span class="sc2 sp2">Partner ${pY} Mnd</span></div></div>
        <div style="font-size:11px;color:var(--g4);margin-top:3px">${srcBadge}${a.note ? ' - ' + esc(a.note) : ''}</div>
      </div>`;
    });
  });
  feed.innerHTML = html;
}

function openHarvestLedgerEntry(id) {
  const a = (S.activities || []).find(x => x.id === id);
  if(!a) return;
  if(a.source === 'harvestSac' && a.sourceId) { openSacHarvestModal(a.sourceId); return; }
  if(a.source === 'cottonPicking' && a.sourceId) { openCottonPickingModal(a.sourceId); return; }
  editAct(id);
}

// Kg already captured in the sac / cotton registers for the same crop, date and fields
function yieldRegisterOverlapKg(fields, crop, date) {
  const f = new Set(fields || []);
  const same = l => (l.date === date) && (!crop || !l.crop || l.crop === crop) && (!f.size || (l.fields || []).some(x => f.has(x)));
  return [...(S.harvestSacLogs || []), ...(S.cottonPickings || [])].filter(same).reduce((t, l) => t + (Number(l.weightKg) || 0), 0);
}

function allocationBadgeClass(allocation) {
  if(allocation === 'Partner') return 'hr-badge-partner';
  if(allocation === 'Owner/Home') return 'hr-badge-owner';
  if(allocation === 'Send Home Pending') return 'hr-badge-home';
  if(allocation === 'Unassigned') return 'hr-badge-warn';
  return '';
}

function allocationSplit(allocation) {
  if(allocation === 'Partner') return {ownerPct:0, partnerPct:100};
  if(allocation === 'Owner/Home' || allocation === 'Send Home Pending') return {ownerPct:100, partnerPct:0};
  return {ownerPct:50, partnerPct:50};
}

function inferCycleId(fields, crop, date, explicitId) {
  if(explicitId) return explicitId;
  const probe = {type:'Harvest', fields, crop, date, amount:1, unit:'Maund'};
  return findCycleForActivity(probe)?.id || '';
}

function upsertHarvestActivityForSac(log) {
  const amount = roundMaund(log.weightKg);
  const explicitCycle = log.cycleAuto ? '' : (log.cycleId || '');
  const cycleId = inferCycleId(log.fields, log.crop, log.date, explicitCycle);
  const op = arrangementOwnerPct(cycleId, log.fields, log.crop, log.date);
  const ledgerId = log.ledgerActivityId || uid();
  const act = {
    id: ledgerId,
    type: 'Harvest',
    fields: log.fields || [],
    crop: log.crop || '',
    cycleId,
    amount,
    unit: 'Maund',
    date: log.date || todayStr(),
    note: `Sac ${log.seq} - ${round1(log.weightKg)} kg - ${log.allocation || 'Unassigned'}${log.destination ? ' - ' + log.destination : ''}`,
    ownerPct: op,
    partnerPct: 100 - op,
    allocation: log.allocation || 'Unassigned',
    soldQty: log.allocation === 'Sale' ? amount : 0,
    laborPartnerOnly: false,
    laborOwnerOnly: false,
    source: 'harvestSac',
    sourceId: log.id,
  };
  syncCycleFromActivity(act);
  if((S.activities || []).some(a => a.id === ledgerId)) S.activities = S.activities.map(a => a.id === ledgerId ? {...a, ...act, attachments: a.attachments} : a);
  else S.activities.unshift(act);
  log.ledgerActivityId = ledgerId;
  log.cycleAuto = !explicitCycle;
  log.cycleId = cycleId;
}

function upsertHarvestActivityForCotton(log) {
  const ledgerId = log.ledgerActivityId || uid();
  const explicitCycle = log.cycleAuto ? '' : (log.cycleId || '');
  const cycleId = inferCycleId(log.fields, log.crop, log.date, explicitCycle);
  const cOp = arrangementOwnerPct(cycleId, log.fields, log.crop, log.date);
  log.cycleAuto = !explicitCycle;
  const act = {
    id: ledgerId,
    type: 'Harvest',
    fields: log.fields || [],
    crop: log.crop || defaultCottonCrop(),
    cycleId,
    amount: roundMaund(log.weightKg),
    unit: 'Maund',
    date: log.date || todayStr(),
    note: `Cotton picking - ${log.picker || 'Picker'} - ${round1(log.weightKg)} kg`,
    ownerPct: cOp,
    partnerPct: 100 - cOp,
    allocation: 'Unassigned',
    soldQty: 0,
    laborPartnerOnly: false,
    laborOwnerOnly: false,
    source: 'cottonPicking',
    sourceId: log.id,
  };
  syncCycleFromActivity(act);
  if((S.activities || []).some(a => a.id === ledgerId)) S.activities = S.activities.map(a => a.id === ledgerId ? act : a);
  else S.activities.unshift(act);
  log.ledgerActivityId = ledgerId;
  log.cycleId = cycleId;
}

function upsertCottonPaymentActivity(payment) {
  const ledgerId = payment.ledgerActivityId || uid();
  const fields = [...new Set((payment.records || []).flatMap(id => {
    const r = (S.cottonPickings || []).find(x => x.id === id);
    return r?.fields || [];
  }))];
  const cycleId = inferCycleId(fields, defaultCottonCrop(), payment.date, payment.cycleId);
  const act = {
    id: ledgerId,
    type: 'Labor (Shared)',
    fields,
    crop: defaultCottonCrop(),
    cycleId,
    amount: Math.round(payment.amount || 0),
    unit: 'money', isMoney: true,
    date: payment.date || todayStr(),
    note: `Cotton picker payment - ${payment.picker} - ${round1(payment.totalKg)} kg${payment.rateKg ? ' @ ' + afmCurrencyLabel() + ' ' + payment.rateKg + '/kg' : ''}`,
    ownerPct: 50,
    partnerPct: 50,
    laborPartnerOnly: false,
    laborOwnerOnly: false,
    paidBy: payment.paidBy || 'owner',
    source: 'cottonPickerPayment',
    sourceId: payment.id,
  };
  if((S.activities || []).some(a => a.id === ledgerId)) S.activities = S.activities.map(a => a.id === ledgerId ? act : a);
  else S.activities.unshift(act);
  payment.ledgerActivityId = ledgerId;
  payment.cycleId = cycleId;
}

renderHarvestRegister = function() {
  harvestEnsureStorage();
  setHarvestTabButtons();
  updateHarvestFilters();
  if(harvestRegisterTab === 'cotton') return renderCottonRegister();
  if(harvestRegisterTab === 'totals') return renderHarvestTotals();
  if(harvestRegisterTab === 'analytics') {
    const listEl = document.getElementById('hr-list');
    const summaryEl = document.getElementById('hr-summary');
    const seqEl = document.getElementById('hr-seq-strip');
    if(summaryEl) summaryEl.innerHTML = '';
    if(seqEl) seqEl.innerHTML = '';
    // Render analytics into hr-list or a dedicated element
    if(listEl) {
      // Ensure analytics body container exists inside hr-list
      if(!document.getElementById('hr-analytics-body')) {
        listEl.innerHTML = '<div id="hr-analytics-body" style="padding-bottom:80px"></div>';
      }
      renderHarvestAnalytics();
    }
    setHarvestTabButtons();
    return;
  }
  if(harvestRegisterTab === 'legacy') {
    _legacyHarvestRegisterRenderer();
    setHarvestTabButtons();
    const seqEl = document.getElementById('hr-seq-strip');
    if(seqEl) seqEl.innerHTML = `<div class="hr-seq-strip"><div><div class="hr-seq-code">Other Harvest Logs</div><div class="hr-seq-sub">Movement and labour logs only. Yield counts from the Sac and Cotton registers or Add Activity → Harvest.</div></div><button class="btn-p" style="padding:8px 12px;font-size:12px" onclick="openHarvestLogModal()">+ Other Log</button></div>`;
    return;
  }
  renderSacRegister();
};

function renderSacRegister() {
  const listEl = document.getElementById('hr-list');
  const summaryEl = document.getElementById('hr-summary');
  const seqEl = document.getElementById('hr-seq-strip');
  if(!listEl) return;
  const logs = filterByHarvestSelectors(S.harvestSacLogs || []).sort((a,b) => {
    const d = (b.date || '').localeCompare(a.date || '');
    if(d) return d;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });
  const totalKg = logs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const ownerKg = logs.filter(l => l.allocation === 'Owner/Home' || l.allocation === 'Send Home Pending').reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const partnerKg = logs.filter(l => l.allocation === 'Partner').reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const pendingHome = logs.filter(l => l.allocation === 'Send Home Pending' && !l.receiver).length;
  const unassigned = logs.filter(l => !l.allocation || l.allocation === 'Unassigned').length;
  if(summaryEl) summaryEl.innerHTML = `
    <div class="hr-stat"><div class="hr-stat-val">${logs.length}</div><div class="hr-stat-lbl">Sacs</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${round1(kgToMaund(totalKg))}</div><div class="hr-stat-lbl">Maund</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${Math.round(ownerKg)}</div><div class="hr-stat-lbl">Owner/Home Kg</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${Math.round(partnerKg)}</div><div class="hr-stat-lbl">Partner Kg</div></div>
    <div class="hr-stat ${(pendingHome || unassigned) ? 'hr-warn' : ''}"><div class="hr-stat-val">${pendingHome + unassigned}</div><div class="hr-stat-lbl">Need Follow-up</div></div>`;
  const seq = S.harvestSacSeq || {prefixA:'ABCD', prefixB:'ABCD', nextNo:1};
  if(seqEl) seqEl.innerHTML = `<div class="hr-seq-strip"><div><div class="hr-seq-code">${esc(sacCode(seq.prefixA, seq.prefixB, seq.nextNo))}</div><div class="hr-seq-sub">Next sac number. Change it in the sac form and numbering continues from there.</div></div><button class="btn-p" style="padding:8px 12px;font-size:12px" onclick="openSacHarvestModal()">+ New Sac</button></div>`;
  if(!logs.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:34px 16px;color:var(--g4)"><div style="font-size:15px;font-weight:700;color:var(--g7)">No sac weights yet.</div><div style="font-size:13px;margin-top:6px">Tap + Sac, enter one weight, save and the next number is ready.</div></div>';
    return;
  }
  listEl.innerHTML = logs.map(l => {
    const kg = Number(l.weightKg) || 0;
    const mnd = round1(kgToMaund(kg));
    const allocation = l.allocation || 'Unassigned';
    const pending = allocation === 'Send Home Pending' && !l.receiver;
    const cycle = l.cycleId ? (S.cycles || []).find(c => c.id === l.cycleId) : null;
    return `<div class="hr-card hr-card-sac">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div style="min-width:0">
          <div class="hr-code">${esc(l.seq || sacCode(l.seqPrefixA, l.seqPrefixB, l.seqNo))}</div>
          <div style="font-size:11px;color:var(--g4);margin-top:2px">${fmtDate(l.date)} - ${esc(l.crop || '')} - ${esc((l.fields || []).join(', '))}</div>
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">
          ${l.ledgerActivityId ? '<span class="hr-badge hr-badge-ledger">Yield ledger</span>' : ''}
          ${pending ? '<span class="hr-badge hr-badge-warn">Home pending</span>' : ''}
        </div>
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px">
        <span class="hr-badge hr-badge-kg">${round1(kg)} kg - ${mnd} mnd</span>
        <span class="hr-badge ${allocationBadgeClass(allocation)}">${esc(allocation)}</span>
        ${cycle ? `<span class="hr-badge">${esc(cycle.crop)} cycle</span>` : ''}
      </div>
      <div class="hr-card-grid">
        <div class="hr-mini"><div class="hr-mini-val">${esc(l.destination || '-')}</div><div class="hr-mini-lbl">Destination</div></div>
        <div class="hr-mini"><div class="hr-mini-val">${esc(l.receiver || '-')}</div><div class="hr-mini-lbl">Received By</div></div>
      </div>
      ${l.note ? `<div style="font-size:11px;color:var(--g4);margin-top:6px">${esc(l.note)}</div>` : ''}
      <div style="display:flex;gap:6px;margin-top:9px">
        <button class="edit-btn" onclick="openSacHarvestModal('${l.id}')">Edit</button>
        <button class="del-btn" onclick="deleteSacHarvest('${l.id}')">Del</button>
      </div>
    </div>`;
  }).join('');
}

function renderCottonRegister() {
  const listEl = document.getElementById('hr-list');
  const summaryEl = document.getElementById('hr-summary');
  const seqEl = document.getElementById('hr-seq-strip');
  if(!listEl) return;
  const logs = filterByHarvestSelectors(S.cottonPickings || []).sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  const payments = (S.cottonPickerPayments || []).slice().sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  const totalKg = logs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const unpaid = logs.filter(l => !l.paid);
  const unpaidKg = unpaid.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const unpaidRs = unpaid.reduce((s,l) => s + (Number(l.weightKg) || 0) * (Number(l.rateKg) || 0), 0);
  if(summaryEl) summaryEl.innerHTML = `
    <div class="hr-stat"><div class="hr-stat-val">${logs.length}</div><div class="hr-stat-lbl">Pickings</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${Math.round(totalKg).toLocaleString()}</div><div class="hr-stat-lbl">Kg</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${round1(kgToMaund(totalKg))}</div><div class="hr-stat-lbl">Maund</div></div>
    <div class="hr-stat ${unpaid.length ? 'hr-warn' : ''}"><div class="hr-stat-val">${round1(unpaidKg)}</div><div class="hr-stat-lbl">Unpaid Kg</div></div>
    <div class="hr-stat ${unpaidRs ? 'hr-warn' : ''}"><div class="hr-stat-val">${Math.round(unpaidRs).toLocaleString()}</div><div class="hr-stat-lbl">Unpaid Rs</div></div>
    <div class="hr-stat"><div class="hr-stat-val">${payments.length}</div><div class="hr-stat-lbl">Payments</div></div>`;
  if(seqEl) seqEl.innerHTML = `<div class="hr-seq-strip"><div><div class="hr-seq-code">Cotton Picking</div><div class="hr-seq-sub">Daily picker weights become crop yield. Payment batches become labor cost.</div></div><button class="btn-p" style="padding:8px 12px;font-size:12px" onclick="openCottonPickingModal()">+ Picking</button></div>`;

  const pickerMap = {};
  unpaid.forEach(l => {
    const key = l.picker || 'Unknown';
    if(!pickerMap[key]) pickerMap[key] = {picker:key, kg:0, rs:0, count:0};
    pickerMap[key].kg += Number(l.weightKg) || 0;
    pickerMap[key].rs += (Number(l.weightKg) || 0) * (Number(l.rateKg) || 0);
    pickerMap[key].count += 1;
  });
  const pickerRows = Object.values(pickerMap).sort((a,b) => b.kg - a.kg).map(p => `
    <div class="hr-picker-row">
      <div><div class="hr-picker-name">${esc(p.picker)}</div><div class="hr-picker-sub">${p.count} unpaid entries - ${round1(p.kg)} kg - approx ${fmtRs(p.rs)}</div></div>
      <button class="btn-p" style="padding:7px 12px;font-size:12px" onclick="openCottonPickerPaymentModal('${argEnc(p.picker)}', true)">Pay</button>
    </div>`).join('');

  if(!logs.length && !payments.length) {
    listEl.innerHTML = '<div style="text-align:center;padding:34px 16px;color:var(--g4)"><div style="font-size:15px;font-weight:700;color:var(--g7)">No cotton picker weights yet.</div><div style="font-size:13px;margin-top:6px">Tap + Cotton at day end and enter each picker weight.</div></div>';
    return;
  }

  const paymentRows = payments.slice(0, 12).map(p => `
    <div class="hr-card hr-card-pay">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div><div style="font-size:14px;font-weight:800;color:#856404">${esc(p.picker)} paid ${fmtRs(p.amount || 0)}</div><div style="font-size:11px;color:var(--g4);margin-top:2px">${fmtDate(p.date)} - ${fmtDate(p.fromDate)} to ${fmtDate(p.toDate)}</div></div>
        <span class="hr-badge hr-badge-paid">Paid</span>
      </div>
      <div style="font-size:12px;color:var(--g7);margin-top:6px">${round1(p.totalKg)} kg${p.rateKg ? ' @ ' + esc(afmCurrencyLabel()) + ' ' + p.rateKg + '/kg' : ' mixed rates'} - ${(p.records || []).length} entries</div>
      ${p.note ? `<div style="font-size:11px;color:var(--g4);margin-top:4px">${esc(p.note)}</div>` : ''}
      <div style="display:flex;gap:6px;margin-top:8px"><button class="del-btn" onclick="deleteCottonPickerPayment('${p.id}')">Delete Payment</button></div>
    </div>`).join('');

  const logRows = logs.map(l => `
    <div class="hr-card hr-card-cotton">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start">
        <div><div style="font-size:14px;font-weight:800;color:var(--g7)">${esc(l.picker || 'Picker')} - ${round1(l.weightKg)} kg</div><div style="font-size:11px;color:var(--g4);margin-top:2px">${fmtDate(l.date)} - ${esc((l.fields || []).join(', '))}</div></div>
        <span class="hr-badge ${l.paid ? 'hr-badge-paid' : 'hr-badge-unpaid'}">${l.paid ? 'Paid' : 'Unpaid'}</span>
      </div>
      <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px">
        <span class="hr-badge hr-badge-kg">${round1(kgToMaund(l.weightKg))} mnd</span>
        <span class="hr-badge hr-badge-cost">${esc(afmCurrencyLabel())} ${Number(l.rateKg || 0)}/kg</span>
        ${l.ledgerActivityId ? '<span class="hr-badge hr-badge-ledger">Yield ledger</span>' : ''}
      </div>
      ${l.note ? `<div style="font-size:11px;color:var(--g4);margin-top:6px">${esc(l.note)}</div>` : ''}
      <div style="display:flex;gap:6px;margin-top:9px">
        <button class="edit-btn" onclick="openCottonPickingModal('${l.id}')">Edit</button>
        <button class="del-btn" onclick="deleteCottonPicking('${l.id}')">Del</button>
      </div>
    </div>`).join('');

  listEl.innerHTML = `${pickerRows ? `<div style="margin-bottom:10px">${pickerRows}</div>` : ''}${paymentRows ? `<div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;margin:4px 0 7px">Recent Payments</div>${paymentRows}` : ''}<div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;margin:8px 0 7px">Picking Entries</div>${logRows}`;
}

function openSacHarvestModal(id) {
  harvestEnsureStorage();
  _editSacHarvestId = id || null;
  const l = id ? (S.harvestSacLogs || []).find(x => x.id === id) : null;
  const seq = S.harvestSacSeq || {prefixA:'ABCD', prefixB:'ABCD', nextNo:1};
  const cropDefault = l?.crop || defaultSacCrop();
  const prefixA = l?.seqPrefixA || seq.prefixA || 'ABCD';
  const prefixB = l?.seqPrefixB || seq.prefixB || 'ABCD';
  const seqNo = l?.seqNo || seq.nextNo || 1;
  document.getElementById('generic-modal-title').textContent = l ? 'Edit Sac Weight' : 'Sac Calculator';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="hs-crop">${cropOptions(cropDefault)}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="hs-date" value="${l?.date || todayStr()}"></div>
    </div>
    <div class="fg"><label class="fl">Field(s)</label><select class="fsel" id="hs-fields" multiple style="height:76px">${fieldOptions(l?.fields || [])}</select></div>
    <div class="fg"><label class="fl">Crop Cycle</label><select class="fsel" id="hs-cycle">${cycleOptionsHtml(l?.cycleAuto ? '' : (l?.cycleId || ''))}</select></div>
    <div style="background:var(--bll);border-radius:9px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:800;color:var(--bl);margin-bottom:7px">Sac sequence</div>
      <div class="frow">
        <div class="fg"><label class="fl">First 4 letters</label><input class="fi" id="hs-prefix-a" maxlength="4" value="${esc(prefixA)}" oninput="hsPreviewSac()"></div>
        <div class="fg"><label class="fl">Second 4 letters</label><input class="fi" id="hs-prefix-b" maxlength="4" value="${esc(prefixB)}" oninput="hsPreviewSac()"></div>
      </div>
      <div class="fg"><label class="fl">Start number</label><input class="fi" type="number" id="hs-seq-no" min="1" value="${seqNo}" oninput="hsPreviewSac()"></div>
      <div id="hs-code-preview" style="font-size:18px;font-weight:900;color:var(--bl);letter-spacing:0;margin-top:4px"></div>
    </div>
    <div style="background:var(--gp);border-radius:9px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:800;color:var(--gm);margin-bottom:7px">Weight and handover</div>
      <div class="frow">
        <div class="fg"><label class="fl">Sac weight (kg)</label><input class="fi" type="number" inputmode="decimal" id="hs-weight" value="${l?.weightKg || ''}" placeholder="e.g. 52.5" oninput="hsPreviewSac()" onkeydown="if(event.key==='Enter'){event.preventDefault();saveSacHarvest(true)}"></div>
        <div class="fg"><label class="fl">Allocation</label><select class="fsel" id="hs-allocation">${SAC_ALLOCATIONS.map(a => `<option ${((l?.allocation) || 'Unassigned') === a ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
      </div>
      <div id="hs-weight-preview" style="font-size:12px;color:var(--gm);margin-top:2px"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Destination</label><input class="fi" id="hs-destination" value="${esc(l?.destination || '')}" placeholder="Home / store / partner / mandi"></div>
      <div class="fg"><label class="fl">Received By</label><input class="fi" id="hs-receiver" value="${esc(l?.receiver || '')}" placeholder="Who confirmed receipt"></div>
    </div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="hs-note" value="${esc(l?.note || '')}" placeholder="promise, dispute, vehicle, slip..."></div>
    <button class="btn-p mt8" onclick="saveSacHarvest(true)">Save and New Sac</button>
    <button class="btn-s" onclick="saveSacHarvest(false)">Save and Close</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  hsPreviewSac();
  setTimeout(() => document.getElementById('hs-weight')?.focus(), 60);
}

function hsPreviewSac() {
  const a = cleanSacPart(document.getElementById('hs-prefix-a')?.value || '', '');
  const b = cleanSacPart(document.getElementById('hs-prefix-b')?.value || '', '');
  const n = parseInt(document.getElementById('hs-seq-no')?.value, 10) || 1;
  const weight = parseFloat(document.getElementById('hs-weight')?.value) || 0;
  const codeEl = document.getElementById('hs-code-preview');
  const wtEl = document.getElementById('hs-weight-preview');
  if(codeEl) codeEl.textContent = `${a || '____'}-${b || '____'}-${sacNoText(n)}`;
  if(wtEl) wtEl.textContent = weight ? `${round1(weight)} kg = ${roundMaund(weight)} maund` : 'Enter the scale weight, then press Enter or Save and New Sac.';
  const pa = document.getElementById('hs-prefix-a'); if(pa) pa.value = a;
  const pb = document.getElementById('hs-prefix-b'); if(pb) pb.value = b;
}

function saveSacHarvest(addAnother) {
  harvestEnsureStorage();
  const fields = selectedValues('hs-fields');
  const crop = document.getElementById('hs-crop')?.value || '';
  const date = document.getElementById('hs-date')?.value || todayStr();
  const prefixA = cleanSacPart(document.getElementById('hs-prefix-a')?.value || '', '');
  const prefixB = cleanSacPart(document.getElementById('hs-prefix-b')?.value || '', '');
  const seqNo = parseInt(document.getElementById('hs-seq-no')?.value, 10) || 0;
  const weightKg = parseFloat(document.getElementById('hs-weight')?.value) || 0;
  if(!fields.length) { toast('Select at least one field'); return; }
  if(!validSacPart(prefixA) || !validSacPart(prefixB)) { toast('Sequence needs 4 letters in each alphabet part'); return; }
  if(seqNo < 1) { toast('Enter sequence number'); return; }
  if(weightKg <= 0) { toast('Enter sac weight in kg'); return; }
  const seq = sacCode(prefixA, prefixB, seqNo);
  const duplicate = (S.harvestSacLogs || []).find(x => x.id !== _editSacHarvestId && x.seq === seq);
  if(duplicate) { toast('This sac sequence already exists'); return; }
  const prev = _editSacHarvestId ? (S.harvestSacLogs || []).find(x => x.id === _editSacHarvestId) : null;
  const rec = {
    id: _editSacHarvestId || uid(),
    date,
    crop,
    fields,
    cycleId: document.getElementById('hs-cycle')?.value || '',
    cycleAuto: !document.getElementById('hs-cycle')?.value,
    seqPrefixA: prefixA,
    seqPrefixB: prefixB,
    seqNo,
    seq,
    weightKg,
    allocation: document.getElementById('hs-allocation')?.value || 'Unassigned',
    destination: document.getElementById('hs-destination')?.value.trim() || '',
    receiver: document.getElementById('hs-receiver')?.value.trim() || '',
    note: document.getElementById('hs-note')?.value.trim() || '',
    ledgerActivityId: prev?.ledgerActivityId || '',
    createdAt: prev?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  upsertHarvestActivityForSac(rec);
  if(_editSacHarvestId) S.harvestSacLogs = (S.harvestSacLogs || []).map(x => x.id === _editSacHarvestId ? rec : x);
  else S.harvestSacLogs.unshift(rec);
  // Only a NEW sac moves the counter. Editing an old sac must never rewind it.
  const wasEdit = !!_editSacHarvestId;
  if(!wasEdit) S.harvestSacSeq = {prefixA, prefixB, nextNo: seqNo + 1};
  refreshCycleHarvestState();
  save();
  harvestRegisterTab = 'sacs';
  renderHarvestRegister();
  renderDashIfActive();
  renderLedgerDerivedViewsIfActive();
  if(addAnother) {
    _editSacHarvestId = null;
    document.getElementById('hs-prefix-a').value = S.harvestSacSeq.prefixA;
    document.getElementById('hs-prefix-b').value = S.harvestSacSeq.prefixB;
    document.getElementById('hs-seq-no').value = S.harvestSacSeq.nextNo;
    document.getElementById('generic-modal-title').textContent = 'Sac Calculator';
    document.getElementById('hs-weight').value = '';
    document.getElementById('hs-note').value = '';
    document.getElementById('hs-receiver').value = '';
    hsPreviewSac();
    setTimeout(() => document.getElementById('hs-weight')?.focus(), 30);
    toast('Sac saved. Next number ready.');
  } else {
    closeGenericModal();
    _editSacHarvestId = null;
    toast('Sac saved');
  }
}

function deleteSacHarvest(id) {
  const rec = (S.harvestSacLogs || []).find(x => x.id === id);
  if(!rec) return;
  if(typeof hfDeleteBlocked === 'function' && hfDeleteBlocked(rec)) return;
  if(!confirm('Delete this sac weight and its linked harvest yield entry?')) return;
  S.harvestSacLogs = (S.harvestSacLogs || []).filter(x => x.id !== id);
  S.activities = (S.activities || []).filter(a => a.id !== rec.ledgerActivityId && !(a.source === 'harvestSac' && a.sourceId === id));
  refreshCycleHarvestState();
  save();
  renderHarvestRegister();
  renderDashIfActive();
  toast('Sac deleted');
}

function pickerNameOptions() {
  return [...new Set((S.cottonPickings || []).map(x => x.picker).filter(Boolean))].sort();
}

function openCottonPickingModal(id) {
  harvestEnsureStorage();
  _editCottonPickingId = id || null;
  const l = id ? (S.cottonPickings || []).find(x => x.id === id) : null;
  const cropDefault = l?.crop || defaultCottonCrop();
  const pickers = pickerNameOptions().map(p => `<option value="${esc(p)}"></option>`).join('');
  const lastRate = l?.rateKg || (S.cottonPickings || []).filter(x => x.picker === l?.picker).slice(-1)[0]?.rateKg || '';
  document.getElementById('generic-modal-title').textContent = l ? 'Edit Cotton Picking' : 'Cotton Daily Picking';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="cp-crop">${cropOptions(cropDefault)}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="cp-date" value="${l?.date || todayStr()}"></div>
    </div>
    <div class="fg"><label class="fl">Field(s)</label><select class="fsel" id="cp-fields" multiple style="height:76px">${fieldOptions(l?.fields || [])}</select></div>
    <div class="fg"><label class="fl">Crop Cycle</label><select class="fsel" id="cp-cycle">${cycleOptionsHtml(l?.cycleAuto ? '' : (l?.cycleId || ''))}</select></div>
    <div class="frow">
      <div class="fg"><label class="fl">Picker Name</label><input class="fi" id="cp-picker" list="cp-picker-list" value="${esc(l?.picker || '')}" placeholder="Person name"></div>
      <div class="fg"><label class="fl">Weight (kg)</label><input class="fi" type="number" inputmode="decimal" id="cp-weight" value="${l?.weightKg || ''}" placeholder="e.g. 38.5" onkeydown="if(event.key==='Enter'){event.preventDefault();saveCottonPicking(true)}"></div>
      <datalist id="cp-picker-list">${pickers}</datalist>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Rate Rs/kg</label><input class="fi" type="number" id="cp-rate" value="${lastRate}" placeholder="payment rate"></div>
      <div class="fg"><label class="fl">Paid?</label><select class="fsel" id="cp-paid"><option value="0" ${!l?.paid ? 'selected' : ''}>Unpaid</option><option value="1" ${l?.paid ? 'selected' : ''}>Paid outside app</option></select></div>
    </div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="cp-note" value="${esc(l?.note || '')}" placeholder="quality, field corner, dispute..."></div>
    <button class="btn-p mt8" onclick="saveCottonPicking(true)">Save and New Picker</button>
    <button class="btn-s" onclick="saveCottonPicking(false)">Save and Close</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  setTimeout(() => document.getElementById('cp-picker')?.focus(), 60);
}

function saveCottonPicking(addAnother) {
  harvestEnsureStorage();
  const fields = selectedValues('cp-fields');
  const picker = document.getElementById('cp-picker')?.value.trim() || '';
  const weightKg = parseFloat(document.getElementById('cp-weight')?.value) || 0;
  if(!fields.length) { toast('Select at least one field'); return; }
  if(!picker) { toast('Enter picker name'); return; }
  if(weightKg <= 0) { toast('Enter picker weight in kg'); return; }
  const prev = _editCottonPickingId ? (S.cottonPickings || []).find(x => x.id === _editCottonPickingId) : null;
  const rec = {
    id: _editCottonPickingId || uid(),
    date: document.getElementById('cp-date')?.value || todayStr(),
    crop: document.getElementById('cp-crop')?.value || defaultCottonCrop(),
    fields,
    cycleId: document.getElementById('cp-cycle')?.value || '',
    cycleAuto: !document.getElementById('cp-cycle')?.value,
    picker,
    weightKg,
    rateKg: parseFloat(document.getElementById('cp-rate')?.value) || 0,
    paid: document.getElementById('cp-paid')?.value === '1' || !!prev?.paid,
    paymentId: prev?.paymentId || '',
    note: document.getElementById('cp-note')?.value.trim() || '',
    ledgerActivityId: prev?.ledgerActivityId || '',
    createdAt: prev?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if(prev && prev.paymentId && (Number(prev.weightKg) !== weightKg || prev.picker !== picker || Number(prev.rateKg || 0) !== Number(rec.rateKg || 0))) {
    toast('This picking is already paid. Delete the picker payment first, then edit it.');
    return;
  }
  upsertHarvestActivityForCotton(rec);
  if(_editCottonPickingId) S.cottonPickings = (S.cottonPickings || []).map(x => x.id === _editCottonPickingId ? rec : x);
  else S.cottonPickings.unshift(rec);
  refreshCycleHarvestState();
  save();
  harvestRegisterTab = 'cotton';
  renderHarvestRegister();
  renderDashIfActive();
  renderLedgerDerivedViewsIfActive();
  if(addAnother) {
    _editCottonPickingId = null;
    document.getElementById('cp-picker').value = '';
    document.getElementById('cp-weight').value = '';
    document.getElementById('cp-note').value = '';
    setTimeout(() => document.getElementById('cp-picker')?.focus(), 30);
    toast('Picking saved. Next picker ready.');
  } else {
    closeGenericModal();
    _editCottonPickingId = null;
    toast('Cotton picking saved');
  }
}

function deleteCottonPicking(id) {
  const rec = (S.cottonPickings || []).find(x => x.id === id);
  if(!rec) return;
  if(rec.paymentId) { toast('Delete the picker payment first'); return; }
  if(typeof hfDeleteBlocked === 'function' && hfDeleteBlocked(rec)) return;
  if(!confirm('Delete this cotton picking and its linked harvest yield entry?')) return;
  S.cottonPickings = (S.cottonPickings || []).filter(x => x.id !== id);
  S.activities = (S.activities || []).filter(a => a.id !== rec.ledgerActivityId && !(a.source === 'cottonPicking' && a.sourceId === id));
  refreshCycleHarvestState();
  save();
  renderHarvestRegister();
  renderDashIfActive();
  toast('Picking deleted');
}

function paymentCandidateRows() {
  const picker = document.getElementById('cpp-picker')?.value || '';
  const from = document.getElementById('cpp-from')?.value || '';
  const to = document.getElementById('cpp-to')?.value || '';
  return (S.cottonPickings || []).filter(r => {
    if(r.paid || r.paymentId) return false;
    if(picker && r.picker !== picker) return false;
    if(from && r.date < from) return false;
    if(to && r.date > to) return false;
    return true;
  }).sort((a,b) => (a.date || '').localeCompare(b.date || ''));
}

function openCottonPickerPaymentModal(pickerArg, encoded) {
  harvestEnsureStorage();
  const picker = encoded ? decodeURIComponent(pickerArg || '') : (pickerArg || '');
  const unpaidForPicker = (S.cottonPickings || []).filter(r => !r.paid && !r.paymentId && (!picker || r.picker === picker));
  const dates = unpaidForPicker.map(r => r.date).filter(Boolean).sort();
  const defaultRate = unpaidForPicker.slice(-1)[0]?.rateKg || '';
  const names = pickerNameOptions();
  document.getElementById('generic-modal-title').textContent = 'Pay Cotton Picker';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Picker</label><select class="fsel" id="cpp-picker" onchange="refreshCottonPaymentPreview()">${names.map(n => `<option value="${esc(n)}" ${n === picker ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div class="frow">
      <div class="fg"><label class="fl">From</label><input class="fi" type="date" id="cpp-from" value="${dates[0] || todayStr()}" onchange="refreshCottonPaymentPreview()"></div>
      <div class="fg"><label class="fl">To</label><input class="fi" type="date" id="cpp-to" value="${dates[dates.length - 1] || todayStr()}" onchange="refreshCottonPaymentPreview()"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Payment Date</label><input class="fi" type="date" id="cpp-date" value="${todayStr()}"></div>
      <div class="fg"><label class="fl">Rate Rs/kg</label><input class="fi" type="number" id="cpp-rate" value="${defaultRate}" oninput="refreshCottonPaymentPreview()" placeholder="blank = use entry rates"></div>
    </div>
    <div class="fg"><label class="fl">Paid By</label><select class="fsel" id="cpp-paid-by"><option value="owner">Owner paid</option><option value="partner">Partner paid</option><option value="split">Already split</option></select></div>
    <div id="cpp-preview" style="background:var(--gp);border-radius:9px;padding:10px 12px;font-size:13px;color:var(--gm);line-height:1.6;margin-bottom:10px"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="cpp-note" placeholder="weekly payment, cash, witness..."></div>
    <button class="btn-p mt8" onclick="saveCottonPickerPayment()">Save Payment Batch</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  refreshCottonPaymentPreview();
}

function refreshCottonPaymentPreview() {
  const rows = paymentCandidateRows();
  const rate = parseFloat(document.getElementById('cpp-rate')?.value) || 0;
  const kg = rows.reduce((s,r) => s + (Number(r.weightKg) || 0), 0);
  const amount = rate > 0 ? kg * rate : rows.reduce((s,r) => s + (Number(r.weightKg) || 0) * (Number(r.rateKg) || 0), 0);
  const el = document.getElementById('cpp-preview');
  if(el) el.innerHTML = rows.length
    ? `<b>${rows.length}</b> unpaid entries<br><b>${round1(kg)} kg</b> total<br>Payment: <b>${fmtRs(amount)}</b>`
    : 'No unpaid picking entries in this range.';
}

function saveCottonPickerPayment() {
  const rows = paymentCandidateRows();
  if(!rows.length) { toast('No unpaid cotton entries found'); return; }
  const rate = parseFloat(document.getElementById('cpp-rate')?.value) || 0;
  const totalKg = rows.reduce((s,r) => s + (Number(r.weightKg) || 0), 0);
  const amount = rate > 0 ? totalKg * rate : rows.reduce((s,r) => s + (Number(r.weightKg) || 0) * (Number(r.rateKg) || 0), 0);
  const payment = {
    id: uid(),
    picker: document.getElementById('cpp-picker')?.value || rows[0].picker,
    fromDate: document.getElementById('cpp-from')?.value || rows[0].date,
    toDate: document.getElementById('cpp-to')?.value || rows[rows.length - 1].date,
    date: document.getElementById('cpp-date')?.value || todayStr(),
    rateKg: rate,
    totalKg,
    amount: Math.round(amount),
    records: rows.map(r => r.id),
    paidBy: document.getElementById('cpp-paid-by')?.value || 'owner',
    note: document.getElementById('cpp-note')?.value.trim() || '',
    ledgerActivityId: '',
    createdAt: new Date().toISOString(),
  };
  upsertCottonPaymentActivity(payment);
  S.cottonPickerPayments.unshift(payment);
  const ids = new Set(payment.records);
  S.cottonPickings = (S.cottonPickings || []).map(r => ids.has(r.id) ? {...r, paid:true, paymentId:payment.id, rateKg: rate || r.rateKg} : r);
  save();
  closeGenericModal();
  harvestRegisterTab = 'cotton';
  renderHarvestRegister();
  renderLedgerDerivedViewsIfActive();
  renderDashIfActive();
  toast('Cotton picker payment saved');
}

function deleteCottonPickerPayment(id) {
  const p = (S.cottonPickerPayments || []).find(x => x.id === id);
  if(!p) return;
  if(!confirm('Delete this payment and mark its picking entries unpaid again?')) return;
  const ids = new Set(p.records || []);
  S.cottonPickings = (S.cottonPickings || []).map(r => ids.has(r.id) ? {...r, paid:false, paymentId:''} : r);
  S.cottonPickerPayments = (S.cottonPickerPayments || []).filter(x => x.id !== id);
  S.activities = (S.activities || []).filter(a => a.id !== p.ledgerActivityId && !(a.source === 'cottonPickerPayment' && a.sourceId === id));
  save();
  renderHarvestRegister();
  renderLedgerDerivedViewsIfActive();
  renderDashIfActive();
  toast('Payment deleted');
}

copyHarvestRegisterSummary = function() {
  harvestEnsureStorage();
  const sacLogs = (S.harvestSacLogs || []).slice().sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  const cotton = (S.cottonPickings || []).slice().sort((a,b) => (b.date || '').localeCompare(a.date || ''));
  const sacKg = sacLogs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const cottonKg = cotton.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  let text = `Harvest Register - ${S.season || ''}\n\n`;
  text += `Sacs: ${sacLogs.length} | ${Math.round(sacKg)} kg | ${round1(kgToMaund(sacKg))} mnd\n`;
  sacLogs.slice(0, 30).forEach(l => {
    text += `${l.seq} | ${fmtDate(l.date)} | ${l.crop} | ${(l.fields || []).join(', ')} | ${round1(l.weightKg)} kg | ${l.allocation || 'Unassigned'}${l.destination ? ' -> ' + l.destination : ''}${l.receiver ? ' | received by ' + l.receiver : ''}\n`;
  });
  text += `\nCotton: ${cotton.length} entries | ${Math.round(cottonKg)} kg | ${round1(kgToMaund(cottonKg))} mnd\n`;
  cotton.slice(0, 30).forEach(l => {
    text += `${fmtDate(l.date)} | ${l.picker} | ${(l.fields || []).join(', ')} | ${round1(l.weightKg)} kg | ${afmCurrencyLabel()} ${l.rateKg || 0}/kg | ${l.paid ? 'paid' : 'unpaid'}\n`;
  });
  if(!sacLogs.length && !cotton.length) {
    _legacyHarvestRegisterSummary();
    return;
  }
  if(navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast('Harvest summary copied')).catch(() => fbCopy(text));
  else fbCopy(text);
};

async function exportHarvestRegisterJPEG() {
  if(typeof html2canvas === 'undefined') {
    exportHarvestRegisterJPEGFallback();
    return;
  }
  const el = document.getElementById('page-harvest-register');
  if(!el) return;
  toast('Capturing harvest register...');
  try {
    const canvas = await html2canvas(el, {backgroundColor:'#f7fbf5', scale:2, useCORS:true, logging:false});
    canvas.toBlob(blob => {
      if(blob) saveFileToDevice(blob, `afm-harvest-register-${todayStr()}.jpg`);
      else toast('JPEG export failed');
    }, 'image/jpeg', 0.92);
  } catch(e) {
    toast('JPEG export failed: ' + e.message);
  }
}

function harvestReportLines() {
  harvestEnsureStorage();
  const sacs = filterByHarvestSelectors(S.harvestSacLogs || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const cotton = filterByHarvestSelectors(S.cottonPickings || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const pays = (S.cottonPickerPayments || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const sacKg = sacs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const cottonKg = cotton.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const lines = [
    'VILLICUS - HARVEST REGISTER',
    `Exported ${todayStr()} | ${S.season || ''}`,
    '',
    `Sac total: ${sacs.length} sacs | ${Math.round(sacKg)} kg | ${round1(kgToMaund(sacKg))} maund`,
    `Cotton total: ${cotton.length} entries | ${Math.round(cottonKg)} kg | ${round1(kgToMaund(cottonKg))} maund`,
    '',
    'SAC CALCULATOR LOG',
  ];
  if(sacs.length) sacs.forEach(l => lines.push(`${l.date} | ${l.seq} | ${round1(l.weightKg)} kg | ${roundMaund(l.weightKg)} mnd | ${(l.fields || []).join(', ')} | ${l.crop || ''} | ${l.allocation || 'Unassigned'} | ${l.receiver || l.destination || ''}`));
  else lines.push('No sac records in current filter.');
  lines.push('', 'COTTON PICKING LOG');
  if(cotton.length) cotton.forEach(l => lines.push(`${l.date} | ${l.picker || 'Picker'} | ${round1(l.weightKg)} kg | ${roundMaund(l.weightKg)} mnd | ${(l.fields || []).join(', ')} | ${afmCurrencyLabel()} ${l.rateKg || 0}/kg | ${l.paid ? 'Paid' : 'Unpaid'}`));
  else lines.push('No cotton records in current filter.');
  if(pays.length) {
    lines.push('', 'COTTON PICKER PAYMENTS');
    pays.forEach(p => lines.push(`${p.date} | ${p.picker} | ${round1(p.totalKg)} kg | ${fmtRs(p.amount)} | ${p.fromDate} to ${p.toDate}`));
  }
  return lines;
}

function downloadHarvestBlob(blob, filename) {
  saveFileToDevice(blob, filename);
}

function exportHarvestRegisterJPEGFallback() {
  try {
    const lines = harvestReportLines();
    const width = 1400;
    const lineH = 26;
    const height = Math.max(700, 70 + lines.length * lineH);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f7fbf5';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#1b5e20';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.fillText((typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')+' - Harvest Register', 40, 44);
    ctx.font = '18px Arial, sans-serif';
    ctx.fillStyle = '#374151';
    let y = 84;
    lines.slice(1).forEach(line => {
      if(line === '') { y += 14; return; }
      const isHead = /^[A-Z ]+$/.test(line) && line.length < 32;
      ctx.font = isHead ? 'bold 19px Arial, sans-serif' : '17px Arial, sans-serif';
      ctx.fillStyle = isHead ? '#1b5e20' : '#1f2937';
      ctx.fillText(String(line).slice(0, 150), 40, y);
      y += lineH;
    });
    canvas.toBlob(blob => {
      if(!blob) { toast('JPEG export failed'); return; }
      downloadHarvestBlob(blob, `afm-harvest-register-${todayStr()}.jpg`);
    }, 'image/jpeg', 0.92);
  } catch(e) {
    toast('JPEG export failed: ' + e.message);
  }
}

function pdfAscii(s) {
  return String(s || '').replace(/[^\x20-\x7E]/g, '?');
}

// ================================================================
// Native file saving — Android WebView cannot reliably use
// <a download> + blob URLs (the click "succeeds" in JS but no real
// file is ever written to the phone). When running as an installed
// app, write via Capacitor's Filesystem plugin into the public
// Documents folder instead, which actually shows up in the phone's
// Files app. Falls back to the classic browser download when
// running as a plain website/PWA (where the old method works fine).
// ================================================================
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result || '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function saveFileToDevice(blob, filename, successMsg) {
  const cap = window.Capacitor;
  const isNative = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const FS = isNative && cap.Plugins && cap.Plugins.Filesystem;
  const SH = isNative && cap.Plugins && cap.Plugins.Share;
  if (isNative && !FS) {
    toast('⚠️ Native file plugin missing in this build — rebuild with: npm run cap:sync');
    return false;
  }
  if (!isNative && location.hostname === 'localhost' && !location.port) {
    toast('⚠️ Running inside the app but Capacitor was not detected — reinstall the latest APK');
    return false;
  }
  if (isNative && FS) {
    let base64Data;
    try {
      base64Data = await blobToBase64(blob);
    } catch (e) {
      toast(`⚠️ Save failed: ${(e && e.message) || e}`);
      return false;
    }
    // 1) Preferred: public Documents folder (visible in the Files app).
    // 2) Fallback: app cache (always writable on every Android version) —
    //    the share sheet then lets the user open the file or save it anywhere.
    let dir = 'DOCUMENTS';
    try {
      await FS.writeFile({ path: filename, data: base64Data, directory: 'DOCUMENTS', recursive: true });
      toast(successMsg || `✅ Saved to Documents/${filename}`);
    } catch (docErr) {
      console.warn('Documents write failed, falling back to cache', docErr);
      dir = 'CACHE';
      try {
        await FS.writeFile({ path: filename, data: base64Data, directory: 'CACHE', recursive: true });
      } catch (cacheErr) {
        toast(`⚠️ Save failed: ${(cacheErr && cacheErr.message) || cacheErr}`);
        return false;
      }
    }
    // Offer to open/share the file — the most reliable way to actually reach it.
    if (SH) {
      try {
        const uriResult = await FS.getUri({ path: filename, directory: dir });
        await SH.share({ title: filename, url: uriResult.uri, dialogTitle: `Open or share ${filename}` });
      } catch (shareErr) {
        // User closing the share sheet also lands here — not an error.
        console.warn('Share sheet closed/failed', shareErr);
      }
    } else if (dir === 'CACHE') {
      toast('⚠️ Could not save to Documents and Share is unavailable — rebuild the app with: npm run cap:sync');
      return false;
    }
    return true;
  }
  // Web / PWA fallback — normal browser download
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 800);
    toast(successMsg || `✅ ${filename} downloaded`);
    return true;
  } catch (e) {
    toast(`⚠️ Download failed: ${(e && e.message) || e}`);
    return false;
  }
}

function pdfEscape(s) {
  return pdfAscii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function exportHarvestRegisterPDFFallback() {
  try {
    const lines = harvestReportLines().map(pdfAscii);
    const chunks = [];
    const pageLines = 52;
    for(let i = 0; i < lines.length; i += pageLines) chunks.push(lines.slice(i, i + pageLines));
    if(!chunks.length) chunks.push(['VILLICUS - HARVEST REGISTER', 'No records.']);
    const objects = [];
    const addObj = body => { objects.push(body); return objects.length; };
    addObj(''); // catalog placeholder, id 1
    addObj(''); // pages placeholder, id 2
    addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // id 3
    const pageIds = [];
    chunks.forEach(chunk => {
      const content = 'BT /F1 10 Tf 40 800 Td 13 TL\n' + chunk.map(line => `(${pdfEscape(line).slice(0, 170)}) Tj T*`).join('\n') + '\nET';
      const contentId = addObj(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      const pageId = addObj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
      pageIds.push(pageId);
    });
    objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`;
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((body, idx) => {
      offsets[idx + 1] = pdf.length;
      pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for(let i = 1; i <= objects.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    downloadHarvestBlob(new Blob([pdf], {type:'application/pdf'}), `afm-harvest-register-${todayStr()}.pdf`);
  } catch(e) {
    toast('PDF export failed: ' + e.message);
  }
}

function pdfLine(doc, y, cols, widths) {
  let x = 10;
  cols.forEach((v,i) => {
    doc.text(String(v ?? '').substring(0, widths[i].chars || 18), x + 1, y);
    x += widths[i].w;
  });
}

function exportHarvestRegisterPDF() {
  if(typeof window.jspdf === 'undefined') {
    exportHarvestRegisterPDFFallback();
    return;
  }
  harvestEnsureStorage();
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  let y = 14;
  doc.setFont('helvetica','bold'); doc.setFontSize(15); doc.setTextColor(27,94,32);
  doc.text((typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')+' - Harvest Register', 10, y);
  y += 7;
  doc.setFont('helvetica','normal'); doc.setFontSize(9); doc.setTextColor(90,90,90);
  doc.text(`Exported ${todayStr()} - ${S.season || ''}`, 10, y);
  y += 9;

  const sacs = filterByHarvestSelectors(S.harvestSacLogs || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const cotton = filterByHarvestSelectors(S.cottonPickings || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  const sacKg = sacs.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  const cottonKg = cotton.reduce((s,l) => s + (Number(l.weightKg) || 0), 0);
  doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(40,40,40);
  doc.text(`Sac total: ${sacs.length} sacs, ${Math.round(sacKg)} kg, ${round1(kgToMaund(sacKg))} mnd`, 10, y); y += 6;
  doc.text(`Cotton total: ${cotton.length} entries, ${Math.round(cottonKg)} kg, ${round1(kgToMaund(cottonKg))} mnd`, 10, y); y += 9;

  doc.setFont('helvetica','bold'); doc.setTextColor(27,94,32); doc.text('Sac Calculator Log', 10, y); y += 6;
  const sacWidths = [{w:24,chars:10},{w:38,chars:19},{w:22,chars:9},{w:35,chars:17},{w:20,chars:8},{w:32,chars:15},{w:19,chars:9}];
  doc.setFontSize(7.2); doc.setTextColor(255,255,255); doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  pdfLine(doc, y, ['Date','Sac No','Kg','Fields','Crop','Allocation','Receiver'], sacWidths); y += 5.5;
  doc.setFont('helvetica','normal'); doc.setTextColor(40,40,40);
  sacs.forEach((l,idx) => {
    if(y > 276) { doc.addPage(); y = 14; }
    if(idx % 2 === 0) { doc.setFillColor(248,255,248); doc.rect(10,y-4.5,190,6.5,'F'); }
    pdfLine(doc, y, [l.date, l.seq, round1(l.weightKg), (l.fields || []).join(', '), l.crop || '', l.allocation || '', l.receiver || l.destination || ''], sacWidths);
    y += 6.5;
  });
  if(!sacs.length) { doc.setTextColor(120,120,120); doc.text('No sac records in current filter.', 12, y); y += 7; }

  y += 8;
  if(y > 262) { doc.addPage(); y = 14; }
  doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(27,94,32); doc.text('Cotton Picking Log', 10, y); y += 6;
  const cottonWidths = [{w:24,chars:10},{w:36,chars:18},{w:25,chars:9},{w:42,chars:20},{w:22,chars:8},{w:24,chars:9},{w:17,chars:7}];
  doc.setFontSize(7.2); doc.setTextColor(255,255,255); doc.setFillColor(46,125,50); doc.rect(10,y-5,190,7,'F');
  pdfLine(doc, y, ['Date','Picker','Kg','Fields','Crop','Rate','Status'], cottonWidths); y += 5.5;
  doc.setFont('helvetica','normal'); doc.setTextColor(40,40,40);
  cotton.forEach((l,idx) => {
    if(y > 276) { doc.addPage(); y = 14; }
    if(idx % 2 === 0) { doc.setFillColor(248,255,248); doc.rect(10,y-4.5,190,6.5,'F'); }
    pdfLine(doc, y, [l.date, l.picker, round1(l.weightKg), (l.fields || []).join(', '), l.crop || '', l.rateKg || 0, l.paid ? 'Paid' : 'Unpaid'], cottonWidths);
    y += 6.5;
  });
  if(!cotton.length) { doc.setTextColor(120,120,120); doc.text('No cotton records in current filter.', 12, y); y += 7; }

  y += 8;
  const pays = (S.cottonPickerPayments || []).slice().sort((a,b) => (a.date || '').localeCompare(b.date || ''));
  if(pays.length) {
    if(y > 262) { doc.addPage(); y = 14; }
    doc.setFont('helvetica','bold'); doc.setFontSize(10); doc.setTextColor(27,94,32); doc.text('Cotton Picker Payments', 10, y); y += 6;
    doc.setFont('helvetica','normal'); doc.setFontSize(7.2); doc.setTextColor(40,40,40);
    pays.forEach(p => {
      if(y > 276) { doc.addPage(); y = 14; }
      doc.text(`${p.date} - ${p.picker} - ${round1(p.totalKg)} kg - ${fmtRs(p.amount)} - ${p.fromDate} to ${p.toDate}`, 10, y);
      y += 6;
    });
  }
  saveFileToDevice(doc.output('blob'), `afm-harvest-register-${todayStr()}.pdf`);
}

// ================================================================
const BADGE = {Spray:'bs',Fertilizer:'bf',Harvest:'bh',Irrigation:'bi',Seed:'bse',Sale:'bsa','Labor (Shared)':'bl2','Labor (Partner)':'bl2','Labor (Owner)':'blo',Expense:'be','Weather Action':'bi'};
let ledgerFilter = 'all';

function renderLedger(filter) {
  if(filter !== undefined) ledgerFilter = filter;
  // Harvest/yield entries live in the separate Harvest Ledger page
  const acts = S.activities.filter(a => a.type !== 'Harvest').sort((a,b) => b.date.localeCompare(a.date));
  let filtered = ledgerFilter === 'all' ? acts : acts.filter(a => a.type.toLowerCase().includes(ledgerFilter));
  const query = (document.getElementById('ledger-search')?.value || '').trim().toLowerCase();
  if(query) {
    filtered = filtered.filter(a => [
      a.type, a.crop, a.note, a.date, a.unit, String(a.amount || ''),
      ...(a.fields || []),
      ...attachmentList(a).map(x => x.name || '')
    ].join(' ').toLowerCase().includes(query));
  }
  const feed = document.getElementById('timeline-feed');
  if(!filtered.length) { feed.innerHTML = '<div style="text-align:center;padding:40px 20px;color:var(--g4)"><div style="font-size:40px">📋</div><div style="font-size:14px;margin-top:8px">No activities. Tap + to add.</div></div>'; return; }
  const groups = {};
  filtered.forEach(a => { if(!groups[a.date]) groups[a.date]=[]; groups[a.date].push(a); });
  let html = '';
  Object.keys(groups).sort((a,b) => b.localeCompare(a)).forEach(date => {
    html += `<div class="day-label">${fmtDate(date)}</div>`;
    groups[date].forEach(a => {
      const badge = BADGE[a.type]||'be';
      const isYield = a.unit==='Maund';
      const amt = isYield ? `${a.amount} Maund` : (a.amount>0 ? fmtRs(a.amount) : '—');
      const ownerAmt = shareAmount(a, 'owner');
      const partnerAmt = shareAmount(a, 'partner');
      const ownerYield = Math.round((Number(a.amount)||0) * pctVal(a.ownerPct, 50) / 100 * 100) / 100;
      const partnerYield = Math.round((Number(a.amount)||0) * pctVal(a.partnerPct, 100 - pctVal(a.ownerPct, 50)) / 100 * 100) / 100;
      const shares = a.laborOwnerOnly
        ? `<span class="sc2 blo-sc">Owner deduction ${fmtRs(ownerAmt)}</span>`
        : a.laborPartnerOnly
        ? `<span class="sc2 spd">Partner deduction ${fmtRs(partnerAmt)}</span>`
        : (a.amount>0 ? `<span class="sc2 so2">You ${isYield?(ownerYield+' Mnd'):fmtRs(ownerAmt)}</span><span class="sc2 sp2">Partner ${isYield?(partnerYield+' Mnd'):fmtRs(partnerAmt)}</span>` : '');
      const paidBadge = (!isYield && a.amount > 0 && a.paidBy && a.type !== 'Irrigation')
        ? (a.paidBy==='owner' ? `<span class="paid-badge paid-you">💳 You paid</span>` : a.paidBy==='partner' ? `<span class="paid-badge paid-partner">💳 Partner paid</span>` : `<span class="paid-badge paid-split">⚖️ Split</span>`)
        : '';
      const linkedCycle = findCycleForActivity(a);
      const cycleBadge = linkedCycle ? `<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--gp);color:var(--gm)">${esc(linkedCycle.crop)} cycle</span>` : '';
      const wxBadge = (a.weatherTrigger || a.weatherActionType || a.type === 'Weather Action')
        ? `<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--bll);color:var(--bl)">weather log</span>`
        : '';
      const distBtn = (a.type==='Harvest' && isYield)
        ? `<div style="margin-top:6px"><button onclick="event.stopPropagation();openHarvestDistModal()" style="background:var(--gp);color:var(--gm);border:none;border-radius:7px;padding:5px 12px;font-size:11px;font-weight:600;cursor:pointer">⚖️ Log Distribution</button></div>`
        : '';
      const attStrip = activityAttachmentStrip(a);
      html += `<div class="card-sm" data-id="${a.id}"><div class="act-header"><span class="act-badge ${badge}">${esc(a.type)}</span><span class="act-fields">${esc((a.fields||[]).join(', '))}</span>${a.crop?`<span style="font-size:11px;color:var(--g4)">${esc(a.crop)}</span>`:''}${cycleBadge}${wxBadge}</div><div class="act-amounts"><span class="act-total${isYield?' yield':''}">${amt}</span>${paidBadge}<div class="act-shares">${shares}</div></div>${a.note?`<div style="font-size:11px;color:var(--g4);margin-top:3px">${esc(a.note)}</div>`:''}${attStrip}${distBtn}</div>`;
    });
  });
  feed.innerHTML = html;
  feed.querySelectorAll('.card-sm').forEach(c => c.addEventListener('click',()=>editAct(c.dataset.id)));
}

// FIX #12: safe alert filter dispatcher — replaces fragile inline onclick string construction
function applyAlertFilter(page, filter) {
  showPage(page);
  if(filter && page==='ledger') {
    const el = document.querySelector('.fp[onclick*="\''+filter+'\'"]');
    filterLedger(el||null, filter);
  }
}

function filterLedger(el, type) {
  if(el) {
    document.querySelectorAll('.fp').forEach(p => p.classList.remove('active'));
    el.classList.add('active');
  }
  renderLedger(type);
}

function editAct(id) {
  const a = S.activities.find(x => x.id===id);
  if(!a) return;
  const cropOpts = S.crops.map(c=>`<option value="${esc(c.id)}" ${String(a.cropId||'')===String(c.id)||(!a.cropId&&a.crop===c.name)?'selected':''}>${esc(c.name)}</option>`).join('');
  const actTypes = LEDGER_ACT_TYPES;
  const typeOpts = actTypes.map(t=>`<option ${a.type===t?'selected':''}>${t}</option>`).join('');
  const linkedCycle = findCycleForActivity(a);
  const cycleOpts = cycleOptionsHtml(a.cycleId || linkedCycle?.id || '');
  const wxOn = !!(a.weatherTrigger || a.weatherActionType || a.weatherConditions || a.weatherOutcome || a.type === 'Weather Action');
  const wxTriggerOpts = WX_TRIGGERS.map(t=>`<option ${a.weatherTrigger===t?'selected':''}>${esc(t)}</option>`).join('');
  const wxActionOpts = WX_ACTION_TYPES.map(t=>`<option ${a.weatherActionType===t?'selected':''}>${esc(t)}</option>`).join('');
  const fieldChecks = S.fields.map(f=>`<label style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--g1);cursor:pointer"><input type="checkbox" class="ea-fchk" value="${esc(f.id)}" ${(a.fieldIds||[]).some(id=>String(id)===String(f.id))||(!(a.fieldIds||[]).length&&(a.fields||[]).includes(f.name))?'checked':''} style="width:18px;height:18px;accent-color:var(--gm)"><span style="font-size:14px">${esc(f.name)} <span style="color:var(--g4);font-size:11px">${esc(f.location)} · ${f.acres}ac</span></span></label>`).join('');
  const isH = a.unit==='Maund';
  editActivityAttachmentDraft = attachmentList(a).map(att => ({...att}));
  document.getElementById('generic-modal-title').textContent = 'Edit Activity';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Type</label><select class="fsel" id="ea-type">${typeOpts}</select></div>
    <div class="fg"><label class="fl">Fields</label>${fieldChecks}</div>
    <div class="fg"><label class="fl">Crop</label><select class="fsel" id="ea-crop">${cropOpts}</select></div>
    <div class="fg"><label class="fl">Crop Cycle</label><select class="fsel" id="ea-cycle">${cycleOpts}</select><div style="font-size:10px;color:var(--g4);margin-top:3px">Leave Auto to link by crop, fields and date.</div></div>
    <div class="fg"><label class="fl">${isH?'Amount (Maund)':'Amount (Rs)'}</label><input class="fi" type="number" id="ea-amount" value="${a.amount}" placeholder="0"></div>
    <div class="fg"><label class="fl">Unit</label><select class="fsel" id="ea-unit"><option value="money" ${afmIsMoneyActivity(a)?'selected':''}>${esc(afmCurrencyLabel())}</option><option value="Maund" ${a.unit==='Maund'?'selected':''}>Maund</option></select></div>
    <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="ea-date" value="${a.date}"></div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="ea-note" value="${esc(a.note||'')}" placeholder="optional"></div>
    <div class="attachment-box">
      <div class="attachment-head"><span>Reference Photos</span><small>Receipts, purchase slips, dispute proof</small></div>
      <div class="attachment-preview" id="ea-attachment-preview"></div>
      <div class="attachment-actions">
        <button class="btn-s attach-btn" onclick="captureEditActivityPhoto(event)">Take Photo</button>
        <button class="btn-s attach-btn" onclick="event.preventDefault();document.getElementById('ea-photo-input').click()">Choose Image</button>
      </div>
      <input class="hidden" id="ea-photo-input" type="file" accept="image/*" capture="environment" multiple onchange="handleEditActivityPhotoFiles(this.files);this.value=''">
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Owner %</label><input class="fi" type="number" id="ea-owner" value="${pctVal(a.ownerPct,50)}" min="0" max="100" oninput="eaSyncSplit('owner')"></div>
      <div class="fg"><label class="fl">Partner %</label><input class="fi" type="number" id="ea-partner" value="${pctVal(a.partnerPct,100-pctVal(a.ownerPct,50))}" min="0" max="100" oninput="eaSyncSplit('partner')"></div>
    </div>
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;cursor:pointer"><input type="checkbox" id="ea-lp" ${a.laborPartnerOnly?'checked':''} style="width:18px;height:18px;accent-color:var(--gm)"><span style="font-size:13px;color:#880e4f">Partner Labor (deduct from partner share only)</span></label>
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:12px;cursor:pointer"><input type="checkbox" id="ea-lo" ${a.laborOwnerOnly?'checked':''} style="width:18px;height:18px;accent-color:var(--gm)"><span style="font-size:13px;color:var(--gm)">Owner Labor (deduct from owner share only)</span></label>
    ${!isH ? `<div class="fg"><label class="fl">${a.type==='Sale'?'Received By':'Paid By'}</label><div class="pb-row"><button class="pb-btn ${(a.paidBy||'owner')==='owner'?'selected':''}" data-val="owner" onclick="eaPaidBy(this,'owner')">🧑 You</button><button class="pb-btn ${a.paidBy==='partner'?'selected':''}" data-val="partner" onclick="eaPaidBy(this,'partner')">🤝 Partner</button><button class="pb-btn ${a.paidBy==='split'?'selected':''}" data-val="split" onclick="eaPaidBy(this,'split')">⚖️ Split</button></div>${(S.partners||[]).length>1?`<select class="fsel" style="margin-top:8px" id="ea-paid-partner"><option value="">Select partner</option>${S.partners.map(p=>`<option value="${esc(p.id)}" ${String(p.id)===String(a.paidByPartnerId||a.partnerId||afmPrimaryPartnerId())?'selected':''}>${esc(p.name)}</option>`).join('')}</select>`:''}</div>` : ''}
    <div style="background:var(--bll);border-radius:9px;padding:10px 12px;margin:8px 0 12px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;color:var(--bl);font-weight:700">
        <input type="checkbox" id="ea-wx-enabled" ${wxOn?'checked':''} onchange="toggleEditWeatherFields()" style="width:18px;height:18px;accent-color:var(--bl)"> Track in weather action log
      </label>
      <div id="ea-wx-fields" class="${wxOn?'':'hidden'}" style="margin-top:9px">
        <div class="fg"><label class="fl">Weather Trigger</label><select class="fsel" id="ea-wx-trigger">${wxTriggerOpts}</select></div>
        <div class="fg"><label class="fl">Action Type</label><select class="fsel" id="ea-wx-action-type">${wxActionOpts}</select></div>
        <div class="fg"><label class="fl">Conditions Snapshot</label><input class="fi" id="ea-wx-conditions" value="${esc(a.weatherConditions||'')}" placeholder="Temp, humidity, rain, wind..."></div>
        <div class="fg"><label class="fl">Outcome / Follow-up</label><input class="fi" id="ea-wx-outcome" value="${esc(a.weatherOutcome||'')}" placeholder="Result or next step"></div>
      </div>
    </div>
    <button class="btn-p mt8" onclick="saveEditAct('${id}')">💾 Update Activity</button>
    <button class="btn-s" onclick="repeatActivity('${id}')">Repeat as New Activity Today</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>
    <button onclick="deleteAct('${id}')" style="width:100%;padding:11px;background:var(--rl);color:var(--rd);border:1.5px solid #f8bbd0;border-radius:var(--rs);font-size:14px;font-weight:600;cursor:pointer;margin-top:6px;font-family:var(--fn)">🗑 Delete Activity</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function eaPaidBy(el, val) {
  document.querySelectorAll('#generic-modal-body .pb-btn').forEach(b => b.classList.remove('selected'));
  el.classList.add('selected');
}

function toggleEditWeatherFields() {
  const on = document.getElementById('ea-wx-enabled')?.checked;
  document.getElementById('ea-wx-fields')?.classList.toggle('hidden', !on);
  const cond = document.getElementById('ea-wx-conditions');
  if(on && cond && !cond.value) cond.value = getCurrentWeatherSnapshot();
}

function saveEditAct(id) {
  const prev = S.activities.find(a => a.id === id) || {};
  if(REGISTER_MANAGED_SOURCES.includes(prev.source)) { toast(`This entry is generated by ${managedWhere(prev.source)}. Change it there so both stay in sync.`); return; }
  const fieldIds = [...document.querySelectorAll('.ea-fchk:checked')].map(x=>x.value);
  const fields = fieldIds.map(fieldId => S.fields.find(f=>String(f.id)===String(fieldId))?.name).filter(Boolean);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const isLP = document.getElementById('ea-lp').checked;
  const isLO = document.getElementById('ea-lo')?.checked || false;
  const op = afmClampPct(document.getElementById('ea-owner').value, 50);
  const pp = 100-op;
  const _eaUnit = document.getElementById('ea-unit').value;
  const _eaAmt = parseFloat(document.getElementById('ea-amount').value);
  if(!Number.isFinite(_eaAmt) || _eaAmt < 0) { toast('⚠️ Enter a valid amount (not negative)'); return; }
  if(_eaAmt === 0 && !['Irrigation','Weather Action'].includes(document.getElementById('ea-type').value)) { toast('⚠️ Enter amount'); return; }
  const wxEnabled = document.getElementById('ea-wx-enabled')?.checked || document.getElementById('ea-type').value === 'Weather Action';
  const updated = {
    ...prev,
    id,
    type: document.getElementById('ea-type').value,
    fields,
    fieldIds,
    crop: S.crops.find(c=>String(c.id)===String(document.getElementById('ea-crop').value))?.name || '',
    cropId: document.getElementById('ea-crop').value || '',
    cycleId: document.getElementById('ea-cycle')?.value || '',
    amount: _eaAmt,
    unit: _eaUnit,
    date: document.getElementById('ea-date').value||todayStr(),
    note: document.getElementById('ea-note').value.trim(),
    ownerPct: isLO?100:(isLP?0:op),
    partnerPct: isLO?0:(isLP?100:pp),
    partnerShares: [],
    laborPartnerOnly: isLP,
    laborOwnerOnly: isLO,
    paidBy: document.querySelector('#generic-modal-body .pb-btn.selected')?.dataset.val || 'owner',
    paidByPartnerId: document.getElementById('ea-paid-partner')?.value || prev.paidByPartnerId || afmPrimaryPartnerId(),
    weatherTrigger: wxEnabled ? (document.getElementById('ea-wx-trigger')?.value || '') : '',
    weatherActionType: wxEnabled ? (document.getElementById('ea-wx-action-type')?.value || '') : '',
    weatherConditions: wxEnabled ? (document.getElementById('ea-wx-conditions')?.value.trim() || '') : '',
    weatherOutcome: wxEnabled ? (document.getElementById('ea-wx-outcome')?.value.trim() || '') : '',
    source: prev.source,
    sourceId: prev.sourceId,
    attachments: editActivityAttachmentDraft.slice(),
  };
  if(!updated.cycleId) {
    const inferred = findCycleForActivity(updated);
    if(inferred) updated.cycleId = inferred.id;
  }
  syncCycleFromActivity(updated);
  recordAuditTrail('activity', id, 'update', prev, updated);
  S.activities = S.activities.map(a => a.id===id ? updated : a);
  refreshCycleHarvestState();
  save(); closeGenericModal(); renderLedger(); renderDash(); renderLedgerDerivedViewsIfActive(); toast('✅ Activity updated'); _cplReturnIfAny();
}

const REGISTER_MANAGED_SOURCES = ['harvestSac','cottonPicking','cottonPickerPayment','khata'];
const managedWhere = src => src === 'khata' ? 'the Khata' : 'the Harvest Register';
function _cplReturnIfAny() {
  if(window._cplReturn) { const cid = window._cplReturn; window._cplReturn = null; if((S.cycles||[]).some(c => c.id === cid)) cplRender(cid); }
}
function deleteAct(id) {
  const target = S.activities.find(a => a.id === id);
  if(target && REGISTER_MANAGED_SOURCES.includes(target.source)) { toast(`This entry is managed by ${managedWhere(target.source)}. Delete it there so both stay in sync.`); return; }
  const stockNote = target && target.inventoryUse ? `\n\n${target.inventoryUse.qty} ${target.inventoryUse.unit || ''} of ${target.inventoryUse.name} will go back into stock.` : '';
  if(!confirm('Delete this activity? This cannot be undone.' + stockNote)) return;
  if(target && target.inventoryUse) restoreInventory(target);
  S.activities = S.activities.filter(a => a.id !== id);
  refreshCycleHarvestState();
  save(); closeGenericModal(); renderLedger(); renderDash(); renderLedgerDerivedViewsIfActive(); toast('Activity deleted'); _cplReturnIfAny();
}

function repeatActivity(id) {
  const a = S.activities.find(x => x.id === id);
  if(!a) return;
  const clone = {
    ...a,
    id: uid(),
    date: todayStr(),
    source: undefined,
    sourceId: undefined,
    attachments: attachmentList(a).map(att => ({...att, id:uid(), createdAt:new Date().toISOString()})),
  };
  if(!clone.note) clone.note = 'Repeated from '+fmtDate(a.date);
  if(a.inventoryUse) {
    const item = (S.inventory || []).find(i => i.id === a.inventoryUse.itemId);
    clone.inventoryUse = item ? {...a.inventoryUse} : undefined;
    if(item && item.qty !== null && item.qty !== undefined && item.qty < a.inventoryUse.qty && !confirm(`Only ${item.qty} ${item.unit || ''} of ${item.name} is in stock. Repeat anyway?`)) return;
  }
  S.activities.unshift(clone);
  if(clone.inventoryUse) consumeInventory((S.inventory || []).find(i => i.id === clone.inventoryUse.itemId), clone.inventoryUse.qty, clone);
  syncCycleFromActivity(clone);
  save(); closeGenericModal(); renderLedger(); renderDash(); renderLedgerDerivedViewsIfActive(); toast('Activity repeated');
}

// ================================================================
// ADD ACTIVITY MODAL
// ================================================================
let actType = null, selFields = {}, actPaidBy = 'owner';
let _actShareTouched = false;

function selectPaidBy(el, val) {
  actPaidBy = val;
  document.querySelectorAll('.pb-btn').forEach(b => b.classList.remove('selected'));
  el.classList.add('selected');
  toggleActivityPayerSelect();
  updateSettlementPreview();
}

function toggleActivityPayerSelect() {
  const wrap = document.getElementById('act-partner-payer-wrap');
  const select = document.getElementById('act-paid-partner');
  if(!wrap || !select) return;
  select.innerHTML = (S.partners || []).map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  if(!select.value) select.value = afmPrimaryPartnerId();
  wrap.classList.toggle('hidden', actPaidBy !== 'partner' || !S.partners?.length);
}

function updateSettlementPreview() {
  const total = parseFloat(document.getElementById('total-cost')?.value)||0;
  const spEl = document.getElementById('settlement-preview');
  if(!spEl) return;
  if(!total || actPaidBy === 'split') { spEl.classList.add('hidden'); return; }
  spEl.classList.remove('hidden');
  const op = afmClampPct(document.getElementById('act-owner-pct')?.value, 50);
  const ownerAmt = Math.round(total * op/100);
  const partnerAmt = total - ownerAmt;
  const partnerName = afmPartnerLabel();
  const isSale = actType === 'Sale';
  if(actPaidBy === 'owner') {
    spEl.innerHTML = isSale ? `→ You received all. You owe partner <b>${fmtRs(partnerAmt)}</b>` : `→ ${esc(partnerName)} owes you <b>${fmtRs(partnerAmt)}</b>`;
    spEl.style.background = 'var(--bll)'; spEl.style.color = 'var(--bl)';
  } else {
    spEl.innerHTML = isSale ? `→ Partner received all. Partner owes you <b>${fmtRs(ownerAmt)}</b>` : `→ You owe ${esc(partnerName)} <b>${fmtRs(ownerAmt)}</b>`;
    spEl.style.background = 'var(--al)'; spEl.style.color = '#856404';
  }
}

function selectedActivityFieldNames() {
  return Object.keys(selFields).map(f => selFields[f].name);
}

function populateActContextSelects() {
  const trig = document.getElementById('act-wx-trigger');
  if(trig) trig.innerHTML = WX_TRIGGERS.map(t=>`<option>${esc(t)}</option>`).join('');
  const at = document.getElementById('act-wx-action-type');
  if(at) at.innerHTML = WX_ACTION_TYPES.map(t=>`<option>${esc(t)}</option>`).join('');
}

function rebuildCycleSelectForAdd(preferredId) {
  const sel = document.getElementById('act-cycle-select');
  if(!sel) return;
  const fields = selectedActivityFieldNames();
  const crop = document.getElementById('act-crop-select')?.value || '';
  const date = document.getElementById('act-date')?.value || '';
  const matches = matchingCyclesForEntry(fields, crop, date);
  const ordered = [...matches, ...(S.cycles||[]).filter(c => !matches.some(m => m.id === c.id))];
  const prev = preferredId !== undefined ? preferredId : sel.value;
  sel.innerHTML = cycleOptionsHtml(prev, ordered);
  if(prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  else if(matches.length === 1) sel.value = matches[0].id;
  else sel.value = '';
  applyCycleShareDefault();
}

// New entries start with the share agreed for the chosen / matching crop cycle (until the user edits the split by hand)
function applyCycleShareDefault() {
  const hint = document.getElementById('act-share-hint');
  if(_actShareTouched) return;
  if(actType === 'Labor (Partner)' || actType === 'Labor (Owner)') { if(hint) hint.textContent = ''; return; }
  const cid = document.getElementById('act-cycle-select')?.value || '';
  const fields = selectedActivityFieldNames();
  const crop = document.getElementById('act-crop-select')?.value || '';
  const date = document.getElementById('act-date')?.value || '';
  const cyc = cid ? (S.cycles || []).find(c => c.id === cid) : (fields.length ? findCycleForActivity({fields, crop, date}) : null);
  const op = cyc ? arrangementOwnerPct(cyc.id) : 50;
  const oe = document.getElementById('act-owner-pct'), pe = document.getElementById('act-partner-pct');
  if(oe) oe.value = op;
  if(pe) pe.value = 100 - op;
  if(hint) hint.textContent = cyc && op !== 50 ? `Using the ${cyc.crop} cycle share: you ${op}% / partner ${100 - op}%` : '';
  try { updateSharePreview(); calcDistribution(); updateSettlementPreview(); } catch(_) {}
}

function toggleActWeatherFields(force) {
  const chk = document.getElementById('act-wx-enabled');
  const isWeather = actType === 'Weather Action';
  if(chk) {
    if(isWeather) chk.checked = true;
    if(force !== undefined) chk.checked = !!force || isWeather;
  }
  const on = !!(chk?.checked || isWeather);
  document.getElementById('act-wx-fields')?.classList.toggle('hidden', !on);
  const cond = document.getElementById('act-wx-conditions');
  if(on && cond && !cond.value) cond.value = getCurrentWeatherSnapshot();
}

function openAddActivity(type) {
  selFields = {};
  activityAttachmentDraft = [];
  actType = null;
  actPaidBy = 'owner';
  _actShareTouched = false;
  try { refreshStockUseSection(); } catch(_) {}
  document.querySelectorAll('.fchip').forEach(c => c.classList.remove('selected'));
  document.querySelectorAll('.atb').forEach(b => b.classList.remove('selected'));
  const de = document.getElementById('act-date'); if(de) de.value = todayStr();
  ['total-cost','act-note','conv-mnd','conv-100kg','conv-kg','act-wx-conditions','act-wx-outcome'].forEach(id => { const e=document.getElementById(id); if(e) e.value=''; });
  populateActContextSelects();
  const wxChk = document.getElementById('act-wx-enabled'); if(wxChk) wxChk.checked = false;
  document.getElementById('act-wx-fields')?.classList.add('hidden');
  // Reset paid-by buttons
  document.querySelectorAll('.pb-btn').forEach(b => b.classList.toggle('selected', b.dataset.val === 'owner'));
  toggleActivityPayerSelect();
  document.getElementById('settlement-preview')?.classList.add('hidden');
  // FIX #31: reset share fields to visible default 50, not blank
  const op=document.getElementById('act-owner-pct'); if(op) op.value='50';
  const pp=document.getElementById('act-partner-pct'); if(pp) pp.value='50';
  document.getElementById('dist-preview').classList.add('hidden');
  rebuildCycleSelectForAdd('');
  document.getElementById('modal-overlay').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  renderActivityAttachmentDraft();
  if(type) selectActType(type);
  else { document.getElementById('step-1').classList.remove('hidden'); document.getElementById('step-2').classList.add('hidden'); }
}

function selectActType(t) {
  actType = t;
  document.querySelectorAll('.atb').forEach(b => b.classList.remove('selected'));
  const btn = document.querySelector(`.atb[data-type="${t}"]`);
  if(btn) btn.classList.add('selected');
  document.getElementById('step-1').classList.add('hidden');
  document.getElementById('step-2').classList.remove('hidden');
  document.getElementById('step2-title').textContent = t + ' — Select Fields';
  const isH = t==='Harvest', isLP = t==='Labor (Partner)', isLO = t==='Labor (Owner)', isWeather = t==='Weather Action';
  document.getElementById('harvest-section').classList.toggle('hidden',!isH);
  document.getElementById('expense-section').classList.toggle('hidden',isH);
  document.getElementById('labor-partner-note').classList.toggle('hidden',!isLP&&!isLO);
  if(isLO) document.getElementById('labor-partner-note').innerHTML='⚠️ This labor cost is <strong>deducted from owner\'s share only</strong>. Partner\'s 50% produce share is not affected.';
  else document.getElementById('labor-partner-note').innerHTML='⚠️ This labor cost is <strong>deducted from partner\'s share only</strong>. Your 50% produce share is not affected.';
  // Reset share override
  const op = document.getElementById('act-owner-pct'), pp = document.getElementById('act-partner-pct');
  if(op) op.value = isLO ? 100 : (isLP ? 0 : 50);
  if(pp) pp.value = isLO ? 0 : (isLP ? 100 : 50);
  _actShareTouched = false;
  refreshStockUseSection();
  rebuildFieldChips();
  rebuildCycleSelectForAdd();
  populateActContextSelects();
  if(isWeather) {
    const at = document.getElementById('act-wx-action-type');
    if(at) at.value = 'Field note';
  }
  toggleActWeatherFields(isWeather);
}

function rebuildFieldChips() {
  const list = document.getElementById('field-select-list');
  list.innerHTML = S.fields.map(f => {
    const tags = [f.saline?'<span class="tag tag-red">Saline</span>':'', f.thaika?'<span class="fcht">Thaika</span>':''].filter(Boolean).join('');
    return `<div class="fchip" data-fid="${f.id}" onclick="toggleField(this,'${f.id}',${f.acres})">
      <div><div class="fchn">${f.saline?'⚠️ ':''}${esc(f.name)}</div><div class="fchm">${f.acres}ac · ${esc(f.location)} · ${esc(f.soil)}</div></div>
      <div style="display:flex;align-items:center;gap:4px">${tags}</div></div>`;
  }).join('');
}

function backToStep1() { document.getElementById('step-1').classList.remove('hidden'); document.getElementById('step-2').classList.add('hidden'); }

function closeModalAct() { document.getElementById('modal-overlay').classList.add('hidden'); document.body.style.overflow=''; }

function toggleField(el, fid, acres) {
  if(selFields[fid]) { delete selFields[fid]; el.classList.remove('selected'); }
  else { selFields[fid] = {name: S.fields.find(f=>f.id===fid)?.name||fid, acres}; el.classList.add('selected'); }
  rebuildCycleSelectForAdd();
  calcDistribution();
}

function calcDistribution() {
  const total = parseFloat(document.getElementById('total-cost')?.value)||0;
  const fields = Object.keys(selFields);
  if(!fields.length || total<=0) { document.getElementById('dist-preview').classList.add('hidden'); return; }
  document.getElementById('dist-preview').classList.remove('hidden');
  const totalAcres = fields.reduce((s,f) => s+selFields[f].acres, 0);
  let html = '';
  let allocated = 0;
  fields.forEach((f, i) => {
    const isLast = i === fields.length - 1;
    const cost = isLast ? (total - allocated) : Math.round(total*(selFields[f].acres/totalAcres));
    allocated += cost;
    html += `<div class="dist-row"><span>${esc(selFields[f].name)}</span><span style="font-weight:600">${fmtRs(cost)}</span></div>`;
  });
  document.getElementById('dist-table').innerHTML = html;
  updateSharePreview();
  updateSettlementPreview();
}

function syncSplit(caller) {
  _actShareTouched = true;
  const opEl = document.getElementById('act-owner-pct');
  const ppEl = document.getElementById('act-partner-pct');
  const warnEl = document.getElementById('split-warn');
  if(!opEl || !ppEl) return;
  const val = parseFloat(caller==='owner' ? opEl.value : ppEl.value) || 0;
  const clamped = Math.min(100, Math.max(0, val));
  if(caller==='owner') { opEl.value = clamped; ppEl.value = 100 - clamped; }
  else { ppEl.value = clamped; opEl.value = 100 - clamped; }
  if(warnEl) warnEl.style.display = 'none';
  updateSharePreview();
}

function eaSyncSplit(caller) {
  const opEl = document.getElementById('ea-owner');
  const ppEl = document.getElementById('ea-partner');
  if(!opEl || !ppEl) return;
  const val = parseFloat(caller==='owner' ? opEl.value : ppEl.value) || 0;
  const clamped = Math.min(100, Math.max(0, val));
  if(caller==='owner') { opEl.value = clamped; ppEl.value = 100 - clamped; }
  else { ppEl.value = clamped; opEl.value = 100 - clamped; }
}

function updateSharePreview() {
  const total = parseFloat(document.getElementById('total-cost')?.value)||0;
  const op = afmClampPct(document.getElementById('act-owner-pct')?.value, 50);
  const pp = 100-op;
  if(document.getElementById('act-partner-pct')) document.getElementById('act-partner-pct').value = pp;
  const isLP = actType==='Labor (Partner)';
  document.getElementById('owner-share').textContent = isLP ? fmtRs(0) : fmtRs(total*op/100);
  document.getElementById('partner-share').textContent = isLP ? fmtRs(total)+' (from partner)' : fmtRs(total*pp/100);
}

function saveActivity() {
  const fields = Object.keys(selFields);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const isH = actType==='Harvest', isLP = actType==='Labor (Partner)', isLO = actType==='Labor (Owner)', isIrr = actType==='Irrigation', isWeather = actType==='Weather Action';
  let amount, unit;
  if(isH) {
    amount = parseFloat(document.getElementById('conv-mnd')?.value)||0;
    unit = 'Maund';
    if(!amount) { toast('⚠️ Enter yield in Maund'); return; }
  } else {
    amount = Math.max(0, parseFloat(document.getElementById('total-cost')?.value)||0);
    unit = 'money';
    if(!isIrr && !isWeather && !amount) { toast('⚠️ Enter amount'); return; }
  }
  const _opRaw = parseFloat(document.getElementById('act-owner-pct')?.value);
  const op = Number.isFinite(_opRaw) ? Math.min(100, Math.max(0, _opRaw)) : 50;
  const pp = 100-op;
  const fieldNames = fields.map(f => selFields[f].name);
  const wxEnabled = document.getElementById('act-wx-enabled')?.checked || isWeather;
  const note = (document.getElementById('act-note')?.value||'').trim();
  const newAct = {
    id: uid(), type: actType,
    fields: fieldNames,
    crop: document.getElementById('act-crop-select')?.value||'',
    cycleId: document.getElementById('act-cycle-select')?.value || '',
    amount, unit,
    date: document.getElementById('act-date')?.value || todayStr(),
    note: note || (isWeather ? (document.getElementById('act-wx-action-type')?.value || '') : ''),
    ownerPct: isLO?100:(isLP?0:op),
    partnerPct: isLO?0:(isLP?100:pp),
    laborPartnerOnly: isLP,
    laborOwnerOnly: isLO,
    paidBy: (isH || unit==='Maund') ? undefined : actPaidBy,
    paidByPartnerId: actPaidBy === 'partner' ? (document.getElementById('act-paid-partner')?.value || afmPrimaryPartnerId()) : '',
    weatherTrigger: wxEnabled ? (document.getElementById('act-wx-trigger')?.value || '') : '',
    weatherActionType: wxEnabled ? (document.getElementById('act-wx-action-type')?.value || '') : '',
    weatherConditions: wxEnabled ? (document.getElementById('act-wx-conditions')?.value.trim() || '') : '',
    weatherOutcome: wxEnabled ? (document.getElementById('act-wx-outcome')?.value.trim() || '') : '',
    attachments: activityAttachmentDraft.slice(),
  };
  if(!newAct.cycleId) {
    const inferred = findCycleForActivity(newAct);
    if(inferred) newAct.cycleId = inferred.id;
  }
  let stockItem = null, stockQty = 0;
  const stockId = (!isH && STOCK_CATEGORY_BY_TYPE[actType]) ? (document.getElementById('stock-item')?.value || '') : '';
  if(stockId) {
    stockItem = (S.inventory || []).find(i => i.id === stockId) || null;
    stockQty = parseFloat(document.getElementById('stock-qty')?.value) || 0;
    if(stockItem && !(stockQty > 0)) { toast('⚠️ Enter how much stock was used'); return; }
    if(stockItem && stockItem.qty !== null && stockItem.qty !== undefined && stockQty > stockItem.qty &&
       !confirm(`Only ${stockItem.qty} ${stockItem.unit || ''} of ${stockItem.name} is in stock, but you entered ${stockQty}.\n\nUse it anyway? Stock will show a negative balance.`)) return;
    if(stockItem) newAct.inventoryUse = {itemId: stockItem.id, name: stockItem.name, qty: stockQty, unit: stockItem.unit || '', unitCost: parseFloat(document.getElementById('stock-unit-cost')?.value) || stockItem.costPerUnit || 0};
  }
  if(isH) {
    const _hp = parseFloat(document.getElementById('harvest-price')?.value) || 0;
    const _disp = document.getElementById('harvest-disposition')?.value || 'Storage';
    newAct.allocation = _disp === 'Sale' ? 'Sale' : 'Store';
    newAct.soldQty = _disp === 'Sale' ? amount : 0;
    if(_hp > 0 && _disp === 'Sale') newAct.saleRate = _hp;
    const regKg = yieldRegisterOverlapKg(fieldNames, newAct.crop, newAct.date);
    if(regKg > 0 && !confirm(`The Harvest Register already holds ${round1(regKg)} kg (${round1(kgToMaund(regKg))} Mnd) of ${newAct.crop || 'this crop'} on ${fmtDate(newAct.date)} for these fields.\n\nAdding it here as well will count the same yield twice. Add anyway?`)) return;
  }
  syncCycleFromActivity(newAct);
  S.activities.unshift(newAct);
  if(stockItem) consumeInventory(stockItem, stockQty, newAct);
  // FIX #6: auto-create matching Sale activity if harvest disposition = Sale and price entered
  if(isH) {
    const harvestPrice = parseFloat(document.getElementById('harvest-price')?.value)||0;
    const disposition  = document.getElementById('harvest-disposition')?.value||'Storage';
    if(harvestPrice > 0 && disposition === 'Sale') {
      const saleAct = {
        id: uid(), type:'Sale',
        fields: fieldNames,
        crop: document.getElementById('act-crop-select')?.value||'',
        cycleId: newAct.cycleId || '',
        amount: Math.round(amount * harvestPrice),
        unit: 'money', isMoney: true,
        date: document.getElementById('act-date')?.value || todayStr(),
        note: `${amount} Mnd @ ${fmtRs(harvestPrice)}/Mnd`,
        ownerPct: op, partnerPct: 100-op,
        laborPartnerOnly: false, laborOwnerOnly: false,
        paidBy: 'owner',
      };
      const _buyer = (document.getElementById('harvest-buyer')?.value || '').trim();
      if(_buyer && typeof khLinkHarvestSale === 'function') {
        khLinkHarvestSale(saleAct, {buyer:_buyer, received:parseFloat(document.getElementById('harvest-received')?.value)||0, dueDate:document.getElementById('harvest-due')?.value||'', qty:amount, rate:harvestPrice});
      }
      ['harvest-buyer','harvest-received','harvest-due'].forEach(id => { const el = document.getElementById(id); if(el) el.value = ''; });
      syncCycleFromActivity(saleAct);
      S.activities.unshift(saleAct);
    }
  }
  save(); closeModalAct(); toast('✅ Activity saved'); showPage(newAct && newAct.type === 'Harvest' ? 'harvest-ledger' : 'ledger'); renderDash();
}

// ================================================================
// LABOR SHARE MODULE
// ================================================================
let laborFracSel = '1/8';

function selectLaborFrac(el, frac) {
  laborFracSel = frac;
  document.querySelectorAll('.ls-frac').forEach(e => e.classList.remove('selected'));
  el.classList.add('selected');
  calcLaborShare();
}

function calcLaborShare() {
  const produce = parseFloat(document.getElementById('ls-produce')?.value)||0;
  const customFrac = document.getElementById('ls-custom')?.value||'';
  let frac;
  if(customFrac) {
    const parts = customFrac.split('/');
    frac = parts.length===2 ? parseFloat(parts[0])/parseFloat(parts[1]) : parseFloat(customFrac);
  } else {
    const parts = laborFracSel.split('/');
    frac = parseFloat(parts[0])/parseFloat(parts[1]);
  }
  if(!produce || !frac) return;
  const ownerShare = produce/2;
  const partnerRaw = produce/2;
  const laborShare = partnerRaw * frac;
  const partnerFinal = partnerRaw - laborShare;
  document.getElementById('ls-result').innerHTML =
    `Total: <b>${produce} Mnd/Rs</b><br>Owner (unchanged): <b>${ownerShare.toFixed(2)}</b><br>Labor share (${customFrac||laborFracSel}): <b style="color:var(--rd)">${laborShare.toFixed(2)}</b><br>Partner final: <b>${partnerFinal.toFixed(2)}</b>`;
}

// ================================================================
// MAUND CONVERTER
// ================================================================
function convertFrom(unit) {
  const m = document.getElementById('conv-mnd'), k1 = document.getElementById('conv-100kg'), kg = document.getElementById('conv-kg');
  if(unit==='mnd') { const v=parseFloat(m.value)||0; k1.value=v?(v/2.5).toFixed(2):''; kg.value=v?(v*40).toFixed(1):''; }
  else if(unit==='100kg') { const v=parseFloat(k1.value)||0; m.value=v?(v*2.5).toFixed(2):''; kg.value=v?(v*100).toFixed(1):''; }
  else { const v=parseFloat(kg.value)||0; m.value=v?(v/40).toFixed(2):''; k1.value=v?(v/100).toFixed(2):''; }
}

// ================================================================
// CYCLES
// ================================================================
const STATUS_CLASS = {
  planned:'spl', land_prep:'slp', sowed:'ssw', transplanted:'str',
  flowering:'sfl', fruiting:'sfr', harvesting:'shv', completed:'sdn'
};
const STATUS_LABEL = {
  planned:'📋 Planned', land_prep:'🚜 Land Prepared', sowed:'🌱 Sowed',
  transplanted:'🌿 Transplanted', flowering:'🌸 Flowering',
  fruiting:'🍃 Fruiting', harvesting:'🌾 Harvesting', completed:'✅ Completed'
};
const STATUS_EMOJI = {
  planned:'📋', land_prep:'🚜', sowed:'🌱', transplanted:'🌿',
  flowering:'🌸', fruiting:'🍃', harvesting:'🌾', completed:'✅'
};
const STATUS_ORDER = ['planned','land_prep','sowed','transplanted','flowering','fruiting','harvesting','completed'];
function statusPct(s) {
  const i = STATUS_ORDER.indexOf(s);
  return i<0 ? 0 : Math.round(i/(STATUS_ORDER.length-1)*100);
}

function renderCycles() {
  const el = document.getElementById('cycles-list');
  if(!S.cycles.length) {
    el.innerHTML='<div style="text-align:center;padding:40px 20px;color:var(--g4)"><div style="font-size:40px">🌱</div><div style="font-size:14px;margin-top:8px">No cycles yet. Tap + New Cycle to add.</div></div>';
    return;
  }
  // Sort: active stages first, completed last
  const sorted = [...S.cycles].sort((a,b) => {
    const ai=STATUS_ORDER.indexOf(a.status), bi=STATUS_ORDER.indexOf(b.status);
    if(a.status==='completed' && b.status!=='completed') return 1;
    if(b.status==='completed' && a.status!=='completed') return -1;
    return bi-ai;
  });
  el.innerHTML = sorted.map(c => {
    const pct = statusPct(c.status);
    const curIdx = STATUS_ORDER.indexOf(c.status);
    const live = getCycleProfitability(c);
    const hasLedger = live.rev > 0 || live.exp > 0 || live.harvestMnd > 0;
    const displayYield = hasLedger && live.harvestMnd ? live.harvestMnd : (c.targetYield||'—');
    const displayCost = hasLedger ? live.exp : (c.totalCost||0);
    const displayOwnerNet = hasLedger ? live.ownerNet : (c.ownerProfit||0);
    // Step tracker — compact dots
    const steps = STATUS_ORDER.map((s,i) => {
      const done = i<=curIdx;
      const cur = i===curIdx;
      return `<div style="display:flex;flex-direction:column;align-items:center;flex:1;min-width:0">
        <div style="width:${cur?18:12}px;height:${cur?18:12}px;border-radius:50%;background:${done?(cur?'var(--gm)':'var(--gl)'):'var(--g2)'};display:flex;align-items:center;justify-content:center;font-size:${cur?9:7}px;transition:all .2s;flex-shrink:0">${done?'✓':''}</div>
        ${cur?`<div style="font-size:8px;color:var(--gm);font-weight:700;margin-top:2px;text-align:center;line-height:1.2;max-width:30px">${STATUS_LABEL[s].replace(/^\S+\s/,'')}</div>`:''}
      </div>`;
    }).join(`<div style="height:2px;background:${curIdx>0?'var(--gl)':'var(--g2)'};flex:0.3;margin-top:${curIdx>0?5:4}px;align-self:flex-start;margin-top:7px"></div>`);

    return `<div class="cycle-card">
      <div class="cc-head">
        <div>
          <div class="cc-crop">${c.emoji} ${c.crop}</div>
          <div class="cc-field">${c.fields.join(', ')}</div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:5px">
          <div class="cc-status ${STATUS_CLASS[c.status]||'spl'}">${STATUS_LABEL[c.status]||c.status}</div>
          <div style="font-size:10px;color:var(--g4)">${pct}% complete</div>
        </div>
      </div>

      <!-- Step tracker -->
      <div style="display:flex;align-items:flex-start;padding:10px 0 6px;overflow:hidden">${steps}</div>

      <!-- Progress bar -->
      <div class="pbar" style="margin-bottom:4px"><div class="pf" style="width:${pct}%;transition:width .4s"></div></div>

      ${c.start||c.harvest?`<div class="pdates"><span>${c.start?fmtDate(c.start):'—'}</span><span>${c.harvest?'Est. '+fmtDate(c.harvest):'—'}</span></div>`:''}

      <div class="cc-meta">
        <div><div class="cmv">${displayYield} Mnd</div><div class="cml">${hasLedger&&live.harvestMnd?'Ledger':'Target'} Yield</div></div>
        <div><div class="cmv">${displayCost?fmtRs(displayCost):'—'}</div><div class="cml">Ledger Cost</div></div>
        <div><div class="cmv">${displayOwnerNet?fmtRs(displayOwnerNet):'—'}</div><div class="cml">Owner Net</div></div>
      </div>

      <!-- Quick status advance + actions -->
      <div style="display:flex;gap:4px;margin-top:10px;flex-wrap:wrap">
        ${curIdx<STATUS_ORDER.length-1?`<button onclick="advanceStatus('${c.id}')" style="flex:2;padding:8px;background:var(--gp);color:var(--gm);border:1.5px solid var(--gl);border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;font-family:var(--fn)">→ ${STATUS_LABEL[STATUS_ORDER[curIdx+1]]}</button>`:''}
        <button class="edit-btn" onclick="openCycleModal('${c.id}')" style="flex:1">✏️ Edit</button>
        <button class="edit-btn" style="background:var(--gp);color:var(--gm)" onclick="cloneCycle('${c.id}')">🔁</button>
        <button class="del-btn" onclick="deleteCycle('${c.id}')">🗑</button>
      </div>
      <div style="display:flex;gap:4px;margin-top:5px">
        <button onclick="generateCycleTasks('${c.id}')" style="flex:1;padding:8px;background:var(--bll);color:var(--bl);border:1.5px solid var(--bl);border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;font-family:var(--fn)">📋 Generate Tasks</button>
        <button onclick="renderCycleProfitability('${c.id}')" style="flex:1;padding:8px;background:var(--gp);color:var(--gd);border:1.5px solid var(--gl);border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;font-family:var(--fn)">📊 Live P&L</button>
      </div>
    </div>`;
  }).join('');
}

function cloneCycle(id) {
  const c = S.cycles.find(x => x.id===id);
  if(!c) return;
  const clone = {...c, id:uid(), status:'planned', start:'', harvest:''};
  S.cycles.push(clone);
  save(); renderCycles(); renderDash(); toast('🔁 Cycle cloned — edit dates to schedule');
}

function advanceStatus(id) {
  const c = S.cycles.find(x=>x.id===id);
  if(!c) return;
  const cur = STATUS_ORDER.indexOf(c.status);
  if(cur<0||cur>=STATUS_ORDER.length-1) return;
  c.status = STATUS_ORDER[cur+1];
  save(); renderCycles(); renderDash();
  toast(`✅ ${c.emoji} ${c.crop} → ${STATUS_LABEL[c.status]}`);
}

function deleteCycle(id) {
  const c = S.cycles.find(x=>x.id===id);
  if(!c) return;
  if(confirm(`Delete "${c.crop}" cycle on ${c.fields.join(', ')}?\nThis cannot be undone.`)) {
    S.cycles = S.cycles.filter(x=>x.id!==id);
    save(); renderCycles(); renderDash(); toast('Cycle deleted');
  }
}

function openCycleModal(id) {
  editingId = id||null;
  const c = id ? S.cycles.find(x=>x.id===id) : null;
  const cropOpts = S.crops.map(cr=>`<option value="${cr.name}" ${c?.crop===cr.name?'selected':''}>${cr.emoji} ${cr.name}</option>`).join('');
  const fieldChecks = S.fields.map(f=>`<label style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--g1);cursor:pointer"><input type="checkbox" class="cy-fchk" value="${esc(f.name)}" ${(c?.fields||[]).includes(f.name)?'checked':''} style="width:18px;height:18px;accent-color:var(--gm)"><span style="font-size:14px">${esc(f.name)} <span style="color:var(--g4);font-size:11px">${esc(f.location)} · ${f.acres}ac</span></span></label>`).join('');
  const statusOpts = STATUS_ORDER.map(v=>`<option value="${v}" ${(c?.status||'planned')===v?'selected':''}>${STATUS_LABEL[v]}</option>`).join('');
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Cycle' : 'New Crop Cycle';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Crop</label><select class="fsel" id="cy-crop">${cropOpts}</select></div>
    <div class="fg"><label class="fl">Select Fields</label>${fieldChecks}</div>
    <div class="frow">
      <div class="fg"><label class="fl">Sow Date</label><input class="fi" type="date" id="cy-start" value="${c?.start||''}"></div>
      <div class="fg"><label class="fl">Est. Harvest</label><input class="fi" type="date" id="cy-harvest" value="${c?.harvest||''}"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Target Yield (Mnd)</label><input class="fi" type="number" id="cy-yield" value="${c?.targetYield||''}" placeholder="e.g. 25"></div>
      <div class="fg"><label class="fl">Status</label><select class="fsel" id="cy-status">${statusOpts}</select></div>
    </div>
    <div style="background:var(--al);border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-bottom:10px">
      <div style="font-size:12px;font-weight:700;color:#856404;margin-bottom:6px">🤝 Share arrangement for this crop</div>
      <div class="frow">
        <div class="fg"><label class="fl">Your share %</label><input class="fi" type="number" id="cy-owner-pct" min="0" max="100" value="${c ? arrangementOwnerPct(c.id) : 50}" oninput="cySyncShare('owner')"></div>
        <div class="fg"><label class="fl">Partner share %</label><input class="fi" type="number" id="cy-partner-pct" min="0" max="100" value="${c ? 100 - arrangementOwnerPct(c.id) : 50}" oninput="cySyncShare('partner')"></div>
      </div>
      <div style="font-size:11px;color:var(--g4);line-height:1.5">New entries for this crop start with this split. It also decides each side's share of the harvest and of grain taken home.</div>
      ${c && cycleShareEntryCount(c) ? `<label style="display:flex;align-items:flex-start;gap:8px;margin-top:8px;font-size:12px;cursor:pointer"><input type="checkbox" id="cy-apply-share" style="width:17px;height:17px;margin-top:1px;accent-color:var(--gm)"><span>Also change the split on the <b>${cycleShareEntryCount(c)}</b> existing entries of this cycle (labour-only entries keep their own rule)</span></label>` : ''}
    </div>
    <div style="font-size:11px;color:var(--g4);margin:2px 0 10px;line-height:1.5">Cost, harvest and owner net are calculated from ledger + entries. Use the main + button for seed, fertilizer, spray, irrigation, harvest, sale and labor.</div>
    <button class="btn-p mt8" onclick="saveCycleModal()">💾 ${id?'Update':'Create'} Cycle</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function cySyncShare(caller) {
  const o = document.getElementById('cy-owner-pct'), p = document.getElementById('cy-partner-pct');
  if(!o || !p) return;
  const v = Math.min(100, Math.max(0, parseFloat(caller === 'owner' ? o.value : p.value) || 0));
  if(caller === 'owner') { o.value = v; p.value = 100 - v; } else { p.value = v; o.value = 100 - v; }
}

function cycleShareEntryCount(c) {
  return (S.activities || []).filter(a => activityBelongsToCycle(a, c) && !a.laborPartnerOnly && !a.laborOwnerOnly).length;
}

// Rewrite the owner/partner split of a cycle's existing entries (labour-only entries are left alone)
function applyCycleShareToEntries(cycle, ownerPct) {
  let n = 0;
  (S.activities || []).forEach(a => {
    if(!activityBelongsToCycle(a, cycle) || a.laborPartnerOnly || a.laborOwnerOnly) return;
    a.ownerPct = ownerPct; a.partnerPct = 100 - ownerPct; n++;
  });
  return n;
}

function saveCycleModal() {
  const cropName = document.getElementById('cy-crop').value;
  const crop = S.crops.find(c=>c.name===cropName);
  const fields = [...document.querySelectorAll('.cy-fchk:checked')].map(x=>x.value);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const existing = editingId ? S.cycles.find(c=>c.id===editingId) : null;
  const _shareRaw = parseFloat(document.getElementById('cy-owner-pct')?.value);
  const shareOwner = Number.isFinite(_shareRaw) ? Math.min(100, Math.max(0, _shareRaw)) : 50;
  const prevShare = existing ? arrangementOwnerPct(existing.id) : 50;
  const rec = {
    ...(existing || {}),
    id: editingId||uid(),
    crop: cropName,
    emoji: crop?.emoji||'🌱',
    fields,
    start: document.getElementById('cy-start').value,
    harvest: document.getElementById('cy-harvest').value,
    targetYield: parseFloat(document.getElementById('cy-yield').value)||0,
    totalCost: existing?.totalCost || 0,
    ownerProfit: existing?.ownerProfit || 0,
    status: document.getElementById('cy-status').value,
    ownerPct: shareOwner,
    partnerPct: 100 - shareOwner,
  };
  if(editingId) S.cycles = S.cycles.map(c=>c.id===editingId?rec:c);
  else S.cycles.push(rec);
  let applied = 0;
  if(document.getElementById('cy-apply-share')?.checked) {
    applied = applyCycleShareToEntries(rec, shareOwner);
    recordAuditTrail('cycleShare', rec.id, 'update', {ownerPct: prevShare}, {ownerPct: shareOwner, entriesChanged: applied});
  }
  save(); closeGenericModal(); renderCycles(); renderDash(); renderLedgerDerivedViewsIfActive();
  toast(editingId ? (applied ? `✅ Cycle updated - split changed on ${applied} entries` : '✅ Cycle updated') : '✅ Cycle created'); editingId=null;
}



// ================================================================
// ANALYTICS
// ================================================================
function renderAnalytics() {
  const fin = farmFinancialSummary();
  document.getElementById('an-revenue').textContent=fmtRs(fin.rev);
  document.getElementById('an-expenses').textContent=fmtRs(fin.totalExp);
  document.getElementById('an-profit').textContent=fmtRs(fin.net);
  document.getElementById('an-roi').textContent=(fin.totalExp>0?Math.round(fin.net/fin.totalExp*100):0)+'%';
  document.getElementById('pr-produce').textContent=fmtRs(fin.partnerRev);
  document.getElementById('pr-exp').textContent='-'+fmtRs(fin.partnerExp-fin.pLab);
  document.getElementById('pr-labor').textContent='-'+fmtRs(fin.pLab);
  document.getElementById('pr-net').innerHTML='<strong>'+fmtRs(fin.partnerNet)+'</strong>';
  renderMandiPrices();
  renderFieldBenchmarkChart();
  renderFieldPL();
  renderSeasonYieldComparison();
}

function renderFieldBenchmarkChart() {
  const sorted = S.fields.filter(f => Number.isFinite(f.profitPerAcre)).sort((a,b) => b.profitPerAcre-a.profitPerAcre);
  const max = sorted[0]?.profitPerAcre||1;
  const html = sorted.map((f,i) => {
    const h = Math.round(f.profitPerAcre/max*90);
    const color = i===sorted.length-1 ? 'var(--rd)' : (i<=1 ? 'var(--gl)' : 'var(--am)');
    return `<div class="bar-group"><div class="bvx">${afmFmtK(f.profitPerAcre)}</div><div class="bar" style="height:${h}px;background:${color}"></div><div class="blx">${f.name.split(' ')[0]}</div></div>`;
  }).join('');
  document.getElementById('field-bench-chart').innerHTML = html;
}

const MANDI_DEFAULT = {'Mung Bean':{price:7500,market:'Multan'},'Wheat':{price:3900,market:'Layyah'},'Cotton':{price:2800,market:'Multan'},'Rice':{price:3200,market:'DG Khan'},'Sunflower':{price:1800,market:'Multan'},'Canola':{price:5500,market:'Multan'}};

function afmMandiProfileKey() {
  const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
  return [settings.marketCountry || 'Pakistan', settings.marketRegion || settings.locationName || '', settings.currency || 'PKR', settings.agronomyRegion || 'south-punjab'].join('|').toLowerCase();
}

function afmMandiOverridesForProfile() {
  if(!S.mandiOverrides || typeof S.mandiOverrides !== 'object' || Array.isArray(S.mandiOverrides)) S.mandiOverrides = {};
  if(!S.mandiOverridesByProfile || typeof S.mandiOverridesByProfile !== 'object' || Array.isArray(S.mandiOverridesByProfile)) S.mandiOverridesByProfile = {};
  S.dataMeta = S.dataMeta || {};
  const key = afmMandiProfileKey();
  const previousKey = S.dataMeta.mandiOverrideProfileKey || '';
  let changed = false;
  if(previousKey && previousKey !== key && Object.keys(S.mandiOverrides).length) {
    S.mandiOverridesByProfile[previousKey] = {...S.mandiOverrides};
    changed = true;
  } else if(!previousKey && Object.keys(S.mandiOverrides).length && !S.mandiOverridesByProfile[key]) {
    S.mandiOverridesByProfile[key] = {...S.mandiOverrides};
    changed = true;
  }
  const current = S.mandiOverridesByProfile[key] || {};
  if(previousKey !== key || JSON.stringify(S.mandiOverrides) !== JSON.stringify(current)) changed = true;
  S.mandiOverrides = {...current};
  S.mandiOverridesByProfile[key] = {...current};
  S.dataMeta.mandiOverrideProfileKey = key;
  if(changed && typeof save === 'function') save();
  return S.mandiOverrides;
}

function afmSetMandiOverride(crop, price) {
  const value = Number(price);
  if(!String(crop || '').trim() || !Number.isFinite(value) || value <= 0) return false;
  const overrides = afmMandiOverridesForProfile();
  overrides[String(crop)] = value;
  S.mandiOverridesByProfile[afmMandiProfileKey()] = {...overrides};
  save();
  return true;
}

function afmHasBuiltInMandiPrices() {
  return afmCurrencyLabel() === 'PKR' && typeof MARKET_INTEL !== 'undefined' && !!MARKET_INTEL.isSouthPunjabMarket?.();
}

function renderMandiPrices() {
  const el = document.getElementById('mandi-list');
  if(!el) return;
  const overrides = afmMandiOverridesForProfile();
  const showDefaults = afmHasBuiltInMandiPrices();
  const crops = [...new Set([...(showDefaults ? Object.keys(MANDI_DEFAULT) : []), ...Object.keys(overrides)])];
  if(!crops.length) {
    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const area = settings.marketRegion || settings.locationName || settings.marketCountry || 'your market';
    el.innerHTML = `<div style="padding:12px;font-size:12px;color:var(--g4);line-height:1.5">No built-in estimates are configured for ${esc(area)}. Add local prices in Settings or use the Market Intelligence page when a regional source is available.</div>`;
    return;
  }
  const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
  const localMarket = settings.marketRegion || settings.locationName || 'Local market';
  el.innerHTML = crops.map(crop => {
    const data = MANDI_DEFAULT[crop] || {};
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, crop);
    const price = hasOverride ? Number(overrides[crop]) : Number(data.price);
    const market = hasOverride && !showDefaults ? localMarket : (data.market || localMarket);
    return `<div class="mandi-row"><div><div style="font-size:14px;font-weight:500">${esc(crop)}</div><div style="font-size:11px;color:var(--g4)">${esc(market)}</div></div><div style="display:flex;align-items:center;gap:8px"><div style="text-align:right"><div style="font-size:15px;font-weight:700;color:var(--gm)">${Number.isFinite(price)?fmtRs(price):'—'}</div><div style="font-size:10px;color:var(--g4)">per Maund</div></div><button class="mandi-edit" onclick="editMandi(decodeURIComponent('${argEnc(crop)}'),${Number.isFinite(price)?price:0})">Edit</button></div></div>`;
  }).join('');
}

function editMandi(crop, cur) {
  const v = prompt(`Price for ${crop} (${afmCurrencyLabel()}/Maund):\nCurrent: ${fmtRs(cur)}`, cur);
  if(v && afmSetMandiOverride(crop, v)) { renderMandiPrices(); toast(`${crop} updated`); }
}

// ================================================================
// WHATSAPP PARTNER REPORT
// ================================================================
function copyWhatsAppReport() {
  const today = new Date().toLocaleDateString('en-PK',{day:'numeric',month:'long',year:'numeric'});
  const fin = farmFinancialSummary();
  const partnerName = afmPartnerLabel();
  let r = `🌾 *${(typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')} — Partner Report*\n`;
  r += `📅 ${today} | ${S.season}\n\n`;
  r += `👤 Partner: ${partnerName}\n\n`;
  r += `📊 *Settlement Summary*\n━━━━━━━━━━━━━━━━━\n`;
  r += `Partner Produce Share: ${fmtRs(fin.partnerRev)}\n`;
  r += `Less Expense Share: -${fmtRs(fin.partnerExp-fin.pLab)}\n`;
  r += `Less Labor Deductions: -${fmtRs(fin.pLab)}\n`;
  r += `━━━━━━━━━━━━━━━━━\n*Net Partner: ${fmtRs(fin.partnerNet)}*\n\n`;
  const active = S.cycles.filter(c=>c.status!=='completed');
  if(active.length) { r += `🌱 *Active Crops:*\n`; active.forEach(c=>{r+=`• ${c.emoji} ${c.crop} — ${c.fields.join('+')} [${STATUS_LABEL[c.status]}]\n`;}); r+='\n'; }
  r += `📝 *Last 5 Activities:*\n`;
  S.activities.slice(0,5).forEach(a=>{r+=`• ${fmtDate(a.date)} — ${a.type} — ${a.fields.join('+')} — ${a.unit==='Maund'?a.amount+' Mnd':fmtRs(a.amount)}\n`;});
  r += `\n_${(typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get('farmName') : 'Villicus')}_`;
  if(navigator.clipboard?.writeText) navigator.clipboard.writeText(r).then(()=>toast('✅ Copied — paste in WhatsApp')).catch(()=>fbCopy(r));
  else fbCopy(r);
}
function fbCopy(text) { const ta=document.createElement('textarea'); ta.value=text; ta.style.cssText='position:fixed;opacity:0;top:0;left:0'; document.body.appendChild(ta); ta.focus(); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); toast('✅ Copied — paste in WhatsApp'); }

// ================================================================
// MANAGEMENT — FIELDS / PARTNERS / CROPS
// ================================================================
let mgmtSection = 'fields';
let editingId = null;

function renderMgmt(section) {
  mgmtSection = section;
  document.querySelectorAll('#page-mgmt .section-tab').forEach(t => t.classList.remove('active'));
  const tab = document.getElementById('mgmt-tab-'+section);
  if(tab) tab.classList.add('active');
  if(section==='fields') renderMgmtFields();
  else if(section==='partners') renderMgmtPartners();
  else if(section==='crops2') renderMgmtCrops();
}

// ================================================================
// MASTER DATA FIELDS — one place to review and manage field records
// ================================================================
let _fieldLocFilter = 'all';

function renderFieldsPage(locFilter) {
  renderMgmtFields(locFilter);
}

function filterFieldsPage(el, loc) {
  renderMgmtFields(loc);
}

function renderMgmtFields(locFilter) {
  if(locFilter !== undefined) _fieldLocFilter = locFilter;
  const content = document.getElementById('mgmt-content');
  if(!content) return;
  const locations = [...new Set((S.fields || []).map(f=>String(f.location || '')))].sort((a,b)=>a.localeCompare(b));
  const filtered = _fieldLocFilter === 'all' ? (S.fields || [])
    : _fieldLocFilter === '__unassigned__' ? (S.fields || []).filter(f=>!String(f.location || '').trim())
    : (S.fields || []).filter(f=>String(f.location || '') === _fieldLocFilter);
  const locationArgs = loc => encodeURIComponent(loc || '__unassigned__');
  const filterHtml = `<div class="loc-filters" id="mgmt-fields-loc-filters"><div class="lp ${_fieldLocFilter==='all'?'active':''}" onclick="renderMgmtFields('all')">All</div>${locations.map(loc=>{
    const value = loc || '__unassigned__';
    return `<div class="lp ${_fieldLocFilter===value?'active':''}" onclick="renderMgmtFields(decodeURIComponent('${locationArgs(loc)}'))">${esc(loc || 'Unassigned')}</div>`;
  }).join('')}</div>`;
  const soilBadge = soil => soil === 'saline' ? '<span class="bsl">⚠ Saline</span>'
    : soil === 'fertile' ? '<span class="bfe">Fertile</span>'
    : soil ? `<span class="bso">${esc(String(soil).charAt(0).toUpperCase()+String(soil).slice(1))}</span>` : '';
  const byLocation = {};
  filtered.forEach(field => { const key = String(field.location || 'Unassigned location'); (byLocation[key] ||= []).push(field); });
  let cards = '';
  Object.entries(byLocation).forEach(([location, fields]) => {
    cards += `<div class="location-label">📍 ${esc(location)}</div>`;
    fields.forEach(f => {
      const profitColor = Number.isFinite(f.profitPerAcre) && f.profitPerAcre < 10000 ? 'color:var(--rd)' : '';
      const yieldColor = Number.isFinite(f.yieldPerAcre) && f.yieldPerAcre < 5 ? 'color:var(--rd)' : '';
      cards += `<div class="card">
        <div class="field-card-head">
          <div><div class="fcn">${esc(f.name)}</div><div class="fcl">${esc(f.location || 'Unassigned location')}</div></div>
          <div style="text-align:right"><div class="fcs">${Number(f.acres)||0} Acres</div><div class="fbadges">${f.thaika?'<span class="bth">Thaika</span>':''}${soilBadge(f.soil)}${f.saline?'<span class="bsl">Saline water</span>':''}</div><div style="display:flex;gap:5px;justify-content:flex-end;margin-top:7px"><button class="edit-btn" onclick="openFieldModal('${esc(f.id)}')">Edit</button><button class="del-btn" onclick="deleteField('${esc(f.id)}')">Del</button></div></div>
        </div>
        <div class="field-stats-row">
          <div class="fst"><div class="fsv">${afmFmtK(f.costPerAcre, afmCurrencyLabel()+' ')}</div><div class="fsl">Cost/Acre</div></div>
          <div class="fst"><div class="fsv" style="${yieldColor}">${Number.isFinite(f.yieldPerAcre) ? f.yieldPerAcre+' Mnd' : '—'}</div><div class="fsl">Yield/Acre</div></div>
          <div class="fst"><div class="fsv" style="${profitColor}">${Number.isFinite(f.profitPerAcre) ? '+'+afmFmtK(f.profitPerAcre, afmCurrencyLabel()+' ') : '—'}</div><div class="fsl">Profit/Acre</div></div>
        </div>
        ${f.saline?`<div class="fw fw-saline">⚠️ Saline — ${esc(f.notes||'Apply gypsum 2 bags/acre before next crop.')}</div>`:''}
        ${f.thaika?`<div class="fw fw-thaika">🏡 Thaika — Rent ${fmtRs(f.rent||0)}/season (50/50 shared expense)</div>`:''}
        ${!f.saline&&!f.thaika&&f.notes?`<div class="fw" style="background:var(--g1);color:var(--g4)">${esc(f.notes)}</div>`:''}
      </div>`;
    });
  });
  if(!filtered.length) cards = '<div style="text-align:center;padding:32px 20px;color:var(--g4)"><div style="font-size:36px">🌾</div><div style="font-size:14px;margin-top:8px">No fields found. Add a field to define your farm structure.</div></div>';
  document.getElementById('mgmt-content').innerHTML = `
    <div style="padding:0 16px 10px;font-size:11px;color:var(--g4)">Field records include location, acreage, soil and salinity, lease details, and performance estimates.</div>
    ${filterHtml}
    <div id="mgmt-fields-list" style="padding:0 12px">${cards}</div>
    <div style="padding:8px 12px"><button class="btn-add" onclick="openFieldModal()">+ Add Field</button></div>`;
}

function renderMgmtPartners() {
  document.getElementById('mgmt-content').innerHTML = `
    <div class="mgmt-list" id="mgmt-partners-list"></div>
    <div style="padding:8px 12px"><button class="btn-add" onclick="openPartnerModal()">+ Add Partner</button></div>`;
  const el = document.getElementById('mgmt-partners-list');
  el.innerHTML = S.partners.map(p => {
    const fNames = (p.assignedFields||[]).map(fid => {const f=getFieldById(fid);return f?f.name:'?';}).join(', ')||'No fields';
    return `<div class="mgmt-item"><div class="mgmt-icon">🤝</div><div class="mgmt-info"><div class="mgmt-name">${esc(p.name)}</div><div class="mgmt-sub">Share: ${p.share}% · Fields: ${esc(fNames.substring(0,40))}${fNames.length>40?'...':''}</div></div><div class="mgmt-actions"><button class="edit-btn" onclick="openPartnerModal('${p.id}')">Edit</button><button class="del-btn" onclick="deletePartner('${p.id}')">Del</button></div></div>`;
  }).join('');
}

function renderMgmtCrops() {
  document.getElementById('mgmt-content').innerHTML = `
    <div class="mgmt-list" id="mgmt-crops-list"></div>
    <div style="padding:8px 12px"><button class="btn-add" onclick="openCropModal()">+ Add Crop</button></div>`;
  const el = document.getElementById('mgmt-crops-list');
  el.innerHTML = S.crops.map(c => `<div class="mgmt-item"><div class="mgmt-icon">${esc(c.emoji)}</div><div class="mgmt-info"><div class="mgmt-name">${esc(c.name)}</div><div class="mgmt-sub">${esc(c.season)} · ${c.days} days · ${esc(c.notes||'')}</div></div><div class="mgmt-actions"><button class="edit-btn" onclick="openCropModal('${c.id}')">Edit</button><button class="del-btn" onclick="deleteCrop('${c.id}')">Del</button></div></div>`).join('');
}

// FIELD MODAL
function openFieldModal(id) {
  editingId = id||null;
  const f = id ? S.fields.find(x=>x.id===id) : null;
  const locs = [...new Set(S.fields.map(x=>x.location))].filter(Boolean);
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Field' : 'Add Field';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Field Name</label><input class="fi" id="gm-name" value="${esc(f?.name||'')}" placeholder="e.g. Bans Wala"></div>
    <div class="fg"><label class="fl">Location</label><input class="fi" id="gm-loc" list="loc-list" value="${esc(f?.location||'')}" placeholder="Gamowala / Hazari"><datalist id="loc-list">${locs.map(l=>`<option>${esc(l)}</option>`).join('')}</datalist></div>
    <div class="frow">
    <div class="fg"><label class="fl">Acres</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input class="fi" id="gm-acres" type="number" step="0.01" value="${f?.acres||''}" placeholder="3.5" style="flex:1">
        <button onclick="openMapMeasure()" style="white-space:nowrap;padding:9px 12px;background:var(--bll);color:var(--bl);border:1.5px solid var(--bl);border-radius:8px;font-size:12px;font-weight:600;cursor:pointer">🗺️ Measure</button>
      </div>
    </div>
      <div class="fg"><label class="fl">Soil Type</label><select class="fsel" id="gm-soil"><option ${f?.soil==='clay'?'selected':''}>clay</option><option ${f?.soil==='fertile'?'selected':''}>fertile</option><option ${f?.soil==='saline'?'selected':''}>saline</option><option ${f?.soil==='normal'?'selected':''}>normal</option></select></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Saline?</label><select class="fsel" id="gm-saline"><option value="0" ${!f?.saline?'selected':''}>No</option><option value="1" ${f?.saline?'selected':''}>Yes ⚠️</option></select></div>
      <div class="fg"><label class="fl">Thaika (Rented)?</label><select class="fsel" id="gm-thaika"><option value="0" ${!f?.thaika?'selected':''}>No</option><option value="1" ${f?.thaika?'selected':''}>Yes</option></select></div>
    </div>
    <div id="gm-rent-row" class="${f?.thaika?'':'hidden'} fg"><label class="fl">Annual Rent (Rs)</label><input class="fi" id="gm-rent" type="number" value="${f?.rent||0}"></div>
    <div style="font-size:10px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.4px;padding:6px 0 4px;margin-top:4px">Performance Estimates</div>
    <div class="frow">
      <div class="fg"><label class="fl">Cost/Acre (Rs)</label><input class="fi" type="number" id="gm-cost" value="${f?.costPerAcre ?? ''}" placeholder="optional"></div>
      <div class="fg"><label class="fl">Yield/Acre (Mnd)</label><input class="fi" type="number" id="gm-yield" step="0.1" value="${f?.yieldPerAcre ?? ''}" placeholder="optional"></div>
    </div>
    <div class="fg"><label class="fl">Profit/Acre (Rs)</label><input class="fi" type="number" id="gm-profit" value="${f?.profitPerAcre ?? ''}" placeholder="optional"></div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="gm-notes" value="${esc(f?.notes||'')}" placeholder="optional"></div>
    <button class="btn-p mt8" onclick="saveFieldModal()">💾 Save Field</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('gm-thaika').addEventListener('change', function(){ document.getElementById('gm-rent-row').classList.toggle('hidden', this.value==='0'); });
  document.getElementById('generic-modal').classList.remove('hidden');
}

// Optional numeric input: blank -> null (unknown), 0 is a legitimate value.
function afmOptNum(id) {
  const raw = (document.getElementById(id)?.value ?? '').trim();
  if(raw === '') return null;
  const n = parseFloat(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function afmFmtK(v, prefix) { return Number.isFinite(v) ? (prefix||'') + Math.round(v/1000) + 'k' : '—'; }

function saveFieldModal() {
  const name=document.getElementById('gm-name').value.trim();
  const loc=document.getElementById('gm-loc').value.trim();
  const acres=parseFloat(document.getElementById('gm-acres').value)||0;
  if(!name||!loc||!acres) { toast('⚠️ Fill name, location, acres'); return; }
  if(acres < 0) { toast('⚠️ Acres cannot be negative'); return; }
  const _norm = x => String(x||'').trim().toLowerCase().replace(/\s+/g,' ');
  if(S.fields.some(f => f.id !== editingId && _norm(f.name) === _norm(name))) { toast('⚠️ A field named "'+name+'" already exists. Field names must be unique.'); return; }
  // FIX #29: cascade field name changes to all activity/cycle/task references
  if(editingId) {
    const oldName = S.fields.find(f=>f.id===editingId)?.name;
    if(oldName && oldName !== name) {
      renameFieldEverywhere(oldName, name);
      S.activities.forEach(a=>{ a.fields=a.fields.map(fn=>fn===oldName?name:fn); });
      S.cycles.forEach(c=>{ c.fields=c.fields.map(fn=>fn===oldName?name:fn); });
      (S.tasks||[]).forEach(t=>{ if(t.fields) t.fields=t.fields.map(fn=>fn===oldName?name:fn); });
      // Fix #10: also cascade to harvestLogs and harvestDist
      (S.harvestLogs||[]).forEach(l=>{ if(l.fields) l.fields=l.fields.map(fn=>fn===oldName?name:fn); });
      (S.harvestDist||[]).forEach(d=>{ if(d.fields) d.fields=d.fields.map(fn=>fn===oldName?name:fn); });
      (S.harvestSacLogs||[]).forEach(l=>{ if(l.fields) l.fields=l.fields.map(fn=>fn===oldName?name:fn); });
      (S.cottonPickings||[]).forEach(l=>{ if(l.fields) l.fields=l.fields.map(fn=>fn===oldName?name:fn); });
    }
  }
  const existing = editingId ? S.fields.find(f=>f.id===editingId) : null;
  const field = {
    id: editingId||uid(), name, location:loc, acres,
    soil:document.getElementById('gm-soil').value,
    saline:document.getElementById('gm-saline').value==='1',
    thaika:document.getElementById('gm-thaika').value==='1',
    rent:parseFloat(document.getElementById('gm-rent')?.value)||0,
    notes:document.getElementById('gm-notes').value,
    costPerAcre:afmOptNum('gm-cost'),
    yieldPerAcre:afmOptNum('gm-yield'),
    profitPerAcre:afmOptNum('gm-profit'),
  };
  if(editingId) S.fields = S.fields.map(f => f.id===editingId?field:f);
  else S.fields.push(field);
  save(); closeGenericModal(); renderMgmtFields(); toast(editingId?'Field updated':'Field added'); editingId=null;
}

// Replace a field name in every record that references fields (plans, logs, observations, ...)
function renameFieldEverywhere(oldName, newName) {
  if(typeof khRenameField === 'function') khRenameField(oldName, newName);
  const swap = arr => arr.map(fn => fn === oldName ? newName : fn);
  const walk = r => {
    if(!r || typeof r !== 'object') return;
    if(Array.isArray(r.fields)) r.fields = swap(r.fields);
    if(Array.isArray(r.assignedFieldNames)) r.assignedFieldNames = swap(r.assignedFieldNames);
    if(typeof r.fields === 'string' && r.fields) r.fields = r.fields.split(/\s*,\s*/).map(fn => fn === oldName ? newName : fn).join(', ');
    if(r.field === oldName) r.field = newName;
    if(r.fieldName === oldName) r.fieldName = newName;
    Object.values(r).forEach(v => { if(Array.isArray(v)) v.forEach(walk); else if(v && typeof v === 'object') walk(v); });
  };
  AFM_ARRAY_KEYS.forEach(k => {
    if(k === 'fields') return;
    (S[k] || []).forEach(walk);
  });
}
function countFieldReferences(id) {
  let n = 0;
  const field = (S.fields || []).find(f => String(f.id) === String(id));
  const targetId = String(id || '');
  const targetName = afmRefKey(field && field.name);
  const matchesLegacyName = value => targetName && afmRefKey(value) === targetName;
  const walk = r => {
    if(!r || typeof r !== 'object') return;
    const hasCanonicalFieldIds = (Array.isArray(r.fieldIds) && r.fieldIds.length > 0) || !!r.fieldId;
    let linked = (Array.isArray(r.fieldIds) && r.fieldIds.some(fid => String(fid) === targetId)) || String(r.fieldId || '') === targetId;
    const assigned = Array.isArray(r.assignedFields) ? r.assignedFields : [];
    if(assigned.some(fid => String(fid) === targetId)) linked = true;
    if(!linked && !hasCanonicalFieldIds) {
      const legacyFields = Array.isArray(r.fields) ? r.fields : typeof r.fields === 'string' ? r.fields.split(',').map(x => x.trim()) : [];
      linked = legacyFields.some(matchesLegacyName) || matchesLegacyName(r.field);
      if(!linked && assigned.length) {
        const hasAssignedIds = assigned.some(value => (S.fields || []).some(f => String(f.id) === String(value)));
        if(!hasAssignedIds) linked = assigned.some(matchesLegacyName);
      }
    }
    if(linked) n++;
    Object.values(r).forEach(v => { if(Array.isArray(v)) v.forEach(walk); else if(v && typeof v === 'object') walk(v); });
  };
  AFM_ARRAY_KEYS.forEach(k => {
    if(k === 'fields') return;
    (S[k] || []).forEach(walk);
  });
  return n;
}

function deleteField(id) {
  const f = S.fields.find(x=>x.id===id);
  if(!f) return;
  const refs = countFieldReferences(f.id);
  if(refs) { alert(`"${f.name}" is used by ${refs} records (activities, cycles, harvest, plans...).\n\nDeleting it would orphan them. Rename the field instead (for example "${f.name} - old") and its history stays intact.`); return; }
  if(confirm(`Delete field "${f.name}"? This cannot be undone.`)) { S.fields=S.fields.filter(x=>x.id!==id); save(); renderMgmtFields(); toast('Field deleted'); }
}

// ================================================================
// MAP MEASURE — iframe postMessage bridge
// ================================================================
let _mmLastAcres = null;
let _mmMode = 'standalone'; // 'farm' = opened from field modal, 'standalone' = from dashboard

function openStandaloneMap(){
  _mmMode = 'standalone';
  _mmLastAcres = null;
  document.getElementById('mm-iframe').src = 'geomeasure.html?mode=standalone';
  document.getElementById('mm-area-preview').textContent = 'Draw a polygon in the map above to measure area';
  document.getElementById('mm-use-btn').style.display = 'none';
  document.getElementById('map-overlay').style.display = 'flex';
}

function openMapMeasure(){
  _mmMode = 'farm';
  _mmLastAcres = null;
  document.getElementById('mm-iframe').src = 'geomeasure.html?mode=farm';
  document.getElementById('mm-area-preview').innerHTML = 'Draw polygon → tap <b style="color:#00c8ff">📲 SEND TO FARM APP</b> button inside the map';
  document.getElementById('mm-use-btn').style.display = 'inline-block';
  document.getElementById('map-overlay').style.display = 'flex';
}

function closeMapMeasure(){
  document.getElementById('map-overlay').style.display = 'none';
  document.getElementById('mm-iframe').src = 'about:blank';
}

// Listen for area data posted from geomeasure iframe
window.addEventListener('message', e => {
  if(!e.data || e.data.type !== 'GEO_AREA') return;
  _mmLastAcres = e.data.acres;
  const display = e.data.display || (_mmLastAcres + ' Acres');

  // Always update the preview bar
  const preview = document.getElementById('mm-area-preview');
  if(preview) preview.innerHTML = `<span style="color:#00c8ff;font-weight:700">${display}</span> — tap ✅ Use This Area`;

  // Show the "Use This Area" button regardless of mode
  const useBtn = document.getElementById('mm-use-btn');
  if(useBtn) useBtn.style.display = 'inline-block';

  if(_mmMode === 'farm'){
    // Try to fill gm-acres directly
    const inp = document.getElementById('gm-acres');
    if(inp){
      inp.value = _mmLastAcres;
      inp.style.background = 'var(--gp)';
      inp.dispatchEvent(new Event('input', {bubbles:true}));
      setTimeout(()=>{ if(inp) inp.style.background=''; }, 1800);
      closeMapMeasure();
      toast('✅ Area set: ' + _mmLastAcres + ' Acres — tap Save Field');
      _mmLastAcres = null;
    }
    // If inp not found, user can tap "Use This Area"
  }
  // In standalone mode, user reads the preview and taps Use This Area if needed
});

function useMapArea(){
  if(!_mmLastAcres){
    toast('⚠️ Draw a polygon in the map above first');
    return;
  }
  if(_mmMode === 'farm'){
    const inp = document.getElementById('gm-acres');
    if(inp){
      inp.value = _mmLastAcres;
      inp.style.background = 'var(--gp)';
      inp.dispatchEvent(new Event('input', {bubbles:true}));
      setTimeout(()=>inp.style.background='', 1500);
      closeMapMeasure();
      toast('✅ Area set: ' + _mmLastAcres + ' Acres — tap Save Field');
    } else {
      toast('📐 Area: ' + _mmLastAcres + ' Acres — reopen field to save');
      closeMapMeasure();
    }
  } else {
    toast('📐 Measured: ' + _mmLastAcres + ' Acres');
    closeMapMeasure();
  }
  _mmLastAcres = null;
}

// PARTNER MODAL
function openPartnerModal(id) {
  editingId = id||null;
  const p = id ? S.partners.find(x=>x.id===id) : null;
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Partner' : 'Add Partner';
  const fieldChecks = S.fields.map(f => `<label style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--g1);cursor:pointer"><input type="checkbox" id="pf-${f.id}" ${(p?.assignedFields||[]).includes(f.id)?'checked':''} style="width:18px;height:18px"><span>${esc(f.name)} <span style="color:var(--g4);font-size:11px">${esc(f.location)}</span></span></label>`).join('');
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Partner Name</label><input class="fi" id="gm-pname" value="${p?.name||''}" placeholder="Partner name"></div>
    <div class="fg"><label class="fl">Relative Share Weight</label><input class="fi" id="gm-pshare" type="number" min="0" max="100" value="${p?.share ?? 50}"><div style="font-size:10px;color:var(--g4);margin-top:3px">When multiple partners share a field, their weights divide the partner side of each entry.</div></div>
    <div class="fg"><label class="fl">Assigned Fields</label>${fieldChecks}</div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="gm-pnotes" value="${p?.notes||''}" placeholder="Responsibilities, notes..."></div>
    <button class="btn-p mt8" onclick="savePartnerModal()">💾 Save Partner</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function savePartnerModal() {
  const name=document.getElementById('gm-pname').value.trim();
  const share=afmClampPct(document.getElementById('gm-pshare').value, 50);
  if(!name) { toast('⚠️ Enter partner name'); return; }
  if(S.partners.some(p => p.id !== editingId && afmRefKey(p.name) === afmRefKey(name))) { toast('⚠️ A partner with that name already exists'); return; }
  const assigned = S.fields.filter(f=>document.getElementById('pf-'+f.id)?.checked);
  const assignedFields = assigned.map(f=>f.id);
  const partner = {id:editingId||uid(), name, share, assignedFields, assignedFieldNames:assigned.map(f=>f.name), notes:document.getElementById('gm-pnotes')?.value||''};
  if(editingId) S.partners=S.partners.map(p=>p.id===editingId?partner:p);
  else S.partners.push(partner);
  save(); closeGenericModal(); renderMgmtPartners(); toast(editingId?'Partner updated':'Partner added'); editingId=null;
}

function deletePartner(id) {
  if(S.partners.length<=1) { toast('⚠️ Cannot delete last partner'); return; }
  const target = String(id);
  const containsPartnerRef = (record, visited = new Set()) => {
    if(!record || typeof record !== 'object' || visited.has(record)) return false;
    visited.add(record);
    for(const [key,value] of Object.entries(record)) {
      if(['partnerId','paidByPartnerId'].includes(key) && String(value || '') === target) return true;
      if(key === 'partnerIds' && Array.isArray(value) && value.some(x => String(x) === target)) return true;
      if(value && typeof value === 'object') {
        const values = Array.isArray(value) ? value : [value];
        if(values.some(x => containsPartnerRef(x, visited))) return true;
      }
    }
    return false;
  };
  const linkedRows = new Set();
  (AFM_ARRAY_KEYS||[]).filter(key=>key!=='partners').forEach(key => (S[key]||[]).forEach(record => {
    if(containsPartnerRef(record)) linkedRows.add(`${key}:${record.id||''}`);
  }));
  (S.activities||[]).forEach(a => {
    const shared = afmIsMoneyActivity(a) && afmPartnerShareRows(a,S).some(row => String(row.partnerId) === target && row.pct > 0);
    const unidentifiedPayer = a.paidBy === 'partner' && !(a.paidByPartnerId || a.partnerId);
    if(shared || unidentifiedPayer) linkedRows.add(`activities:${a.id||''}`);
  });
  (S.harvestDist||[]).forEach(d => { if(afmYieldPartnerRatio(d,target,S) > 0) linkedRows.add(`harvestDist:${d.id||''}`); });
  (S.settlements||[]).forEach(s => { if(!afmSettlementPartnerId(s,S) && (S.partners||[]).length>1) linkedRows.add(`settlements:${s.id||''}`); });
  const refs = linkedRows.size;
  if(refs) { alert(`This partner is linked to ${refs} financial record(s) or shared allocation rules. Reassign those entries and settlement payments before deleting the partner.`); return; }
  if(confirm('Delete this partner?')) { S.partners=S.partners.filter(p=>p.id!==id); save(); renderMgmtPartners(); toast('Partner deleted'); }
}

// CROP MODAL
function openCropModal(id) {
  editingId = id||null;
  const c = id ? S.crops.find(x=>x.id===id) : null;
  document.getElementById('generic-modal-title').textContent = id ? 'Edit Crop' : 'Add Crop';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Crop Name</label><input class="fi" id="gm-cname" value="${c?.name||''}" placeholder="e.g. Mung Bean"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Emoji</label><input class="fi" id="gm-cemoji" value="${c?.emoji||'🌱'}" style="font-size:22px;padding:8px 12px;text-align:center"></div>
      <div class="fg"><label class="fl">Season</label><select class="fsel" id="gm-cseason"><option ${c?.season==='Kharif'?'selected':''}>Kharif</option><option ${c?.season==='Rabi'?'selected':''}>Rabi</option></select></div>
    </div>
    <div class="fg"><label class="fl">Duration (days)</label><input class="fi" id="gm-cdays" type="number" value="${c?.days||90}" placeholder="90"></div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="gm-cnotes" value="${c?.notes||''}" placeholder="optional"></div>
    <button class="btn-p mt8" onclick="saveCropModal()">💾 Save Crop</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveCropModal() {
  const name=document.getElementById('gm-cname').value.trim();
  if(!name) { toast('⚠️ Enter crop name'); return; }
  if(S.crops.some(c => c.id !== editingId && c.name.trim().toLowerCase() === name.toLowerCase())) { toast('⚠️ A crop named "'+name+'" already exists'); return; }
  const crop={id:editingId||uid(),name,emoji:document.getElementById('gm-cemoji').value||'🌱',season:document.getElementById('gm-cseason').value,days:parseInt(document.getElementById('gm-cdays').value)||90,notes:document.getElementById('gm-cnotes')?.value||''};
  if(editingId) S.crops=S.crops.map(c=>c.id===editingId?crop:c);
  else S.crops.push(crop);
  save(); closeGenericModal(); renderMgmtCrops(); toast(editingId?'Crop updated':'Crop added'); editingId=null;
}

function deleteCrop(id) {
  const crop = S.crops.find(c => String(c.id) === String(id));
  if(!crop) return;
  let refs = 0;
  const walk = r => {
    if(!r || typeof r !== 'object') return;
    if(String(r.cropId || '') === String(id)) refs++;
    Object.values(r).forEach(v => { if(Array.isArray(v)) v.forEach(walk); else if(v && typeof v === 'object') walk(v); });
  };
  AFM_ARRAY_KEYS.filter(k => k !== 'crops').forEach(k => (S[k] || []).forEach(walk));
  if(refs) { alert(`"${crop.name}" is linked to ${refs} record(s). Rename it to keep historical records intact.`); return; }
  if(confirm(`Delete crop "${crop.name}"? This cannot be undone.`)) { S.crops=S.crops.filter(c=>String(c.id)!==String(id)); save(); renderMgmtCrops(); toast('Crop deleted'); }
}

function closeGenericModal() { document.getElementById('generic-modal').classList.add('hidden'); }

// ================================================================
// CROP SUGGESTIONS
// ================================================================
const KHARIF_CROPS = [
  {name:'Mung Bean',emoji:'🌿',fit:'excellent',sow:'Mar 15–May 15',days:'65–70',yield:'6–10 Mnd/Ac',water:'3–4 irr',price:'Rs 7,500/Mnd',roi:'Rs 35–55k',note:'✅ Clay soil supports mung well. Excellent for Gamowala. Avoid Dhori (saline).'},
  {name:'Cotton (Narma)',emoji:'🪴',fit:'excellent',sow:'Apr 20–May 30',days:'150–180',yield:'15–25 Mnd/Ac',water:'6–8 irr',price:'Rs 2,800/Mnd',roi:'Rs 25–45k',note:'✅ Clay-loam ideal. Hazari fertile fields preferred. High whitefly risk — budget Rs 8k/ac spray.'},
  {name:'Rice (Basmati 1121)',emoji:'🍚',fit:'good',sow:'Jun 1–Jun 30',days:'120–130',yield:'18–25 Mnd/Ac',water:'Flood',price:'Rs 3,200/Mnd',roi:'Rs 30–50k',note:'⚠️ Clay retains water — good for rice but drainage risk. Avoid Dhori. Best: Hazari fields.'},
  {name:'Sunflower',emoji:'🌻',fit:'good',sow:'Feb–Mar / Jul–Aug',days:'90–110',yield:'12–18 Mnd/Ac',water:'4–5 irr',price:'Rs 1,800/Mnd',roi:'Rs 10–25k',note:'✅ Moderate salinity tolerance — consider for Dhori. CCRI Multan salt-tolerant variety available.'},
];
const RABI_CROPS = [
  {name:'Wheat (Akbar-2019)',emoji:'🌾',fit:'excellent',sow:'Nov 1–Nov 30',days:'120–140',yield:'25–35 Mnd/Ac',water:'4–5 irr',price:'Rs 3,900/Mnd',roi:'Rs 28–45k',note:'✅ Clay retains winter moisture — reduces irrigation cost. DAP 1 bag/ac at sowing + urea at tillering.'},
  {name:'Canola / Rapeseed',emoji:'🛢️',fit:'good',sow:'Oct 1–Oct 31',days:'110–130',yield:'8–14 Mnd/Ac',water:'3–4 irr',price:'Rs 5,500/Mnd',roi:'Rs 20–35k',note:'✅ Moderate salinity tolerance. Good rotation after mung. Suitable for Dhori as reclamation crop.'},
  {name:'Chickpea (Desi)',emoji:'🫘',fit:'good',sow:'Oct 15–Nov 15',days:'100–120',yield:'8–12 Mnd/Ac',water:'2–3 irr',price:'Rs 9,000/Mnd',roi:'Rs 35–60k',note:'✅ Low water requirement. Nitrogen fixing. Good for Gamowala. Avoid waterlogged areas.'},
  {name:'Onion / Garlic',emoji:'🧅',fit:'caution',sow:'Oct–Nov',days:'120–150',yield:'60–100 Mnd/Ac',water:'6–8 irr',price:'Rs 400–1,200/Mnd',roi:'Variable',note:'⚠️ High labour cost — discuss split with partner first. Only Hazari fertile fields. Price volatile.'},
];

function renderCropSuggestions(season) {
  document.querySelectorAll('.stab').forEach(t=>t.classList.remove('active'));
  const tab=document.getElementById('season-tab-'+season); if(tab) tab.classList.add('active');
  const target = document.getElementById('crop-list');
  const southPunjabProfile = typeof MARKET_INTEL !== 'undefined' && !!MARKET_INTEL.isSouthPunjabMarket?.();
  if(!southPunjabProfile || afmCurrencyLabel() !== 'PKR') {
    const entries = (S.crops || []).filter(c => !c.season || String(c.season).toLowerCase().includes(season));
    target.innerHTML = `<div class="card" style="border-left:4px solid #1570a6"><div style="font-weight:700;color:#145b84">Local agronomy profile selected</div><div style="font-size:12px;color:var(--g4);margin-top:5px;line-height:1.5">The built-in crop dates, yield estimates, pest thresholds, prices, and input plans are specific to South Punjab and PKR. Add and maintain your local crop list; no regional recommendation is shown here.</div></div>` +
      (entries.length ? entries.map(c=>`<div class="card"><div class="crop-card-head"><div class="crop-name">${esc(c.emoji||'🌱')} ${esc(c.name)}</div><span class="cfb cg">Farm crop</span></div><div class="crop-details"><div><div class="cdl">Season</div><div class="cdv">${esc(c.season||'Set locally')}</div></div><div><div class="cdl">Duration</div><div class="cdv">${c.days ? esc(c.days)+' days' : 'Set locally'}</div></div></div><div class="crop-soil-note">${esc(c.notes||'Add local sowing, water, pest, and harvest guidance.')}</div></div>`).join('') : `<div class="card" style="font-size:12px;color:var(--g4)">No crops configured yet. Add your crops under Manage → Crops.</div>`);
    return;
  }
  const crops = season==='kharif'?KHARIF_CROPS:RABI_CROPS;
  const fitCls = {excellent:'ce',good:'cg',caution:'cc'};
  const fitLbl = {excellent:'Excellent Fit',good:'Good Fit',caution:'Caution'};
  document.getElementById('crop-list').innerHTML = crops.map(c => `<div class="card">
    <div class="crop-card-head"><div class="crop-name">${c.emoji} ${c.name}</div><span class="cfb ${fitCls[c.fit]}">${fitLbl[c.fit]}</span></div>
    <div class="crop-details"><div><div class="cdl">Sow Window</div><div class="cdv">${c.sow}</div></div><div><div class="cdl">Days</div><div class="cdv">${c.days}</div></div><div><div class="cdl">Est. Yield</div><div class="cdv">${c.yield}</div></div><div><div class="cdl">Water</div><div class="cdv">${c.water}</div></div><div><div class="cdl">Mandi Price</div><div class="cdv">${c.price}</div></div><div><div class="cdl">ROI/Acre</div><div class="cdv" style="color:var(--gm)">${c.roi}</div></div></div>
    <div class="crop-soil-note">${c.note}</div></div>`).join('');
}

// ================================================================
// CROP PROFIT PLANNER
// ================================================================
let plannerRows = [
  {label:'Seed',total:4000},{label:'Fertilizer',total:8000},{label:'Spray',total:5000},
  {label:'Labor',total:3000},{label:'Irrigation',total:2000},{label:'Harvest',total:3000},{label:'Transport',total:1500},
];

function renderPlanner() {
  const cropOptions = S.crops.map(c=>`<option>${c.name}</option>`).join('');
  const fieldOptions = S.fields.map(f=>`<option value="${f.id}">${esc(f.name)}</option>`).join('');
  const tbody = plannerRows.map((r,i)=>`<tr>
    <td><input value="${r.label}" oninput="plannerRows[${i}].label=this.value"></td>
    <td><input type="number" value="${r.total}" oninput="plannerRows[${i}].total=parseFloat(this.value)||0;calcPlanner()"></td>
    <td id="pt-o-${i}">${Math.round(r.total/2).toLocaleString()}</td>
    <td id="pt-p-${i}">${Math.round(r.total/2).toLocaleString()}</td>
    <td><button onclick="removePlannerRow(${i})" style="background:none;border:none;cursor:pointer;color:var(--rd);font-size:14px">✕</button></td>
  </tr>`).join('');
  document.getElementById('planner-wrap').innerHTML = `
    <div class="fg"><label class="fl">Crop</label><select class="fsel" id="pl-crop" onchange="calcPlanner()">${cropOptions}</select></div>
    <div class="fg"><label class="fl">Fields</label><select class="fsel" id="pl-field" multiple size="3">${fieldOptions}</select></div>
    <div style="margin-top:8px;overflow-x:auto">
    <table class="planner-table">
      <thead><tr><th>Item</th><th>Total ${esc(afmCurrencyLabel())}</th><th>Owner</th><th>${esc(afmPartnerLabel())}</th><th></th></tr></thead>
      <tbody id="planner-tbody">${tbody}</tbody>
      <tfoot><tr class="planner-total" id="planner-total-row"><td>Total</td><td id="pl-tot">—</td><td id="pl-own-tot">—</td><td id="pl-par-tot">—</td><td></td></tr></tfoot>
    </table></div>
    <button class="btn-add" onclick="addPlannerRow()">+ Add Cost Row</button>
    <div class="frow" style="margin-top:10px">
      <div class="fg"><label class="fl">Yield (Mnd/Ac)</label><input class="fi" type="number" id="pl-yield" value="8" oninput="calcPlanner()" style="padding:10px"></div>
      <div class="fg"><label class="fl">Price (${esc(afmCurrencyLabel())}/Mnd)</label><input class="fi" type="number" id="pl-price" value="7500" oninput="calcPlanner()" style="padding:10px"></div>
    </div>
    <div style="background:var(--gp);border-radius:10px;padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px;text-align:center;margin-top:4px">
      <div><div class="cdl">Revenue/Acre</div><div style="font-size:17px;font-weight:700;color:var(--gd)" id="pl-rev">—</div></div>
      <div><div class="cdl">Profit/Acre</div><div style="font-size:17px;font-weight:700;color:var(--gm)" id="pl-net">—</div></div>
      <div><div class="cdl">Your Share</div><div style="font-size:15px;font-weight:700;color:var(--gm)" id="pl-own">—</div></div>
      <div><div class="cdl">${esc(afmPartnerLabel())} Share</div><div style="font-size:15px;font-weight:700;color:#856404" id="pl-par">—</div></div>
    </div>
    <button class="wa-btn" onclick="sharePlannerWhatsApp()" style="margin-top:10px">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="white"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>
      Share Planner via WhatsApp
    </button>`;
  calcPlanner();
}

function plannerOwnerSharePct() {
  const fieldSelect = document.getElementById('pl-field');
  const fields = fieldSelect?.selectedOptions?.length
    ? [...fieldSelect.selectedOptions].map(option => option.value)
    : (S.fields || []).map(field => field.id);
  const crop = document.getElementById('pl-crop')?.value || '';
  const matches = matchingCyclesForEntry(fields, crop, todayStr());
  return matches.length === 1 ? arrangementOwnerPct(matches[0].id) : 50;
}

function calcPlanner() {
  const ownerShare = plannerOwnerSharePct();
  const partnerShare = 100 - ownerShare;
  const total = plannerRows.reduce((s,r) => s+(r.total||0), 0);
  plannerRows.forEach((r,i) => {
    const oe=document.getElementById('pt-o-'+i),pe=document.getElementById('pt-p-'+i);
    if(oe)oe.textContent=Math.round(r.total*ownerShare/100).toLocaleString();
    if(pe)pe.textContent=Math.round(r.total*partnerShare/100).toLocaleString();
  });
  const te=document.getElementById('pl-tot'),oe=document.getElementById('pl-own-tot'),pe=document.getElementById('pl-par-tot');
  if(te)te.textContent=fmtRs(total);
  if(oe)oe.textContent=fmtRs(total*ownerShare/100);
  if(pe)pe.textContent=fmtRs(total*partnerShare/100);
  const yield_=parseFloat(document.getElementById('pl-yield')?.value)||8;
  const price=parseFloat(document.getElementById('pl-price')?.value)||7500;
  const rev=yield_*price, net=rev-total;
  const re=document.getElementById('pl-rev'),ne=document.getElementById('pl-net'),own=document.getElementById('pl-own'),par=document.getElementById('pl-par');
  if(re)re.textContent=fmtRs(rev);
  if(ne){ne.textContent=fmtRs(net);ne.style.color=net>=0?'var(--gm)':'var(--rd)';}
  if(own)own.textContent=fmtRs(net*ownerShare/100);
  if(par)par.textContent=fmtRs(net*partnerShare/100);
}

function addPlannerRow() {
  plannerRows.push({label:'New Item',total:0});
  renderPlanner();
}
function removePlannerRow(i) { plannerRows.splice(i,1); renderPlanner(); }

function sharePlannerWhatsApp() {
  const ownerShare = plannerOwnerSharePct();
  const partnerShare = 100 - ownerShare;
  const partnerName = afmPartnerLabel();
  const crop=document.getElementById('pl-crop')?.value||'Crop';
  const yield_=document.getElementById('pl-yield')?.value||8;
  const price=document.getElementById('pl-price')?.value||7500;
  const total=plannerRows.reduce((s,r)=>s+(r.total||0),0);
  const rev=yield_*price, net=rev-total;
  const fsel=document.getElementById('pl-field'); const selNames=(fsel?[...fsel.selectedOptions].map(o=>o.text):S.fields.map(f=>f.name)).join(' + ');
  let msg=`🌾 *Crop Profit Planner*\n\nCrop: ${crop}\nFields: ${selNames}\n\n`;
  msg+=`Expected Yield: ${yield_} Maund/Acre\nExpected Price: ${fmtRs(price)}/Mnd\n\n`;
  msg+=`*Cost Breakdown:*\n`;
  plannerRows.forEach(r=>{msg+=`• ${r.label}: ${fmtRs(r.total)}\n`;});
  msg+=`\nTotal Cost: ${fmtRs(total)}/Acre\nExpected Revenue: ${fmtRs(rev)}/Acre\n*Expected Profit: ${fmtRs(net)}/Acre*\n\n`;
  msg+=`Owner Profit (${ownerShare}%): ${fmtRs(net*ownerShare/100)}\n${partnerName} Profit (${partnerShare}%): ${fmtRs(net*partnerShare/100)}\n\n_${(typeof FARM_SETTINGS!=='undefined'?FARM_SETTINGS.get('farmName'):'Villicus')}_`;
  if(navigator.clipboard?.writeText) navigator.clipboard.writeText(msg).then(()=>toast('✅ Copied — paste in WhatsApp')).catch(()=>fbCopy(msg));
  else fbCopy(msg);
}

// ================================================================
// PEST PLAN
// ================================================================
const PEST_DEFAULTS = {
  'Mung Bean': [
    {pest:'Whitefly',stage:'Vegetative (15–25d)',chemical:'Imidacloprid 200SL',dose:'200ml/ac',price:850},
    {pest:'Aphids',stage:'Flowering (30–45d)',chemical:'Lambda-cyhalothrin 2.5EC',dose:'150ml/ac',price:600},
    {pest:'Pod Borer',stage:'Pod Fill (50–60d)',chemical:'Chlorpyrifos 40EC',dose:'1L/ac',price:700},
  ],
  'Wheat': [
    {pest:'Aphids',stage:'Tillering (30–45d)',chemical:'Imidacloprid 200SL',dose:'150ml/ac',price:600},
    {pest:'Yellow Rust',stage:'Jointing (50–65d)',chemical:'Propiconazole 25EC',dose:'200ml/ac',price:950},
    {pest:'Termite',stage:'Pre-sowing',chemical:'Chlorpyrifos 40EC',dose:'2L/ac soil drench',price:1200},
    {pest:'Loose Smut',stage:'Seed treatment',chemical:'Thiram 75WP',dose:'2.5g/kg seed',price:400},
  ],
  'Cotton': [
    {pest:'Whitefly',stage:'Vegetative (20–40d)',chemical:'Imidacloprid 70WG',dose:'50g/ac',price:1200},
    {pest:'Jassid',stage:'Squaring (40–60d)',chemical:'Acetamiprid 20SP',dose:'100g/ac',price:750},
    {pest:'Pink Bollworm',stage:'Boll Dev (60–90d)',chemical:'Emamectin Benzoate 19EC',dose:'150ml/ac',price:1100},
    {pest:'Thrips',stage:'Early veg (10–30d)',chemical:'Spinosad 45SC',dose:'100ml/ac',price:1500},
    {pest:'Mealy Bug',stage:'Late veg (50–80d)',chemical:'Buprofezin 25WP',dose:'400g/ac',price:900},
  ],
  'Rice': [
    {pest:'Stem Borer',stage:'Tillering (20–40d)',chemical:'Chlorantraniliprole 18.5SC',dose:'100ml/ac',price:1800},
    {pest:'BPH (Planthopper)',stage:'Panicle (50–70d)',chemical:'Buprofezin 25WP',dose:'400g/ac',price:900},
    {pest:'Neck Blast',stage:'Heading (80–100d)',chemical:'Tricyclazole 75WP',dose:'200g/ac',price:750},
    {pest:'Leaf Folder',stage:'Tillering (30–50d)',chemical:'Lambda-cyhalothrin',dose:'150ml/ac',price:600},
  ],
  'Sunflower': [
    {pest:'Aphids',stage:'Vegetative',chemical:'Imidacloprid 200SL',dose:'150ml/ac',price:600},
    {pest:'Alternaria Blight',stage:'Flowering',chemical:'Mancozeb 80WP',dose:'500g/ac',price:400},
    {pest:'Head Moth',stage:'Head formation',chemical:'Lambda-cyhalothrin',dose:'200ml/ac',price:650},
  ],
  'Canola': [
    {pest:'Aphids',stage:'Rosette stage',chemical:'Dimethoate 40EC',dose:'400ml/ac',price:450},
    {pest:'Diamond Back Moth',stage:'Vegetative',chemical:'Spinosad 45SC',dose:'100ml/ac',price:1500},
    {pest:'Alternaria',stage:'Flowering',chemical:'Mancozeb 80WP',dose:'500g/ac',price:400},
  ],
};
let pestRows = [];
let pestSelFields = {};

function renderPestPage() {
  const cropOpts = S.crops.map(c=>`<option>${c.name}</option>`).join('');
  const fieldChips = S.fields.map(f=>`<div class="fchip" data-fid="${f.id}" onclick="togglePestField(this,'${f.id}')" style="margin-bottom:5px"><span class="fchn">${esc(f.name)}</span><span class="fchm">${f.acres}ac · ${esc(f.location)}</span></div>`).join('');
  document.getElementById('pest-page-content').innerHTML = `
    <div style="padding:0 12px">
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="pest-crop" onchange="loadPestDefaults()">${cropOpts}</select></div>
      <div class="fg"><label class="fl">Select Fields</label><div id="pest-field-chips">${fieldChips}</div></div>
      <div style="font-size:11px;color:var(--g4);margin-bottom:8px;line-height:1.5">${afmHasSouthPunjabPricing()?'💡 South Punjab examples. Edit chemical, dose and price per acre. Add/remove rows as needed.':'Local mode: built-in South Punjab pest products and prices are paused. Add advice and prices verified for your region.'}</div>
      <div style="overflow-x:auto">
      <table class="plan-table">
        <thead><tr><th>Pest / Disease</th><th>Stage</th><th>Chemical</th><th>Dose</th><th>Rs/Ac</th><th></th></tr></thead>
        <tbody id="pest-tbody"></tbody>
      </table></div>
      <button class="btn-add" onclick="addPestRow()">+ Add Pest Row</button>
      <div class="plan-summary" id="pest-summary"><span class="ps-label">Total Spray Cost/Acre</span><span class="ps-val" id="pest-total">—</span></div>
      <button class="btn-p" style="margin-top:10px" onclick="savePestPlan()">💾 Save Pest Plan</button>
    </div>`;
  pestRows = []; pestSelFields = {};
  loadPestDefaults();
}

function togglePestField(el, fid) {
  if(pestSelFields[fid]) { delete pestSelFields[fid]; el.classList.remove('selected'); }
  else { pestSelFields[fid]=true; el.classList.add('selected'); }
}

function loadPestDefaults() {
  if(!afmHasSouthPunjabPricing()) { pestRows = []; renderPestRows(); return; }
  const crop = document.getElementById('pest-crop')?.value||'Mung Bean';
  pestRows = (PEST_DEFAULTS[crop]||PEST_DEFAULTS['Mung Bean']).map(r=>({...r}));
  renderPestRows();
}

function renderPestRows() {
  const tbody = document.getElementById('pest-tbody');
  if(!tbody) return;
  tbody.innerHTML = pestRows.map((r,i)=>`<tr>
    <td><input value="${r.pest}" oninput="pestRows[${i}].pest=this.value" style="width:90px"></td>
    <td><input value="${r.stage}" oninput="pestRows[${i}].stage=this.value" style="width:90px"></td>
    <td><input value="${r.chemical}" oninput="pestRows[${i}].chemical=this.value" style="width:110px"></td>
    <td><input value="${r.dose}" oninput="pestRows[${i}].dose=this.value" style="width:70px"></td>
    <td><input type="number" value="${r.price}" oninput="pestRows[${i}].price=parseFloat(this.value)||0;calcPestTotal()" style="width:60px;text-align:right"></td>
    <td><button onclick="pestRows.splice(${i},1);renderPestRows();calcPestTotal()" style="background:none;border:none;cursor:pointer;color:var(--rd);font-size:14px">✕</button></td>
  </tr>`).join('');
  calcPestTotal();
}

function addPestRow() { pestRows.push({pest:'New Pest',stage:'Vegetative',chemical:afmHasSouthPunjabPricing()?'Imidacloprid 200SL':'Local product',dose:'',price:afmHasSouthPunjabPricing()?800:0}); renderPestRows(); }

function calcPestTotal() {
  const total = pestRows.reduce((s,r)=>s+(r.price||0),0);
  const el = document.getElementById('pest-total');
  if(el) el.textContent = fmtRs(total);
}

function savePestPlan() {
  const fields = Object.keys(pestSelFields);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const fieldNames = fields.map(fid=>S.fields.find(f=>f.id===fid)?.name||fid);
  if(!S.pestPlans) S.pestPlans = [];
  const plan = {id:uid(), crop:document.getElementById('pest-crop').value, fields:fieldNames, rows:[...pestRows], date:todayStr()};
  S.pestPlans.push(plan);
  save(); toast('✅ Pest plan saved'); renderSavedPestPlans();
}

// ================================================================
// FERTILIZER PLAN
// ================================================================
const FERT_DEFAULTS = {
  'Mung Bean': [{stage:'Land Prep',fert:'DAP',qty:'1 bag/ac',price:6200},{stage:'Vegetative (15 days)',fert:'Urea',qty:'0.75 bag/ac',price:5500},{stage:'Flowering',fert:'Zinc Sulfate',qty:'500g/ac',price:800}],
  'Wheat':     [{stage:'Sowing',fert:'DAP',qty:'1 bag/ac',price:6200},{stage:'Tillering (30d)',fert:'Urea',qty:'1 bag/ac',price:5500},{stage:'Jointing',fert:'Urea',qty:'0.5 bag/ac',price:2750},{stage:'Flag leaf',fert:'SOP (Potash)',qty:'0.5 bag/ac',price:3000}],
  'Cotton':    [{stage:'Land Prep',fert:'DAP',qty:'1 bag/ac',price:6200},{stage:'Vegetative',fert:'Urea',qty:'1 bag/ac',price:5500},{stage:'Boll formation',fert:'SOP',qty:'0.5 bag/ac',price:3000},{stage:'Maturity',fert:'MOP',qty:'0.5 bag/ac',price:2800}],
  'Rice':      [{stage:'Land Prep',fert:'DAP',qty:'1 bag/ac',price:6200},{stage:'Transplant +15d',fert:'Urea',qty:'1 bag/ac',price:5500},{stage:'Panicle init.',fert:'Urea',qty:'0.5 bag/ac',price:2750},{stage:'Heading',fert:'MOP',qty:'0.5 bag/ac',price:2800}],
};
let fertRows = [];
let fertSelFields = {};

function _fertTotalAcres() {
  return S.fields.filter(f=>fertSelFields[f.id]).reduce((s,f)=>s+(parseFloat(f.acres)||0),0);
}

function renderFertPage() {
  const cropOpts = S.crops.map(c=>`<option>${c.name}</option>`).join('');
  const soilOpts = ['clay','fertile','saline','normal'].map(s=>`<option>${s}</option>`).join('');
  fertSelFields = {};
  document.getElementById('fert-page-content').innerHTML = `
    <div style="padding:0 12px 24px">
      ${afmHasSouthPunjabPricing()?'':'<div class="card" style="border-left:4px solid #1570a6;font-size:12px;margin-bottom:10px">Local mode: South Punjab fertilizer rates and crop stages are paused. Add locally verified products and prices.</div>'}
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div class="frow" style="margin-bottom:0">
          <div class="fg"><label class="fl">Crop</label><select class="fsel" id="fert-crop" onchange="loadFertDefaults()">${cropOpts}</select></div>
          <div class="fg"><label class="fl">Soil Type</label><select class="fsel" id="fert-soil">${soilOpts}</select></div>
        </div>
      </div>
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Select Fields</div>
          <div id="fert-area-badge" style="font-size:13px;font-weight:800;color:var(--gm)">No fields selected</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px" id="fert-field-chips">${_buildFertChips()}</div>
      </div>
      <div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Fertilizer Schedule</div>
      <div id="fert-cards"></div>
      <button class="btn-add" onclick="addFertRow()" style="margin-top:8px">+ Add Stage</button>
      <div style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px" id="fert-summary-grid">
        <div style="background:var(--g1);border-radius:12px;padding:14px">
          <div style="font-size:11px;color:var(--g4);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Cost per Acre</div>
          <div style="font-size:24px;font-weight:800;color:var(--gm)" id="fert-cpa">—</div>
        </div>
        <div style="background:var(--gll);border-radius:12px;padding:14px;border:1.5px solid var(--gm)">
          <div style="font-size:11px;color:var(--gm);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Total Field Cost</div>
          <div style="font-size:24px;font-weight:800;color:var(--gm)" id="fert-total">—</div>
          <div style="font-size:11px;color:var(--gm);margin-top:2px" id="fert-total-acres">0 acres</div>
        </div>
      </div>
      <button class="btn-p" style="margin-top:12px;width:100%" onclick="saveFertPlan()">💾 Save Fertilizer Plan</button>
    </div>`;
  fertRows = [];
  loadFertDefaults();
}

function _buildFertChips() {
  return S.fields.map(f=>`<div class="fchip" data-fid="${f.id}" onclick="toggleFertField(this,'${f.id}')" style="margin-bottom:5px"><span class="fchn">${esc(f.name)}</span><span class="fchm">${f.acres}ac · ${esc(f.location)}</span></div>`).join('');
}

function toggleFertField(el, fid) {
  if(fertSelFields[fid]) { delete fertSelFields[fid]; el.classList.remove('selected'); }
  else { fertSelFields[fid]=true; el.classList.add('selected'); }
  const ac = _fertTotalAcres();
  const badge = document.getElementById('fert-area-badge');
  if(badge) badge.textContent = ac > 0 ? ac.toFixed(2)+' acres selected' : 'No fields selected';
  calcFertTotal();
}

function loadFertDefaults() {
  if(!afmHasSouthPunjabPricing()) { fertRows = []; renderFertRows(); return; }
  const crop = document.getElementById('fert-crop')?.value||'Mung Bean';
  fertRows = (FERT_DEFAULTS[crop]||FERT_DEFAULTS['Mung Bean']).map(r=>({...r}));
  renderFertRows();
}

function renderFertRows() {
  const el = document.getElementById('fert-cards');
  if(!el) return;
  el.innerHTML = fertRows.map((r,i)=>`
    <div class="csp-card" style="margin-bottom:8px">
      <div class="csp-card-top" style="margin-bottom:6px">
        <span class="csp-act-badge" style="background:#1565c022;color:#1565c0">Fertilizer</span>
        <button onclick="fertRows.splice(${i},1);renderFertRows();calcFertTotal()" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:4px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600">✕ Remove</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">
        <div class="csp-edit-field">
          <label class="csp-edit-label">Stage</label>
          <input class="csp-num-input" style="width:100%;font-size:13px" value="${r.stage}" oninput="fertRows[${i}].stage=this.value">
        </div>
        <div class="csp-edit-field">
          <label class="csp-edit-label">Fertilizer</label>
          <input class="csp-num-input" style="width:100%;font-size:13px" value="${r.fert}" oninput="fertRows[${i}].fert=this.value">
        </div>
      </div>
      <div class="csp-edit-row">
        <div class="csp-edit-field">
          <label class="csp-edit-label">Qty / Acre</label>
          <div class="csp-edit-input-wrap">
            <input type="text" inputmode="decimal" class="csp-num-input" value="${r.qty}" oninput="fertRows[${i}].qty=this.value">
          </div>
        </div>
        <div class="csp-edit-sep">×</div>
        <div class="csp-edit-field">
          <label class="csp-edit-label">Rate / Ac (Rs)</label>
          <div class="csp-edit-input-wrap">
            <input type="number" inputmode="decimal" class="csp-num-input" value="${r.price}" min="0" step="1"
              oninput="fertRows[${i}].price=parseFloat(this.value)||0;calcFertTotal()">
          </div>
        </div>
      </div>
      <div class="csp-cost-row" style="margin-top:8px">
        <div class="csp-cost-cell">
          <span class="csp-cost-label">Cost/Acre</span>
          <span class="csp-cost-val">${fmtRs(r.price||0)}</span>
        </div>
        <div class="csp-cost-divider"></div>
        <div class="csp-cost-cell">
          <span class="csp-cost-label">Total (${_fertTotalAcres().toFixed(1)} ac)</span>
          <span class="csp-cost-val csp-total">${fmtRs((r.price||0)*_fertTotalAcres())}</span>
        </div>
      </div>
    </div>`).join('');
  calcFertTotal();
}

function addFertRow() { fertRows.push({stage:'New Stage',fert:'Local product',qty:'',price:afmHasSouthPunjabPricing()?5500:0}); renderFertRows(); }

function calcFertTotal() {
  const costPerAc = fertRows.reduce((s,r)=>s+(r.price||0),0);
  const ac = _fertTotalAcres();
  const grandTotal = costPerAc * ac;
  const elCpa = document.getElementById('fert-cpa');
  const elTotal = document.getElementById('fert-total');
  const elAc = document.getElementById('fert-total-acres');
  if(elCpa) elCpa.textContent = fmtRs(costPerAc);
  if(elTotal) elTotal.textContent = ac > 0 ? fmtRs(grandTotal) : '—';
  if(elAc) elAc.textContent = ac.toFixed(2)+' acres';
  // Refresh per-row totals inside cards
  document.querySelectorAll('#fert-cards .csp-cost-val.csp-total').forEach((el,i)=>{
    if(fertRows[i]) el.textContent = fmtRs((fertRows[i].price||0)*ac);
  });
  document.querySelectorAll('#fert-cards .csp-cost-label').forEach((el,i)=>{
    if(i%2===1) el.textContent = `Total (${ac.toFixed(1)} ac)`;
  });
}

function saveFertPlan() {
  const fields = Object.keys(fertSelFields);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const fieldNames = fields.map(fid=>S.fields.find(f=>f.id===fid)?.name||fid);
  const plan = {id:uid(), crop:document.getElementById('fert-crop').value, fields:fieldNames, soil:document.getElementById('fert-soil').value, rows:[...fertRows], date:todayStr()};
  S.fertPlans.push(plan);
  save(); toast('✅ Fertilizer plan saved'); renderSavedFertPlans();
}

function renderSavedFertPlans() {
  const el = document.getElementById('saved-fert-plans');
  if(!el||!(S.fertPlans||[]).length) { if(el) el.innerHTML=''; return; }
  el.innerHTML = '<div class="st" style="padding:10px 12px 4px">Saved Plans</div>'
    +S.fertPlans.slice().reverse().map(p=>`<div class="card-sm" style="margin:0 12px 5px;display:flex;justify-content:space-between;align-items:center">
      <div><div style="font-size:13px;font-weight:600">${esc(p.crop)} — ${esc((p.fields||[]).join(', '))}</div><div style="font-size:11px;color:var(--g4)">${fmtDate(p.date)} · ${(p.rows||[]).length} stages · Total ${fmtRs((p.rows||[]).reduce((s,r)=>s+r.price,0))}/ac</div></div>
      <button onclick="deleteFertPlan('${p.id}')" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:5px 9px;font-size:11px;cursor:pointer;font-family:var(--fn);font-weight:600;flex-shrink:0;margin-left:8px">🗑</button>
    </div>`).join('');
}
function deleteFertPlan(id) {
  if(!confirm('Delete this fertilizer plan?')) return;
  S.fertPlans=(S.fertPlans||[]).filter(p=>p.id!==id);
  save(); renderSavedFertPlans(); toast('Plan deleted');
}

// ================================================================
// IRRIGATION PLAN
// ================================================================
const IRR_DEFAULTS = {
  'Mung Bean': [{day:0,action:'Pre-sowing irrigation'},{day:7,action:'1st irrigation (germination)'},{day:20,action:'2nd irrigation (vegetative)'},{day:35,action:'3rd irrigation (flowering)'},{day:50,action:'4th irrigation (pod filling)'}],
  'Wheat':     [{day:0,action:'Pre-sowing irrigation'},{day:21,action:'1st irrigation (crown root)'},{day:45,action:'2nd irrigation (tillering)'},{day:65,action:'3rd irrigation (jointing)'},{day:85,action:'4th irrigation (flag leaf)'},{day:105,action:'5th irrigation (grain filling)'}],
  'Cotton':    [{day:0,action:'Pre-sowing irrigation'},{day:15,action:'1st irrigation (emergence)'},{day:30,action:'2nd irrigation (vegetative)'},{day:50,action:'3rd irrigation (squaring)'},{day:70,action:'4th irrigation (flowering)'},{day:90,action:'5th irrigation (boll development)'},{day:110,action:'6th irrigation (maturity)'}],
  'Rice':      [{day:0,action:'Flood for puddling'},{day:7,action:'Maintain 5cm water level'},{day:21,action:'Drainage for N application'},{day:28,action:'Re-flood (tillering)'},{day:60,action:'Maintain water — panicle init'},{day:90,action:'Drainage 10 days before harvest'}],
};
let irrRows = [];
let irrSelFields = {};

function _irrTotalAcres() {
  return S.fields.filter(f=>irrSelFields[f.id]).reduce((s,f)=>s+(parseFloat(f.acres)||0),0);
}

const IRR_RATE_PER_AC = 350; // default cost per irrigation per acre

function renderIrrPage() {
  const cropOpts = S.crops.map(c=>`<option>${c.name}</option>`).join('');
  irrSelFields = {};
  document.getElementById('irr-page-content').innerHTML = `
    <div style="padding:0 12px 24px">
      ${afmHasSouthPunjabPricing()?'':'<div class="card" style="border-left:4px solid #1570a6;font-size:12px;margin-bottom:10px">Local mode: built-in South Punjab irrigation dates and rates are paused. Create a schedule using local crop guidance and supplier costs.</div>'}
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div class="frow" style="margin-bottom:0">
          <div class="fg"><label class="fl">Crop</label><select class="fsel" id="irr-crop" onchange="loadIrrDefaults()">${cropOpts}</select></div>
          <div class="fg"><label class="fl">Sow Date</label><input class="fi" type="date" id="irr-sow-date" value="${todayStr()}" oninput="renderIrrSchedule()"></div>
        </div>
      </div>
      <div style="background:var(--g1);border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px">Select Fields</div>
          <div id="irr-area-badge" style="font-size:13px;font-weight:800;color:var(--gm)">No fields selected</div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:6px" id="irr-field-chips">${_buildIrrChips()}</div>
      </div>
      <div style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px">Irrigation Schedule</div>
      <div id="irr-schedule"></div>
      <button class="btn-add" onclick="addIrrRow()" style="margin-top:8px">+ Add Irrigation Event</button>
      <div style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div style="background:var(--g1);border-radius:12px;padding:14px">
          <div style="font-size:11px;color:var(--g4);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Irrigations</div>
          <div style="font-size:24px;font-weight:800;color:var(--gm)" id="irr-count">—</div>
          <div style="font-size:11px;color:var(--g4);margin-top:2px">events planned</div>
        </div>
        <div style="background:var(--gll);border-radius:12px;padding:14px;border:1.5px solid var(--gm)">
          <div style="font-size:11px;color:var(--gm);font-weight:700;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px">Est. Total Cost</div>
          <div style="font-size:24px;font-weight:800;color:var(--gm)" id="irr-total-cost">—</div>
          <div style="font-size:11px;color:var(--gm);margin-top:2px" id="irr-total-acres-lbl">@ ${esc(afmCurrencyLabel())} ${afmHasSouthPunjabPricing()?IRR_RATE_PER_AC:0}/ac/event</div>
        </div>
      </div>
      <button class="btn-p" style="margin-top:12px;width:100%" onclick="saveIrrPlan()">💾 Save Irrigation Plan</button>
    </div>`;
  irrRows = []; irrSelFields = {};
  loadIrrDefaults();
}

function _buildIrrChips() {
  return S.fields.map(f=>`<div class="fchip" data-fid="${f.id}" onclick="toggleIrrField(this,'${f.id}')" style="margin-bottom:5px"><span class="fchn">${esc(f.name)}</span><span class="fchm">${f.acres}ac · ${esc(f.location)}</span></div>`).join('');
}

function toggleIrrField(el, fid) {
  if(irrSelFields[fid]) { delete irrSelFields[fid]; el.classList.remove('selected'); }
  else { irrSelFields[fid]=true; el.classList.add('selected'); }
  const ac = _irrTotalAcres();
  const badge = document.getElementById('irr-area-badge');
  if(badge) badge.textContent = ac > 0 ? ac.toFixed(2)+' acres selected' : 'No fields selected';
  renderIrrSchedule();
}

function loadIrrDefaults() {
  if(!afmHasSouthPunjabPricing()) { irrRows = []; renderIrrSchedule(); return; }
  const crop = document.getElementById('irr-crop')?.value||'Mung Bean';
  irrRows = (IRR_DEFAULTS[crop]||IRR_DEFAULTS['Mung Bean']).map(r=>({...r, ratePerAc: IRR_RATE_PER_AC}));
  renderIrrSchedule();
}

function renderIrrSchedule() {
  const el = document.getElementById('irr-schedule');
  if(!el) return;
  const sowVal = document.getElementById('irr-sow-date')?.value || todayStr();
  const sowDate = new Date(sowVal + 'T00:00:00');
  const ac = _irrTotalAcres();

  el.innerHTML = irrRows.length ? irrRows.map((r,i) => {
    const d = new Date(sowDate); d.setDate(d.getDate()+(r.day||0));
    const rate = r.ratePerAc !== undefined ? r.ratePerAc : IRR_RATE_PER_AC;
    const totalCost = rate * ac;
    return `
      <div class="csp-card" style="margin-bottom:8px">
        <div class="csp-card-top" style="margin-bottom:4px">
          <span class="csp-act-badge" style="background:#0277bd22;color:#0277bd">💧 Irrigation</span>
          <button onclick="irrRows.splice(${i},1);renderIrrSchedule()" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:4px 9px;font-size:12px;cursor:pointer;font-family:var(--fn);font-weight:600">✕</button>
        </div>
        <div class="csp-card-item">${esc(r.action||'Irrigation')}</div>
        <div class="csp-edit-row" style="margin-top:8px">
          <div class="csp-edit-field">
            <label class="csp-edit-label">Day After Sow</label>
            <div class="csp-edit-input-wrap">
              <input type="number" inputmode="numeric" class="csp-num-input" value="${r.day||0}" min="0" step="1"
                oninput="irrRows[${i}].day=parseInt(this.value)||0;renderIrrSchedule()">
              <span class="csp-edit-unit">d</span>
            </div>
          </div>
          <div class="csp-edit-sep">→</div>
          <div class="csp-edit-field">
            <label class="csp-edit-label">Rate / Acre (Rs)</label>
            <div class="csp-edit-input-wrap">
              <input type="number" inputmode="decimal" class="csp-num-input" value="${rate}" min="0" step="10"
                oninput="irrRows[${i}].ratePerAc=parseFloat(this.value)||0;renderIrrSchedule()">
            </div>
          </div>
        </div>
        <div class="csp-cost-row" style="margin-top:8px">
          <div class="csp-cost-cell">
            <span class="csp-cost-label">Date</span>
            <span class="csp-cost-val" style="font-size:12px">${fmtDate(localDateStr(d))}</span>
          </div>
          <div class="csp-cost-divider"></div>
          <div class="csp-cost-cell">
            <span class="csp-cost-label">Cost/Acre</span>
            <span class="csp-cost-val">${fmtRs(rate)}</span>
          </div>
          <div class="csp-cost-divider"></div>
          <div class="csp-cost-cell">
            <span class="csp-cost-label">Total (${ac.toFixed(1)} ac)</span>
            <span class="csp-cost-val csp-total">${ac > 0 ? fmtRs(totalCost) : '—'}</span>
          </div>
        </div>
        <div style="margin-top:6px">
          <input type="text" class="csp-num-input" style="width:100%;font-size:13px" value="${esc(r.action||'')}" placeholder="Action description"
            oninput="irrRows[${i}].action=this.value">
        </div>
      </div>`;
  }).join('') : '<div class="card" style="font-size:12px;color:var(--g4)">No regional schedule loaded. Add local irrigation events below.</div>';

  // Update summary
  const totalCostAll = irrRows.reduce((s,r)=>s+((r.ratePerAc!==undefined?r.ratePerAc:IRR_RATE_PER_AC)*ac),0);
  const elCount = document.getElementById('irr-count');
  const elCost = document.getElementById('irr-total-cost');
  const elAcLbl = document.getElementById('irr-total-acres-lbl');
  if(elCount) elCount.textContent = irrRows.length;
  if(elCost) elCost.textContent = ac > 0 ? fmtRs(totalCostAll) : '—';
  if(elAcLbl) elAcLbl.textContent = ac > 0 ? `${ac.toFixed(2)} acres total` : `@ ${afmCurrencyLabel()} ${afmHasSouthPunjabPricing()?IRR_RATE_PER_AC:0}/ac/event`;
}

function addIrrRow() {
  const lastDay = irrRows.length ? Math.max(...irrRows.map(r=>r.day||0)) : 0;
  irrRows.push({day:lastDay+15, action:'Irrigation', ratePerAc:afmHasSouthPunjabPricing()?IRR_RATE_PER_AC:0});
  renderIrrSchedule();
}

function saveIrrPlan() {
  const fields = Object.keys(irrSelFields);
  if(!fields.length) { toast('⚠️ Select at least one field'); return; }
  const fieldNames = fields.map(fid=>S.fields.find(f=>f.id===fid)?.name||fid);
  const plan = {id:uid(), crop:document.getElementById('irr-crop').value, fields:fieldNames, sowDate:document.getElementById('irr-sow-date').value, rows:[...irrRows]};
  S.irrPlans.push(plan);
  save(); toast('✅ Irrigation plan saved'); renderSavedIrrPlans();
}

function renderSavedPestPlans() {
  const el = document.getElementById('saved-pest-plans');
  if(!el||!(S.pestPlans||[]).length) { if(el) el.innerHTML=''; return; }
  el.innerHTML = '<div class="st" style="padding:10px 12px 4px">Saved Plans</div>'
    +(S.pestPlans||[]).slice().reverse().map(p=>`<div class="card-sm" style="margin:0 12px 5px;display:flex;justify-content:space-between;align-items:center">
      <div><div style="font-size:13px;font-weight:600">${esc(p.crop)} — ${esc((p.fields||[]).join(', '))}</div><div style="font-size:11px;color:var(--g4)">${fmtDate(p.date)} · ${(p.rows||[]).length} pests · Total ${fmtRs((p.rows||[]).reduce((s,r)=>s+r.price,0))}/ac</div></div>
      <button onclick="deletePestPlan('${p.id}')" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:5px 9px;font-size:11px;cursor:pointer;font-family:var(--fn);font-weight:600;flex-shrink:0;margin-left:8px">🗑</button>
    </div>`).join('');
}
function deletePestPlan(id) {
  if(!confirm('Delete this pest plan?')) return;
  S.pestPlans=(S.pestPlans||[]).filter(p=>p.id!==id);
  save(); renderSavedPestPlans(); toast('Plan deleted');
}

function renderSavedIrrPlans() {
  const el = document.getElementById('saved-irr-plans');
  if(!el||!(S.irrPlans||[]).length) { if(el) el.innerHTML=''; return; }
  el.innerHTML = '<div class="st" style="padding:10px 12px 4px">Saved Plans</div>'
    +(S.irrPlans||[]).slice().reverse().map(p=>`<div class="card-sm" style="margin:0 12px 5px;display:flex;justify-content:space-between;align-items:center">
      <div><div style="font-size:13px;font-weight:600">${esc(p.crop)} — ${esc((p.fields||[]).join(', '))}</div><div style="font-size:11px;color:var(--g4)">Sow: ${fmtDate(p.sowDate)} · ${(p.rows||[]).length} events</div></div>
      <button onclick="deleteIrrPlan('${p.id}')" style="background:var(--rl);color:var(--rd);border:none;border-radius:6px;padding:5px 9px;font-size:11px;cursor:pointer;font-family:var(--fn);font-weight:600;flex-shrink:0;margin-left:8px">🗑</button>
    </div>`).join('');
}
function deleteIrrPlan(id) {
  if(!confirm('Delete this irrigation plan?')) return;
  S.irrPlans=(S.irrPlans||[]).filter(p=>p.id!==id);
  save(); renderSavedIrrPlans(); toast('Plan deleted');
}

// ================================================================
// NOTEBOOK — Notes & Reminders
// ================================================================
let _nbTab = 'notes';

const NOTE_COLORS = {
  green:{bg:'#e8f5e9',border:'#4caf50',text:'#1b5e20'},
  blue:{bg:'#e3f2fd',border:'#2196f3',text:'#0d47a1'},
  amber:{bg:'#fff8e1',border:'#ffc107',text:'#e65100'},
  red:{bg:'#fce4ec',border:'#e91e63',text:'#880e4f'},
  purple:{bg:'#f3e5f5',border:'#9c27b0',text:'#4a148c'},
  teal:{bg:'#e0f2f1',border:'#009688',text:'#004d40'}
};

const NOTE_TAGS = ['Farm','Personal','Financial','Legal','Health','Family','Other'];

function switchNbTab(tab, el) {
  _nbTab = tab;
  document.querySelectorAll('[id^="nb-tab-"]').forEach(t=>t.classList.remove('active'));
  if(el) el.classList.add('active');
  document.getElementById('nb-section-notes').classList.toggle('hidden', tab!=='notes');
  document.getElementById('nb-section-reminders').classList.toggle('hidden', tab!=='reminders');
  document.getElementById('nb-add-btns').innerHTML = tab==='notes'
    ? `<button style="background:var(--gm);color:#fff;border:none;padding:7px 13px;border-radius:20px;font-size:11px;font-weight:700;cursor:pointer;font-family:var(--fn)" onclick="openNoteModal()">+ Note</button>`
    : `<button style="background:var(--bl);color:#fff;border:none;padding:7px 13px;border-radius:20px;font-size:11px;font-weight:700;cursor:pointer;font-family:var(--fn)" onclick="openReminderModal()">+ Reminder</button>`;
  if(tab==='notes') renderNotes();
  else renderReminders();
}

// ---- Notes ----
function renderNotes() {
  if(!S.notes) S.notes=[];
  const query=(document.getElementById('nb-search')?.value||'').toLowerCase();
  let notes=[...S.notes];
  if(query) notes=notes.filter(n=>(n.title+n.body+n.tag).toLowerCase().includes(query));
  notes.sort((a,b)=>{if(a.pinned&&!b.pinned)return -1;if(b.pinned&&!a.pinned)return 1;return b.ts-a.ts;});
  const el=document.getElementById('notes-list');
  if(!el) return;
  if(!notes.length) { el.innerHTML='<div style="text-align:center;padding:40px 16px;color:var(--g4)"><div style="font-size:40px">📝</div><div style="font-size:14px;margin-top:8px">No notes yet.<br>Tap + Note to write.</div></div>'; return; }
  el.innerHTML=notes.map(n=>{
    const c=NOTE_COLORS[n.color||'green'];
    return`<div class="note-card" style="background:${c.bg};border-left:4px solid ${c.border}">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:5px">
        <div>
          <div style="font-size:14px;font-weight:700;color:${c.text}">${n.pinned?'📌 ':''}${esc(n.title)}</div>
          <div style="font-size:10px;color:${c.text};opacity:.7;margin-top:1px">${esc(n.tag)} · ${fmtDate(localDateStr(new Date(n.ts)))}</div>
        </div>
        <div style="display:flex;gap:5px;flex-shrink:0;margin-left:8px">
          <button onclick="toggleNotePin('${n.id}')" style="background:none;border:none;cursor:pointer;font-size:16px;padding:2px" title="${n.pinned?'Unpin':'Pin'}">${n.pinned?'📌':'📍'}</button>
          <button onclick="openNoteModal('${n.id}')" style="background:rgba(0,0,0,.08);border:none;cursor:pointer;font-size:11px;padding:3px 8px;border-radius:6px;font-family:var(--fn);font-weight:600">Edit</button>
          <button onclick="deleteNote('${n.id}')" style="background:rgba(0,0,0,.08);border:none;cursor:pointer;font-size:11px;padding:3px 8px;border-radius:6px;font-family:var(--fn);color:var(--rd);font-weight:600">Del</button>
        </div>
      </div>
      <div style="font-size:13px;color:${c.text};line-height:1.6;white-space:pre-wrap">${esc(n.body)}</div>
    </div>`;
  }).join('');
}

function toggleNotePin(id) {
  const n=S.notes.find(x=>x.id===id); if(!n) return;
  n.pinned=!n.pinned; save(); renderNotes();
  toast(n.pinned?'📌 Note pinned':'📍 Note unpinned');
}

function deleteNote(id) {
  if(!confirm('Delete this note?')) return;
  S.notes=S.notes.filter(x=>x.id!==id); save(); renderNotes(); toast('Note deleted');
}

let _editNoteId=null;
function openNoteModal(id) {
  _editNoteId=id||null;
  const n=id?S.notes.find(x=>x.id===id):null;
  const colorPicker=Object.entries(NOTE_COLORS).map(([k,c])=>`<label style="cursor:pointer"><input type="radio" name="note-color" value="${k}" ${(n?.color||'green')===k?'checked':''} style="display:none"><div style="width:28px;height:28px;border-radius:50%;background:${c.border};border:3px solid ${(n?.color||'green')===k?'var(--g7)':'transparent'};transition:all .15s"></div></label>`).join('');
  document.getElementById('generic-modal-title').textContent=id?'Edit Note':'New Note';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="fg"><label class="fl">Title</label><input class="fi" id="nm-title" value="${n?.title||''}" placeholder="Note title"></div>
    <div class="fg"><label class="fl">Body</label><textarea class="fi" id="nm-body" rows="5" placeholder="Write your note here..." style="resize:vertical">${n?.body||''}</textarea></div>
    <div class="frow">
      <div class="fg"><label class="fl">Tag</label><select class="fsel" id="nm-tag">${NOTE_TAGS.map(t=>`<option ${(n?.tag||'Personal')===t?'selected':''}>${t}</option>`).join('')}</select></div>
      <div class="fg"><label class="fl">Color</label><div style="display:flex;gap:6px;margin-top:4px" id="color-picker">${colorPicker}</div></div>
    </div>
    <button class="btn-p mt8" onclick="saveNote()">💾 ${id?'Update':'Save'} Note</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  // Make color swatches interactive
  document.querySelectorAll('#color-picker input[type=radio]').forEach(r=>r.addEventListener('change',()=>{document.querySelectorAll('#color-picker label div').forEach((d,i)=>{const inputs=document.querySelectorAll('#color-picker input');d.style.borderColor=inputs[i].checked?'var(--g7)':'transparent';});}));
}

function saveNote() {
  const title=document.getElementById('nm-title').value.trim();
  const body=document.getElementById('nm-body').value.trim();
  if(!title&&!body) { toast('⚠️ Enter title or body'); return; }
  const color=document.querySelector('#color-picker input[type=radio]:checked')?.value||'green';
  const note={id:_editNoteId||uid(),title:title||'Untitled',body,tag:document.getElementById('nm-tag').value,color,pinned:(_editNoteId?(S.notes.find(x=>x.id===_editNoteId)?.pinned||false):false),ts:_editNoteId?(S.notes.find(x=>x.id===_editNoteId)?.ts||Date.now()):Date.now()};
  if(!S.notes) S.notes=[];
  if(_editNoteId) S.notes=S.notes.map(n=>n.id===_editNoteId?note:n);
  else S.notes.unshift(note);
  save(); closeGenericModal(); renderNotes(); toast(_editNoteId?'✅ Note updated':'✅ Note saved'); _editNoteId=null;
}

// ---- Reminders ----
const PRIORITY_STYLE={High:{bg:'#fce4ec',col:'#880e4f',dot:'var(--rd)'},Normal:{bg:'var(--al)',col:'#856404',dot:'var(--am)'},Low:{bg:'var(--gp)',col:'var(--gm)',dot:'var(--gl)'}};

function renderReminders() {
  if(!S.reminders) S.reminders=[];
  const today=new Date(); today.setHours(0,0,0,0);
  const sorted=[...S.reminders].sort((a,b)=>{
    if(a.done&&!b.done) return 1; if(b.done&&!a.done) return -1;
    return (a.dueDate||'9999').localeCompare(b.dueDate||'9999');
  });
  const el=document.getElementById('reminders-list');
  if(!el) return;
  if(!sorted.length) { el.innerHTML='<div style="text-align:center;padding:40px 16px;color:var(--g4)"><div style="font-size:40px">⏰</div><div style="font-size:14px;margin-top:8px">No reminders yet.<br>Tap + Reminder to add.</div></div>'; return; }
  el.innerHTML=sorted.map(r=>{
    const due=r.dueDate?new Date(r.dueDate+'T00:00:00'):null;
    const daysLeft=due?Math.round((due-today)/(1000*60*60*24)):null;
    const isOverdue=daysLeft!==null&&daysLeft<0&&!r.done;
    const ps=PRIORITY_STYLE[r.priority||'Normal'];
    let dueLabel='';
    if(daysLeft!==null&&!r.done) dueLabel=isOverdue?`<span style="color:var(--rd);font-weight:700">Overdue ${Math.abs(daysLeft)}d</span>`:daysLeft===0?`<span style="color:#856404;font-weight:700">Due today</span>`:`<span style="color:var(--g4)">Due in ${daysLeft}d</span>`;
    return`<div class="reminder-card ${isOverdue?'reminder-overdue':r.done?'reminder-done':''}" style="background:${r.done?'var(--g1)':isOverdue?'#fce4ec':ps.bg};border-left:4px solid ${r.done?'var(--g4)':isOverdue?'var(--rd)':ps.dot}">
      <div style="display:flex;align-items:flex-start;gap:10px">
        <div onclick="toggleReminderDone('${r.id}')" style="width:22px;height:22px;border-radius:50%;border:2.5px solid ${r.done?'var(--gm)':'var(--g4)'};background:${r.done?'var(--gm)':'#fff'};flex-shrink:0;cursor:pointer;display:flex;align-items:center;justify-content:center;margin-top:1px;transition:all .15s">${r.done?'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>':''}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:${r.done?'400':'700'};text-decoration:${r.done?'line-through':'none'};color:${r.done?'var(--g4)':'var(--g7)'}">${esc(r.title)}</div>
          <div style="display:flex;align-items:center;gap:8px;margin-top:3px;flex-wrap:wrap">
            <span style="font-size:10px;font-weight:700;background:${ps.bg};color:${ps.col};padding:2px 7px;border-radius:10px">${r.priority||'Normal'}</span>
            ${r.dueDate?`<span style="font-size:11px">${fmtDate(r.dueDate)}</span>`:''}
            ${dueLabel}
          </div>
          ${r.note?`<div style="font-size:12px;color:var(--g4);margin-top:4px;line-height:1.5">${esc(r.note)}</div>`:''}
        </div>
        <div style="display:flex;gap:4px;flex-shrink:0">
          <button onclick="openReminderModal('${r.id}')" style="background:rgba(0,0,0,.08);border:none;cursor:pointer;font-size:11px;padding:3px 8px;border-radius:6px;font-family:var(--fn);font-weight:600">Edit</button>
          <button onclick="deleteReminder('${r.id}')" style="background:none;border:none;cursor:pointer;font-size:14px;color:var(--g4);padding:0 2px">✕</button>
        </div>
      </div>
    </div>`;
  }).join('');
}

function toggleReminderDone(id) {
  const r=S.reminders.find(x=>x.id===id); if(!r) return;
  r.done=!r.done; save(); renderReminders(); renderDash();
  toast(r.done?'✅ Marked done':'↩️ Marked undone');
}

function deleteReminder(id) {
  if(!confirm('Delete this reminder?')) return;
  S.reminders=S.reminders.filter(x=>x.id!==id); save(); renderReminders(); renderDash(); toast('Reminder deleted');
}

let _editRemId=null;
function openReminderModal(id) {
  _editRemId=id||null;
  const r=id?S.reminders.find(x=>x.id===id):null;
  document.getElementById('generic-modal-title').textContent=id?'Edit Reminder':'New Reminder';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="fg"><label class="fl">Title</label><input class="fi" id="rm-title" value="${r?.title||''}" placeholder="e.g. Pay MCB installment, File tax return"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Due Date</label><input class="fi" type="date" id="rm-date" value="${r?.dueDate||''}"></div>
      <div class="fg"><label class="fl">Priority</label><select class="fsel" id="rm-priority">
        ${['High','Normal','Low'].map(p=>`<option ${(r?.priority||'Normal')===p?'selected':''}>${p}</option>`).join('')}
      </select></div>
    </div>
    <div class="fg"><label class="fl">Note (optional)</label><input class="fi" id="rm-note" value="${r?.note||''}" placeholder="Additional details..."></div>
    <button class="btn-p mt8" onclick="saveReminder()">💾 ${id?'Update':'Save'} Reminder</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveReminder() {
  const title=document.getElementById('rm-title').value.trim();
  if(!title) { toast('⚠️ Enter reminder title'); return; }
  const rem={id:_editRemId||uid(),title,dueDate:document.getElementById('rm-date').value,priority:document.getElementById('rm-priority').value,note:document.getElementById('rm-note').value.trim(),done:_editRemId?(S.reminders.find(x=>x.id===_editRemId)?.done||false):false,ts:_editRemId?(S.reminders.find(x=>x.id===_editRemId)?.ts||Date.now()):Date.now()};
  if(!S.reminders) S.reminders=[];
  if(_editRemId) S.reminders=S.reminders.map(x=>x.id===_editRemId?rem:x);
  else S.reminders.unshift(rem);
  save(); closeGenericModal(); renderReminders(); renderDash(); toast(_editRemId?'✅ Reminder updated':'✅ Reminder saved'); _editRemId=null;
}


// ================================================================
// ================================================================
// CROP CALENDAR ENGINE + TASK MANAGEMENT
// ================================================================
// ================================================================

// ---- Crop stage task templates ----
const CROP_STAGE_TASKS = {
  'Mung Bean': [
    {daysFromSow:0,  stage:'Land Prep',    title:'Land preparation & levelling', cat:'Machinery', assignTo:'Partner'},
    {daysFromSow:0,  stage:'Land Prep',    title:'Apply gypsum (saline fields)', cat:'Input',     assignTo:'Owner'},
    {daysFromSow:1,  stage:'Sowing',       title:'Seed treatment & sowing',      cat:'Seed',      assignTo:'Both'},
    {daysFromSow:3,  stage:'Sowing',       title:'Pre-emergence herbicide spray', cat:'Spray',    assignTo:'Both'},
    {daysFromSow:7,  stage:'Germination',  title:'1st irrigation (germination)', cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:15, stage:'Vegetative',   title:'DAP fertilizer application',   cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:20, stage:'Vegetative',   title:'2nd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:22, stage:'Vegetative',   title:'Whitefly spray check',         cat:'Spray',     assignTo:'Both'},
    {daysFromSow:30, stage:'Flowering',    title:'3rd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:32, stage:'Flowering',    title:'Urea top-dressing',            cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:38, stage:'Flowering',    title:'Aphid/Pod borer spray',        cat:'Spray',     assignTo:'Both'},
    {daysFromSow:45, stage:'Pod Fill',     title:'4th irrigation (pod filling)', cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:55, stage:'Pod Fill',     title:'Final spray if needed',        cat:'Spray',     assignTo:'Both'},
    {daysFromSow:65, stage:'Harvest',      title:'Harvest — record yield/field', cat:'Harvest',   assignTo:'Both'},
    {daysFromSow:66, stage:'Harvest',      title:'Threshing & bagging',          cat:'Labor',     assignTo:'Both'},
    {daysFromSow:68, stage:'Sale',         title:'Transport to mandi / sale',    cat:'Sale',      assignTo:'Owner'},
  ],
  'Wheat': [
    {daysFromSow:0,  stage:'Land Prep',    title:'Deep ploughing',               cat:'Machinery', assignTo:'Partner'},
    {daysFromSow:1,  stage:'Land Prep',    title:'DAP at sowing',                cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:2,  stage:'Sowing',       title:'Seed drill sowing',            cat:'Seed',      assignTo:'Both'},
    {daysFromSow:21, stage:'Crown Root',   title:'1st irrigation (crown root)',  cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:30, stage:'Tillering',    title:'Urea top-dressing (tillering)',cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:45, stage:'Tillering',    title:'2nd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:47, stage:'Tillering',    title:'Aphid spray check',            cat:'Spray',     assignTo:'Both'},
    {daysFromSow:65, stage:'Jointing',     title:'3rd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:67, stage:'Jointing',     title:'Yellow rust spray if present', cat:'Spray',     assignTo:'Both'},
    {daysFromSow:85, stage:'Flag Leaf',    title:'4th irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:105,stage:'Grain Fill',   title:'5th irrigation (grain fill)',  cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:120,stage:'Maturity',     title:'Stop irrigation — drying',     cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:130,stage:'Harvest',      title:'Combine/manual harvest',       cat:'Harvest',   assignTo:'Both'},
    {daysFromSow:131,stage:'Harvest',      title:'Threshing & bagging',          cat:'Labor',     assignTo:'Both'},
    {daysFromSow:133,stage:'Sale',         title:'Transport to mandi / sale',    cat:'Sale',      assignTo:'Owner'},
  ],
  'Cotton': [
    {daysFromSow:0,  stage:'Land Prep',    title:'Deep ploughing + ridging',     cat:'Machinery', assignTo:'Partner'},
    {daysFromSow:1,  stage:'Sowing',       title:'Seed sowing on ridges',        cat:'Seed',      assignTo:'Both'},
    {daysFromSow:15, stage:'Emergence',    title:'1st irrigation (emergence)',   cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:20, stage:'Vegetative',   title:'Thinning & gap filling',       cat:'Labor',     assignTo:'Both'},
    {daysFromSow:25, stage:'Vegetative',   title:'Thrips/jassid early spray',    cat:'Spray',     assignTo:'Both'},
    {daysFromSow:30, stage:'Vegetative',   title:'2nd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:35, stage:'Vegetative',   title:'Urea + DAP top-dress',         cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:45, stage:'Squaring',     title:'Whitefly spray',               cat:'Spray',     assignTo:'Both'},
    {daysFromSow:50, stage:'Squaring',     title:'3rd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:65, stage:'Flowering',    title:'4th irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:70, stage:'Flowering',    title:'Pink bollworm spray',          cat:'Spray',     assignTo:'Both'},
    {daysFromSow:85, stage:'Boll Dev',     title:'5th irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:90, stage:'Boll Dev',     title:'Mealy bug / BPH check',        cat:'Spray',     assignTo:'Both'},
    {daysFromSow:110,stage:'Boll Dev',     title:'6th irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:150,stage:'Harvest',      title:'1st picking — record yield',   cat:'Harvest',   assignTo:'Both'},
    {daysFromSow:165,stage:'Harvest',      title:'2nd picking & final sale',     cat:'Sale',      assignTo:'Owner'},
  ],
  'Rice': [
    {daysFromSow:0,  stage:'Land Prep',    title:'Puddling & flood irrigation',  cat:'Machinery', assignTo:'Partner'},
    {daysFromSow:1,  stage:'Nursery',      title:'Nursery sowing',               cat:'Seed',      assignTo:'Both'},
    {daysFromSow:25, stage:'Transplant',   title:'Transplanting (hired labor)',  cat:'Labor',     assignTo:'Both'},
    {daysFromSow:28, stage:'Tillering',    title:'Maintain 5cm water level',     cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:30, stage:'Tillering',    title:'DAP + Urea basal dose',        cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:45, stage:'Tillering',    title:'Stem borer spray',             cat:'Spray',     assignTo:'Both'},
    {daysFromSow:55, stage:'Tillering',    title:'2nd Urea application',         cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:65, stage:'Panicle',      title:'BPH spray check',              cat:'Spray',     assignTo:'Both'},
    {daysFromSow:80, stage:'Heading',      title:'Neck blast spray',             cat:'Spray',     assignTo:'Both'},
    {daysFromSow:90, stage:'Grain Fill',   title:'Drain field — pre-harvest',    cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:120,stage:'Harvest',      title:'Combine harvest',              cat:'Harvest',   assignTo:'Both'},
    {daysFromSow:122,stage:'Sale',         title:'Dry, bag and sell',            cat:'Sale',      assignTo:'Owner'},
  ],
  'Sunflower': [
    {daysFromSow:0,  stage:'Land Prep',    title:'Land preparation',             cat:'Machinery', assignTo:'Partner'},
    {daysFromSow:1,  stage:'Sowing',       title:'Seed sowing',                  cat:'Seed',      assignTo:'Both'},
    {daysFromSow:10, stage:'Germination',  title:'1st irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:20, stage:'Vegetative',   title:'DAP + Urea application',       cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:30, stage:'Vegetative',   title:'2nd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:35, stage:'Vegetative',   title:'Aphid spray',                  cat:'Spray',     assignTo:'Both'},
    {daysFromSow:50, stage:'Flowering',    title:'3rd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:70, stage:'Head Form',    title:'4th irrigation + head moth',   cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:95, stage:'Harvest',      title:'Harvest & threshing',          cat:'Harvest',   assignTo:'Both'},
    {daysFromSow:97, stage:'Sale',         title:'Sale to oil mill',             cat:'Sale',      assignTo:'Owner'},
  ],
  'Canola': [
    {daysFromSow:0,  stage:'Land Prep',    title:'Land preparation',             cat:'Machinery', assignTo:'Partner'},
    {daysFromSow:1,  stage:'Sowing',       title:'Seed drill sowing',            cat:'Seed',      assignTo:'Both'},
    {daysFromSow:10, stage:'Germination',  title:'1st irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:20, stage:'Rosette',      title:'DAP top-dress',                cat:'Fertilizer',assignTo:'Both'},
    {daysFromSow:25, stage:'Rosette',      title:'Aphid spray check',            cat:'Spray',     assignTo:'Both'},
    {daysFromSow:40, stage:'Bolting',      title:'2nd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:55, stage:'Flowering',    title:'Alternaria spray',             cat:'Spray',     assignTo:'Both'},
    {daysFromSow:70, stage:'Pod Fill',     title:'3rd irrigation',               cat:'Irrigation',assignTo:'Partner'},
    {daysFromSow:115,stage:'Harvest',      title:'Harvest — swathing or direct', cat:'Harvest',   assignTo:'Both'},
    {daysFromSow:118,stage:'Sale',         title:'Sale to oil mill',             cat:'Sale',      assignTo:'Owner'},
  ],
};

const TASK_CAT_BADGE = {
  Machinery:'background:#e8eaf6;color:#3949ab',
  Input:'background:#f3e5f5;color:#6a1b9a',
  Seed:'background:#f3e5f5;color:#6a1b9a',
  Fertilizer:'background:#e8f5e9;color:#2e7d32',
  Spray:'background:#e3f2fd;color:#1565c0',
  Irrigation:'background:#e0f7fa;color:#006064',
  Labor:'background:#fce4ec;color:#880e4f',
  Harvest:'background:#fff3e0;color:#e65100',
  Sale:'background:#e8f5e9;color:#1b5e20',
  Other:'background:var(--g1);color:var(--g7)',
};

const TASK_STATUS_LABEL = {pending:'⏳ Pending', done:'✅ Done', skipped:'⏭ Skipped'};

// Generate tasks for a cycle
function generateTasksForCycle(cycle) {
  if(!cycle.start) return [];
  const sowDate = new Date(cycle.start+'T00:00:00');
  const template = CROP_STAGE_TASKS[cycle.crop] || [];
  return template.map(t => {
    const due = new Date(sowDate);
    due.setDate(due.getDate() + t.daysFromSow);
    return {
      id: uid(),
      cycleId: cycle.id,
      crop: cycle.crop,
      fields: [...cycle.fields],
      stage: t.stage,
      title: t.title,
      cat: t.cat,
      assignTo: t.assignTo,
      dueDate: localDateStr(due),
      status: 'pending',
      cost: 0,
      costType: 'flat', // flat | per_acre | per_day
      days: 1,
      note: '',
      laborType: t.cat==='Labor'?'hired':'',
    };
  });
}

// ================================================================
// TASK PAGE RENDER
// ================================================================
var taskFilter = 'all'; // default to 'all' — matches the 'All' tab that is visually active in HTML
let taskCycleFilter = 'all';

function renderTasksPage() {
  if(!S.tasks) S.tasks=[];
  const total  = S.tasks.length;
  const done   = S.tasks.filter(t=>t.status==='done').length;
  const today0 = new Date(); today0.setHours(0,0,0,0);
  const overdue= S.tasks.filter(t=>t.status==='pending'&&t.dueDate&&new Date(t.dueDate+'T00:00:00')<today0).length;
  const doneCost = S.tasks.filter(t=>t.status==='done').reduce((s,t)=>s+computeTaskCost(t),0);
  const cycles = S.cycles.filter(c=>c.status!=='completed');
  const cycleOpts = '<option value="all">All Cycles</option>'+cycles.map(c=>`<option value="${c.id}" ${taskCycleFilter===c.id?'selected':''}>${c.emoji} ${c.crop} (${c.fields.join('+')})</option>`).join('');

  // Render into #task-summary
  const sumEl = document.getElementById('task-summary');
  if(sumEl) sumEl.innerHTML =
    '<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px">'
    +`<div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--gm)">${done}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Done</div></div>`
    +`<div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--am)">${total-done}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Pending</div></div>`
    +`<div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--rd)">${overdue}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Overdue</div></div>`
    +`<div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:12px;font-weight:700;color:var(--bl)">${fmtRs(doneCost)}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Spent</div></div>`
    +'</div>'
    +`<select class="fsel" id="task-cycle-filter" onchange="taskCycleFilter=this.value;renderTasksList()" style="margin-bottom:8px">${cycleOpts}</select>`;

  // Sync static filter pill active states
  document.querySelectorAll('#task-filter-tabs .fp').forEach(p=>{
    const m = (p.getAttribute('onclick')||'').match(/'([a-z]+)'/);
    if(m) p.classList.toggle('active', m[1]===taskFilter);
  });

  renderTasksList();
}

function computeTaskCost(t) {
  if(!t.cost) return 0;
  if(t.costType==='per_acre') {
    const totalAcres = (t.fields||[]).reduce((s,fn)=>{const f=S.fields.find(x=>x.name===fn);return s+(f?f.acres:0);},0);
    return Math.round(t.cost * (totalAcres||1));
  }
  if(t.costType==='per_day') return Math.round(t.cost * (t.days||1));
  return t.cost;
}

function renderTasksList() {
  const el = document.getElementById('task-list') || document.getElementById('tasks-list');
  if(!el) return;
  const today = new Date(); today.setHours(0,0,0,0);

  let tasks = [...(S.tasks||[])];

  // Cycle filter
  if(taskCycleFilter!=='all') tasks = tasks.filter(t=>t.cycleId===taskCycleFilter);

  // Status filter
  if(taskFilter==='pending') tasks = tasks.filter(t=>t.status==='pending');
  else if(taskFilter==='done') tasks = tasks.filter(t=>t.status==='done');
  else if(taskFilter==='overdue') tasks = tasks.filter(t=>t.status==='pending'&&t.dueDate&&new Date(t.dueDate+'T00:00:00')<today);
  else if(taskFilter==='today') tasks = tasks.filter(t=>t.dueDate===localDateStr(today));

  // Sort: overdue first, then by date
  tasks.sort((a,b)=>{
    if(a.status==='done'&&b.status!=='done') return 1;
    if(b.status==='done'&&a.status!=='done') return -1;
    return (a.dueDate||'9999').localeCompare(b.dueDate||'9999');
  });

  if(!tasks.length) {
    el.innerHTML='<div style="text-align:center;padding:32px 16px;color:var(--g4)"><div style="font-size:36px">✅</div><div style="font-size:13px;margin-top:8px">No tasks here.<br>Generate tasks from a Crop Cycle or add one manually.</div></div>';
    return;
  }

  // Group by stage
  const groups={};
  tasks.forEach(t=>{ const g=t.stage||'General'; if(!groups[g]) groups[g]=[]; groups[g].push(t); });

  let html='';
  Object.entries(groups).forEach(([stage, stasks])=>{
    html+=`<div style="font-size:10px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;padding:8px 0 4px">${stage}</div>`;
    stasks.forEach(t=>{
      const due = t.dueDate?new Date(t.dueDate+'T00:00:00'):null;
      const daysLeft = due?Math.round((due-today)/(86400000)):null;
      const isOverdue = daysLeft!==null&&daysLeft<0&&t.status==='pending';
      const isDueToday = daysLeft===0&&t.status==='pending';
      const computed = computeTaskCost(t);
      const catStyle = TASK_CAT_BADGE[t.cat]||'background:var(--g1);color:var(--g7)';
      let dueBadge='';
      if(t.status==='pending'&&daysLeft!==null) {
        if(isOverdue) dueBadge=`<span style="color:var(--rd);font-size:10px;font-weight:700">⚠ ${Math.abs(daysLeft)}d overdue</span>`;
        else if(isDueToday) dueBadge=`<span style="color:#856404;font-size:10px;font-weight:700">Due today</span>`;
        else dueBadge=`<span style="color:var(--g4);font-size:10px">In ${daysLeft}d</span>`;
      }
      const assignBadge = t.assignTo==='Partner'?`<span style="font-size:10px;background:#fce4ec;color:#880e4f;padding:2px 6px;border-radius:8px">Partner</span>`
        :t.assignTo==='Owner'?`<span style="font-size:10px;background:var(--gp);color:var(--gm);padding:2px 6px;border-radius:8px">Owner</span>`
        :`<span style="font-size:10px;background:var(--bll);color:var(--bl);padding:2px 6px;border-radius:8px">Both</span>`;
      html+=`<div class="card-sm" style="margin-bottom:6px;border-left:3px solid ${isOverdue?'var(--rd)':isDueToday?'var(--am)':t.status==='done'?'var(--gl)':'var(--g2)'}">
        <div style="display:flex;align-items:flex-start;gap:8px">
          <div onclick="cycleTaskStatus('${t.id}')" style="width:22px;height:22px;border-radius:50%;border:2.5px solid ${t.status==='done'?'var(--gm)':'var(--g4)'};background:${t.status==='done'?'var(--gm)':'#fff'};flex-shrink:0;cursor:pointer;display:flex;align-items:center;justify-content:center;margin-top:1px">${t.status==='done'?'<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3"><polyline points="20 6 9 17 4 12"/></svg>':''}</div>
          <div style="flex:1;min-width:0">
            <div style="font-size:13px;font-weight:${t.status==='done'?'400':'600'};text-decoration:${t.status==='done'?'line-through':'none'};color:${t.status==='done'?'var(--g4)':'var(--g7)'}">${esc(t.title)}</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;align-items:center">
              <span style="font-size:10px;padding:1px 6px;border-radius:8px;${catStyle}">${t.cat}</span>
              ${assignBadge}
              ${dueBadge}
              ${computed>0?`<span style="font-size:10px;color:var(--gm);font-weight:600">${fmtRs(computed)}</span>`:''}
            </div>
            <div style="font-size:11px;color:var(--g4);margin-top:2px">${t.fields?t.fields.join(', '):''}</div>
          </div>
          <div style="display:flex;gap:3px;flex-shrink:0">
            <button onclick="openTaskModal('${t.id}')" style="background:var(--bll);color:var(--bl);border:none;cursor:pointer;font-size:10px;padding:3px 7px;border-radius:6px;font-family:var(--fn);font-weight:600">Edit</button>
            <button onclick="deleteTask('${t.id}')" style="background:none;border:none;cursor:pointer;font-size:13px;color:var(--g4);padding:0 2px">✕</button>
          </div>
        </div>
        ${t.note?`<div style="font-size:11px;color:var(--g4);margin-top:4px;padding-left:30px">${esc(t.note)}</div>`:''}
      </div>`;
    });
  });
  el.innerHTML=html;
  if(el.id==='task-list') {
    el.insertAdjacentHTML('beforeend',
      '<div style="display:flex;gap:8px;margin-top:10px">'
      +'<button class="btn-add" style="flex:1;margin-top:0" onclick="openTaskModal()">+ Add Custom Task</button>'
      +'<button onclick="shareTasksWhatsApp()" style="flex:1;background:#25d366;color:#fff;border:none;border-radius:10px;padding:11px 14px;font-size:13px;font-weight:700;cursor:pointer;font-family:var(--fn);display:flex;align-items:center;justify-content:center;gap:6px">📤 Share List</button>'
      +'</div>'
    );
  }
}

function shareTasksWhatsApp() {
  const today = new Date(); today.setHours(0,0,0,0);
  let tasks = [...(S.tasks||[])];

  // Apply same filters as the current view
  if(taskCycleFilter!=='all') tasks = tasks.filter(t=>t.cycleId===taskCycleFilter);
  if(taskFilter==='pending')  tasks = tasks.filter(t=>t.status==='pending');
  else if(taskFilter==='done') tasks = tasks.filter(t=>t.status==='done');
  else if(taskFilter==='overdue') tasks = tasks.filter(t=>t.status==='pending'&&t.dueDate&&new Date(t.dueDate+'T00:00:00')<today);
  else if(taskFilter==='today') tasks = tasks.filter(t=>t.dueDate===localDateStr(today));

  tasks.sort((a,b)=>{
    if(a.status==='done'&&b.status!=='done') return 1;
    if(b.status==='done'&&a.status!=='done') return -1;
    return (a.dueDate||'9999').localeCompare(b.dueDate||'9999');
  });

  if(!tasks.length){ toast('⚠️ No tasks to share'); return; }

  const filterLabel = {all:'All',pending:'Pending',done:'Done',overdue:'Overdue',today:'Due Today'}[taskFilter]||'';
  const cycleLabel  = taskCycleFilter==='all'?'':S.cycles.find(c=>c.id===taskCycleFilter)?.crop||'';
  const dateStr     = new Date().toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'});

  let msg = `\u2705 *Farm Task List \u2014 ${filterLabel}*\n`;
  if(cycleLabel) msg += `\uD83C\uDF31 Cycle: ${cycleLabel}\n`;
  msg += `\uD83D\uDCC5 ${dateStr}\n`;
  msg += `\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\n`;

  // Group by stage
  const groups={};
  tasks.forEach(t=>{ const g=t.stage||'General'; if(!groups[g]) groups[g]=[]; groups[g].push(t); });

  Object.entries(groups).forEach(([stage, stasks])=>{
    msg += `\n*${stage}*\n`;
    stasks.forEach(t=>{
      const statusIcon = t.status==='done'?'\u2705':t.status==='skipped'?'\u23ED\uFE0F':'\u2B1C';
      const due = t.dueDate?new Date(t.dueDate+'T00:00:00'):null;
      const daysLeft = due?Math.round((due-today)/86400000):null;
      let dueTag = '';
      if(t.status==='pending'&&daysLeft!==null){
        if(daysLeft<0) dueTag = ` \u26A0\uFE0F ${Math.abs(daysLeft)}d overdue`;
        else if(daysLeft===0) dueTag = ' \uD83D\uDD34 Due today';
        else dueTag = ` (${daysLeft}d)`;
      }
      const cost = computeTaskCost(t);
      const costTag = cost>0?` \u00B7 ${afmCurrencyLabel()} ${cost.toLocaleString()}`:'';
      const fields = (t.fields||[]).join(', ');
      msg += `${statusIcon} ${t.title}${dueTag}${costTag}`;
      if(fields) msg += `\n   \uD83D\uDCCD ${fields}`;
      if(t.note) msg += `\n   \uD83D\uDCAC ${t.note}`;
      msg += '\n';
    });
  });

  const pending = tasks.filter(t=>t.status==='pending').length;
  const done    = tasks.filter(t=>t.status==='done').length;
  const overdue = tasks.filter(t=>t.status==='pending'&&t.dueDate&&new Date(t.dueDate+'T00:00:00')<today).length;
  const totalCost = tasks.filter(t=>t.status==='done').reduce((s,t)=>s+computeTaskCost(t),0);
  msg += `\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\n`;
  msg += `\uD83D\uDCCA ${tasks.length} tasks \u00B7 \u2705 ${done} done \u00B7 \u2B1C ${pending} pending`;
  if(overdue) msg += ` \u00B7 \u26A0\uFE0F ${overdue} overdue`;
  if(totalCost) msg += `\n\uD83D\uDCB0 Done cost: ${afmCurrencyLabel()} ${totalCost.toLocaleString()}`;

  window.open('https://wa.me/?text='+encodeURIComponent(msg),'_blank');
}

function cycleTaskStatus(id) {
  const t = (S.tasks||[]).find(x=>x.id===id); if(!t) return;
  const order = ['pending','done','skipped'];
  const cur = order.indexOf(t.status);
  t.status = order[(cur+1)%order.length];
  // If marking done and has cost, offer to push to ledger
  if(t.status==='done'&&computeTaskCost(t)>0) {
    save(); renderTasksPage();
    toast(`✅ Task done — tap Edit to log cost to ledger`);
  } else {
    save(); renderTasksPage();
    toast(t.status==='done'?'✅ Task done':'↩️ '+TASK_STATUS_LABEL[t.status]);
  }
  renderDash();
}

function deleteTask(id) {
  if(!confirm('Delete this task?')) return;
  S.tasks=(S.tasks||[]).filter(x=>x.id!==id); save(); renderTasksPage(); renderDash(); toast('Task deleted');
}

let _editTaskId=null;
function openTaskModal(id) {
  _editTaskId=id||null;
  const t=id?(S.tasks||[]).find(x=>x.id===id):null;
  const cycleOpts=S.cycles.map(c=>`<option value="${c.id}" ${t?.cycleId===c.id?'selected':''}>${c.emoji} ${c.crop} — ${c.fields.join('+')}</option>`).join('');
  const catOpts=Object.keys(TASK_CAT_BADGE).map(c=>`<option ${(t?.cat||'Labor')===c?'selected':''}>${c}</option>`).join('');
  const fieldChecks=S.fields.map(f=>`<label style="display:flex;align-items:center;gap:8px;padding:4px 0;cursor:pointer"><input type="checkbox" class="tk-fchk" value="${esc(f.name)}" ${(t?.fields||[]).includes(f.name)?'checked':''} style="width:16px;height:16px;accent-color:var(--gm)"><span style="font-size:13px">${esc(f.name)} <span style="color:var(--g4);font-size:10px">${f.acres}ac</span></span></label>`).join('');
  const bodyHTML =
    '<div class="fg"><label class="fl">Title</label><input class="fi" id="tk-title" value="'+(t?.title||'')+'" placeholder="e.g. Apply DAP fertilizer"></div>'
    +'<div class="frow"><div class="fg"><label class="fl">Category</label><select class="fsel" id="tk-cat">'+catOpts+'</select></div>'
    +'<div class="fg"><label class="fl">Crop Cycle</label><select class="fsel" id="tk-cycle"><option value="">None</option>'+cycleOpts+'</select></div></div>'
    +'<div class="fg"><label class="fl">Stage</label><input class="fi" id="tk-stage" value="'+(t?.stage||'')+'" placeholder="e.g. Vegetative, Flowering"></div>'
    +'<div class="fg"><label class="fl">Fields</label>'+fieldChecks+'</div>'
    +'<div class="frow"><div class="fg"><label class="fl">Assigned To</label><select class="fsel" id="tk-assign">'
    +['Both','Owner','Partner','Hired'].map(a=>`<option ${(t?.assignTo||'Both')===a?'selected':''}>${a}</option>`).join('')
    +'</select></div><div class="fg"><label class="fl">Due Date</label><input class="fi" type="date" id="tk-due" value="'+(t?.dueDate||'')+'"></div></div>'
    +'<div style="background:var(--g1);border-radius:var(--rs);padding:10px 12px;margin-bottom:10px">'
    +'<div style="font-size:11px;font-weight:700;color:var(--g7);text-transform:uppercase;letter-spacing:.4px;margin-bottom:8px">Cost Entry</div>'
    +'<div class="frow"><div class="fg"><label class="fl">Cost Type</label><select class="fsel" id="tk-ctype" onchange="updateTaskCostPreview()">'
    +`<option value="flat" ${(t?.costType||'flat')==='flat'?'selected':''}>Flat (total)</option>`
    +`<option value="per_acre" ${t?.costType==='per_acre'?'selected':''}>Per Acre</option>`
    +`<option value="per_day" ${t?.costType==='per_day'?'selected':''}>Per Day</option>`
    +'</select></div><div class="fg"><label class="fl">Rate (Rs)</label><input class="fi" type="number" id="tk-cost" value="'+(t?.cost||'')+'" placeholder="0" oninput="updateTaskCostPreview()"></div></div>'
    +'<div class="fg" id="tk-days-row" style="'+(t?.costType==='per_day'?'':'display:none')+'"><label class="fl">Number of Days</label><input class="fi" type="number" id="tk-days" value="'+(t?.days||1)+'" oninput="updateTaskCostPreview()"></div>'
    +'<div id="tk-cost-preview" style="font-size:12px;color:var(--gm);font-weight:600;margin-top:4px"></div></div>'
    +'<div class="fg"><label class="fl">Note</label><input class="fi" id="tk-note" value="'+(t?.note||'')+'" placeholder="optional"></div>'
    +'<div class="frow"><div class="fg"><label class="fl">Status</label><select class="fsel" id="tk-status">'
    +Object.entries(TASK_STATUS_LABEL).map(([k,v])=>`<option value="${k}" ${(t?.status||'pending')===k?'selected':''}>${v}</option>`).join('')
    +'</select></div></div>'
    +(id&&computeTaskCost(t)>0?`<button class="btn-s" onclick="pushTaskToLedger('${id}')" style="margin-bottom:6px">📋 Push Cost to Ledger</button>`:'')
    +`<button class="btn-p mt8" onclick="saveTaskModal()">💾 ${id?'Update':'Save'} Task</button>`
    +'<button class="btn-s" onclick="closeTaskModal()">Cancel</button>';

  // Prefer dedicated #task-modal; fall back to generic-modal
  const taskModal = document.getElementById('task-modal');
  if(taskModal) {
    const titleEl = document.getElementById('task-modal-title');
    const bodyEl  = taskModal.querySelector('.mbody');
    if(titleEl) titleEl.textContent = id?'Edit Task':'New Task';
    if(bodyEl)  bodyEl.innerHTML = bodyHTML;
    taskModal.classList.remove('hidden');
  } else {
    document.getElementById('generic-modal-title').textContent = id?'Edit Task':'New Task';
    document.getElementById('generic-modal-body').innerHTML = bodyHTML;
    document.getElementById('generic-modal').classList.remove('hidden');
  }
  const ct=document.getElementById('tk-ctype');
  if(ct) ct.addEventListener('change',function(){const r=document.getElementById('tk-days-row');if(r)r.style.display=this.value==='per_day'?'':'none';});
  updateTaskCostPreview();
}

// Aliases expected by the task-modal HTML buttons
function saveTask() { saveTaskModal(); }
function closeTaskModal() {
  const m=document.getElementById('task-modal'); if(m) m.classList.add('hidden');
  closeGenericModal();
}

function updateTaskCostPreview() {
  const ctype=document.getElementById('tk-ctype')?.value||'flat';
  const rate=parseFloat(document.getElementById('tk-cost')?.value)||0;
  const days=parseInt(document.getElementById('tk-days')?.value)||1;
  const selFields=[...document.querySelectorAll('.tk-fchk:checked')].map(x=>x.value);
  const totalAcres=selFields.reduce((s,fn)=>{const f=S.fields.find(x=>x.name===fn);return s+(f?f.acres:0);},0);
  let total=0;
  if(ctype==='flat') total=rate;
  else if(ctype==='per_acre') total=Math.round(rate*(totalAcres||1));
  else total=Math.round(rate*days);
  const el=document.getElementById('tk-cost-preview');
  if(el&&rate) el.textContent='Total: '+fmtRs(total)+(ctype==='per_acre'?' ('+totalAcres.toFixed(2)+'ac)':ctype==='per_day'?' ('+days+' day'+(days>1?'s':'')+')':'');
  else if(el) el.textContent='';
}

function saveTaskModal() {
  const title=document.getElementById('tk-title').value.trim();
  if(!title){toast('⚠️ Enter task title');return;}
  const fields=[...document.querySelectorAll('.tk-fchk:checked')].map(x=>x.value);
  const ctype=document.getElementById('tk-ctype').value;
  const task={
    id:_editTaskId||uid(),
    cycleId:document.getElementById('tk-cycle').value||null,
    crop:S.cycles.find(c=>c.id===document.getElementById('tk-cycle').value)?.crop||'',
    fields,
    stage:document.getElementById('tk-stage').value.trim(),
    title,
    cat:document.getElementById('tk-cat').value,
    assignTo:document.getElementById('tk-assign').value,
    dueDate:document.getElementById('tk-due').value,
    status:document.getElementById('tk-status').value,
    cost:parseFloat(document.getElementById('tk-cost').value)||0,
    costType:ctype,
    days:parseInt(document.getElementById('tk-days')?.value)||1,
    note:document.getElementById('tk-note').value.trim(),
  };
  if(!S.tasks) S.tasks=[];
  if(_editTaskId) S.tasks=S.tasks.map(x=>x.id===_editTaskId?task:x);
  else S.tasks.push(task);
  save(); closeTaskModal(); renderTasksPage(); renderDash();
  toast(_editTaskId?'✅ Task updated':'✅ Task saved'); _editTaskId=null;
}

function pushTaskToLedger(id) {
  const t=(S.tasks||[]).find(x=>x.id===id); if(!t) return;
  const computed=computeTaskCost(t);
  if(!computed){toast('⚠️ No cost to push');return;}
  const actType = t.assignTo==='Partner'?'Labor (Partner)':t.assignTo==='Owner'?'Labor (Owner)':t.cat==='Spray'?'Spray':t.cat==='Fertilizer'?'Fertilizer':t.cat==='Irrigation'?'Irrigation':t.cat==='Seed'?'Seed':t.cat==='Harvest'?'Harvest':t.cat==='Sale'?'Sale':'Expense';
  const isLP=actType==='Labor (Partner)', isLO=actType==='Labor (Owner)';
  const act={
    id:uid(), type:actType,
    fields:t.fields||[],
    crop:t.crop||'',
    amount:computed, unit:'money', isMoney:true,
    date:t.dueDate||todayStr(),
    note:t.title+(t.note?' — '+t.note:''),
    ownerPct:isLO?100:(isLP?0:50),
    partnerPct:isLO?0:(isLP?100:50),
    laborPartnerOnly:isLP,
    laborOwnerOnly:isLO,
    paidBy:isLP?'partner':'owner',
  };
  S.activities.unshift(act);
  save(); closeGenericModal(); renderLedger(); renderDash();
  toast('✅ Cost pushed to Ledger — '+fmtRs(computed));
}

// ================================================================
// CYCLE — GENERATE TASKS BUTTON
// ================================================================
function generateCycleTasks(cycleId) {
  const c=S.cycles.find(x=>x.id===cycleId); if(!c) return;
  if(!c.start){toast('⚠️ Set sowing date first');return;}
  const existing=(S.tasks||[]).filter(t=>t.cycleId===cycleId);
  if(existing.length>0&&!confirm(`This cycle already has ${existing.length} task(s). Generate fresh tasks? (existing will be removed)`)) return;
  S.tasks=(S.tasks||[]).filter(t=>t.cycleId!==cycleId);
  const newTasks=generateTasksForCycle(c);
  S.tasks=[...(S.tasks||[]),...newTasks];
  save(); renderCycles(); renderDash();
  showPage('tasks');
  toast(`✅ ${newTasks.length} tasks generated for ${c.emoji} ${c.crop}`);
}

// ================================================================
// LIVE PROFITABILITY — from actual ledger data
// ================================================================
function getCycleProfitability(cycle) {
  const fields = cycle.fields;
  const totalAcres = fields.reduce((s,fn)=>{const f=getField(fn);return s+(f?f.acres:0);},0);

  let harvestMnd = 0, soldMnd = 0, ownerHeldMnd = 0, partnerHeldMnd = 0, storedMnd = 0, openMnd = 0;
  const cycleActs = [];
  const catBreakdown={Seed:0,Fertilizer:0,Spray:0,Irrigation:0,Labor:0,Machinery:0,Other:0};

  S.activities.forEach(a=>{
    if(!activityBelongsToCycle(a, cycle)) return;
    if(afmIsMoneyActivity(a)) {
      cycleActs.push(a);
      if(a.type !== 'Sale') {
        const cat = costCategoryForActivity(a);
        catBreakdown[cat] = (catBreakdown[cat]||0) + a.amount;
      }
    }
    if(a.unit==='Maund'&&a.type==='Harvest') {
      const g = grainBucket(a);
      harvestMnd += g.total; soldMnd += g.sold; ownerHeldMnd += g.ownerHeld;
      partnerHeldMnd += g.partnerHeld; storedMnd += g.stored; openMnd += g.unassigned;
    }
  });

  // Tasks are tracking tools only. All money enters the P&L through ledger activities.
  const fin = farmFinancialSummary(cycleActs);

  // Unsold grain is an asset: value it so a harvested-but-unsold cycle does not look like a loss
  const unsoldMnd = Math.max(0, harvestMnd - soldMnd);
  let valuationRate = 0, valuationSrc = 'none';
  if(Number(cycle.valuationRate) > 0) { valuationRate = Number(cycle.valuationRate); valuationSrc = 'set by you'; }
  else if(soldMnd > 0 && fin.rev > 0) { valuationRate = Math.round(fin.rev / soldMnd); valuationSrc = 'average sale rate'; }
  const unsoldValue = Math.round(unsoldMnd * valuationRate);
  const op = arrangementOwnerPct(cycle.id);
  const ownerStock = Math.round(unsoldValue * op / 100);
  const netInclStock = fin.rev + unsoldValue - fin.totalExp;

  return {
    rev: fin.rev, exp: fin.totalExp, harvestMnd: Math.round(harvestMnd*1000)/1000, totalAcres,
    ownerRev: fin.ownerRev, ownerExp: fin.ownerExp, ownerNet: fin.ownerNet,
    partnerRev: fin.partnerRev, partnerExp: fin.partnerExp, partnerNet: fin.partnerNet,
    catBreakdown,
    revenuePerAcre: totalAcres>0?Math.round(fin.rev/totalAcres):0,
    costPerAcre: totalAcres>0?Math.round(fin.totalExp/totalAcres):0,
    yieldPerAcre: totalAcres>0?Math.round(harvestMnd/totalAcres*10)/10:0,
    netPerAcre: totalAcres>0?Math.round((fin.rev-fin.totalExp)/totalAcres):0,
    soldMnd, unsoldMnd, ownerHeldMnd, partnerHeldMnd, storedMnd, openMnd,
    valuationRate, valuationSrc, unsoldValue,
    netInclStock,
    ownerNetInclStock: fin.ownerNet + ownerStock,
    partnerNetInclStock: fin.partnerNet + (unsoldValue - ownerStock),
    netPerAcreInclStock: totalAcres>0?Math.round(netInclStock/totalAcres):0,
  };
}

// ---------- Drill-down: summary -> category -> transaction ----------
let _cplNav = [];
let _cplCur = {view:'summary', key:''};

function cplCollect(cycle) {
  const rev = [], cost = [], harvest = [];
  (S.activities||[]).forEach(a => {
    if(!activityBelongsToCycle(a, cycle)) return;
    if(afmIsMoneyActivity(a)) { if(a.type === 'Sale') rev.push(a); else cost.push(a); }
    else if(a.type === 'Harvest' && a.unit === 'Maund') harvest.push(a);
  });
  const byDate = (x, y) => (y.date||'').localeCompare(x.date||'');
  return {rev: rev.sort(byDate), cost: cost.sort(byDate), harvest: harvest.sort(byDate)};
}

function cplSides(list) {
  return list.reduce((t, a) => ({amount: t.amount + (Number(a.amount)||0), owner: t.owner + shareAmount(a,'owner'), partner: t.partner + shareAmount(a,'partner')}), {amount:0, owner:0, partner:0});
}

function cplPaidLabel(a) {
  return a.paidBy === 'owner' ? 'You paid' : a.paidBy === 'partner' ? 'Partner paid' : a.paidBy === 'split' ? 'Split' : '';
}

function cplRow(a, cid) {
  const isH = a.type === 'Harvest' && a.unit === 'Maund';
  const isRev = a.type === 'Sale';
  const amt = isH ? `${round1(a.amount)} Mnd` : `${isRev ? '+' : '-'}${fmtRs(a.amount)}`;
  const side = isH ? esc(a.allocation || 'Unassigned') : `You ${fmtRs(shareAmount(a,'owner'))} - Partner ${fmtRs(shareAmount(a,'partner'))}${cplPaidLabel(a) ? ' - ' + cplPaidLabel(a) : ''}`;
  return `<div class="cpl-row" onclick="cplGo('${cid}','txn','${a.id}')">
    <div class="cpl-top"><span class="act-badge ${BADGE[a.type]||'be'}">${esc(a.type)}</span><span class="cpl-date">${fmtDate(a.date)}</span><span class="cpl-amt ${isH ? 'hv' : (isRev ? 'pos' : 'neg')}">${amt}</span></div>
    ${a.note ? `<div class="cpl-note">${esc(a.note)}</div>` : ''}
    <div class="cpl-sub"><span>${esc((a.fields||[]).join(', '))}</span><span>${side}</span></div>
  </div>`;
}

function cplTiles(items) {
  return `<div class="cpl-tiles">${items.map(([l, v, c]) => `<div class="cpl-tile"><div class="cpl-tl">${l}</div><div class="cpl-tv" style="${c ? 'color:' + c : ''}">${v}</div></div>`).join('')}</div>`;
}

function cplGo(cid, view, key) {
  _cplNav.push({..._cplCur});
  _cplCur = {view, key: key || ''};
  cplRender(cid);
}
function cplBack(cid) {
  _cplCur = _cplNav.pop() || {view:'summary', key:''};
  cplRender(cid);
}
function cplEdit(cid, aid) {
  const a = (S.activities||[]).find(x => x.id === aid);
  if(!a) return;
  if(a.source === 'harvestSac' || a.source === 'cottonPicking') { openHarvestLedgerEntry(aid); return; }
  if(a.source === 'khata') { const en = (S.khataEntries||[]).find(x => x.id === a.sourceId); if(en) { closeGenericModal(); khOpenPartyPage(en.partyId); } return; }
  window._cplReturn = cid;
  editAct(aid);
}
function cplSetRate(cid, v) {
  const c = S.cycles.find(x => x.id === cid); if(!c) return;
  c.valuationRate = parseFloat(v) || 0;
  save(); cplRender(cid); renderLedgerDerivedViewsIfActive();
}

function renderCycleProfitability(cycleId) {
  _cplNav = [];
  _cplCur = {view:'summary', key:''};
  cplRender(cycleId);
}

function cplRender(cycleId) {
  const c = S.cycles.find(x => x.id === cycleId); if(!c) return;
  const p = getCycleProfitability(c);
  const data = cplCollect(c);
  const v = _cplCur.view, key = _cplCur.key;
  const back = _cplNav.length ? `<button class="cpl-back" onclick="cplBack('${cycleId}')">← Back</button>` : '';
  const crumb = (t) => `<div class="cpl-crumb">${back}<span>${esc(t)}</span></div>`;
  const body = document.getElementById('generic-modal-body');
  const title = document.getElementById('generic-modal-title');
  title.textContent = `📊 ${c.emoji} ${c.crop} - Live P&L`;
  let html = '';

  if(v === 'cat') {
    const rows = data.cost.filter(a => costCategoryForActivity(a) === key);
    const t = cplSides(rows);
    const groups = {};
    rows.forEach(a => { (groups[a.type] = groups[a.type] || []).push(a); });
    html = crumb(`${key} - ${rows.length} transactions`) + cplTiles([['Total', fmtRs(t.amount), 'var(--rd)'], ['% of cost', (p.exp ? Math.round(t.amount / p.exp * 100) : 0) + '%'], ['You', fmtRs(t.owner)], ['Partner', fmtRs(t.partner)]]) +
      Object.entries(groups).sort((x, y) => cplSides(y[1]).amount - cplSides(x[1]).amount).map(([type, list]) => {
        const g = cplSides(list);
        return `<div class="cpl-group"><span>${esc(type)} (${list.length})</span><span>${fmtRs(g.amount)}</span></div>${list.map(a => cplRow(a, cycleId)).join('')}`;
      }).join('') || '<div class="cpl-empty">No transactions in this category.</div>';
  } else if(v === 'cost') {
    const cats = Object.entries(p.catBreakdown).filter(([, x]) => x > 0).sort((x, y) => y[1] - x[1]);
    html = crumb('Total cost by category') + cplTiles([['Total cost', fmtRs(p.exp), 'var(--rd)'], ['You', fmtRs(p.ownerExp)], ['Partner', fmtRs(p.partnerExp)]]) +
      (cats.map(([cat, amt]) => {
        const rows = data.cost.filter(a => costCategoryForActivity(a) === cat);
        const t = cplSides(rows);
        return `<div class="cpl-row" onclick="cplGo('${cycleId}','cat','${cat}')"><div class="cpl-top"><span style="font-weight:700">${cat}</span><span class="cpl-date">${rows.length} entries</span><span class="cpl-amt neg">${fmtRs(amt)}</span></div><div class="cpl-sub"><span>${p.exp ? Math.round(amt / p.exp * 100) : 0}% of cost</span><span>You ${fmtRs(t.owner)} - Partner ${fmtRs(t.partner)}</span></div></div>`;
      }).join('') || '<div class="cpl-empty">No costs linked to this cycle.</div>');
  } else if(v === 'rev') {
    const t = cplSides(data.rev);
    html = crumb(`Revenue - ${data.rev.length} sales`) + cplTiles([['Revenue', fmtRs(t.amount), 'var(--gd)'], ['You', fmtRs(t.owner)], ['Partner', fmtRs(t.partner)]]) +
      (data.rev.map(a => cplRow(a, cycleId)).join('') || '<div class="cpl-empty">No sales linked to this cycle yet.</div>');
  } else if(v === 'all') {
    const all = [...data.rev, ...data.cost].sort((x, y) => (y.date||'').localeCompare(x.date||''));
    html = crumb(`All transactions - ${all.length}`) +
      cplTiles([['Revenue', fmtRs(p.rev), 'var(--gd)'], ['Cost', fmtRs(p.exp), 'var(--rd)'], ['Net', fmtRs(p.rev - p.exp), p.rev - p.exp >= 0 ? 'var(--gm)' : 'var(--rd)'], ['You net', fmtRs(p.ownerNet)], ['Partner net', fmtRs(p.partnerNet)]]) +
      (all.map(a => cplRow(a, cycleId)).join('') || '<div class="cpl-empty">No transactions.</div>');
  } else if(v === 'harvest') {
    html = crumb(`Harvest - ${data.harvest.length} entries`) +
      cplTiles([['Harvested', round1(p.harvestMnd) + ' Mnd', 'var(--bl)'], ['Sold', round1(p.soldMnd) + ' Mnd'], ['Unsold', round1(p.unsoldMnd) + ' Mnd'], ['You hold', round1(p.ownerHeldMnd) + ' Mnd'], ['Partner holds', round1(p.partnerHeldMnd) + ' Mnd'], ['Stored / open', round1(p.storedMnd) + ' / ' + round1(p.openMnd)]]) +
      `<div class="cpl-rate"><label>Value unsold grain at ${esc(afmCurrencyLabel())}/Mnd</label><input class="fi" type="number" value="${Number(c.valuationRate) || ''}" placeholder="${p.valuationRate || '0'}" onchange="cplSetRate('${cycleId}', this.value)"><div class="cpl-hint">${p.valuationRate ? `${round1(p.unsoldMnd)} Mnd x ${fmtRs(p.valuationRate)} = ${fmtRs(p.unsoldValue)} (${p.valuationSrc})` : 'Enter a rate to value unsold grain in the net result.'}</div></div>` +
      (data.harvest.map(a => cplRow(a, cycleId)).join('') || '<div class="cpl-empty">No harvest entries linked to this cycle.</div>');
  } else if(v === 'txn') {
    const a = (S.activities || []).find(x => x.id === key);
    if(!a) { _cplCur = {view:'summary', key:''}; _cplNav = []; return cplRender(cycleId); }
    const isH = a.type === 'Harvest' && a.unit === 'Maund';
    const line = (l, val) => `<div class="cpl-kv"><span>${l}</span><b>${val}</b></div>`;
    const op = pctVal(a.ownerPct, 50), pp = pctVal(a.partnerPct, 100 - op);
    const lab = a.laborOwnerOnly ? 'Owner-only labour' : a.laborPartnerOnly ? 'Partner-only labour' : `${op}% you / ${pp}% partner`;
    const managed = REGISTER_MANAGED_SOURCES.includes(a.source);
    html = crumb(`${a.type} - ${fmtDate(a.date)}`) +
      `<div class="cpl-detail">` +
      line('Type', esc(a.type)) + line('Date', fmtDate(a.date)) +
      (isH ? line('Quantity', `${round1(a.amount)} Mnd (${Math.round(a.amount * 40 * 10) / 10} kg)`) + line('Where it is', esc(a.allocation || 'Unassigned')) + line('Sold', round1(a.soldQty || 0) + ' Mnd')
           : line('Amount', fmtRs(a.amount)) + line('Category', a.type === 'Sale' ? 'Revenue' : costCategoryForActivity(a)) + line('Your share', fmtRs(shareAmount(a, 'owner'))) + line('Partner share', fmtRs(shareAmount(a, 'partner'))) + (cplPaidLabel(a) ? line(a.type === 'Sale' ? 'Received by' : 'Paid by', cplPaidLabel(a)) : '')) +
      line('Split', lab) + line('Fields', esc((a.fields || []).join(', ') || '-')) + line('Crop', esc(a.crop || '-')) +
      (a.inventoryUse ? line('Stock used', `${round1(a.inventoryUse.qty)} ${esc(a.inventoryUse.unit || '')} of ${esc(a.inventoryUse.name || 'item')} @ ${fmtRs(a.inventoryUse.unitCost || 0)}`) : '') +
      (a.note ? line('Note', esc(a.note)) : '') +
      (a.source ? line('Created from', esc(a.source === 'harvestSac' ? 'Sac register' : a.source === 'cottonPicking' ? 'Cotton picking' : a.source === 'cottonPickerPayment' ? 'Cotton picker payment' : a.source === 'tubewellLog' ? 'Tubewell log' : a.source === 'khata' ? 'Khata' : a.source)) : '') +
      (attachmentList(a).length ? line('Photos', attachmentList(a).length + ' attached') : '') +
      `</div><button class="btn-p" onclick="cplEdit('${cycleId}','${a.id}')">${a.source === 'khata' ? 'Open in Khata' : (managed && a.source !== 'cottonPickerPayment' ? 'Open in Harvest Register' : 'Edit this entry')}</button>`;
  } else {
    const cats = Object.entries(p.catBreakdown).filter(([, x]) => x > 0).sort((x, y) => y[1] - x[1]);
    const maxCat = cats.reduce((m, [, x]) => Math.max(m, x), 1);
    const tasks = (S.tasks || []).filter(t => t.cycleId === cycleId);
    const tasksDone = tasks.filter(t => t.status === 'done').length;
    const tile = (cls, label, val, sub, target, col) => `<div class="cpl-card ${cls}" onclick="cplGo('${cycleId}','${target}')"><div class="cpl-tl">${label}</div><div class="cpl-big" style="color:${col}">${val}</div><div class="cpl-tl">${sub}</div></div>`;
    const stockBlock = p.harvestMnd > 0 ? `<div class="cpl-stock" onclick="cplGo('${cycleId}','harvest')">
        <div style="display:flex;justify-content:space-between"><b>🌾 Grain and valuation</b><span class="cpl-link">Details ›</span></div>
        <div class="cpl-hint">Harvested ${round1(p.harvestMnd)} Mnd - Sold ${round1(p.soldMnd)} - Unsold ${round1(p.unsoldMnd)}</div>
        ${p.unsoldValue ? `<div class="cpl-hint">Unsold stock ~ ${fmtRs(p.unsoldValue)} at ${fmtRs(p.valuationRate)}/Mnd (${p.valuationSrc})</div><div style="font-size:13px;margin-top:4px">Net incl. unsold stock: <b style="color:${p.netInclStock >= 0 ? 'var(--gm)' : 'var(--rd)'}">${fmtRs(p.netInclStock)}</b> (${fmtRs(p.netPerAcreInclStock)}/ac)</div>` : (p.unsoldMnd > 0 ? '<div class="cpl-hint" style="color:#856404">Unsold grain is not valued yet. Tap to set a rate.</div>' : '')}
      </div>` : '';
    html = `<div style="font-size:11px;color:var(--g4);margin-bottom:10px">${esc(c.fields.join(' · '))} · ${p.totalAcres.toFixed(2)} acres · Share you ${arrangementOwnerPct(c.id)}% / partner ${100 - arrangementOwnerPct(c.id)}% · Tap any figure to drill down</div>
      <div class="cpl-grid">
        ${tile('cpl-g', 'Revenue', fmtRs(p.rev), fmtRs(p.revenuePerAcre) + '/ac', 'rev', 'var(--gd)')}
        ${tile('cpl-r', 'Total Cost', fmtRs(p.exp), fmtRs(p.costPerAcre) + '/ac', 'cost', 'var(--rd)')}
        ${tile(p.netPerAcre >= 0 ? 'cpl-g' : 'cpl-r', 'Net Profit/Acre', fmtRs(p.netPerAcre), 'cash basis', 'all', p.netPerAcre >= 0 ? 'var(--gm)' : 'var(--rd)')}
        ${tile('cpl-b', 'Harvest', p.harvestMnd + ' Mnd', p.yieldPerAcre + ' Mnd/ac', 'harvest', 'var(--bl)')}
      </div>
      ${stockBlock}
      <div class="cpl-partner" onclick="cplGo('${cycleId}','all')">
        <div style="font-size:12px;font-weight:700;color:#856404;margin-bottom:8px">🤝 Partner Settlement <span class="cpl-link">Transactions ›</span></div>
        <div class="cpl-grid" style="margin:0">
          <div class="cpl-mini"><div class="cpl-tl">Owner Net</div><b style="color:${p.ownerNet >= 0 ? 'var(--gm)' : 'var(--rd)'}">${fmtRs(p.ownerNet)}</b>${p.unsoldValue ? `<div class="cpl-tl">${fmtRs(p.ownerNetInclStock)} incl. stock</div>` : ''}</div>
          <div class="cpl-mini"><div class="cpl-tl">Partner Net</div><b style="color:${p.partnerNet >= 0 ? 'var(--gm)' : 'var(--rd)'}">${fmtRs(p.partnerNet)}</b>${p.unsoldValue ? `<div class="cpl-tl">${fmtRs(p.partnerNetInclStock)} incl. stock</div>` : ''}</div>
        </div>
      </div>
      ${cats.length ? `<div style="margin:12px 0"><div class="cpl-h">Cost Breakdown <span class="cpl-link" onclick="cplGo('${cycleId}','cost')">By category ›</span></div>
        ${cats.map(([cat, amt]) => `<div class="cpl-bar" onclick="cplGo('${cycleId}','cat','${cat}')"><div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:2px"><span>${cat} ›</span><span style="font-weight:600">${fmtRs(amt)}</span></div><div style="height:6px;background:var(--g2);border-radius:3px;overflow:hidden"><div style="height:100%;background:var(--gl);width:${Math.round(amt / maxCat * 100)}%;border-radius:3px"></div></div></div>`).join('')}</div>` : ''}
      ${tasks.length ? `<div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:10px"><div style="display:flex;justify-content:space-between;align-items:center;font-size:12px"><span style="font-weight:600">Tasks: ${tasksDone}/${tasks.length} done</span><span style="color:var(--gl);cursor:pointer;font-weight:600" onclick="closeGenericModal();showPage('tasks')">View all →</span></div><div style="height:5px;background:var(--g2);border-radius:3px;overflow:hidden;margin-top:6px"><div style="height:100%;background:var(--gl);width:${Math.round(tasksDone / tasks.length * 100)}%;border-radius:3px"></div></div></div>` : ''}
      ${p.rev === 0 && p.exp === 0 && !p.harvestMnd ? `<div style="background:var(--al);border-radius:8px;padding:10px;font-size:12px;color:#856404;text-align:center">⚠️ No ledger entries linked to this cycle yet.<br>Use the + button and select this crop cycle to see live P&L.</div>` : ''}`;
  }
  body.innerHTML = html + `<button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  body.scrollTop = 0;
  document.getElementById('generic-modal').classList.remove('hidden');
}

// ================================================================
// ANALYTICS — enhanced with per-cycle profitability
// ================================================================

function renderAnalyticsEnhanced() {
  const anEl = document.getElementById('an-cycles-list');
  if(!anEl) return;
  if(!S.cycles.length) { anEl.innerHTML='<div style="text-align:center;padding:20px;color:var(--g4);font-size:13px">No cycles yet.</div>'; return; }
  anEl.innerHTML = S.cycles.map(c=>{
    const p=getCycleProfitability(c);
    const roi = p.exp>0?Math.round((p.rev-p.exp)/p.exp*100):0;
    return `<div class="card-sm" style="margin-bottom:6px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:6px">
        <div><div style="font-size:13px;font-weight:700">${c.emoji} ${c.crop}</div><div style="font-size:11px;color:var(--g4)">${c.fields.join(' · ')} · ${p.totalAcres.toFixed(2)}ac</div></div>
        <div style="text-align:right"><div class="cc-status ${STATUS_CLASS[c.status]||'spl'}" style="font-size:10px;padding:2px 8px">${STATUS_LABEL[c.status]}</div></div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;text-align:center">
        <div><div style="font-size:11px;font-weight:700;color:var(--gd)">${fmtRs(p.rev)}</div><div style="font-size:9px;color:var(--g4)">Revenue</div></div>
        <div><div style="font-size:11px;font-weight:700;color:var(--rd)">${fmtRs(p.exp)}</div><div style="font-size:9px;color:var(--g4)">Cost</div></div>
        <div><div style="font-size:11px;font-weight:700;color:${roi>=0?'var(--gm)':'var(--rd)'}">${roi}%</div><div style="font-size:9px;color:var(--g4)">ROI</div></div>
        <div><div style="font-size:11px;font-weight:700;color:var(--bl)">${p.yieldPerAcre} Mnd</div><div style="font-size:9px;color:var(--g4)">/Acre</div></div>
      </div>
      <button onclick="renderCycleProfitability('${c.id}')" style="width:100%;margin-top:8px;padding:7px;background:var(--gp);color:var(--gm);border:1.5px solid var(--gl);border-radius:7px;font-size:11px;font-weight:700;cursor:pointer;font-family:var(--fn)">📊 Full P&L →</button>
    </div>`;
  }).join('');
}

// ================================================================
// PER-FIELD P&L — full breakdown across all activities per field
// ================================================================
function renderFieldPL() {
  const el = document.getElementById('an-field-pl');
  if(!el) return;
  if(!(S.fields||[]).length) { el.innerHTML='<div style="font-size:12px;color:var(--g4);padding:8px 0">No fields configured.</div>'; return; }

  const rows = S.fields.map(f => {
    const acts = (S.activities||[]).filter(a => (a.fields||[]).includes(f.name) && afmIsMoneyActivity(a));
    // Prorate costs for multi-field activities by this field's acre share
    let rev=0, exp=0;
    acts.forEach(a => {
      const actAcres = (a.fields||[]).reduce((t,fn) => { const x=S.fields.find(x=>x.name===fn); return t+(x?x.acres:0); }, 0);
      const share = actAcres>0 ? (f.acres||0)/actAcres : 1/((a.fields||[]).length||1);
      if(a.type==='Sale') rev += a.amount*share;
      else exp += a.amount*share;
    });
    // Yield from harvest logs linked to this field
    const hLogs = (S.harvestLogs||[]).filter(l => (l.fields||[]).includes(f.name));
    const yieldKg = hLogs.reduce((s,l) => s + harvestTotalKg(l), 0);
    const yieldMnd = Math.round(yieldKg/40*10)/10;
    const net = rev - exp;
    const acres = f.acres || 0;
    const kanalCount = acres * 8; // 1 acre = 8 kanal
    const netPerKanal = kanalCount>0 ? Math.round(net/kanalCount) : 0;
    const netPerAcre  = acres>0 ? Math.round(net/acres) : 0;
    return { f, rev, exp, net, acres, yieldMnd, netPerAcre, netPerKanal };
  }).sort((a,b) => b.net - a.net);

  const totalRev = rows.reduce((s,r)=>s+r.rev,0);
  const totalExp = rows.reduce((s,r)=>s+r.exp,0);
  const totalNet = rows.reduce((s,r)=>s+r.net,0);

  el.innerHTML = `
    <div style="overflow-x:auto;margin-bottom:4px">
      <table style="width:100%;border-collapse:collapse;font-size:11px">
        <thead>
          <tr style="background:var(--g1)">
            <th style="text-align:left;padding:6px 8px;font-size:10px;color:var(--g4)">Field</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">Acres</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">Revenue</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">Cost</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">Net</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">${esc(afmCurrencyLabel())}/Kanal</th>
            <th style="text-align:right;padding:6px 8px;font-size:10px;color:var(--g4)">Yield</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r,i) => `
            <tr style="border-bottom:1px solid var(--g1);background:${i%2===0?'transparent':'var(--g0,#fafafa)'}">
              <td style="padding:7px 8px;font-weight:700;color:var(--g7)">${esc(r.f.name)}<div style="font-size:9px;color:var(--g4);font-weight:400">${r.f.soil||''}</div></td>
              <td style="padding:7px 4px;text-align:right;color:var(--g4)">${r.acres}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--gd);font-weight:600">${fmtRs(Math.round(r.rev))}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--rd)">${fmtRs(Math.round(r.exp))}</td>
              <td style="padding:7px 4px;text-align:right;font-weight:700;color:${r.net>=0?'var(--gm)':'var(--rd)'}">${fmtRs(Math.round(r.net))}</td>
              <td style="padding:7px 4px;text-align:right;color:${r.netPerKanal>=0?'var(--gm)':'var(--rd)'}">${fmtRs(r.netPerKanal)}</td>
              <td style="padding:7px 8px;text-align:right;color:var(--bl)">${r.yieldMnd?r.yieldMnd+' Mnd':'—'}</td>
            </tr>`).join('')}
        </tbody>
        <tfoot>
          <tr style="background:var(--g1);font-weight:700;font-size:11px">
            <td style="padding:7px 8px;color:var(--g7)">TOTAL</td>
            <td style="padding:7px 4px;text-align:right;color:var(--g4)">${rows.reduce((s,r)=>s+r.acres,0).toFixed(1)}</td>
            <td style="padding:7px 4px;text-align:right;color:var(--gd)">${fmtRs(Math.round(totalRev))}</td>
            <td style="padding:7px 4px;text-align:right;color:var(--rd)">${fmtRs(Math.round(totalExp))}</td>
            <td style="padding:7px 4px;text-align:right;color:${totalNet>=0?'var(--gm)':'var(--rd)'}">${fmtRs(Math.round(totalNet))}</td>
            <td colspan="2"></td>
          </tr>
        </tfoot>
      </table>
    </div>
    <div style="font-size:10px;color:var(--g4);margin-top:4px;line-height:1.6">
      Costs prorated by acre share when an activity covers multiple fields.
      Yield from Harvest Register logs linked to each field.
    </div>`;
}

// ================================================================
// SEASON-OVER-SEASON YIELD COMPARISON
// ================================================================
function renderSeasonYieldComparison() {
  const el = document.getElementById('an-season-compare');
  if(!el) return;
  if(!(S.cycles||[]).length) { el.innerHTML='<div style="font-size:12px;color:var(--g4);padding:8px 0">No crop cycles yet. Start recording cycles to see season comparisons.</div>'; return; }

  // Build a row per cycle — each cycle is effectively one "season entry"
  const rows = S.cycles.map(c => {
    const p = getCycleProfitability(c);
    // Derive year from start date; fallback to harvest date
    const yr = (c.start || c.harvest || '').substring(0, 4) || '—';
    const month = (c.start || '').substring(5, 7);
    // Determine Kharif/Rabi from sowing month
    const seasonTag = month >= '04' && month <= '10' ? 'Kharif' : (month ? 'Rabi' : '');
    const seasonLabel = seasonTag ? `${seasonTag} ${yr}` : yr;

    // Actual yield from harvestLogs linked to this cycle's fields (filter by cycle date range)
    const cycleFields = c.fields || [];
    const startDate = c.start || '1900-01-01';
    const endDate   = c.harvest || todayStr();
    const hLogs = (S.harvestLogs||[]).filter(l =>
      (l.fields||[]).some(fn => cycleFields.includes(fn)) &&
      l.date >= startDate && l.date <= endDate
    );
    const actualYieldMnd = Math.round(hLogs.reduce((s,l) => s + harvestTotalKg(l)/40, 0)*10)/10;
    const targetYield    = parseFloat(c.targetYield) || 0;
    const yieldVsTarget  = targetYield > 0 && actualYieldMnd > 0
      ? Math.round((actualYieldMnd - targetYield) / targetYield * 100) : null;

    return { c, yr, seasonLabel, p, actualYieldMnd, targetYield, yieldVsTarget };
  }).sort((a,b) => (b.yr + b.c.crop).localeCompare(a.yr + a.c.crop));

  if(!rows.length) { el.innerHTML='<div style="font-size:12px;color:var(--g4)">No data yet.</div>'; return; }

  el.innerHTML = `
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;font-size:11px">
        <thead>
          <tr style="background:var(--g1)">
            <th style="text-align:left;padding:6px 8px;font-size:10px;color:var(--g4)">Season</th>
            <th style="text-align:left;padding:6px 4px;font-size:10px;color:var(--g4)">Crop / Field</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">Target</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">Actual Mnd</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">Mnd/Ac</th>
            <th style="text-align:right;padding:6px 4px;font-size:10px;color:var(--g4)">Revenue</th>
            <th style="text-align:right;padding:6px 8px;font-size:10px;color:var(--g4)">Net</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((r,i) => {
            const varBadge = r.yieldVsTarget !== null
              ? `<span style="font-size:9px;padding:1px 5px;border-radius:8px;margin-left:4px;background:${r.yieldVsTarget>=0?'#e8f5e9':'#ffebee'};color:${r.yieldVsTarget>=0?'#2e7d32':'#c62828'}">${r.yieldVsTarget>0?'+':''}${r.yieldVsTarget}%</span>`
              : '';
            return `<tr style="border-bottom:1px solid var(--g1);background:${i%2===0?'transparent':'var(--g0,#fafafa)'}">
              <td style="padding:7px 8px;color:var(--g4);font-size:10px;white-space:nowrap">${esc(r.seasonLabel)}</td>
              <td style="padding:7px 4px">
                <div style="font-weight:700;color:var(--g7)">${r.c.emoji} ${esc(r.c.crop)}</div>
                <div style="font-size:9px;color:var(--g4)">${esc((r.c.fields||[]).join(', '))}</div>
              </td>
              <td style="padding:7px 4px;text-align:right;color:var(--g4)">${r.targetYield||'—'}</td>
              <td style="padding:7px 4px;text-align:right;font-weight:600;color:var(--bl)">${r.actualYieldMnd||'—'}${varBadge}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--g4)">${r.p.yieldPerAcre||'—'}</td>
              <td style="padding:7px 4px;text-align:right;color:var(--gd)">${r.p.rev>0?fmtRs(Math.round(r.p.rev)):'—'}</td>
              <td style="padding:7px 8px;text-align:right;font-weight:700;color:${r.p.rev-r.p.exp>=0?'var(--gm)':'var(--rd)'}">${r.p.rev>0||r.p.exp>0?fmtRs(Math.round(r.p.rev-r.p.exp)):'—'}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
    <div style="font-size:10px;color:var(--g4);margin-top:6px;line-height:1.6">
      % vs Target = (Actual yield − Target) ÷ Target. Green = above target, Red = below.
      Actual yield from Harvest Register logs within cycle date range.
    </div>`;
}


// ================================================================
// CYCLE ANALYTICS PAGE
// ================================================================
function renderCycleAnalyticsPage() {
  // Populate the cycle selector dropdown
  const sel = document.getElementById('cycle-analytics-select');
  if(!sel) return;
  const prev = sel.value;
  sel.innerHTML = '<option value="">— Select a cycle —</option>'
    + S.cycles.map(c=>`<option value="${c.id}">${c.emoji} ${c.crop} · ${c.fields.join('+')} · ${STATUS_LABEL[c.status]||c.status}</option>`).join('');
  if(prev) sel.value = prev;
  // If only one cycle, auto-select it
  if(S.cycles.length===1) sel.value = S.cycles[0].id;
  renderCycleAnalytics();
}

function renderCycleAnalytics() {
  const sel = document.getElementById('cycle-analytics-select');
  const cycleId = sel ? sel.value : '';
  const show = id => { const e=document.getElementById(id); if(e) e.classList.remove('hidden'); };
  const hide = id => { const e=document.getElementById(id); if(e) e.classList.add('hidden'); };

  // Hide all cards if no cycle selected
  if(!cycleId) {
    ['ca-rev-exp-card','ca-breakdown-card','ca-settlement-card','ca-field-card'].forEach(hide);
    const kpi=document.getElementById('ca-kpi-strip');
    if(kpi) kpi.innerHTML='<div class="ca-empty">Select a cycle above to view analytics.</div>';
    return;
  }

  const cycle = S.cycles.find(c=>c.id===cycleId);
  if(!cycle) return;
  const p = getCycleProfitability(cycle);
  const roi = p.exp>0 ? Math.round((p.rev-p.exp)/p.exp*100) : 0;

  // --- KPI Strip ---
  const kpiEl = document.getElementById('ca-kpi-strip');
  if(kpiEl) kpiEl.innerHTML = [
    {label:'Revenue',    val:fmtRs(p.rev),             cls:''},
    {label:'Total Cost', val:fmtRs(p.exp),             cls:'red'},
    {label:'Net Profit', val:fmtRs(p.rev-p.exp),       cls:p.rev-p.exp>=0?'':'red'},
    {label:'ROI',        val:roi+'%',                   cls:roi>=0?'amber':'red'},
    {label:'Yield/Acre', val:p.yieldPerAcre+' Mnd',    cls:'blue'},
    {label:'Cost/Acre',  val:fmtRs(p.costPerAcre),     cls:'red'},
    {label:'Rev/Acre',   val:fmtRs(p.revenuePerAcre),  cls:''},
    {label:'Harvest',    val:p.harvestMnd+' Mnd',       cls:'blue'},
  ].map(k=>`<div class="ca-kpi"><div class="ca-kpi-val ${k.cls}">${k.val}</div><div class="ca-kpi-lbl">${k.label}</div></div>`).join('');

  // --- Revenue vs Expenses bar chart ---
  show('ca-rev-exp-card');
  const chartEl = document.getElementById('ca-rev-exp-chart');
  if(chartEl) {
    const maxVal = Math.max(p.rev, p.exp, 1);
    const bars = [
      {label:'Revenue', val:p.rev, color:'var(--gl)'},
      {label:'Expenses',val:p.exp, color:'var(--rd)'},
      {label:'Net',     val:Math.abs(p.rev-p.exp), color:p.rev-p.exp>=0?'var(--bl)':'#880e4f'},
    ];
    chartEl.innerHTML = bars.map(b=>{
      const h = Math.max(4, Math.round(b.val/maxVal*110));
      return `<div class="bar-group"><div class="bvx">${Math.round(b.val/1000)}k</div><div class="bar" style="height:${h}px;background:${b.color}"></div><div class="blx">${b.label}</div></div>`;
    }).join('');
  }

  // --- Cost breakdown ---
  show('ca-breakdown-card');
  const bkEl = document.getElementById('ca-breakdown-list');
  if(bkEl) {
    const entries = Object.entries(p.catBreakdown).filter(([,v])=>v>0).sort((a,b)=>b[1]-a[1]);
    const maxCat  = entries.reduce((m,[,v])=>Math.max(m,v),1);
    if(entries.length) {
      bkEl.innerHTML = entries.map(([cat,amt])=>
        `<div class="ca-breakdown-row"><span style="min-width:80px">${cat}</span><div class="ca-breakdown-bar-wrap"><div class="ca-breakdown-bar" style="width:${Math.round(amt/maxCat*100)}%"></div></div><span style="font-weight:600;min-width:70px;text-align:right">${fmtRs(amt)}</span></div>`
      ).join('');
    } else {
      bkEl.innerHTML = '<div style="font-size:12px;color:var(--g4);padding:8px 0">No ledger cost entries yet.</div>';
    }
  }

  // --- Partner Settlement ---
  show('ca-settlement-card');
  const set = id => { const e=document.getElementById(id); if(e) return e; };
  const setTxt = (id, txt) => { const e=document.getElementById(id); if(e) e.textContent=txt; };
  // FIX #33: compute pLab/oLab first, then use for sharedExp
  let pLab=0, oLab=0;
  S.activities.forEach(a=>{
    if(!afmIsMoneyActivity(a)) return;
    if(!activityBelongsToCycle(a, cycle)) return;
    if(a.laborPartnerOnly) pLab+=a.amount;
    if(a.laborOwnerOnly)   oLab+=a.amount;
  });
  setTxt('ca-pr-produce',      fmtRs(p.partnerRev));
  setTxt('ca-pr-exp',         '-'+fmtRs(p.partnerExp-pLab));
  setTxt('ca-pr-labor',       pLab>0?'-'+fmtRs(pLab):'—');
  setTxt('ca-pr-owner-labor', oLab>0?'-'+fmtRs(oLab):'—');
  setTxt('ca-pr-net',         fmtRs(p.partnerNet));

  // --- Per-Field Summary ---
  show('ca-field-card');
  const fieldEl = document.getElementById('ca-field-list');
  if(fieldEl) {
    const rows = cycle.fields.map(fn=>{
      const f = S.fields.find(x=>x.name===fn);
      const acres = f ? f.acres : 0;
      const fieldActs = S.activities.filter(a=>a.fields.includes(fn)&&activityBelongsToCycle(a, cycle));
      // Prorate costs by this field's share of the total acres covered by each activity
      // to avoid double-counting when an activity spans multiple fields
      const rev = fieldActs.filter(a=>a.type==='Sale'&&afmIsMoneyActivity(a)).reduce((s,a)=>{
        const actTotalAcres = (a.fields||[]).reduce((t,fn2)=>{const f2=S.fields.find(x=>x.name===fn2);return t+(f2?f2.acres:0);},0);
        const share = actTotalAcres>0 ? acres/actTotalAcres : 1/(a.fields||[]).length||1;
        return s + a.amount*share;
      },0);
      const exp = fieldActs.filter(a=>afmIsMoneyActivity(a)&&a.type!=='Sale').reduce((s,a)=>{
        const actTotalAcres = (a.fields||[]).reduce((t,fn2)=>{const f2=S.fields.find(x=>x.name===fn2);return t+(f2?f2.acres:0);},0);
        const share = actTotalAcres>0 ? acres/actTotalAcres : 1/((a.fields||[]).length||1);
        return s + a.amount*share;
      },0);
      const mnd = fieldActs.filter(a=>a.type==='Harvest'&&a.unit==='Maund').reduce((s,a)=>{
        const actTotalAcres = (a.fields||[]).reduce((t,fn2)=>{const f2=S.fields.find(x=>x.name===fn2);return t+(f2?f2.acres:0);},0);
        const share = actTotalAcres>0 ? acres/actTotalAcres : 1/((a.fields||[]).length||1);
        return s + a.amount*share;
      },0);
      return `<div class="ca-field-row"><span style="font-weight:600;min-width:100px">${fn}</span><span style="color:var(--g4)">${acres}ac</span><span style="color:var(--gm)">${fmtRs(Math.round(rev))}</span><span style="color:var(--rd)">${fmtRs(Math.round(exp))}</span><span style="color:var(--bl)">${Math.round(mnd*10)/10} Mnd</span></div>`;
    }).join('');
    fieldEl.innerHTML = rows ||'<div style="font-size:12px;color:var(--g4);padding:8px 0">No per-field data yet.</div>';
    // Add column headers
    fieldEl.insertAdjacentHTML('afterbegin','<div class="ca-field-row" style="font-size:10px;color:var(--g4);font-weight:700;text-transform:uppercase;letter-spacing:.3px"><span style="min-width:100px">Field</span><span>Acres</span><span>Revenue</span><span>Cost</span><span>Yield</span></div>');
  }
}

// ================================================================
// INIT additions for tasks page
// ================================================================
// ================================================================
// ================================================================
// INVENTORY MANAGEMENT
// ================================================================
// ================================================================
let invFilter = 'all';
let _editInvId = null;

function renderInventory() {
  if(!S.inventory) S.inventory=[];
  const today = new Date(); today.setHours(0,0,0,0);

  // Summary
  const sumEl = document.getElementById('inv-summary');
  if(sumEl) {
    const total = S.inventory.length;
    const expiring = S.inventory.filter(i=>{if(!i.expiry)return false;const d=new Date(i.expiry+'T00:00:00');return Math.round((d-today)/86400000)<=30&&Math.round((d-today)/86400000)>=0;}).length;
    const expired  = S.inventory.filter(i=>{if(!i.expiry)return false;return new Date(i.expiry+'T00:00:00')<today;}).length;
    const lowStock = S.inventory.filter(i=>i.qty!==null&&i.minQty&&i.qty<=i.minQty&&i.status!=='finished').length;
    const eqServiceDue = S.inventory.filter(i=>i.category==='Equipment'&&i.eqNextService&&new Date(i.eqNextService+'T00:00:00')<=today).length;
    sumEl.innerHTML = '<div style="display:grid;grid-template-columns:repeat(5,1fr);gap:5px;margin-bottom:8px">'
      +`<div style="background:#fff;border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:var(--gd)">${total}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Items</div></div>`
      +`<div style="background:#fff;border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:var(--am)">${expiring}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Expiring</div></div>`
      +`<div style="background:${expired?'var(--rl)':'#fff'};border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:var(--rd)">${expired}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Expired</div></div>`
      +`<div style="background:${lowStock?'var(--al)':'#fff'};border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:#856404">${lowStock}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Low Stock</div></div>`
      +`<div style="background:${eqServiceDue?'var(--rl)':'#fff'};border-radius:10px;padding:8px 3px;text-align:center;border:1px solid var(--g2)"><div style="font-size:16px;font-weight:700;color:${eqServiceDue?'var(--rd)':'var(--g4)'}">${eqServiceDue}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Svc Due</div></div>`
      +'</div>'
      +`<div style="font-size:12px;color:var(--g4);margin:0 2px 8px">Stock on hand (consumables): <b style="color:var(--g7)">${fmtRs(Math.round(S.inventory.filter(i=>i.category!=='Equipment'&&i.status!=='finished').reduce((t,i)=>t+Math.max(0,i.qty||0)*(i.costPerUnit||0),0)))}</b> - costed to crops when used</div>`;
  }

  // List
  const el = document.getElementById('inv-list');
  if(!el) return;
  let items = [...S.inventory];
  if(invFilter!=='all') items = items.filter(i=>i.category===invFilter);
  items.sort((a,b)=>{
    if(a.status==='finished'&&b.status!=='finished') return 1;
    if(b.status==='finished'&&a.status!=='finished') return -1;
    if(a.expiry&&b.expiry) return a.expiry.localeCompare(b.expiry);
    return a.name.localeCompare(b.name);
  });
  if(!items.length) { el.innerHTML='<div style="text-align:center;padding:40px 16px;color:var(--g4)"><div style="font-size:40px">🏪</div><div style="font-size:14px;margin-top:8px">No inventory items.<br>Tap + Add to start.</div></div>'; return; }

  el.innerHTML = items.map(item=>{
    const expDays = item.expiry ? Math.round((new Date(item.expiry+'T00:00:00')-today)/86400000) : null;
    const isExpired = expDays!==null&&expDays<0;
    const isExpiring = expDays!==null&&expDays>=0&&expDays<=30;
    const isLow = item.qty!==null&&item.minQty&&item.qty<=item.minQty&&item.status!=='finished';
    const catColor = {Pesticide:'background:#e3f2fd;color:#1565c0',Fertilizer:'background:#e8f5e9;color:#2e7d32',Seed:'background:#f3e5f5;color:#6a1b9a',Equipment:'background:#fff3e0;color:#e65100',Other:'background:var(--g1);color:var(--g7)'}[item.category]||'background:var(--g1);color:var(--g7)';
    const borderColor = isExpired?'var(--rd)':isExpiring?'var(--am)':isLow?'#856404':'var(--g2)';
    return `<div class="card" style="border-left:3px solid ${borderColor};margin-bottom:8px">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:8px">
        <div style="flex:1">
          <div style="font-size:15px;font-weight:700">${item.name}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px">
            <span style="font-size:10px;padding:2px 7px;border-radius:10px;${catColor}">${item.category}</span>
            ${item.status==='finished'?'<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--g1);color:var(--g4)">Finished</span>':''}
            ${isExpired?'<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--rl);color:var(--rd);font-weight:700">EXPIRED</span>':''}
            ${isExpiring&&!isExpired?`<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--al);color:#856404">Expires in ${expDays}d</span>`:''}
            ${isLow?'<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--al);color:#856404;font-weight:700">⚠ Low Stock</span>':''}
          </div>
        </div>
        <div style="text-align:right;flex-shrink:0">
          <div style="font-size:16px;font-weight:700;color:var(--gm)">${item.qty!==null?item.qty:'-'} <span style="font-size:11px;font-weight:400;color:var(--g4)">${item.unit||''}</span></div>
          <div style="font-size:10px;color:var(--g4)">Min: ${item.minQty||'-'} ${item.unit||''}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:11px;color:var(--g4);margin-bottom:8px">
        <div><div style="font-weight:600;color:var(--g7)">${item.supplier||'—'}</div><div>Supplier</div></div>
        <div><div style="font-weight:600;color:var(--g7)">${item.purchaseDate?fmtDate(item.purchaseDate):'—'}</div><div>Purchased</div></div>
        <div><div style="font-weight:600;color:var(${item.expiry?(isExpired?'--rd':isExpiring?'--am':'--g7'):'--g4)'}}">${item.expiry?fmtDate(item.expiry):'—'}</div><div>Expiry</div></div>
      </div>
      ${item.costPerUnit?`<div style="font-size:11px;color:var(--g4);margin-bottom:6px">Cost: ${fmtRs(item.costPerUnit)}/${item.unit} · Total value: ${fmtRs((item.qty||0)*item.costPerUnit)}</div>`:''}
      ${item.category==='Equipment'?`<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:11px;color:var(--g4);margin-bottom:6px">
        <div><div style="font-weight:600;color:var(--g7)">${item.eqCondition||'—'}</div><div>Condition</div></div>
        <div><div style="font-weight:600;color:${item.eqNextService&&new Date(item.eqNextService+'T00:00:00')<=new Date()?'var(--rd)':'var(--g7)'}">${item.eqNextService?fmtDate(item.eqNextService):'—'}</div><div>Next Service</div></div>
        <div><div style="font-weight:600;color:var(--g7)">${item.eqOwnership||'—'}</div><div>Ownership</div></div>
      </div>`:''}
      ${item.notes?`<div style="font-size:11px;color:var(--g4);background:var(--g1);border-radius:6px;padding:5px 8px;margin-bottom:6px">${item.notes}</div>`:''}
      <div style="display:flex;gap:6px">
        <button class="edit-btn" onclick="openInventoryModal('${item.id}')">✏️ Edit</button>
        ${item.category!=='Equipment' ? `<button onclick="openRestockModal('${item.id}')" style="background:var(--bll);color:var(--bl);border:none;border-radius:6px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--fn)">➕ Restock</button>` : ''}
        <button onclick="openInventoryHistory('${item.id}')" style="background:var(--g1);color:var(--g7);border:none;border-radius:6px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--fn)">📜</button>
        <button onclick="adjustInventoryQty('${item.id}')" style="background:var(--gp);color:var(--gm);border:none;border-radius:6px;padding:6px 11px;font-size:12px;font-weight:600;cursor:pointer;font-family:var(--fn)">± Qty</button>
        <button class="del-btn" onclick="deleteInventoryItem('${item.id}')">🗑</button>
      </div>
    </div>`;
  }).join('');
}

function filterInventory(el, filter) {
  document.querySelectorAll('#inv-filter-tabs .fp').forEach(p=>p.classList.remove('active'));
  el.classList.add('active');
  invFilter = filter;
  renderInventory();
}

function openInventoryModal(id) {
  _editInvId = id||null;
  const item = id ? (S.inventory||[]).find(x=>x.id===id) : null;
  document.getElementById('generic-modal-title').textContent = id?'Edit Item':'Add Inventory Item';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Item Name</label><input class="fi" id="iv-name" value="${item?.name||''}" placeholder="e.g. Imidacloprid 200SL"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Category</label><select class="fsel" id="iv-cat" onchange="toggleEqFields(this.value)">
        ${['Pesticide','Fertilizer','Seed','Equipment','Other'].map(c=>`<option ${(item?.category||'Pesticide')===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
      <div class="fg"><label class="fl">Status</label><select class="fsel" id="iv-status">
        ${['active','finished'].map(s=>`<option value="${s}" ${(item?.status||'active')===s?'selected':''}>${s==='active'?'In Stock / Active':'Finished / Retired'}</option>`).join('')}
      </select></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Quantity</label><input class="fi" type="number" id="iv-qty" value="${item?.qty??''}" placeholder="e.g. 5"></div>
      <div class="fg"><label class="fl">Unit</label><input class="fi" id="iv-unit" value="${item?.unit||''}" placeholder="L / Kg / Bag / Unit"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Min Stock Alert</label><input class="fi" type="number" id="iv-minqty" value="${item?.minQty||''}" placeholder="e.g. 1"></div>
      <div class="fg"><label class="fl">Cost per Unit (Rs)</label><input class="fi" type="number" id="iv-cost" value="${item?.costPerUnit||''}" placeholder="e.g. 1200"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Purchase Date</label><input class="fi" type="date" id="iv-pdate" value="${item?.purchaseDate||todayStr()}"></div>
      <div class="fg"><label class="fl">Expiry Date</label><input class="fi" type="date" id="iv-expiry" value="${item?.expiry||''}"></div>
    </div>
    <!-- Equipment-specific fields -->
    <div id="iv-eq-fields" style="display:${(item?.category||'Pesticide')==='Equipment'?'':'none'}">
      <div style="font-size:10px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.4px;padding:6px 0 4px;margin-top:4px">Asset Details</div>
      <div class="frow">
        <div class="fg"><label class="fl">Condition</label><select class="fsel" id="iv-eq-cond">
          ${['Good','Fair','Poor','Under Repair','Retired'].map(c=>`<option ${(item?.eqCondition||'Good')===c?'selected':''}>${c}</option>`).join('')}
        </select></div>
        <div class="fg"><label class="fl">Ownership</label><select class="fsel" id="iv-eq-own">
          ${['Owner','Partner','Shared','Rented/Hired'].map(c=>`<option ${(item?.eqOwnership||'Owner')===c?'selected':''}>${c}</option>`).join('')}
        </select></div>
      </div>
      <div class="frow">
        <div class="fg"><label class="fl">Next Service Date</label><input class="fi" type="date" id="iv-eq-svc" value="${item?.eqNextService||''}"></div>
        <div class="fg"><label class="fl">Depreciation (Rs/yr)</label><input class="fi" type="number" id="iv-eq-dep" value="${item?.eqDepreciation||''}" placeholder="e.g. 50000"></div>
      </div>
    </div>
    <div class="fg"><label class="fl">Who paid for this purchase</label><select class="fsel" id="iv-paidby">${[['owner','You'],['partner','Partner'],['split','Split']].map(([v,l])=>`<option value="${v}" ${(item?.paidBy||'owner')===v?'selected':''}>${l}</option>`).join('')}</select><div style="font-size:10px;color:var(--g4);margin-top:3px">Cost is charged to the crop when you use this stock in an activity, and uses this payer.</div></div>
    <div class="fg"><label class="fl">Supplier / Shop</label><input class="fi" id="iv-supplier" list="iv-supplier-dl" onfocus="khFillPartyDatalist('iv-supplier-dl')" value="${item?.supplier||''}" placeholder="e.g. Ahmed Agri Store, Taunsa"><datalist id="iv-supplier-dl"></datalist></div>
    ${!id && typeof khPurchaseBlockHtml === 'function' ? khPurchaseBlockHtml('iv') : ''}
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="iv-notes" value="${item?.notes||''}" placeholder="Application rate, storage notes..."></div>
    <button class="btn-p mt8" onclick="saveInventoryItem()">💾 ${id?'Update':'Save'} Item</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

const STOCK_CATEGORY_BY_TYPE = {Seed:'Seed', Fertilizer:'Fertilizer', Spray:'Pesticide'};
const _numOrNull = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

function saveInventoryItem() {
  const name = document.getElementById('iv-name').value.trim();
  if(!name) { toast('⚠️ Enter item name'); return; }
  const existingItem = _editInvId ? (S.inventory || []).find(x => x.id === _editInvId) : null;
  const newQty = _numOrNull(document.getElementById('iv-qty').value);
  const item = {
    ...(existingItem || {}),
    id: _editInvId||uid(),
    name, category: document.getElementById('iv-cat').value,
    status: document.getElementById('iv-status').value,
    qty: newQty,
    paidBy: document.getElementById('iv-paidby')?.value || existingItem?.paidBy || 'owner',
    moves: existingItem?.moves || [],
    unit: document.getElementById('iv-unit').value.trim(),
    minQty: _numOrNull(document.getElementById('iv-minqty').value) || null,
    costPerUnit: parseFloat(document.getElementById('iv-cost').value)||null,
    purchaseDate: document.getElementById('iv-pdate').value,
    expiry: document.getElementById('iv-expiry').value||null,
    supplier: document.getElementById('iv-supplier').value.trim(),
    notes: document.getElementById('iv-notes').value.trim(),
    // Equipment-specific
    eqCondition: document.getElementById('iv-eq-cond')?.value||null,
    eqOwnership: document.getElementById('iv-eq-own')?.value||null,
    eqNextService: document.getElementById('iv-eq-svc')?.value||null,
    eqDepreciation: parseFloat(document.getElementById('iv-eq-dep')?.value)||null,
  };
  if(!S.inventory) S.inventory=[];
  if(existingItem) {
    const delta = (newQty || 0) - (existingItem.qty || 0);
    if(newQty !== null && delta !== 0) item.moves.push({id:uid(), date:todayStr(), type:'adjust', qty:delta, note:'Edited stock quantity'});
  } else if(newQty) {
    item.moves.push({id:uid(), date:item.purchaseDate || todayStr(), type:'purchase', qty:newQty, unitCost:item.costPerUnit || 0, note:'Opening stock'});
  }
  if(item.qty !== null && item.qty <= 0) item.status = 'finished';
  if(_editInvId) S.inventory = S.inventory.map(x=>x.id===_editInvId?item:x);
  else S.inventory.push(item);
  if(!existingItem && typeof khPurchaseFromForm === 'function') {
    khPurchaseFromForm('iv', {supplier:item.supplier, date:item.purchaseDate || todayStr(), total:Math.round((item.qty||0)*(item.costPerUnit||0)*100)/100, item:item.name, qty:item.qty||'', unit:item.unit||'', rate:item.costPerUnit||'', invId:item.id});
  }
  save(); closeGenericModal(); renderInventory(); renderDashIfActive();
  toast(_editInvId?'✅ Item updated':'✅ Item added'); _editInvId=null;
}

function openRestockModal(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  document.getElementById('generic-modal-title').textContent = `➕ Restock: ${item.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:13px">In stock: <strong>${item.qty ?? 0} ${esc(item.unit||'')}</strong>${item.costPerUnit ? ` at ${fmtRs(item.costPerUnit)}/${esc(item.unit||'unit')}` : ''}</div>
    <div class="frow">
      <div class="fg"><label class="fl">Quantity bought</label><input class="fi" type="number" id="rs-qty" placeholder="e.g. 10"></div>
      <div class="fg"><label class="fl">Cost per unit (Rs)</label><input class="fi" type="number" id="rs-cost" value="${item.costPerUnit||''}" placeholder="e.g. 1200"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="rs-date" value="${todayStr()}"></div>
      <div class="fg"><label class="fl">Paid by</label><select class="fsel" id="rs-paidby">${[['owner','You'],['partner','Partner'],['split','Split']].map(([v,l])=>`<option value="${v}" ${(item.paidBy||'owner')===v?'selected':''}>${l}</option>`).join('')}</select></div>
    </div>
    <div class="fg"><label class="fl">Supplier / Shop</label><input class="fi" id="rs-supplier" list="rs-supplier-dl" onfocus="khFillPartyDatalist('rs-supplier-dl')" value="${esc(item.supplier||'')}"><datalist id="rs-supplier-dl"></datalist></div>
    ${typeof khPurchaseBlockHtml === 'function' ? khPurchaseBlockHtml('rs') : ''}
    <div style="font-size:11px;color:var(--g4);margin-bottom:10px">The unit cost becomes a weighted average of old and new stock, so crops are charged a fair cost.</div>
    <button class="btn-p" onclick="saveRestock('${id}')">✓ Add to stock</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveRestock(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  const add = parseFloat(document.getElementById('rs-qty').value);
  if(!(add > 0)) { toast('⚠️ Enter the quantity bought'); return; }
  const cost = parseFloat(document.getElementById('rs-cost').value) || 0;
  const oldQty = Math.max(0, item.qty || 0);
  const oldCost = item.costPerUnit || 0;
  const newQty = oldQty + add;
  if(cost > 0) item.costPerUnit = oldCost > 0 && oldQty > 0 ? Math.round((oldQty * oldCost + add * cost) / newQty * 100) / 100 : cost;
  item.qty = Math.round(((item.qty || 0) + add) * 1000) / 1000;
  item.status = item.qty > 0 ? 'active' : item.status;
  item.purchaseDate = document.getElementById('rs-date').value || todayStr();
  item.supplier = document.getElementById('rs-supplier').value.trim() || item.supplier;
  item.paidBy = document.getElementById('rs-paidby').value || item.paidBy || 'owner';
  (item.moves = item.moves || []).push({id:uid(), date:item.purchaseDate, type:'purchase', qty:add, unitCost:cost, paidBy:item.paidBy, note:item.supplier || ''});
  if(typeof khPurchaseFromForm === 'function') khPurchaseFromForm('rs', {supplier:item.supplier, date:item.purchaseDate, total:Math.round(add*cost*100)/100, item:item.name, qty:add, unit:item.unit||'', rate:cost||'', invId:item.id});
  save(); closeGenericModal(); renderInventory(); renderDashIfActive(); toast('✅ Stock added');
}

function openInventoryHistory(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  const label = {purchase:'Bought', use:'Used', return:'Returned', adjust:'Adjusted'};
  const moves = [...(item.moves||[])].sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  document.getElementById('generic-modal-title').textContent = `📜 ${item.name} - stock history`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:10px;font-size:13px">In stock: <strong>${item.qty ?? '?'} ${esc(item.unit||'')}</strong></div>
    ${moves.map(m => `<div class="cpl-row" style="cursor:default"><div class="cpl-top"><span style="font-weight:700">${label[m.type]||m.type}</span><span class="cpl-date">${m.date ? fmtDate(m.date) : ''}</span><span class="cpl-amt ${m.qty < 0 ? 'neg' : 'pos'}">${m.qty > 0 ? '+' : ''}${round1(m.qty)} ${esc(item.unit||'')}</span></div>
      <div class="cpl-sub"><span>${m.unitCost ? fmtRs(m.unitCost) + '/' + esc(item.unit||'unit') : ''}${m.crop ? ' - ' + esc(m.crop) : ''}${m.fields && m.fields.length ? ' - ' + esc(m.fields.join(', ')) : ''}</span><span>${esc(m.note||'')}</span></div></div>`).join('') || '<div class="cpl-empty">No movements recorded yet.</div>'}
    <button class="btn-s" onclick="closeGenericModal()">Close</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

// Take stock out when an activity uses it
function consumeInventory(item, qty, act) {
  if(!item || !(qty > 0)) return;
  if(item.qty !== null && item.qty !== undefined) {
    item.qty = Math.round((item.qty - qty) * 1000) / 1000;
    if(item.qty <= 0) item.status = 'finished';
  }
  (item.moves = item.moves || []).push({id:uid(), date:act.date, type:'use', qty:-qty, unitCost:act.inventoryUse?.unitCost || item.costPerUnit || 0, activityId:act.id, crop:act.crop, fields:act.fields, note:act.type});
}

// Put stock back when the activity that used it is deleted
function restoreInventory(act) {
  const u = act && act.inventoryUse; if(!u) return;
  const item = (S.inventory || []).find(i => i.id === u.itemId); if(!item) return;
  if(item.qty !== null && item.qty !== undefined) {
    item.qty = Math.round((item.qty + u.qty) * 1000) / 1000;
    if(item.qty > 0 && item.status === 'finished') item.status = 'active';
  }
  (item.moves = item.moves || []).push({id:uid(), date:todayStr(), type:'return', qty:u.qty, activityId:act.id, note:'Activity deleted'});
}

// ----- "Use from stock" in Add Activity -----
function refreshStockUseSection() {
  const sec = document.getElementById('stock-use-section'); if(!sec) return;
  const cat = STOCK_CATEGORY_BY_TYPE[actType];
  sec.classList.toggle('hidden', !cat);
  const sel = document.getElementById('stock-item'); if(!sel) return;
  const items = cat ? (S.inventory||[]).filter(i => i.status !== 'finished' && (i.category === cat || i.category === 'Other')) : [];
  sel.innerHTML = '<option value="">Not from stock</option>' + items.map(i => `<option value="${i.id}">${esc(i.name)} (${i.qty ?? '?'} ${esc(i.unit||'')} left)</option>`).join('');
  document.getElementById('stock-qty-row').style.display = 'none';
  ['stock-qty','stock-unit-cost'].forEach(id => { const e = document.getElementById(id); if(e) e.value = ''; });
  const hint = document.getElementById('stock-hint'); if(hint) hint.textContent = cat && !items.length ? 'No stock items in this category. Add them in Inventory to cost them automatically.' : '';
}

function onStockItemChange() {
  const id = document.getElementById('stock-item').value;
  const item = (S.inventory||[]).find(i => i.id === id);
  document.getElementById('stock-qty-row').style.display = item ? '' : 'none';
  if(!item) { document.getElementById('stock-hint').textContent = ''; return; }
  document.getElementById('stock-unit-cost').value = item.costPerUnit || '';
  document.getElementById('stock-qty-label').textContent = `Quantity used (${item.unit || 'units'})`;
  const btn = document.querySelector(`.pb-btn[data-val="${item.paidBy || 'owner'}"]`);
  if(btn) selectPaidBy(btn, item.paidBy || 'owner');
  onStockQtyChange();
}

function onStockQtyChange() {
  const item = (S.inventory||[]).find(i => i.id === document.getElementById('stock-item').value);
  const hint = document.getElementById('stock-hint');
  if(!item) return;
  const qty = parseFloat(document.getElementById('stock-qty').value) || 0;
  const unitCost = parseFloat(document.getElementById('stock-unit-cost').value) || 0;
  if(qty > 0 && unitCost > 0) {
    const tc = document.getElementById('total-cost');
    if(tc) tc.value = Math.round(qty * unitCost);
    calcDistribution(); updateSettlementPreview();
  }
  if(item.qty === null || item.qty === undefined) { hint.style.color = 'var(--g4)'; hint.textContent = 'Quantity is not tracked for this item.'; return; }
  const left = Math.round((item.qty - qty) * 1000) / 1000;
  hint.style.color = left < 0 ? 'var(--rd)' : 'var(--g4)';
  hint.textContent = left < 0 ? `Only ${item.qty} ${item.unit||''} in stock. This will go ${left}.` : `Stock after use: ${left} ${item.unit||''}${unitCost > 0 && qty > 0 ? ' - cost ' + fmtRs(Math.round(qty * unitCost)) : ''}`;
}

function adjustInventoryQty(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  document.getElementById('generic-modal-title').textContent = `± Adjust: ${item.name}`;
  document.getElementById('generic-modal-body').innerHTML = `
    <div style="background:var(--g1);border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:13px">
      Current stock: <strong>${item.qty??'?'} ${item.unit}</strong>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Change (+/-)</label><input class="fi" type="number" id="adj-delta" placeholder="e.g. -2 or +5" style="padding:10px"></div>
      <div class="fg"><label class="fl">Reason</label><input class="fi" id="adj-note" placeholder="Used on field, restocked..." style="padding:10px"></div>
    </div>
    <div style="font-size:12px;color:var(--g4);margin-bottom:10px">Enter negative to deduct (usage), positive to add (restock).</div>
    <button class="btn-p" onclick="saveQtyAdjust('${id}')">✓ Adjust</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveQtyAdjust(id) {
  const item = (S.inventory||[]).find(x=>x.id===id); if(!item) return;
  const delta = parseFloat(document.getElementById('adj-delta').value);
  if(isNaN(delta)) { toast('⚠️ Enter a number'); return; }
  item.qty = Math.max(0, (item.qty||0)+delta);
  (item.moves = item.moves || []).push({id:uid(), date:todayStr(), type:'adjust', qty:delta, note:document.getElementById('adj-note')?.value.trim() || ''});
  // FIX #24: only auto-set status on zero; don't override user's manual 'finished' on restock
  if(item.qty === 0) {
    item.status = 'finished';
  } else if(item.qty > 0 && item.status === 'finished') {
    // Only auto-reactivate if it was auto-finished (qty hit zero), not manually set
    item.status = 'active';
  }
  save(); closeGenericModal(); renderInventory(); renderDashIfActive();
  toast(`✅ ${esc(item.name)}: now ${item.qty} ${item.unit}`);
}

function deleteInventoryItem(id) {
  if(!confirm('Delete this inventory item?')) return;
  S.inventory = (S.inventory||[]).filter(x=>x.id!==id);
  save(); renderInventory(); toast('Item deleted');
}

function toggleEqFields(cat) {
  const el = document.getElementById('iv-eq-fields');
  if(el) el.style.display = cat==='Equipment' ? '' : 'none';
}

// ================================================================
// ================================================================
// TUBEWELL & WATER LOGS
// ================================================================
// ================================================================
let twTabActive = 'logs';
let _editTwId = null;
let _editTwLogId = null;

function switchTwTab(tab, el) {
  twTabActive = tab;
  document.querySelectorAll('#tw-tabs .section-tab').forEach(t=>t.classList.remove('active'));
  el.classList.add('active');
  ['logs','stats','manage'].forEach(s=>{
    const e=document.getElementById('tw-section-'+s); if(e) e.classList.toggle('hidden',s!==tab);
  });
  renderTubewellPage();
}

function renderTubewellPage() {
  if(!S.tubewells) S.tubewells=[];
  if(!S.tubewellLogs) S.tubewellLogs=[];
  if(twTabActive==='logs') renderTubewellLogs();
  else if(twTabActive==='stats') renderTubewellStats();
  else renderTubewellManage();
}

function renderTubewellLogs() {
  // Summary strip
  const sumEl = document.getElementById('tw-summary');
  if(sumEl) {
    const totalHrs = S.tubewellLogs.reduce((s,l)=>s+l.hours,0);
    const totalCost = S.tubewellLogs.reduce((s,l)=>s+l.cost,0);
    const totalWater = S.tubewellLogs.reduce((s,l)=>s+(l.waterM3||0),0);
    const thisMonth = S.tubewellLogs.filter(l=>l.date&&l.date.startsWith(todayStr().slice(0,7)));
    const monthHrs = thisMonth.reduce((s,l)=>s+l.hours,0);
    sumEl.innerHTML = '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px">'
      +`<div class="stat-card-sm"><div class="scv">${totalHrs.toFixed(1)}h</div><div class="scl">Total Runtime</div></div>`
      +`<div class="stat-card-sm"><div class="scv">${monthHrs.toFixed(1)}h</div><div class="scl">This Month</div></div>`
      +`<div class="stat-card-sm"><div class="scv">${fmtRs(totalCost)}</div><div class="scl">Total Cost</div></div>`
      +'</div>';
  }

  const el = document.getElementById('tw-log-list');
  if(!el) return;
  const logs = [...S.tubewellLogs].sort((a,b)=>b.date.localeCompare(a.date));
  if(!logs.length) { el.innerHTML='<div style="text-align:center;padding:32px;color:var(--g4)"><div style="font-size:36px">💧</div><div style="font-size:13px;margin-top:8px">No sessions logged yet.<br>Tap + Log Session to start.</div></div>'; return; }

  // Group by month
  const groups={};
  logs.forEach(l=>{ const m=l.date.slice(0,7); if(!groups[m]) groups[m]=[]; groups[m].push(l); });
  el.innerHTML = Object.entries(groups).sort((a,b)=>b[0].localeCompare(a[0])).map(([month, mlogs])=>{
    const mHrs = mlogs.reduce((s,l)=>s+l.hours,0);
    const mCost = mlogs.reduce((s,l)=>s+l.cost,0);
    const d=new Date(month+'-01'); const mLabel=d.toLocaleDateString('en-PK',{month:'long',year:'numeric'});
    return `<div style="font-size:11px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;padding:10px 0 5px;display:flex;justify-content:space-between"><span>${mLabel}</span><span>${mHrs.toFixed(1)}h · ${fmtRs(mCost)}</span></div>`
      + mlogs.map(l=>{
        const tw = S.tubewells.find(t=>t.id===l.tubewellId);
        return `<div class="card-sm" style="margin-bottom:5px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between">
            <div>
              <div style="font-size:13px;font-weight:600">${tw?tw.name:'Unknown'} <span style="font-size:11px;color:var(--g4);font-weight:400">· ${fmtDate(l.date)}</span></div>
              <div style="font-size:11px;color:var(--g4);margin-top:3px">${l.fields&&l.fields.length?l.fields.join(', '):'All fields'} ${l.crop?'· '+l.crop:''}</div>
              ${l.note?`<div style="font-size:11px;color:var(--g4);margin-top:2px">${l.note}</div>`:''}
            </div>
            <div style="text-align:right;flex-shrink:0">
              <div style="font-size:15px;font-weight:700;color:var(--bl)">${l.hours}h</div>
              ${l.waterM3?`<div style="font-size:10px;color:var(--g4)">${l.waterM3} m³</div>`:''}
              ${l.cost?`<div style="font-size:11px;color:var(--rd);font-weight:600">${fmtRs(l.cost)}</div>`:''}
            </div>
          </div>
          <div style="display:flex;gap:5px;margin-top:6px">
            <button class="edit-btn" style="font-size:11px;padding:4px 8px" onclick="openTubewellLogModal('${l.id}')">Edit</button>
            <button class="del-btn" style="font-size:11px;padding:4px 8px" onclick="deleteTwLog('${l.id}')">Del</button>
          </div>
        </div>`;
      }).join('');
  }).join('');
}

function renderTubewellStats() {
  const el = document.getElementById('tw-stats-content'); if(!el) return;
  if(!S.tubewellLogs.length) { el.innerHTML='<div class="ca-empty">Log sessions first to see stats.</div>'; return; }

  // Per tubewell summary
  const byTw={};
  S.tubewellLogs.forEach(l=>{
    if(!byTw[l.tubewellId]) byTw[l.tubewellId]={hrs:0,cost:0,sessions:0,water:0};
    byTw[l.tubewellId].hrs+=l.hours; byTw[l.tubewellId].cost+=l.cost;
    byTw[l.tubewellId].sessions++; byTw[l.tubewellId].water+=(l.waterM3||0);
  });

  // Monthly trend
  const byMonth={};
  S.tubewellLogs.forEach(l=>{const m=l.date.slice(0,7);if(!byMonth[m])byMonth[m]=0;byMonth[m]+=l.hours;});
  const months=Object.entries(byMonth).sort((a,b)=>a[0].localeCompare(b[0])).slice(-6);
  const maxHrs=Math.max(...months.map(([,h])=>h),1);

  el.innerHTML = '<div class="chart-card"><div class="chart-title">Runtime by Month (hours)</div>'
    +'<div class="bar-chart" style="height:110px">'
    +months.map(([m,h])=>{const h2=Math.round(h/maxHrs*100);const d=new Date(m+'-01');const lbl=d.toLocaleDateString('en-PK',{month:'short'});return `<div class="bar-group"><div class="bvx">${h.toFixed(0)}h</div><div class="bar" style="height:${h2}px;background:var(--bl)"></div><div class="blx">${lbl}</div></div>`;}).join('')
    +'</div></div>'
    +'<div class="chart-card"><div class="chart-title">Per Tubewell Summary</div>'
    +Object.entries(byTw).map(([twId,stats])=>{
      const tw=S.tubewells.find(t=>t.id===twId);
      return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--g1);font-size:12px"><div><div style="font-weight:600;font-size:13px">${tw?tw.name:'Unknown'}</div><div style="color:var(--g4)">${stats.sessions} sessions · ${stats.water.toFixed(0)} m³</div></div><div style="text-align:right"><div style="font-weight:700;color:var(--bl)">${stats.hrs.toFixed(1)}h</div><div style="color:var(--rd)">${fmtRs(stats.cost)}</div></div></div>`;
    }).join('')+'</div>';
}

function renderTubewellManage() {
  const el = document.getElementById('tw-manage-list'); if(!el) return;
  if(!S.tubewells.length) { el.innerHTML='<div style="text-align:center;padding:24px;color:var(--g4);font-size:13px">No tubewells registered yet.</div>'; return; }
  el.innerHTML = S.tubewells.map(tw=>`<div class="mgmt-item"><div class="mgmt-icon">💧</div><div class="mgmt-info"><div class="mgmt-name">${esc(tw.name)}</div><div class="mgmt-sub">${esc(tw.location||'')} · ${tw.hp||'—'} HP · Flow: ${tw.flowRate||'—'} m³/h · Diesel: ${tw.dieselPerHr||'—'} L/h</div></div><div class="mgmt-actions"><button class="edit-btn" onclick="openTubewellModal('${tw.id}')">Edit</button><button class="del-btn" onclick="deleteTubewell('${tw.id}')">Del</button></div></div>`).join('');
}

function openTubewellModal(id) {
  _editTwId=id||null;
  const tw=id?S.tubewells.find(x=>x.id===id):null;
  document.getElementById('generic-modal-title').textContent=id?'Edit Tubewell':'Register Tubewell';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="fg"><label class="fl">Name / ID</label><input class="fi" id="tw-name" value="${tw?.name||''}" placeholder="e.g. Gamowala TW-1"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Location / Field</label><input class="fi" id="tw-loc" value="${tw?.location||''}" placeholder="e.g. Gamowala"></div>
      <div class="fg"><label class="fl">Motor HP</label><input class="fi" type="number" id="tw-hp" value="${tw?.hp||''}" placeholder="e.g. 15"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Flow Rate (m³/hour)</label><input class="fi" type="number" id="tw-flow" value="${tw?.flowRate||''}" placeholder="e.g. 40"></div>
      <div class="fg"><label class="fl">Diesel per Hour (L)</label><input class="fi" type="number" id="tw-diesel" value="${tw?.dieselPerHr||''}" placeholder="e.g. 3.5"></div>
    </div>
    <div class="fg"><label class="fl">Notes</label><input class="fi" id="tw-notes" value="${tw?.notes||''}" placeholder="Depth, pipe size, condition..."></div>
    <button class="btn-p mt8" onclick="saveTubewell()">💾 ${id?'Update':'Save'}</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveTubewell() {
  const name=document.getElementById('tw-name').value.trim(); if(!name){toast('⚠️ Enter name');return;}
  const tw={id:_editTwId||uid(),name,location:document.getElementById('tw-loc').value.trim(),hp:parseFloat(document.getElementById('tw-hp').value)||null,flowRate:parseFloat(document.getElementById('tw-flow').value)||null,dieselPerHr:parseFloat(document.getElementById('tw-diesel').value)||null,notes:document.getElementById('tw-notes').value.trim()};
  if(!S.tubewells) S.tubewells=[];
  if(_editTwId) S.tubewells=S.tubewells.map(x=>x.id===_editTwId?tw:x); else S.tubewells.push(tw);
  save(); closeGenericModal(); renderTubewellPage(); toast(_editTwId?'✅ Updated':'✅ Tubewell registered'); _editTwId=null;
}

function deleteTubewell(id) {
  if(!confirm('Delete this tubewell?')) return;
  S.tubewells=S.tubewells.filter(x=>x.id!==id); save(); renderTubewellPage(); toast('Deleted');
}

function openTubewellLogModal(id) {
  _editTwLogId=id||null;
  const log=id?S.tubewellLogs.find(x=>x.id===id):null;
  const twOpts=S.tubewells.map(tw=>`<option value="${tw.id}" ${log?.tubewellId===tw.id?'selected':''}>${tw.name}</option>`).join('');
  const fieldOpts=S.fields.map(f=>`<label style="display:flex;align-items:center;gap:8px;padding:3px 0;cursor:pointer"><input type="checkbox" class="twf-chk" value="${esc(f.name)}" ${(log?.fields||[]).includes(f.name)?'checked':''} style="width:15px;height:15px;accent-color:var(--bl)"><span style="font-size:13px">${esc(f.name)}</span></label>`).join('');
  const cropOpts=S.crops.map(c=>`<option ${log?.crop===c.name?'selected':''}>${c.name}</option>`).join('');
  document.getElementById('generic-modal-title').textContent=id?'Edit Session':'Log Irrigation Session';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="frow">
      <div class="fg"><label class="fl">Tubewell</label><select class="fsel" id="twl-tw">${S.tubewells.length?twOpts:'<option value="">— Add tubewell first —</option>'}</select></div>
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="twl-date" value="${log?.date||todayStr()}"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Runtime (hours)</label><input class="fi" type="number" id="twl-hrs" value="${log?.hours||''}" placeholder="e.g. 4.5" oninput="calcTwCost()"></div>
      <div class="fg"><label class="fl">Diesel Cost (Rs)</label><input class="fi" type="number" id="twl-cost" value="${log?.cost||''}" placeholder="auto-calc or enter"></div>
    </div>
    <div id="twl-cost-hint" style="font-size:11px;color:var(--bl);margin:-6px 0 10px"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Water Used (m³)</label><input class="fi" type="number" id="twl-water" value="${log?.waterM3||''}" placeholder="auto from flow rate"></div>
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="twl-crop"><option value="">—</option>${cropOpts}</select></div>
    </div>
    <div class="fg"><label class="fl">Fields Irrigated</label>${fieldOpts}</div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="twl-note" value="${log?.note||''}" placeholder="optional"></div>
    <button class="btn-p mt8" onclick="saveTwLog()">💾 ${id?'Update':'Save'} Session</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
  calcTwCost();
}

function calcTwCost() {
  const twId=document.getElementById('twl-tw')?.value;
  const hrs=parseFloat(document.getElementById('twl-hrs')?.value)||0;
  const tw=S.tubewells.find(t=>t.id===twId);
  const hint=document.getElementById('twl-cost-hint');
  if(tw&&hrs&&tw.dieselPerHr) {
    const estCost=Math.round(hrs*tw.dieselPerHr*300); // ~Rs 300/litre estimate
    const estWater=Math.round(hrs*(tw.flowRate||0));
    if(hint) hint.textContent=`Est. diesel: ${(hrs*tw.dieselPerHr).toFixed(1)}L · Est. water: ${estWater} m³`;
    const costEl=document.getElementById('twl-cost'); if(costEl&&!costEl.value) costEl.placeholder=fmtRs(estCost);
    const waterEl=document.getElementById('twl-water'); if(waterEl&&!waterEl.value) waterEl.placeholder=estWater+' m³';
  } else { if(hint) hint.textContent=''; }
}

function saveTwLog() {
  const twId=document.getElementById('twl-tw').value;
  const hrs=parseFloat(document.getElementById('twl-hrs').value)||0;
  if(!twId||!hrs) { toast('⚠️ Select tubewell and enter hours'); return; }
  const _twCost = parseFloat(document.getElementById('twl-cost').value)||0;
  if(_twCost > 0 && !document.querySelectorAll('.twf-chk:checked').length) { toast('⚠️ Select the field(s) irrigated so the cost lands on the right crop'); return; }
  const log={
    id:_editTwLogId||uid(), tubewellId:twId,
    date:document.getElementById('twl-date').value,
    hours:hrs, cost:parseFloat(document.getElementById('twl-cost').value)||0,
    waterM3:parseFloat(document.getElementById('twl-water').value)||null,
    crop:document.getElementById('twl-crop').value||'',
    fields:[...document.querySelectorAll('.twf-chk:checked')].map(x=>x.value),
    note:document.getElementById('twl-note').value.trim(),
  };
  if(!S.tubewellLogs) S.tubewellLogs=[];
  if(_editTwLogId) S.tubewellLogs=S.tubewellLogs.map(x=>x.id===_editTwLogId?log:x); else S.tubewellLogs.push(log);
  // Push / update diesel cost in ledger
  if(!_editTwLogId) {
    // New session: push a fresh ledger activity if cost > 0
    if(log.cost>0) {
      const tw=S.tubewells.find(t=>t.id===twId);
      const newAct = {id:uid(),type:'Irrigation',fields:log.fields.length?log.fields:[],crop:log.crop||'',amount:log.cost,unit:'money',isMoney:true,date:log.date,note:`${tw?.name||'Tubewell'} — ${hrs}h irrigation${log.note?' · '+log.note:''}`,ownerPct:50,partnerPct:50,laborPartnerOnly:false,laborOwnerOnly:false,paidBy:(tw&&tw.paidBy)||'owner',source:'tubewellLog',sourceId:log.id};
      S.activities.unshift(newAct);
      log.ledgerActivityId = newAct.id;
    }
  } else {
    // Edit: find the linked ledger activity by sourceId and update it
    const prevLog = (S.tubewellLogs||[]).find(x=>x.id===_editTwLogId);
    const linkedActId = prevLog?.ledgerActivityId;
    if(linkedActId && log.cost>0) {
      const tw=S.tubewells.find(t=>t.id===twId);
      S.activities = S.activities.map(a => {
        if(a.id !== linkedActId) return a;
        return {...a, amount:log.cost, date:log.date, fields:log.fields.length?log.fields:[], crop:log.crop||'', note:`${tw?.name||'Tubewell'} — ${hrs}h irrigation${log.note?' · '+log.note:''}`};
      });
      log.ledgerActivityId = linkedActId;
    } else if(linkedActId && log.cost===0) {
      // Cost removed — remove the linked ledger entry
      S.activities = S.activities.filter(a=>a.id!==linkedActId);
      log.ledgerActivityId = null;
    } else if(!linkedActId && log.cost>0) {
      // Was zero before, now has cost — create new ledger entry
      const tw=S.tubewells.find(t=>t.id===twId);
      const newAct = {id:uid(),type:'Irrigation',fields:log.fields.length?log.fields:[],crop:log.crop||'',amount:log.cost,unit:'money',isMoney:true,date:log.date,note:`${tw?.name||'Tubewell'} — ${hrs}h irrigation${log.note?' · '+log.note:''}`,ownerPct:50,partnerPct:50,laborPartnerOnly:false,laborOwnerOnly:false,paidBy:(tw&&tw.paidBy)||'owner',source:'tubewellLog',sourceId:log.id};
      S.activities.unshift(newAct);
      log.ledgerActivityId = newAct.id;
    }
  }
  save(); closeGenericModal(); renderTubewellPage(); renderDashIfActive(); renderLedger();
  if(_editTwLogId) {
    toast('✅ Session updated — ledger entry synced automatically.');
  } else {
    toast('✅ Session logged' + (log.cost>0 ? ' + cost pushed to ledger' : ''));
  }
  _editTwLogId=null;
}

function deleteTwLog(id) {
  if(!confirm('Delete this session?')) return;
  S.tubewellLogs=(S.tubewellLogs||[]).filter(x=>x.id!==id); save(); renderTubewellPage(); toast('Deleted');
}

// ================================================================
// ================================================================
// CASHFLOW DASHBOARD
// ================================================================
// ================================================================
let cfTab = 'monthly';

function switchCfTab(tab, el) {
  cfTab=tab;
  document.querySelectorAll('#page-cashflow .section-tab').forEach(t=>t.classList.remove('active'));
  el.classList.add('active');
  ['monthly','vendor','outstanding','forecast'].forEach(s=>{const e=document.getElementById('cf-section-'+s);if(e)e.classList.toggle('hidden',s!==tab);});
  renderCashflow();
}

function renderCashflow() {
  if(cfTab==='monthly') renderCfMonthly();
  else if(cfTab==='vendor') renderCfVendor();
  else if(cfTab==='forecast') { if(typeof renderCfForecast==='function') renderCfForecast(); }
  else renderCfOutstanding();
}

function renderCfMonthly() {
  const el=document.getElementById('cf-monthly-content'); if(!el) return;
  // Build monthly buckets from all activities + loan repayments
  const months={};
  const addEntry=(date, inflow, outflow, label)=>{
    const m=date.slice(0,7);
    if(!months[m]) months[m]={inflow:0,outflow:0,entries:[]};
    months[m].inflow+=inflow; months[m].outflow+=outflow;
    months[m].entries.push({date,inflow,outflow,label});
  };
  S.activities.forEach(a=>{
    if(!afmIsMoneyActivity(a)) return;
    if(a.source==='khata') return;   // credit purchases / sales are not cash until the Khata payment is recorded
    if(a.type==='Sale') addEntry(a.date, a.amount, 0, `Sale: ${a.fields.join('+')} ${a.crop?'('+a.crop+')':''}`);
    else addEntry(a.date, 0, a.amount, `${a.type}: ${a.fields.join('+')}${a.note?' — '+a.note:''}`);
  });
  (typeof khCashEntries === 'function' ? khCashEntries() : []).forEach(c => addEntry(c.date, c.inflow, c.outflow, c.label));

  const sortedMonths=Object.entries(months).sort((a,b)=>b[0].localeCompare(a[0]));
  if(!sortedMonths.length){el.innerHTML='<div class="ca-empty">No transactions yet.</div>';return;}

  // FIX #32: compute running balance chronologically (oldest→newest), then display newest-first
  const chronological=[...sortedMonths].reverse();
  let running=0;
  const balanceMap={};
  chronological.forEach(([m,data])=>{ running+=data.inflow-data.outflow; balanceMap[m]=running; });

  const rows=sortedMonths.map(([m,data])=>{
    const net=data.inflow-data.outflow;
    const cumNet=balanceMap[m];
    const d=new Date(m+'-01');
    const mLabel=d.toLocaleDateString('en-PK',{month:'long',year:'numeric'});
    return `<div class="chart-card" style="margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <div style="font-size:13px;font-weight:700">${mLabel}</div>
        <div style="text-align:right">
          <div style="font-size:12px;font-weight:700;color:${net>=0?'var(--gm)':'var(--rd)'}">${net>=0?'+':''}${fmtRs(net)}</div>
          <div style="font-size:10px;color:var(--g4)">Running: ${fmtRs(cumNet)}</div>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px">
        <div style="background:var(--gp);border-radius:7px;padding:8px;text-align:center"><div style="font-size:12px;font-weight:700;color:var(--gm)">${fmtRs(data.inflow)}</div><div style="font-size:9px;color:var(--g4)">INFLOW</div></div>
        <div style="background:var(--rl);border-radius:7px;padding:8px;text-align:center"><div style="font-size:12px;font-weight:700;color:var(--rd)">${fmtRs(data.outflow)}</div><div style="font-size:9px;color:var(--g4)">OUTFLOW</div></div>
      </div>
      <details style="font-size:11px;color:var(--g4)"><summary style="cursor:pointer;font-weight:600;color:var(--g7)">Transactions (${data.entries.length})</summary>
      <div style="margin-top:5px">${data.entries.sort((a,b)=>b.date.localeCompare(a.date)).map(e=>`<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--g1)"><span>${fmtDate(e.date)} · ${esc(e.label)}</span><span style="font-weight:600;color:${e.inflow?'var(--gm)':'var(--rd)'};">${e.inflow?'+'+fmtRs(e.inflow):'-'+fmtRs(e.outflow)}</span></div>`).join('')}</div>
      </details>
    </div>`;
  });
  // Overall summary bar
  const totalIn=Object.values(months).reduce((s,m)=>s+m.inflow,0);
  const totalOut=Object.values(months).reduce((s,m)=>s+m.outflow,0);
  el.innerHTML=`<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px">
    <div style="background:var(--gp);border-radius:10px;padding:10px;text-align:center"><div style="font-size:13px;font-weight:700;color:var(--gm)">${fmtRs(totalIn)}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:2px">Total Inflow</div></div>
    <div style="background:var(--rl);border-radius:10px;padding:10px;text-align:center"><div style="font-size:13px;font-weight:700;color:var(--rd)">${fmtRs(totalOut)}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:2px">Total Outflow</div></div>
    <div style="background:${totalIn-totalOut>=0?'var(--bll)':'var(--rl)'};border-radius:10px;padding:10px;text-align:center"><div style="font-size:13px;font-weight:700;color:${totalIn-totalOut>=0?'var(--bl)':'var(--rd)'}">${fmtRs(totalIn-totalOut)}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:2px">Net</div></div>
  </div>`+rows.join('');
}

function renderCfVendor() {
  const el=document.getElementById('cf-vendor-content'); if(!el) return;
  // Build vendor ledger from activity notes that contain supplier names
  // Group by vendor extracted from activity notes
  const vendors={};
  S.activities.filter(a=>afmIsMoneyActivity(a)&&a.type!=='Sale').forEach(a=>{
    const vendor = a.vendor||'General';
    if(!vendors[vendor]) vendors[vendor]={total:0,count:0,last:''};
    vendors[vendor].total+=a.amount;
    vendors[vendor].count++;
    if(!vendors[vendor].last||a.date>vendors[vendor].last) vendors[vendor].last=a.date;
  });
  const sorted=Object.entries(vendors).sort((a,b)=>b[1].total-a[1].total);
  if(!sorted.length){el.innerHTML='<div class="ca-empty">Tag vendors on ledger entries to track here.\nUse the "Note" field with vendor names.</div>';return;}
  el.innerHTML='<div style="font-size:12px;color:var(--g4);background:var(--al);border-radius:8px;padding:8px 12px;margin-bottom:10px">💡 Tag vendor names in ledger activity notes to track spend per vendor.</div>'
    +sorted.map(([v,data])=>`<div class="card-sm" style="margin-bottom:6px"><div style="display:flex;justify-content:space-between;align-items:center"><div><div style="font-size:13px;font-weight:600">${v}</div><div style="font-size:11px;color:var(--g4)">${data.count} transactions · Last: ${fmtDate(data.last)}</div></div><div style="text-align:right"><div style="font-size:14px;font-weight:700;color:var(--rd)">${fmtRs(data.total)}</div></div></div></div>`).join('');
}

function renderCfOutstanding() {
  const el=document.getElementById('cf-outstanding-content'); if(!el) return;
  const today=new Date(); today.setHours(0,0,0,0);
  let html='';

  html += (typeof khOutstandingHtml === 'function') ? khOutstandingHtml() : '';

  if(!html) html='<div class="ca-empty">No outstanding balances.</div>';
  el.innerHTML=html;
}

// ================================================================
// PWA INSTALL
// ================================================================
// ================================================================
// PWA INSTALL
// ================================================================
let dip = null;

// Helper: is the app already running as an installed PWA?
function _isRunningStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (('standalone' in navigator) && navigator.standalone) ||
    document.referrer.includes('android-app://')
  );
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  dip = e;
  // Don't show install banner if already running as installed PWA
  if (_isRunningStandalone()) return;
  const b = document.getElementById('install-banner');
  if (b) b.classList.remove('hidden');
});

window.addEventListener('appinstalled', () => {
  const b = document.getElementById('install-banner');
  if (b) b.classList.add('hidden');
  const bi = document.getElementById('install-banner-ios');
  if (bi) bi.classList.add('hidden');
  toast('✅ App installed!'); dip = null;
});

// iOS Safari — no beforeinstallprompt; show manual tip banner
(function(){
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isInStandalone = _isRunningStandalone();
  if (isIOS && !isInStandalone) {
    window.addEventListener('load', () => {
      // Small delay so banner doesn't flash on fast navigations
      setTimeout(() => {
        const bi = document.getElementById('install-banner-ios');
        if (bi) bi.classList.remove('hidden');
      }, 2000);
    });
  }
})();

function installApp() {
  if (dip) {
    dip.prompt();
    dip.userChoice.then(r => {
      if (r.outcome === 'accepted') toast('✅ Installing…');
      dip = null;
      const b = document.getElementById('install-banner');
      if (b) b.classList.add('hidden');
    });
  }
}

// Service worker: website/PWA only. Inside the Android app (Capacitor) every
// file is already packaged in the APK, and a cache-first service worker would
// keep serving OLD copies of app.js after an app update — so remove it there.
(function () {
  if (!('serviceWorker' in navigator)) return;
  const inApp = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())
    || (location.hostname === 'localhost' && !location.port);
  if (inApp) {
    navigator.serviceWorker.getRegistrations()
      .then(rs => rs.forEach(r => r.unregister())).catch(() => {});
    if (window.caches) caches.keys().then(ks => ks.forEach(k => caches.delete(k))).catch(() => {});
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      // Check for SW updates every time app loads
      reg.update();
    }).catch(() => {});
  });
})();

// ================================================================
// WEATHER — Open-Meteo API (location from FARM_SETTINGS)
// ================================================================
// WX_URL is now dynamic — built at fetch time from FARM_SETTINGS
function getWxURL() {
  if (typeof FARM_SETTINGS !== 'undefined') return FARM_SETTINGS.buildWeatherURL();
  // Fallback: no-op default coordinates if settings module not loaded
  return `https://api.open-meteo.com/v1/forecast?latitude=30.7&longitude=70.65` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,` +
    `precipitation,weather_code,wind_speed_10m,wind_direction_10m,uv_index` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,` +
    `precipitation_sum,wind_speed_10m_max,uv_index_max,precipitation_probability_max` +
    `&timezone=auto&forecast_days=7`;
}

function wxDecode(code) {
  if(code===0)                    return {label:'Clear Sky',        emoji:'☀️'};
  if(code<=2)                     return {label:'Partly Cloudy',    emoji:'⛅'};
  if(code===3)                    return {label:'Overcast',         emoji:'☁️'};
  if(code<=49)                    return {label:'Foggy',            emoji:'🌫️'};
  if(code<=59)                    return {label:'Drizzle',          emoji:'🌦️'};
  if(code<=69)                    return {label:'Rain',             emoji:'🌧️'};
  if(code<=79)                    return {label:'Snow/Sleet',       emoji:'🌨️'};
  if(code<=82)                    return {label:'Rain Showers',     emoji:'🌦️'};
  if(code<=84)                    return {label:'Snow Showers',     emoji:'🌨️'};
  if(code<=99)                    return {label:'Thunderstorm',     emoji:'⛈️'};
  return {label:'Unknown', emoji:'🌡️'};
}
function windDir(deg) {
  const dirs = ['N','NE','E','SE','S','SW','W','NW'];
  return dirs[Math.round(deg/45) % 8];
}

let _wxCache = null, _wxCacheTime = 0;
const WX_CACHE_MS = 30 * 60 * 1000;

async function fetchWeather(forceRefresh) {
  const now = Date.now();
  if(!forceRefresh && _wxCache && (now - _wxCacheTime) < WX_CACHE_MS) { renderWeatherUI(_wxCache); return; }
  const loading = document.getElementById('wx-loading');
  const body    = document.getElementById('wx-current-body');
  const errEl   = document.getElementById('wx-error');
  if(loading) loading.style.display = '';
  if(body)    body.style.display    = 'none';
  if(errEl)   errEl.style.display   = 'none';
  try {
    const res  = await fetch(getWxURL());
    if(!res.ok) throw new Error('HTTP '+res.status);
    const data = await res.json();
    _wxCache = data; _wxCacheTime = now;
    renderWeatherUI(data);
  } catch(e) {
    if(loading) loading.style.display = 'none';
    if(errEl)   errEl.style.display   = '';
    if(_wxCache) { renderWeatherUI(_wxCache); toast('⚠️ Using cached weather — internet may be offline'); }
  }
}

function renderWeatherUI(data) {
  const c  = data.current;
  const d  = data.daily;
  const wx = wxDecode(c.weather_code);
  const pill = document.getElementById('hdr-wx-pill');
  if(pill) pill.textContent = wx.emoji + ' ' + Math.round(c.temperature_2m) + '°C';
  const dashMain = document.getElementById('dash-wx-main');
  const dashSub  = document.getElementById('dash-wx-sub');
  const dashIcon = document.getElementById('dash-wx-icon');
  const dashTime = document.getElementById('dash-wx-time');
  if(dashMain) {
    const advisory = wxFarmAdvisory(c, d);
    if(dashTime) dashTime.textContent = 'Live · Open-Meteo';
    dashMain.textContent = Math.round(c.temperature_2m) + '°C ' + wx.label;
    dashSub.textContent  = '💨 '+Math.round(c.wind_speed_10m)+' km/h · 💧'+c.relative_humidity_2m+'% · '+advisory.dashLine;
    if(dashIcon) dashIcon.textContent = wx.emoji;
  }
  const loading = document.getElementById('wx-loading');
  const wxBody  = document.getElementById('wx-current-body');
  if(loading) loading.style.display = 'none';
  if(wxBody)  wxBody.style.display  = '';
  const set = (id, txt) => { const e=document.getElementById(id); if(e) e.textContent=txt; };
  set('wx-temp',     Math.round(c.temperature_2m) + '°C');
  set('wx-desc',     wx.label);
  set('wx-icon',     wx.emoji);
  set('wx-humidity', c.relative_humidity_2m + '%');
  set('wx-wind',     Math.round(c.wind_speed_10m) + ' km/h ' + windDir(c.wind_direction_10m));
  set('wx-rain',     c.precipitation + ' mm');
  set('wx-uv',       'UV ' + Math.round(c.uv_index||0));
  set('wx-updated',  'Updated ' + new Date().toLocaleTimeString('en-PK',{hour:'2-digit',minute:'2-digit'}));
  const advisory = wxFarmAdvisory(c, d);
  const advEl = document.getElementById('wx-advisory');
  const advBody = document.getElementById('wx-advisory-body');
  if(advEl && advBody) {
    advEl.style.display = '';
    advBody.style.cssText = `border-radius:12px;padding:13px 14px;font-size:13px;line-height:1.7;background:${advisory.bg};color:${advisory.col};border:1px solid ${advisory.border}`;
    advBody.innerHTML = `<div style="font-weight:700;font-size:14px;margin-bottom:6px">${advisory.title}</div>${advisory.body}`;
  }
  const forecastCard = document.getElementById('wx-forecast-card');
  const forecastList = document.getElementById('wx-forecast-list');
  if(forecastCard && forecastList && d) {
    forecastCard.style.display = '';
    const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    forecastList.innerHTML = d.time.map((dateStr, i) => {
      const fw    = wxDecode(d.weather_code[i]);
      const label = i===0 ? 'Today' : days[new Date(dateStr+'T00:00:00').getDay()];
      const rain  = d.precipitation_sum[i];
      const prob  = d.precipitation_probability_max[i];
      const tmax  = Math.round(d.temperature_2m_max[i]);
      const tmin  = Math.round(d.temperature_2m_min[i]);
      const farmBadge = wxDayBadge(d, i);
      const rainLine  = (prob > 20) ? `<span style="font-size:10px;opacity:.7;margin-left:4px">💧${rain}mm ${prob}%</span>` : '';
      return `<div style="display:flex;align-items:center;gap:8px;padding:9px 0;border-bottom:1px solid rgba(0,0,0,.07)">
        <div style="min-width:36px;font-size:12px;font-weight:600;color:var(--g4)">${label}</div>
        <div style="font-size:24px;min-width:32px">${fw.emoji}</div>
        <div style="flex:1"><div style="font-size:13px;font-weight:500">${tmax}° / ${tmin}°${rainLine}</div><div style="font-size:10px;color:var(--g4)">${fw.label}</div></div>
        <div style="padding:3px 9px;border-radius:12px;font-size:11px;font-weight:700;${farmBadge.style}">${farmBadge.label}</div>
      </div>`;
    }).join('');
  }
  renderWxPestRisk(c, d);
}

function wxFarmAdvisory(c, d) {
  const temp=c.temperature_2m,humid=c.relative_humidity_2m,wind=c.wind_speed_10m,rain=c.precipitation;
  const rain7d=d?d.precipitation_sum.reduce((s,v)=>s+v,0):0;
  const rainNext3=d?d.precipitation_sum.slice(0,3).reduce((s,v)=>s+v,0):0;
  const sprayOk=humid<70&&wind<20&&rain===0&&temp<40;
  const irrigNow=rainNext3<5&&temp>32;
  const heatStress=temp>=40;
  const rainComing=rainNext3>10;
  if(heatStress) return {bg:'var(--rl)',col:'var(--rd)',border:'#f8bbd0',title:'🔥 Heat Stress Alert — '+Math.round(temp)+'°C',body:`Extreme heat. Avoid all field operations between 10am–4pm. Increase irrigation frequency. Do not spray — chemical burn risk high. Water crops early morning (5–7am) and evening (6–8pm).`,dashLine:'🔥 Heat stress — no spray'};
  if(rainComing) return {bg:'var(--bll)',col:'var(--bl)',border:'#90caf9',title:'🌧️ Rain Expected — Hold Spray Operations',body:`${Math.round(rainNext3)}mm rain forecast in next 3 days. Do not spray. Delay fertilizer broadcast until after rain. Check drainage on low/saline fields. Post-rain is good time for urea top-dressing once soil drains.`,dashLine:'🌧️ Rain coming — hold spray'};
  if(sprayOk) return {bg:'var(--gp)',col:'var(--gm)',border:'var(--gl)',title:'✅ Good Spray Window',body:`Humidity ${humid}% · Wind ${Math.round(wind)} km/h · No rain. Ideal conditions for pesticide application. Spray window: 6–9am or after 5pm. Avoid midday application.${rain7d<5?' No rain in 7 days — check soil moisture.':''}`,dashLine:'✅ Good spray window'};
  if(irrigNow) return {bg:'var(--al)',col:'#856404',border:'#fde68a',title:'💧 Irrigation Recommended',body:`${Math.round(temp)}°C with no significant rain in next 3 days. Prioritise irrigation on saline and clay fields. Irrigate in early morning. Tubewell runtime: 3–4 hours per acre for clay soil.`,dashLine:'💧 Irrigate — dry spell'};
  return {bg:'var(--g1)',col:'var(--g7)',border:'var(--g2)',title:'🌤️ Moderate Conditions',body:`${Math.round(temp)}°C · Humidity ${humid}% · Wind ${Math.round(wind)} km/h. Acceptable for most field operations. Monitor crops for pest activity.`,dashLine:'🌤️ Moderate — check fields'};
}

function wxDayBadge(d, i) {
  const rain=d.precipitation_sum[i],prob=d.precipitation_probability_max[i],tmax=d.temperature_2m_max[i];
  if(tmax>=40) return {label:'🔥 Heat',style:'background:var(--rl);color:var(--rd)'};
  if(rain>5||prob>60) return {label:'🌧️ Rain',style:'background:var(--bll);color:var(--bl)'};
  if(rain>0||prob>30) return {label:'💧 Irrigate',style:'background:var(--al);color:#856404'};
  return {label:'✅ Spray',style:'background:var(--gp);color:var(--gm)'};
}

// ================================================================
// INIT
// ================================================================
document.addEventListener('DOMContentLoaded', async () => {
  await initStateStorage();
  window.addEventListener('online', updateNetworkStatusUI);
  window.addEventListener('offline', updateNetworkStatusUI);
  updateStorageStatusUI();
  applyNumberInputGuards();
  new MutationObserver(mutations => mutations.forEach(m => m.addedNodes.forEach(node => {
    if(node.nodeType === 1) applyNumberInputGuards(node);
  }))).observe(document.body, { childList:true, subtree:true });
  // Apply farm identity from settings (name, location label, etc.)
  if (typeof FARM_SETTINGS !== 'undefined') {
    FARM_SETTINGS.applyToDOM();
    FARM_SETTINGS.maybeShowSetupPrompt();
    // Apply location label to weather widgets
    const locLabel = FARM_SETTINGS.get('locationName');
    if (locLabel) {
      const wxLoc = document.getElementById('wx-location-label');
      if (wxLoc) wxLoc.textContent = locLabel;
      const dashWxLoc = document.getElementById('dash-wx-location');
      if (dashWxLoc) dashWxLoc.textContent = locLabel;
      const fcastTitle = document.querySelector('.wx-forecast-title');
      if (fcastTitle) fcastTitle.textContent = '7-Day Outlook — ' + locLabel;
    }
    // Apply season from settings if set
  }
  // Season is derived, not stored forever: a manual override in Settings wins, otherwise follow today's date.
  S.season = (typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.get('season')) || afmDefaultSeason();

  // Ensure arrays exist before any render
  if(!S.pestPlans) S.pestPlans=[];
  if(!S.cropSeasonPlans) S.cropSeasonPlans=[];
  if(!S.loans) S.loans=[];
  if(!S.repayments) S.repayments=[];
  if(!S.receivables) S.receivables=[];
  if(!S.receivablePayments) S.receivablePayments=[];
  if(!S.settlements) S.settlements=[];
  if(!S.notes) S.notes=[];
  if(!S.reminders) S.reminders=[];
  if(!S.tasks) S.tasks=[];
  if(!S.inventory) S.inventory=[];
  if(!S.tubewells) S.tubewells=[];
  if(!S.tubewellLogs) S.tubewellLogs=[];
  if(!S.harvestLogs) S.harvestLogs=[];
  if(!S.harvestDist) S.harvestDist=[];
  if(!S.harvestSacLogs) S.harvestSacLogs=[];
  if(!S.harvestSacSeq || typeof S.harvestSacSeq !== 'object') S.harvestSacSeq={prefixA:'ABCD', prefixB:'ABCD', nextNo:1};
  if(!S.cottonPickings) S.cottonPickings=[];
  if(!S.cottonPickerPayments) S.cottonPickerPayments=[];
  if(!S.wxActionLog) S.wxActionLog=[];
  if(!S.cycleCostLog) S.cycleCostLog=[];
  migrateAuxiliaryLogsToLedger();
  await runAfmMigrations();
  if(typeof CROP_TRACKER !== 'undefined') { CROP_TRACKER.migrateReferences(); CROP_TRACKER.renderDashStrip(); }
  setTimeout(() => { try { autoBackupIfDue(); renderBackupBanner(); renderBackupSettings(); } catch(_) {} }, 4000);

  // Update crop selector from dynamic crops list
  const csel = document.getElementById('act-crop-select');
  if(csel) csel.innerHTML = S.crops.map(c=>`<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  populateActContextSelects();
  rebuildCycleSelectForAdd('');
  renderDash();
  renderLedger();
  renderCropSuggestions('kharif');
  renderCycles();
  renderPlanner();
  renderSavedFertPlans();
  renderSavedIrrPlans();
  renderSavedPestPlans();
  const de=document.getElementById('act-date'); if(de) de.value=todayStr();
  rebuildFieldChips();
  fetchWeather(false);
});
const PEST_CALENDAR = {

  // ============================================================
  // MUNG BEAN — Kharif (Apr–Jul sow, Jul–Aug harvest)
  // ============================================================
  'Mung Bean': [
    {
      pest:'Whitefly + MYMV Vector', type:'insect',
      stageDays:[10,70], stage:'Vegetative → Pod Fill',
      weatherTrigger: c => c.temp > 32 && c.humid < 60,
      weatherNote: 'Hot dry — T>32°C with humidity <60%. Classic South Punjab May–June dry spell. Also vectors Mung Yellow Mosaic Virus (MYMV).',
      seasonal:'Peak May–July. Primary Kharif threat. Epidemic years correlate with prolonged dry spells before monsoon.',
      symptom:'Yellowing leaves, sticky honeydew on undersides, black sooty mould, MYMV mosaic pattern (bright yellow patches) on young leaves.',
      action:'Spiromesifen 22.9SC 250ml/ac OR Acetamiprid 20SP 100g/ac OR Imidacloprid 200SL 200ml/ac. Rotate MoA every spray. Spray 6–9am only. Repeat every 10 days.',
      threshold:'3+ adults per leaf OR any MYMV symptoms on >5% plants.',
      costAc:850,
    },
    {
      pest:'Thrips', type:'insect',
      stageDays:[5,35], stage:'Seedling → Early Vegetative',
      weatherTrigger: c => c.temp > 30 && c.humid < 55 && c.wind < 15,
      weatherNote: 'Hot still dry air. Risk peaks above 35°C with calm wind and low humidity.',
      seasonal:'April–June. Worse in drought years and sandy-edged fields.',
      symptom:'Silvery-white streaks on leaf surface, curled distorted young leaves, scarred pods.',
      action:'Spinosad 45SC 100ml/ac OR Fipronil 5SC 400ml/ac. Do not tank-mix with fungicide. Apply at 10–15 days after emergence.',
      threshold:'10+ thrips per leaf tip OR visible leaf curl on >15% plants.',
      costAc:1500,
    },
    {
      pest:'Aphids', type:'insect',
      stageDays:[15,60], stage:'Vegetative → Flowering',
      weatherTrigger: c => c.temp > 26 && c.humid < 65,
      weatherNote: 'Warm-dry. Build rapidly in late April–May dry spells. Crash after monsoon.',
      seasonal:'April–June. Heavy infestations in dry years. Also virus vectors.',
      symptom:'Dense green/black colonies on growing tips, curled leaves, honeydew deposits, ants attending.',
      action:'Lambda-cyhalothrin 2.5EC 150ml/ac OR Dimethoate 40EC 400ml/ac OR Pirimicarb 50WG 100g/ac (aphid-specific, spares beneficials).',
      threshold:'20+ aphids per plant OR 10% leaf curl.',
      costAc:600,
    },
    {
      pest:'Pod Borer (Helicoverpa)', type:'insect',
      stageDays:[40,75], stage:'Flowering → Pod Fill',
      weatherTrigger: c => c.humid > 58 && c.temp > 27,
      weatherNote: 'Warm humid nights increase moth flight and egg-laying on flowers.',
      seasonal:'June–July at monsoon onset. Most damaging at pod set.',
      symptom:'Holes bored into pods, frass at entry points, shrivelled seeds, half-eaten seeds inside.',
      action:'Emamectin Benzoate 19EC 150ml/ac OR Chlorantraniliprole 18.5SC 100ml/ac OR Chlorpyrifos 40EC 1L/ac. Spray at first pod set and again after 10 days.',
      threshold:'5% pod damage OR 1 larva per 5 plants.',
      costAc:700,
    },
    {
      pest:'Spodoptera (Army Worm)', type:'insect',
      stageDays:[15,55], stage:'Vegetative',
      weatherTrigger: c => c.temp > 28 && c.humid > 55 && c.rain7 > 5,
      weatherNote: 'Warm humid post-rain. Moths migrate and lay on young leaves after rain events.',
      seasonal:'July–August with monsoon. Sporadic but can strip fields within 2–3 days.',
      symptom:'Ragged leaf feeding, skeletonised leaves, larvae feeding in groups at night, soil hiding during day.',
      action:'Chlorpyrifos 40EC 1L/ac OR Lambda-cyhalothrin 2.5EC 200ml/ac. Spray late evening when larvae active.',
      threshold:'2+ egg masses per 10 plants OR skeletonising on >10% plants.',
      costAc:650,
    },
    {
      pest:'Cercospora Leaf Spot', type:'fungal',
      stageDays:[25,75], stage:'Vegetative → Maturity',
      weatherTrigger: c => c.humid > 70 || c.rain7 > 12,
      weatherNote: 'Humidity >70% for 3+ consecutive days. Spore germination needs free moisture.',
      seasonal:'July–August post-monsoon. Risk rises sharply with each rain event.',
      symptom:'Circular brown spots 1–10mm with grey-white centres and reddish-brown border. Premature yellowing and defoliation.',
      action:'Mancozeb 80WP 500g/ac OR Carbendazim 50WP 300g/ac OR Tebuconazole 25WG 200g/ac. Preventive at first symptom. Repeat every 10–12 days.',
      threshold:'5+ spots per leaf on 10% of crop.',
      costAc:400,
    },
    {
      pest:'Powdery Mildew', type:'fungal',
      stageDays:[30,75], stage:'Flowering → Pod Fill',
      weatherTrigger: c => c.temp > 22 && c.temp < 32 && c.humid > 60 && c.humid < 80,
      weatherNote: 'Moderate warm with moderate humidity. Worse in dry warm conditions with morning dew — does NOT need rain.',
      seasonal:'May–June and again Sept. Mild temperatures without heavy rain.',
      symptom:'White powdery coating on upper leaf surface. Leaves distort and yellow. Severe cases cause pod shrivelling.',
      action:'Sulfur 80WP 500g/ac (do not spray if T>35°C — phytotoxic) OR Hexaconazole 5SC 400ml/ac OR Trifloxystrobin 25WG 100g/ac.',
      threshold:'10% leaf area affected on first plants observed.',
      costAc:350,
    },
    {
      pest:'Mung Yellow Mosaic Virus (MYMV)', type:'viral',
      stageDays:[10,60], stage:'Seedling → Vegetative',
      weatherTrigger: c => c.temp > 30 && c.humid < 65,
      weatherNote: 'Transmitted by whitefly — hot dry conditions favouring whitefly = MYMV risk. No cure once infected.',
      seasonal:'May–July. Destroying epidemics in high whitefly years.',
      symptom:'Bright yellow mosaic patches on young leaves. Stunted plants. Pods few, small, distorted.',
      action:'NO CURE — control whitefly vector strictly. Rogue and remove infected plants immediately. Plant resistant varieties (NM-2021, Ramzan). Avoid late sowing.',
      threshold:'First infected plant = rogue immediately. >5% infection = economic loss unavoidable.',
      costAc:0,
    },
    {
      pest:'Root Rot (Rhizoctonia)', type:'fungal',
      stageDays:[0,20], stage:'Germination → Seedling',
      weatherTrigger: c => c.temp > 30 && c.rain7 > 15,
      weatherNote: 'Waterlogged warm soil after heavy rain. Clay soils at highest risk — Taunsa clay fields prone.',
      seasonal:'July–August monsoon. Heavy clay fields with poor drainage.',
      symptom:'Damping off, brown-black rot at stem base, wilting seedlings, reddish lesions on roots.',
      action:'Seed treatment: Thiram 75WP 2.5g/kg + Carbendazim 50WP 1g/kg. Soil drench: Copper oxychloride 50WP 500g/ac. Improve drainage urgently.',
      threshold:'Preventive — treat seed. Any damping off = drainage intervention.',
      costAc:300,
    },
    {
      pest:'Termite', type:'insect',
      stageDays:[0,25], stage:'Pre-sowing → Seedling',
      weatherTrigger: c => c.temp > 28 && c.rain7 < 5,
      weatherNote: 'Dry warm soil. Highest risk in clay fields with previous crop stubble left in ground.',
      seasonal:'Perennial. Peak at sowing in April–May dry period.',
      symptom:'Missing plants, hollow stems, roots completely consumed, brittle dead seedlings.',
      action:'Chlorpyrifos 40EC 2L/ac soil drench at sowing OR Fipronil 5SC 500ml/ac in irrigation water at sowing.',
      threshold:'Preventive application mandatory on affected fields.',
      costAc:900,
    },
  ],

  // ============================================================
  // WHEAT — Rabi (Oct–Nov sow, Mar–Apr harvest)
  // ============================================================
  'Wheat': [
    {
      pest:'Yellow Rust (Stripe Rust)', type:'fungal',
      stageDays:[50,110], stage:'Jointing → Heading',
      weatherTrigger: c => c.temp < 20 && c.humid > 72,
      weatherNote: 'Cool (<20°C) and humid (>72%). Rapid spread in foggy mornings. Most dangerous disease of wheat in Pakistan.',
      seasonal:'Feb–March South Punjab. New races overcome resistance annually. Can spread 100km in days.',
      symptom:'Bright yellow-orange pustule stripes along leaf length. Rapid yellowing. Leaves die prematurely.',
      action:'Propiconazole 25EC 200ml/ac OR Tebuconazole 25WG 200g/ac OR Azoxystrobin 23SC 200ml/ac. Apply at FIRST stripe. Repeat after 14 days.',
      threshold:'1% leaf area affected — act immediately. Do not wait for 5%.',
      costAc:950,
    },
    {
      pest:'Brown Rust (Leaf Rust)', type:'fungal',
      stageDays:[60,110], stage:'Jointing → Grain Fill',
      weatherTrigger: c => c.temp > 15 && c.temp < 25 && c.humid > 65,
      weatherNote: 'Mild-warm 15–25°C with moderate humidity. More tolerant of warmth than yellow rust.',
      seasonal:'March–April. Usually follows yellow rust season. Flag leaf infection most damaging.',
      symptom:'Round orange-brown pustules on upper leaf surface, scattered not striped. Black teliospores late season.',
      action:'Propiconazole 25EC 200ml/ac OR Tebuconazole 25WG 200g/ac. Prioritise flag leaf protection.',
      threshold:'5% flag leaf area affected.',
      costAc:900,
    },
    {
      pest:'Powdery Mildew (Wheat)', type:'fungal',
      stageDays:[30,80], stage:'Tillering → Jointing',
      weatherTrigger: c => c.temp > 10 && c.temp < 22 && c.humid > 65,
      weatherNote: 'Cool-mild with moderate humidity. Worse in dense canopy, high nitrogen fields.',
      seasonal:'January–March. Self-limiting at temperatures >25°C.',
      symptom:'White powdery fungal growth on upper leaf surface. Leaves yellow beneath. Stunted spikes.',
      action:'Triadimefon 25WP 200g/ac OR Propiconazole 25EC 150ml/ac. Reduce nitrogen if canopy too dense.',
      threshold:'10% tiller infection or visible on flag leaf.',
      costAc:700,
    },
    {
      pest:'Karnal Bunt', type:'fungal',
      stageDays:[75,95], stage:'Heading → Grain Fill',
      weatherTrigger: c => c.temp > 18 && c.temp < 25 && c.humid > 75 && c.rain7 > 5,
      weatherNote: 'Cool-mild with rain at heading. Very specific window — spores infect flowers.',
      seasonal:'March. Quarantine-significant — affects export. Worse in cool wet March years.',
      symptom:'Partial grain replacement with black smut mass — fishy smell. 1–3 grains per ear partially bunted.',
      action:'Seed treatment: Thiram 75WP 2.5g/kg OR Carboxin+Thiram 75WP 2.5g/kg. Preventive heading spray: Propiconazole 25EC 200ml/ac at ear emergence.',
      threshold:'Any bunted grain — quarantine issue.',
      costAc:500,
    },
    {
      pest:'Aphids (Wheat)', type:'insect',
      stageDays:[30,100], stage:'Tillering → Grain Fill',
      weatherTrigger: c => c.temp > 13 && c.temp < 28 && c.humid < 72,
      weatherNote: 'Cool-mild dry. Populations build from Feb warming. Transmit Barley Yellow Dwarf Virus (BYDV).',
      seasonal:'February–April South Punjab.',
      symptom:'Green/black colonies on flag leaf, stem, and ear. Sticky honeydew. Shrivelled grain.',
      action:'Imidacloprid 200SL 150ml/ac OR Acetamiprid 20SP 100g/ac OR Dimethoate 40EC 400ml/ac.',
      threshold:'10+ aphids per tiller OR visible colony on 20% tillers.',
      costAc:600,
    },
    {
      pest:'Hessian Fly', type:'insect',
      stageDays:[10,60], stage:'Seedling → Tillering',
      weatherTrigger: c => c.temp > 10 && c.temp < 20 && c.humid > 60,
      weatherNote: 'Cool mild at sowing. Adults active in Oct–Nov.',
      seasonal:'October–December at sowing. Early sown wheat most vulnerable.',
      symptom:'Stunted tillers, purple discolouration at base, no heading from affected tillers. Puparia at stem base.',
      action:'Avoid early sowing before Oct 25. Seed treatment: Imidacloprid 70WS 7ml/kg. Delayed sowing is best control.',
      threshold:'1+ larva per stem on >10% tillers.',
      costAc:700,
    },
    {
      pest:'Termite', type:'insect',
      stageDays:[0,20], stage:'Pre-sowing → Germination',
      weatherTrigger: c => c.temp > 22 && c.rain7 < 5,
      weatherNote: 'Dry warm soil at sowing time. Stubble-rich fields highest risk.',
      seasonal:'October–November. Perennial in South Punjab sandy-clay soils.',
      symptom:'Missing plants, hollow stems, roots entirely consumed, brittle dead tillers.',
      action:'Chlorpyrifos 40EC 2L/ac soil drench at sowing OR Imidacloprid 70WS seed treatment 7ml/kg seed.',
      threshold:'Preventive — mandatory on fields with history.',
      costAc:1200,
    },
    {
      pest:'Loose Smut', type:'fungal',
      stageDays:[0,5], stage:'Seed treatment window',
      weatherTrigger: c => c.humid > 60,
      weatherNote: 'Seed-borne primary infection.',
      seasonal:'Seed-borne. Visible at heading when ear emerges as black spore mass.',
      symptom:'Entire ear replaced by black-brown spore mass at heading.',
      action:'Seed treatment: Carboxin 37.5% + Thiram 37.5% (Vitavax Power) 2.5g/kg seed. Apply 24hr before sowing.',
      threshold:'Preventive seed treatment mandatory every season.',
      costAc:400,
    },
    {
      pest:'Root Rot / Crown Rot', type:'fungal',
      stageDays:[0,40], stage:'Germination → Tillering',
      weatherTrigger: c => c.temp > 20 && c.rain7 > 10,
      weatherNote: 'Wet soil at germination. Waterlogging even briefly causes severe stand loss.',
      seasonal:'November–December after unseasonable rain. Clay fields waterlogged >24hrs.',
      symptom:'Brown-black discolouration at crown. Seedling death. Yellow tillers pulling out easily.',
      action:'Improve drainage first. Seed treatment: Metalaxyl 35WS 2g/kg seed for pythium root rot.',
      threshold:'Any visible crown rot or >5% seedling death.',
      costAc:350,
    },
    {
      pest:'Wheat Stem Sawfly', type:'insect',
      stageDays:[40,90], stage:'Jointing → Heading',
      weatherTrigger: c => c.temp > 18 && c.temp < 30 && c.humid < 70,
      weatherNote: 'Mild dry conditions. Adults active in March–April at jointing.',
      seasonal:'March–April. Larvae cut stem internally — lodging and white ear at harvest.',
      symptom:'Stem lodging at harvest, white ears, sawdust-like frass inside hollow stem.',
      action:'No effective chemical once larvae inside. Solid-stemmed wheat varieties. Early harvest before lodging.',
      threshold:'Monitoring only — cultural control primary.',
      costAc:0,
    },
  ],

  // ============================================================
  // COTTON — Kharif (Apr–May sow, Sep–Nov harvest)
  // ============================================================
  'Cotton': [
    {
      pest:'Whitefly + Cotton Leaf Curl Virus', type:'insect',
      stageDays:[20,150], stage:'Vegetative → Boll Dev',
      weatherTrigger: c => c.temp > 33 && c.humid < 55,
      weatherNote: 'Hot dry — T>35°C and humidity <50% = outbreak risk. Classic South Punjab cotton conditions.',
      seasonal:'June–September. Primary pest. Vectors CLCuV — no cure for infected plants.',
      symptom:'Yellowing, CLCuV leaf curl and thickening, sooty mould, sticky lint. Adults under leaves.',
      action:'Spiromesifen 22.9SC 250ml/ac OR Buprofezin 25WP 400g/ac OR Pyriproxyfen 10EC 400ml/ac. Rotate MoA every spray. NEVER repeat neonicotinoids — resistance confirmed.',
      threshold:'2+ adults per leaf (upper surface). Scout twice weekly.',
      costAc:1200,
    },
    {
      pest:'Jassid (Leafhopper)', type:'insect',
      stageDays:[10,90], stage:'Seedling → Squaring',
      weatherTrigger: c => c.temp > 30 && c.wind < 12,
      weatherNote: 'Hot calm conditions. Worse in sheltered areas. Nymph stage most damaging.',
      seasonal:'May–August. Early severe infestation stunts plant permanently.',
      symptom:'Leaf margin yellowing progressing inward (hopper burn). Leaf curl upward. Stippling on upper surface.',
      action:'Acetamiprid 20SP 100g/ac OR Flonicamid 50WG 80g/ac OR Sulfoxaflor 24SC 80ml/ac. Early morning application.',
      threshold:'1 nymph per leaf (lower surface). Do not wait for adults.',
      costAc:750,
    },
    {
      pest:'Thrips', type:'insect',
      stageDays:[5,45], stage:'Seedling → Early Squaring',
      weatherTrigger: c => c.temp > 32 && c.humid < 50,
      weatherNote: 'Very hot dry conditions at seedling stage. Wind carries adults from weeds to crop.',
      seasonal:'May–June. Can cause 20–30% stand loss if severe at seedling.',
      symptom:'Silvery-white scarring on leaves, distorted/cupped young leaves, flower drop, scarred bolls.',
      action:'Spinosad 45SC 100ml/ac OR Fipronil 5SC 400ml/ac OR Abamectin 1.8EC 400ml/ac. Apply within 10 days of emergence.',
      threshold:'10+ thrips per leaf at seedling. 5+ thrips per flower at squaring.',
      costAc:1500,
    },
    {
      pest:'Mealy Bug', type:'insect',
      stageDays:[45,140], stage:'Late Vegetative → Boll',
      weatherTrigger: c => c.temp > 30 && c.humid < 60,
      weatherNote: 'Hot dry June–July. Ant symbiosis accelerates spread through field rapidly.',
      seasonal:'June–August. Can devastate entire field if ants active. Spreads field to field.',
      symptom:'White waxy cottony masses on stems, leaves, growing tips. Yellowing, wilting. Ant trails on plants.',
      action:'Buprofezin 25WP 400g/ac + Chlorpyrifos 40EC 500ml/ac. Destroy ant colonies with soil drench. Remove and burn severely infested plants.',
      threshold:'1 colony per 10 plants — act immediately.',
      costAc:900,
    },
    {
      pest:'Pink Bollworm', type:'insect',
      stageDays:[55,160], stage:'Boll Development → Maturity',
      weatherTrigger: c => c.humid > 58 && c.temp > 27,
      weatherNote: 'Warm humid nights increase moth flight. Night T>28°C accelerates larval development.',
      seasonal:'August–October. Major economic pest. Bt trait offers partial protection only.',
      symptom:'Rosette flowers (petals fused, sterile), internal boll damage with frass, seeds webbed together.',
      action:'Emamectin Benzoate 19EC 150ml/ac OR Chlorantraniliprole 18.5SC 100ml/ac. Pheromone traps 1/ac for monitoring.',
      threshold:'5% rosette flowers OR 1 larva per 5 bolls OR 5+ moths/trap/week.',
      costAc:1100,
    },
    {
      pest:'American Bollworm (Helicoverpa)', type:'insect',
      stageDays:[40,130], stage:'Squaring → Boll',
      weatherTrigger: c => c.temp > 28 && c.humid > 55,
      weatherNote: 'Warm humid nights promote adult emergence. Two generations in Kharif.',
      seasonal:'July–September. First generation on squares, second on bolls.',
      symptom:'Entry holes in squares and bolls with frass, feeding on seed inside boll, striped caterpillars.',
      action:'Emamectin Benzoate 19EC 150ml/ac OR Indoxacarb 15.8SC 200ml/ac. Bt cotton provides significant reduction.',
      threshold:'5% square damage OR 5+ larvae per 100 plants.',
      costAc:1000,
    },
    {
      pest:'Spotted Bollworm (Earias)', type:'insect',
      stageDays:[30,120], stage:'Squaring → Boll',
      weatherTrigger: c => c.temp > 27 && c.humid > 55,
      weatherNote: 'Warm humid. Multiple overlapping generations — continuous pressure through Kharif.',
      seasonal:'June–October. Often overlooked. Attacks young shoots at early season.',
      symptom:'Dead heart of main shoot or branch. Small holes in young bolls. Frass at entry. Larvae inside.',
      action:'Lambda-cyhalothrin 2.5EC 200ml/ac OR Chlorpyrifos 40EC 1L/ac. Target early-season shoot damage.',
      threshold:'2% dead hearts early OR 5% boll damage mid-season.',
      costAc:700,
    },
    {
      pest:'Bacterial Blight (Angular Leaf Spot)', type:'bacterial',
      stageDays:[20,100], stage:'Vegetative → Boll',
      weatherTrigger: c => (c.humid > 75 && c.wind > 15) || c.rain7 > 20,
      weatherNote: 'Windblown rain spreads bacteria. Post-storm infection risk very high.',
      seasonal:'July–August monsoon storms. Also spreads via infected seed.',
      symptom:'Angular water-soaked spots bounded by veins. Brown with yellow halo. Bolls develop sunken black spots.',
      action:'Copper oxychloride 50WP 500g/ac preventive OR Streptomycin+Tetracycline 300g/ac curative. Use certified seed.',
      threshold:'10% leaf infection OR any boll infection.',
      costAc:500,
    },
    {
      pest:'Cotton Leaf Curl Virus (CLCuV)', type:'viral',
      stageDays:[15,90], stage:'Vegetative',
      weatherTrigger: c => c.temp > 30 && c.humid < 60,
      weatherNote: 'Whitefly-transmitted — high whitefly pressure = CLCuV epidemic risk.',
      seasonal:'June–August. Epidemic years coincide with high whitefly populations.',
      symptom:'Leaf curl upward, lamina thickening, dark green, vein swelling (enations). Severely stunted.',
      action:'NO CURE — manage whitefly strictly. Remove and destroy infected plants. Plant CLCuV-tolerant varieties (MNH-886, CIM-598). Avoid late planting.',
      threshold:'Any confirmed CLCuV plant — destroy immediately.',
      costAc:0,
    },
    {
      pest:'Root Rot / Fusarium Wilt', type:'fungal',
      stageDays:[0,40], stage:'Germination → Seedling',
      weatherTrigger: c => c.temp > 28 && c.rain7 > 15,
      weatherNote: 'Waterlogged warm soil. Clay fields drainage failure. Saline soils increase susceptibility.',
      seasonal:'May–June. Worse in fields with wilt history.',
      symptom:'Wilting not recovering at dawn, brown internal discolouration of stem cross-section, taproot rot.',
      action:'Soil drench: Thiophanate-methyl 70WP 500g/ac OR Carbendazim 50WP 400g/ac. Improve drainage. Rotate with rice or wheat.',
      threshold:'Any wilt symptoms — soil drench immediately on affected patch.',
      costAc:450,
    },
  ],

  // ============================================================
  // RICE — Kharif (Jun–Jul transplant, Oct–Nov harvest)
  // ============================================================
  'Rice': [
    {
      pest:'Stem Borer (Yellow)', type:'insect',
      stageDays:[10,90], stage:'Tillering → Panicle Init',
      weatherTrigger: c => c.humid > 68 && c.temp > 26,
      weatherNote: 'Optimal 28–32°C with >70% humidity. Two generations in Kharif. Largest yield loss pest in Punjab rice.',
      seasonal:'July–September South Punjab. Second generation at panicle initiation most damaging.',
      symptom:'Dead hearts at tillering (pull out without resistance). White ears at heading — no grain. Exit holes with frass on stems.',
      action:'Chlorantraniliprole 18.5SC 100ml/ac OR Cartap HCl 4G 5kg/ac granular in standing water OR Flubendiamide 20WG 100g/ac. Apply at egg hatching (white scale masses on leaves).',
      threshold:'5% dead hearts at tillering OR 1% white ear at heading.',
      costAc:1800,
    },
    {
      pest:'Brown Planthopper (BPH)', type:'insect',
      stageDays:[35,110], stage:'Tillering → Grain Fill',
      weatherTrigger: c => c.humid > 75 && c.temp > 25,
      weatherNote: 'High humidity >75% with warm night temperature. Population explosion within 2 weeks.',
      seasonal:'August–September. Most dangerous rice pest — hopper burn = total crop loss. Induced by pyrethroid sprays killing natural enemies.',
      symptom:'Circular brown-scorched patches expanding outward. Insects clustered at stem base. Rapid spread.',
      action:'Buprofezin 25WP 400g/ac OR Pymetrozine 50WG 80g/ac OR Triflumezopyrim 10SC 200ml/ac. NEVER use pyrethroids (Lambda, Cypermethrin) — resurgence guaranteed.',
      threshold:'10+ BPH per hill OR any hopper burn patch — emergency spray.',
      costAc:900,
    },
    {
      pest:'Green Leafhopper (GLH) + Tungro', type:'insect',
      stageDays:[10,70], stage:'Seedling → Tillering',
      weatherTrigger: c => c.temp > 26 && c.humid > 65,
      weatherNote: 'Warm humid. GLH is primary vector of Rice Tungro Virus — more important as vector than feeder.',
      seasonal:'July–August at transplanting. Migrants from wild grasses enter crop.',
      symptom:'Yellowing from leaf tip, wedge-shaped green insects on margins. Tungro: orange-yellow plants stunted.',
      action:'Imidacloprid 200SL 150ml/ac at nursery (seed dipping) OR Thiamethoxam 25WG 100g/ac. Early spray critical to prevent virus spread.',
      threshold:'5+ per hill OR any Tungro-symptomatic plant.',
      costAc:700,
    },
    {
      pest:'Leaf Folder', type:'insect',
      stageDays:[20,75], stage:'Tillering → Booting',
      weatherTrigger: c => c.humid > 68 && c.temp > 27,
      weatherNote: 'Warm humid. Multiple generations overlap with monsoon.',
      seasonal:'July–September. Rarely causes economic loss alone — important only in high density.',
      symptom:'Leaves folded lengthwise and tied with silk, transparent white streaks, frass inside fold.',
      action:'Lambda-cyhalothrin 2.5EC 150ml/ac OR Chlorpyrifos 40EC 500ml/ac. ONLY if >25% tillers affected — natural enemies control below this.',
      threshold:'25% tillers with folded leaves. Do not spray below — unnecessary cost.',
      costAc:600,
    },
    {
      pest:'Gall Midge', type:'insect',
      stageDays:[10,50], stage:'Seedling → Tillering',
      weatherTrigger: c => c.humid > 75 && c.temp > 26 && c.rain7 > 15,
      weatherNote: 'High humidity and rainfall at transplanting. Peak adult emergence during monsoon.',
      seasonal:'July–August at transplanting. Sporadic but devastating in affected fields.',
      symptom:'Silver shoot (onion leaf) — tiller converted to hollow silver-green tube. No panicle from affected tiller.',
      action:'Carbofuran 3G 8kg/ac in standing water at 15–20 days after transplanting OR Chlorpyrifos 40EC 1L/ac.',
      threshold:'5% silver shoots.',
      costAc:800,
    },
    {
      pest:'Neck Blast (Pyricularia)', type:'fungal',
      stageDays:[70,115], stage:'Booting → Grain Fill',
      weatherTrigger: c => c.humid > 78 || (c.humid > 70 && c.rain7 > 8),
      weatherNote: 'Critical: humidity >78% at heading = high blast risk. Night temperature <24°C with high humidity is worst case.',
      seasonal:'August–September. Can cause 80–100% yield loss. Most destructive rice disease in Pakistan.',
      symptom:'Grey-brown lesion at neck of panicle just below ear. Panicle folds at lesion. Empty/partially filled grains.',
      action:'Tricyclazole 75WP 200g/ac preventive at booting OR Isoprothiolane 40EC 400ml/ac OR Azoxystrobin 23SC 200ml/ac. PREVENTIVE ONLY — curative ineffective once neck infected.',
      threshold:'Preventive spray mandatory at booting if humidity >70% for 3+ days.',
      costAc:750,
    },
    {
      pest:'Leaf Blast', type:'fungal',
      stageDays:[20,70], stage:'Seedling → Tillering',
      weatherTrigger: c => c.humid > 75 && c.temp > 24 && c.temp < 32,
      weatherNote: 'Humid and mild 24–28°C with free moisture. Starts as leaf form, progresses to neck.',
      seasonal:'August. Preceding neck blast. Early leaf blast = warning sign.',
      symptom:'Spindle-shaped grey-white spots with brown border on leaves. Lesions coalesce, leaves die.',
      action:'Tricyclazole 75WP 150g/ac OR Isoprothiolane 40EC 300ml/ac at first symptom.',
      threshold:'5% leaf area affected OR first spots appearing during heading approach.',
      costAc:650,
    },
    {
      pest:'Sheath Blight (Rhizoctonia)', type:'fungal',
      stageDays:[30,100], stage:'Tillering → Heading',
      weatherTrigger: c => c.humid > 80 && c.temp > 28,
      weatherNote: 'Very high humidity and high temperature. Dense planting worsens. Sclerotia float through irrigation water.',
      seasonal:'August–September monsoon peak. Favoured by dense planting and excess nitrogen.',
      symptom:'Oval or irregular pale green-grey lesions on leaf sheath with brown borders. Progresses up to flag leaf.',
      action:'Hexaconazole 5SC 400ml/ac OR Propiconazole 25EC 200ml/ac OR Validamycin 3L 500ml/ac. Drain field and reduce nitrogen.',
      threshold:'Lesions reaching above waterline on 20% of tillers.',
      costAc:700,
    },
    {
      pest:'Bacterial Leaf Blight (Xoo)', type:'bacterial',
      stageDays:[25,95], stage:'Tillering → Heading',
      weatherTrigger: c => (c.humid > 78 && c.wind > 18) || c.rain7 > 22,
      weatherNote: 'Wind-driven rain spreads bacteria through leaf wounds. Worst after storm events.',
      seasonal:'August after storms. Flooding dramatically increases spread.',
      symptom:'Water-soaked leaf margins turning yellow then white from tip downward. Kresek (wilting) at tillering.',
      action:'Copper oxychloride 50WP 500g/ac OR Bismerthiazol 20WP 300g/ac. Drain excess water immediately.',
      threshold:'Any kresek — act immediately. >10% leaf area blight — spray.',
      costAc:500,
    },
    {
      pest:'False Smut (Ustilaginoidea)', type:'fungal',
      stageDays:[85,115], stage:'Heading → Grain Fill',
      weatherTrigger: c => c.humid > 80 && c.rain7 > 10,
      weatherNote: 'High humidity at heading with rain. Increasing incidence with PB-07.',
      seasonal:'September. Individual grains replaced.',
      symptom:'Individual grains replaced by orange-green-black velvety balls. 1–5 per panicle.',
      action:'Propiconazole 25EC 200ml/ac at booting OR Tebuconazole 25WG 200g/ac. Preventive only.',
      threshold:'Preventive spray at booting if rain forecast during heading.',
      costAc:600,
    },
  ],

  // ============================================================
  // SUNFLOWER — Kharif (Apr–May) or Rabi (Oct–Nov)
  // ============================================================
  'Sunflower': [
    {
      pest:'Aphids (Black Bean)', type:'insect',
      stageDays:[8,55], stage:'Seedling → Vegetative',
      weatherTrigger: c => c.temp > 24 && c.humid < 68,
      weatherNote: 'Warm dry. Colonies build rapidly on undersides of leaves before natural enemy buildup.',
      seasonal:'March–May Kharif / Feb Rabi.',
      symptom:'Dense black colonies on undersides of leaves and stems, honeydew deposits, sooty mould, wilting.',
      action:'Imidacloprid 200SL 150ml/ac OR Dimethoate 40EC 400ml/ac OR Pirimicarb 50WG (aphid-specific).',
      threshold:'15+ aphids per leaf OR 20% plants colonised.',
      costAc:600,
    },
    {
      pest:'Jassid', type:'insect',
      stageDays:[10,50], stage:'Early Vegetative',
      weatherTrigger: c => c.temp > 28 && c.wind < 12,
      weatherNote: 'Warm calm — adults settle on leaf margins.',
      seasonal:'April–June Kharif.',
      symptom:'Yellowing from leaf margins, leaf curl, stunted young plants.',
      action:'Acetamiprid 20SP 100g/ac OR Imidacloprid 200SL 100ml/ac.',
      threshold:'3+ per leaf.',
      costAc:650,
    },
    {
      pest:'Head Borer / Helicoverpa', type:'insect',
      stageDays:[50,95], stage:'Head Formation → Seed Fill',
      weatherTrigger: c => c.temp > 28 && c.humid > 50,
      weatherNote: 'Warm conditions increase moth flight. Night T>24°C accelerates larval development.',
      seasonal:'May–June Kharif. Major yield loss pest at seed fill.',
      symptom:'Frass on head surface, eaten florets, seeds partially consumed, larvae visible.',
      action:'Lambda-cyhalothrin 2.5EC 200ml/ac at first floret opening OR Emamectin Benzoate 19EC 150ml/ac. Repeat after 10 days.',
      threshold:'Any larvae visible on head at flowering.',
      costAc:650,
    },
    {
      pest:'Thrips', type:'insect',
      stageDays:[5,40], stage:'Seedling → Vegetative',
      weatherTrigger: c => c.temp > 30 && c.humid < 55,
      weatherNote: 'Very hot dry — thrips thrive and breed rapidly.',
      seasonal:'April–June.',
      symptom:'Silver-white scarring on leaves, distorted young leaves, bronzing of leaf surface.',
      action:'Spinosad 45SC 100ml/ac OR Abamectin 1.8EC 400ml/ac.',
      threshold:'10+ per leaf tip.',
      costAc:1200,
    },
    {
      pest:'Sunflower Moth (Homeosoma)', type:'insect',
      stageDays:[55,95], stage:'Head Formation → Maturity',
      weatherTrigger: c => c.temp > 26 && c.humid < 65,
      weatherNote: 'Warm dry at flowering. Adults emerge from soil at sunflower flowering.',
      seasonal:'May–June Kharif. Larvae tunnel into seeds from back of head.',
      symptom:'Webbing on head surface, frass, seeds hollowed out from back, cream larvae inside.',
      action:'Chlorpyrifos 40EC 500ml/ac on back of head at early flowering OR Lambda-cyhalothrin 2.5EC 200ml/ac.',
      threshold:'5+ moths per 10 heads or any webbing.',
      costAc:700,
    },
    {
      pest:'Alternaria Leaf Blight', type:'fungal',
      stageDays:[25,85], stage:'Vegetative → Maturity',
      weatherTrigger: c => c.humid > 68 || c.rain7 > 10,
      weatherNote: 'Humid or post-rain. Spores spread from infected leaf debris.',
      seasonal:'April–June Kharif. Reduces head size and seed weight.',
      symptom:'Circular brown spots with yellow halos on leaves. Brown-black lesions on stem and head. Defoliation.',
      action:'Mancozeb 80WP 500g/ac OR Iprodione 50WP 500g/ac OR Difenoconazole 25EC 200ml/ac. Preventive at bud stage. Repeat 14 days.',
      threshold:'5+ lesions per leaf on 15% of plants.',
      costAc:400,
    },
    {
      pest:'Downy Mildew', type:'fungal',
      stageDays:[5,40], stage:'Seedling → Early Vegetative',
      weatherTrigger: c => c.humid > 80 && c.temp < 25,
      weatherNote: 'Cool moist conditions. Worse in Rabi sunflower Oct–Nov.',
      seasonal:'October–December in Rabi. Seedling stage most vulnerable.',
      symptom:'Yellow patches on upper leaf surface, white-grey downy growth on underside. Stunted plants.',
      action:'Metalaxyl 35WS seed treatment 6g/kg OR Metalaxyl 8%+Mancozeb 64WP 500g/ac foliar.',
      threshold:'First symptoms visible — act immediately.',
      costAc:500,
    },
    {
      pest:'Sclerotinia Stem Rot', type:'fungal',
      stageDays:[30,80], stage:'Vegetative → Heading',
      weatherTrigger: c => c.humid > 75 && c.temp < 28 && c.rain7 > 10,
      weatherNote: 'Cool humid post-rain. Sclerotia in soil germinate and infect stem at soil level.',
      seasonal:'March–April Rabi / August Kharif after monsoon.',
      symptom:'White cottony mycelium on stem at soil level. Stem rots and topples. Black sclerotia inside.',
      action:'Iprodione 50WP 500g/ac soil drench OR Carbendazim 50WP 400g/ac. Remove and burn infected stems.',
      threshold:'Any infected plant — remove immediately before sclerotia form.',
      costAc:600,
    },
    {
      pest:'Rust (Puccinia)', type:'fungal',
      stageDays:[40,90], stage:'Vegetative → Maturity',
      weatherTrigger: c => c.humid > 70 && c.temp > 18 && c.temp < 28,
      weatherNote: 'Moderate humid — classic rust conditions. Wind spreads spores rapidly.',
      seasonal:'March–April Rabi / September Kharif.',
      symptom:'Orange-brown powdery pustules on lower leaf surface. Yellow spots on upper. Premature leaf death.',
      action:'Propiconazole 25EC 200ml/ac OR Tebuconazole 25WG 200g/ac at first pustule. Repeat 14 days.',
      threshold:'5% leaf area affected.',
      costAc:800,
    },
  ],

  // ============================================================
  // CANOLA / RAPESEED — Rabi (Oct–Nov sow, Feb–Mar harvest)
  // ============================================================
  'Canola': [
    {
      pest:'Aphids (Lipaphis)', type:'insect',
      stageDays:[10,70], stage:'Rosette → Flowering',
      weatherTrigger: c => c.temp > 12 && c.temp < 26 && c.humid < 72,
      weatherNote: 'Cool-mild dry. Peak Feb–March at flowering. Transmit Turnip Mosaic Virus.',
      seasonal:'December–March. Heavy infestations reduce seed yield significantly.',
      symptom:'Dense grey-green colonies on growing points, leaves, pods. Yellowing, reduced branching.',
      action:'Dimethoate 40EC 400ml/ac OR Acetamiprid 20SP 100g/ac. Spray before flower opening to protect pollinators.',
      threshold:'10+ aphids per plant vegetative. Avoid spraying open flowers.',
      costAc:450,
    },
    {
      pest:'Diamond Back Moth (DBM)', type:'insect',
      stageDays:[12,75], stage:'Vegetative → Pod',
      weatherTrigger: c => c.temp > 16 && c.temp < 28 && c.humid < 68,
      weatherNote: 'Mild dry. Larvae are highly resistant to pyrethroids — MoA rotation critical.',
      seasonal:'November–March. Multi-generational — 6–8 generations/year.',
      symptom:'Transparent window-pane feeding on leaves, larvae wriggle backward when disturbed.',
      action:'Spinosad 45SC 100ml/ac OR Chlorfluazuron 5EC 500ml/ac OR Indoxacarb 15.8SC 200ml/ac. ROTATE MoA every spray. NEVER use pyrethroids — full resistance.',
      threshold:'5+ larvae per plant OR >10% leaf area windowed.',
      costAc:1500,
    },
    {
      pest:'Painted Bug (Bagrada)', type:'insect',
      stageDays:[0,30], stage:'Seedling',
      weatherTrigger: c => c.temp > 18 && c.temp < 30 && c.humid < 65,
      weatherNote: 'Mild dry warm. Adults and nymphs suck on seedlings. Severe infestations kill seedlings.',
      seasonal:'October–December at emergence.',
      symptom:'Seedling wilting, water-soaked spots on cotyledons, wilting growing point. Black-orange-white bug.',
      action:'Imidacloprid 200SL 200ml/ac OR Chlorpyrifos 40EC 1L/ac. Spray at first sighting.',
      threshold:'2+ bugs per plant at seedling stage.',
      costAc:700,
    },
    {
      pest:'Sawfly (Athalia)', type:'insect',
      stageDays:[15,55], stage:'Early Vegetative',
      weatherTrigger: c => c.temp > 15 && c.temp < 25 && c.humid > 60,
      weatherNote: 'Mild humid. Can completely defoliate young plants in 2–3 days.',
      seasonal:'November–January.',
      symptom:'Irregular holes in leaves, complete defoliation severe cases, black slug-like larvae.',
      action:'Chlorpyrifos 40EC 1L/ac OR Lambda-cyhalothrin 2.5EC 200ml/ac. Scout daily at seedling stage.',
      threshold:'2+ larvae per plant OR >20% leaf area consumed.',
      costAc:700,
    },
    {
      pest:'Alternaria Blight', type:'fungal',
      stageDays:[40,100], stage:'Flowering → Pod Fill',
      weatherTrigger: c => c.humid > 68 || c.rain7 > 8,
      weatherNote: 'Post-rain humid at flowering. Causes pod shattering — major quality loss.',
      seasonal:'February–March rain periods.',
      symptom:'Black-brown spots with concentric rings on leaves, stems, pods. Premature pod shatter.',
      action:'Tebuconazole 25WG 200g/ac OR Mancozeb 80WP 500g/ac at early flowering. Repeat 14 days.',
      threshold:'Preventive at early flowering if rain forecast in next 3 days.',
      costAc:400,
    },
    {
      pest:'Sclerotinia Stem Rot', type:'fungal',
      stageDays:[35,90], stage:'Flowering → Pod',
      weatherTrigger: c => c.humid > 75 && c.temp < 20 && c.rain7 > 8,
      weatherNote: 'Cool humid post-rain. Airborne ascospores infect petals which drop and infect stem.',
      seasonal:'February–March. Devastating where soil-borne sclerotia persist.',
      symptom:'Water-soaked bleached white lesion on stem. White cottony mycelium. Plant collapses. Black sclerotia inside.',
      action:'Iprodione 50WP 500g/ac at 20% flowering (petal fall critical) OR Boscalid 25WG 200g/ac.',
      threshold:'Any infected plant — remove before sclerotia form.',
      costAc:600,
    },
    {
      pest:'Powdery Mildew (Canola)', type:'fungal',
      stageDays:[30,80], stage:'Rosette → Flowering',
      weatherTrigger: c => c.temp > 12 && c.temp < 24 && c.humid > 60 && c.humid < 80,
      weatherNote: 'Moderate cool-mild with moderate humidity. Morning dew without rain.',
      seasonal:'January–February.',
      symptom:'White powdery growth on upper leaves. Yellowing below. Distorted pods.',
      action:'Sulfur 80WP 500g/ac (if T<30°C) OR Hexaconazole 5SC 300ml/ac.',
      threshold:'10% leaf area affected.',
      costAc:350,
    },
    {
      pest:'White Rust (Albugo)', type:'fungal',
      stageDays:[10,60], stage:'Seedling → Vegetative',
      weatherTrigger: c => c.humid > 78 && c.temp < 22,
      weatherNote: 'Cool humid — same conditions as downy mildew. Often co-infects.',
      seasonal:'November–January cool foggy period.',
      symptom:'White pustules on lower leaf surface, yellow patches on upper. Distorted leaves and inflorescences.',
      action:'Metalaxyl 8%+Mancozeb 64WP 500g/ac OR Mancozeb 80WP 500g/ac.',
      threshold:'First symptoms visible.',
      costAc:450,
    },
  ],

  // ============================================================
  // SESAME — Kharif (Jun–Jul sow, Sep–Oct harvest)
  // ============================================================
  'Sesame': [
    {
      pest:'Phytophthora Stem Blight', type:'fungal',
      stageDays:[0,25], stage:'Germination → Seedling',
      weatherTrigger: c => c.rain7 > 20 && c.temp > 28,
      weatherNote: 'Waterlogged warm soil. Clay fields most vulnerable. Taunsa clay = high risk in July rains.',
      seasonal:'July–August monsoon. Single heavy rain can kill entire stand in clay fields.',
      symptom:'Damping off at soil level, stem turns brown-black, plant collapses, patches spread outward.',
      action:'Seed treatment: Metalaxyl 35WS 3g/kg OR Thiram+Carbendazim 3g/kg. Raised bed sowing reduces risk. Improve drainage before sowing.',
      threshold:'Preventive — treat seed. Any damping off = drainage intervention.',
      costAc:350,
    },
    {
      pest:'Gall Midge (Asphondylia)', type:'insect',
      stageDays:[25,70], stage:'Flowering → Capsule',
      weatherTrigger: c => c.humid > 65 && c.temp > 28,
      weatherNote: 'Warm humid monsoon — larvae develop inside flower buds and capsules.',
      seasonal:'August–September. Converts flowers to galls. Major yield reducer in South Punjab sesame.',
      symptom:'Flowers fail to open, swollen green galls at flower position, single white larva inside gall.',
      action:'Dimethoate 40EC 400ml/ac at bud initiation OR Chlorpyrifos 40EC 1L/ac. Spray before galls form.',
      threshold:'5% flowers showing gall formation.',
      costAc:700,
    },
    {
      pest:'Whitefly', type:'insect',
      stageDays:[15,65], stage:'Vegetative → Capsule',
      weatherTrigger: c => c.temp > 32 && c.humid < 60,
      weatherNote: 'Hot dry — same conditions as mung and cotton whitefly.',
      seasonal:'July–August dry spells between monsoon rains.',
      symptom:'Yellowing, honeydew, sooty mould on leaves. Virus vector.',
      action:'Acetamiprid 20SP 100g/ac OR Spiromesifen 22.9SC 200ml/ac.',
      threshold:'3+ per leaf.',
      costAc:800,
    },
    {
      pest:'Aphids', type:'insect',
      stageDays:[10,45], stage:'Vegetative',
      weatherTrigger: c => c.temp > 26 && c.humid < 65,
      weatherNote: 'Warm dry — builds quickly on growing tips.',
      seasonal:'July dry spells.',
      symptom:'Dense colonies on growing tips, curled leaves, honeydew.',
      action:'Lambda-cyhalothrin 2.5EC 150ml/ac OR Dimethoate 40EC 400ml/ac.',
      threshold:'20+ per plant.',
      costAc:500,
    },
    {
      pest:'Cercospora Leaf Spot', type:'fungal',
      stageDays:[25,75], stage:'Vegetative → Maturity',
      weatherTrigger: c => c.humid > 70 || c.rain7 > 12,
      weatherNote: 'Post-rain humid. Spore germination needs free moisture.',
      seasonal:'August–September. Reduces leaf area and seed fill quality.',
      symptom:'Small brown circular spots with grey centres on leaves. Coalescence causes leaf death.',
      action:'Mancozeb 80WP 500g/ac OR Carbendazim 50WP 300g/ac at first symptom.',
      threshold:'5+ spots per leaf on 10% plants.',
      costAc:400,
    },
    {
      pest:'Alternaria Leaf Spot', type:'fungal',
      stageDays:[30,80], stage:'Vegetative → Maturity',
      weatherTrigger: c => c.humid > 68 || c.rain7 > 10,
      weatherNote: 'Humid post-rain. Co-infects with Cercospora in high humidity.',
      seasonal:'August–September.',
      symptom:'Irregular dark brown lesions with concentric rings. Stem lesions at advanced stage.',
      action:'Mancozeb 80WP 500g/ac OR Iprodione 50WP 400g/ac.',
      threshold:'10+ lesions per plant.',
      costAc:400,
    },
    {
      pest:'Capsule Borer', type:'insect',
      stageDays:[50,90], stage:'Capsule Formation → Maturity',
      weatherTrigger: c => c.humid > 60 && c.temp > 28,
      weatherNote: 'Warm humid at capsule fill. Larvae bore into capsule.',
      seasonal:'August–September. Premature capsule burst and seed loss.',
      symptom:'Entry holes in capsules, frass at hole, seeds eaten inside capsule.',
      action:'Chlorpyrifos 40EC 1L/ac OR Emamectin Benzoate 19EC 100ml/ac at early capsule.',
      threshold:'5% capsules with entry holes.',
      costAc:650,
    },
    {
      pest:'Termite', type:'insect',
      stageDays:[0,20], stage:'Pre-sowing → Seedling',
      weatherTrigger: c => c.temp > 28 && c.rain7 < 5,
      weatherNote: 'Dry warm soil at sowing. Perennial in South Punjab clay-loam.',
      seasonal:'June–July at sowing.',
      symptom:'Missing plants, hollow stems, roots consumed.',
      action:'Chlorpyrifos 40EC 2L/ac soil drench at sowing.',
      threshold:'Preventive.',
      costAc:900,
    },
  ],

  // ============================================================
  // MAIZE — Kharif (Apr–Jun sow, Aug–Sep harvest)
  // ============================================================
  'Maize': [
    {
      pest:'Fall Army Worm (FAW)', type:'insect',
      stageDays:[10,60], stage:'Seedling → Tasselling',
      weatherTrigger: c => c.temp > 26 && c.humid > 55 && c.rain7 > 5,
      weatherNote: 'Warm humid post-rain. Migrant pest — arrives with warm monsoon winds. Invasive — arrived Pakistan 2019.',
      seasonal:'July–September monsoon. Annual threat in Punjab now. Rapid spread once established.',
      symptom:'Window-pane feeding on young leaves, frass in whorl, ragged leaf feeding with row of holes, striped larvae with black head in whorl.',
      action:'Emamectin Benzoate 19EC 200ml/ac OR Chlorantraniliprole 18.5SC 150ml/ac. Apply into whorl with directed spray. Repeat every 14 days at whorl stage.',
      threshold:'10% plants with fresh frass in whorl OR 2+ larvae per plant.',
      costAc:1800,
    },
    {
      pest:'Stem Borer (Chilo)', type:'insect',
      stageDays:[15,70], stage:'Vegetative → Cob Fill',
      weatherTrigger: c => c.humid > 65 && c.temp > 26,
      weatherNote: 'Warm humid. Two generations in Kharif.',
      seasonal:'June–September. Pre-existing pest. Dead heart and broken stalks.',
      symptom:'Dead heart at vegetative. Pin-hole feeding initially. Broken stalks at tasselling.',
      action:'Chlorantraniliprole 18.5SC 150ml/ac OR Cartap HCl 4G 5kg/ac in whorl. At egg hatching.',
      threshold:'5% dead hearts OR 10% plants with pin-hole feeding.',
      costAc:1600,
    },
    {
      pest:'Aphids (Maize)', type:'insect',
      stageDays:[40,90], stage:'Tasselling → Grain Fill',
      weatherTrigger: c => c.temp > 26 && c.humid < 65,
      weatherNote: 'Warm dry conditions at tasselling. Colonies on tassels reduce pollen release.',
      seasonal:'July–August. Colony on tassel reduces pollination.',
      symptom:'Dense grey-green colonies on tassels and upper leaves, sooty mould on silk.',
      action:'Dimethoate 40EC 400ml/ac OR Imidacloprid 200SL 150ml/ac. Spray before tasselling.',
      threshold:'25% tassels colonised.',
      costAc:600,
    },
    {
      pest:'Northern Corn Leaf Blight', type:'fungal',
      stageDays:[40,90], stage:'Vegetative → Tasselling',
      weatherTrigger: c => c.humid > 75 && c.temp > 18 && c.temp < 30,
      weatherNote: 'Mild humid — spores spread by wind. Most damaging at tasselling.',
      seasonal:'August–September monsoon.',
      symptom:'Large cigar-shaped grey-green lesions 5–15cm long. Lesions coalesce, leaves die.',
      action:'Mancozeb 80WP 500g/ac OR Azoxystrobin 23SC 200ml/ac OR Propiconazole 25EC 200ml/ac.',
      threshold:'10% leaf area affected on lower 50% of canopy.',
      costAc:500,
    },
    {
      pest:'Common Rust (Puccinia)', type:'fungal',
      stageDays:[35,80], stage:'Vegetative → Grain Fill',
      weatherTrigger: c => c.humid > 70 && c.temp > 16 && c.temp < 28,
      weatherNote: 'Moderate-cool humid. Spores spread by wind rapidly.',
      seasonal:'August–September. Usually sub-economic but severe in cool years.',
      symptom:'Oval to elongated reddish-brown pustules on both leaf surfaces.',
      action:'Propiconazole 25EC 200ml/ac OR Tebuconazole 25WG 200g/ac at first pustule.',
      threshold:'5% leaf area — act before spread to upper leaves.',
      costAc:700,
    },
    {
      pest:'Grey Leaf Spot', type:'fungal',
      stageDays:[45,100], stage:'Vegetative → Grain Fill',
      weatherTrigger: c => c.humid > 78 && c.temp > 22,
      weatherNote: 'High humidity warm. Worse with overhead irrigation or rain.',
      seasonal:'August–September. Increasing incidence in South Punjab.',
      symptom:'Rectangular grey-tan lesions with parallel edges bounded by veins. Lesions merge, leaf dies.',
      action:'Azoxystrobin 23SC 200ml/ac OR Mancozeb 80WP 500g/ac. Resistant varieties where available.',
      threshold:'5% leaf area on upper 3 leaves.',
      costAc:550,
    },
    {
      pest:'Termite', type:'insect',
      stageDays:[0,20], stage:'Pre-sowing → Seedling',
      weatherTrigger: c => c.temp > 28 && c.rain7 < 5,
      weatherNote: 'Dry warm soil at sowing.',
      seasonal:'May–June pre-monsoon. Perennial in South Punjab.',
      symptom:'Missing plants, hollow stems, roots consumed.',
      action:'Chlorpyrifos 40EC 2L/ac soil drench OR Fipronil seed treatment.',
      threshold:'Preventive.',
      costAc:900,
    },
  ],

  // ============================================================
  // POTATO — Rabi (Oct–Nov sow, Feb–Mar harvest)
  // ============================================================
  'Potato': [
    {
      pest:'Late Blight (Phytophthora)', type:'fungal',
      stageDays:[30,90], stage:'Vegetative → Tuber Fill',
      weatherTrigger: c => c.humid > 80 && c.temp > 10 && c.temp < 24,
      weatherNote: 'Cool humid — "Dutch conditions". Humidity >90% at night. Spreads at 1 metre/hour under ideal conditions.',
      seasonal:'December–February in Rabi. Can destroy entire crop in 7–10 days.',
      symptom:'Water-soaked dark spots on leaves, white sporulating fringe on underside in humid mornings, brown rotting smell, tuber brown internal rot.',
      action:'Mancozeb 80WP 500g/ac preventive every 7–10 days OR Metalaxyl 8%+Mancozeb 64WP (Ridomil) 500g/ac curative. Start PREVENTIVE before symptoms.',
      threshold:'Preventive sprays mandatory in cool humid weather — do not wait.',
      costAc:500,
    },
    {
      pest:'Early Blight (Alternaria)', type:'fungal',
      stageDays:[25,80], stage:'Vegetative → Maturity',
      weatherTrigger: c => c.humid > 65 && c.temp > 20 && c.temp < 32,
      weatherNote: 'Warm-mild humid. Older lower leaves first.',
      seasonal:'November–February. Co-infects with late blight.',
      symptom:'Dark brown circular lesions with concentric rings (target board pattern) on older leaves.',
      action:'Mancozeb 80WP 500g/ac OR Difenoconazole 25EC 200ml/ac OR Azoxystrobin 23SC 200ml/ac.',
      threshold:'5% leaf area affected on lower 25% of canopy.',
      costAc:450,
    },
    {
      pest:'Aphids + Virus (PLRV/PVY)', type:'insect',
      stageDays:[10,70], stage:'Seedling → Vegetative',
      weatherTrigger: c => c.temp > 12 && c.temp < 26 && c.humid < 72,
      weatherNote: 'Cool-mild dry — aphid flight conditions. Landing aphids transmit PVY persistently or PLRV.',
      seasonal:'November–January. Virus spread most damaging in seed potato production.',
      symptom:'Rolling of leaves (PLRV), mosaic and leaf distortion (PVY), stunted plants.',
      action:'Mineral oil spray 1% to reduce aphid probing OR Imidacloprid 200SL 150ml/ac. Do not save infected seed.',
      threshold:'Any aphid colony OR any virus symptom in seed potato — rogue immediately.',
      costAc:600,
    },
    {
      pest:'Potato Tuber Moth', type:'insect',
      stageDays:[40,100], stage:'Tuber Fill → Harvest',
      weatherTrigger: c => c.temp > 22 && c.humid < 65,
      weatherNote: 'Warm dry — larvae mine into tubers through soil cracks. Clay soils that crack expose tubers.',
      seasonal:'January–March harvest period. Also storage pest.',
      symptom:'Tunnels in tubers with frass, mines in leaves, silvery-white larvae inside tuber.',
      action:'Chlorpyrifos 40EC 1L/ac in last irrigation before harvest OR Earthing-up to cover tubers.',
      threshold:'5% tubers with mines OR any larvae on foliage.',
      costAc:700,
    },
    {
      pest:'Common Scab (Streptomyces)', type:'bacterial',
      stageDays:[20,60], stage:'Tuber Initiation',
      weatherTrigger: c => c.temp > 20 && c.humid < 60 && c.rain7 < 5,
      weatherNote: 'Dry warm soil at tuber initiation — critical 3-week window. Dry soil pH >6 favours scab.',
      seasonal:'November–December. Saline/alkaline soils at higher risk.',
      symptom:'Corky rough scab lesions on tuber surface. Shallow or deep pits. Quality loss — not yield.',
      action:'Maintain soil moisture during tuber initiation — do not let soil dry out. Avoid fresh manure. Sulfur lowers pH.',
      threshold:'Cultural — no effective chemical post-sowing.',
      costAc:200,
    },
    {
      pest:'Blackleg (Pectobacterium)', type:'bacterial',
      stageDays:[10,50], stage:'Emergence → Vegetative',
      weatherTrigger: c => (c.humid > 80 && c.temp > 15) || c.rain7 > 20,
      weatherNote: 'Wet cool soil — seed piece rots, bacteria spread upward.',
      seasonal:'November–December. Worse with waterlogged soil after rain.',
      symptom:'Black rot of stem base, yellowing, wilting, plant pulled from soil easily.',
      action:'Use certified disease-free seed. Dried cut seed pieces before planting. Copper oxychloride 50WP 500g/ac drench.',
      threshold:'Any blackleg plant — remove immediately.',
      costAc:300,
    },
  ],

  // ============================================================
  // SORGHUM / JOWAR — Kharif (Jun–Jul sow, Sep–Oct harvest)
  // ============================================================
  'Sorghum': [
    {
      pest:'Shoot Fly (Atherigona)', type:'insect',
      stageDays:[5,25], stage:'Seedling',
      weatherTrigger: c => c.temp > 28 && c.humid > 55,
      weatherNote: 'Warm humid at seedling — most critical pest window for sorghum.',
      seasonal:'July–August. Single worst pest of Kharif sorghum in South Punjab.',
      symptom:'Dead heart of central shoot — pulls out easily with rotting smell. Maggot at base.',
      action:'Imidacloprid 70WS seed treatment 5ml/kg OR Carbofuran 3G 4kg/ac in rows at sowing.',
      threshold:'5% dead hearts — act immediately.',
      costAc:800,
    },
    {
      pest:'Stem Borer (Chilo)', type:'insect',
      stageDays:[20,70], stage:'Vegetative → Grain Fill',
      weatherTrigger: c => c.humid > 65 && c.temp > 27,
      weatherNote: 'Warm humid — same borer species as maize.',
      seasonal:'July–September. Dead heart and broken stalks.',
      symptom:'Dead heart, pin-hole rows in leaves, broken stalks, frass at entry.',
      action:'Chlorantraniliprole 18.5SC 150ml/ac OR Cartap HCl 4G 4kg/ac in whorl.',
      threshold:'10% plants with pin-hole feeding.',
      costAc:1400,
    },
    {
      pest:'Head Bug (Calocoris)', type:'insect',
      stageDays:[55,90], stage:'Heading → Grain Fill',
      weatherTrigger: c => c.temp > 28 && c.humid > 55,
      weatherNote: 'Warm humid at heading. Bugs suck on developing grain.',
      seasonal:'September–October at heading.',
      symptom:'Shrivelled grains, dark discolouration, gummy exudate.',
      action:'Lambda-cyhalothrin 2.5EC 200ml/ac at early heading.',
      threshold:'5+ bugs per head.',
      costAc:600,
    },
    {
      pest:'Grain Mould', type:'fungal',
      stageDays:[65,95], stage:'Grain Fill → Maturity',
      weatherTrigger: c => c.humid > 75 && c.rain7 > 10,
      weatherNote: 'Humid monsoon at grain fill. Multiple fungal species. Affects grain quality severely.',
      seasonal:'September monsoon. Pink-red grain discolouration common in South Punjab.',
      symptom:'Pink, red, grey, or black discolouration of grain. Shrivelled grain.',
      action:'Propiconazole 25EC 200ml/ac at mid-grain fill OR Mancozeb 80WP 500g/ac. Early harvest if rains persist.',
      threshold:'10% grains showing mould.',
      costAc:600,
    },
    {
      pest:'Covered Kernel Smut', type:'fungal',
      stageDays:[0,5], stage:'Seed treatment window',
      weatherTrigger: c => c.humid > 60,
      weatherNote: 'Seed-borne.',
      seasonal:'Seed-borne. Emerges at heading as covered smut masses.',
      symptom:'Sori replace entire grain — covered by membrane. Smut mass inside.',
      action:'Seed treatment: Thiram 75WP + Carbendazim 50WP 2.5g/kg seed.',
      threshold:'Preventive seed treatment mandatory.',
      costAc:300,
    },
    {
      pest:'Downy Mildew (Crazy Top)', type:'fungal',
      stageDays:[5,30], stage:'Seedling',
      weatherTrigger: c => c.humid > 80 && c.temp > 22 && c.rain7 > 15,
      weatherNote: 'Wet warm soil at seedling — systemic infection at germination.',
      seasonal:'July monsoon. Affected plants show proliferated leafy head.',
      symptom:'Proliferation of leaf-like structures replacing panicle (crazy top). Downy growth on leaves.',
      action:'Metalaxyl 35WS seed treatment 3g/kg. No field control once infected.',
      threshold:'Any infected plant — remove. Seed treatment preventive.',
      costAc:350,
    },
  ],
};

// Compute risk level for a single pest entry against live weather + crop stage
function computePestRisk(entry, c, daysSinceSow) {
  const temp   = c.temperature_2m;
  const humid  = c.relative_humidity_2m;
  const wind   = c.wind_speed_10m;
  const rain7  = (c._rain7d !== undefined) ? c._rain7d : 0;

  // Stage relevance — is crop in the vulnerable window?
  const inStage = daysSinceSow !== null
    ? (daysSinceSow >= entry.stageDays[0] - 10 && daysSinceSow <= entry.stageDays[1] + 10)
    : true; // unknown sow date — always consider

  const weatherHit = entry.weatherTrigger({temp, humid, wind, rain7});

  if(!inStage && !weatherHit) return 'LOW';
  if(inStage && weatherHit)   return 'HIGH';
  if(inStage || weatherHit)   return 'MEDIUM';
  return 'LOW';
}

// Main enhanced pest render — per active crop
function renderWxPestRisk(c, d) {
  const pestCard = document.getElementById('wx-pest-card');
  const pestList = document.getElementById('wx-pest-list');
  const condEl   = document.getElementById('wx-pest-conditions');
  if(!pestCard || !pestList) return;
  if(typeof MARKET_INTEL === 'undefined' || !MARKET_INTEL.isSouthPunjabMarket?.()) {
    pestCard.style.display = 'none';
    if(condEl) condEl.textContent = 'Regional pest thresholds are not configured for this farm profile.';
    return;
  }
  pestCard.style.display = '';

  // Attach rain7d to current object for use in triggers
  const rain7d = d ? d.precipitation_sum.reduce((s,v)=>s+v,0) : 0;
  c._rain7d = rain7d;

  const temp  = c.temperature_2m;
  const humid = c.relative_humidity_2m;
  const wind  = c.wind_speed_10m;

  // Conditions summary line
  if(condEl) {
    const conds = [];
    if(temp > 38)       conds.push('🔥 Extreme heat ('+Math.round(temp)+'°C) — chemical burn risk');
    else if(temp > 32)  conds.push('☀️ Hot ('+Math.round(temp)+'°C) — insect activity high');
    else                conds.push('🌡️ '+Math.round(temp)+'°C');
    if(humid > 75)      conds.push('💧 High humidity ('+humid+'%) — fungal risk elevated');
    else if(humid < 50) conds.push('🏜️ Low humidity ('+humid+'%) — sucking pest risk elevated');
    else                conds.push('💧 Humidity '+humid+'%');
    if(wind < 10)       conds.push('🍃 Calm wind — ideal for chemical spread, pest spread also easier');
    else if(wind > 20)  conds.push('💨 Strong wind ('+Math.round(wind)+' km/h) — do not spray');
    if(rain7d > 20)     conds.push('🌧️ '+rain7d.toFixed(0)+'mm rain last 7d — high fungal/bacterial risk');
    else if(rain7d < 3) conds.push('☀️ Dry spell ('+rain7d.toFixed(0)+'mm/7d) — sucking pests building');
    condEl.textContent = conds.join(' · ');
  }

  // Get active cycles
  const activeCycles = S.cycles.filter(c2 => c2.status !== 'completed' && c2.status !== 'planned');

  if(!activeCycles.length) {
    pestList.innerHTML = '<div style="padding:10px 0;font-size:13px;color:var(--g4);text-align:center">No active crops. Add a crop cycle to see per-crop pest risk.</div>';
    return;
  }

  const riskOrder  = {HIGH:0, MEDIUM:1, LOW:2};
  const riskColor  = {
    HIGH:   {bg:'var(--rl)',  col:'var(--rd)',  border:'#f8bbd0', dot:'var(--rd)'},
    MEDIUM: {bg:'var(--al)', col:'#856404',    border:'#fde68a', dot:'#d4a017'},
    LOW:    {bg:'var(--gp)', col:'var(--gm)',  border:'var(--gl)', dot:'var(--gl)'},
  };
  const typeIcon = {insect:'🐛', fungal:'🍄', bacterial:'🦠'};

  let html = '';

  activeCycles.forEach(cycle => {
    const entries = PEST_CALENDAR[cycle.crop];
    if(!entries) return;

    // Days since sow
    const daysSinceSow = cycle.start
      ? Math.round((Date.now() - new Date(cycle.start+'T00:00:00'))/(86400000))
      : null;

    // Compute risk for each pest
    const risks = entries.map(e => ({
      ...e,
      risk: computePestRisk(e, c, daysSinceSow),
    })).sort((a,b) => riskOrder[a.risk] - riskOrder[b.risk]);

    const highCount   = risks.filter(r=>r.risk==='HIGH').length;
    const medCount    = risks.filter(r=>r.risk==='MEDIUM').length;
    const fieldNames  = cycle.fields.join(', ');
    const sowInfo     = cycle.start
      ? `Sown ${daysSinceSow}d ago · ${cycle.fields.join('+')} · Stage: ~Day ${daysSinceSow}`
      : cycle.fields.join(', ');
    const headerColor = highCount > 0 ? 'var(--rd)' : medCount > 0 ? '#856404' : 'var(--gm)';
    const headerBg    = highCount > 0 ? 'var(--rl)' : medCount > 0 ? 'var(--al)' : 'var(--gp)';

    html += `
    <div style="border:1px solid var(--g2);border-radius:12px;overflow:hidden;margin-bottom:4px">
      <!-- Crop header -->
      <div style="background:${headerBg};padding:10px 13px;display:flex;align-items:center;justify-content:space-between">
        <div>
          <div style="font-size:14px;font-weight:700;color:${headerColor}">${cycle.emoji} ${esc(cycle.crop)}</div>
          <div style="font-size:10px;color:var(--g4);margin-top:1px">${esc(sowInfo)}</div>
        </div>
        <div style="text-align:right">
          ${highCount>0 ? `<div style="font-size:11px;font-weight:700;color:var(--rd)">${highCount} HIGH</div>` : ''}
          ${medCount>0  ? `<div style="font-size:11px;font-weight:700;color:#856404">${medCount} MEDIUM</div>` : ''}
          ${highCount===0&&medCount===0 ? `<div style="font-size:11px;font-weight:700;color:var(--gm)">LOW RISK</div>` : ''}
        </div>
      </div>

      <!-- Per-pest rows -->
      ${risks.map(r => {
        const rc = riskColor[r.risk];
        const inStage = daysSinceSow !== null
          ? (daysSinceSow >= r.stageDays[0]-10 && daysSinceSow <= r.stageDays[1]+10)
          : false;
        const stageTag = inStage
          ? `<span style="font-size:9px;background:var(--bll);color:var(--bl);padding:1px 6px;border-radius:8px;font-weight:700;margin-left:5px">IN WINDOW</span>`
          : `<span style="font-size:9px;background:var(--g1);color:var(--g4);padding:1px 6px;border-radius:8px;margin-left:5px">STAGE: ${r.stage}</span>`;
        return `
        <div style="border-top:1px solid var(--g1);padding:10px 13px">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;margin-bottom:6px">
            <div style="flex:1">
              <div style="font-size:13px;font-weight:700;display:flex;align-items:center;flex-wrap:wrap">
                ${typeIcon[r.type]||'🐛'} ${esc(r.pest)}${stageTag}
              </div>
              <div style="font-size:10px;color:var(--g4);margin-top:2px">${esc(r.seasonal)}</div>
            </div>
            <div style="padding:4px 10px;border-radius:12px;font-size:11px;font-weight:700;margin-left:8px;flex-shrink:0;${`background:${rc.bg};color:${rc.col}`}">${r.risk}</div>
          </div>
          ${r.risk !== 'LOW' ? `
          <div style="font-size:11px;background:${rc.bg};border-radius:8px;padding:8px 10px;margin-bottom:6px;color:${rc.col};line-height:1.6;border:1px solid ${rc.border}">
            <b>Weather trigger:</b> ${esc(r.weatherNote)}<br>
            <b>Symptoms:</b> ${esc(r.symptom)}<br>
            <b>Threshold:</b> ${esc(r.threshold)}
          </div>
          <div style="font-size:11px;background:#fff;border:1px solid var(--g2);border-radius:8px;padding:8px 10px;line-height:1.6;color:var(--g7)">
            <b>Action:</b> ${esc(r.action)}<br>
            <span style="color:var(--g4)">${afmCurrencyLabel()==='PKR'?`Estimated cost: ${fmtRs(r.costAc)}/ac`:'Cost varies by local supplier'} · ${esc(fieldNames)}</span>
          </div>
          ` : `
          <div style="font-size:11px;color:var(--g4);line-height:1.5">${esc(r.weatherNote)} — Monitor every 7 days.</div>
          `}
        </div>`;
      }).join('')}
    </div>`;
  });

  pestList.innerHTML = html || '<div style="padding:10px 0;font-size:13px;color:var(--g4);text-align:center">No crop-specific pest data available.</div>';
}


// ================================================================
// ================================================================
// FEATURE 1: INPUT COST TRACKING PER CROP CYCLE
// ================================================================
// Tracks all input costs (seed, fertilizer, spray, labor, machinery)
// tagged per cycle with category breakdown and per-acre metrics
// ================================================================

let _editCostLogId = null;

function renderCycleCostLog() {
  const el = document.getElementById('ccl-list');
  const sumEl = document.getElementById('ccl-summary');
  if(!el) return;

  const cycleId = document.getElementById('ccl-cycle-sel')?.value || 'all';
  const logs = getLedgerCycleCostRows(cycleId);

  // Summary
  if(sumEl) {
    const totalCost = logs.reduce((s,l) => s+l.amount, 0);
    const catTotals = {};
    logs.forEach(l => { catTotals[l.category] = (catTotals[l.category]||0) + l.amount; });
    const cycle = cycleId !== 'all' ? S.cycles.find(c=>c.id===cycleId) : null;
    const totalAcres = cycle ? cycle.fields.reduce((s,fn)=>{const f=getField(fn);return s+(f?f.acres:0);},0) : 0;
    const catColors = {Seed:'#6a1b9a',Fertilizer:'#2e7d32',Spray:'#1565c0',Labor:'#880e4f',Machinery:'#3949ab',Irrigation:'#006064',Transport:'#e65100',Other:'var(--g4)'};
    const catList = Object.entries(catTotals).sort((a,b)=>b[1]-a[1]);
    sumEl.innerHTML = `
      <div style="background:var(--gp);border-radius:12px;padding:12px 14px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div><div style="font-size:13px;font-weight:700;color:var(--gd)">Total Input Cost</div><div style="font-size:10px;color:var(--g4);margin-top:2px">Calculated from ledger + entries</div></div>
          <div style="font-size:18px;font-weight:700;color:var(--rd)">${fmtRs(totalCost)}</div>
        </div>
        ${totalAcres>0?`<div style="font-size:11px;color:var(--g4);margin-bottom:8px">${fmtRs(Math.round(totalCost/totalAcres))}/acre · ${totalAcres.toFixed(2)} acres</div>`:''}
        ${catList.map(([cat,amt])=>{
          const pct = totalCost>0?Math.round(amt/totalCost*100):0;
          const col = catColors[cat]||'var(--g4)';
          return `<div style="margin-bottom:5px">
            <div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:2px">
              <span style="color:${col};font-weight:600">${cat}</span>
              <span style="color:var(--g7);font-weight:700">${fmtRs(amt)} <span style="color:var(--g4);font-weight:400">(${pct}%)</span></span>
            </div>
            <div style="height:5px;background:var(--g2);border-radius:3px;overflow:hidden">
              <div style="height:100%;background:${col};width:${pct}%;border-radius:3px;opacity:.8"></div>
            </div>
          </div>`;
        }).join('')}
      </div>`;
  }

  if(!logs.length) {
    el.innerHTML = '<div style="text-align:center;padding:32px 16px;color:var(--g4)"><div style="font-size:36px">📋</div><div style="font-size:13px;margin-top:8px">No ledger input costs yet.<br>Tap + and choose Seed, Fertilizer, Spray, Irrigation, Labor or Expense.</div></div>';
    return;
  }

  const catColors2 = {Seed:'background:#f3e5f5;color:#6a1b9a',Fertilizer:'background:#e8f5e9;color:#2e7d32',Spray:'background:#e3f2fd;color:#1565c0',Labor:'background:#fce4ec;color:#880e4f',Machinery:'background:#e8eaf6;color:#3949ab',Irrigation:'background:#e0f7fa;color:#006064',Transport:'background:#fff3e0;color:#e65100',Other:'background:var(--g1);color:var(--g7)'};

  el.innerHTML = logs.map(l => {
    const cycle = l.cycle;
    const catStyle = catColors2[l.category]||'background:var(--g1);color:var(--g7)';
    return `<div class="card-sm" style="margin-bottom:6px;border-left:3px solid var(--g2)">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:4px">
        <div style="flex:1">
          <div style="font-size:13px;font-weight:700">${esc(l.item)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:3px">
            <span style="font-size:10px;padding:2px 7px;border-radius:10px;${catStyle}">${l.category}</span>
            ${cycle?`<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--gp);color:var(--gm)">${cycle.emoji} ${esc(cycle.crop)}</span>`:''}
            <span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--bll);color:var(--bl)">ledger</span>
          </div>
        </div>
        <div style="text-align:right;flex-shrink:0;margin-left:8px">
          <div style="font-size:14px;font-weight:700;color:var(--rd)">${fmtRs(l.amount)}</div>
          <div style="font-size:10px;color:var(--g4)">${fmtDate(l.date)}</div>
        </div>
      </div>
      ${l.fields?`<div style="font-size:11px;color:var(--g4)">${esc(l.fields)}${l.crop?' - '+esc(l.crop):''}</div>`:''}
      ${l.note?`<div style="font-size:11px;color:var(--g4);font-style:italic">${esc(l.note)}</div>`:''}
      <div style="display:flex;gap:5px;margin-top:6px">
        <button class="edit-btn" onclick="editAct('${l.id}')">✏️ Edit Ledger</button>
        <button class="del-btn" onclick="deleteAct('${l.id}')">🗑</button>
      </div>
    </div>`;
  }).join('');
}

function openCycleCostModal(id) {
  toast('Use the main + Ledger Entry. Cycle costs are calculated from ledger entries.');
  openAddActivity(null);
  return;
  _editCostLogId = id||null;
  const l = id ? (S.cycleCostLog||[]).find(x=>x.id===id) : null;
  const cycleOpts = S.cycles.map(c=>`<option value="${c.id}" ${(l?.cycleId||S.cycles[0]?.id)===c.id?'selected':''}>${c.emoji} ${c.crop} (${c.fields.join('+')})</option>`).join('');
  const cats = ['Seed','Fertilizer','Spray','Labor','Machinery','Irrigation','Transport','Other'];
  document.getElementById('generic-modal-title').textContent = id?'Edit Cost Entry':'Log Input Cost';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="fg"><label class="fl">Crop Cycle</label><select class="fsel" id="cl-cycle">${cycleOpts}</select></div>
    <div class="fg"><label class="fl">Item / Description</label><input class="fi" id="cl-item" value="${l?.item||''}" placeholder="e.g. DAP Fertilizer, Imidacloprid 200SL"></div>
    <div class="frow">
      <div class="fg"><label class="fl">Category</label><select class="fsel" id="cl-cat">
        ${cats.map(c=>`<option ${(l?.category||'Fertilizer')===c?'selected':''}>${c}</option>`).join('')}
      </select></div>
      <div class="fg"><label class="fl">Total Amount (Rs)</label><input class="fi" type="number" id="cl-amount" value="${l?.amount||''}" placeholder="0"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Quantity</label><input class="fi" type="number" id="cl-qty" value="${l?.qty||''}" placeholder="e.g. 5"></div>
      <div class="fg"><label class="fl">Unit</label><input class="fi" id="cl-unit" value="${l?.unit||''}" placeholder="Bag / L / Kg"></div>
    </div>
    <div class="frow">
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="cl-date" value="${l?.date||todayStr()}"></div>
      <div class="fg"><label class="fl">Supplier</label><input class="fi" id="cl-supplier" value="${l?.supplier||''}" placeholder="Shop name"></div>
    </div>
    <div class="fg"><label class="fl">Note</label><input class="fi" id="cl-note" value="${l?.note||''}" placeholder="optional"></div>
    <button class="btn-p mt8" onclick="saveCycleCost()">💾 ${id?'Update':'Save'} Cost</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveCycleCost() {
  const item = document.getElementById('cl-item').value.trim();
  const amount = afmValidAmount(document.getElementById('cl-amount').value);
  if(!item||!amount) { toast('⚠️ Enter item and an amount above zero'); return; }
  const log = {
    id: _editCostLogId||uid(),
    cycleId: document.getElementById('cl-cycle').value,
    item, amount,
    category: document.getElementById('cl-cat').value,
    qty: parseFloat(document.getElementById('cl-qty').value)||null,
    unit: document.getElementById('cl-unit').value.trim(),
    date: document.getElementById('cl-date').value,
    supplier: document.getElementById('cl-supplier').value.trim(),
    note: document.getElementById('cl-note').value.trim(),
  };
  if(!S.cycleCostLog) S.cycleCostLog=[];
  if(_editCostLogId) S.cycleCostLog=S.cycleCostLog.map(x=>x.id===_editCostLogId?log:x);
  else S.cycleCostLog.push(log);
  save(); closeGenericModal(); renderCycleCostLog();
  toast(_editCostLogId?'✅ Updated':'✅ Cost logged'); _editCostLogId=null;
}

function deleteCycleCost(id) {
  if(!confirm('Delete this cost entry?')) return;
  S.cycleCostLog=(S.cycleCostLog||[]).filter(x=>x.id!==id);
  save(); renderCycleCostLog(); toast('Deleted');
}

function pushCostToLedger(id) {
  const l=(S.cycleCostLog||[]).find(x=>x.id===id); if(!l) return;
  const cycle=S.cycles.find(c=>c.id===l.cycleId);
  const actType = l.category==='Labor'?'Labor (Shared)':l.category==='Spray'?'Spray':l.category==='Fertilizer'?'Fertilizer':l.category==='Irrigation'?'Irrigation':l.category==='Seed'?'Seed':'Expense';
  const act={id:uid(),type:actType,fields:cycle?cycle.fields:[],crop:cycle?cycle.crop:'',amount:l.amount,unit:'money',isMoney:true,date:l.date,note:l.item+(l.note?' — '+l.note:''),ownerPct:50,partnerPct:50,laborPartnerOnly:false,laborOwnerOnly:false,paidBy:'owner'};
  S.activities.unshift(act);
  save(); closeGenericModal(); renderLedger(); renderDashIfActive();
  toast('✅ Pushed to Ledger — '+fmtRs(l.amount));
}

// ================================================================
// FEATURE 2: WEATHER-TRIGGERED ACTION LOG
// ================================================================
// Records field interventions triggered by specific weather events
// with weather condition snapshot, action taken, crop, and outcome
// ================================================================

let _editWxLogId = null;

const WX_TRIGGERS = [
  'Heat Stress (>40°C)','Rain before spray','High humidity — fungal risk',
  'Wind >20 km/h — spray aborted','Post-rain disease pressure','Dry spell — irrigation triggered',
  'Cold night — frost risk','Hail damage','Fog — bacterial risk','Storm damage',
  'UV extreme — shading needed','Monsoon onset','Custom trigger'
];
const WX_ACTION_TYPES = ['Spray applied','Spray postponed','Irrigation triggered','Irrigation skipped',
  'Fertilizer applied','Fertilizer postponed','Field inspected','Harvest advanced','Harvest delayed',
  'Crop cover applied','Drainage opened','Pest scouting','Field note','Other'];

function renderWxActionLog() {
  const el = document.getElementById('wx-action-list');
  const sumEl = document.getElementById('wx-action-summary');
  if(!el) return;

  const logs = getLedgerWeatherRows();

  if(sumEl) {
    const month = todayStr().slice(0,7);
    const thisMonth = logs.filter(l=>l.date.startsWith(month)).length;
    const postponed = logs.filter(l=>l.actionType.includes('postponed')||l.actionType.includes('skipped')).length;
    const applied = logs.filter(l=>l.actionType.includes('applied')||l.actionType.includes('triggered')).length;
    sumEl.innerHTML = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px">
      <div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--bl)">${thisMonth}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">This Month</div></div>
      <div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--gm)">${applied}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Applied</div></div>
      <div style="background:#fff;border-radius:10px;padding:9px 4px;text-align:center;border:1px solid var(--g2)"><div style="font-size:18px;font-weight:700;color:var(--am)">${postponed}</div><div style="font-size:9px;color:var(--g4);text-transform:uppercase;margin-top:1px">Postponed</div></div>
    </div>`;
  }

  if(!logs.length) {
    el.innerHTML='<div style="text-align:center;padding:32px 16px;color:var(--g4)"><div style="font-size:36px">⛅</div><div style="font-size:13px;margin-top:8px">No weather actions logged yet.<br>Tap + and add weather context to any field activity.</div></div>';
    return;
  }

  const actionColors = {
    'Spray applied':'background:#e3f2fd;color:#1565c0',
    'Spray postponed':'background:var(--al);color:#856404',
    'Irrigation triggered':'background:#e0f7fa;color:#006064',
    'Irrigation skipped':'background:var(--al);color:#856404',
    'Fertilizer applied':'background:#e8f5e9;color:#2e7d32',
    'Fertilizer postponed':'background:var(--al);color:#856404',
    'Harvest advanced':'background:#e8f5e9;color:#2e7d32',
    'Harvest delayed':'background:var(--rl);color:var(--rd)',
  };

  el.innerHTML = logs.map(l => {
    const aStyle = actionColors[l.actionType]||'background:var(--g1);color:var(--g7)';
    return `<div class="card-sm" style="margin-bottom:7px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:5px">
        <div style="flex:1">
          <div style="font-size:13px;font-weight:700">${esc(l.trigger)}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:3px">
            <span style="font-size:10px;padding:2px 7px;border-radius:10px;${aStyle}">${esc(l.actionType)}</span>
            ${l.crop?`<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--gp);color:var(--gm)">${esc(l.crop)}</span>`:''}
            ${l.fields?`<span style="font-size:10px;padding:2px 7px;border-radius:10px;background:var(--g1);color:var(--g4)">${esc(l.fields)}</span>`:''}
          </div>
        </div>
        <div style="font-size:11px;color:var(--g4);flex-shrink:0;margin-left:8px">${fmtDate(l.date)}</div>
      </div>
      ${l.conditions?`<div style="font-size:11px;background:#e3f2fd;color:#1565c0;border-radius:7px;padding:6px 9px;margin-bottom:5px;line-height:1.5">🌡️ ${esc(l.conditions)}</div>`:''}
      ${l.action?`<div style="font-size:12px;color:var(--g7);line-height:1.5"><b>Action:</b> ${esc(l.action)}</div>`:''}
      ${l.outcome?`<div style="font-size:11px;color:var(--g4);font-style:italic;margin-top:2px">${esc(l.outcome)}</div>`:''}
      ${l.cost?`<div style="font-size:11px;color:var(--rd);margin-top:2px">Cost: ${fmtRs(l.cost)}</div>`:''}
      <div style="display:flex;gap:5px;margin-top:6px">
        <button class="edit-btn" onclick="editAct('${l.id}')">✏️ Edit Ledger</button>
        <button class="del-btn" onclick="deleteAct('${l.id}')">🗑</button>
      </div>
    </div>`;
  }).join('');
}

function openWxActionModal(id) {
  toast('Use the main + Ledger Entry. Weather actions are stored on ledger entries.');
  openAddActivity('Weather Action');
  return;
  _editWxLogId = id||null;
  const l = id?(S.wxActionLog||[]).find(x=>x.id===id):null;
  const fieldOpts = S.fields.map(f=>`<option ${(l?.fields||'').includes(f.name)?'selected':''}>${esc(f.name)}</option>`).join('');
  const cropOpts = ['', ...S.crops.map(c=>c.name)].map(c=>`<option ${(l?.crop||'')===c?'selected':''}>${c}</option>`).join('');
  // Pre-fill weather from cache if available
  let wxPrefill = '';
  if(_wxCache && !id) {
    const c = _wxCache.current;
    wxPrefill = `${Math.round(c.temperature_2m)}°C, Humidity ${Math.round(c.relative_humidity_2m)}%, Wind ${Math.round(c.wind_speed_10m)} km/h, ${wxDecode(c.weather_code).label}`;
  }
  document.getElementById('generic-modal-title').textContent = id?'Edit Weather Action':'Log Weather-Triggered Action';
  document.getElementById('generic-modal-body').innerHTML = `
    <div class="frow">
      <div class="fg"><label class="fl">Date</label><input class="fi" type="date" id="wx-al-date" value="${l?.date||todayStr()}"></div>
      <div class="fg"><label class="fl">Crop</label><select class="fsel" id="wx-al-crop">${cropOpts}</select></div>
    </div>
    <div class="fg"><label class="fl">Weather Trigger</label><select class="fsel" id="wx-al-trigger">
      ${WX_TRIGGERS.map(t=>`<option ${(l?.trigger||WX_TRIGGERS[2])===t?'selected':''}>${t}</option>`).join('')}
    </select></div>
    <div class="fg"><label class="fl">Action Type</label><select class="fsel" id="wx-al-atype">
      ${WX_ACTION_TYPES.map(t=>`<option ${(l?.actionType||WX_ACTION_TYPES[0])===t?'selected':''}>${t}</option>`).join('')}
    </select></div>
    <div class="fg"><label class="fl">Fields Affected</label><input class="fi" id="wx-al-fields" value="${l?.fields||''}" placeholder="e.g. Bans Wala, Kotki" list="wx-field-list"><datalist id="wx-field-list">${fieldOpts}</datalist></div>
    <div class="fg"><label class="fl">Weather Conditions (snapshot)</label><input class="fi" id="wx-al-cond" value="${l?.conditions||wxPrefill}" placeholder="e.g. 38°C, 80% humidity, 5mm rain"></div>
    <div class="fg"><label class="fl">Action Description</label><textarea class="fi" id="wx-al-action" rows="2" style="resize:none" placeholder="What exactly was done / decided...">${l?.action||''}</textarea></div>
    <div class="frow">
      <div class="fg"><label class="fl">Cost (Rs)</label><input class="fi" type="number" id="wx-al-cost" value="${l?.cost||''}" placeholder="0 if none"></div>
      <div class="fg"><label class="fl">Outcome / Follow-up</label><input class="fi" id="wx-al-outcome" value="${l?.outcome||''}" placeholder="Result or next step"></div>
    </div>
    <button class="btn-p mt8" onclick="saveWxAction()">💾 ${id?'Update':'Save'} Log</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveWxAction() {
  const trigger = document.getElementById('wx-al-trigger').value;
  const actionType = document.getElementById('wx-al-atype').value;
  if(!trigger) { toast('⚠️ Select a trigger'); return; }
  const log = {
    id: _editWxLogId||uid(),
    date: document.getElementById('wx-al-date').value,
    trigger, actionType,
    crop: document.getElementById('wx-al-crop').value,
    fields: document.getElementById('wx-al-fields').value.trim(),
    conditions: document.getElementById('wx-al-cond').value.trim(),
    action: document.getElementById('wx-al-action').value.trim(),
    cost: parseFloat(document.getElementById('wx-al-cost').value)||0,
    outcome: document.getElementById('wx-al-outcome').value.trim(),
  };
  if(!S.wxActionLog) S.wxActionLog=[];
  if(_editWxLogId) S.wxActionLog=S.wxActionLog.map(x=>x.id===_editWxLogId?log:x);
  else S.wxActionLog.unshift(log);
  save(); closeGenericModal(); renderWxActionLog();
  toast(_editWxLogId?'✅ Updated':'✅ Weather action logged'); _editWxLogId=null;
}

function deleteWxAction(id) {
  if(!confirm('Delete this log entry?')) return;
  S.wxActionLog=(S.wxActionLog||[]).filter(x=>x.id!==id);
  save(); renderWxActionLog(); toast('Deleted');
}

// ================================================================
// FEATURE 3: CROP CALENDAR WITH PMD ALIGNMENT
// ================================================================
// Seasonal calendar aligned to Pakistan Meteorological Department
// Kharif / Rabi seasons, key climate events, and sowing windows
// ================================================================

const PMD_CALENDAR = [
  // KHARIF SEASON
  {month:'Apr', season:'Kharif', type:'climate', title:'Pre-Kharif Heat Onset', note:'Temperatures 35–42°C. Last Rabi harvest window. Prepare land for Kharif.', color:'#e65100'},
  {month:'Apr', season:'Kharif', type:'sowing', title:'Mung Bean Sowing', note:'Optimal: 15 Apr–15 May. Clay fields: Gamowala suits well. Avoid Dhori.', color:'#2e7d32'},
  {month:'Apr', season:'Kharif', type:'sowing', title:'Cotton (Narma) Sowing', note:'20 Apr–31 May. Hazari fertile fields preferred. Bt varieties recommended.', color:'#880e4f'},
  {month:'May', season:'Kharif', type:'climate', title:'Dry Hot Period', note:'PMD forecast: No significant rain. Irrigation critical. Apply mulch if possible.', color:'#e65100'},
  {month:'May', season:'Kharif', type:'sowing', title:'Rice Nursery Sowing', note:'Transplant in Jun–Jul. Prepare seedbed now. Hazari waterlogged fields.', color:'#1565c0'},
  {month:'Jun', season:'Kharif', type:'climate', title:'Pre-Monsoon Showers', note:'PMD: Isolated thunder squalls from South. First 20–40mm rains possible.', color:'#1976d2'},
  {month:'Jun', season:'Kharif', type:'sowing', title:'Rice Transplant Window', note:'1–30 Jun optimal for Kharif rice. 1121 Basmati: 15 Jun–5 Jul.', color:'#1565c0'},
  {month:'Jul', season:'Kharif', type:'climate', title:'Monsoon Onset — South Punjab', note:'PMD: Monsoon reaches Taunsa Sharif typically 1st–15th July. Avg 40–80mm/month.', color:'#1976d2'},
  {month:'Jul', season:'Kharif', type:'pest', title:'BPH & Stem Borer Peak', note:'Rice: Stem borer first generation. Cotton: CLCuV whitefly pressure. Scout weekly.', color:'#880e4f'},
  {month:'Aug', season:'Kharif', type:'climate', title:'Peak Monsoon', note:'PMD: Heaviest rains Aug. Flood risk in low-lying Hazari fields. Drainage critical.', color:'#1976d2'},
  {month:'Aug', season:'Kharif', type:'pest', title:'Cotton Bollworm Window', note:'Pink + American bollworm. 2nd gen rice stem borer. BPH surge in rice.', color:'#880e4f'},
  {month:'Aug', season:'Kharif', type:'harvest', title:'Mung Bean Harvest', note:'70-day crop sown Apr harvested by mid-Aug. Price sensitive — monitor Multan mandi.', color:'#33691e'},
  {month:'Sep', season:'Kharif', type:'climate', title:'Monsoon Withdrawal', note:'PMD: Monsoon withdraws from South Punjab mid-Sep. Humidity remains high.', color:'#1976d2'},
  {month:'Sep', season:'Kharif', type:'harvest', title:'Cotton Picking Begins', note:'First pick of early-sown cotton. 2nd and 3rd picks: Oct–Nov.', color:'#33691e'},
  {month:'Oct', season:'Rabi', type:'climate', title:'Rabi Season Onset', note:'Temperatures drop to 20–28°C. PMD: No monsoon rain. Ideal land prep window.', color:'#3949ab'},
  {month:'Oct', season:'Rabi', type:'sowing', title:'Canola / Rapeseed Sowing', note:'1–31 Oct ideal. Moderate salinity tolerance. Good rotation after Kharif mung.', color:'#6a1b9a'},
  {month:'Oct', season:'Rabi', type:'harvest', title:'Rice Harvest (1121 Basmati)', note:'Harvest Oct–Nov. Monitor golden discolouration. Avoid early harvest — price penalty.', color:'#33691e'},
  {month:'Nov', season:'Rabi', type:'sowing', title:'Wheat Sowing Window', note:'Optimal: 1–30 Nov. Akbar-2019 or Borlaug-2016. DAP 1 bag/ac at sowing.', color:'#3949ab'},
  {month:'Nov', season:'Rabi', type:'climate', title:'First Foggy Nights', note:'PMD: Fog settles in Nov. Yellow rust risk begins. Scout from Dec onward.', color:'#3949ab'},
  {month:'Dec', season:'Rabi', type:'climate', title:'Cold Season — Peak Fog', note:'Min temperatures 2–8°C. Dense fog slows growth. Wheat tillering phase.', color:'#3949ab'},
  {month:'Jan', season:'Rabi', type:'pest', title:'Yellow Rust Alert Window', note:'PMD: Cool humid fog = yellow rust optimal. Scout flag leaf weekly from Jan.', color:'#880e4f'},
  {month:'Jan', season:'Rabi', type:'climate', title:'Peak Cold', note:'Min <5°C possible. Wheat in tillering-jointing transition. Delay urea if frost expected.', color:'#3949ab'},
  {month:'Feb', season:'Rabi', type:'pest', title:'Aphid Pressure — Wheat', note:'Wheat aphids build from Feb. Also BYDV risk. Scout 10+ aphids/tiller threshold.', color:'#880e4f'},
  {month:'Feb', season:'Rabi', type:'climate', title:'Warming Begins', note:'PMD: Temps rise to 18–25°C. Wheat enters jointing. Urea top-dress timing.', color:'#3949ab'},
  {month:'Mar', season:'Rabi', type:'pest', title:'Rust & Karnal Bunt Risk', note:'March warm + humid = Karnal bunt risk. Heading spray with Propiconazole 25EC.', color:'#880e4f'},
  {month:'Mar', season:'Rabi', type:'harvest', title:'Canola Harvest', note:'Mar–Apr. Canola swathing 2 weeks before full maturity. Sell to local oil mills.', color:'#33691e'},
  {month:'Apr', season:'Rabi', type:'harvest', title:'Wheat Harvest', note:'10 Apr–10 May. Combine harvest. Sell immediately if storage limited.', color:'#33691e'},
];

function renderCropCalendar() {
  if(!S.cropCalendarEvents) S.cropCalendarEvents=[];
  const el = document.getElementById('cal-body');
  if(!el) return;

  const seasonFilter = document.getElementById('cal-season-filter')?.value||'all';
  const typeFilter = document.getElementById('cal-type-filter')?.value||'all';

  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const now = new Date();
  const curMonth = months[now.getMonth()];
  const typeIcon = {climate:'🌦️', sowing:'🌱', pest:'🐛', harvest:'🌾', custom:'📌'};
  const typeLabel = {climate:'Climate',sowing:'Sowing Window',pest:'Pest Alert',harvest:'Harvest',custom:'Custom'};
  const typeColors = {
    climate:'border-left:3px solid #1976d2;background:#e3f2fd',
    sowing:'border-left:3px solid #2e7d32;background:#e8f5e9',
    pest:'border-left:3px solid var(--rd);background:var(--rl)',
    harvest:'border-left:3px solid #33691e;background:#f1f8e9',
    custom:'border-left:3px solid var(--bl);background:var(--bll)',
  };

  const southPunjabProfile = typeof MARKET_INTEL !== 'undefined' && !!MARKET_INTEL.isSouthPunjabMarket?.();
  const profileNote = document.getElementById('cal-profile-note');
  if(profileNote) profileNote.textContent = southPunjabProfile
    ? 'PMD-aligned calendar for the South Punjab profile. Tap + Add Event to add custom field notes.'
    : 'Regional calendar is paused for this farm profile. Add custom events based on your local crop calendar.';

  // Merge only matching regional defaults with the farm's custom events.
  const allEvents = [
    ...(southPunjabProfile ? PMD_CALENDAR : []).filter(e => {
      if(seasonFilter!=='all'&&e.season!==seasonFilter) return false;
      if(typeFilter!=='all'&&e.type!==typeFilter) return false;
      return true;
    }).map(e=>({...e, source:'pmd'})),
    ...S.cropCalendarEvents.filter(e=>{
      if(typeFilter!=='all'&&e.type!==typeFilter) return false;
      return true;
    }).map(e=>({...e, source:'user'}))
  ];

  // Group by month
  const byMonth = {};
  allEvents.forEach(e=>{ if(!byMonth[e.month]) byMonth[e.month]=[]; byMonth[e.month].push(e); });

  // Sort months in calendar order, starting from current month
  const curIdx = months.indexOf(curMonth);
  const orderedMonths = [...months.slice(curIdx), ...months.slice(0,curIdx)].filter(m=>byMonth[m]);

  if(!orderedMonths.length) {
    el.innerHTML='<div style="text-align:center;padding:32px;color:var(--g4)"><div style="font-size:36px">📅</div><div style="font-size:13px;margin-top:8px">No events for this filter.</div></div>';
    return;
  }

  el.innerHTML = orderedMonths.map(month=>{
    const events = byMonth[month];
    const isCurrent = month===curMonth;
    return `<div style="margin-bottom:14px">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
        <div style="font-size:13px;font-weight:700;color:${isCurrent?'var(--bl)':'var(--g7)'}">${month}</div>
        ${isCurrent?'<span style="font-size:9px;font-weight:700;background:var(--bl);color:#fff;padding:2px 7px;border-radius:10px">NOW</span>':''}
      </div>
      ${events.map(e=>`
        <div style="border-radius:8px;padding:9px 11px;margin-bottom:5px;${typeColors[e.type]||typeColors.custom}">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:6px">
            <div style="flex:1">
              <div style="font-size:12px;font-weight:700">${typeIcon[e.type]||'📌'} ${esc(e.title)}</div>
              <div style="font-size:11px;color:var(--g4);margin-top:1px">${typeLabel[e.type]||'Note'} ${e.season?'· '+e.season:''}</div>
              <div style="font-size:11px;color:var(--g7);margin-top:3px;line-height:1.5">${esc(e.note)}</div>
            </div>
            ${e.source==='user'?`<div style="display:flex;gap:4px;flex-shrink:0">
              <button class="edit-btn" style="font-size:10px;padding:3px 7px" onclick="openCalEventModal('${e.id}')">Edit</button>
              <button class="del-btn" style="font-size:10px;padding:3px 7px" onclick="deleteCalEvent('${e.id}')">Del</button>
            </div>`:''}
          </div>
        </div>`).join('')}
    </div>`;
  }).join('');
}

function openCalEventModal(id) {
  const e = id?(S.cropCalendarEvents||[]).find(x=>x.id===id):null;
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  document.getElementById('generic-modal-title').textContent=id?'Edit Calendar Event':'Add Calendar Event';
  document.getElementById('generic-modal-body').innerHTML=`
    <div class="frow">
      <div class="fg"><label class="fl">Month</label><select class="fsel" id="ce-month">
        ${months.map(m=>`<option ${(e?.month||months[new Date().getMonth()])===m?'selected':''}>${m}</option>`).join('')}
      </select></div>
      <div class="fg"><label class="fl">Season</label><select class="fsel" id="ce-season">
        ${['Kharif','Rabi'].map(s=>`<option ${(e?.season||'Kharif')===s?'selected':''}>${s}</option>`).join('')}
      </select></div>
    </div>
    <div class="fg"><label class="fl">Event Type</label><select class="fsel" id="ce-type">
      ${['sowing','harvest','pest','climate','custom'].map(t=>`<option value="${t}" ${(e?.type||'custom')===t?'selected':''}>
        ${t==='sowing'?'🌱 Sowing Window':t==='harvest'?'🌾 Harvest':t==='pest'?'🐛 Pest Alert':t==='climate'?'🌦️ Climate Event':'📌 Custom'}
      </option>`).join('')}
    </select></div>
    <div class="fg"><label class="fl">Title</label><input class="fi" id="ce-title" value="${e?.title||''}" placeholder="e.g. Cotton sowing target"></div>
    <div class="fg"><label class="fl">Notes / Details</label><textarea class="fi" id="ce-note" rows="3" style="resize:none" placeholder="Action items, targets, reminders...">${e?.note||''}</textarea></div>
    <button class="btn-p mt8" onclick="saveCalEvent('${id||''}')">💾 ${id?'Update':'Add'} Event</button>
    <button class="btn-s" onclick="closeGenericModal()">Cancel</button>`;
  document.getElementById('generic-modal').classList.remove('hidden');
}

function saveCalEvent(id) {
  const title=document.getElementById('ce-title').value.trim();
  if(!title){toast('⚠️ Enter title');return;}
  const ev={id:id||uid(),month:document.getElementById('ce-month').value,season:document.getElementById('ce-season').value,type:document.getElementById('ce-type').value,title,note:document.getElementById('ce-note').value.trim()};
  if(!S.cropCalendarEvents) S.cropCalendarEvents=[];
  if(id) S.cropCalendarEvents=S.cropCalendarEvents.map(x=>x.id===id?ev:x);
  else S.cropCalendarEvents.push(ev);
  save(); closeGenericModal(); renderCropCalendar(); toast(id?'✅ Updated':'✅ Event added');
}

function deleteCalEvent(id) {
  if(!confirm('Remove this event?')) return;
  S.cropCalendarEvents=(S.cropCalendarEvents||[]).filter(x=>x.id!==id);
  save(); renderCropCalendar(); toast('Deleted');
}

// ================================================================
// FARM INTELLIGENCE V2 - SUPPORTED CROP LOCK + FIELD OBSERVATIONS
// Additive migration layer. Keeps old records, but new planning and
// intelligence are limited to the nine supported South Punjab crops.
// ================================================================
const AFM_SUPPORTED_CROPS = [
  {id:'crop-cotton', name:'Cotton', emoji:'🪴', season:'Kharif', days:165, notes:'South Punjab cotton belt crop'},
  {id:'crop-wheat', name:'Wheat', emoji:'🌾', season:'Rabi', days:130, notes:'Winter staple; terminal heat sensitive'},
  {id:'crop-rice', name:'Rice', emoji:'🍚', season:'Kharif', days:125, notes:'Canal/tubewell irrigation; drainage critical'},
  {id:'crop-maize', name:'Maize', emoji:'🌽', season:'Kharif', days:110, notes:'FAW and heat stress watch'},
  {id:'crop-sesame', name:'Sesame', emoji:'🌿', season:'Kharif', days:90, notes:'Waterlogging sensitive oilseed'},
  {id:'crop-mungbean', name:'Mung Bean', emoji:'🌿', season:'Kharif', days:70, notes:'Short-duration pulse; whitefly/MYMV watch'},
  {id:'crop-sunflower', name:'Sunflower', emoji:'🌻', season:'Kharif/Rabi', days:105, notes:'Oilseed rotation option'},
  {id:'crop-mustard-canola', name:'Mustard / Canola', emoji:'🌼', season:'Rabi', days:120, notes:'Oilseed rotation after mungbean'},
  {id:'crop-onion', name:'Onion', emoji:'🧅', season:'Rabi', days:125, notes:'High-value crop; thrips and humidity watch'},
];

const AFM_CROP_ALIASES = {
  'mungbean':'Mung Bean',
  'mung bean':'Mung Bean',
  'mung':'Mung Bean',
  'cotton':'Cotton',
  'cotton (narma)':'Cotton',
  'narma':'Cotton',
  'wheat':'Wheat',
  'rice':'Rice',
  'rice (basmati 1121)':'Rice',
  'maize':'Maize',
  'corn':'Maize',
  'sesame':'Sesame',
  'til':'Sesame',
  'sunflower':'Sunflower',
  'canola':'Mustard / Canola',
  'canola / rapeseed':'Mustard / Canola',
  'mustard':'Mustard / Canola',
  'mustard / canola':'Mustard / Canola',
  'rapeseed':'Mustard / Canola',
  'onion':'Onion',
  'onion / garlic':'Onion',
};

function afmCanonicalCrop(name) {
  const raw = (name || '').toString().trim();
  if(!raw) return '';
  return AFM_CROP_ALIASES[raw.toLowerCase()] || raw;
}

function afmIsSupportedCrop(name) {
  const canonical = afmCanonicalCrop(name);
  return AFM_SUPPORTED_CROPS.some(c => c.name === canonical);
}

function afmSupportedCropCatalog() {
  return AFM_SUPPORTED_CROPS.map(c => ({...c}));
}

function afmNormalizeSupportedCrops() {
  if(typeof S === 'undefined') return false;
  let changed = false;
  // Preserve every user crop and its ID. The intelligence catalog is a reference library,
  // never a replacement for the farm's master crop records.
  if(!Array.isArray(S.crops)) { S.crops = []; changed = true; }
  if(!S.crops.length && (typeof FARM_SETTINGS === 'undefined' || FARM_SETTINGS.get('agronomyRegion') !== 'other')) {
    AFM_SUPPORTED_CROPS.forEach(base => S.crops.push({...base, id:uid()}));
    changed = true;
  }
  if(!S.fieldObservations) { S.fieldObservations = []; changed = true; }
  if(changed) save();
  return changed;
}

function afmInstallCropDefaults() {
  if(typeof KHARIF_CROPS !== 'undefined') {
    KHARIF_CROPS.splice(0, KHARIF_CROPS.length,
      {name:'Mung Bean',emoji:'🌿',fit:'excellent',sow:'Mar 15-May 15',days:'65-70',yield:'6-10 Mnd/Ac',water:'3-4 irr',price:'Rs 7,500/Mnd',roi:'Rs 35-55k',note:'Good fit for clay Gamowala fields. Scout whitefly before any spray.'},
      {name:'Cotton',emoji:'🪴',fit:'excellent',sow:'Apr 20-May 31',days:'150-180',yield:'15-25 Mnd/Ac',water:'6-8 irr',price:'Rs 2,800/Mnd',roi:'Rs 25-45k',note:'Cotton belt crop. Whitefly, jassid and pink bollworm decisions must be scouting-led.'},
      {name:'Rice',emoji:'🍚',fit:'good',sow:'Jun 1-Jul 15',days:'120-130',yield:'18-25 Mnd/Ac',water:'Flood/alternate wetting',price:'Rs 3,200/Mnd',roi:'Rs 30-50k',note:'Best on water-retentive fields. Avoid salinity and watch monsoon drainage.'},
      {name:'Maize',emoji:'🌽',fit:'good',sow:'Feb-Mar / Jul-Aug',days:'100-115',yield:'45-65 Mnd/Ac',water:'5-7 irr',price:'Rs 1,900/Mnd',roi:'Rs 20-40k',note:'High heat demand but FAW scouting is mandatory from whorl stage.'},
      {name:'Sesame',emoji:'🌿',fit:'good',sow:'Jun-Jul',days:'85-95',yield:'5-8 Mnd/Ac',water:'2-3 light irr',price:'Rs 10,000/Mnd',roi:'Rs 30-55k',note:'Profitable low-input oilseed. Do not allow waterlogging after monsoon rain.'},
      {name:'Sunflower',emoji:'🌻',fit:'good',sow:'Feb-Mar / Jul-Aug',days:'95-110',yield:'12-18 Mnd/Ac',water:'4-5 irr',price:'Rs 1,800/Mnd',roi:'Rs 10-25k',note:'Useful rotation option; protect flowering and head fill moisture.'}
    );
  }
  if(typeof RABI_CROPS !== 'undefined') {
    RABI_CROPS.splice(0, RABI_CROPS.length,
      {name:'Wheat',emoji:'🌾',fit:'excellent',sow:'Nov 1-Nov 30',days:'120-140',yield:'25-35 Mnd/Ac',water:'4-5 irr',price:'Rs 3,900/Mnd',roi:'Rs 28-45k',note:'Core Rabi crop. Protect CRI irrigation and avoid terminal heat delays.'},
      {name:'Mustard / Canola',emoji:'🌼',fit:'good',sow:'Oct 1-Nov 10',days:'110-130',yield:'8-14 Mnd/Ac',water:'3-4 irr',price:'Rs 5,500/Mnd',roi:'Rs 20-35k',note:'Good oilseed rotation after mungbean. Aphid scouting at flowering is critical.'},
      {name:'Onion',emoji:'🧅',fit:'caution',sow:'Oct-Nov transplant',days:'120-150',yield:'60-100 Mnd/Ac',water:'6-8 irr',price:'Rs 400-1,200/Mnd',roi:'Variable',note:'High labour and price risk. Thrips pressure and humidity disease risk need field tracking.'}
    );
  }

  if(typeof PEST_DEFAULTS !== 'undefined') {
    PEST_DEFAULTS['Mungbean'] = PEST_DEFAULTS['Mung Bean'];
    PEST_DEFAULTS['Mustard / Canola'] = PEST_DEFAULTS['Canola'] || [];
    PEST_DEFAULTS['Maize'] = [
      {pest:'Fall Army Worm',stage:'Whorl (10-45d)',chemical:'Emamectin / Chlorantraniliprole',dose:'Label dose',price:1800},
      {pest:'Stem Borer',stage:'Vegetative',chemical:'Chlorantraniliprole',dose:'150ml/ac',price:1600},
      {pest:'Leaf Blight',stage:'Tasseling',chemical:'Mancozeb / Azoxystrobin',dose:'Label dose',price:700},
    ];
    PEST_DEFAULTS['Sesame'] = [
      {pest:'Phytophthora Stem Blight',stage:'Seedling',chemical:'Seed treatment + drainage',dose:'Preventive',price:350},
      {pest:'Gall Midge',stage:'Flowering',chemical:'Dimethoate / Chlorpyrifos',dose:'Label dose',price:700},
      {pest:'Whitefly',stage:'Vegetative',chemical:'Acetamiprid / Spiromesifen',dose:'Label dose',price:800},
    ];
    PEST_DEFAULTS['Onion'] = [
      {pest:'Thrips',stage:'Vegetative-Bulbing',chemical:'Spinosad / Abamectin rotation',dose:'Label dose',price:1600},
      {pest:'Purple Blotch',stage:'Bulbing',chemical:'Mancozeb / Tebuconazole',dose:'Label dose',price:800},
      {pest:'Downy Mildew',stage:'Cool humid periods',chemical:'Mancozeb preventive',dose:'Label dose',price:600},
    ];
  }

  if(typeof FERT_DEFAULTS !== 'undefined') {
    FERT_DEFAULTS['Mungbean'] = FERT_DEFAULTS['Mung Bean'];
    FERT_DEFAULTS['Mustard / Canola'] = FERT_DEFAULTS['Canola'] || [];
    FERT_DEFAULTS['Maize'] = [{stage:'Sowing',fert:'DAP',qty:'1 bag/ac',price:6200},{stage:'V5',fert:'Urea',qty:'1 bag/ac',price:5500},{stage:'Pre-tassel',fert:'Urea',qty:'0.75 bag/ac',price:4200}];
    FERT_DEFAULTS['Sesame'] = [{stage:'Sowing',fert:'DAP',qty:'0.75 bag/ac',price:4650},{stage:'Vegetative',fert:'Urea',qty:'0.5 bag/ac',price:2750},{stage:'Pre-flowering',fert:'Borax foliar',qty:'250g/ac',price:600}];
    FERT_DEFAULTS['Onion'] = [{stage:'Transplant',fert:'DAP',qty:'1 bag/ac',price:6200},{stage:'Establishment',fert:'Urea',qty:'0.5 bag/ac',price:2750},{stage:'Bulbing',fert:'SOP',qty:'0.5 bag/ac',price:3000}];
  }

  if(typeof IRR_DEFAULTS !== 'undefined') {
    IRR_DEFAULTS['Mungbean'] = IRR_DEFAULTS['Mung Bean'];
    IRR_DEFAULTS['Mustard / Canola'] = IRR_DEFAULTS['Canola'] || [{day:0,action:'Pre-sowing irrigation'},{day:25,action:'Rosette irrigation'},{day:55,action:'Flowering irrigation'},{day:80,action:'Pod fill irrigation'}];
    IRR_DEFAULTS['Maize'] = [{day:0,action:'Pre-sowing irrigation'},{day:12,action:'Emergence irrigation'},{day:35,action:'Knee-high irrigation'},{day:55,action:'Tasseling irrigation'},{day:75,action:'Grain fill irrigation'}];
    IRR_DEFAULTS['Sesame'] = [{day:0,action:'Light pre-sowing irrigation'},{day:18,action:'Establishment irrigation'},{day:40,action:'Flowering irrigation'},{day:62,action:'Capsule fill irrigation'}];
    IRR_DEFAULTS['Onion'] = [{day:0,action:'Transplant irrigation'},{day:8,action:'Establishment irrigation'},{day:25,action:'Vegetative irrigation'},{day:55,action:'Bulbing irrigation'},{day:85,action:'Bulb sizing irrigation'}];
  }

  if(typeof CROP_STAGE_TASKS !== 'undefined') {
    CROP_STAGE_TASKS['Mungbean'] = CROP_STAGE_TASKS['Mung Bean'];
    CROP_STAGE_TASKS['Mustard / Canola'] = CROP_STAGE_TASKS['Canola'] || [];
    CROP_STAGE_TASKS['Maize'] = [
      {daysFromSow:0,stage:'Sowing',title:'Seed sowing and basal fertilizer',cat:'Seed',assignTo:'Both'},
      {daysFromSow:12,stage:'Whorl',title:'Scout for fall army worm',cat:'Spray',assignTo:'Both'},
      {daysFromSow:20,stage:'Vegetative',title:'Urea split 1',cat:'Fertilizer',assignTo:'Both'},
      {daysFromSow:35,stage:'Vegetative',title:'Irrigation and weed check',cat:'Irrigation',assignTo:'Partner'},
      {daysFromSow:55,stage:'Tasseling',title:'Critical irrigation at tasseling',cat:'Irrigation',assignTo:'Partner'},
      {daysFromSow:105,stage:'Harvest',title:'Harvest and record yield',cat:'Harvest',assignTo:'Both'},
    ];
    CROP_STAGE_TASKS['Sesame'] = [
      {daysFromSow:0,stage:'Sowing',title:'Raised-bed sowing and seed treatment',cat:'Seed',assignTo:'Both'},
      {daysFromSow:15,stage:'Seedling',title:'Check drainage after rain',cat:'Irrigation',assignTo:'Partner'},
      {daysFromSow:25,stage:'Vegetative',title:'Scout whitefly and aphid',cat:'Spray',assignTo:'Both'},
      {daysFromSow:40,stage:'Flowering',title:'Boron foliar if needed',cat:'Fertilizer',assignTo:'Both'},
      {daysFromSow:55,stage:'Capsule',title:'Scout gall midge and capsule borer',cat:'Spray',assignTo:'Both'},
      {daysFromSow:90,stage:'Harvest',title:'Harvest before capsule shattering',cat:'Harvest',assignTo:'Both'},
    ];
    CROP_STAGE_TASKS['Onion'] = [
      {daysFromSow:0,stage:'Transplant',title:'Transplant and irrigate',cat:'Labor',assignTo:'Both'},
      {daysFromSow:15,stage:'Establishment',title:'Gap filling and first thrips scout',cat:'Labor',assignTo:'Both'},
      {daysFromSow:25,stage:'Vegetative',title:'Urea split 1',cat:'Fertilizer',assignTo:'Both'},
      {daysFromSow:45,stage:'Vegetative',title:'Scout thrips and purple blotch',cat:'Spray',assignTo:'Both'},
      {daysFromSow:70,stage:'Bulbing',title:'SOP and moisture monitoring',cat:'Fertilizer',assignTo:'Both'},
      {daysFromSow:110,stage:'Maturity',title:'Stop irrigation for curing',cat:'Irrigation',assignTo:'Partner'},
      {daysFromSow:125,stage:'Harvest',title:'Harvest, cure and grade bulbs',cat:'Harvest',assignTo:'Both'},
    ];
  }

  if(typeof PEST_CALENDAR !== 'undefined') {
    PEST_CALENDAR['Mungbean'] = PEST_CALENDAR['Mung Bean'];
    PEST_CALENDAR['Mustard / Canola'] = PEST_CALENDAR['Canola'];
    PEST_CALENDAR['Onion'] = [
      {pest:'Thrips',type:'insect',stageDays:[15,105],stage:'Vegetative -> Bulbing',weatherTrigger:c=>c.temp>24&&c.humid<70,weatherNote:'Warm dry wind and dusty leaves increase onion thrips pressure.',seasonal:'Nov-Apr, worst during dry warm spells.',symptom:'Silver streaks, curled tips, stunted bulbs.',action:'Scout first. If threshold exceeds, rotate Spinosad/Abamectin/Emamectin and avoid repeated MoA.',threshold:'5-10 thrips per leaf or visible silvering on 20% plants.',costAc:1600},
      {pest:'Purple Blotch',type:'fungal',stageDays:[45,120],stage:'Vegetative -> Maturity',weatherTrigger:c=>c.humid>72||c.rain7>10,weatherNote:'Humid/foggy nights and leaf wetness trigger Alternaria purple blotch.',seasonal:'Jan-Mar humid windows.',symptom:'Purple oval leaf spots with yellow margins; tips die back.',action:'Improve air flow, avoid late irrigation on foliage, use Mancozeb/Tebuconazole only when symptoms/risk justify.',threshold:'First lesions on 5% plants.',costAc:800},
      {pest:'Downy Mildew',type:'fungal',stageDays:[35,100],stage:'Vegetative -> Bulbing',weatherTrigger:c=>c.humid>82&&c.temp>10&&c.temp<24,weatherNote:'Cool humid fog creates downy mildew risk.',seasonal:'Dec-Feb fog periods.',symptom:'Pale patches, grey-violet growth, collapsing leaves.',action:'Preventive Mancozeb/Metalaxyl-mix during repeated fog only; avoid blind routine sprays.',threshold:'Symptoms on first patches plus continuing humidity.',costAc:900},
      {pest:'Cutworm',type:'insect',stageDays:[0,25],stage:'Transplant -> Establishment',weatherTrigger:c=>c.temp>16&&c.humid>55,weatherNote:'Larvae cut new transplants at soil level, especially after weedy fallow.',seasonal:'Early Rabi establishment.',symptom:'Cut seedlings lying on soil, larvae hiding near base.',action:'Evening scouting. Spot treat only affected patches.',threshold:'3% cut plants or active larvae in rows.',costAc:600},
    ];
  }
}

afmInstallCropDefaults();
afmNormalizeSupportedCrops();

window.AFM_SUPPORTED_CROPS = AFM_SUPPORTED_CROPS;
window.afmCanonicalCrop = afmCanonicalCrop;
window.afmIsSupportedCrop = afmIsSupportedCrop;
window.afmNormalizeSupportedCrops = afmNormalizeSupportedCrops;

const _afmResetToDefault = resetToDefault;
resetToDefault = function() {
  _afmResetToDefault();
  afmInstallCropDefaults();
  afmNormalizeSupportedCrops();
  renderDash();
  renderCycles();
};


// ================================================================
// AUDIT: record every delete on the farm-ledger side (Khata logs its own deletes)
// Wraps each delete function: snapshot the record, run the original (it may be cancelled
// at the confirm() prompt), and log only if the record is really gone afterwards.
// ================================================================
(function installDeleteAudit() {
  const MAP = {
    deleteAct:'activities', deleteSettlement:'settlements', deleteHarvestDist:'harvestDist', deleteHarvestLog:'harvestLogs',
    deleteSacHarvest:'harvestSacLogs', deleteCottonPicking:'cottonPickings', deleteCottonPickerPayment:'cottonPickerPayments',
    deleteCycle:'cycles', deleteField:'fields', deletePartner:'partners', deleteCrop:'crops', deleteInventoryItem:'inventory',
    deleteCycleCost:'cycleCostLog', deleteTubewell:'tubewells', deleteTwLog:'tubewellLogs'
  };
  Object.keys(MAP).forEach(fn => {
    const orig = window[fn];
    if(typeof orig !== 'function') return;
    window[fn] = function() {
      const id = arguments[0], key = MAP[fn];
      const before = (S[key] || []).find(r => r && r.id === id);
      const out = orig.apply(this, arguments);
      try {
        if(before && !(S[key] || []).some(r => r && r.id === id)) {
          recordAuditTrail(key, id, 'delete', before, null);
          save();
        }
      } catch(_) {}
      return out;
    };
  });
})();


// ================================================================
// ERROR LOG - uncaught errors are kept locally (last 50) so a failure can be diagnosed instead of vanishing
// ================================================================
(function installErrorLog() {
  const KEY = 'afm_error_log';
  let lastToast = 0;
  function push(kind, msg, where) {
    try {
      const log = JSON.parse(localStorage.getItem(KEY) || '[]');
      log.unshift({ at: new Date().toISOString(), kind, msg: String(msg).slice(0, 300), where: String(where || '').slice(0, 200) });
      localStorage.setItem(KEY, JSON.stringify(log.slice(0, 50)));
    } catch(_) {}
    if(Date.now() - lastToast > 15000) { lastToast = Date.now(); try { toast('⚠️ Something went wrong. Your data is safe - details saved in the error log.'); } catch(_) {} }
  }
  window.addEventListener('error', e => push('error', e.message, (e.filename || '').split('/').pop() + ':' + e.lineno));
  window.addEventListener('unhandledrejection', e => push('promise', (e.reason && e.reason.message) || e.reason, ''));
  window.afmErrorLogText = function() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]').map(r => `${r.at} [${r.kind}] ${r.msg} ${r.where}`).join('\n') || 'No errors recorded.'; }
    catch(_) { return 'Error log unreadable.'; }
  };
  window.afmCopyErrorLog = function() {
    const t = window.afmErrorLogText();
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(() => toast('Error log copied'), () => alert(t));
    else alert(t);
  };
})();
