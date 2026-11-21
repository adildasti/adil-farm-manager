// ================================================================
// VILLICUS — settings.js
// Farm identity, region, currency, location, weather coordinates, AI API key
// All stored in localStorage under 'afm_settings' for installed-user compatibility.
// ================================================================

const FARM_SETTINGS = (() => {

  const STORAGE_KEY = 'afm_settings';
  const APP_BRAND = 'Villicus';
  const CURRENCIES = ['PKR','USD','INR','AED','SAR','QAR','KWD','BHD','OMR','GBP','EUR','CHF','CAD','AUD','NZD','BDT','LKR','JPY','CNY','SGD','HKD','THB','MYR','IDR','PHP','KRW','VND','ZAR','NGN','KES','GHS','EGP','TRY','BRL','MXN'];

  const DEFAULTS = {
    farmName:        'My Farm',
    farmSubtitle:    '',           // e.g. "North Block · Lahore"
    ownerName:       'Farm Owner',
    locationName:    '',           // Human-readable location label for weather display
    latitude:        null,
    longitude:       null,
    currency:        'PKR',
    agronomyRegion:  'south-punjab',
    marketCountry:   'Pakistan',
    marketRegion:    '',
    yieldUnit:       'Maund',
    salineWaterMode: false,        // Enables saline blending alerts globally
    season:          '',           // overrides S.season when set
    setupDone:       false,
    // ── AI Provider (user-configurable) ─────────────────────────
    aiProvider:      'gemini',     // gemini | anthropic | deepseek | groq | custom
    aiApiKey:        '',           // API key for selected provider
    aiApiUrl:        '',           // Custom endpoint URL (used when provider = custom)
    aiModel:         '',           // Custom model name (optional override)
    // Legacy — kept for backward compat, maps to aiApiKey on load
    anthropicKey:    '',
  };

  // Provider presets — URL, default model, key format hint, free tier note
  const AI_PROVIDERS = [
    {
      id:       'gemini',
      label:    'Google Gemini',
      emoji:    '✨',
      url:      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
      model:    'gemini-2.0-flash',
      keyHint:  'AIza…',
      keyCheck: k => k.startsWith('AIza'),
      freeNote: 'Free — 1,500 req/day · No card needed · aistudio.google.com → Get API Key',
      webSearch: true,
    },
    {
      id:       'groq',
      label:    'Groq (Llama)',
      emoji:    '⚡',
      url:      'https://api.groq.com/openai/v1/chat/completions',
      model:    'llama-3.3-70b-versatile',
      keyHint:  'gsk_…',
      keyCheck: k => k.startsWith('gsk_'),
      freeNote: 'Free tier · Fast · console.groq.com → API Keys → Create',
      webSearch: false,
    },
    {
      id:       'deepseek',
      label:    'DeepSeek',
      emoji:    '🔍',
      url:      'https://api.deepseek.com/v1/chat/completions',
      model:    'deepseek-chat',
      keyHint:  'sk-…',
      keyCheck: k => k.length > 10,
      freeNote: 'Free credits on signup · platform.deepseek.com → API Keys',
      webSearch: false,
    },
    {
      id:       'anthropic',
      label:    'Anthropic Claude',
      emoji:    '🤖',
      url:      'https://api.anthropic.com/v1/messages',
      model:    'claude-sonnet-4-20250514',
      keyHint:  'sk-ant-…',
      keyCheck: k => k.startsWith('sk-ant-'),
      freeNote: 'Paid — $5 free credit on signup · console.anthropic.com → API Keys',
      webSearch: true,
    },
    {
      id:       'custom',
      label:    'Custom / Other',
      emoji:    '🔧',
      url:      '',
      model:    '',
      keyHint:  'Your API key',
      keyCheck: k => k.length > 4,
      freeNote: 'Any OpenAI-compatible endpoint (LM Studio, Ollama, etc.)',
      webSearch: false,
    },
  ];

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const stored = JSON.parse(raw);
        const merged = Object.assign({}, DEFAULTS, stored);
        if (merged.currency === 'Rs') merged.currency = 'PKR'; // Same stored values; update only the display label.
        // Migrate legacy anthropicKey → aiApiKey if new fields not yet set
        if (!merged.aiApiKey && merged.anthropicKey) {
          merged.aiApiKey    = merged.anthropicKey;
          merged.aiProvider  = 'anthropic';
        }
        return merged;
      }
    } catch(e) {}
    return Object.assign({}, DEFAULTS);
  }

  function save(settings) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch(e) {
      console.warn('[settings] save failed:', e);
    }
  }

  let _settings = load();

  function get(key) {
    return key ? _settings[key] : Object.assign({}, _settings);
  }

  function set(key, value) {
    _settings[key] = value;
    save(_settings);
    applyToDOM();
    notifySettingsChanged([key]);
  }

  function setAll(obj) {
    Object.assign(_settings, obj);
    save(_settings);
    applyToDOM();
    notifySettingsChanged(Object.keys(obj || {}));
  }

  function notifySettingsChanged(keys) {
    const relevant = ['farmName','farmSubtitle','ownerName','locationName','latitude','longitude','currency','season','agronomyRegion','marketCountry','marketRegion'];
    if(!keys.some(k => relevant.includes(k))) return;
    if(typeof AFM_CLOUD !== 'undefined' && typeof S !== 'undefined') AFM_CLOUD.scheduleSync(S);
    if(keys.some(k => ['currency','marketCountry','marketRegion','agronomyRegion','locationName'].includes(k))) {
      if(typeof MARKET_INTEL !== 'undefined') {
        MARKET_INTEL.invalidateCache();
        if(typeof renderDash === 'function') MARKET_INTEL.renderDashStrip();
        if(document.getElementById('page-market')?.classList.contains('active')) MARKET_INTEL.renderFullPage();
      }
      if(typeof renderCropSuggestions === 'function') renderCropSuggestions('kharif');
      if(typeof renderMandiPrices === 'function' && document.getElementById('mandi-list')) renderMandiPrices();
      if(typeof renderPlanner === 'function' && document.getElementById('planner-wrap')) renderPlanner();
      if(typeof renderDash === 'function') renderDash();
      if(typeof renderLedger === 'function' && document.getElementById('ledger-list')) renderLedger();
      if(typeof renderSettlementPage === 'function' && document.getElementById('settlement-page')) renderSettlementPage();
      if(typeof CROP_TRACKER !== 'undefined') {
        CROP_TRACKER.renderDashStrip();
        if(document.getElementById('page-tracker')?.classList.contains('active')) CROP_TRACKER.renderTrackerPage();
      }
    }
  }

  // ── Apply identity to visible DOM elements ──────────────────────
  function applyToDOM() {
    const name = _settings.farmName || 'My Farm';
    const sub  = _settings.farmSubtitle || _settings.locationName || name;

    // App title
    const appNameEl = document.querySelector('.app-name');
    if (appNameEl) appNameEl.innerHTML = 'Villi<span>cus</span>';

    // Header subtitle
    const subEl = document.querySelector('.hdr-sub');
    if (subEl) subEl.textContent = sub || 'My Farm';

    // Page title
    document.title = `${APP_BRAND} · ${name}`;

    // Install banner text
    const bannerText = document.getElementById('install-banner-text');
    if (bannerText) bannerText.textContent = '📲 Install ' + APP_BRAND + ' for offline use';

    // Weather location label
    const wxLocEl = document.getElementById('wx-location-label');
    if (wxLocEl) wxLocEl.textContent = _settings.locationName || 'Farm Location';

    const wxForecastTitle = document.querySelector('.wx-forecast-title');
    if (wxForecastTitle) wxForecastTitle.textContent = '7-Day Outlook — ' + (_settings.locationName || 'Farm Location');
    applyCurrencyLabelText(document.body);
    if(!window._fasorixCurrencyObserver && document.body) {
      window._fasorixCurrencyObserver = new MutationObserver(records => records.forEach(record => {
        record.addedNodes.forEach(node => applyCurrencyLabelText(node));
        if(record.type === 'characterData') applyCurrencyLabelText(record.target);
      }));
      window._fasorixCurrencyObserver.observe(document.body, {childList:true,subtree:true,characterData:true});
    }
  }

  function applyCurrencyLabelText(root) {
    if(!root) return;
    const label = String(_settings.currency || 'PKR');
    const labelSelector = 'label,th,.fl,.cdl,.fsl,.hr-stat-lbl,.settings-card-title,.stat-val,.dsr-amt,.hr-badge-cost,[data-currency-label]';
    if(root.nodeType === 3) {
      const parent = root.parentElement;
      if(parent && parent.closest(labelSelector) && !parent.closest('script,style,textarea,input,code,pre,[data-preserve-currency-label]')) {
        const source = root.__fasorixCurrencySource || root.nodeValue;
        if(/\bRs\b/.test(source)) {
          root.__fasorixCurrencySource = source;
          const next = source.replace(/\bRs\b/g,label);
          if(root.nodeValue !== next) root.nodeValue = next;
        } else if(root.__fasorixCurrencySource) {
          root.nodeValue = source;
          delete root.__fasorixCurrencySource;
        }
      }
      return;
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let node;
    while((node = walker.nextNode())) {
      const parent = node.parentElement;
      if(!parent || !parent.closest(labelSelector) || parent.closest('script,style,textarea,input,code,pre,[data-preserve-currency-label]')) continue;
      if(/\bRs\b/.test(node.__fasorixCurrencySource || node.nodeValue) || node.__fasorixCurrencySource) nodes.push(node);
    }
    nodes.forEach(n => {
      const source = n.__fasorixCurrencySource || n.nodeValue;
      if(/\bRs\b/.test(source)) {
        n.__fasorixCurrencySource = source;
        const next = source.replace(/\bRs\b/g,label);
        if(n.nodeValue !== next) n.nodeValue = next;
      } else if(n.__fasorixCurrencySource) {
        n.nodeValue = source;
        delete n.__fasorixCurrencySource;
      }
    });
    if(root.querySelectorAll) root.querySelectorAll('[placeholder],[title],[aria-label]').forEach(el => {
      if(el.closest('script,style,textarea,input,code,pre,[data-preserve-currency-label]')) return;
      el.__fasorixCurrencyAttrs = el.__fasorixCurrencyAttrs || {};
      ['placeholder','title','aria-label'].forEach(attr => {
        const current=el.getAttribute(attr);
        const source=el.__fasorixCurrencyAttrs[attr] || current;
        if(source && /\bRs\b/.test(source)) {
          el.__fasorixCurrencyAttrs[attr] = source;
          el.setAttribute(attr,source.replace(/\bRs\b/g,label));
        }
      });
    });
  }

  // ── Geocode a place name → {lat, lon, displayName} via Nominatim (free, no key) ──
  async function geocodeName(query) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=3&addressdetails=1`;
      const res = await fetch(url, { headers: { 'Accept-Language': 'en', 'User-Agent': 'FarmManagerPWA/1.0' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      return data.map(r => ({
        lat:         parseFloat(r.lat),
        lon:         parseFloat(r.lon),
        displayName: r.display_name.split(',').slice(0,3).join(', '),
      }));
    } catch(e) {
      console.warn('[settings] geocode failed:', e);
      return [];
    }
  }

  // ── Get device GPS coordinates ──────────────────────────────────
  function detectGPS() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) { reject(new Error('Geolocation not supported')); return; }
      navigator.geolocation.getCurrentPosition(
        pos => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        err => reject(err),
        { enableHighAccuracy: false, timeout: 8000 }
      );
    });
  }

  // ── Reverse geocode lat/lon → place name ──────────────────────────
  async function reverseGeocode(lat, lon) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=10&addressdetails=1`;
      const res = await fetch(url, { headers: { 'Accept-Language': 'en', 'User-Agent': 'FarmManagerPWA/1.0' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const a = data.address || {};
      const name = a.village || a.town || a.city || a.county || a.state || 'Your Location';
      const state = a.state || '';
      return name + (state && state !== name ? ', ' + state : '');
    } catch(e) {
      return 'Farm Location';
    }
  }

  // ── Is setup complete? ──────────────────────────────────────────
  function isSetupDone() {
    return _settings.setupDone && !!_settings.latitude && !!_settings.longitude;
  }

  // ── Build weather URL dynamically from settings ─────────────────
  function buildWeatherURL() {
    const lat = _settings.latitude  || 30.7;
    const lon = _settings.longitude || 70.65;
    return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      `&current=temperature_2m,relative_humidity_2m,apparent_temperature,` +
      `precipitation,weather_code,wind_speed_10m,wind_direction_10m,uv_index` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,` +
      `precipitation_sum,wind_speed_10m_max,uv_index_max,precipitation_probability_max` +
      `&timezone=auto&forecast_days=7`;
  }

  // ── Render settings page ────────────────────────────────────────
  function renderSettingsPage() {
    const el = document.getElementById('settings-page-body');
    if (!el) return;

    const s = _settings;
    const hasKey    = !!s.aiApiKey;
    const hasCoords = !!s.latitude && !!s.longitude;
    const provider  = AI_PROVIDERS.find(p => p.id === s.aiProvider) || AI_PROVIDERS[0];

    // Build provider option cards
    const providerCards = AI_PROVIDERS.map(p => `
      <div onclick="FARM_SETTINGS.selectProvider('${p.id}')"
        style="border:2px solid ${s.aiProvider===p.id ? 'var(--gl)' : 'var(--g2)'};
               background:${s.aiProvider===p.id ? 'var(--gp)' : '#fff'};
               border-radius:10px;padding:10px 12px;cursor:pointer;margin-bottom:7px;
               transition:all .15s">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:3px">
          <span style="font-size:16px">${p.emoji}</span>
          <span style="font-size:13px;font-weight:700;color:${s.aiProvider===p.id ? 'var(--gm)' : 'var(--g7)'}">${p.label}</span>
          ${s.aiProvider===p.id ? '<span style="margin-left:auto;font-size:10px;background:var(--gm);color:#fff;padding:2px 7px;border-radius:10px;font-weight:700">Selected</span>' : ''}
        </div>
        <div style="font-size:11px;color:var(--g4);line-height:1.5">${p.freeNote}</div>
        ${p.webSearch ? '<div style="font-size:10px;color:#1565c0;margin-top:3px;font-weight:600">🔍 Supports live web search for mandi prices</div>' : '<div style="font-size:10px;color:#856404;margin-top:3px">📋 Paste-and-parse mode for prices (no web search)</div>'}
      </div>`).join('');

    // Auto-fill URL from selected provider (or custom)
    const currentUrl   = s.aiApiUrl   || provider.url   || '';
    const currentModel = s.aiModel    || provider.model  || '';

    el.innerHTML = `
      <!-- Farm Identity -->
      <div class="settings-card">
        <div class="settings-card-title">🏡 Farm Identity</div>
        <div class="fg">
          <label class="fl">Farm Name</label>
          <input class="fi" id="st-farmname" value="${esc(s.farmName)}" placeholder="e.g. Khan Farms, Green Valley">
        </div>
        <div class="fg">
          <label class="fl">Location Label <span style="font-size:10px;color:var(--g4)">(shown in header)</span></label>
          <input class="fi" id="st-subtitle" value="${esc(s.farmSubtitle || s.locationName)}" placeholder="e.g. Town, region">
        </div>
        <div class="fg">
          <label class="fl">Your Name / Owner</label>
          <input class="fi" id="st-ownername" value="${esc(s.ownerName)}" placeholder="Your name">
        </div>
        <div class="fg">
          <label class="fl">Season Label <span style="font-size:10px;color:var(--g4)">(leave blank = automatic)</span></label>
          <input class="fi" id="st-season" value="${esc(s.season || '')}" placeholder="Automatic: ${esc(typeof afmDefaultSeason === 'function' ? afmDefaultSeason() : 'Kharif / Rabi')}">
        </div>
        <div class="fg">
          <label class="fl">Currency</label>
          <select class="fsel" id="st-currency">${CURRENCIES.map(c=>`<option value="${c}" ${s.currency===c?'selected':''}>${c}</option>`).join('')}${CURRENCIES.includes(s.currency)?'':`<option value="${esc(s.currency)}" selected>${esc(s.currency)}</option>`}</select>
          <div style="font-size:10px;color:var(--g4);margin-top:4px">This changes the label shown with amounts. Existing numbers are not converted.</div>
        </div>
        <div class="fg">
          <label class="fl">Agronomy Region</label>
          <select class="fsel" id="st-agronomy-region"><option value="south-punjab" ${s.agronomyRegion!=='other'?'selected':''}>South Punjab guidance</option><option value="other" ${s.agronomyRegion==='other'?'selected':''}>Other region · local advice only</option></select>
          <div style="font-size:10px;color:var(--g4);margin-top:4px">Local crop calendars and thresholds are used only for South Punjab.</div>
        </div>
        <div class="fg">
          <label class="fl">Market Country</label>
          <select class="fsel" id="st-market-country">${['Pakistan','India','United States','Canada','Australia','United Arab Emirates','United Kingdom','Other'].map(c=>`<option ${s.marketCountry===c?'selected':''}>${c}</option>`).join('')}</select>
        </div>
        <div class="fg">
          <label class="fl">Market Area</label>
          <input class="fi" id="st-market-region" value="${esc(s.marketRegion || s.locationName)}" placeholder="City, district, or market area">
        </div>
        <button class="btn-p mt8" onclick="FARM_SETTINGS.saveIdentity()">💾 Save Identity</button>
      </div>

      <!-- Location / Weather -->
      <div class="settings-card">
        <div class="settings-card-title">📍 Farm Location &amp; Weather</div>
        <div style="font-size:12px;color:var(--g4);margin-bottom:10px;line-height:1.5">
          Your coordinates are used for live weather from Open-Meteo (free, no account needed).
          Tip: GPS detect is fastest.
        </div>

        ${hasCoords ? `<div style="background:var(--gp);border-radius:8px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:var(--gm);font-weight:600">
          ✅ Current: ${esc(s.locationName || 'Set')} (${(s.latitude||0).toFixed(4)}°, ${(s.longitude||0).toFixed(4)}°)
        </div>` : `<div style="background:var(--al);border-radius:8px;padding:9px 12px;margin-bottom:10px;font-size:12px;color:#856404">
          ⚠️ Location not set — weather will use default coordinates
        </div>`}

        <button class="btn-p" style="width:100%;margin-bottom:8px" onclick="FARM_SETTINGS.detectAndSetGPS()">
          📡 Auto-Detect GPS Location
        </button>

        <div style="font-size:12px;color:var(--g4);text-align:center;margin-bottom:8px">— or search manually —</div>

        <div style="display:flex;gap:8px;margin-bottom:8px">
          <input class="fi" id="st-location-search" placeholder="Type city / village name..." style="flex:1">
          <button class="btn-s" style="white-space:nowrap" onclick="FARM_SETTINGS.searchLocation()">Search</button>
        </div>
        <div id="st-location-results"></div>

        <div class="frow" style="margin-top:8px">
          <div class="fg"><label class="fl">Latitude</label><input class="fi" id="st-lat" type="number" step="0.0001" value="${s.latitude||''}" placeholder="30.7000"></div>
          <div class="fg"><label class="fl">Longitude</label><input class="fi" id="st-lon" type="number" step="0.0001" value="${s.longitude||''}" placeholder="70.6500"></div>
        </div>
        <div class="fg"><label class="fl">Location Name <span style="font-size:10px;color:var(--g4)">(for weather display)</span></label><input class="fi" id="st-locname" value="${esc(s.locationName)}" placeholder="e.g. Town, region"></div>

        <div class="fg" style="margin-top:6px">
          <label style="display:flex;align-items:center;gap:10px;cursor:pointer;font-size:13px">
            <input type="checkbox" id="st-saline" ${s.salineWaterMode?'checked':''} style="width:16px;height:16px;accent-color:var(--bl)">
            <span><strong>Saline tubewell water mode</strong><br><span style="font-size:11px;color:var(--g4)">Enables saline blending alerts for irrigation on all rice cycles</span></span>
          </label>
        </div>

        <button class="btn-p mt8" onclick="FARM_SETTINGS.saveLocation()">💾 Save Location</button>
      </div>

      <!-- AI Provider -->
      <div class="settings-card">
        <div class="settings-card-title">🧠 AI Provider</div>
        <div style="font-size:12px;color:var(--g4);margin-bottom:12px;line-height:1.6">
          Powers Farm Intelligence and live market price fetching.
          Pick any provider below — your key and URL are stored only on this device.
          All free-tier options work with no credit card.
        </div>

        <!-- Provider selector cards -->
        <div style="font-size:11px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin-bottom:7px">Step 1 — Choose Provider</div>
        ${providerCards}

        <!-- Key input -->
        <div style="font-size:11px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin:12px 0 7px">Step 2 — Paste API Key</div>
        ${hasKey ? `<div style="background:var(--gp);border-radius:8px;padding:9px 12px;margin-bottom:8px;font-size:12px;color:var(--gm);font-weight:600">
          ✅ Key saved for ${esc(provider.label)} (${s.aiApiKey.slice(0,8)}…)
        </div>` : `<div style="background:var(--al);border-radius:8px;padding:9px 12px;margin-bottom:8px;font-size:12px;color:#856404">
          ⚠️ No key — AI features will run in static mode
        </div>`}
        <div class="fg">
          <label class="fl">API Key <span style="font-size:10px;color:var(--g4)">placeholder: ${esc(provider.keyHint)}</span></label>
          <input class="fi" id="st-aikey" type="password" value="${esc(s.aiApiKey)}" placeholder="${esc(provider.keyHint)}" autocomplete="off">
        </div>

        <!-- URL override (shown for custom, collapsible for others) -->
        <div style="font-size:11px;font-weight:700;color:var(--g4);text-transform:uppercase;letter-spacing:.5px;margin:12px 0 7px">
          Step 3 — API Endpoint URL
          ${s.aiProvider !== 'custom' ? '<span style="font-weight:400;text-transform:none;font-size:10px"> (auto-filled · change only if needed)</span>' : ''}
        </div>
        <div class="fg">
          <label class="fl">Endpoint URL</label>
          <input class="fi" id="st-aiurl" value="${esc(currentUrl)}" placeholder="https://…" style="font-size:11px">
        </div>

        <!-- Model override -->
        <div class="fg">
          <label class="fl">Model <span style="font-size:10px;color:var(--g4)">(leave blank for default)</span></label>
          <input class="fi" id="st-aimodel" value="${esc(s.aiModel || '')}" placeholder="${esc(provider.model)}" style="font-size:12px">
        </div>

        <div style="display:flex;gap:8px;margin-top:10px">
          <button class="btn-p" style="flex:1" onclick="FARM_SETTINGS.saveAIConfig()">🔑 Save AI Config</button>
          ${hasKey ? `<button class="btn-s" onclick="FARM_SETTINGS.clearAIConfig()">🗑 Clear</button>` : ''}
        </div>

        <!-- Per-provider get-key instructions -->
        <div style="margin-top:12px;background:var(--g1);border-radius:9px;padding:11px 13px">
          <div style="font-size:11px;font-weight:700;color:var(--g7);margin-bottom:6px">How to get a free key for ${esc(provider.label)}:</div>
          <div style="font-size:11px;color:var(--g4);line-height:1.8" id="st-provider-instructions"></div>
        </div>
      </div>

      <!-- Accounts and Cloud Sync -->
      <div class="settings-card">
        <div class="settings-card-title">☁️ Account &amp; Cloud Sync</div>
        <div style="font-size:12px;color:var(--g4);line-height:1.5;margin-bottom:9px">Create an account with your Supabase project to sync this farm across devices. Your farm data remains available offline.</div>
        <div class="fg"><label class="fl">Supabase Project URL</label><input class="fi" id="st-cloud-url" value="${esc(s.supabaseUrl||'')}" placeholder="https://your-project.supabase.co" autocomplete="url"></div>
        <div class="fg"><label class="fl">Supabase Publishable / Anon Key</label><input class="fi" id="st-cloud-key" value="${esc(s.supabaseAnonKey||'')}" placeholder="sb_publishable_…" autocomplete="off"></div>
        <button class="btn-p mt8" onclick="FARM_SETTINGS.saveCloudConfig()">Save Cloud Project</button>
        <div style="border-top:1px solid var(--g1);margin:12px 0"></div>
        <div id="afm-cloud-status" style="font-size:12px;color:var(--g4);line-height:1.5;margin-bottom:8px">Checking account…</div>
        <div class="fg"><label class="fl">Email</label><input class="fi" type="email" id="st-cloud-email" placeholder="you@example.com" autocomplete="username"></div>
        <div class="fg"><label class="fl">Password</label><input class="fi" type="password" id="st-cloud-password" placeholder="Password" autocomplete="current-password"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn-p" onclick="AFM_CLOUD.signIn()">Sign In</button>
          <button class="btn-s" onclick="AFM_CLOUD.signUp()">Create Account</button>
          <button class="btn-s" onclick="AFM_CLOUD.signOut()">Sign Out</button>
          <button class="btn-s" onclick="AFM_CLOUD.syncNow()">Sync Now</button>
        </div>
        <div id="afm-cloud-conflict" style="margin-top:8px"></div>
      </div>

      <!-- Setup Status -->
      <div class="settings-card" style="background:${isSetupDone() ? 'var(--gp)' : 'var(--al)'}">
        <div style="font-size:14px;font-weight:700;color:${isSetupDone() ? 'var(--gm)' : '#856404'}">
          ${isSetupDone() ? '✅ Setup Complete' : '⚠️ Setup Incomplete'}
        </div>
        <div style="font-size:12px;margin-top:4px;color:${isSetupDone() ? 'var(--gd)' : '#a05e00'}">
          ${isSetupDone()
            ? `Farm: ${esc(s.farmName)} · Location: ${esc(s.locationName)} · AI: ${hasKey ? esc(provider.label) + ' active' : 'No key (static mode)'}`
            : 'Set farm name and location to complete setup. AI key is optional.'}
        </div>
      </div>
    `;

    // Inject provider-specific instructions
    _renderProviderInstructions(s.aiProvider);
    if (typeof AFM_CLOUD !== 'undefined') AFM_CLOUD.renderControls();
  }

  function esc(str) {
    if (!str) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  }

  // ── Action: GPS detect ─────────────────────────────────────────
  async function detectAndSetGPS() {
    const btn = document.querySelector('[onclick="FARM_SETTINGS.detectAndSetGPS()"]');
    if (btn) btn.textContent = '📡 Detecting…';
    try {
      const pos = await detectGPS();
      const name = await reverseGeocode(pos.lat, pos.lon);

      // Fill in fields
      const latEl = document.getElementById('st-lat');
      const lonEl = document.getElementById('st-lon');
      const nameEl = document.getElementById('st-locname');
      const subEl = document.getElementById('st-subtitle');
      if (latEl) latEl.value = pos.lat.toFixed(6);
      if (lonEl) lonEl.value = pos.lon.toFixed(6);
      if (nameEl) nameEl.value = name;
      if (subEl && !subEl.value) subEl.value = name;

      if (btn) btn.textContent = '✅ Location Detected';
      if (typeof toast === 'function') toast('📍 Location detected: ' + name);
    } catch(e) {
      if (btn) btn.textContent = '📡 Auto-Detect GPS Location';
      if (typeof toast === 'function') toast('⚠️ GPS failed: ' + (e.message || 'Permission denied'));
    }
  }

  // ── Action: search location ─────────────────────────────────────
  async function searchLocation() {
    const query = document.getElementById('st-location-search')?.value?.trim();
    if (!query) { if (typeof toast === 'function') toast('⚠️ Enter a location name'); return; }
    if (typeof toast === 'function') toast('🔍 Searching…');
    const results = await geocodeName(query);
    const resEl = document.getElementById('st-location-results');
    if (!resEl) return;
    if (!results.length) {
      resEl.innerHTML = '<div style="font-size:12px;color:var(--rd);padding:6px 0">No results found. Try a different name.</div>';
      return;
    }
    resEl.innerHTML = results.map((r, i) => `
      <div style="display:flex;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--g1);cursor:pointer" onclick="FARM_SETTINGS.selectGeoResult(${r.lat}, ${r.lon}, '${esc(r.displayName)}')">
        <div style="font-size:20px">📍</div>
        <div>
          <div style="font-size:13px;font-weight:600">${esc(r.displayName)}</div>
          <div style="font-size:11px;color:var(--g4)">${r.lat.toFixed(4)}°N, ${r.lon.toFixed(4)}°E</div>
        </div>
      </div>`).join('');
  }

  function selectGeoResult(lat, lon, displayName) {
    const latEl = document.getElementById('st-lat');
    const lonEl = document.getElementById('st-lon');
    const nameEl = document.getElementById('st-locname');
    const subEl = document.getElementById('st-subtitle');
    if (latEl) latEl.value = lat;
    if (lonEl) lonEl.value = lon;
    if (nameEl) nameEl.value = displayName;
    if (subEl && !subEl.value) subEl.value = displayName;
    const resEl = document.getElementById('st-location-results');
    if (resEl) resEl.innerHTML = `<div style="background:var(--gp);border-radius:8px;padding:8px 12px;font-size:12px;color:var(--gm);margin-top:4px">✅ Selected: ${esc(displayName)}</div>`;
    if (typeof toast === 'function') toast('📍 Selected: ' + displayName);
  }

  // ── Action: save identity ───────────────────────────────────────
  function saveIdentity() {
    const farmName  = document.getElementById('st-farmname')?.value?.trim() || '';
    const sub       = document.getElementById('st-subtitle')?.value?.trim() || '';
    const ownerName = document.getElementById('st-ownername')?.value?.trim() || '';
    const season    = document.getElementById('st-season')?.value?.trim() || '';
    const currency  = document.getElementById('st-currency')?.value?.trim() || 'PKR';
    const agronomyRegion = document.getElementById('st-agronomy-region')?.value || 'south-punjab';
    const marketCountry = document.getElementById('st-market-country')?.value || 'Pakistan';
    const marketRegion = document.getElementById('st-market-region')?.value?.trim() || '';

    if (!farmName) { if (typeof toast === 'function') toast('⚠️ Enter farm name'); return; }

    // A blank season clears any manual override, so the label follows the calendar again
    setAll({ farmName, farmSubtitle: sub, ownerName, season, currency, agronomyRegion, marketCountry, marketRegion });

    if (typeof S !== 'undefined') S.season = season || (typeof afmDefaultSeason === 'function' ? afmDefaultSeason() : S.season);

    applyToDOM();
    if (typeof toast === 'function') toast('✅ Farm identity saved');
    renderSettingsPage();
  }

  // ── Action: save location ───────────────────────────────────────
  function saveLocation() {
    const lat = parseFloat(document.getElementById('st-lat')?.value);
    const lon = parseFloat(document.getElementById('st-lon')?.value);
    const locName = document.getElementById('st-locname')?.value?.trim() || '';
    const subtitle = document.getElementById('st-subtitle')?.value?.trim() || '';
    const saline = document.getElementById('st-saline')?.checked || false;

    if (!lat || !lon || isNaN(lat) || isNaN(lon)) {
      if (typeof toast === 'function') toast('⚠️ Enter valid coordinates or use GPS detect');
      return;
    }

    setAll({
      latitude:        lat,
      longitude:       lon,
      locationName:    locName || subtitle,
      marketRegion:    _settings.marketRegion || locName || subtitle,
      farmSubtitle:    subtitle || locName,
      salineWaterMode: saline,
      setupDone:       true,
    });

    // Invalidate weather cache so new coords are used
    if (typeof window._wxCache !== 'undefined') window._wxCache = null;
    if (typeof window._wxCacheTime !== 'undefined') window._wxCacheTime = 0;

    applyToDOM();
    if (typeof toast === 'function') toast('✅ Location saved — weather will reload');
    renderSettingsPage();
  }

  // ── Action: select provider (updates UI immediately) ───────────
  function selectProvider(providerId) {
    const p = AI_PROVIDERS.find(x => x.id === providerId);
    if (!p) return;
    _settings.aiProvider = providerId;
    // Auto-fill URL and model if not custom-overridden
    if (!_settings.aiApiUrl || AI_PROVIDERS.some(x => x.url === _settings.aiApiUrl)) {
      _settings.aiApiUrl = p.url;
    }
    if (!_settings.aiModel || AI_PROVIDERS.some(x => x.model === _settings.aiModel)) {
      _settings.aiModel = p.model;
    }
    save(_settings);
    renderSettingsPage();
  }

  // ── Action: save full AI config ─────────────────────────────────
  function saveAIConfig() {
    const key   = document.getElementById('st-aikey')?.value?.trim()   || '';
    const url   = document.getElementById('st-aiurl')?.value?.trim()   || '';
    const model = document.getElementById('st-aimodel')?.value?.trim() || '';

    // Validate key format against selected provider
    const p = AI_PROVIDERS.find(x => x.id === _settings.aiProvider) || AI_PROVIDERS[0];
    if (key && !p.keyCheck(key)) {
      if (typeof toast === 'function') toast(`⚠️ Key format looks wrong for ${p.label} — double-check`);
      // Don't block — user may know better; just warn
    }

    setAll({
      aiApiKey:  key,
      aiApiUrl:  url  || p.url,
      aiModel:   model || p.model,
      // Keep legacy field in sync for ai-intelligence.js backward compat
      anthropicKey: _settings.aiProvider === 'anthropic' ? key : _settings.anthropicKey,
    });

    // Invalidate market cache so next fetch uses new provider
    if (typeof MARKET_INTEL !== 'undefined') MARKET_INTEL.invalidateCache();

    if (typeof toast === 'function') toast(key ? `✅ ${p.label} config saved` : '✅ Config cleared');
    renderSettingsPage();
  }

  // ── Action: clear AI config ─────────────────────────────────────
  function clearAIConfig() {
    if (!confirm('Remove AI key and config? Intelligence features revert to static mode.')) return;
    setAll({ aiApiKey: '', aiApiUrl: '', aiModel: '', anthropicKey: '' });
    if (typeof MARKET_INTEL !== 'undefined') MARKET_INTEL.invalidateCache();
    if (typeof toast === 'function') toast('🗑 AI config cleared');
    renderSettingsPage();
  }

  // ── Legacy compatibility wrappers ───────────────────────────────
  function saveAPIKey() { saveAIConfig(); }
  function clearAPIKey() { clearAIConfig(); }

  // ── Render per-provider get-key instructions ────────────────────
  function _renderProviderInstructions(providerId) {
    const el = document.getElementById('st-provider-instructions');
    if (!el) return;
    const instructions = {
      gemini: `1. Go to <a href="https://aistudio.google.com" target="_blank" style="color:var(--bl)">aistudio.google.com</a><br>
               2. Sign in with Google account (free)<br>
               3. Click <strong>Get API Key</strong> → Create API key<br>
               4. Copy the key (starts with AIza…) and paste above<br>
               <strong>Free: 1,500 requests/day · No credit card needed</strong>`,
      groq:   `1. Go to <a href="https://console.groq.com" target="_blank" style="color:var(--bl)">console.groq.com</a><br>
               2. Sign up (free, no card)<br>
               3. API Keys → Create New Key<br>
               4. Copy the key (starts with gsk_…) and paste above<br>
               <strong>Free tier · Very fast Llama inference</strong>`,
      deepseek:`1. Go to <a href="https://platform.deepseek.com" target="_blank" style="color:var(--bl)">platform.deepseek.com</a><br>
               2. Sign up → Dashboard → API Keys<br>
               3. Create key and paste above<br>
               <strong>Free credits on signup</strong>`,
      anthropic:`1. Go to <a href="https://console.anthropic.com" target="_blank" style="color:var(--bl)">console.anthropic.com</a><br>
               2. Sign up → API Keys → Create Key<br>
               3. Key starts with sk-ant-… · Paste above<br>
               <strong>Paid service — add billing before use to avoid account issues</strong>`,
      custom: `Enter any OpenAI-compatible endpoint URL above.<br>
               Works with: LM Studio, Ollama, Azure OpenAI, Together.ai, etc.<br>
               Make sure your endpoint accepts <code>POST /v1/chat/completions</code> format.`,
    };
    el.innerHTML = instructions[providerId] || '';
  }

  // ── First-run setup prompt (shown if setup not done) ────────────
  function maybeShowSetupPrompt() {
    if (_settings.setupDone) return;
    // Show a gentle nudge after 2 seconds
    setTimeout(() => {
      const toast_fn = typeof toast === 'function' ? toast : () => {};
      toast_fn('👋 Welcome! Tap ⚙️ Settings to set your farm name and location.');
    }, 2000);
  }

  // Public API
  return {
    get,
    set,
    setAll,
    load,
    save: () => save(_settings),
    applyToDOM,
    buildWeatherURL,
    isSetupDone,
    detectAndSetGPS,
    searchLocation,
    selectGeoResult,
    saveIdentity,
    saveLocation,
    saveCloudConfig,
    saveAPIKey,
    clearAPIKey,
    saveAIConfig,
    clearAIConfig,
    selectProvider,
    renderSettingsPage,
    maybeShowSetupPrompt,
    // Expose provider list for market-intelligence.js
    AI_PROVIDERS,
  };

  function saveCloudConfig() {
    const supabaseUrl = document.getElementById('st-cloud-url')?.value?.trim() || '';
    const supabaseAnonKey = document.getElementById('st-cloud-key')?.value?.trim() || '';
    if(supabaseUrl && !/^https:\/\//i.test(supabaseUrl)) { if(typeof toast==='function') toast('⚠️ Use an HTTPS Supabase project URL'); return; }
    setAll({supabaseUrl:supabaseUrl.replace(/\/$/,''), supabaseAnonKey});
    if(typeof AFM_CLOUD!=='undefined') AFM_CLOUD.renderControls();
    if(typeof toast==='function') toast('✅ Cloud project settings saved');
  }

})();
