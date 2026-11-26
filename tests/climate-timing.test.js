const test = require('node:test');
const assert = require('node:assert/strict');
const CLIMATE = require('../climate-timing.js');

function archivePayload(start, end, valueForDate = () => 20) {
  const time = [];
  const startDate = new Date(start + 'T00:00:00Z'), endDate = new Date(end + 'T00:00:00Z');
  for (let day = new Date(startDate); day <= endDate; day.setUTCDate(day.getUTCDate() + 1)) time.push(day.toISOString().slice(0, 10));
  return {
    latitude: 29.4, longitude: 71.7, timezone: 'Asia/Karachi',
    daily: {
      time,
      temperature_2m_max: time.map(date => valueForDate(date).max),
      temperature_2m_min: time.map(date => valueForDate(date).min),
      precipitation_sum: time.map(date => valueForDate(date).rain)
    }
  };
}

test('archive range excludes the recent archive update lag and retains spare seasons', () => {
  assert.deepEqual(CLIMATE.archiveRange(10, '2026-11-26'), { start: '2014-11-20', end: '2026-11-20' });
});

test('archive URL uses ERA5-Land daily fields and validates farm coordinates', () => {
  const url = new URL(CLIMATE.archiveUrl(29.4, 71.7, 10, '2026-11-26'));
  assert.equal(url.origin, 'https://archive-api.open-meteo.com');
  assert.equal(url.searchParams.get('models'), 'era5_land');
  assert.equal(url.searchParams.get('timezone'), 'auto');
  assert.equal(url.searchParams.get('daily'), 'temperature_2m_max,temperature_2m_min,precipitation_sum');
  assert.equal(CLIMATE.validCoordinates(null, null), false);
  assert.throws(() => CLIMATE.archiveUrl(95, 0, 10, '2026-11-26'), /valid farm coordinates/i);
});

test('historical archive parser rejects misaligned, invalid, duplicate, and unordered daily rows', () => {
  assert.equal(CLIMATE.normalizeArchive(archivePayload('2024-01-01', '2024-01-02')).rows.length, 2);
  const mismatch = archivePayload('2024-01-01', '2024-01-02');
  mismatch.daily.precipitation_sum.pop();
  assert.throws(() => CLIMATE.normalizeArchive(mismatch), /incomplete precipitation_sum/i);
  const unordered = archivePayload('2024-01-01', '2024-01-02');
  unordered.daily.time.reverse();
  assert.throws(() => CLIMATE.normalizeArchive(unordered), /out of order/i);
  const invalid = archivePayload('2024-01-01', '2024-01-01');
  invalid.daily.temperature_2m_max[0] = 'not-a-number';
  assert.throws(() => CLIMATE.normalizeArchive(invalid), /invalid value/i);
});

test('explicit archive request stores reusable daily data by rounded coordinates and period', async () => {
  const values = new Map(), storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
  let requested = '';
  const record = await CLIMATE.fetchArchive({
    latitude: 29.4001, longitude: 71.7001, years: 10, today: '2026-11-26', storage,
    now: new Date('2026-11-26T00:00:00Z'),
    fetchImpl: async url => { requested = url; return { ok: true, json: async () => archivePayload('2024-01-01', '2024-01-02') }; }
  });
  assert.match(requested, /models=era5_land/);
  assert.equal(record.rows.length, 2);
  assert.equal(record.requestedLatitude, '29.400');
  assert.equal(CLIMATE.readCache(29.4002, 71.7002, 10, storage).endDate, '2024-01-02');
  assert.equal(CLIMATE.cacheAgeDays(record, new Date('2026-11-27T00:00:00Z')), 1);
  await assert.rejects(CLIMATE.fetchArchive({ latitude: 1, longitude: 2, years: 15, fetchImpl: async () => { throw new Error('must not be called'); } }), /10, 20, or 30/);
});

test('climate cache keeps one archive and leaves unrelated local settings intact', () => {
  const entries = new Map([
    ['villicus_climate_archive_v1:old', 'large old archive'],
    ['afm_settings', '{"farmName":"Farm"}']
  ]);
  const storage = {
    get length() { return entries.size; },
    key(index) { return [...entries.keys()][index] || null; },
    getItem(key) { return entries.get(key) || null; },
    setItem(key, value) { entries.set(key, String(value)); },
    removeItem(key) { entries.delete(key); }
  };
  const record = CLIMATE.normalizeArchive(archivePayload('2024-01-01', '2024-01-01'));
  CLIMATE.writeCache(29.4, 71.7, 10, record, storage, new Date('2026-11-26T00:00:00Z'));
  assert.equal(entries.has('villicus_climate_archive_v1:old'), false);
  assert.equal(entries.has('afm_settings'), true);
  assert.ok(CLIMATE.readCache(29.4, 71.7, 10, storage));
});

test('stage overlays use the chosen crop guide anchors and summarize matched past seasons', () => {
  const data = CLIMATE.normalizeArchive(archivePayload('2021-01-01', '2026-12-31', date => {
    const year = Number(date.slice(0, 4));
    return { max: year - 2000, min: year - 2010, rain: 1 };
  }));
  const guide = { stages: [
    { id: 'establishment', name: 'Establishment', start_day: 0 },
    { id: 'flowering', name: 'Flowering', start_day: 2 },
    { id: 'harvest', name: 'Harvest', start_day: 5 }
  ] };
  const rows = CLIMATE.getStageHistory(data, guide, '2024-04-10', 3);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].startDay, 0);
  assert.equal(rows[0].endDay, 1);
  assert.equal(rows[0].seasonCount, 3);
  assert.equal(rows[0].medianTmax, 25);
  assert.equal(rows[0].medianTmin, 15);
  assert.equal(rows[0].medianRain, 2);
  assert.equal(rows[2].checkpointOnly, true);
  assert.equal(rows[2].startDay, 5);
});

test('GDD requires a supported, source-selected model and obeys its ceiling rule', () => {
  const rows = [
    { date: '2026-01-01', tmax: 20, tmin: 10 }, // 15 mean - base 4 = 11
    { date: '2026-01-02', tmax: 34, tmin: 20 }, // daily max over ceiling = 0
    { date: '2026-01-03', tmax: 2, tmin: -2 }   // below base = 0
  ];
  const result = CLIMATE.calculateGdd(rows, { base_c: 4, ceiling_c: 32.7, method: 'daily_mean_minus_base_zero_if_max_above_ceiling' }, '2026-01-01', '2026-01-03');
  assert.deepEqual(result, { total: 11, days: 3, method: 'daily_mean_minus_base_zero_if_max_above_ceiling', baseC: 4, ceilingC: 32.7 });
  assert.throws(() => CLIMATE.calculateGdd(rows, { base_c: 4, ceiling_c: 32.7, method: 'guess-a-threshold' }, '2026-01-01', '2026-01-03'), /not supported/i);
  assert.throws(() => CLIMATE.calculateGdd(rows.slice(0, 1), { base_c: 4, ceiling_c: 32.7, method: 'daily_mean_minus_base_zero_if_max_above_ceiling' }, '2026-01-01', '2026-01-03'), /covers 1 of 3/i);
});
