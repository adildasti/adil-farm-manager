/* ================================================================
   FARM ADVISOR  (in-house rules, no AI, works offline)
   Inputs : today's date, each crop cycle's real sowing date, activities you logged,
            the weather forecast already fetched by the app, soil / water settings,
            and the manual price book.
   Rules  : farm-knowledge.js (Punjab Agriculture Dept plans + Taunsa plan).
   Output : Today list, Sow Now, Crop Guide, dashboard strip.
   AI_INTEL is kept as the name the rest of the app calls.
   ================================================================ */

const FARM_ADVISOR = (() => {

  const ESC = s => (typeof esc === 'function' ? esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])));
  const cfg = () => { if(!S.advisor) S.advisor = {soil: 'medium', mode: 'irrigated'}; return S.advisor; };
  let _tab = 'today', _guideCrop = null;

  // ---------------------------------------------------------- dates
  const P = d => new Date(d + 'T00:00:00');
  const diffDays = (a, b) => Math.round((P(b) - P(a)) / 86400000);
  const addDays = (d, n) => { const x = P(d); x.setDate(x.getDate() + n); const m = x.getMonth() + 1, dd = x.getDate(); return `${x.getFullYear()}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`; };
  const short = d => P(d).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'});

  // ---------------------------------------------------------- weather facts
  function weather() {
    let w = null;
    try { w = (typeof _wxCache !== 'undefined' && _wxCache) || window._wxCache || null; } catch(e) {}
    if(!w || !w.daily || !w.daily.time) return {ok: false, days: []};
    const d = w.daily, cur = w.current || {};
    const days = d.time.map((t, i) => ({date: t, tmax: d.temperature_2m_max[i], tmin: d.temperature_2m_min[i], rain: d.precipitation_sum ? d.precipitation_sum[i] : 0, prob: d.precipitation_probability_max ? d.precipitation_probability_max[i] : 0, wind: d.wind_speed_10m_max ? d.wind_speed_10m_max[i] : 0, code: d.weather_code ? d.weather_code[i] : 0}));
    const n3 = days.slice(0, 3);
    const f = {
      ok: true, days, temp: cur.temperature_2m, rh: cur.relative_humidity_2m, windNow: cur.wind_speed_10m,
      tmax0: days[0] ? days[0].tmax : null, tmin0: days[0] ? days[0].tmin : null,
      hotSoon: n3.some(x => x.tmax >= 40), maxNext3: Math.max.apply(null, n3.map(x => x.tmax)),
      minNext3: Math.min.apply(null, n3.map(x => x.tmin)),
      rainNext2: days.slice(0, 2).reduce((n, x) => n + (x.rain || 0), 0),
      rainNext3: n3.reduce((n, x) => n + (x.rain || 0), 0),
      probNext2: Math.max.apply(null, days.slice(0, 2).map(x => x.prob || 0)),
      windMax: Math.max.apply(null, days.slice(0, 2).map(x => x.wind || 0)),
      frost: n3.some(x => x.tmin <= 4),
      humid: (cur.relative_humidity_2m >= 75) || days.slice(0, 2).some(x => x.code >= 40 && x.code <= 69),
      foggy: days.slice(0, 2).some(x => x.code >= 40 && x.code <= 49),
      cloudy: days.slice(0, 2).some(x => x.code === 3 || (x.code >= 40 && x.code <= 69)),
    };
    return f;
  }

  // ---------------------------------------------------------- cycles and activity matching
  function activeCycles() { return (S.cycles || []).filter(c => !['completed', 'cancelled'].includes(c.status)); }
  function overlap(a, b) { return (a || []).some(x => (b || []).includes(x)); }
  function actsFor(cycle, type) {
    return (S.activities || []).filter(a => a.type === type && a.date >= (cycle.start || '0000') && (a.cycleId === cycle.id || overlap(a.fields, cycle.fields)));
  }
  function acresOf(cycle) {
    const names = cycle.fields || [];
    return (S.fields || []).filter(f => names.includes(f.name)).reduce((n, f) => n + (Number(f.acres) || 0), 0);
  }
  const KIND_TYPE = {irrigation: 'Irrigation', fertilizer: 'Fertilizer', spray: 'Spray'};

  // ---------------------------------------------------------- task evaluation for one cycle
  function evalTasks(cycle, kb, wx, today) {
    const das = diffDays(cycle.start, today);
    const out = [];
    (kb.tasks || []).forEach(t => {
      const winStart = t.from, winEnd = t.to;
      const type = KIND_TYPE[t.kind];
      const done = type ? actsFor(cycle, type).filter(a => { const k = diffDays(cycle.start, a.date); return k >= winStart - 3 && k <= winEnd + 3; }) : [];
      let status = null, note = '';
      if(t.repeatEvery && type) {
        // repeating watering inside a window: due when the last one is older than the interval
        if(das >= winStart - 1 && das <= winEnd + 2) {
          const last = actsFor(cycle, type).map(a => a.date).sort().pop();
          const gap = last ? diffDays(last, today) : null;
          let every = t.repeatEvery;
          if(kb.name === 'Mung Bean' && wx.ok && (wx.tmax0 >= 40 || wx.hotSoon) && t.id === 'm-i1') every = 5;
          if(gap === null && das >= winStart) { status = 'due'; note = 'No irrigation logged yet.'; }
          else if(gap !== null && gap >= every) { status = gap >= every + 3 ? 'overdue' : 'due'; note = `Last watered ${gap} days ago (rule: every ${every} days).`; }
          else if(gap !== null) { status = 'ok'; note = `Watered ${gap} day(s) ago. Next about ${short(addDays(last, every))}.`; }
        } else if(das < winStart && winStart - das <= 5) { status = 'soon'; note = `Window opens ${short(addDays(cycle.start, winStart))}.`; }
      } else if(das >= winStart && das <= winEnd) {
        status = done.length ? 'ok' : 'due'; if(done.length) note = 'Logged.';
      } else if(das > winEnd && !done.length && das <= winEnd + 12 && type) {
        status = 'overdue'; note = `Window closed ${short(addDays(cycle.start, winEnd))}. Nothing logged.`;
      } else if(das < winStart && winStart - das <= 7) {
        status = 'soon'; note = `Window ${short(addDays(cycle.start, winStart))} to ${short(addDays(cycle.start, winEnd))}.`;
      }
      if(!status) return;
      // weather overlays
      if(wx.ok && status !== 'ok') {
        if(t.kind === 'irrigation' && (wx.rainNext2 >= 8)) { status = 'hold'; note = `Hold: about ${Math.round(wx.rainNext2)} mm rain forecast in the next 2 days. Clay holds water, so let it fall first.`; }
        if(t.kind === 'spray' && (wx.windMax > 20 || wx.rainNext2 >= 2 || wx.probNext2 >= 70)) { status = 'hold'; note = wx.windMax > 20 ? `Hold: wind up to ${Math.round(wx.windMax)} km/h. Never spray against the wind.` : 'Hold: rain is likely, it would wash the spray off. Spray in the evening on a dry day.'; }
        if(t.kind === 'fertilizer' && wx.rainNext2 >= 20) { status = 'hold'; note = 'Hold: heavy rain forecast would wash nutrients away.'; }
      }
      out.push({id: t.id, kind: t.kind, title: t.title, status, note, detail: t.detail, critical: !!t.critical, src: t.src, cycle});
    });
    return out;
  }

  function weatherWatch(kb, wx, das) {
    const out = [];
    if(!wx.ok) return out;
    (kb.pests || []).forEach(p => {
      const w = p.weather; if(!w) return;
      let hit = true, why = [];
      if(w.tmaxMin != null) { if(wx.maxNext3 >= w.tmaxMin) why.push(`max ${Math.round(wx.maxNext3)} C`); else hit = false; }
      if(w.tmax) { const t = wx.tmax0; if(t != null && t >= w.tmax[0] && t <= w.tmax[1]) why.push(`${Math.round(t)} C`); else hit = false; }
      if(w.humid) { if(wx.humid) why.push('humid or foggy'); else hit = false; }
      if(w.cloudy) { if(wx.cloudy) why.push('cloudy'); else hit = false; }
      if(hit) out.push({name: p.name, signs: p.signs, action: p.action, why: why.join(', '), src: p.src});
    });
    return out;
  }

  function priceHint(cropName) {
    try {
      if(typeof MARKET_INTEL === 'undefined') return null;
      const m = MARKET_INTEL.getMandiPrices ? MARKET_INTEL.getMandiPrices() : {};
      return m && m[cropName] ? m[cropName] : null;
    } catch(e) { return null; }
  }
  function bagCost(bags) {
    try {
      if(typeof MARKET_INTEL === 'undefined') return null;
      const g = id => { const v = MARKET_INTEL.getInput(id); return v && v.price ? v.price : null; };
      const dap = g('dap'), urea = g('urea'), sop = g('sop');
      if(!dap && !urea && !sop) return null;
      return {dap, urea, sop, total: (bags.dap || 0) * (dap || 0) + (bags.urea || 0) * (urea || 0) + (bags.sop || 0) * (sop || 0), missing: [!dap && 'DAP', !urea && 'Urea', !sop && 'SOP'].filter(Boolean)};
    } catch(e) { return null; }
  }

  // ---------------------------------------------------------- full computation
  function compute() {
    const today = todayStr();
    const wx = weather();
    const cycles = activeCycles();
    const items = [], watch = [], rules = [], notes = [], cards = [];
    cycles.forEach(c => {
      const kb = FARM_KB.get(c.crop);
      if(!kb) { notes.push(`${c.crop}: no Punjab Agriculture plan is loaded for this crop yet, so there is no advice. Stage tracking still works in Crop Stages.`); return; }
      if(!c.start) { notes.push(`${c.crop} (${(c.fields || []).join(', ')}): add the sowing date to get a day-by-day plan.`); return; }
      const das = diffDays(c.start, today);
      const stage = (kb.stages || []).find(s => das >= s.from && das < s.to);
      const dur = kb.duration;
      const tasks = evalTasks(c, kb, wx, today);
      tasks.forEach(t => items.push(t));
      const w = weatherWatch(kb, wx, das);
      w.forEach(x => watch.push(Object.assign({cycle: c, crop: kb.name}, x)));

      // harvest timing
      let harvest = null;
      if(dur) {
        const est1 = addDays(c.start, dur.min), est2 = addDays(c.start, dur.max);
        harvest = {from: est1, to: est2, daysLeft: diffDays(today, est1), planned: c.harvest || ''};
        if(das >= dur.min - 7 && das <= dur.max + 15) {
          const rainSoon = wx.ok && wx.rainNext3 >= 5;
          items.push({id: 'h-' + c.id, kind: 'harvest', title: `${kb.name}: harvest window ${short(est1)} to ${short(est2)}`, status: das >= dur.min ? 'due' : 'soon', critical: das >= dur.min,
            note: (kb.harvest && kb.harvest.cues ? kb.harvest.cues[0] + '. ' : '') + (rainSoon ? `Rain (${Math.round(wx.rainNext3)} mm) is forecast in 3 days: plan cover and drying space.` : ''), detail: (kb.harvest && kb.harvest.rules || []).join(' '), src: kb.sources.join(', '), cycle: c});
        }
      }
      // crop-specific rules from the documents
      if(kb.name === 'Mung Bean') {
        items.push({id: 'mn-' + c.id, kind: 'rule', title: 'No urea or boosters on mung', status: 'info', note: 'Rhizobium supplies the nitrogen. Urea extends maturity and costs the paddy window.', cycle: c, src: 'TAUNSA'});
        const m = FARM_KB.md(today);
        if(m >= '06-15' && m <= '06-28') {
          const left = diffDays(today, addDays(c.start, dur.max));
          if(left >= 7) rules.push({title: 'Paddy decision gate', text: `Mung is still about ${left} days from harvest on ${short(today)}. If it is 7 or more days away on 22 June, the Taunsa plan says switch to hybrid maize and do not attempt paddy.`, src: 'TAUNSA'});
          else rules.push({title: 'Paddy decision gate', text: 'Mung is within 3 days of harvest or done: proceed with paddy and transplant by 28 June.', src: 'TAUNSA'});
        }
      }
      if(kb.name === 'Rice' && c.start >= `${c.start.slice(0, 4)}-07-02`) rules.push({title: 'Late paddy', text: FARM_KB.LOCAL_RULES[0].text, src: 'TAUNSA'});
      cards.push({cycle: c, kb, das, stage, harvest, fert: FARM_KB.fertilizerPlan(kb.name, cfg().soil), acres: acresOf(c)});
    });
    // weather-only alerts
    const alerts = [];
    if(wx.ok) {
      if(wx.frost) alerts.push({level: 'warn', text: `Frost risk: night minimum about ${Math.round(wx.minNext3)} C in the next 3 days. For canola and mustard the plan says give a light irrigation in severe frost.`, src: 'PA-OIL'});
      if(wx.hotSoon) alerts.push({level: 'warn', text: `Heat: maximum near ${Math.round(wx.maxNext3)} C. Mung: water every 5-6 days at flowering, and keep sowing and spraying to early morning or evening.`, src: 'TAUNSA'});
      if(wx.rainNext2 >= 8) alerts.push({level: 'info', text: `Rain: about ${Math.round(wx.rainNext2)} mm expected in 2 days. Hold irrigation and sprays; protect cut crop and open sacks.`, src: 'weather'});
      if(wx.windMax > 20) alerts.push({level: 'info', text: `Wind up to ${Math.round(wx.windMax)} km/h: do not spray.`, src: 'PA-OIL'});
    }
    const order = {overdue: 0, due: 1, hold: 2, soon: 3, info: 4, ok: 5};
    items.sort((a, b) => (order[a.status] - order[b.status]) || ((a.critical ? 0 : 1) - (b.critical ? 0 : 1)));
    return {today, wx, items, watch, rules, notes, cards, alerts};
  }

  // ---------------------------------------------------------- sow now
  function sowNow() {
    const today = todayStr(), mode = cfg().mode, wx = weather();
    const open = [], soon = [];
    Object.keys(FARM_KB.CROPS).forEach(name => {
      const st = FARM_KB.sowingStatus(name, today, mode);
      if(st && st.open) open.push({name, st, fert: FARM_KB.fertilizerPlan(name, cfg().soil), kb: FARM_KB.CROPS[name]});
      else { const nx = FARM_KB.nextWindow(name, today, mode); if(nx && nx.inDays <= 45) soon.push({name, nx, kb: FARM_KB.CROPS[name]}); }
    });
    return {today, open, soon, wx};
  }

  // ---------------------------------------------------------- rendering
  const STATUS = {overdue: ['Overdue', '#b71c1c', '#fdecea'], due: ['Do now', '#e65100', '#fff3e0'], hold: ['Hold for weather', '#6a1b9a', '#f3e5f5'], soon: ['Coming up', '#1565c0', '#e3f2fd'], info: ['Rule', '#37474f', '#eceff1'], ok: ['Done', '#2e7d32', '#e8f5e9']};
  const KIND_ICON = {irrigation: '💧', fertilizer: '🧪', spray: '🧴', harvest: '🧺', field: '🧑\u200d🌾', rule: '📌'};

  function itemHtml(it) {
    const s = STATUS[it.status] || STATUS.info;
    return `<div class="hf-card" style="border-left-color:${s[1]}">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><h4>${KIND_ICON[it.kind] || ''} ${ESC(it.title)}</h4><span class="hr-badge" style="background:${s[2]};color:${s[1]};white-space:nowrap">${s[0]}</span></div>
      <div class="sub">${it.cycle ? ESC(it.cycle.crop) + ' - ' + ESC((it.cycle.fields || []).join(', ')) + '<br>' : ''}${it.note ? ESC(it.note) + '<br>' : ''}${it.detail ? ESC(it.detail) : ''}${it.src ? `<br><span style="opacity:.6">Source: ${ESC(it.src)}</span>` : ''}</div></div>`;
  }
  function wxLine(wx) {
    if(!wx.ok) return '<div class="hf-owe">Weather has not loaded yet. Open the Weather page once while online, then the advice will react to the forecast.</div>';
    const d0 = wx.days[0];
    return `<div class="hf-calc">Today ${Math.round(d0.tmin)}-${Math.round(d0.tmax)} C, humidity ${Math.round(wx.rh || 0)}%, rain next 2 days ${Math.round(wx.rainNext2)} mm, wind up to ${Math.round(wx.windMax)} km/h.</div>`;
  }
  function settingsBar() {
    const c = cfg();
    return `<div class="hf-split" style="margin:6px 0"><div class="hf-split-row" style="grid-template-columns:1fr 1fr"><label class="fl" style="margin:0">Soil fertility
      <select class="fsel" onchange="FARM_ADVISOR.set('soil',this.value)">${['weak', 'medium', 'fertile'].map(k => `<option value="${k}" ${c.soil === k ? 'selected' : ''}>${FARM_KB.SOIL[k]}</option>`).join('')}</select></label>
      <label class="fl" style="margin:0">Water
      <select class="fsel" onchange="FARM_ADVISOR.set('mode',this.value)"><option value="irrigated" ${c.mode === 'irrigated' ? 'selected' : ''}>Canal / tubewell</option><option value="barani" ${c.mode === 'barani' ? 'selected' : ''}>Rain-fed (barani)</option></select></label></div></div>`;
  }

  function renderToday(el) {
    const r = compute();
    const m = new Date().getMonth() + 1;
    let html = `<div style="padding:0 12px 12px">
      <div class="hf-sect" style="margin-top:4px">${short(r.today)} - season guide</div>
      <div class="hf-owe" style="background:var(--gp);border-color:var(--gl);color:var(--gm)">${ESC(FARM_KB.MONTH_FOCUS[m])}</div>
      ${wxLine(r.wx)}`;
    r.alerts.forEach(a => { html += `<div class="hf-owe" ${a.level === 'warn' ? '' : 'style="background:#e3f2fd;border-color:#90caf9;color:#0d47a1"'}>${ESC(a.text)} <span style="opacity:.6">(${ESC(a.src)})</span></div>`; });
    r.rules.forEach(a => { html += `<div class="hf-owe" style="background:#fdecea;border-color:#ef9a9a;color:#7f0000"><b>${ESC(a.title)}:</b> ${ESC(a.text)} <span style="opacity:.6">(${ESC(a.src)})</span></div>`; });
    html += '<div class="hf-sect">What to do on your fields</div>';
    const act = r.items.filter(i => ['overdue', 'due', 'hold', 'soon', 'info'].includes(i.status));
    html += act.length ? act.map(itemHtml).join('') : '<div style="font-size:13px;color:var(--g4);padding:6px 0">Nothing is due. Every task in the plans is either done or not yet in its window.</div>';
    if(r.watch.length) {
      html += '<div class="hf-sect">Weather-driven watch list</div>' + r.watch.map(w => `<div class="hf-card" style="border-left-color:#f9a825"><h4>🐛 ${ESC(w.name)} <span style="font-weight:500;font-size:11px;color:var(--g4)">(${ESC(w.crop)}, ${ESC((w.cycle.fields || []).join(', '))})</span></h4><div class="sub">Conditions now: ${ESC(w.why)}.<br>Look for: ${ESC(w.signs)}<br>If found: ${ESC(w.action)}<br><span style="opacity:.6">Source: ${ESC(w.src)}</span></div></div>`).join('');
    }
    if(r.notes.length) html += '<div class="hf-sect">Needs your input</div>' + r.notes.map(n => `<div class="hf-owe">${ESC(n)}</div>`).join('');
    // per-cycle summary with fertilizer cost from the manual price book
    if(r.cards.length) {
      html += '<div class="hf-sect">Crop status and inputs</div>' + r.cards.map(cd => {
        const f = cd.fert; let fert = '';
        if(f && f.fixed) fert = f.fixed.map(x => `${x.item} ${x.bags} bag/acre (${x.when})`).join(', ') + '. ' + ESC(f.note);
        else if(f) {
          const per = `DAP ${f.bags.dap}, Urea ${f.bags.urea}, SOP ${f.bags.sop} bags per acre (N-P-K ${f.npk.join('-')} kg)`;
          const tot = cd.acres ? `, for ${round1(cd.acres)} acres: DAP ${round1(f.bags.dap * cd.acres)}, Urea ${round1(f.bags.urea * cd.acres)}, SOP ${round1(f.bags.sop * cd.acres)} bags` : '';
          const cost = cd.acres ? bagCost({dap: f.bags.dap * cd.acres, urea: f.bags.urea * cd.acres, sop: f.bags.sop * cd.acres}) : null;
          fert = per + tot + (cost && cost.total ? `. Estimated ${fmtRs(cost.total)} at your price book rates${cost.missing.length ? ' (add ' + cost.missing.join(', ') + ' prices)' : ''}` : (cost === null ? '. Add DAP, Urea, SOP prices in Market to see the cost' : '')) + '. ' + ESC(f.note || '') + (f.zinc ? ' ' + ESC(f.zinc) : '');
        }
        const price = priceHint(cd.kb.name === 'Mung Bean' ? 'Mung Bean' : cd.kb.name);
        return `<div class="hf-card"><h4>${cd.kb.emoji} ${ESC(cd.kb.name)} - ${ESC((cd.cycle.fields || []).join(', '))}</h4>
          <div class="sub">Day ${cd.das} after ${cd.kb.anchor === 'transplant' ? 'transplanting' : 'sowing'}${cd.stage ? ' - <b>' + ESC(cd.stage.label) + '</b>' : ''}${cd.harvest ? `<br>Expected harvest ${short(cd.harvest.from)} to ${short(cd.harvest.to)}${cd.harvest.planned ? ' (your plan ' + ESC(fmtDate(cd.harvest.planned)) + ')' : ''}` : ''}
          <br>Fertilizer: ${fert || 'no recommendation loaded'}${price ? `<br>Your last mandi price: ${fmtRs(price)} per maund` : ''}</div></div>`;
      }).join('');
    }
    el.innerHTML = html + '</div>';
  }

  function renderSowNow(el) {
    const r = sowNow();
    let html = `<div style="padding:0 12px 12px">${settingsBar()}<div class="hf-sect" style="margin-top:4px">Open for sowing on ${short(r.today)}</div>${wxLine(r.wx)}`;
    if(!r.open.length) html += '<div class="hf-owe">No crop in the plans has an open sowing window today.</div>';
    r.open.forEach(o => {
      const f = o.fert, st = o.st;
      const fert = f ? (f.fixed ? f.fixed.map(x => `${x.item} ${x.bags} bag`).join(' + ') + ' per acre at sowing' : `DAP ${f.bags.dap}, Urea ${f.bags.urea}, SOP ${f.bags.sop} bags per acre`) : '';
      const label = st.grade === 'best' ? ['Best window', '#2e7d32', '#e8f5e9'] : st.grade === 'ok' ? ['Late but possible', '#e65100', '#fff3e0'] : ['Very late', '#b71c1c', '#fdecea'];
      html += `<div class="hf-card" style="border-left-color:${label[1]}"><div style="display:flex;justify-content:space-between"><h4>${o.kb.emoji} ${ESC(o.name)}${st.variety ? ' - ' + ESC(st.variety) : ''}</h4><span class="hr-badge" style="background:${label[2]};color:${label[1]}">${label[0]}</span></div>
        <div class="sub">Window ${ESC(st.from)} to ${ESC(st.to)}${st.seedKg ? `. Seed ${st.seedKg} kg per acre` : ''}${st.transplant ? `. Transplant ${ESC(st.transplant[0])} to ${ESC(st.transplant[1])}` : ''}<br>${ESC(st.note || '')}${fert ? '<br>Fertilizer: ' + ESC(fert) : ''}${o.kb.variety ? '<br>Variety: ' + ESC(o.kb.variety) : ''}${o.kb.taunsaNote && o.name === 'Rice' ? '<br><b>' + ESC(o.kb.taunsaNote) + '</b>' : ''}${o.name === 'Mung Bean' ? '<br>Sow 5-9 AM. Rhizobium on the seed. Ridges 15-20 cm. No urea.' : ''}<br><span style="opacity:.6">Source: ${ESC(o.kb.sources.join(', '))}</span></div></div>`;
    });
    if(r.soon.length) html += '<div class="hf-sect">Opening soon (45 days)</div>' + r.soon.sort((a, b) => a.nx.inDays - b.nx.inDays).map(o => `<div class="hf-owe" style="background:#e3f2fd;border-color:#90caf9;color:#0d47a1">${o.kb.emoji} <b>${ESC(o.name)}</b> opens in ${o.nx.inDays} days (${ESC(o.nx.window.from)} to ${ESC(o.nx.window.to)}). ${ESC(o.nx.window.note || '')}</div>`).join('');
    el.innerHTML = html + '</div>';
  }

  function renderGuide(el) {
    const names = Object.keys(FARM_KB.CROPS);
    if(!_guideCrop) _guideCrop = names[0];
    const kb = FARM_KB.CROPS[_guideCrop], mode = cfg().mode;
    const wins = (kb.sowing && (kb.sowing[mode] || kb.sowing.irrigated)) || [];
    const fert = FARM_KB.fertilizerPlan(_guideCrop, cfg().soil);
    let html = `<div style="padding:0 12px 12px">${settingsBar()}
      <div class="hf-filters">${names.map(n => `<button class="hf-chip ${n === _guideCrop ? 'on' : ''}" onclick="FARM_ADVISOR.guide('${n}')">${FARM_KB.CROPS[n].emoji} ${ESC(n)}</button>`).join('')}</div>
      <div class="hf-card"><h4>${kb.emoji} ${ESC(_guideCrop)} <span style="font-weight:500;font-size:11px;color:var(--g4)">${ESC(kb.season)} - from ${ESC(kb.sources.join(', '))}</span></h4>
      <div class="sub">${kb.variety ? 'Variety: ' + ESC(kb.variety) + '<br>' : ''}${kb.method ? ESC(kb.method) + '<br>' : ''}${kb.row ? ESC(kb.row) + '<br>' : ''}${kb.taunsaNote ? '<b>' + ESC(kb.taunsaNote) + '</b>' : ''}</div></div>
      <div class="hf-sect">Sowing windows (${mode === 'barani' ? 'rain-fed' : 'irrigated'})</div>
      <table class="hf-tbl"><tr><th>Window</th><th>Seed kg/acre</th><th>Notes</th></tr>${wins.map(w => `<tr><td>${ESC(w.from)} to ${ESC(w.to)}${w.grade === 'best' ? ' ★' : ''}</td><td>${w.seedKg || '-'}</td><td style="text-align:left">${ESC((w.variety ? w.variety + '. ' : '') + (w.note || ''))}${w.transplant ? ' Transplant ' + ESC(w.transplant[0]) + ' to ' + ESC(w.transplant[1]) : ''}</td></tr>`).join('')}</table>
      <div class="hf-sect">Fertilizer (${FARM_KB.SOIL[cfg().soil]})</div>
      <div class="hf-calc">${fert ? (fert.fixed ? fert.fixed.map(x => `${ESC(x.item)} ${x.bags} bag per acre (${ESC(x.when)}): ${ESC(x.note)}`).join('<br>') : `N-P-K ${fert.npk.join('-')} kg per acre = DAP ${fert.bags.dap}, Urea ${fert.bags.urea}, SOP ${fert.bags.sop} bags (50 kg).`) + '<br>' + ESC(fert.note || '') + (fert.zinc ? '<br>' + ESC(fert.zinc) : '') : 'No recommendation loaded.'}</div>
      ${kb.noGo ? '<div class="hf-sect">Never do</div>' + kb.noGo.map(x => `<div class="hf-owe" style="background:#fdecea;border-color:#ef9a9a;color:#7f0000">${ESC(x)}</div>`).join('') : ''}
      <div class="hf-sect">Stages (days after ${kb.anchor === 'transplant' ? 'transplanting' : 'sowing'})</div>
      <table class="hf-tbl">${(kb.stages || []).map(s => `<tr><td>${ESC(s.label)}</td><td>${s.from} to ${s.to}</td></tr>`).join('')}</table>
      ${kb.duration ? `<div style="font-size:12px;color:var(--g4);margin-top:4px">Maturity about ${kb.duration.min}-${kb.duration.max} days${kb.duration.textbook ? ' (textbook ' + kb.duration.textbook + ' days, but the field is faster in heat)' : ''}.</div>` : ''}
      <div class="hf-sect">Task calendar</div>
      ${(kb.tasks || []).map(t => `<div class="hf-card"><h4>${KIND_ICON[t.kind] || ''} ${ESC(t.title)}${t.critical ? ' <span class="hr-badge hr-badge-warn">critical</span>' : ''}</h4><div class="sub">Day ${t.from} to ${t.to}${t.repeatEvery ? `, repeat every ${t.repeatEvery} days` : ''}<br>${ESC(t.detail || '')}<br><span style="opacity:.6">Source: ${ESC(t.src)}</span></div></div>`).join('')}
      ${kb.stopWater ? `<div class="hf-owe">${ESC(kb.stopWater)}</div>` : ''}
      <div class="hf-sect">Pests and diseases</div>
      ${(kb.pests || []).map(p => `<div class="hf-card" style="border-left-color:#f9a825"><h4>🐛 ${ESC(p.name)}</h4><div class="sub">When: ${ESC(p.when)}<br>Signs: ${ESC(p.signs)}<br>Action: ${ESC(p.action)}<br><span style="opacity:.6">Source: ${ESC(p.src)}</span></div></div>`).join('')}
      <div class="hf-sect">Harvest</div>
      <div class="hf-calc">${((kb.harvest && kb.harvest.cues) || []).map(ESC).join('<br>')}${kb.harvest && kb.harvest.rules && kb.harvest.rules.length ? '<br><br>' + kb.harvest.rules.map(ESC).join('<br>') : ''}${kb.harvest && kb.harvest.targetMaund ? '<br><br>Target: ' + ESC(kb.harvest.targetMaund) : ''}</div>
    </div>`;
    el.innerHTML = html;
  }

  // ---------------------------------------------------------- page + dashboard
  function tabsHtml() {
    const t = (k, l) => `<div class="section-tab ${_tab === k ? 'active' : ''}" data-tab="${k}" onclick="FARM_ADVISOR.showTab('${k}')">${l}</div>`;
    return t('today', '🧭 Today') + t('sow', '🌱 Sow Now') + t('guide', '📘 Crop Guide');
  }
  function ensureTabs() {
    const bar = document.getElementById('engine-tabs'); if(!bar) return;
    if(!bar.querySelector('[data-adv]')) {
      const wrap = document.createElement('span'); wrap.setAttribute('data-adv', '1'); wrap.style.display = 'contents';
      bar.insertBefore(wrap, bar.firstChild);
    }
    bar.querySelector('[data-adv]').innerHTML = tabsHtml();
    if(!document.getElementById('adv-fix')) { const s = document.createElement('style'); s.id = 'adv-fix'; s.textContent = '#engine-tabs{display:flex;gap:2px;overflow-x:auto}#engine-tabs .section-tab{white-space:nowrap;flex:0 0 auto}'; document.head.appendChild(s); }
    const note = document.getElementById('engine-status-banner');
    if(note) note.innerHTML = '🧭 In-house advisor. Uses your sowing dates, logged work, today\'s date, the forecast and the Punjab Agriculture / Taunsa plans. No AI, works offline.';
  }
  function showTab(k) {
    _tab = k; ensureTabs();
    document.querySelectorAll('#engine-tabs .section-tab').forEach(t => t.classList.toggle('active', t.getAttribute('data-tab') === k));
    renderIntelligencePage();
  }
  function renderIntelligencePage() {
    const el = document.getElementById('engine-page-content'); if(!el) return;
    ensureTabs();
    if(!['today', 'sow', 'guide'].includes(_tab)) { _tab = 'today'; }
    document.querySelectorAll('#engine-tabs .section-tab').forEach(t => t.classList.toggle('active', t.getAttribute('data-tab') === _tab));
    try { _tab === 'today' ? renderToday(el) : _tab === 'sow' ? renderSowNow(el) : renderGuide(el); }
    catch(e) { el.innerHTML = '<div style="padding:20px;font-size:13px;color:var(--rd)">The advisor could not read this farm data: ' + ESC(e.message) + '</div>'; }
  }
  function renderDashStrip() {
    const el = document.getElementById('engine-dash-strip'); if(!el) return;
    try {
      const r = compute();
      const top = r.items.filter(i => ['overdue', 'due', 'hold'].includes(i.status)).slice(0, 3);
      const rows = []
        .concat(r.alerts.slice(0, 1).map(a => `<div class="hf-owe" style="margin-bottom:5px">⚠ ${ESC(a.text)}</div>`))
        .concat(top.map(i => { const s = STATUS[i.status]; return `<div class="hf-card" style="border-left-color:${s[1]};padding:8px 10px;margin-bottom:5px"><div style="display:flex;justify-content:space-between;gap:6px"><b style="font-size:12px">${KIND_ICON[i.kind] || ''} ${ESC(i.title)}</b><span class="hr-badge" style="background:${s[2]};color:${s[1]}">${s[0]}</span></div><div class="sub">${i.cycle ? ESC(i.cycle.crop) + ' - ' + ESC((i.cycle.fields || []).join(', ')) : ''}</div></div>`; }));
      const sn = sowNow();
      if(sn.open.length) rows.push(`<div class="hf-owe" style="background:var(--gp);border-color:var(--gl);color:var(--gm);margin-bottom:5px">🌱 Open for sowing: ${sn.open.map(o => ESC(o.name)).join(', ')}</div>`);
      if(!rows.length) rows.push(`<div style="font-size:12px;color:var(--g4);padding:6px 0">${ESC(FARM_KB.MONTH_FOCUS[new Date().getMonth() + 1])}</div>`);
      el.innerHTML = rows.join('');
    } catch(e) { el.innerHTML = '<div style="font-size:12px;color:var(--g4)">Advisor unavailable: ' + ESC(e.message) + '</div>'; }
  }
  return {
    compute, sowNow, renderToday, renderIntelligencePage, renderDashStrip, showTab,
    invalidateCache() {},                       // nothing is cached: rules run on live data
    set(k, v) { cfg()[k] = v; save(); renderIntelligencePage(); },
    guide(n) { _guideCrop = n; renderIntelligencePage(); },
  };
})();

// The rest of the app calls this name. It now points at the in-house advisor.
const AI_INTEL = FARM_ADVISOR;
