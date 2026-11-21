// ================================================================
// VILLICUS — market-intelligence.js  v2.0
// ================================================================
// PURPOSE:
//   Live commodity mandi prices (Rice/Wheat/Cotton/Mung) and input
//   cost reference (DAP, Urea, SOP, diesel, labour, tractor) for
//   South Punjab estimates and the farm's configurable market profile.
//
// ARCHITECTURE:
//   Mirrors engine.js / ai-intelligence.js IIFE pattern.
//   Exposes a single global: MARKET_INTEL
//
// DATA STRATEGY:
//   Primary:  Anthropic Claude API with web_search tool enabled.
//             Claude searches REAP, PASSCO, OGRA, NFDC, mandi feeds.
//   Fallback: localStorage cache from last successful fetch.
//   Offline:  Last-known values with age indicator. Never blank.
//
// STORAGE:
//   localStorage key: 'afm_market_v2'
//   Schema: { ts, source, confidence, commodities:{}, inputs:{} }
//
// UNITS (strict):
//   Commodity prices → Rs per 40kg maund
//   Fertiliser       → Rs per 50kg bag
//   Pesticide        → Rs per litre or Rs per kg
//   Diesel           → Rs per litre
//   Tractor hire     → Rs per hour
//   Labour           → Rs per day
//
// INTEGRATION SURFACE (called by other modules):
//   MARKET_INTEL.getPrice(id)         → { price, unit, trend, note } | null
//   MARKET_INTEL.getInput(id)         → { price, unit, note } | null
//   MARKET_INTEL.getMandiPrices()     → object keyed by crop name → Rs/maund
//   MARKET_INTEL.enrichActivityModal(type) → inject price hint into modal
//   MARKET_INTEL.enrichPlanRow(itemId)    → return ratePerUnit or null
//   MARKET_INTEL.renderDashStrip()    → compact strip for dashboard
//   MARKET_INTEL.renderFullPage()     → full market intelligence page
//   MARKET_INTEL.forceRefresh()       → bypass cache, fetch now
//
// DESIGN RULES:
//   • Pure display / reference layer — NEVER writes to S or ledger
//   • Ledger entries are immutable once saved; market data only shows
//     a hint BEFORE the user commits an entry
//   • Offline-first — last cached data always shown with age badge
//   • Falls back gracefully at every point — never throws to caller
// ================================================================

const MARKET_INTEL = (() => {

  // ── Storage & cache constants ──────────────────────────────────
  const STORAGE_KEY  = 'afm_market_v2';
  const CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours — input prices change slowly
  const API_URL      = 'https://api.anthropic.com/v1/messages';
  function marketSettings() { return typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {}; }
  function currencyLabel() { return String(marketSettings().currency || 'PKR').trim(); }
  function isPakistanMarket() { return (marketSettings().marketCountry || 'Pakistan') === 'Pakistan'; }
  function canUsePakistanFeeds() { return isPakistanMarket() && currencyLabel() === 'PKR'; }
  function marketArea() { const s=marketSettings(); return String(s.marketRegion || s.locationName || (s.agronomyRegion === 'south-punjab' ? 'South Punjab' : '')).trim(); }
  function marketProfileKey() { const s=marketSettings(); return [s.marketCountry||'Pakistan', marketArea(), currencyLabel()].join('|').toLowerCase(); }
  function isSouthPunjabMarket() {
    const area = marketArea().toLowerCase();
    return isPakistanMarket() && marketSettings().agronomyRegion !== 'other' && (!area || /south\s*punjab|taunsa|d\.?\s*g\.?\s*khan|layyah|multan|rajanpur|bahawalpur/.test(area));
  }

  // ── Commodity definitions ──────────────────────────────────────
  // id must match crop names used in app.js MANDI_DEFAULT where possible
  const COMMODITY_DEFS = [
    { id:'basmati_1509',  label:'Basmati 1509 (Paddy)',    emoji:'🌾', unit:'Rs/maund', cropKey:'Rice',     note:'South Punjab paddy market rate' },
    { id:'basmati_pb07',  label:'PB-07 Paddy',             emoji:'🌾', unit:'Rs/maund', cropKey:null,       note:'Your variety — premium over 1509' },
    { id:'wheat',         label:'Wheat',                   emoji:'🌿', unit:'Rs/maund', cropKey:'Wheat',    note:'PASSCO support or open market' },
    { id:'mung',          label:'Mung Bean (Moong)',        emoji:'🫘', unit:'Rs/maund', cropKey:'Mung Bean',note:'South Punjab mandi rate' },
    { id:'cotton',        label:'Cotton (Phutti)',          emoji:'🪴', unit:'Rs/maund', cropKey:'Cotton',   note:'South Punjab cotton market rate' },
    { id:'maize',         label:'Maize',                   emoji:'🌽', unit:'Rs/maund', cropKey:'Maize',    note:'Feed crop benchmark' },
  ];

  // ── Input definitions ─────────────────────────────────────────
  // planItemMatch: array of strings; if a plan item name includes any of these
  // (case-insensitive), this input price is used to suggest ratePerUnit
  const INPUT_DEFS = [
    {
      id:'dap', label:'DAP (Di-Ammonium Phosphate)', emoji:'🧪',
      unit:'Rs/50kg bag', category:'fertiliser',
      note:'Di-Ammonium Phosphate — most price-volatile input',
      planItemMatch:['dap','di-ammonium','diammonium'],
    },
    {
      id:'urea', label:'Urea', emoji:'🧪',
      unit:'Rs/50kg bag', category:'fertiliser',
      note:'EFERT/FFC Sona rate — subsidised or open market',
      planItemMatch:['urea'],
    },
    {
      id:'sop', label:'SOP (Sulphate of Potash)', emoji:'🧪',
      unit:'Rs/50kg bag', category:'fertiliser',
      note:'Imported — key for basmati quality',
      planItemMatch:['sop','sulphate of potash','potassium sulphate','potassium sulfate'],
    },
    {
      id:'np_16_20', label:'NP 16-20', emoji:'🧪',
      unit:'Rs/50kg bag', category:'fertiliser',
      note:'Cheaper phosphate option for basal application',
      planItemMatch:['np 16','np16','16-20','n-p'],
    },
    {
      id:'mop', label:'MOP (Muriate of Potash)', emoji:'🧪',
      unit:'Rs/50kg bag', category:'fertiliser',
      note:'MOP for potassium top-up',
      planItemMatch:['mop','muriate of potash','kcl'],
    },
    {
      id:'zinc_sulphate', label:'Zinc Sulphate', emoji:'🧪',
      unit:'Rs/kg', category:'micronutrient',
      note:'Clay soils often Zn-deficient',
      planItemMatch:['zinc','zinc sulphate','zinc sulfate','zn'],
    },
    {
      id:'boron', label:'Boron (Solubor/Boric)', emoji:'🧪',
      unit:'Rs/kg', category:'micronutrient',
      note:'Boron deficiency common in flood-irrigated paddy fields',
      planItemMatch:['boron','boric','solubor'],
    },
    {
      id:'nitrophos', label:'Nitrophos (26-26)', emoji:'🧪',
      unit:'Rs/50kg bag', category:'fertiliser',
      note:'Fatima NP — basal dose for wheat and rice',
      planItemMatch:['nitrophos','26-26','np 26'],
    },
    {
      id:'can', label:'CAN (Calcium Ammonium Nitrate)', emoji:'🧪',
      unit:'Rs/50kg bag', category:'fertiliser',
      note:'Secondary N source',
      planItemMatch:['can','calcium ammonium nitrate'],
    },
    {
      id:'vitavax', label:'Vitavax / Seed Treatment Fungicide', emoji:'🫙',
      unit:'Rs/kg', category:'pesticide',
      note:'Seed dressing — rice blast / wheat bunt control',
      planItemMatch:['vitavax','seed treatment','seed fungicide','carboxin'],
    },
    {
      id:'chlorpyrifos', label:'Chlorpyrifos 40% EC', emoji:'🫙',
      unit:'Rs/litre', category:'pesticide',
      note:'Most common broad-spectrum — BLB/stem borer benchmark',
      planItemMatch:['chlorpyrifos'],
    },
    {
      id:'imidacloprid', label:'Imidacloprid 200SL', emoji:'🫙',
      unit:'Rs/litre', category:'pesticide',
      note:'Standard systemic insecticide — whitefly/aphid',
      planItemMatch:['imidacloprid'],
    },
    {
      id:'lambda', label:'Lambda-cyhalothrin 2.5EC', emoji:'🫙',
      unit:'Rs/litre', category:'pesticide',
      note:'Broad-spectrum pyrethroid',
      planItemMatch:['lambda','lambda-cyhalothrin','lambda cyhalothrin'],
    },
    {
      id:'nominee', label:'Nominee Gold / Pretilachlor', emoji:'🫙',
      unit:'Rs/litre', category:'herbicide',
      note:'Rice weed control standard',
      planItemMatch:['nominee','pretilachlor'],
    },
    {
      id:'diesel', label:'Diesel (HSD)', emoji:'⛽',
      unit:'Rs/litre', category:'fuel',
      note:'OGRA ex-depot — tubewell and tractor basis',
      planItemMatch:[],
    },
    {
      id:'tractor_hour', label:'Tractor Hour (Local Hire)', emoji:'🚜',
      unit:'Rs/hour', category:'machinery',
      note:'Regional tillage and puddling estimate',
      planItemMatch:['ploughing','rotavation','tillage','puddling','tractor','chisel','deep plough'],
    },
    {
      id:'labour_day', label:'Daily Labour (Farm Hand)', emoji:'👷',
      unit:'Rs/day', category:'labour',
      note:'Regional estimate including seasonal fieldwork premium',
      planItemMatch:['labour','labor','hand harvest','picking','bagging','gap filling','weeding','transplant labor'],
    },
  ];

  // ── In-memory state ────────────────────────────────────────────
  let _cache          = null;  // { ts, source, confidence, commodities: Map, inputs: Map }
  let _refreshPromise = null;  // in-flight dedup — concurrent callers share one fetch

  // ── Storage helpers ────────────────────────────────────────────
  function _loadCache() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const stored = JSON.parse(raw);
      if (!stored.ts || !stored.commodities) return null;
      return {
        ts:           stored.ts,
        source:       stored.source      || 'cache',
        confidence:   stored.confidence  || 'low',
        profileKey:   stored.profileKey  || '',
        commodities:  new Map(Object.entries(stored.commodities  || {})),
        inputs:       new Map(Object.entries(stored.inputs       || {})),
        _kgCatalog:   stored._kgCatalog  || [],
        _kgCatalogTs: stored._kgCatalogTs || null,
        _pkrRate:     stored._pkrRate    || null,
      };
    } catch(e) {
      return null;
    }
  }

  function _saveCache(data) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        ts:           data.ts,
        source:       data.source,
        confidence:   data.confidence,
        profileKey:   data.profileKey || '',
        commodities:  Object.fromEntries(data.commodities),
        inputs:       Object.fromEntries(data.inputs),
        _kgCatalog:   data._kgCatalog   || [],
        _kgCatalogTs: data._kgCatalogTs || null,
        _pkrRate:     data._pkrRate     || null,
      }));
    } catch(e) {
      console.warn('[MARKET_INTEL] save failed:', e);
    }
  }

  // ── Age helpers ────────────────────────────────────────────────
  function _ageStr(ts) {
    if (!ts) return 'unknown age';
    const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    if (mins < 2)    return 'just now';
    if (mins < 60)   return `${mins}m ago`;
    if (mins < 1440) return `${Math.round(mins/60)}h ago`;
    return `${Math.round(mins/1440)}d ago`;
  }

  function _isStale(ts) {
    if (!ts) return true;
    return (Date.now() - new Date(ts).getTime()) > CACHE_TTL_MS;
  }

  // ── Build Claude prompt — adapts based on provider web search capability ────
  function _buildPrompt(hasWebSearch) {
    const today = new Date().toLocaleDateString('en-PK', {
      day:'numeric', month:'long', year:'numeric', timeZone:'Asia/Karachi'
    });

    const settings = marketSettings();
    const country = settings.marketCountry || 'Pakistan';
    const area = marketArea() || country;
    const currency = currencyLabel();
    const hasPakistanFeeds = country === 'Pakistan' && currency === 'PKR';
    const searchInstructions = hasWebSearch
      ? `Search current official commodity and agricultural market sources for ${area}, ${country}. Prefer local mandi, regulator, agricultural department, and dealer sources. Include the source and price date.`
      : `Use only information relevant to ${area}, ${country}. Do not reuse another region's prices. Use null when prices are not verifiable and mark confidence low for estimates.`;

    return `You are an agricultural market data assistant for ${country}. Today is ${today}.

The farm market area is ${area}. Report all numeric prices in ${currency} as quoted locally. Do not convert currencies or reuse South Punjab/Pakistan prices for another region.
${hasPakistanFeeds ? 'Pakistan-only price feeds may provide fertilizer and fuel references after this call; leave those as null when a local feed is used.' : 'No Pakistan-only price feeds apply to this market. Estimate local commodities only when supported by current sources; otherwise leave prices null.'}
Focus on crop prices and local input costs for this market.

${searchInstructions}

Respond ONLY with a single valid JSON object. No preamble. No explanation. No markdown code fences. Raw JSON only.

{
  "fetch_date": "${today}",
  "source_note": "brief description of main source(s) used",
  "confidence": "high|medium|low",
  "commodities": {
    "basmati_1509": { "price": NUMBER_OR_NULL, "unit": "${currency} per 40kg", "trend": "up|down|stable|unknown", "note": "market source / city" },
    "basmati_pb07": { "price": NUMBER_OR_NULL, "unit": "${currency} per 40kg", "trend": "up|down|stable|unknown", "note": "market source / city" },
    "basmati_1121": { "price": NUMBER_OR_NULL, "unit": "${currency} per 40kg", "trend": "up|down|stable|unknown", "note": "" },
    "wheat":        { "price": NUMBER_OR_NULL, "unit": "${currency} per 40kg", "trend": "up|down|stable|unknown", "note": "market or support price source" },
    "mung":         { "price": NUMBER_OR_NULL, "unit": "${currency} per 40kg", "trend": "up|down|stable|unknown", "note": "" },
    "cotton":       { "price": NUMBER_OR_NULL, "unit": "${currency} per 40kg", "trend": "up|down|stable|unknown", "note": "raw cotton or lint" },
    "maize":        { "price": NUMBER_OR_NULL, "unit": "${currency} per 40kg", "trend": "up|down|stable|unknown", "note": "" },
    "sesame":       { "price": NUMBER_OR_NULL, "unit": "${currency} per 40kg", "trend": "up|down|stable|unknown", "note": "" }
  },
  "inputs": {
    "dap":           { "price": null, "unit": "${currency} per 50kg bag",  "note": "local source" },
    "urea":          { "price": null, "unit": "${currency} per 50kg bag",  "note": "local source" },
    "sop":           { "price": null, "unit": "${currency} per 50kg bag",  "note": "local source" },
    "mop":           { "price": null, "unit": "${currency} per 50kg bag",  "note": "local source" },
    "nitrophos":     { "price": null, "unit": "${currency} per 50kg bag",  "note": "local source" },
    "can":           { "price": null, "unit": "${currency} per 50kg bag",  "note": "local source" },
    "np_16_20":      { "price": NUMBER_OR_NULL, "unit": "${currency} per 50kg bag",  "note": "" },
    "zinc_sulphate": { "price": NUMBER_OR_NULL, "unit": "${currency} per kg",        "note": "" },
    "chlorpyrifos":  { "price": NUMBER_OR_NULL, "unit": "${currency} per litre",     "note": "" },
    "imidacloprid":  { "price": NUMBER_OR_NULL, "unit": "${currency} per litre",     "note": "" },
    "lambda":        { "price": NUMBER_OR_NULL, "unit": "${currency} per litre",     "note": "" },
    "nominee":       { "price": NUMBER_OR_NULL, "unit": "${currency} per litre",     "note": "" },
    "vitavax":       { "price": NUMBER_OR_NULL, "unit": "${currency} per kg",        "note": "" },
    "diesel":        { "price": null,           "unit": "${currency} per litre",     "note": "local source" },
    "tractor_hour":  { "price": NUMBER_OR_NULL, "unit": "${currency} per hour",      "note": "" },
    "labour_day":    { "price": NUMBER_OR_NULL, "unit": "${currency} per day",       "note": "" },
    "transplant_day":{ "price": NUMBER_OR_NULL, "unit": "${currency} per day",       "note": "" }
  }
}

Rules:
- Leave dap/urea/sop/mop/nitrophos/can/diesel as null when local live feeds provide them
- Use ${currency} for all prices. Describe the actual unit and local market convention.
- Use null if you cannot verify — do NOT guess
- source_note: name the actual source used (REAP, mandi, news article, etc.)
- confidence: high = official/today, medium = reliable recent knowledge, low = older/estimated`;
  }

  // ── Universal AI caller — respects provider from FARM_SETTINGS ───
  // Anthropic: web_search tool for live prices.
  // Gemini: Google Search grounding tool for live prices.
  // Groq / DeepSeek / custom: knowledge-only (no web search tool).
  async function _callAI(apiKey) {
    const s        = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const provider = s.aiProvider || 'gemini'; // matches DEFAULTS in settings.js
    const apiUrl   = s.aiApiUrl   || '';
    const model    = s.aiModel    || '';

    // Resolve preset for URL / model / webSearch flag from settings.js AI_PROVIDERS
    const providerPreset = (typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.AI_PROVIDERS)
      ? FARM_SETTINGS.AI_PROVIDERS.find(p => p.id === provider)
      : null;
    const hasWebSearch = providerPreset?.webSearch ?? false;

    // ── Anthropic with web_search tool ────────────────────────────
    if (provider === 'anthropic') {
      const url = apiUrl || providerPreset?.url || 'https://api.anthropic.com/v1/messages';
      const mdl = model  || providerPreset?.model || 'claude-sonnet-4-20250514';
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
        body: JSON.stringify({
          model: mdl,
          max_tokens: 1400,
          tools: [{ type: 'web_search_20250305', name: 'web_search' }],
          messages: [{ role: 'user', content: _buildPrompt(true) }],
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        if (resp.status === 401) throw new Error('Invalid Anthropic key — check Settings');
        if (resp.status === 429) throw new Error('Rate limit — try again in a minute');
        throw new Error(err?.error?.message || 'Anthropic API error ' + resp.status);
      }
      const data = await resp.json();
      // With web_search: response has tool_use + tool_result + final text blocks.
      // Collect ALL text blocks, try last first (most likely to hold JSON), then all joined.
      const textBlocks = (data.content || []).filter(b => b.type === 'text');
      if (!textBlocks.length) throw new Error('No text response from Anthropic');
      const lastText = textBlocks[textBlocks.length - 1].text || '';
      const allText  = textBlocks.map(b => b.text || '').join('\n');
      try { return _extractJSON(lastText); } catch(e) {}
      return _extractJSON(allText);
    }

    // ── Gemini with Google Search grounding ───────────────────────
    if (provider === 'gemini') {
      const mdl     = model || providerPreset?.model || 'gemini-2.0-flash';
      const baseUrl = apiUrl || providerPreset?.url ||
        `https://generativelanguage.googleapis.com/v1beta/models/${mdl}:generateContent`;
      const url = baseUrl.includes('?') ? `${baseUrl}&key=${apiKey}` : `${baseUrl}?key=${apiKey}`;

      // Build request body — include Google Search grounding tool for live price capability
      const body = {
        contents: [{ parts: [{ text: _buildPrompt(true) }] }],
        generationConfig: { maxOutputTokens: 1400, temperature: 0.2 },
      };
      // Google Search grounding tool (Gemini 2.0+)
      body.tools = [{ googleSearch: {} }];

      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        if (resp.status === 400) throw new Error('Invalid Gemini key — check Settings');
        if (resp.status === 429) {
          // Rate limit: exponential backoff — try up to 3 more times before giving up
          const delays = [8000, 20000, 40000];
          for (const delay of delays) {
            await new Promise(r => setTimeout(r, delay));
            const retry = await fetch(url, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) });
            if (retry.ok) {
              const retryData = await retry.json();
              const retryParts = retryData.candidates?.[0]?.content?.parts || [];
              return _extractJSON(retryParts.map(p => p.text || '').join('\n'));
            }
            if (retry.status !== 429) {
              const retryErr = await retry.json().catch(() => ({}));
              throw new Error(retryErr?.error?.message || 'Gemini error ' + retry.status);
            }
          }
          throw new Error('Gemini rate limit — wait a minute and try again');
        }
        throw new Error(err?.error?.message || 'Gemini error ' + resp.status);
      }
      const data = await resp.json();
      // Join ALL text parts across all candidates
      const parts = data.candidates?.[0]?.content?.parts || [];
      const allText = parts.map(p => p.text || '').join('\n');
      return _extractJSON(allText);
    }

    // ── OpenAI-compatible (Groq, DeepSeek, custom) — knowledge-only ─
    const url = apiUrl || providerPreset?.url || '';
    const mdl = model  || providerPreset?.model || '';
    if (!url) throw new Error(`No endpoint URL for "${provider}" — configure in Settings`);

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
      body: JSON.stringify({
        model: mdl,
        max_tokens: 1400,
        temperature: 0.2,
        messages: [{ role: 'user', content: _buildPrompt(false) }], // no web search
      }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      if (resp.status === 401) throw new Error(`Invalid ${provider} key — check Settings`);
      if (resp.status === 429) throw new Error('Rate limit — try again in a minute');
      throw new Error(err?.error?.message || 'API error ' + resp.status);
    }
    const data = await resp.json();
    return _extractJSON(data.choices?.[0]?.message?.content || '');
  }

  // ── Extract and parse JSON from raw AI response text ──────────
  // Handles: markdown fences, preamble/postamble text, multi-block
  // Anthropic/Gemini responses where JSON may not be at the very end.
  function _extractJSON(rawText) {
    if (!rawText || !rawText.trim()) throw new Error('Empty response from AI');

    // Strip markdown fences
    const cleaned = rawText.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();

    // Strategy 1: find outermost { … } block and parse directly
    const jsonStart = cleaned.indexOf('{');
    const jsonEnd   = cleaned.lastIndexOf('}');
    if (jsonStart !== -1 && jsonEnd > jsonStart) {
      try {
        const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1));
        if (parsed.commodities) return parsed; // must have our key
      } catch(e) { /* fall through */ }

      // Strategy 2: scan every { and try to parse forward — catches JSON mid-paragraph
      let searchFrom = 0;
      while (true) {
        const s = cleaned.indexOf('{', searchFrom);
        if (s === -1) break;
        // Try increasingly shorter end positions to find valid JSON
        let e = cleaned.lastIndexOf('}');
        while (e > s) {
          try {
            const candidate = cleaned.slice(s, e + 1);
            const parsed = JSON.parse(candidate);
            if (parsed.commodities) return parsed;
          } catch(e2) { /* keep trying */ }
          e = cleaned.lastIndexOf('}', e - 1);
        }
        searchFrom = s + 1;
      }
    }

    throw new Error('No JSON found in AI response');
  }

  // ── Parse API response → internal Maps ────────────────────────
  function _parseResponse(data) {
    const commodities = new Map();
    const inputs      = new Map();

    for (const [id, obj] of Object.entries(data.commodities || {})) {
      if (obj) {
        commodities.set(id, {
          price: typeof obj.price === 'number' ? obj.price : null,
          unit:  obj.unit  || 'Rs/maund',
          trend: obj.trend || 'unknown',
          note:  obj.note  || '',
        });
      }
    }
    for (const [id, obj] of Object.entries(data.inputs || {})) {
      if (obj) {
        inputs.set(id, {
          price: typeof obj.price === 'number' ? obj.price : null,
          unit:  obj.unit  || '',
          note:  obj.note  || '',
        });
      }
    }

    return {
      ts:         new Date().toISOString(),
      source:     data.source_note  || 'Claude web search',
      confidence: data.confidence   || 'low',
      commodities,
      inputs,
    };
  }

  // ── Static fallback prices (estimates for DG Khan / Taunsa) ──────────────────
  // Shown when both AI call and cache fail — ensures UI is never blank.
  function _staticFallback() {
    if(!isSouthPunjabMarket() || currencyLabel() !== 'PKR') {
      return {ts:null,source:'No local market estimate is configured. Add a regional AI source or enter local prices.',confidence:'low',commodities:new Map(COMMODITY_DEFS.map(d=>[d.id,{price:null,note:'Set a local price for this market.'}])),inputs:new Map(INPUT_DEFS.map(d=>[d.id,{price:null,note:'Set a local price for this market.'}]))};
    }
    const commodities = new Map([
      ['basmati_1509', { price: 4800,  unit: 'Rs per 40kg maund', trend: 'unknown', note: 'Estimated — verify with local arthee' }],
      ['basmati_pb07', { price: 5100,  unit: 'Rs per 40kg maund', trend: 'unknown', note: 'Estimated — verify with local arthee' }],
      ['wheat',        { price: 3900,  unit: 'Rs per 40kg maund', trend: 'unknown', note: 'PASSCO support price estimate' }],
      ['mung',         { price: 7500,  unit: 'Rs per 40kg maund', trend: 'unknown', note: 'Estimated — verify locally' }],
      ['cotton',       { price: 8200,  unit: 'Rs per 40kg maund', trend: 'unknown', note: 'Estimated — verify locally' }],
      ['maize',        { price: 2400,  unit: 'Rs per 40kg maund', trend: 'unknown', note: 'Estimated — verify locally' }],
    ]);
    const inputs = new Map([
      ['dap',           { price: 9500,  unit: 'Rs per 50kg bag', note: 'Estimated DG Khan dealer price' }],
      ['urea',          { price: 3500,  unit: 'Rs per 50kg bag', note: 'EFERT/FFC Sona estimate' }],
      ['sop',           { price: 13000, unit: 'Rs per 50kg bag', note: 'Imported — estimated' }],
      ['np_16_20',      { price: 7200,  unit: 'Rs per 50kg bag', note: 'Estimated' }],
      ['mop',           { price: 8500,  unit: 'Rs per 50kg bag', note: 'Estimated' }],
      ['zinc_sulphate', { price: 650,   unit: 'Rs per kg',       note: 'Estimated' }],
      ['chlorpyrifos',  { price: 1400,  unit: 'Rs per litre',    note: 'Estimated' }],
      ['imidacloprid',  { price: 1800,  unit: 'Rs per litre',    note: 'Estimated' }],
      ['lambda',        { price: 1200,  unit: 'Rs per litre',    note: 'Estimated' }],
      ['nominee',       { price: 2200,  unit: 'Rs per litre',    note: 'Estimated' }],
      ['diesel',        { price: 418,    unit: 'Rs per litre',    note: 'OGRA HSD May 2026 est.' }],
      ['tractor_hour',  { price: 2500,  unit: 'Rs per hour',     note: 'Taunsa/Layyah estimate' }],
      ['labour_day',    { price: 1200,  unit: 'Rs per day',      note: 'Taunsa farm hand estimate' }],
    ]);
    return {
      ts:         null, // null ts = no age shown
      source:     'Static estimates — AI fetch failed. Tap Refresh to retry.',
      confidence: 'low',
      commodities,
      inputs,
    };
  }

  // ── Refresh (fetch if stale) ──────────────────────────────────
  // ================================================================
  // LIVE PRICE ENGINE
  // Sources (tried in order, best available wins):
  //   1. PSO Pakistan  — official HSD/Super petrol price (psopk.com)
  //   2. Shell Pakistan — cross-check fuel price (shell.com.pk)
  //   3. kissanghar.pk  — Pakistan agri input prices (DAP, Urea, MOP, SOP etc.)
  //   4. open.er-api.com — live USD/PKR (free, no key)
  //   5. World Bank Pink Sheet — DAP/Urea international USD/MT (fallback)
  //   6. OGRA page — diesel fallback
  //   7. PASSCO wheat MSP — govt floor price
  //
  // Proxy: corsproxy.io (no allowlist, works from browser, CORS-safe)
  //        fallback: api.allorigins.win
  // Diesel: PSO/Shell price + 2% for remote area (Taunsa/Nutkani belt)
  // ================================================================

  const CORS_PROXIES = [
    url => `https://corsproxy.io/?${encodeURIComponent(url)}`,
    url => `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`,
    url => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
  ];

  // Try multiple proxies, return {text, proxied} on first success
  async function _proxyFetch(url, timeoutMs = 7000) {
    const T = ms => new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms));
    for (const proxyFn of CORS_PROXIES) {
      try {
        const proxyUrl = proxyFn(url);
        const resp = await Promise.race([fetch(proxyUrl, { cache: 'no-store' }), T(timeoutMs)]);
        if (!resp.ok) continue;
        const raw = await resp.text();
        // allorigins wraps in JSON {contents:...}
        if (raw.startsWith('{') && raw.includes('"contents"')) {
          try { return { text: JSON.parse(raw).contents || '', ok: true }; } catch(e) {}
        }
        if (raw && !raw.includes('Host not in allowlist') && raw.length > 200) {
          return { text: raw, ok: true };
        }
      } catch(e) { /* try next proxy */ }
    }
    return { text: '', ok: false };
  }

  async function _fetchLivePrices() {
    const live = {};
    if(!canUsePakistanFeeds()) return live;
    const today = todayStr();
    const T = ms => new Promise((_, r) => setTimeout(() => r(new Error('to')), ms));

    // ── 1. USD/PKR live rate (open.er-api — free, no key) ─────────
    let pkrRate = 278;
    try {
      const fxResp = await Promise.race([fetch('https://open.er-api.com/v6/latest/USD', { cache:'no-store' }), T(5000)]);
      if (fxResp.ok) {
        const fx = await fxResp.json();
        if (fx.rates?.PKR > 100) { pkrRate = fx.rates.PKR; live._pkrRate = pkrRate; }
      }
    } catch(e) {}

    // ── 2. Fuel prices — OGRA-notified HSD & Petrol ───────────────
    // PSO/Shell/OGRA websites are JavaScript-rendered (SPA) and return
    // empty HTML through CORS proxies. Instead we use static-content
    // sites that publish the official OGRA price as plain text.
    // Sources tried in order:
    //   a) pakistanpetrolprices.com  — structured table, easy to parse
    //   b) pakwheels.com/petroleum-prices-in-pakistan — plain text
    //   c) mashriqtv.pk/en/petrol-price-in-pakistan-today/ — plain text
    //   d) hardcoded verified fallback (updated with each code revision)
    let fuelFetched = false;
    const FUEL_RE_HSD     = /(?:HSD|[Hh]igh[\s-][Ss]peed\s+[Dd]iesel|[Dd]iesel\s+(?:HSD|price|rate|:))[^0-9]{0,100}((?:[23456][0-9]{2})(?:\.[0-9]{1,2})?)/;
    const FUEL_RE_PETROL  = /(?:[Pp]etrol|MS[\s-]92|Super|HOBC|[Pp]etroleum)[^0-9]{0,80}((?:[23456][0-9]{2})(?:\.[0-9]{1,2})?)/;
    const _parseFuel = (html, label) => {
      if (!html || html.length < 200) return false;
      const hM = html.match(FUEL_RE_HSD);
      const pM = html.match(FUEL_RE_PETROL);
      let got = false;
      if (hM) {
        const p = parseFloat(hM[1]);
        if (p > 150 && p < 1000) {
          live.diesel = { price: Math.round(p * 1.02 * 100)/100, basePrice: p, unit: 'Rs/litre', source: `${label} (+2% remote area)`, date: today };
          got = true;
        }
      }
      if (pM) {
        const p = parseFloat(pM[1]);
        if (p > 150 && p < 1000) {
          live.petrol = { price: Math.round(p * 1.02 * 100)/100, basePrice: p, unit: 'Rs/litre', source: `${label} (+2% remote area)`, date: today };
        }
      }
      return got;
    };

    // Source a: pakistanpetrolprices.com — clean structured page
    if (!fuelFetched) {
      try {
        const { text, ok } = await _proxyFetch('https://pakistanpetrolprices.com/', 9000);
        if (ok) fuelFetched = _parseFuel(text, 'OGRA (pakistanpetrolprices.com)');
      } catch(e) {}
    }

    // Source b: pakwheels fuel price page
    if (!fuelFetched) {
      try {
        const { text, ok } = await _proxyFetch('https://www.pakwheels.com/petroleum-prices-in-pakistan', 9000);
        if (ok) fuelFetched = _parseFuel(text, 'OGRA (pakwheels.com)');
      } catch(e) {}
    }

    // Source c: mashriqtv
    if (!fuelFetched) {
      try {
        const { text, ok } = await _proxyFetch('https://mashriqtv.pk/en/petrol-price-in-pakistan-today/', 9000);
        if (ok) fuelFetched = _parseFuel(text, 'OGRA (mashriqtv.pk)');
      } catch(e) {}
    }

    // Source d: hardcoded verified fallback — update whenever OGRA revises (fortnightly)
    // Last verified: May 16, 2026 — HSD Rs. 409.58/L, Petrol Rs. 409.78/L
    if (!fuelFetched) {
      live.diesel = { price: Math.round(409.58 * 1.02 * 100)/100, basePrice: 409.58, unit: 'Rs/litre', source: 'OGRA May 16 2026 (hardcoded — refresh to update)', date: '2026-05-16' };
      live.petrol = { price: Math.round(409.78 * 1.02 * 100)/100, basePrice: 409.78, unit: 'Rs/litre', source: 'OGRA May 16 2026 (hardcoded — refresh to update)', date: '2026-05-16' };
    }

    // ── 5. kissanghar.pk — Full product catalog (all 4 categories) ─────────
    // Fetches EVERY product from Fertilizers, Pesticides, Seeds, Hybrid Seeds.
    // Extracts: product name, price (sale price), packaging/size, generic name /
    // formulation (active ingredient), and company/brand name.
    // Full catalog is stored in live._kgCatalog[] for the UI to display.
    // Key prices (DAP, Urea, etc.) are also extracted into live.* for the summary panel.

    // ── Product page HTML parser ──────────────────────────────────────────────────
    // kissanghar.pk product card structure (observed July 2025):
    //   <div class="product-card"> or <article class="...product...">
    //     <a href="/products/slug">Product Name</a>
    //     <span class="brand">Company Name</span>          ← or data-brand attr
    //     <span class="category-badge">Generic/Type</span> ← subcategory text
    //     <span class="sale-price">Rs. 11,935.00</span>    ← sale price
    //     <span class="original-price"><s>Rs. 12,365</s></span>
    //     <span class="size">1 Litre</span> or in product name
    //   </div>
    // ── kissanghar-specific HTML cleaner ────────────────────────────────
    function _kgClean(str) {
      return (str||'')
        .replace(/<[^>]+>/g,'')
        .replace(/&amp;/g,'&').replace(/&nbsp;/g,' ').replace(/&#[0-9]+;/g,'').replace(/&[a-z]+;/g,' ')
        .replace(/\s+/g,' ').trim();
    }

    // ── Extract packaging size from a kissanghar product title ───────
    // e.g. "Sona DAP 50kg" → "50kg", "Coragen 200ml" → "200ml"
    function _kgExtractPackaging(title) {
      // Multi-pack: 5x1L, 12x500ml
      const multi = title.match(/\b(\d+)\s*[xX×]\s*(\d+(?:\.\d+)?)\s*(ml|l\b|litre|liter|kg|g\b|gm)/i);
      if (multi) {
        const u = { l:'L',litre:'L',liter:'L',ml:'ml',kg:'kg',g:'g',gm:'g' }[multi[3].toLowerCase()] || multi[3];
        return `${multi[1]}×${multi[2]}${u}`;
      }
      // Single: 50kg, 500ml, 2.5L, 200gm
      const single = title.match(/\b(\d+(?:\.\d+)?)\s*(ml|l\b|litre|liter|kg|g\b|gm|gram|cc\b)/i);
      if (single) {
        const u = { l:'L',litre:'L',liter:'L',ml:'ml',kg:'kg',g:'g',gm:'g',gram:'g',cc:'ml' }[single[2].toLowerCase()] || single[2];
        return `${single[1]}${u}`;
      }
      return '';
    }

    // ── Extract generic/active-ingredient from kissanghar title ─────
    // e.g. "(Chlorpyrifos 40% EC)" → "Chlorpyrifos 40% EC"
    //      "Nitrogen 18 Phosphorus 46" → "N18 P46"
    //      "46-0-0" → "46-0-0"
    function _kgExtractGeneric(title) {
      // Parenthesised active ingredient
      const paren = title.match(/[(\[]([A-Za-z][^)\]]{3,60}?(?:EC|SC|WP|WG|SL|CS|WDG|SP|EW|%|\d+-\d+))[)\]]/i);
      if (paren) return paren[1].trim().substring(0, 55);

      // NPK ratio in title: 18-46-0 / 46-0-0 / 26-26-0
      const npk = title.match(/\b(\d{1,2}-\d{1,2}-\d{1,2})\b/);
      if (npk) return npk[1];

      // Formulation code standalone: 40%EC, 200SL, 2.5EC
      const form = title.match(/\b(\d{1,3}(?:\.\d)?\s*%?\s*(?:EC|SC|WP|WG|SL|CS|WDG|SP|EW))\b/i);
      if (form) return form[1].trim();

      // Nitrogen+Phosphorus spelled out in title (fertilizer pages)
      const nit  = title.match(/[Nn]itrogen[\s:]+(\d+)/);
      const phos = title.match(/[Pp]hosphorus[\s:]+(\d+)/);
      const pot  = title.match(/[Pp]otassium[\s:]+(\d+)/);
      if (nit || phos) {
        const parts = [];
        if (nit)  parts.push(`N${nit[1]}`);
        if (phos) parts.push(`P${phos[1]}`);
        if (pot)  parts.push(`K${pot[1]}`);
        return parts.join('-');
      }

      return '';
    }

    // ── Derive a clean human-readable product name from the SEO title ─
    // kissanghar titles look like:
    //   "Sona Dap 50kg Fauji Fertilizer Ffc Nitrogen 18 Phosphorus 46 ( Di Ammonium Phosphate ) Khaad Price Original"
    //   "Coragen 200ml Fmc Rynaxypyr 200 Sc Insecticide Chlorantraniliprole"
    // Strategy: take words up to first noise token (company name, "Nitrogen", NPK digits, Urdu, "Price", "Original")
    function _kgCleanName(rawTitle) {
      const t = rawTitle.trim();

      // Stop-word tokens that mark the end of the real product name
      const STOP_RE = /^(?:nitrogen|phosphorus|potassium|sulfur|sulphur|price|original|fresh|stock|khaad|khad|fertilizer|fauji|engro|iffco|syngenta|bayer|fmc|basf|ici|nfml|agritech|jaffer|united|sarsabz|upl|nematicide|insecticide|herbicide|fungicide|weedicide|imported|local|nano|granular|soluble|water|spain|taiwan|korea|china|pakistan|pvt|ltd|[^\x00-\x7F])$/i;

      const words = t.split(/\s+/);
      const kept  = [];
      for (const w of words) {
        // Strip units/size tokens from the name (they go in packaging column)
        if (/^\d+(?:\.\d+)?(ml|l|kg|g|gm|cc)$/i.test(w)) continue;
        if (STOP_RE.test(w)) break;
        // Stop at bare numbers when we already have ≥2 words
        if (kept.length >= 2 && /^\d+$/.test(w)) break;
        kept.push(w);
      }

      let name = kept.join(' ').replace(/[,.()\[\]]+$/, '').trim();

      // Title-case
      name = name.replace(/\b\w/g, c => c.toUpperCase());

      // If name too short, take first 3 meaningful words of original
      if (name.length < 3) {
        name = t.split(/\s+/).slice(0, 3).join(' ').replace(/\b\w/g, c => c.toUpperCase());
      }

      return name.substring(0, 50);
    }

    // ── Extract company/brand from kissanghar page text ──────────────
    // Page text contains "is a product of FFC" or "Brand: Engro" or "product of Jaffer Brothers Agro Services"
    function _kgExtractCompany(text) {
      // "is a product of <Company>" — most reliable pattern on kissanghar product pages
      const prod = text.match(/is\s+a\s+product\s+of\s+([A-Z][^\n.]{2,60}?)(?:\.|,|\n|the\s+category)/i);
      if (prod) return _kgClean(prod[1]).substring(0, 50);

      // "Brand: <Company>" in listing cards
      const brand = text.match(/Brand:\s*([^\n|·<]{2,50}?)(?:\s*[|·]|\s*Rs\.|\s*\n)/i);
      if (brand) return _kgClean(brand[1]).substring(0, 50);

      // Inline vendor patterns in title: known Pakistani agri brands
      const BRANDS = ['FFC','Engro','Syngenta','Bayer','BASF','FMC','ICI','NFML','Agritech','Jaffer',
                      'Sarsabz','7 Star','United Agro','Nematicide','Evyol','Welcon','Ali Akbar',
                      'Maxim Agri','Four Brothers','National Insecticide'];
      for (const b of BRANDS) {
        if (new RegExp(`\\b${b}\\b`, 'i').test(text)) return b;
      }
      return '';
    }

    // ── Main catalog parser ──────────────────────────────────────────
    function _kgParseFullCatalog(html, categoryLabel) {
      const products = [];
      if (!html || html.length < 300) return products;

      // Strip the full HTML to plain text once for company/brand extraction
      const fullText = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

      // ── Strategy 1: JSON-LD structured data (cleanest) ──────────────
      const jsonLdBlocks = html.match(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi) || [];
      for (const block of jsonLdBlocks) {
        try {
          const json = JSON.parse(block.replace(/<\/?script[^>]*>/gi, ''));
          const items = json['@type'] === 'ItemList'
            ? (json.itemListElement || []).map(i => i.item || i)
            : (json['@type'] === 'Product' ? [json] : []);
          for (const item of items) {
            if (item['@type'] !== 'Product' || !item.name) continue;
            const offer = item.offers || {};
            const price = parseFloat(offer.price || offer.lowPrice || 0);
            if (price < 50 || price > 500000) continue;
            const rawTitle = item.name;
            const desc     = (item.description || '').substring(0, 500);
            const combined = rawTitle + ' ' + desc;
            products.push({
              name:      _kgCleanName(rawTitle),
              price:     Math.round(price),
              packaging: _kgExtractPackaging(rawTitle),
              generic:   _kgExtractGeneric(combined),
              company:   _kgClean(item.brand?.name || offer.seller?.name || '') || _kgExtractCompany(desc),
              category:  categoryLabel,
              url:       offer.url || item.url || '',
              source:    'kissanghar.pk',
            });
          }
        } catch(e) {}
      }
      if (products.length >= 3) {
        return _kgDedupe(products);
      }

      // ── Strategy 2: Product card HTML blocks ─────────────────────────
      // kissanghar listing pages: each product card typically contains
      // "Brand: ...", price "Rs. X", and an <a href="/product-details?...">
      // We split on card boundaries and parse each chunk
      const cardRe = /<(?:div|article|li)[^>]+class="[^"]*(?:product|item|card|tile)[^"]*"[^>]*>([\s\S]{40,2000}?)(?=<(?:div|article|li)[^>]+class="[^"]*(?:product|item|card|tile)|$)/gi;
      let m;
      while ((m = cardRe.exec(html)) !== null) {
        const chunk = m[1];
        const cText = chunk.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

        // Must have a price
        const priceM = cText.match(/Rs\.?\s*([\d,]+(?:\.\d{1,2})?)/i);
        if (!priceM) continue;
        const price = parseFloat(priceM[1].replace(/,/g, ''));
        if (price < 50 || price > 500000) continue;

        // Title: from href name param or longest text before price
        let rawTitle = '';
        const hrefM = chunk.match(/href="[^"]*[?&]name=([^"&]{5,200})"/i);
        if (hrefM) {
          rawTitle = decodeURIComponent(hrefM[1].replace(/-/g, ' '));
        } else {
          const beforePrice = cText.substring(0, cText.indexOf(priceM[0]));
          rawTitle = beforePrice.replace(/\b(?:Add to Cart|Buy Now|Out of Stock|Quick View|Compare|Wishlist|Category|Brand|Tags?|Rating|Review|Available)\b/gi, ' ')
                                .replace(/\s{2,}/g, ' ').trim().slice(-120);
        }
        if (!rawTitle || rawTitle.length < 3) continue;

        products.push({
          name:      _kgCleanName(rawTitle),
          price:     Math.round(price),
          packaging: _kgExtractPackaging(rawTitle),
          generic:   _kgExtractGeneric(rawTitle + ' ' + cText.substring(0, 300)),
          company:   _kgExtractCompany(cText),
          category:  categoryLabel,
          source:    'kissanghar.pk',
        });
        if (products.length >= 120) break;
      }

      // ── Strategy 3: Parse "Brand:" + price blocks from listing text ──
      // Listing page text pattern: "Brand: Engro ... Rs. 11,935.00 Rs. 12,365"
      if (products.length < 3) {
        const brandPriceRe = /Brand:\s*([^\n|·]{2,50}?)[\s\S]{0,300}?Rs\.?\s*([\d,]+(?:\.\d{1,2})?)/gi;
        while ((m = brandPriceRe.exec(fullText)) !== null) {
          const company = _kgClean(m[1]);
          const price   = parseFloat(m[2].replace(/,/g, ''));
          if (price < 50 || price > 500000) continue;

          // Grab the text window around this match for the product name
          const window = fullText.substring(Math.max(0, m.index - 200), m.index + 50);
          // Find href name= in raw HTML near same position
          const hrefSnip = html.substring(Math.max(0, m.index - 400), m.index + 100);
          const hrefM2   = hrefSnip.match(/name=([^"&\s]{5,200})/i);
          const rawTitle = hrefM2
            ? decodeURIComponent(hrefM2[1].replace(/-/g, ' '))
            : window.replace(/Brand:.*$/, '').trim().slice(-80);

          if (!rawTitle || rawTitle.length < 3) continue;
          products.push({
            name:      _kgCleanName(rawTitle),
            price:     Math.round(price),
            packaging: _kgExtractPackaging(rawTitle),
            generic:   _kgExtractGeneric(rawTitle + ' ' + window),
            company,
            category:  categoryLabel,
            source:    'kissanghar.pk',
          });
          if (products.length >= 120) break;
        }
      }

      return _kgDedupe(products);
    }

    // ── Deduplicate by normalised name key, keep lowest price ────────
    function _kgDedupe(products) {
      const seen = new Map();
      for (const p of products) {
        if (!p.name || p.name.length < 2) continue;
        // Key: first 3 words + packaging (allows same product in different sizes)
        const key = (p.name.toLowerCase().replace(/[^a-z0-9 ]/g,'').split(' ').slice(0,3).join('_'))
                  + '_' + (p.packaging || '');
        if (!seen.has(key) || seen.get(key).price > p.price) {
          seen.set(key, p);
        }
      }
      return Array.from(seen.values());
    }

    // ── Category fetch plan — all 4 main categories + subcategories ──
    const KG_BASE = 'https://www.kissanghar.pk/products';
    const KG_FETCH_PLAN = [
      { url: `${KG_BASE}?category=Fertilizers&subcategory=Basic-Fertilizers`,      label:'Fertilizers',   mainCat:'Fertilizers'  },
      { url: `${KG_BASE}?category=Fertilizers&subcategory=Imported-Fertilizer`,     label:'Fertilizers',   mainCat:'Fertilizers'  },
      { url: `${KG_BASE}?category=Fertilizers&subcategory=Micronutrients`,          label:'Fertilizers',   mainCat:'Fertilizers'  },
      { url: `${KG_BASE}?category=Fertilizers&subcategory=Fertilizer-Mixture`,      label:'Fertilizers',   mainCat:'Fertilizers'  },
      { url: `${KG_BASE}?category=Pesticides&subcategory=Insecticides`,             label:'Pesticides',    mainCat:'Pesticides'   },
      { url: `${KG_BASE}?category=Pesticides&subcategory=Weedicides-Herbicide`,     label:'Pesticides',    mainCat:'Pesticides'   },
      { url: `${KG_BASE}?category=Pesticides&subcategory=Rice-Weedicide-Herbicide`, label:'Pesticides',    mainCat:'Pesticides'   },
      { url: `${KG_BASE}?category=Pesticides&subcategory=Fungicides`,               label:'Pesticides',    mainCat:'Pesticides'   },
      { url: `${KG_BASE}?category=Pesticides&subcategory=Seed-Treatments`,          label:'Pesticides',    mainCat:'Pesticides'   },
      { url: `${KG_BASE}?category=Pesticides&subcategory=Miticides`,                label:'Pesticides',    mainCat:'Pesticides'   },
      { url: `${KG_BASE}?category=Seeds&subcategory=Rice-Crop`,                     label:'Seeds',         mainCat:'Seeds'        },
      { url: `${KG_BASE}?category=Seeds&subcategory=Wheat-Seeds`,                   label:'Seeds',         mainCat:'Seeds'        },
      { url: `${KG_BASE}?category=Seeds&subcategory=Cotton-Seeds`,                  label:'Seeds',         mainCat:'Seeds'        },
      { url: `${KG_BASE}?category=Seeds&subcategory=Pulses-Seeds`,                  label:'Seeds',         mainCat:'Seeds'        },
      { url: `${KG_BASE}?category=Seeds&subcategory=Sesame-Seeds`,                  label:'Seeds',         mainCat:'Seeds'        },
      { url: `${KG_BASE}?category=Seeds&subcategory=Maize-Corn-Seeds`,              label:'Seeds',         mainCat:'Seeds'        },
      { url: `${KG_BASE}?category=Seeds&subcategory=Sunflower-Seeds`,               label:'Seeds',         mainCat:'Seeds'        },
      { url: `${KG_BASE}?category=Seeds&subcategory=Hybrid-Seeds`,                  label:'Hybrid Seeds',  mainCat:'Hybrid Seeds' },
      { url: `${KG_BASE}?category=Seeds&subcategory=Hybrid-Rice-Seeds`,             label:'Hybrid Seeds',  mainCat:'Hybrid Seeds' },
      { url: `${KG_BASE}?category=Seeds&subcategory=Hybrid-Maize-Seeds`,            label:'Hybrid Seeds',  mainCat:'Hybrid Seeds' },
    ];

    // Fetch all subcategory pages concurrently (allSettled — one failure doesn't block others)
    const kgFetchResults = await Promise.allSettled(
      KG_FETCH_PLAN.map(async plan => {
        const { text, ok } = await _proxyFetch(plan.url, 12000);
        if (!ok || !text || text.length < 300) return { label: plan.label, mainCat: plan.mainCat, products: [] };
        const products = _kgParseFullCatalog(text, plan.label);
        return { label: plan.label, mainCat: plan.mainCat, products };
      })
    );

    // Merge all products into one catalog array, deduplicate across subcategories
    const allKgProducts = [];
    const seenNames = new Set();
    let kgFetched = false;

    for (const r of kgFetchResults) {
      if (r.status !== 'fulfilled') continue;
      for (const p of (r.value.products || [])) {
        const key = (p.name||'').toLowerCase().replace(/[^a-z0-9]/g,'').substring(0,25);
        if (!key || key.length < 3 || seenNames.has(key)) continue;
        seenNames.add(key);
        allKgProducts.push({ ...p, mainCat: r.value.mainCat });
        kgFetched = true;
      }
    }

    // Store full catalog for UI rendering
    if (allKgProducts.length > 0) {
      live._kgCatalog = allKgProducts;
      live._kgCatalogTs = today;
      console.log('[MARKET_INTEL] kissanghar catalog — total products:', allKgProducts.length);
    }

    // ── Also extract key prices for summary panel (backward compat) ──────────────
    const _kgMatch = (cat, keywords, minP, maxP) => {
      const subset = allKgProducts.filter(p =>
        (p.label === cat || p.mainCat === cat) &&
        keywords.some(kw => (p.name||'').toLowerCase().includes(kw.toLowerCase()))
      );
      const prices = subset.map(p => p.price).filter(p => p >= minP && p <= maxP).sort((a,b)=>a-b);
      if (!prices.length) return null;
      const mid = Math.floor(prices.length/2);
      return prices.length % 2 === 0 ? Math.round((prices[mid-1]+prices[mid])/2) : prices[mid];
    };
    const kgSrc = 'kissanghar.pk';

    const dapP   = _kgMatch('Fertilizers',['dap','di-ammonium','diammonium'],8000,20000);
    const ureaP  = _kgMatch('Fertilizers',['urea'],2000,8000);
    const sopP   = _kgMatch('Fertilizers',['sop','sulphate of potash'],9000,22000);
    const mopP   = _kgMatch('Fertilizers',['mop','muriate of potash'],6000,18000);
    const nitroP = _kgMatch('Fertilizers',['nitrophos','26-26'],5000,12000);
    const canP   = _kgMatch('Fertilizers',['can','calcium ammonium'],4000,10000);
    const np1620P= _kgMatch('Fertilizers',['np 16','np16','16-20'],5000,11000);
    const zincP  = _kgMatch('Fertilizers',['zinc sulphate','zinc sulfate','znso4','zinc'],300,5000);
    const boronP = _kgMatch('Fertilizers',['boron','boric'],500,5000);
    const chlorP = _kgMatch('Pesticides',['chlorpyrifos'],500,6000);
    const imidP  = _kgMatch('Pesticides',['imidacloprid'],800,10000);
    const lambdaP= _kgMatch('Pesticides',['lambda','lambda-cyhalothrin'],600,8000);
    const nomP   = _kgMatch('Pesticides',['nominee','pretilachlor'],1000,15000);
    const vitP   = _kgMatch('Pesticides',['vitavax','carboxin'],400,6000);

    if (dapP)   { live.dap           = { price:dapP,    unit:'Rs/50kg bag', source:kgSrc, date:today }; }
    if (ureaP)  { live.urea          = { price:ureaP,   unit:'Rs/50kg bag', source:kgSrc, date:today }; }
    if (sopP)   { live.sop           = { price:sopP,    unit:'Rs/50kg bag', source:kgSrc, date:today }; }
    if (mopP)   { live.mop           = { price:mopP,    unit:'Rs/50kg bag', source:kgSrc, date:today }; }
    if (nitroP) { live.nitrophos     = { price:nitroP,  unit:'Rs/50kg bag', source:kgSrc, date:today }; }
    if (canP)   { live.can           = { price:canP,    unit:'Rs/50kg bag', source:kgSrc, date:today }; }
    if (np1620P){ live.np_16_20      = { price:np1620P, unit:'Rs/50kg bag', source:kgSrc, date:today }; }
    if (zincP)  { live.zinc_sulphate = { price:zincP,   unit:'Rs/kg',       source:kgSrc, date:today }; }
    if (boronP) { live.boron         = { price:boronP,  unit:'Rs/kg',       source:kgSrc, date:today }; }
    if (chlorP) { live.chlorpyrifos  = { price:chlorP,  unit:'Rs/litre',    source:kgSrc, date:today }; }
    if (imidP)  { live.imidacloprid  = { price:imidP,   unit:'Rs/litre',    source:kgSrc, date:today }; }
    if (lambdaP){ live.lambda        = { price:lambdaP, unit:'Rs/litre',    source:kgSrc, date:today }; }
    if (nomP)   { live.nominee       = { price:nomP,    unit:'Rs/litre',    source:kgSrc, date:today }; }
    if (vitP)   { live.vitavax       = { price:vitP,    unit:'Rs/kg',       source:kgSrc, date:today }; }

    if (kgFetched) {
      console.log('[MARKET_INTEL] kissanghar full catalog fetched — products:', allKgProducts.length);
    } else {
      console.warn('[MARKET_INTEL] kissanghar all subcategories failed — falling back to World Bank');
    }

    // ── 6. World Bank fallback for DAP/Urea if kissanghar failed ──
    if (!kgFetched) {
      try {
        const wbFetch = async (ind) => {
          const r = await Promise.race([
            fetch(`https://api.worldbank.org/v2/country/WLD/indicator/${ind}?format=json&mrv=1&per_page=1`, { cache:'no-store' }),
            T(6000)
          ]);
          const d = await r.json();
          const rows = (Array.isArray(d) ? d[1]||[] : []).filter(x => x.value);
          return rows[0]?.value || null;
        };
        const dapUSD = await wbFetch('PDAP');
        const ureaUSD = await wbFetch('PUREA');
        if (dapUSD) {
          live.dap = {
            price: Math.round((dapUSD * pkrRate / 20) * 1.07 + 700),
            unit: 'Rs/50kg bag',
            source: `World Bank import parity ($${Math.round(dapUSD)}/MT × PKR ${Math.round(pkrRate)})`,
            date: today,
          };
        }
        if (ureaUSD) {
          live.urea = {
            price: Math.round((ureaUSD * pkrRate / 20) * 0.65),
            unit: 'Rs/50kg bag',
            source: `EFERT/FFC estimate (intl $${Math.round(ureaUSD)}/MT, domestic subsidy)`,
            date: today,
          };
        }
      } catch(e) {}
    }

    // ── 7. PASSCO wheat MSP (govt floor, stable per season) ───────
    const yr = new Date().getFullYear();
    live.wheat_floor = {
      price: ({ 2024:3900, 2025:4200, 2026:4200 }[yr] || 4200),
      unit: 'Rs/maund (40kg)',
      source: 'PASSCO Minimum Support Price',
      date: today,
    };

    return live;
  }

  async function refresh(force = false) {
    if (!_cache) _cache = _loadCache();

    const profileKey = marketProfileKey();
    if(_cache && _cache.profileKey && _cache.profileKey !== profileKey) { _cache = null; try { localStorage.removeItem(STORAGE_KEY); } catch(_) {} }
    if(_cache && !_cache.profileKey && (!isSouthPunjabMarket() || currencyLabel() !== 'PKR')) { _cache = null; try { localStorage.removeItem(STORAGE_KEY); } catch(_) {} }

    if (!force && _cache && !_isStale(_cache.ts)) return _cache;

    // In-flight dedup: if a fetch is already running, return the same promise.
    // Prevents renderDashStrip + renderFullPage firing two concurrent Gemini calls.
    if (_refreshPromise) return _refreshPromise;

    _refreshPromise = _doRefresh(force).finally(() => { _refreshPromise = null; });
    return _refreshPromise;
  }

  async function _doRefresh(force = false) {
    // Step 1 — fetch free live APIs in parallel (kissanghar, PSO, OGRA, World Bank)
    let liveData = {};
    try { liveData = await _fetchLivePrices(); } catch(e) { /* continue to AI */ }

    // Step 1b — persist kissanghar catalog immediately so KG_CATALOG can render
    // even if the AI call fails or rate-limits.  We merge into any existing cache
    // so we never overwrite previously fetched commodity prices.
    if (liveData._kgCatalog?.length) {
      const existing = _cache || _loadCache() || {
        ts: null, source: 'kissanghar.pk (partial)', confidence: 'low',
        commodities: new Map(), inputs: new Map(),
      };
      existing._kgCatalog   = liveData._kgCatalog;
      existing._kgCatalogTs = liveData._kgCatalogTs || todayStr();
      _cache = existing;
      _saveCache(_cache);
    }

    // Step 2 — try AI for commodity price intelligence
    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const apiKey   = settings.aiApiKey || settings.anthropicKey || '';

    let parsed;
    if (apiKey) {
      try {
        const raw = await _callAI(apiKey);
        parsed    = _parseResponse(raw);
      } catch(aiErr) {
        // AI failed (rate-limit, network, etc.) — if we already have kissanghar
        // data we can still show the catalog.  Fall through to liveData-only result.
        const hasLive = Object.keys(liveData).filter(k => !k.startsWith('_')).length > 0;
        const hasCatalog = liveData._kgCatalog?.length > 0;
        if (!hasLive && !hasCatalog) throw aiErr; // truly nothing useful — propagate
        console.warn('[MARKET_INTEL] AI call failed, using live scrape data only:', aiErr.message);
        parsed = {
          ts: new Date().toISOString(),
          source: `Live data only — AI unavailable (${aiErr.message})`,
          confidence: 'low',
          commodities: new Map(),
          inputs: new Map(),
        };
      }
    } else {
      // No AI key — build a partial cache from free APIs only
      if (!Object.keys(liveData).filter(k => !k.startsWith('_')).length) {
        throw new Error('No AI key configured — add your API key in ⚙️ Settings to get full price intelligence');
      }
      parsed = {
        ts: new Date().toISOString(),
        source: 'Free public data (partial)',
        confidence: 'low',
        commodities: new Map(),
        inputs: new Map(),
      };
    }

    // Step 3 — overlay free API data onto AI results (free API = authoritative for diesel/wheat floor)
    if (liveData.diesel?.price) {
      parsed.inputs.set('diesel', { price: liveData.diesel.price, unit: liveData.diesel.unit, note: liveData.diesel.source });
    }
    if (liveData.wheat_floor?.price && (!parsed.commodities.get('wheat')?.price || parsed.confidence === 'low')) {
      const existing = parsed.commodities.get('wheat') || {};
      parsed.commodities.set('wheat', { ...existing, price: liveData.wheat_floor.price, unit: 'Rs per 40kg maund', note: `Min: ${liveData.wheat_floor.source}` });
    }
    // Apply live input prices — kissanghar/PSO/Shell data is authoritative
    // Always override AI estimates with real scraped prices
    ['dap','urea','sop','mop','nitrophos','can','np_16_20','zinc_sulphate','boron','petrol','chlorpyrifos','imidacloprid','lambda','nominee','vitavax'].forEach(k => {
      if (liveData[k]?.price) {
        parsed.inputs.set(k, liveData[k]);
      }
    });
    // Diesel: always use live price (PSO/Shell/OGRA), never AI estimate
    if (liveData.diesel?.price) {
      parsed.inputs.set('diesel', liveData.diesel);
    }
    // Seed retail prices — stored as a nested object on parsed, not in inputs Map
    if (liveData.seeds && Object.keys(liveData.seeds).length) {
      parsed.seeds = liveData.seeds;
    }
    // Carry kissanghar catalog + PKR rate into final cache
    if (liveData._kgCatalog?.length)   { parsed._kgCatalog   = liveData._kgCatalog; }
    if (liveData._kgCatalogTs)         { parsed._kgCatalogTs = liveData._kgCatalogTs; }
    if (liveData._pkrRate)             { parsed._pkrRate     = liveData._pkrRate; }

    parsed.profileKey = marketProfileKey();
    _cache = parsed;
    _saveCache(_cache);
    return _cache;
  }

  // ── Public accessors ───────────────────────────────────────────
  function getPrice(commodityId) {
    if (!_cache) _cache = _loadCache();
    return _cache?.commodities?.get(commodityId) ?? null;
  }

  function getInput(inputId) {
    if (!_cache) _cache = _loadCache();
    return _cache?.inputs?.get(inputId) ?? null;
  }

  // Returns object keyed by crop name → Rs/maund price (for renderMandiPrices patch)
  function getMandiPrices() {
    if (!_cache) _cache = _loadCache();
    if (!_cache) return {};
    const out = {};
    COMMODITY_DEFS.forEach(def => {
      if (!def.cropKey) return;
      const val = _cache.commodities.get(def.id);
      if (val?.price) out[def.cropKey] = val.price;
    });
    return out;
  }

  // ── Plan row price lookup ─────────────────────────────────────
  // Given an item name from CROP_SEASON_DATA, find matching input and return price
  // Returns the Rs-per-unit price (already in the correct unit for the plan row)
  // or null if not found / not cached.
  function enrichPlanRow(itemName) {
    if (!_cache) _cache = _loadCache();
    if (!_cache || !itemName) return null;

    const lower = itemName.toLowerCase();

    // First: try input match
    for (const def of INPUT_DEFS) {
      if (def.planItemMatch && def.planItemMatch.some(m => lower.includes(m))) {
        const val = _cache.inputs.get(def.id);
        if (val?.price) return val.price;
      }
    }

    // Second: try commodity match (for harvest-side items — not used in plan costs)
    return null;
  }

  // ── Activity modal enrichment ──────────────────────────────────
  // Called by selectActType() after type is chosen.
  // Injects a market hint banner above the cost field.
  // Does NOT set the cost field value — user decides.
  function enrichActivityModal(type) {
    if (!_cache) _cache = _loadCache();

    const hintEl = document.getElementById('market-price-hint');
    if (!hintEl) return; // hint div not injected yet

    if (!_cache || !type) { hintEl.innerHTML = ''; hintEl.style.display = 'none'; return; }

    let hints = [];

    if (type === 'Fertilizer') {
      const dap  = _cache.inputs.get('dap');
      const urea = _cache.inputs.get('urea');
      const sop  = _cache.inputs.get('sop');
      if (dap?.price)  hints.push(`DAP: ${currencyLabel()} ${dap.price.toLocaleString('en-US')}/bag`);
      if (urea?.price) hints.push(`Urea: ${currencyLabel()} ${urea.price.toLocaleString('en-US')}/bag`);
      if (sop?.price)  hints.push(`SOP: ${currencyLabel()} ${sop.price.toLocaleString('en-US')}/bag`);
    }

    if (type === 'Spray') {
      const cp = _cache.inputs.get('chlorpyrifos');
      const im = _cache.inputs.get('imidacloprid');
      const lm = _cache.inputs.get('lambda');
      if (cp?.price) hints.push(`Chlorpyrifos 40EC: ${currencyLabel()} ${cp.price.toLocaleString('en-US')}/L`);
      if (im?.price) hints.push(`Imidacloprid 200SL: ${currencyLabel()} ${im.price.toLocaleString('en-US')}/L`);
      if (lm?.price) hints.push(`Lambda: ${currencyLabel()} ${lm.price.toLocaleString('en-US')}/L`);
    }

    if (type === 'Irrigation') {
      const diesel = _cache.inputs.get('diesel');
      const tw     = _cache.inputs.get('tractor_hour');
      if (diesel?.price) hints.push(`Diesel HSD: ${currencyLabel()} ${diesel.price.toLocaleString('en-US')}/L`);
      if (tw?.price)     hints.push(`Tractor hire: ${currencyLabel()} ${tw.price.toLocaleString('en-US')}/hr`);
    }

    if (type === 'Labor (Shared)' || type === 'Labor (Partner)' || type === 'Labor (Owner)') {
      const lab = _cache.inputs.get('labour_day');
      const tw  = _cache.inputs.get('tractor_hour');
      if (lab?.price) hints.push(`Farm hand: ${currencyLabel()} ${lab.price.toLocaleString('en-US')}/day`);
      if (tw?.price)  hints.push(`Tractor hire: ${currencyLabel()} ${tw.price.toLocaleString('en-US')}/hr`);
    }

    if (type === 'Seed') {
      // Show retail seed reference prices from kissanghar
      const seeds = _cache.seeds || {};
      if (seeds.pb07_seed?.price)          hints.push(`PB-07 seed: ${currencyLabel()} ${seeds.pb07_seed.price.toLocaleString('en-US')} (retail bag)`);
      if (seeds.basmati_1509_seed?.price)  hints.push(`Basmati 1509 seed: ${currencyLabel()} ${seeds.basmati_1509_seed.price.toLocaleString('en-US')} (retail bag)`);
      if (seeds.wheat_seed?.price)         hints.push(`Wheat seed: ${currencyLabel()} ${seeds.wheat_seed.price.toLocaleString('en-US')} (retail bag)`);
      if (seeds.mung_seed?.price)          hints.push(`Mung seed: ${currencyLabel()} ${seeds.mung_seed.price.toLocaleString('en-US')}/kg`);
      if (seeds.cotton_seed?.price)        hints.push(`Cotton seed: ${currencyLabel()} ${seeds.cotton_seed.price.toLocaleString('en-US')} (retail bag)`);
      // Also show DAP as basal dose reminder
      const dap = _cache.inputs.get('dap');
      if (dap?.price) hints.push(`DAP (basal): ${currencyLabel()} ${dap.price.toLocaleString('en-US')}/bag`);
    }

    if (type === 'Sale') {
      COMMODITY_DEFS.forEach(def => {
        const val = _cache.commodities.get(def.id);
        if (val?.price) hints.push(`${def.emoji} ${def.label}: ${currencyLabel()} ${val.price.toLocaleString('en-US')}/mnd`);
      });
    }

    if (type === 'Harvest') {
      COMMODITY_DEFS.slice(0, 4).forEach(def => {
        const val = _cache.commodities.get(def.id);
        if (val?.price) hints.push(`${def.emoji} ${def.label}: ${currencyLabel()} ${val.price.toLocaleString('en-US')}/mnd`);
      });
    }

    if (!hints.length) { hintEl.innerHTML = ''; hintEl.style.display = 'none'; return; }

    const age  = _ageStr(_cache.ts);
    const conf = _cache.confidence;
    const confStyle = conf === 'high' ? 'color:#2e7d32' : conf === 'medium' ? 'color:#856404' : 'color:#bf360c';

    hintEl.style.display = 'block';
    hintEl.innerHTML = `
      <div style="background:var(--bll,#e3f2fd);border-radius:8px;padding:9px 12px;margin-bottom:8px;border:1px solid #90caf9">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:5px">
          <span style="font-size:11px;font-weight:700;color:var(--bl,#1565c0)">📊 Market Reference · ${age}</span>
          <span style="font-size:10px;${confStyle}">${conf === 'high' ? '🟢 Live' : conf === 'medium' ? '🟡 Recent' : '🔴 Est.'}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:5px">
          ${hints.map(h => `<span style="font-size:11px;background:rgba(255,255,255,.7);padding:3px 7px;border-radius:12px;color:var(--g7,#444)">${h}</span>`).join('')}
        </div>
        <div style="font-size:10px;color:var(--g4,#888);margin-top:5px">ℹ️ Reference only — enter your actual cost below. Ledger is not auto-filled.</div>
      </div>`;
  }

  // ── Render: Dashboard Strip (compact) ─────────────────────────
  async function renderDashStrip(containerId = 'market-dash-strip') {
    const el = document.getElementById(containerId);
    if (!el) return;

    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    if (!settings.aiApiKey && !settings.anthropicKey) { el.innerHTML = _noKeyHTML('strip'); return; }

    el.innerHTML = _loadingHTML('Fetching mandi prices…');

    try {
      const data = await refresh();
      el.innerHTML = _buildStripHTML(data);
    } catch(err) {
      if (!_cache) _cache = _loadCache();
      const fallback = _cache || _staticFallback();
      const warnMsg = _cache ? err.message : 'AI unavailable — showing estimates. Tap Refresh to retry.';
      el.innerHTML = _buildStripHTML(fallback, warnMsg);
    }
  }

  function _buildStripHTML(data, warnMsg = '') {
    const isStale = _isStale(data.ts);
    const age     = _ageStr(data.ts);

    // Top 4 commodity cards
    const topComm = ['basmati_1509', 'basmati_pb07', 'wheat', 'mung'];
    const commCards = topComm.map(id => {
      const def = COMMODITY_DEFS.find(d => d.id === id);
      const val = data.commodities.get(id);
      const price = val?.price ?? null;
      const trend = val?.trend || 'unknown';
      const trendColor = { up:'#c62828', down:'#2e7d32', stable:'#1565c0', unknown:'#888' }[trend] || '#888';
      const trendIcon  = { up:'↑', down:'↓', stable:'→', unknown:'' }[trend] || '';
      return `<div style="flex:1;min-width:0;background:var(--bg2,#f5f5f5);border-radius:9px;padding:9px 10px;position:relative">
        <div style="font-size:10px;color:var(--g4,#888);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${def.emoji} ${def.label}</div>
        <div style="font-size:14px;font-weight:700;color:${price ? 'var(--fg,#111)' : 'var(--g4,#999)'};margin-top:2px">${price ? currencyLabel()+' ' + price.toLocaleString('en-US') : '—'}</div>
        <div style="font-size:9px;color:var(--g4,#888)">per maund</div>
        ${price ? `<span style="position:absolute;top:8px;right:8px;font-size:11px;color:${trendColor};font-weight:700">${trendIcon}</span>` : ''}
      </div>`;
    }).join('');

    // Top 3 input rows
    const topInputs = [
      { id:'dap',       shortLabel:'DAP' },
      { id:'urea',      shortLabel:'Urea' },
      { id:'diesel',    shortLabel:'Diesel' },
    ];
    const inputRows = topInputs.map(({ id, shortLabel }) => {
      const def = INPUT_DEFS.find(d => d.id === id);
      const val = data.inputs.get(id);
      const price = val?.price ?? null;
      return `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--bd,#eee)">
        <span style="font-size:12px;color:var(--fg,#222)">${def.emoji} ${shortLabel}</span>
        <span style="font-size:12px;font-weight:700;color:var(--fg,#111)">${price ? currencyLabel()+' ' + price.toLocaleString('en-US') : '—'} <span style="font-weight:400;color:var(--g4,#888);font-size:10px">/${id === 'diesel' ? 'L' : 'bag'}</span></span>
      </div>`;
    }).join('');

    const confBadge = _confidenceBadge(data.confidence);

    return `<div style="padding:4px 0 8px">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
        <div style="font-size:12px;font-weight:700;color:var(--fg,#111)">📊 Mandi Prices ${confBadge}</div>
        <div style="font-size:10px;color:var(--g4,#888)">${isStale ? '⚠️ ' : ''}${age} · <a href="#" onclick="MARKET_INTEL.renderFullPage();showPage('market');return false" style="color:var(--bl,#1976d2)">Full →</a></div>
      </div>
      <div style="display:flex;gap:7px;margin-bottom:10px">${commCards}</div>
      <div style="font-size:11px;font-weight:700;color:var(--g4,#666);margin-bottom:3px">Input Costs</div>
      ${inputRows}
      ${warnMsg ? `<div style="font-size:11px;color:#c62828;margin-top:6px">⚠️ ${warnMsg} — showing cached data</div>` : ''}
      <div style="font-size:10px;color:var(--g4,#999);margin-top:7px">Source: ${data.source}</div>
    </div>`;
  }

  // ── Render: Full Page ──────────────────────────────────────────
  async function renderFullPage(containerId = 'market-page-body') {
    const el = document.getElementById(containerId);
    if (!el) return;

    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    if (!settings.aiApiKey && !settings.anthropicKey) { el.innerHTML = _noKeyHTML('full'); return; }

    el.innerHTML = _loadingHTML(`Searching market rates for ${marketArea() || marketSettings().marketCountry || 'your farm region'}…`);

    try {
      const data = await refresh();
      el.innerHTML = _buildFullHTML(data);
    } catch(err) {
      if (!_cache) _cache = _loadCache();
      const fallback = _cache || _staticFallback();
      const warnMsg = _cache ? err.message : 'AI unavailable — showing estimated prices. Tap Refresh to retry.';
      el.innerHTML = _buildFullHTML(fallback, warnMsg);
    }
  }

  function _buildFullHTML(data, warnMsg = '') {
    const age     = _ageStr(data.ts);
    const isStale = _isStale(data.ts);
    const ts      = data.ts
      ? new Date(data.ts).toLocaleString('en-PK', { timeZone:'Asia/Karachi', hour12:true, dateStyle:'medium', timeStyle:'short' })
      : '—';

    // Commodity table
    const commRows = COMMODITY_DEFS.map(def => {
      const val   = data.commodities.get(def.id);
      const price = val?.price ?? null;
      const trend = val?.trend || 'unknown';
      const trendColor = { up:'#c62828', down:'#2e7d32', stable:'#1565c0', unknown:'#aaa' }[trend] || '#aaa';
      const trendIcon  = { up:'↑', down:'↓', stable:'→', unknown:'' }[trend] || '';
      return `<tr>
        <td style="padding:10px 8px;border-bottom:1px solid var(--bd,#eee);font-size:13px">${def.emoji} ${def.label}</td>
        <td style="padding:10px 8px;border-bottom:1px solid var(--bd,#eee);font-size:15px;font-weight:700;text-align:right;color:${price ? 'var(--fg,#111)' : 'var(--g4,#999)'}">
          ${price ? currencyLabel()+' ' + price.toLocaleString('en-US') : '—'}
        </td>
        <td style="padding:10px 8px;border-bottom:1px solid var(--bd,#eee);text-align:center;font-size:13px;font-weight:700;color:${trendColor}">${trendIcon}</td>
        <td style="padding:10px 8px;border-bottom:1px solid var(--bd,#eee);font-size:10px;color:var(--g4,#888);max-width:120px">${val?.note || def.note}</td>
      </tr>`;
    }).join('');

    // Group inputs by category
    const catOrder = ['fertiliser','micronutrient','herbicide','pesticide','fuel','machinery','labour'];
    const catLabels = {
      fertiliser:   '🧪 Fertilisers',
      micronutrient:'🔬 Micronutrients',
      pesticide:    '🫙 Insecticides',
      herbicide:    '🫙 Herbicides',
      fuel:         '⛽ Fuel',
      machinery:    '🚜 Machinery',
      labour:       '👷 Labour',
    };

    const inputSections = catOrder.map(cat => {
      const defs = INPUT_DEFS.filter(d => d.category === cat);
      if (!defs.length) return '';
      const rows = defs.map(def => {
        const val   = data.inputs.get(def.id);
        const price = val?.price ?? null;
        return `<tr>
          <td style="padding:9px 8px;border-bottom:1px solid var(--bd,#eee);font-size:12px">${def.label}</td>
          <td style="padding:9px 8px;border-bottom:1px solid var(--bd,#eee);font-size:14px;font-weight:700;text-align:right;color:${price ? 'var(--fg,#111)' : 'var(--g4,#999)'}">
            ${price ? currencyLabel()+' ' + price.toLocaleString('en-US') : '—'}
          </td>
          <td style="padding:9px 8px;border-bottom:1px solid var(--bd,#eee);font-size:10px;color:var(--g4,#888)">${def.unit.replace(/\bRs\b/g,currencyLabel()).replace('Rs/',''+currencyLabel()+'/')}</td>
          <td style="padding:9px 8px;border-bottom:1px solid var(--bd,#eee);font-size:10px;color:var(--g4,#888)">${val?.note || def.note}</td>
        </tr>`;
      }).join('');
      return `<tr><td colspan="4" style="padding:12px 8px 4px;font-size:11px;font-weight:700;color:var(--g4,#666);text-transform:uppercase;letter-spacing:.5px;background:var(--g1,#fafafa)">${catLabels[cat] || cat}</td></tr>${rows}`;
    }).join('');

    // Sell/Hold section
    const pb07  = data.commodities.get('basmati_pb07');
    const r1509 = data.commodities.get('basmati_1509');
    const sellHold = _sellHoldHTML(pb07, r1509);

    return `<div style="padding:0 12px 32px">
      <!-- Header -->
      <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 0 8px">
        <div>
          <div style="font-size:16px;font-weight:700;color:var(--fg,#111)">📊 Market Intelligence</div>
          <div style="font-size:11px;color:var(--g4,#888)">${esc(marketArea() || marketSettings().marketCountry || 'Farm market')} · ${ts}</div>
        </div>
        <button onclick="MARKET_INTEL.forceRefresh()"
          style="background:var(--bl,#1976d2);color:#fff;border:none;border-radius:8px;padding:7px 12px;font-size:12px;cursor:pointer;font-family:var(--fn)">
          🔄 Refresh
        </button>
      </div>

      ${isStale ? `<div style="background:#fff8e1;border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:12px;color:#856404">⚠️ Data is ${age} old — prices may have moved. Tap Refresh for live rates.</div>` : ''}
      ${warnMsg ? `<div style="background:#ffebee;border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:12px;color:#c62828">⚠️ ${warnMsg} — showing cached data</div>` : ''}

      <!-- Confidence badge -->
      <div style="background:var(--g1,#f5f5f5);border-radius:10px;padding:10px 12px;margin-bottom:14px">
        <div style="font-size:11px;color:var(--g4,#888);margin-bottom:2px">Data Confidence</div>
        <div style="font-size:12px">${_confidenceBadge(data.confidence)} ${data.source}</div>
      </div>

      <!-- Commodity prices -->
      <div style="font-size:13px;font-weight:700;color:var(--fg,#222);margin-bottom:8px">🌾 Commodity Prices (${currencyLabel()} per 40kg)</div>
      <div style="border-radius:12px;overflow:hidden;border:1px solid var(--bd,#e0e0e0);margin-bottom:16px">
        <table style="width:100%;border-collapse:collapse">
          <thead><tr style="background:var(--g1,#f5f5f5)">
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:left;font-weight:600">Commodity</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:right;font-weight:600">Price</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:center;font-weight:600">Trend</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:left;font-weight:600">Note</th>
          </tr></thead>
          <tbody>${commRows}</tbody>
        </table>
      </div>

      <!-- Sell/Hold -->
      ${sellHold}

      <!-- Input costs -->
      <div style="font-size:13px;font-weight:700;color:var(--fg,#222);margin-bottom:8px">🧾 Input Cost Reference</div>
      <div style="border-radius:12px;overflow:hidden;border:1px solid var(--bd,#e0e0e0);margin-bottom:16px">
        <table style="width:100%;border-collapse:collapse">
          <thead><tr style="background:var(--g1,#f5f5f5)">
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:left;font-weight:600">Input</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:right;font-weight:600">Price</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:left;font-weight:600">Unit</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:left;font-weight:600">Note</th>
          </tr></thead>
          <tbody>${inputSections}</tbody>
        </table>
      </div>

      <!-- Seed retail prices -->
      ${_buildSeedsHTML(data)}

      <!-- Disclaimer -->
      <div style="font-size:10px;color:var(--g4,#999);line-height:1.7;padding:0 2px">
        ℹ️ Prices are indicative. Verify with your local arthee before selling.
        Mandi prices vary by grade, moisture, and buyer. Input prices are dealer-level estimates
        for ${marketArea() || 'your configured market'} and may differ from your supplier.
        <br><strong>Ledger entries are not affected by market data</strong> — you enter actual costs manually.
      </div>
    </div>`;
  }

  // ── Seed retail prices section ────────────────────────────────
  function _buildSeedsHTML(data) {
    const seeds = data.seeds;
    if (!seeds || !Object.keys(seeds).length) return '';
    const SEED_LABELS = {
      pb07_seed:         { label:'PB-07 Rice Seed',        emoji:'🌾' },
      basmati_1509_seed: { label:'Basmati 1509 Rice Seed', emoji:'🌾' },
      wheat_seed:        { label:'Wheat Seed',             emoji:'🌿' },
      mung_seed:         { label:'Mung Bean Seed',         emoji:'🫘' },
      sesame_seed:       { label:'Sesame Seed',            emoji:'🌱' },
      cotton_seed:       { label:'Cotton Seed',            emoji:'🪴' },
      maize_seed:        { label:'Hybrid Maize Seed',      emoji:'🌽' },
    };
    const rows = Object.entries(seeds).map(([k,v]) => {
      const def = SEED_LABELS[k] || { label:k, emoji:'🌱' };
      return `<tr>
        <td style="padding:9px 8px;border-bottom:1px solid var(--bd,#eee);font-size:12px">${def.emoji} ${def.label}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--bd,#eee);font-size:14px;font-weight:700;text-align:right;color:var(--fg,#111)">${currencyLabel()} ${v.price.toLocaleString('en-US')}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--bd,#eee);font-size:10px;color:var(--g4,#888)">${v.unit}</td>
        <td style="padding:9px 8px;border-bottom:1px solid var(--bd,#eee);font-size:10px;color:var(--g4,#888)">${v.note||''}</td>
      </tr>`;
    }).join('');
    return `
      <div style="font-size:13px;font-weight:700;color:var(--fg,#222);margin-bottom:8px">🌱 Seed Retail Prices (kissanghar.pk)</div>
      <div style="background:#fff8e1;border-radius:8px;padding:8px 12px;margin-bottom:8px;font-size:11px;color:#856404">
        ⚠️ <strong>Online retail bag prices</strong> — not mandi paddy prices. Use as purchase cost reference only.
      </div>
      <div style="border-radius:12px;overflow:hidden;border:1px solid var(--bd,#e0e0e0);margin-bottom:16px">
        <table style="width:100%;border-collapse:collapse">
          <thead><tr style="background:var(--g1,#f5f5f5)">
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:left;font-weight:600">Seed</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:right;font-weight:600">Price</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:left;font-weight:600">Unit</th>
            <th style="padding:8px;font-size:10px;color:var(--g4,#888);text-align:left;font-weight:600">Source</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  // ── Sell / Hold decision widget ────────────────────────────────
  function _sellHoldHTML(pb07, rice1509) {
    if(!isSouthPunjabMarket() || currencyLabel() !== 'PKR') return '';
    const price = pb07?.price || rice1509?.price;
    if (!price) return '';
    const label = pb07?.price ? 'PB-07' : 'Basmati 1509';
    const trend = pb07?.trend || rice1509?.trend || 'unknown';

    // Kharif 2025/26 context thresholds
    const HOLD_FLOOR  = 4500;
    const SELL_CEIL   = 5500;

    let signal, color, bg;
    if (price >= SELL_CEIL && trend !== 'up') {
      signal = '🟢 SELL — Price is strong and not rising. Lock in current rate.';
      color = '#1b5e20'; bg = '#e8f5e9';
    } else if (price >= SELL_CEIL && trend === 'up') {
      signal = '⏳ HOLD SHORT — Price strong and still rising. Hold if storage secured.';
      color = '#856404'; bg = '#fff8e1';
    } else if (price < HOLD_FLOOR) {
      signal = '🔴 HOLD — Price below floor threshold. Do not sell unless urgent liquidity needed.';
      color = '#b71c1c'; bg = '#ffebee';
    } else {
      signal = '⚖️ NEUTRAL — Mid-range. Consider selling 50% now, hold 50% for price discovery.';
      color = '#1565c0'; bg = '#e3f2fd';
    }

    return `<div style="background:${bg};border-radius:12px;padding:13px 14px;margin-bottom:16px">
      <div style="font-size:12px;font-weight:700;color:${color};margin-bottom:5px">⚡ Sell / Hold — ${label}</div>
      <div style="font-size:13px;color:${color};font-weight:600;line-height:1.5">${signal}</div>
      <div style="font-size:10px;color:${color};opacity:.7;margin-top:6px">
        Thresholds: Hold below ${currencyLabel()} ${HOLD_FLOOR.toLocaleString('en-US')}/mnd · Consider selling above ${currencyLabel()} ${SELL_CEIL.toLocaleString('en-US')}/mnd.
        Adjust based on your storage cost and outstanding debt position.
      </div>
    </div>`;
  }

  // ── Force refresh ──────────────────────────────────────────────
  async function forceRefresh(containerId = 'market-page-body') {
    _cache = null;
    try { localStorage.removeItem(STORAGE_KEY); } catch(e) {}
    await renderFullPage(containerId);
    // Also re-inject mandi prices into analytics page if visible
    if (typeof renderMandiPricesLive === 'function') renderMandiPricesLive();
  }

  // ── Helper HTML fragments ──────────────────────────────────────
  function _confidenceBadge(c) {
    const m = { high:{ label:'Live', color:'#2e7d32', bg:'#e8f5e9' }, medium:{ label:'Recent', color:'#856404', bg:'#fff8e1' }, low:{ label:'Estimated', color:'#bf360c', bg:'#fbe9e7' } }[c] || { label:'Unknown', color:'#888', bg:'#f5f5f5' };
    return `<span style="font-size:10px;background:${m.bg};color:${m.color};padding:2px 6px;border-radius:10px;font-weight:700">${m.label}</span>`;
  }

  function _loadingHTML(msg) {
    return `<div style="display:flex;align-items:center;gap:10px;padding:14px 0;font-size:12px;color:var(--g4,#888)">
      <div style="width:14px;height:14px;border:2px solid var(--gl,#ccc);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite;flex-shrink:0"></div>
      <span>${msg}</span>
    </div>
    <style>@keyframes spin{to{transform:rotate(360deg)}}</style>`;
  }

  function _errorHTML(msg) {
    return `<div style="background:#ffebee;border-radius:10px;padding:12px 14px">
      <div style="font-size:12px;font-weight:700;color:#c62828;margin-bottom:4px">⚠️ Market Data Unavailable</div>
      <div style="font-size:12px;color:#c62828">${msg}</div>
      <div style="font-size:11px;color:#888;margin-top:8px">No cached prices available. Check internet connection and try again.</div>
      <button onclick="MARKET_INTEL.forceRefresh()" style="margin-top:10px;padding:8px 14px;background:#1976d2;color:#fff;border:none;border-radius:8px;font-size:12px;cursor:pointer;font-family:var(--fn)">🔄 Try Again</button>
    </div>`;
  }

  function _noKeyHTML(mode) {
    const isStrip = mode === 'strip';
    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const providerLabel = (() => {
      const p = (typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.AI_PROVIDERS)
        ? FARM_SETTINGS.AI_PROVIDERS.find(x => x.id === (settings.aiProvider || 'gemini'))
        : null;
      return p ? p.label : 'AI provider';
    })();
    return `<div style="padding:${isStrip ? '8px 0' : '16px'};font-size:12px;color:var(--g4,#888)">
      📊 <strong>Market Intelligence</strong> requires an AI API key to fetch live mandi prices.
      <br><br>
      <a href="#" onclick="typeof showPage !== 'undefined' && showPage('settings');return false"
        style="color:var(--bl,#1976d2);font-weight:600">→ Add API key in ⚙️ Settings</a>
      &nbsp;(${providerLabel} or any other provider) to request prices for ${marketArea() || 'your configured market'}.
    </div>`;
  }

  // ── Init: load cache on module startup ────────────────────────
  (function _init() {
    _cache = _loadCache();
  })();

  // ── Public API ─────────────────────────────────────────────────
  return {
    // Data
    getPrice,               // getPrice('basmati_1509')  → {price,unit,trend,note}|null
    getInput,               // getInput('dap')            → {price,unit,note}|null
    getMandiPrices,         // → { 'Mung Bean': 7800, 'Wheat': 4200, ... }

    // Plan integration
    enrichPlanRow,          // enrichPlanRow('DAP (basal...)') → price|null

    // Activity modal integration
    enrichActivityModal,    // enrichActivityModal('Fertilizer') → inject hint

    // Render
    renderDashStrip,        // renderDashStrip('element-id')
    renderFullPage,         // renderFullPage('element-id')
    forceRefresh,           // forceRefresh() — bypass cache, refetch

    // Cache refresh (public — called by KG_CATALOG and other modules)
    refresh,                // refresh(force?) — fetch if stale, returns cache

    // Cache control
    invalidateCache: () => { _cache = null; try { localStorage.removeItem(STORAGE_KEY); } catch(e) {} },
    getCacheAge:     () => _ageStr(_cache?.ts),
    isCacheStale:    () => _isStale(_cache?.ts),

    // Internal cache accessor — used by KG_CATALOG to read _kgCatalog without a copy
    _getInternalCache: () => _cache,
    isPakistanMarket,
    canUsePakistanFeeds,
    isSouthPunjabMarket,

    // Metadata (for other modules to introspect)
    COMMODITY_DEFS,
    INPUT_DEFS,
  };

})();
// ================================================================
// KG_CATALOG — Kissanghar.pk Full Product Catalog UI
// Reads live._kgCatalog from MARKET_INTEL cache and renders
// full product cards: name, price, packaging, generic, company
// ================================================================
const KG_CATALOG = (() => {
  const CACHE_KEY = 'kg_catalog_ui_v1';
  let _catFilter  = 'all';
  let _loading    = false;

  const CAT_STYLE = {
    'Fertilizers':  { bg:'var(--gp)',  color:'var(--gm)',  border:'var(--gll)', emoji:'🌿' },
    'Pesticides':   { bg:'var(--rl)',  color:'var(--rd)',  border:'#f8bbd0',    emoji:'🧴' },
    'Seeds':        { bg:'var(--bll)', color:'var(--bl)',  border:'#b3d4f0',    emoji:'🌱' },
    'Hybrid Seeds': { bg:'var(--al)',  color:'#856404',    border:'#fde68a',    emoji:'🔬' },
  };

  // Get products from MARKET_INTEL live cache
  function _getProducts() {
    try {
      const cache = MARKET_INTEL?._getInternalCache?.();
      if (cache?._kgCatalog?.length) return cache._kgCatalog;
    } catch(e) {}
    // Fallback: read from localStorage directly (afm_market_v2 is the canonical key)
    try {
      const raw = localStorage.getItem('afm_market_v2');
      if (raw) {
        const d = JSON.parse(raw);
        if (d?._kgCatalog?.length) return d._kgCatalog;
      }
    } catch(e) {}
    return [];
  }

  function render() {
    const listEl  = document.getElementById('kg-product-list');
    const statsEl = document.getElementById('kg-stats');
    const footerEl= document.getElementById('kg-footer');
    if (!listEl) return;

    const products = _getProducts();
    if (!products.length) {
      listEl.innerHTML = `
        <div style="text-align:center;padding:48px 20px;color:var(--g4)">
          <div style="font-size:40px">🛒</div>
          <div style="font-size:13px;margin-top:10px">No catalog data yet.<br>Tap <strong>🔄 Refresh</strong> to fetch from kissanghar.pk</div>
        </div>`;
      return;
    }

    const search = (document.getElementById('kg-search')?.value || '').toLowerCase().trim();

    // Filter
    let filtered = products;
    if (_catFilter !== 'all') filtered = filtered.filter(p => (p.mainCat||p.category) === _catFilter);
    if (search) filtered = filtered.filter(p =>
      (p.name||'').toLowerCase().includes(search) ||
      (p.generic||'').toLowerCase().includes(search) ||
      (p.company||'').toLowerCase().includes(search) ||
      (p.packaging||'').toLowerCase().includes(search)
    );

    // Sort by category then name
    filtered = [...filtered].sort((a,b) => {
      const ca = (a.mainCat||a.category||''), cb = (b.mainCat||b.category||'');
      if (ca !== cb) return ca.localeCompare(cb);
      return (a.name||'').localeCompare(b.name||'');
    });

    // Stats
    const totalByCat = {};
    products.forEach(p => { const c = p.mainCat||p.category||'Other'; totalByCat[c] = (totalByCat[c]||0)+1; });
    if (statsEl) statsEl.textContent =
      `${filtered.length} of ${products.length} products  ·  ` +
      Object.entries(totalByCat).map(([k,v])=>`${k} ${v}`).join(' · ');

    // Footer
    try {
      const raw = localStorage.getItem('afm_market_v2');
      if (raw && footerEl) {
        const d = JSON.parse(raw);
        const ts = d._kgCatalogTs || d.ts;
        if (ts) footerEl.textContent = `Last updated: ${new Date(ts).toLocaleString('en-PK',{timeZone:'Asia/Karachi',hour12:true,hour:'2-digit',minute:'2-digit',day:'numeric',month:'short'})}`;
      }
    } catch(e) {}

    if (!filtered.length) {
      listEl.innerHTML = `<div style="text-align:center;padding:32px;color:var(--g4);font-size:13px">No products match.</div>`;
      return;
    }

    // Group by main category
    const groups = {};
    filtered.forEach(p => {
      const k = p.mainCat||p.category||'Other';
      if (!groups[k]) groups[k] = [];
      groups[k].push(p);
    });

    const catOrder = ['Fertilizers','Pesticides','Seeds','Hybrid Seeds'];
    const orderedGroups = catOrder
      .filter(c => groups[c])
      .map(c => [c, groups[c]])
      .concat(Object.entries(groups).filter(([k]) => !catOrder.includes(k)));

    // ── Table render — one row per product ──────────────────────────
    const tableRows = orderedGroups.map(([cat, items]) => {
      const st = CAT_STYLE[cat] || { bg:'var(--g1)', color:'var(--g7)', border:'var(--g2)', emoji:'📦' };
      const header = `
        <tr>
          <td colspan="5" style="padding:14px 8px 5px;background:transparent;border:none">
            <span style="font-size:11px;font-weight:800;color:var(--g4);text-transform:uppercase;
              letter-spacing:.6px">${st.emoji} ${cat}</span>
            <span style="font-size:10px;font-weight:400;color:var(--g4);margin-left:4px">(${items.length})</span>
          </td>
        </tr>`;
      const rows = items.map((p, i) => {
        const stripe = i % 2 === 0 ? 'background:var(--card)' : 'background:var(--g0,#fafafa)';
        return `
        <tr style="${stripe};border-bottom:1px solid var(--g1)">
          <td style="padding:9px 8px 9px 10px;font-size:12px;font-weight:700;color:var(--g7);
            border-left:3px solid ${st.border};max-width:160px;line-height:1.3">
            ${_esc(p.name)}
          </td>
          <td style="padding:9px 8px;font-size:11px;color:var(--bl);max-width:120px;line-height:1.3">
            ${_esc(p.company) || '<span style="color:var(--g3)">—</span>'}
          </td>
          <td style="padding:9px 8px;font-size:11px;text-align:center;white-space:nowrap">
            ${p.packaging
              ? `<span style="padding:2px 7px;border-radius:8px;background:${st.bg};
                  color:${st.color};font-weight:700;font-size:11px">${_esc(p.packaging)}</span>`
              : '<span style="color:var(--g3)">—</span>'}
          </td>
          <td style="padding:9px 8px;font-size:11px;color:var(--g5);max-width:120px;line-height:1.3">
            ${_esc(p.generic) || '<span style="color:var(--g3)">—</span>'}
          </td>
          <td style="padding:9px 10px 9px 8px;font-size:13px;font-weight:800;color:var(--gd);
            text-align:right;white-space:nowrap">
            ${currencyLabel()}&nbsp;${(p.price||0).toLocaleString()}
          </td>
        </tr>`;
      }).join('');
      return header + rows;
    }).join('');

    listEl.innerHTML = `
      <table style="width:100%;border-collapse:collapse;font-family:var(--fn)">
        <thead>
          <tr style="background:var(--g1);border-bottom:2px solid var(--g2)">
            <th style="padding:8px 8px 8px 10px;font-size:11px;font-weight:700;color:var(--g5);
              text-align:left;white-space:nowrap">Product</th>
            <th style="padding:8px;font-size:11px;font-weight:700;color:var(--g5);
              text-align:left;white-space:nowrap">Company / Brand</th>
            <th style="padding:8px;font-size:11px;font-weight:700;color:var(--g5);
              text-align:center;white-space:nowrap">Pack</th>
            <th style="padding:8px;font-size:11px;font-weight:700;color:var(--g5);
              text-align:left;white-space:nowrap">Active / NPK</th>
            <th style="padding:8px 10px 8px 8px;font-size:11px;font-weight:700;color:var(--g5);
              text-align:right;white-space:nowrap">Price</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>`;
  }

  function _esc(s) {
    return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  function setCat(cat) {
    _catFilter = cat;
    render();
  }

  async function refresh(force = false) {
    if (_loading) return;
    _loading = true;
    const listEl = document.getElementById('kg-product-list');
    if (listEl) listEl.innerHTML = `
      <div style="text-align:center;padding:48px 20px;color:var(--g4)">
        <div style="width:32px;height:32px;border:3px solid var(--gl);border-top-color:transparent;
          border-radius:50%;animation:kgspin .8s linear infinite;margin:0 auto 14px"></div>
        <div style="font-size:13px;font-weight:600">Fetching from kissanghar.pk…</div>
        <div style="font-size:11px;color:var(--g4);margin-top:4px">
          Fertilizers · Pesticides · Seeds · Hybrid Seeds
        </div>
        <style>@keyframes kgspin{to{transform:rotate(360deg)}}</style>
      </div>`;
    try {
      if (force) MARKET_INTEL.invalidateCache();
      await MARKET_INTEL.refresh(force);
      render();
    } catch(e) {
      if (listEl) listEl.innerHTML = `
        <div style="padding:20px 16px;font-size:12px;color:var(--rd)">
          ⚠️ Fetch failed: ${e.message}<br>
          <button onclick="KG_CATALOG.refresh(true)" class="btn-p"
            style="margin-top:10px;width:auto;padding:8px 20px;font-size:12px">Retry</button>
        </div>`;
    }
    _loading = false;
  }

  function init() {
    const products = _getProducts();
    if (products.length) { render(); return; }
    refresh(false);
  }

  return { init, refresh, render, setCat };
})();

// Tab switcher for market page
let _mktTab = 'prices';
function switchMarketTab(tab, el) {
  const catalog = document.getElementById('market-tab-catalog');
  if(tab === 'catalog' && !MARKET_INTEL.canUsePakistanFeeds()) {
    if(catalog) catalog.innerHTML = '<div style="padding:22px 16px;font-size:13px;color:var(--g4)">The Kissanghar catalog is Pakistan-specific and shown only for PKR markets. Add prices from a local supplier for this region.</div>';
  }
  _mktTab = tab;
  document.getElementById('market-tab-prices').classList.toggle('hidden', tab !== 'prices');
  document.getElementById('market-tab-catalog').classList.toggle('hidden', tab !== 'catalog');
  document.querySelectorAll('#market-tabs .section-tab').forEach(t => t.classList.remove('active'));
  if (el) el.classList.add('active');
  if (tab === 'catalog' && MARKET_INTEL.canUsePakistanFeeds()) KG_CATALOG.init();
}

function kgSetCat(cat, el) {
  KG_CATALOG.setCat(cat);
  document.querySelectorAll('[id^="kg-tab-"]').forEach(b => b.classList.remove('active'));
  if (el) el.classList.add('active');
}
