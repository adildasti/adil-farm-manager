// ================================================================
// VILLICUS — ai-intelligence.js
// AI-powered crop advisor using Anthropic Claude API (claude-sonnet-4-20250514)
// Falls back to static ENGINE output when no API key configured.
// ================================================================

const AI_INTEL = (() => {

  let _lastQuery = null;
  let _lastResult = null;
  let _lastResultTime = 0;
  const CACHE_MS = 10 * 60 * 1000; // 10-minute cache

  function escHTML(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ── Build context string from farm state ────────────────────────
  function buildFarmContext() {
    if (typeof S === 'undefined') return '';

    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const farmName = settings.farmName || 'Farm';
    const location = settings.locationName || 'Unknown location';
    const season   = S.season || settings.season || 'Current season';

    // Active cycles
    const activeCycles = (S.cycles || []).filter(c => !['completed','cancelled'].includes(c.status));

    // Get engine state once for cycle stage lookups
    let engineState = null;
    if (typeof ENGINE !== 'undefined') {
      try { engineState = ENGINE.getState?.(); } catch(e) {}
    }

    const cycleLines = activeCycles.map(c => {
      // ENGINE.getState() returns cycles array with per-cycle computed data
      const stageInfo = engineState?.cycles?.find?.(ec => ec.cycleId === c.id);
      const stage = stageInfo?.currentStage || c.status;
      const daysSow = stageInfo?.daysSinceSow;
      return `- ${c.emoji || ''} ${c.crop}: fields [${(c.fields||[]).join(', ')}], status ${stage}${daysSow!=null?' (day '+daysSow+')':''}, harvest target ${c.harvest || 'TBD'}`;
    }).join('\n');

    // Weather snapshot
    let wxSummary = '';
    if (window._wxCache?.current) {
      const c = window._wxCache.current;
      const d = window._wxCache.daily;
      const rain3d = d ? d.precipitation_sum.slice(0,3).reduce((s,v)=>s+v,0).toFixed(1) : '?';
      wxSummary = `Current: ${Math.round(c.temperature_2m)}°C, humidity ${Math.round(c.relative_humidity_2m)}%, wind ${Math.round(c.wind_speed_10m)} km/h. Rain next 3 days: ${rain3d}mm.`;
    } else {
      wxSummary = 'Weather data unavailable (offline or not yet loaded).';
    }

    // Field summary
    const fieldLines = (S.fields || []).slice(0, 8).map(f =>
      `- ${f.name} (${f.location}, ${f.acres}ac, ${f.soil}${f.saline ? ', saline' : ''})`
    ).join('\n');

    // Recent activities (last 7 days)
    const today = todayStr();
    const weekAgo = localDateStr(new Date(Date.now() - 7*86400000));
    const recentActs = (S.activities || [])
      .filter(a => a.date >= weekAgo)
      .slice(0, 10)
      .map(a => `- ${a.date}: ${a.type} on [${(a.fields||[]).join(', ')}]${a.crop?' ('+a.crop+')':''} ${a.note||''}`)
      .join('\n');

    // Alerts from ENGINE if available
    let engineAlerts = '';
    if (typeof ENGINE !== 'undefined') {
      try {
        const engineState = ENGINE.getState?.();
        if (engineState?.alerts?.length) {
          engineAlerts = engineState.alerts.slice(0,5).map(a => `- [${a.level}] ${a.title}: ${a.body}`).join('\n');
        }
      } catch(e) {}
    }

    let khataCtx = '';
    try { if(typeof khAiContext === 'function') khataCtx = khAiContext(); } catch(e) {}

    return `
FARM: ${farmName}
LOCATION: ${location}
SEASON: ${season}
DATE: ${today}

ACTIVE CROP CYCLES:
${activeCycles.length ? cycleLines : '- No active cycles'}

FIELDS:
${fieldLines || '- No fields configured'}

WEATHER:
${wxSummary}

RECENT ACTIVITIES (7 days):
${recentActs || '- None logged'}

ENGINE ALERTS:
${engineAlerts || '- None'}
${khataCtx ? '\n' + khataCtx : ''}
`.trim();
  }

  // ── Build the AI prompt ─────────────────────────────────────────
  function buildPrompt(farmContext) {
    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const area = settings.marketRegion || settings.locationName || settings.marketCountry || 'the farm location';
    const regionalBasis = settings.agronomyRegion === 'south-punjab'
      ? `The selected agronomy profile is South Punjab, Pakistan (${area}).`
      : `The farm is in ${area}, with no built-in regional agronomy profile. Do not assume South Punjab dates, pests, products, or thresholds; use the farm's own records and weather, and ask for local details when needed.`;
    return `You are a precision agriculture advisor for a smallholder farmer. ${regionalBasis} Analyze ALL of the farm data below and provide actionable intelligence.

${farmContext}

CRITICAL RULES — READ BEFORE RESPONDING:
- You MUST give advice for EVERY active crop cycle listed above — do not skip any crop.
- You MUST factor in the weather data (temperature, humidity, wind, upcoming rain) in your advice.
- Name the specific crop AND field in every action point.
- If rain is forecast, factor that into irrigation and spray timing recommendations.
- If no active cycles exist, advise on next seasonal planning for this location.

Provide a farm intelligence report with exactly these sections:

**🔴 IMMEDIATE ACTIONS** (next 24-48 hours — only real urgencies)
List 1-4 specific actions needed now, addressing each active crop. If nothing urgent, write "✅ No urgent actions."

**📅 THIS WEEK**
List 2-5 tasks for the next 7 days covering ALL active crops, scheduled around the weather forecast.

**⚠️ WATCH POINTS**
List 2-4 risks to monitor across ALL crops — pests, weather windows, soil conditions, disease, market timing.

**💡 ONE INSIGHT**
One sentence of agronomic insight specific to this combination of crops and current conditions.

Output rules:
- Keep each bullet to 1-2 lines maximum
- No generic advice — every point must reference actual crop names, field names, or weather values from the data
- Output plain text with the section headers exactly as shown above (bold with ** markers)`;
  }

  // ── Universal AI caller — reads provider/key/url/model from FARM_SETTINGS ──
  async function callAI(prompt) {
    const s        = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const provider = s.aiProvider || 'gemini'; // default matches FARM_SETTINGS DEFAULTS
    const apiKey   = s.aiApiKey   || s.anthropicKey || '';
    const apiUrl   = s.aiApiUrl   || '';
    const model    = s.aiModel    || '';

    // Resolve provider preset for URL / model fallbacks
    const providerPreset = (typeof FARM_SETTINGS !== 'undefined' && FARM_SETTINGS.AI_PROVIDERS)
      ? FARM_SETTINGS.AI_PROVIDERS.find(p => p.id === provider)
      : null;

    if (!apiKey) throw new Error('No AI key — add your API key in ⚙️ Settings');

    // ── Anthropic ──────────────────────────────────────────────────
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
          max_tokens: 800,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        if (resp.status === 401) throw new Error('Invalid Anthropic key — check Settings');
        if (resp.status === 429) throw new Error('Rate limit hit — try again in a minute');
        throw new Error(err?.error?.message || 'Anthropic API error ' + resp.status);
      }
      const data = await resp.json();
      // Join ALL text blocks — multiple blocks can appear with tool use
      const textBlocks = (data.content || []).filter(b => b.type === 'text');
      return textBlocks.map(b => b.text || '').join('\n');
    }

    // ── Gemini ─────────────────────────────────────────────────────
    if (provider === 'gemini') {
      const mdl     = model || providerPreset?.model || 'gemini-2.0-flash';
      const baseUrl = apiUrl || providerPreset?.url ||
        `https://generativelanguage.googleapis.com/v1beta/models/${mdl}:generateContent`;
      const url = baseUrl.includes('?') ? `${baseUrl}&key=${apiKey}` : `${baseUrl}?key=${apiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: 800, temperature: 0.4 },
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        if (resp.status === 400) throw new Error('Invalid Gemini key — check Settings');
        if (resp.status === 429) throw new Error('Gemini rate limit — try again shortly');
        throw new Error(err?.error?.message || 'Gemini error ' + resp.status);
      }
      const data = await resp.json();
      // Gemini may return multiple parts — join all text parts
      const parts = data.candidates?.[0]?.content?.parts || [];
      return parts.map(p => p.text || '').join('\n');
    }

    // ── OpenAI-compatible: Groq, DeepSeek, custom ──────────────────
    const url = apiUrl || providerPreset?.url || '';
    const mdl = model  || providerPreset?.model || '';
    if (!url) throw new Error(`No endpoint URL for "${provider}" — configure in Settings`);

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
      body: JSON.stringify({
        model: mdl,
        max_tokens: 800,
        temperature: 0.4,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      if (resp.status === 401) throw new Error(`Invalid ${provider} key — check Settings`);
      if (resp.status === 429) throw new Error('Rate limit — try again in a minute');
      throw new Error(err?.error?.message || 'API error ' + resp.status);
    }
    const data = await resp.json();
    return data.choices?.[0]?.message?.content || '';
  }

  // ── Parse AI response into structured sections ──────────────────
  function parseAIResponse(text) {
    const sections = [];

    const patterns = [
      { key: 'immediate', marker: 'IMMEDIATE ACTIONS', icon: '🔴', color: '#c62828', bg: '#ffebee' },
      { key: 'thisWeek',  marker: 'THIS WEEK',         icon: '📅', color: '#1565c0', bg: '#e3f2fd' },
      { key: 'watch',     marker: 'WATCH POINTS',      icon: '⚠️', color: '#856404', bg: '#fff8e1' },
      { key: 'insight',   marker: 'ONE INSIGHT',       icon: '💡', color: '#2e7d32', bg: '#e8f5e9' },
    ];

    patterns.forEach((p, idx) => {
      const start = text.indexOf('**' + p.icon + ' ' + p.marker + '**');
      const altStart = text.indexOf(p.icon + ' ' + p.marker);
      const sectionStart = start !== -1 ? start : altStart;
      if (sectionStart === -1) return;

      // Find end of section
      let sectionEnd = text.length;
      for (let j = idx + 1; j < patterns.length; j++) {
        const nextStart1 = text.indexOf('**' + patterns[j].icon + ' ' + patterns[j].marker + '**');
        const nextStart2 = text.indexOf(patterns[j].icon + ' ' + patterns[j].marker);
        const ns = nextStart1 !== -1 ? nextStart1 : nextStart2;
        if (ns !== -1 && ns < sectionEnd) sectionEnd = ns;
      }

      const content = text.slice(sectionStart, sectionEnd)
        .replace(/\*\*.*?\*\*/g, '') // remove bold markers
        .replace(/^.*ACTIONS.*$/m, '')
        .replace(/^.*THIS WEEK.*$/m, '')
        .replace(/^.*WATCH POINTS.*$/m, '')
        .replace(/^.*ONE INSIGHT.*$/m, '')
        .trim();

      sections.push({ ...p, content });
    });

    // Fallback: if parsing failed, show raw text
    if (!sections.length) {
      sections.push({
        key: 'raw', icon: '🧠', marker: 'AI Analysis',
        color: '#2e7d32', bg: '#e8f5e9',
        content: text.substring(0, 600),
      });
    }

    return sections;
  }

  // ── Render sections as HTML ─────────────────────────────────────
  function sectionsToHTML(sections) {
    return sections.map(s => {
      // Split content into lines, format as bullets
      const lines = s.content
        .split('\n')
        .map(l => l.replace(/^[-•*]\s*/, '').trim())
        .filter(Boolean);

      const content = lines.map(l =>
        `<div style="display:flex;gap:6px;margin-bottom:5px;font-size:12px;line-height:1.5;color:#333">
          <span style="flex-shrink:0;opacity:.5">•</span>
          <span>${escHTML(l)}</span>
        </div>`
      ).join('');

      return `
        <div style="background:${s.bg};border-radius:10px;padding:11px 13px;margin-bottom:8px">
          <div style="font-size:12px;font-weight:700;color:${s.color};margin-bottom:6px">${escHTML(s.icon)} ${escHTML(s.marker)}</div>
          ${content || '<div style="font-size:12px;color:#888">—</div>'}
        </div>`;
    }).join('');
  }

  // ── Generate static fallback from ENGINE ───────────────────────
  function staticFallback() {
    if (typeof ENGINE === 'undefined') {
      return `<div style="font-size:12px;color:var(--g4);padding:12px 0">
        ⚙️ Add your Anthropic API key in ⚙️ Settings to enable AI-powered intelligence.
        <br><br>Free account at <a href="https://console.anthropic.com" target="_blank" style="color:var(--bl)">console.anthropic.com</a> →
        API Keys → Create Key.
      </div>`;
    }

    // Use existing ENGINE state
    try {
      const engineHTML = ENGINE.renderEngineDashStrip ? ENGINE.buildDashStripHTML?.() : null;
      if (engineHTML) return engineHTML;
    } catch(e) {}

    return `<div style="font-size:12px;color:var(--g4);padding:8px 0">
      🧠 Farm intelligence computed from local data.
      <br><a href="#" onclick="FARM_SETTINGS && showPage('settings')" style="color:var(--bl)">Add AI key in Settings</a> for live crop analysis.
    </div>`;
  }

  // ── Main render function for dashboard strip ────────────────────
  async function renderDashStrip() {
    const el = document.getElementById('engine-dash-strip');
    if (!el) return;

    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const apiKey = settings.aiApiKey || settings.anthropicKey || '';

    if (!apiKey) {
      el.innerHTML = staticFallback();
      return;
    }

    // Check cache
    const farmContext = buildFarmContext();
    const now = Date.now();
    if (_lastResult && _lastQuery === farmContext && (now - _lastResultTime) < CACHE_MS) {
      el.innerHTML = sectionsToHTML(parseAIResponse(_lastResult));
      return;
    }

    // Show loading state
    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;padding:10px 0;font-size:12px;color:var(--g4)">
        <div style="width:14px;height:14px;border:2px solid var(--gl);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite;flex-shrink:0"></div>
        <span>AI analyzing your farm data…</span>
      </div>
      <style>@keyframes spin{to{transform:rotate(360deg)}}</style>`;

    try {
      const prompt = buildPrompt(farmContext);
      const text = await callAI(prompt);

      _lastQuery = farmContext;
      _lastResult = text;
      _lastResultTime = Date.now();

      el.innerHTML = sectionsToHTML(parseAIResponse(text));

    } catch(err) {
      el.innerHTML = `
        <div style="background:var(--rl);border-radius:10px;padding:11px 13px;margin-bottom:8px">
          <div style="font-size:12px;font-weight:700;color:var(--rd);margin-bottom:4px">⚠️ AI Intelligence Error</div>
          <div style="font-size:12px;color:#c62828">${escHTML(err.message)}</div>
          ${err.message.includes('API key') ? `<div style="margin-top:6px;font-size:11px"><a href="#" onclick="showPage('settings')" style="color:var(--bl)">→ Open Settings to fix</a></div>` : ''}
        </div>
        ${staticFallback()}`;
    }
  }

  // ── Full intelligence page render ────────────────────────────────
  async function renderIntelligencePage() {
    // The engine page content div — always delegate to ENGINE.renderEnginePage first,
    // then overlay AI analysis into the ops section if API key present.
    if (typeof ENGINE !== 'undefined') ENGINE.renderEnginePage?.();

    const el = document.getElementById('engine-page-content');
    if (!el) return;

    const settings = typeof FARM_SETTINGS !== 'undefined' ? FARM_SETTINGS.get() : {};
    const apiKey = settings.aiApiKey || settings.anthropicKey || '';

    if (!apiKey) {
      // ENGINE already rendered — just prepend a quiet setup note
      const note = document.createElement('div');
      note.style.cssText = 'margin:8px 12px;padding:10px 13px;background:var(--al);border-radius:10px;font-size:12px;color:#856404;line-height:1.6';
      note.innerHTML = '🧠 <strong>AI Intelligence disabled</strong> — add your Anthropic API key in ⚙️ Settings to enable live crop analysis on top of this engine output.';
      el.insertBefore(note, el.firstChild);
      return;
    }

    // Inject AI loading banner at top of engine content
    const banner = document.createElement('div');
    banner.id = 'ai-intel-banner';
    banner.style.cssText = 'margin:8px 12px;padding:10px 13px;border-radius:10px;font-size:12px;color:var(--g4);display:flex;align-items:center;gap:8px';
    banner.innerHTML = `<div style="width:13px;height:13px;border:2px solid var(--gl);border-top-color:transparent;border-radius:50%;animation:spin 0.8s linear infinite;flex-shrink:0"></div><span>AI analyzing your farm data…</span><style>@keyframes spin{to{transform:rotate(360deg)}}</style>`;
    el.insertBefore(banner, el.firstChild);

    try {
      const farmContext = buildFarmContext();
      const prompt = buildPrompt(farmContext) + '\n\nThis is the full intelligence page — be more detailed and include specific dates and quantities where relevant.';
      const text = await callAI(prompt);
      const sections = parseAIResponse(text);

      banner.innerHTML = `
        <div style="font-size:11px;color:var(--g4);text-align:right;margin-bottom:6px">
          🤖 AI analysis · ${new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})}
          · <a href="#" onclick="AI_INTEL.renderIntelligencePage()" style="color:var(--bl)">Refresh</a>
        </div>
        ${sectionsToHTML(sections)}`;

      _lastQuery = farmContext;
      _lastResult = text;
      _lastResultTime = Date.now();

    } catch(err) {
      banner.innerHTML = `
        <div style="background:var(--rl);border-radius:10px;padding:11px 13px;width:100%">
          <div style="font-size:12px;font-weight:700;color:var(--rd);margin-bottom:4px">⚠️ AI Error: ${escHTML(err.message)}</div>
          ${err.message.includes('API key') || err.message.includes('401') ? `<a href="#" onclick="showPage('settings')" style="color:var(--bl);font-size:11px">→ Open Settings to fix</a>` : ''}
        </div>`;
    }
  }

  return {
    renderDashStrip,
    renderIntelligencePage,
    buildFarmContext,
    invalidateCache: () => { _lastResult = null; _lastQuery = null; },
  };

})();
