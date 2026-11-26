/* Climate timing: user-requested historical weather analysis, cached for offline use.
   Climate values are descriptive unless a region- and crop-matched profile says more. */
(function (global) {
  'use strict';

  const CACHE_KEY = 'villicus_climate_archive_v1';
  const CACHE_MAX_AGE_DAYS = 30;
  const state = { cropId: '', cycleId: '', sowDate: '', years: 10, gddResult: null, scenarios: [] };

  function todayDate() {
    try { if (typeof global.todayStr === 'function') { const value = global.todayStr(); if (validDate(value)) return value; } } catch (_) {}
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function validDate(value) {
    const text = String(value || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const d = new Date(text + 'T00:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === text;
  }
  function isoDate(date) { return date.toISOString().slice(0, 10); }
  function addDays(dateText, count) {
    const d = new Date(dateText + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + Number(count || 0));
    return isoDate(d);
  }
  function subtractYears(dateText, count) {
    const d = new Date(dateText + 'T00:00:00Z');
    const month = d.getUTCMonth(), day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCFullYear(d.getUTCFullYear() - Number(count || 0));
    d.setUTCMonth(month);
    d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), month + 1, 0)).getUTCDate()));
    return isoDate(d);
  }
  function validCoordinates(latitude, longitude) {
    if (latitude == null || longitude == null || latitude === '' || longitude === '') return false;
    const lat = Number(latitude), lon = Number(longitude);
    return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  }
  function roundedCoordinate(value) { return (Math.round(Number(value) * 1000) / 1000).toFixed(3); }
  function archiveRange(years, today) {
    const end = addDays(String(today || todayDate()), -6);
    // Two spare seasons cover pre-sowing and long-duration crop-stage windows.
    return { start: subtractYears(end, Number(years) + 2), end };
  }
  function archiveUrl(latitude, longitude, years, today) {
    if (!validCoordinates(latitude, longitude)) throw new Error('Set valid farm coordinates in Settings before requesting climate history.');
    const range = archiveRange(years, today);
    const query = new URLSearchParams({
      latitude: String(Number(latitude)), longitude: String(Number(longitude)),
      start_date: range.start, end_date: range.end,
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum',
      timezone: 'auto', models: 'era5_land', temperature_unit: 'celsius', precipitation_unit: 'mm'
    });
    return `https://archive-api.open-meteo.com/v1/archive?${query.toString()}`;
  }
  function normalizeArchive(payload) {
    const daily = payload && payload.daily;
    if (!daily || !Array.isArray(daily.time) || !daily.time.length) throw new Error('Historical weather response has no daily rows.');
    const keys = ['temperature_2m_max', 'temperature_2m_min', 'precipitation_sum'];
    for (const key of keys) if (!Array.isArray(daily[key]) || daily[key].length !== daily.time.length) throw new Error(`Historical weather response has incomplete ${key} values.`);
    if (daily.time.length > 13000) throw new Error('Historical weather response is larger than the supported archive size.');
    let previous = '';
    const rows = daily.time.map((date, i) => {
      if (!validDate(date) || (previous && date <= previous)) throw new Error('Historical weather dates are invalid, repeated, or out of order.');
      previous = date;
      const value = key => daily[key][i] == null ? null : Number(daily[key][i]);
      const tmax = value(keys[0]), tmin = value(keys[1]), rain = value(keys[2]);
      if ([tmax, tmin, rain].some(x => x !== null && !Number.isFinite(x))) throw new Error(`Historical weather contains an invalid value for ${date}.`);
      return { date, tmax, tmin, rain };
    });
    return {
      rows, startDate: rows[0].date, endDate: rows[rows.length - 1].date,
      timezone: String(payload.timezone || 'not reported'),
      latitude: Number.isFinite(Number(payload.latitude)) ? Number(payload.latitude) : null,
      longitude: Number.isFinite(Number(payload.longitude)) ? Number(payload.longitude) : null,
      model: 'era5_land'
    };
  }
  function cacheKey(latitude, longitude, years) {
    return `${CACHE_KEY}:${roundedCoordinate(latitude)}:${roundedCoordinate(longitude)}:${Number(years)}`;
  }
  function readCache(latitude, longitude, years, storage) {
    try {
      const source = storage || global.localStorage;
      const record = JSON.parse(source.getItem(cacheKey(latitude, longitude, years)) || 'null');
      if (!record || !Array.isArray(record.rows) || !record.rows.length) return null;
      return record;
    } catch (_) { return null; }
  }
  function writeCache(latitude, longitude, years, archive, storage, now) {
    const source = storage || global.localStorage;
    const key = cacheKey(latitude, longitude, years);
    const record = Object.assign({}, archive, {
      requestedYears: Number(years), fetchedAt: (now || new Date()).toISOString(),
      requestedLatitude: roundedCoordinate(latitude), requestedLongitude: roundedCoordinate(longitude)
    });
    try {
      // Keep at most one archive package: 30-year daily records are large on phones.
      for (let i = (Number(source.length) || 0) - 1; i >= 0; i--) {
        const oldKey = source.key(i);
        if (oldKey && oldKey.startsWith(`${CACHE_KEY}:`) && oldKey !== key) source.removeItem(oldKey);
      }
      source.setItem(key, JSON.stringify(record)); return record;
    }
    catch (_) { throw new Error('Climate history was fetched but could not be cached. Free space in this browser or device and try again.'); }
  }
  function cacheAgeDays(record, now) {
    const fetched = new Date(record && record.fetchedAt || '');
    if (!Number.isFinite(fetched.getTime())) return Infinity;
    return Math.max(0, Math.floor(((now || new Date()) - fetched) / 86400000));
  }
  async function fetchArchive(options) {
    const opt = options || {}, years = Number(opt.years || 10);
    if (![10, 20, 30].includes(years)) throw new Error('Choose 10, 20, or 30 years of history.');
    const fetchImpl = opt.fetchImpl || global.fetch;
    if (typeof fetchImpl !== 'function') throw new Error('This device does not have a network request function.');
    const url = archiveUrl(opt.latitude, opt.longitude, years, opt.today);
    const response = await fetchImpl(url, { cache: 'no-store', credentials: 'omit' });
    if (!response || !response.ok) throw new Error(`Historical climate service returned ${response && response.status || 'no response'}.`);
    const payload = await response.json();
    if (payload && payload.error) throw new Error(String(payload.reason || 'Historical climate service rejected the request.'));
    const normalized = normalizeArchive(payload);
    return writeCache(opt.latitude, opt.longitude, years, normalized, opt.storage, opt.now);
  }
  function makeDateForYear(year, monthDay) {
    const month = Number(String(monthDay).slice(0, 2)), day = Number(String(monthDay).slice(3, 5));
    const date = new Date(Date.UTC(Number(year), month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return isoDate(date);
  }
  function stageBands(guide) {
    const rows = (guide && Array.isArray(guide.stages) ? guide.stages : [])
      .filter(row => Number.isInteger(Number(row.start_day)) && row.id && row.name)
      .slice().sort((a, b) => Number(a.start_day) - Number(b.start_day));
    return rows.map((stage, index) => ({
      id: String(stage.id), name: String(stage.name), startDay: Number(stage.start_day),
      endDay: index + 1 < rows.length ? Number(rows[index + 1].start_day) - 1 : Number(stage.start_day),
      checkpointOnly: index + 1 === rows.length
    }));
  }
  function median(values) {
    const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
    if (!sorted.length) return null;
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  }
  function getStageHistory(archive, guide, sowDate, seasonCount) {
    if (!archive || !Array.isArray(archive.rows) || !validDate(sowDate)) return [];
    const bands = stageBands(guide), seasonLimit = Math.max(1, Math.min(30, Number(seasonCount) || 10));
    if (!bands.length) return [];
    const rowIndex = new Map(archive.rows.map(row => [row.date, row]));
    const maxDay = Math.max(...bands.map(band => band.endDay));
    const monthDay = String(sowDate).slice(5);
    const dataStartYear = Number(archive.startDate.slice(0, 4)), dataEndYear = Number(archive.endDate.slice(0, 4));
    const seasons = [];
    for (let year = dataEndYear; year >= dataStartYear && seasons.length < seasonLimit; year--) {
      const anchor = makeDateForYear(year, monthDay);
      if (!anchor || anchor < archive.startDate) continue;
      const cycleEnd = addDays(anchor, maxDay);
      if (cycleEnd > archive.endDate) continue;
      seasons.push({ year, anchor });
    }
    return bands.map(band => {
      const perSeason = seasons.map(season => {
        const first = addDays(season.anchor, band.startDay), last = addDays(season.anchor, band.endDay);
        const rows = [];
        for (let date = first; date <= last; date = addDays(date, 1)) {
          const row = rowIndex.get(date); if (row) rows.push(row);
        }
        const highs = rows.map(row => row.tmax).filter(Number.isFinite);
        const lows = rows.map(row => row.tmin).filter(Number.isFinite);
        const rains = rows.map(row => row.rain).filter(Number.isFinite);
        const expected = Math.max(1, band.endDay - band.startDay + 1);
        if (rows.length < expected * 0.8 || !highs.length || !lows.length) return null;
        return {
          year: season.year, days: rows.length,
          meanTmax: highs.reduce((a, b) => a + b, 0) / highs.length,
          meanTmin: lows.reduce((a, b) => a + b, 0) / lows.length,
          rainfall: rains.length ? rains.reduce((a, b) => a + b, 0) : null
        };
      }).filter(Boolean);
      const highs = perSeason.map(row => row.meanTmax), lows = perSeason.map(row => row.meanTmin), rain = perSeason.map(row => row.rainfall).filter(Number.isFinite);
      return Object.assign({}, band, {
        seasons: perSeason,
        medianTmax: median(highs), medianTmin: median(lows), medianRain: median(rain),
        tmaxRange: highs.length ? [Math.min(...highs), Math.max(...highs)] : null,
        tminRange: lows.length ? [Math.min(...lows), Math.max(...lows)] : null,
        seasonCount: perSeason.length
      });
    });
  }
  function calculateGdd(rows, model, startDate, endDate) {
    if (!model || !Number.isFinite(Number(model.base_c)) || !Number.isFinite(Number(model.ceiling_c)) || Number(model.ceiling_c) <= Number(model.base_c)) throw new Error('The selected crop thermal profile is incomplete.');
    if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) throw new Error('Choose a valid thermal-time date range.');
    if (!['daily_mean_minus_base_zero_if_max_above_ceiling', 'daily_mean_clamped_to_base_ceiling'].includes(model.method)) throw new Error('The selected crop thermal method is not supported.');
    const expectedDays = Math.floor((new Date(endDate + 'T00:00:00Z') - new Date(startDate + 'T00:00:00Z')) / 86400000) + 1;
    const selected = rows.filter(row => row.date >= startDate && row.date <= endDate && Number.isFinite(row.tmax) && Number.isFinite(row.tmin));
    if (!selected.length || selected.length < expectedDays * 0.8) throw new Error(`The cached archive covers ${selected.length} of ${expectedDays} requested days; choose an available date range or load a longer archive.`);
    let total = 0;
    for (const row of selected) {
      const mean = (row.tmax + row.tmin) / 2, base = Number(model.base_c), ceiling = Number(model.ceiling_c);
      const daily = model.method === 'daily_mean_clamped_to_base_ceiling'
        ? Math.max(0, Math.min(mean, ceiling) - base)
        : row.tmax > ceiling ? 0 : Math.max(0, mean - base);
      total += daily;
    }
    return { total: Math.round(total * 10) / 10, days: selected.length, method: model.method, baseC: Number(model.base_c), ceilingC: Number(model.ceiling_c) };
  }
  function esc(value) {
    return (typeof global.esc === 'function' ? global.esc(String(value == null ? '' : value)) : String(value == null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  }
  function selectedCoordinates() {
    const settings = global.FARM_SETTINGS ? global.FARM_SETTINGS.get() : {};
    return { latitude: settings.latitude, longitude: settings.longitude, locationName: settings.locationName || '' };
  }
  function selectedRegion() {
    return global.FARM_KB && global.FARM_KB.regionContext ? global.FARM_KB.regionContext() : { id: 'global', label: 'Global reference' };
  }
  function getCrops() {
    return global.FARM_KB && global.FARM_KB.cropCatalog ? global.FARM_KB.cropCatalog() : [];
  }
  function selectedCycle() {
    const cycles = global.S && Array.isArray(global.S.cycles) ? global.S.cycles : [];
    return cycles.find(cycle => String(cycle.id) === String(state.cycleId)) || null;
  }
  function selectedCrop() {
    return global.FARM_KB && global.FARM_KB.getCropRecord ? global.FARM_KB.getCropRecord(state.cropId) : null;
  }
  function profilesFor(cropId, region) {
    const rows = global.FARM_KB && global.FARM_KB.DATA && global.FARM_KB.DATA.climateProfiles || [];
    return rows.filter(row => row.crop_id === cropId && (!global.FARM_KB.regionMatches || global.FARM_KB.regionMatches(row.region_id, region)));
  }
  function profileSources(profile) {
    return (global.FARM_KB && global.FARM_KB.getSources ? global.FARM_KB.getSources(profile.source_ids || []) : []);
  }
  function sowingEvidenceHtml(profile) {
    const windows = profile && profile.sowing_trials || [];
    if (!windows.length) return '';
    return `<div class="hf-card"><b>Regional sowing evidence</b>${windows.map(trial => {
      const sources = (trial.source_ids || []).map(id => {
        const source = global.FARM_KB?.sourceFor ? global.FARM_KB.sourceFor(id) : null;
        const label = source ? `${source.title || id}${source.publisher ? ` · ${source.publisher}` : ''}` : id;
        return source && source.url ? `<a href="${esc(source.url)}" target="_blank" rel="noopener">${esc(label)}</a>` : esc(label);
      }).join(' · ');
      const dates = (trial.tested_dates || []).join(', ');
      return `<div class="sub" style="margin-top:7px"><b>${esc(trial.title)}</b><br>${esc(trial.finding)}<br><b>Trial context:</b> ${esc(trial.context)}<br><b>Transfer limit:</b> ${esc(trial.transfer_limit)}${dates ? `<br><b>Dates tested:</b> ${esc(dates)}` : ''}${sources ? `<br><b>Evidence:</b> ${sources}` : ''}</div>`;
    }).join('')}</div>`;
  }
  function gddHtml(profile, archive) {
    const models = profile && profile.thermal_models || [];
    if (!models.length) return `<div class="hf-card"><b>Thermal-time model not available for this crop and region</b><div class="sub">The knowledge base has no region-matched, sourced GDD profile here. Historical temperatures can still be compared with the crop guide, but Villicus will not invent a base temperature, growth threshold, or sowing recommendation.</div></div>`;
    const cycle = selectedCycle(), today = todayDate(), from = cycle?.start || state.sowDate || today;
    const selected = models.find(model => model.id === state.gddModelId) || models[0];
    const result = state.gddResult && state.gddResult.modelId === selected.id ? state.gddResult.result : null;
    const sources = (selected.source_ids || []).map(id => {
      const source = global.FARM_KB?.sourceFor ? global.FARM_KB.sourceFor(id) : null;
      return source && source.url ? `<a href="${esc(source.url)}" target="_blank" rel="noopener">${esc(source.title || id)}</a>` : esc(source?.title || id);
    }).join(' · ');
    return `<div class="hf-card"><b>Growing degree-day tool · ${esc(selected.name)}</b><div class="sub">Use the observed dates of this crop phase. This reports accumulated thermal time; it does not predict yield or tell you when to fertilize, irrigate, or spray.${selected.transfer_limit ? `<br><b>Transfer limit:</b> ${esc(selected.transfer_limit)}` : ''}${sources ? `<br><b>Sources:</b> ${sources}` : ''}</div><div class="hf-split" style="margin-top:8px"><label class="sub">From<br><input class="fi" id="climate-gdd-start" type="date" value="${esc(from)}"></label><label class="sub">Through<br><input class="fi" id="climate-gdd-end" type="date" value="${esc(today)}"></label><label class="sub">Phase model<br><select class="fsel" id="climate-gdd-model" onchange="FARM_CLIMATE_TIMING.setGddModel(this.value)">${models.map(model => `<option value="${esc(model.id)}" ${model.id === selected.id ? 'selected' : ''}>${esc(model.name)} · base ${esc(model.base_c)}°C / ceiling ${esc(model.ceiling_c)}°C</option>`).join('')}</select></label></div><button class="btn-p mt8" onclick="FARM_CLIMATE_TIMING.calculateSelectedGdd()" ${archive ? '' : 'disabled'}>Calculate from cached weather</button>${result ? `<div class="hf-owe" style="margin-top:8px"><b>${result.total.toLocaleString()} °C-days</b> across ${result.days} weather days · base ${result.baseC}°C · ceiling ${result.ceilingC}°C · ${esc(selected.name)}</div>` : ''}</div>`;
  }
  function cachedForCurrentSettings() {
    const coords = selectedCoordinates();
    return validCoordinates(coords.latitude, coords.longitude) ? readCache(coords.latitude, coords.longitude, state.years) : null;
  }
  function meanText(value, range) {
    if (!Number.isFinite(value)) return '—';
    return `${value.toFixed(1)}°C${range ? ` (${range[0].toFixed(1)}–${range[1].toFixed(1)}°C)` : ''}`;
  }
  function stageResultsHtml(archive) {
    const crop = selectedCrop(), date = state.sowDate || todayDate();
    if (!crop) return `<div class="hf-card"><b>Select a crop and cycle date to scope the climate timing overlay.</b><div class="sub">No crop is picked automatically. Stage weather bands use only that crop's in-house field-guide start days and the selected sowing or crop-cycle anchor.</div></div>`;
    const guide = global.FARM_KB && global.FARM_KB.fieldGuide ? global.FARM_KB.fieldGuide(crop.id) : null;
    const bands = stageBands(guide);
    const profiles = profilesFor(crop.id, selectedRegion());
    let html = sowingEvidenceHtml(profiles[0]);
    if (!archive) return html + `<div class="hf-card"><b>Choose “Load historical weather” to compare this crop's guide bands against past local weather.</b></div>`;
    if (!bands.length) return html + `<div class="hf-card"><b>No staged crop guide is available for ${esc(crop.name)} yet.</b><div class="sub">The archive is ready, but a crop-stage overlay needs dated stages from the knowledge database.</div></div>`;
    const results = getStageHistory(archive, guide, date, state.years);
    if (!results.some(row => row.seasonCount)) return html + `<div class="hf-card"><b>Not enough matching historical seasons for this date and crop duration.</b></div>`;
    html += `<div class="hf-sect">Past-weather context for ${esc(crop.name)} guide stages · anchor ${esc(date.slice(5))}</div><div class="hf-card"><div class="sub">For each guide band, the app matches the same sowing month/day across complete archived seasons. These are modeled reanalysis summaries, not field measurements or a prediction. Adjust the dates to the stage you actually observe.</div>${results.map(row => `<div style="border-top:1px solid var(--g1);padding:9px 0"><b>${esc(row.name)}</b> <span class="sub">· guide days ${row.startDay}–${row.endDay}${row.checkpointOnly ? ' · start-day checkpoint' : ''}</span><div class="sub">Median season daily max: ${meanText(row.medianTmax, row.tmaxRange)} · median daily min: ${meanText(row.medianTmin, row.tminRange)} · median total rain in band: ${Number.isFinite(row.medianRain) ? `${row.medianRain.toFixed(1)} mm` : '—'} · ${row.seasonCount} comparable seasons</div></div>`).join('')}<button class="btn-s mt8" onclick="FARM_CLIMATE_TIMING.saveComparisonDate()">Save this anchor date for comparison</button></div>`;
    if (state.scenarios.length) html += `<div class="hf-sect">Saved date comparisons</div>${state.scenarios.map(scenario => {
      const rows = getStageHistory(archive, guide, scenario, state.years);
      return `<div class="hf-card"><b>${esc(crop.name)} · ${esc(scenario)}</b>${rows.map(row => `<div class="sub" style="padding:5px 0;border-top:1px solid var(--g1)">${esc(row.name)}: max ${meanText(row.medianTmax, row.tmaxRange)} · min ${meanText(row.medianTmin, row.tminRange)} · rain ${Number.isFinite(row.medianRain) ? `${row.medianRain.toFixed(1)} mm` : '—'} · ${row.seasonCount} seasons</div>`).join('')}<button class="btn-s mt8" onclick="FARM_CLIMATE_TIMING.removeComparisonDate('${esc(scenario)}')">Remove date</button></div>`;
    }).join('')}`;
    if (!profiles.length) html += `<div class="hf-card"><b>No crop-specific climate profile matches ${esc(selectedRegion().label || selectedRegion().id)}.</b><div class="sub">Stage weather above is descriptive only. No crop heat threshold, stress risk, or date recommendation is inferred from another region.</div></div>`;
    else html += gddHtml(profiles.find(profile => profile.thermal_models?.length) || profiles[0], archive);
    return html;
  }
  function renderPage(element) {
    const el = element || global.document?.getElementById('engine-page-content');
    if (!el) return;
    const coords = selectedCoordinates(), hasCoords = validCoordinates(coords.latitude, coords.longitude), archive = cachedForCurrentSettings();
    const crops = getCrops(), cycles = global.S && Array.isArray(global.S.cycles) ? global.S.cycles.filter(cycle => cycle && cycle.start && !['completed', 'cancelled'].includes(cycle.status)) : [];
    const crop = selectedCrop(), today = todayDate(), selectedDate = state.sowDate || today;
    const age = archive ? cacheAgeDays(archive) : null;
    const cropOptions = crops.map(row => `<option value="${esc(row.knowledgeId)}" ${row.knowledgeId === state.cropId ? 'selected' : ''}>${esc(row.name)}</option>`).join('');
    const cycleOptions = cycles.map(row => {
      const cropId = String(row.cropId || (global.FARM_KB?.cropId ? global.FARM_KB.cropId(row.crop) : ''));
      const label = `${row.crop || cropId} · ${row.start}${row.fieldIds?.length ? ` · ${row.fieldIds.length} field(s)` : ''}`;
      return `<option value="${esc(row.id)}" data-crop="${esc(cropId)}" data-date="${esc(row.start)}" ${String(row.id) === state.cycleId ? 'selected' : ''}>${esc(label)}</option>`;
    }).join('');
    el.innerHTML = `<div style="padding:12px">
      <div class="hf-card"><b>Climate timing and historical field context</b><div class="sub">Compare a crop's own staged guide with local historical weather. The archive is ERA5-Land reanalysis at roughly 11 km grid resolution; it estimates weather and is not a farm weather station or seasonal forecast. Climate history is loaded only when you tap the button. Your coordinates are sent to Open-Meteo for that request and the returned daily data is cached on this device.</div></div>
      <div class="hf-card"><div class="hf-split"><label class="sub">Crop<br><select class="fsel" id="climate-crop" onchange="FARM_CLIMATE_TIMING.setCrop(this.value)"><option value="">Choose a crop</option>${cropOptions}</select></label><label class="sub">Active cycle (optional)<br><select class="fsel" id="climate-cycle" onchange="FARM_CLIMATE_TIMING.setCycle(this.value)"><option value="">No active cycle selected</option>${cycleOptions}</select></label><label class="sub">Sowing / cycle anchor date<br><input class="fi" type="date" id="climate-anchor-date" value="${esc(selectedDate)}" onchange="FARM_CLIMATE_TIMING.setSowDate(this.value)"></label><label class="sub">History depth<br><select class="fsel" id="climate-years" onchange="FARM_CLIMATE_TIMING.setYears(this.value)"><option value="10" ${state.years === 10 ? 'selected' : ''}>10 years</option><option value="20" ${state.years === 20 ? 'selected' : ''}>20 years</option><option value="30" ${state.years === 30 ? 'selected' : ''}>30 years</option></select></label></div>
      <div class="sub" style="margin-top:8px">Farm location: ${hasCoords ? `${esc(coords.locationName || 'saved farm coordinates')} · ${Number(coords.latitude).toFixed(3)}, ${Number(coords.longitude).toFixed(3)}` : 'not set'}. ${hasCoords ? `Archive: ${archive ? `${archive.rows.length.toLocaleString()} daily records · ${esc(archive.startDate)} to ${esc(archive.endDate)} · cached ${age} day(s) ago${age > CACHE_MAX_AGE_DAYS ? ' · may be stale' : ''}` : 'not loaded on this device.'}` : 'Add latitude and longitude under Settings → Farm Location to use climate timing.'}</div>
      <div class="hf-split" style="margin-top:8px"><button class="btn-p" onclick="FARM_CLIMATE_TIMING.loadHistory()" ${hasCoords ? '' : 'disabled'}>${archive ? 'Refresh historical weather' : 'Load historical weather'}</button>${archive ? `<button class="btn-s" onclick="FARM_CLIMATE_TIMING.useCache()">Use saved archive offline</button>` : ''}</div>
      <div id="climate-timing-status" class="sub" style="margin-top:7px" role="status"></div></div>
      ${stageResultsHtml(archive)}
    </div>`;
  }
  function setCrop(value) { state.cropId = String(value || ''); state.cycleId = ''; state.gddResult = null; state.scenarios = []; state.sowDate ||= todayDate(); renderPage(); }
  function setCycle(value) {
    const previousCrop = state.cropId;
    state.cycleId = String(value || ''); const cycle = selectedCycle();
    if (cycle) { state.cropId = String(cycle.cropId || global.FARM_KB?.cropId?.(cycle.crop) || ''); state.sowDate = String(cycle.start || state.sowDate); }
    if (previousCrop !== state.cropId) state.scenarios = [];
    state.gddResult = null; renderPage();
  }
  function setSowDate(value) { if (validDate(value)) { state.sowDate = value; state.gddResult = null; renderPage(); } }
  function setYears(value) { const years = Number(value); if ([10, 20, 30].includes(years)) { state.years = years; state.gddResult = null; renderPage(); } }
  function setGddModel(value) { state.gddModelId = String(value || ''); state.gddResult = null; renderPage(); }
  function saveComparisonDate() {
    if (!selectedCrop() || !validDate(state.sowDate || todayDate())) { setStatus('Choose a crop and valid anchor date before saving a comparison.', true); return; }
    const date = state.sowDate || todayDate();
    if (state.scenarios.includes(date)) { setStatus('That anchor date is already in the comparison list.'); return; }
    if (state.scenarios.length >= 4) { setStatus('Remove a saved date before adding another; up to four comparison dates are supported.'); return; }
    state.scenarios.push(date); renderPage(); setStatus(`Saved ${date} for comparison. Change the anchor date and save another scenario.`);
  }
  function removeComparisonDate(date) { state.scenarios = state.scenarios.filter(value => value !== String(date)); renderPage(); }
  function setStatus(message, isError) {
    const node = global.document?.getElementById('climate-timing-status');
    if (node) { node.textContent = String(message || ''); node.style.color = isError ? 'var(--rd)' : 'var(--g4)'; }
  }
  async function loadHistory() {
    const coords = selectedCoordinates();
    if (!validCoordinates(coords.latitude, coords.longitude)) { setStatus('Set valid farm coordinates in Settings first.', true); return; }
    setStatus(`Requesting ${state.years} years of ERA5-Land daily history…`);
    const button = global.document?.querySelector('#climate-timing-status')?.previousElementSibling?.querySelector('button');
    if (button) button.disabled = true;
    try {
      await fetchArchive({ latitude: coords.latitude, longitude: coords.longitude, years: state.years });
      state.gddResult = null; renderPage(); setStatus('Historical weather loaded and saved on this device.');
    } catch (error) { setStatus(error.message || 'Climate history could not be loaded.', true); }
    finally { if (button && button.isConnected) button.disabled = false; }
  }
  function useCache() { state.gddResult = null; renderPage(); setStatus('Using the saved local archive; no network request was made.'); }
  function calculateSelectedGdd() {
    const crop = selectedCrop(), profile = profilesFor(crop?.id, selectedRegion()).find(row => (row.thermal_models || []).some(model => model.id === state.gddModelId)) || profilesFor(crop?.id, selectedRegion()).find(row => row.thermal_models?.length);
    const model = profile?.thermal_models?.find(row => row.id === state.gddModelId) || profile?.thermal_models?.[0];
    const archive = cachedForCurrentSettings(), start = global.document?.getElementById('climate-gdd-start')?.value, end = global.document?.getElementById('climate-gdd-end')?.value;
    try {
      if (!archive) throw new Error('Load or select a saved climate archive first.');
      if (!model) throw new Error('No region-matched thermal-time profile is available.');
      state.gddModelId = model.id; state.gddResult = { modelId: model.id, result: calculateGdd(archive.rows, model, start, end) };
      renderPage();
    } catch (error) { setStatus(error.message, true); }
  }
  function notifySettingsChanged() { renderPage(); }

  const API = {
    CACHE_KEY, CACHE_MAX_AGE_DAYS, validCoordinates, archiveRange, archiveUrl, normalizeArchive, cacheKey, readCache, writeCache,
    cacheAgeDays, fetchArchive, stageBands, getStageHistory, calculateGdd,
    renderPage, setCrop, setCycle, setSowDate, setYears, setGddModel, saveComparisonDate, removeComparisonDate,
    loadHistory, useCache, calculateSelectedGdd, notifySettingsChanged,
    _state: state
  };
  global.FARM_CLIMATE_TIMING = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
