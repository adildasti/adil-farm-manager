/* Villicus Farm Knowledge adapter.
   Runtime data is generated from knowledge/crop-intelligence-database/villicus-crop-knowledge.json.
   This is the one crop/enterprise catalog used by the advisor, calendar, tracker and planners. */
(function (global) {
  'use strict';
  const DATA = global.VILLICUS_KNOWLEDGE_DATA;
  if (!DATA || !Array.isArray(DATA.crops)) throw new Error('Villicus knowledge data is missing. Run npm run build.');

  const DISPLAY_NAMES = { mungbean: 'Mung Bean', eggplant: 'Brinjal', muskmelon: 'Melon' };
  const EMOJI = {
    wheat:'🌾', rice:'🍚', mungbean:'🫘', maize:'🌽', cotton:'🪴', canola:'🌼', mustard:'🌼', linseed:'🌱', sunflower:'🌻',
    onion:'🧅', cabbage:'🥬', cauliflower:'🥦', carrot:'🥕', beetroot:'🫜', lettuce:'🥗', 'chilli-pepper':'🌶️', turmeric:'🟡',
    eggplant:'🍆', cucumber:'🥒', muskmelon:'🍈', 'bitter-gourd':'🥒', pumpkin:'🎃', tomato:'🍅', mango:'🥭', citrus:'🍊',
    garlic:'🧄', sugarcane:'🎋', chickpea:'🫘', potato:'🥔', lucerne:'🌿', blackgram:'🫘', sesame:'🌱', sorghum:'🌾',
    'oilseed-unspecified':'🌼'
  };
  const CROP_BY_ID = new Map(DATA.crops.map(c => [String(c.id), c]));
  const REGION_BY_ID = new Map((DATA.regions || []).map(r => [r.id, r]));
  const GUIDE_BY_CROP = new Map();
  const GUIDE_BY_DOMAIN = new Map();
  (DATA.guides || []).forEach(g => {
    const map = g.scope_type === 'production_domain' ? GUIDE_BY_DOMAIN : GUIDE_BY_CROP;
    const key = g.scope_type === 'production_domain' ? g.domain_id : g.crop_id;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(g);
  });
  const SOURCES = new Map();
  (DATA.externalSources || []).forEach(s => SOURCES.set(s.id, Object.assign({kind:'web'}, s)));
  (DATA.sourceDocuments || []).forEach(s => SOURCES.set(s.source_id, Object.assign({kind:'local'}, s)));

  const NORMALIZE = v => String(v == null ? '' : v).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
  const CROP_INDEX = new Map();
  DATA.crops.forEach(c => {
    const name = DISPLAY_NAMES[c.id] || c.name;
    [c.id, `crop-${c.id}`, c.name, name, ...(c.aliases || []), ...((c.calendar_template && c.calendar_template.aliases) || [])]
      .forEach(alias => { const key = NORMALIZE(alias); if (key && !CROP_INDEX.has(key)) CROP_INDEX.set(key, c.id); });
  });
  [
    ['Mung','mungbean'], ['Moong','mungbean'], ['Mung Bean','mungbean'], ['Corn','maize'], ['Makai','maize'],
    ['Rapeseed','canola'], ['Flax','linseed'], ['AlsI','linseed'], ['Mirch','chilli-pepper'], ['Chili','chilli-pepper'],
    ['Kharbooza','muskmelon'], ['Baingan','eggplant'], ['Karela','bitter-gourd'], ['Chukandar','beetroot']
  ].forEach(([alias,id]) => { const key=NORMALIZE(alias); if(!CROP_INDEX.has(key)) CROP_INDEX.set(key,id); });

  const CROP_DISPLAY = {};
  const RAW_CROPS = {};
  DATA.crops.forEach(c => {
    const name = DISPLAY_NAMES[c.id] || c.name;
    const tpl = c.calendar_template || {};
    CROP_DISPLAY[c.id] = name;
    RAW_CROPS[c.id] = c;
    const engineStages = Array.isArray(tpl.engine_stages) ? tpl.engine_stages : [];
    const stages = Array.isArray(tpl.stages) ? tpl.stages : [];
    CROP_DISPLAY[c.id] = name;
  });

  const CROP_LIST = DATA.crops.map(c => {
    const tpl = c.calendar_template || {};
    return {
      id: `crop-${c.id}`, knowledgeId: c.id, name: DISPLAY_NAMES[c.id] || c.name,
      emoji: EMOJI[c.id] || '🌱', season: tpl.season || '',
      days: tpl.duration ? Math.round(((Number(tpl.duration.min) || 0) + (Number(tpl.duration.max) || 0)) / 2) || 0 : 0,
      scientific: c.scientific || '', type: c.type || '', aliases: c.aliases || [], coverage: c.coverage || '',
    };
  });
  const CROPS = {};
  DATA.crops.forEach(c => {
    const name = DISPLAY_NAMES[c.id] || c.name;
    const tpl = c.calendar_template || {};
    CROPS[name] = {
      id: c.id, knowledgeId: c.id, name, emoji: EMOJI[c.id] || '🌱', season: tpl.season || 'Season not classified',
      sources: tpl.source_codes || c.sources || [], sourceIds: tpl.source_ids || c.sources || [], match: [c.name, ...(c.aliases || [])],
      anchor: tpl.anchor || 'sowing', sowing: tpl.sowing || {}, soilNote: tpl.soil_note || '',
      varietyTable: tpl.variety_table || [], varietyNote: tpl.variety_note || '', npk: tpl.npk || null,
      npkDefault: tpl.npk_default || null, fertNote: tpl.fert_note || '', duration: tpl.duration || null,
      stages: tpl.stages || [], engineStages: tpl.engine_stages || [], tasks: tpl.tasks || [],
      irrigationProfiles: tpl.irrigation_profiles || [], harvest: tpl.harvest || {},
      noGo: tpl.no_go || [], stopWater: tpl.stop_water || '', calendarTemplate: tpl,
      databaseCrop: c, emojiOnly: EMOJI[c.id] || '🌱'
    };
  });

  const SOIL = { loamy:'Good loamy soil', clay:'Clay soil', unknown:'Soil texture not tested' };
  const MONTH_FOCUS = Object.fromEntries(Array.from({length:12}, (_,i) => [i+1, 'Review actual crop stages, field observations, locally valid guidance and current input/output prices.']));
  const EMPTY_LOCAL_RULES = [];
  const cropId = value => { const key=NORMALIZE(value); return CROP_INDEX.get(key) || ''; };
  const canonical = value => { const id=cropId(value); return id ? (DISPLAY_NAMES[id] || (CROP_BY_ID.get(id) || {}).name || '') : String(value == null ? '' : value).trim(); };
  const crop = value => { const id=cropId(value); return id ? CROP_BY_ID.get(id) || null : null; };
  const get = value => { const key=canonical(value); return CROPS[key] ? Object.assign({}, CROPS[key]) : null; };

  function settings() { try { return global.FARM_SETTINGS ? global.FARM_SETTINGS.get() : {}; } catch (_) { return {}; } }
  function regionContext(input) {
    const s = input || settings();
    const selected=String(s.knowledgeRegionId||'');
    const selectedRecord=REGION_BY_ID.get(selected);
    if(selectedRecord) return {id:selectedRecord.id,label:selectedRecord.name||selectedRecord.id,southPunjab:selectedRecord.id.startsWith('PK-PB-SP'),country:selectedRecord.country||'',status:selectedRecord.status||'reference_only',operationalAdvice:!!selectedRecord.operational_advice};
    if ((s.agronomyRegion || 'south-punjab') !== 'other') return {id:'PK-PB-SP', label:'South Punjab, Pakistan', southPunjab:true, country:'Pakistan'};
    const country = String(s.marketCountry || 'Other');
    const area = String(s.marketRegion || s.locationName || '').toLowerCase();
    if (country === 'Pakistan') {
      if (/south\s*punjab|taunsa|dera ghazi khan|d\.?\s*g\.?\s*khan|multan|rajanpur|layyah|bahawalpur/.test(area)) return {id:'PK-PB-SP',label:s.marketRegion || 'South Punjab, Pakistan',southPunjab:true,country};
      return {id:'PK',label:area || 'Pakistan',southPunjab:false,country};
    }
    if (country === 'India') return {id:/punjab/.test(area) ? 'IN-PB' : 'IN',label:area || country,southPunjab:false,country};
    const codes = {'United States':'US',Canada:'CA',Australia:'AU','United Arab Emirates':'AE','United Kingdom':'GB'};
    return {id:codes[country] || 'global',label:area || country,southPunjab:false,country};
  }
  function regionMatches(recordRegion, context) {
    const selected = typeof context === 'string' ? context : (context && context.id) || regionContext().id;
    if (!recordRegion || recordRegion === 'global') return true;
    if (recordRegion === selected) return true;
    let parent=REGION_BY_ID.get(selected)?.parent||'';
    while(parent) {
      if(parent===recordRegion) return true;
      parent=REGION_BY_ID.get(parent)?.parent||'';
    }
    return false;
  }
  function scheduleFor(value, context) {
    const c = crop(value), tpl = c && c.calendar_template;
    if (!tpl) return null;
    const ctx = context || regionContext();
    // A calendar belongs to the selected region only when its declared region matches
    // that region or one of its parents. South Punjab is the default, not a global gate.
    const local = !!regionMatches(tpl.region, ctx);
    return Object.assign({}, tpl, {locallyApplicable:local, displayOnly:!local});
  }
  function guidesForCrop(value) { const c=crop(value); return c ? (GUIDE_BY_CROP.get(c.id) || []).slice() : []; }
  function guidesForDomain(value) { return (GUIDE_BY_DOMAIN.get(String(value)) || []).slice(); }
  function chooseGuide(list, context) {
    if (!list || !list.length) return null;
    const ctx=context || regionContext();
    return list.slice().sort((a,b) => Number(regionMatches(b.region,ctx))-Number(regionMatches(a.region,ctx)))[0];
  }
  function guideForCrop(value, context) { return chooseGuide(guidesForCrop(value),context); }
  function guideForDomain(value, context) { return chooseGuide(guidesForDomain(value),context); }
  function getSources(ids) { return (ids || []).map(id => SOURCES.get(id)).filter(Boolean); }
  function getPlaybooks(context) {
    const ctx=context || {};
    const id=ctx.cropId || cropId(ctx.crop);
    const domain=ctx.domainId || '';
    return (DATA.playbooks || []).filter(p => {
      const direct = (p.crop_ids || []).includes(id) || (p.domain_ids || []).includes(domain);
      const generic = p.scope === 'cross_crop' || p.scope === 'all_crops' || (!(p.crop_ids || []).length && !(p.domain_ids || []).length);
      return (direct || generic) && regionMatches(p.region, ctx.region || regionContext());
    });
  }
  function getThresholds(value) {
    const id = typeof value === 'object' ? value.cropId || cropId(value.crop) : cropId(value);
    return (DATA.thresholds || []).filter(t => t.crop_id === id);
  }
  function getPractices(context) {
    const ctx=context || {}, id=ctx.cropId || cropId(ctx.crop), profile=ctx.soil || {};
    return (DATA.practiceCards || []).filter(p => {
      const cropFit = p.crop === '*' || p.crop === id;
      const regionFit = regionMatches(p.region, ctx.region || regionContext());
      const textureFit = !profile.texture || !(p.textures || []).length || p.textures.includes(profile.texture) || p.textures.includes('unknown');
      const constraints = new Set(profile.constraints || []);
      const constraintFit = !constraints.size || !(p.constraints || []).length || p.constraints.some(x => constraints.has(x) || x === 'unknown');
      return cropFit && regionFit && textureFit && constraintFit;
    });
  }
  function getEntries(context, today) {
    const ctx=context || {}, id=ctx.cropId || cropId(ctx.crop), date=today || (new Date()).toISOString().slice(0,10);
    return (DATA.entries || []).filter(e => e.status === 'active' && e.valid_from && e.valid_until && e.valid_from <= date && e.valid_until >= date
      && (!e.crop || e.crop === id) && regionMatches(e.region, ctx.region || regionContext()));
  }
  function getPriceKey(id) { return (DATA.priceKeys || []).find(x => x.id === id) || null; }
  function getCalendarRules() { return (DATA.calendarRules || []).slice(); }
  function getPriceKeys(guide) { return ((guide && guide.market_price_keys) || []).map(getPriceKey).filter(Boolean); }
  function sourceFor(id) { return SOURCES.get(id) || null; }
  function soilProfile(field) {
    if (!field) return {texture:'unknown',constraints:['unknown'],label:'No field selected'};
    const raw = [field.soilProfile,field.soilType,field.soil,field.soilTexture,field.salinityProfile].filter(Boolean).join(' ').toLowerCase();
    const texture = /clay/.test(raw) ? 'clay' : /loam/.test(raw) ? 'loamy' : 'unknown';
    const constraints=[];
    if (/salin|salt/.test(raw) || field.salinity === true || field.saline === true) constraints.push('salinity');
    if (/sodic|alkali/.test(raw) || field.sodicity === true) constraints.push('sodicity');
    if (/waterlog|poor drainage/.test(raw) || field.poorDrainage === true) constraints.push('poor_drainage');
    if (field.waterlogging === true) constraints.push('waterlogging');
    if (!constraints.length) constraints.push('unknown');
    return {texture,constraints,label:[texture !== 'unknown' ? texture : '',constraints.filter(x=>x!=='unknown').join(', ')].filter(Boolean).join(' · ') || 'Soil profile not recorded'};
  }
  function isCalendarLocal(value, context) { const tpl=scheduleFor(value,context); return !!(tpl && tpl.locallyApplicable); }
  function monthDay(dateStr) { return String(dateStr || '').slice(5,10); }
  function inWindow(mdStr, from, to) { return from <= to ? mdStr >= from && mdStr <= to : mdStr >= from || mdStr <= to; }
  function sowingStatus(value,dateStr,mode) {
    const c=get(value); if(!c) return null;
    const tpl=scheduleFor(value);
    const windows=(tpl && tpl.locallyApplicable && tpl.sowing[mode]) || [];
    const md=monthDay(dateStr);
    const hit=windows.filter(w=>inWindow(md,w.from,w.to));
    if(hit.length) return Object.assign({open:true},hit.find(w=>w.grade==='best') || hit[0]);
    return {open:false,windows,regionUnavailable:!tpl || !tpl.locallyApplicable,modeUnavailable:!!(tpl&&tpl.locallyApplicable&&!tpl.sowing[mode]),mode};
  }
  function nextWindow(value,dateStr,mode) {
    const tpl=scheduleFor(value); if(!tpl || !tpl.locallyApplicable) return null;
    const windows=tpl.sowing[mode] || [];
    if(!windows.length) return null;
    const y=new Date(dateStr+'T00:00:00').getFullYear(); let best=null;
    windows.forEach(w=>[y,y+1].forEach(yy=>{
      const start=new Date(`${yy}-${w.from}T00:00:00`),d=Math.ceil((start-new Date(dateStr+'T00:00:00'))/86400000);
      if(d>0&&(!best||d<best.inDays)) best={inDays:d,window:w};
    }));
    return best;
  }
  function fertilizerPlan(value,soil,variety) {
    const c=get(value); if(!c||!c.npk) return null;
    const tpl=scheduleFor(c.id);
    const evidence={status:tpl?.status||'reference_only',region:tpl?.region||'global',locallyApplicable:!!tpl?.locallyApplicable,requiresLocalReview:tpl?.status!=='active',sourceIds:tpl?.source_ids||[]};
    if(c.fixedFert) return {...evidence,fixed:c.fixedFert,note:c.fertNote};
    const table=c.npk; let v=table[soil]||table[c.npkDefault]||table[Object.keys(table)[0]]||null;
    if(variety&&table[variety])v=table[variety];
    if(!Array.isArray(v))return null;
    const bags=bagsFromNPK(v[0],v[1],v[2]);
    return {...evidence,npk:v,bags,note:c.fertNote||'',zinc:c.zinc||''};
  }
  function bagsFromNPK(n,p,k) {
    const dap=p/23,nFromDap=dap*9,urea=Math.max(0,(n-nFromDap)/23),sop=k/25,q=x=>Math.round(x*4)/4;
    return {dap:q(dap),urea:q(urea),sop:q(sop)};
  }
  function varietiesFor(value,dateStr) {
    const c=get(value); if(!c||!c.varietyTable)return [];
    const md=dateStr?monthDay(dateStr):null;
    return c.varietyTable.filter(v=>!v.sow||!md||inWindow(md,v.sow[0],v.sow[1])).slice();
  }
  function engineStagesFor(value) {
    const c=get(value); if(!c)return [];
    const tpl=scheduleFor(value);
    if(!tpl || !tpl.locallyApplicable)return [];
    if(tpl.engine_stages && tpl.engine_stages.length)return tpl.engine_stages.slice();
    return (tpl.stages || []).map(s=>({label:s.label,start:Number(s.from),end:Number(s.to),icon:'🌱',color:'var(--gm)'}));
  }
  function irrigationIntervalsFor(value) {
    const c=get(value),tpl=scheduleFor(value);
    if(!c || !tpl || !tpl.locallyApplicable || tpl.status !== 'active')return null;
    const result={};
    (tpl.irrigation_profiles || []).forEach(x=>{
      const stage=x.stage || x.label || x.name;
      const days=Number(x.every || x.interval || x.days);
      if(stage && days>0)result[stage]=days;
      else if(days>0)result.default=days;
    });
    return Object.keys(result).length ? result : null;
  }
  function fertilizerTimelineFor(value) {
    const c=get(value),tpl=scheduleFor(value);
    if(!c || !tpl || !tpl.locallyApplicable || tpl.status !== 'active')return [];
    return (tpl.tasks || []).filter(t=>t.kind==='fertilizer').map(t=>({day:Number(t.from)||0,item:t.title,category:'Fertilizer',critical:!!t.critical,detail:t.detail||'',sourceIds:tpl.source_ids||[]}));
  }
  let fullDataPromise=null;
  async function loadFullData() {
    if (!fullDataPromise) fullDataPromise = fetch(DATA.fullTextUrl,{cache:'force-cache'}).then(r=>{if(!r.ok)throw new Error('Knowledge source file could not be opened.');return r.json();});
    return fullDataPromise;
  }
  function searchRegionContext(regionId) {
    const record=REGION_BY_ID.get(String(regionId||''));
    if(!record) return regionContext();
    return {id:record.id,label:record.name||record.id,southPunjab:record.id.startsWith('PK-PB-SP'),country:record.country||'',status:record.status||'reference_only',operationalAdvice:!!record.operational_advice};
  }
  function searchRegionMatch(row, source, context) {
    const declared=[row.region_id,row.region,source?.region_id,source?.region].filter(Boolean);
    if(declared.length) return declared.some(value=>regionMatches(value,context));
    const geo=String(row.geography||row.geographic_scope||source?.geography||'').trim();
    if(!geo || context.id==='global') return {match:true,uncertain:!geo};
    const text=geo.toLowerCase();
    const countryMatches=[
      ['Pakistan',/pakistan|pakistani|\bpk\b/],['India',/india|indian/],['United States',/united states|\busa\b|\bus\b/],
      ['Canada',/canada|canadian/],['Australia',/australia|australian/],['United Kingdom',/united kingdom|\buk\b|britain|england/],
      ['United Arab Emirates',/united arab emirates|\buae\b/],['Bangladesh',/bangladesh/],['Sri Lanka',/sri lanka/]
    ].filter(([,re])=>re.test(text)).map(([country])=>country);
    const countryName=({PK:'Pakistan',IN:'India',US:'United States',CA:'Canada',AU:'Australia',GB:'United Kingdom',AE:'United Arab Emirates',BD:'Bangladesh',LK:'Sri Lanka'})[String(context.country||'').toUpperCase()]||context.country;
    if(countryName && countryMatches.length && !countryMatches.includes(countryName)) return {match:false,uncertain:false};
    if(context.id.startsWith('PK-PB-SP')) {
      if(/south\s*punjab|taunsa|dera ghazi khan|d\.?\s*g\.?\s*khan|multan|rajanpur|layyah|bahawalpur/.test(text)) return {match:true,uncertain:false};
      if(countryMatches.includes('Pakistan')) return {match:true,uncertain:false};
      return {match:true,uncertain:true};
    }
    if(context.id==='PK-PB' && /punjab/.test(text) && (!countryMatches.length||countryMatches.includes('Pakistan'))) return {match:true,uncertain:false};
    if(context.id==='IN-PB' && /punjab/.test(text) && (!countryMatches.length||countryMatches.includes('India'))) return {match:true,uncertain:false};
    if(countryName && countryMatches.length) return {match:true,uncertain:false};
    return {match:true,uncertain:true};
  }
  async function searchKnowledge(query,limit,scope) {
    const terms=NORMALIZE(query).split(' ').filter(Boolean);
    if (!terms.length) return [];
    const cropIds=new Set((scope?.cropIds||[]).map(String)), domainIds=new Set((scope?.domainIds||[]).map(String));
    const scoped=cropIds.size>0||domainIds.size>0;
    const region=searchRegionContext(scope?.regionId);
    const matchesScope=row=>{
      if(!scoped) return true;
      const crops=[...(row.related_crops||[]),...(row.crop_ids||[])].map(String);
      if(row.crop_id) crops.push(String(row.crop_id));
      const domains=[...(row.related_domains||[]),...(row.domain_ids||[])].map(String);
      if(row.domain_id) domains.push(String(row.domain_id));
      return crops.some(id=>cropIds.has(id))||domains.some(id=>domainIds.has(id));
    };
    const db=await loadFullData(), rows=[];
    (db.source_documents || []).forEach(doc=>{
      if(!matchesScope(doc)) return;
      const source=sourceFor(doc.source_id), regionResult=searchRegionMatch(doc,source,region);
      if(regionResult===false||regionResult?.match===false) return;
      const text=[doc.title,doc.summary,doc.content_text].filter(Boolean).join('\n'), hay=NORMALIZE(text);
      if (!terms.every(t=>hay.includes(t))) return;
      const lower=text.toLowerCase(), at=lower.indexOf(terms[0]), start=Math.max(0,at-110), excerpt=text.slice(start,start+260).replace(/\s+/g,' ').trim();
      rows.push({id:doc.source_id,title:doc.title,summary:doc.summary||'',excerpt,source,scopeNotice:regionResult?.uncertain?`Geographic scope is not tagged precisely for ${region.label}; verify before transferring this information.`:''});
    });
    (db.source_claims || []).forEach(claim=>{
      if(!matchesScope(claim)) return;
      const source=sourceFor(claim.source_id), regionResult=searchRegionMatch(claim,source,region);
      if(regionResult===false||regionResult?.match===false) return;
      const text=[claim.statement,claim.period,claim.geography].filter(Boolean).join(' '),hay=NORMALIZE(text);
      if (!terms.every(t=>hay.includes(t))) return;
      rows.push({id:claim.id,title:`Source claim · ${claim.status}`,summary:text,excerpt:text,source,scopeNotice:regionResult?.uncertain?`Geographic scope is not tagged precisely for ${region.label}; verify before transferring this information.`:''});
    });
    return rows.slice(0,Math.max(1,Number(limit)||20));
  }

  const API={
    DATA,CROPS,SOIL,MONTH_FOCUS,LOCAL_RULES:EMPTY_LOCAL_RULES,canonical,get,crop,getCropRecord:crop,cropId,cropCatalog:()=>CROP_LIST.map(x=>({...x})),
    getGuide:guideForCrop,getGuidesForCrop:guidesForCrop,getGuideForDomain:guideForDomain,getGuidesForDomain:guidesForDomain,
    getSources,sourceFor,getPlaybooks,getThresholds,getPractices,getEntries,getPriceKey,getPriceKeys,getCalendarRules,regionContext,regionMatches,soilProfile,
    scheduleFor,isCalendarLocal,engineStagesFor,irrigationIntervalsFor,fertilizerTimelineFor,sowingStatus,nextWindow,monthDay,inWindow,
    fertilizerPlan,bagsFromNPK,varietiesFor,searchKnowledge,loadFullData,
    md:monthDay,
  };
  global.FARM_KB=API;
})(typeof window !== 'undefined' ? window : globalThis);
