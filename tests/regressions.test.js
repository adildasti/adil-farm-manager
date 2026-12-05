// Regression tests for the crop-tracker, owner-share and cloud-sync fixes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load } = require('./helpers');

const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

// ---- Crop tracker: logging an activity must not throw -------------------------------------------------
test('crop tracker: submitLog completes (no ReferenceError), saves once, closes modal and toasts', () => {
  const toasts = [];
  let n = 0;
  const el = value => new Proxy({ value }, { get: (t, k) => k in t ? t[k] : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : (k === 'style' || k === 'dataset') ? {} : () => el(''), set: (t, k, v) => (t[k] = v, true) });
  const store = { afm_crop_tracker_v1: JSON.stringify({ schemaVersion: 1, referenceSchemaV1: true, migrationWarnings: [],
    trackers: { t1: { id: 't1', crop: 'NoKB', milestones: [{ key: 'sow', done: false }], log: [], alerts: [], status: 'active' } } }) };
  const ctx = vm.createContext({
    console, Math, Date, JSON, Number, String, Array, Object, Set, setTimeout,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    S: { crops: [], fields: [], cycles: [], activities: [] }, uid: () => 'id' + (++n), toast: m => toasts.push(m),
    afmRefKey: x => String(x || '').toLowerCase(), FARM_KB: new Proxy({ DATA: {} }, { get: (t, k) => k in t ? t[k] : (k === 'cropCatalog' ? () => [] : () => null) }), FARM_SETTINGS: { get: () => ({}) },
    document: { getElementById: id => el(id === 'ct-log-date' ? '2026-11-20' : ''), querySelectorAll: () => [], createElement: () => el(''), body: el('') },
    ENGINE: el(''), window: {}, todayStr: () => '2026-11-29', CROP_SEASON_DATA: {}, afmCurrencyLabel: () => 'PKR', esc: x => String(x ?? ''), jsq: x => JSON.stringify(String(x ?? ''))
  });
  vm.runInContext(read('crop-tracker.js') + '\nglobalThis.CT = CROP_TRACKER;', ctx);
  assert.doesNotThrow(() => ctx.CT.submitLog('t1', 'sow'));
  const t = ctx.CT.getTracker('t1');
  assert.equal(t.log.length, 1);
  assert.equal(t.milestones[0].done, true);
  assert.ok(toasts.includes('✅ Logged'), 'the success toast after closing the modal must be reached');
});

// ---- Owner share helpers --------------------------------------------------------------------------------
test('afmClampPct keeps 0 and 100, and only falls back for blank/garbage', () => {
  const { afmClampPct } = load('app.js', ['afmClampPct']);
  assert.equal(afmClampPct('0', 50), 0);
  assert.equal(afmClampPct(0, 50), 0);
  assert.equal(afmClampPct('100', 50), 100);
  assert.equal(afmClampPct('', 50), 50);
  assert.equal(afmClampPct(null, 50), 50);
  assert.equal(afmClampPct('abc', 50), 50);
});

test('arrangementOwnerPct: real 0% is kept; blank/null ownerPct falls back to 50, not a silent 0', () => {
  const mk = ownerPct => load('app.js', ['arrangementOwnerPct'], { globals: { S: { cycles: [{ id: 'c1', ownerPct }] }, findCycleForActivity: () => null } }).arrangementOwnerPct('c1');
  assert.equal(mk(0), 0);
  assert.equal(mk('0'), 0);
  assert.equal(mk(70), 70);
  assert.equal(mk(null), 50);
  assert.equal(mk(undefined), 50);
  assert.equal(mk(''), 50);
  assert.equal(mk('  '), 50);
  assert.equal(mk(150), 50);
});

// ---- Cloud sync ----------------------------------------------------------------------------------------
function cloudEnv({ farm, fetchImpl, memberships = [{ farm_id: 'farm-1', role: 'owner' }, { farm_id: 'farm-2', role: 'owner' }], confirmImpl = () => true }) {
  const calls = [];
  const settings = { cloudUserId: 'u1', cloudFarmId: 'farm-1', cloudLastRevision: 1, supabaseUrl: 'https://x.supabase.co', supabaseAnonKey: 'anon' };
  const timers = [];
  const session = { access_token: 'tok', user: { id: 'u1', email: 'a@b.c' } };
  const ctx = vm.createContext({
    console, JSON, Number, String, Array, Object, Date, Math, Promise, Error,
    localStorage: { getItem: () => JSON.stringify(session), setItem() {}, removeItem() {} },
    document: { getElementById: () => null },
    FARM_SETTINGS: { get: () => settings, setAll: v => Object.assign(settings, v) },
    confirm: confirmImpl,
    setTimeout: fn => { timers.push(fn); return timers.length; }, clearTimeout() {},
    S: farm, save() {}, toast() {},
    afmStateWithInlineAttachments: async state => {
      const copy = JSON.parse(JSON.stringify(state));
      for (const a of copy.activities) for (const x of a.attachments || []) if (x.storeKey && !x.dataUrl) { x.dataUrl = 'data:image/jpeg;base64,PHOTO'; delete x.storeKey; }
      return copy;
    },
    fetch: async (url, opts) => {
      calls.push({ url, body: opts?.body ? JSON.parse(opts.body) : null });
      if (url.includes('/farm_workspaces?')) return reply([{ id: 'farm-1', name: 'Test farm', created_by: 'u1' }, { id: 'farm-2', name: 'Second farm', created_by: 'u1' }]);
      if (url.includes('/farm_workspace_members?')) return reply(memberships);
      return fetchImpl(url, opts, calls);
    }
  });
  vm.runInContext(read('cloud-sync.js') + '\nglobalThis.CLOUD = AFM_CLOUD;', ctx);
  return { cloud: ctx.CLOUD, calls, timers, settings, ctx };
}
const reply = body => ({ status: 200, ok: true, text: async () => JSON.stringify(body) });

test('cloud sync: uploaded snapshot contains the photo data, not just local storage keys', async () => {
  const farm = {
    activities: [{ id: 'a1', attachments: [{ id: 'p1', storeKey: 'k1' }] }],
    bankAccounts:[{id:'private-account'}],bankTransactions:[],bankReconciliations:[],khataParties:[],khataEntries:[],personalExpenses:[],
  };
  const { cloud, calls } = cloudEnv({ farm, fetchImpl: url => url.includes('rpc/save_farm_workspace_with_private_finance') ? reply({ status: 'saved', revision: 2, private_revision:1 }) : reply([{ revision: 1, state: {} }]) });
  await cloud.syncNow('upload');
  assert.ok(calls.every(c => c.url.startsWith('https://clvmxfruweftxtjsqdta.supabase.co/')), 'cloud requests use the project configured in the app');
  const up = calls.find(c => c.url.includes('save_farm_workspace_with_private_finance'));
  assert.equal(up.body.p_farm_id, 'farm-1');
  assert.equal(up.body.p_state.schema, 'villicus-farm-v2');
  const att = up.body.p_state.farm.activities[0].attachments[0];
  assert.equal(att.dataUrl, 'data:image/jpeg;base64,PHOTO');
  assert.equal(att.storeKey, undefined);
  assert.equal(up.body.p_state.farm.bankAccounts, undefined);
  assert.equal(up.body.p_private_finance.bankAccounts[0].id, 'private-account');
  assert.equal(farm.activities[0].attachments[0].storeKey, 'k1', 'local state must not be mutated');
});

test('cloud sync: viewer edits sync private finance without uploading shared farm records', async () => {
  const farm = { fields: [{ id: 'local-viewer-edit' }], activities: [] };
  const { cloud, calls } = cloudEnv({
    farm,
    memberships: [{ farm_id: 'farm-1', role: 'viewer' }],
    fetchImpl: url => url.includes('/farm_workspace_snapshots?')
      ? reply([{ revision: 3, state: { schema: 'villicus-farm-v2', farm: { fields: [] }, settings: {} } }])
      : reply([])
  });
  await cloud.syncNow();
  assert.equal(calls.some(c => c.url.includes('save_farm_workspace_with_private_finance')), false);
  const privateSave = calls.find(c => c.url.includes('save_farm_workspace_member_private_finance'));
  assert.ok(privateSave);
  assert.deepEqual(Object.keys(privateSave.body.p_private_finance).sort(), ['auditTrail','bankAccounts','bankReconciliations','bankTransactions','khataEntries','khataParties','personalExpenses','personalExpenseCategories'].sort());
  assert.equal(farm.fields[0].id, 'local-viewer-edit');
});

test('cloud sync: replacing the cloud copy requires explicit confirmation', async () => {
  const { cloud, calls } = cloudEnv({
    farm: { fields: [], activities: [] },
    confirmImpl: () => false,
    fetchImpl: url => url.includes('/farm_workspace_snapshots?')
      ? reply([{ revision: 3, state: { schema: 'villicus-farm-v2', farm: { fields: [] }, settings: {} } }])
      : reply([])
  });
  await cloud.syncNow('upload');
  assert.equal(calls.some(c => c.url.includes('save_farm_workspace_snapshot')), false);
});

test('cloud farms: switching saves current private finance, then loads only selected shared and private data', async () => {
  const farm = { fields: [{ id: 'local-field' }], activities: [], bankAccounts:[{id:'current-private'}] };
  const { cloud, calls, settings, ctx } = cloudEnv({ farm, fetchImpl: async (url, opts) => {
    if(url.includes('save_farm_workspace_with_private_finance')) return reply({ status: 'saved', revision: 2, private_revision:1 });
    if(url.includes('get_farm_workspace_private_finance')) return reply({revision:3,state:{bankAccounts:[{id:'selected-private'}],personalExpenses:[{id:'expense-1'}]}});
    if(url.includes('farm_workspace_snapshots') && url.includes('farm_id=eq.farm-2')) {
      return reply([{ revision: 7, state: { schema: 'villicus-farm-v2', farm: { fields: [{ id: 'remote-field' }], activities: [] }, settings: { farmName: 'Second farm' } } }]);
    }
    return reply([{ revision: 1, state: { schema: 'villicus-farm-v2', farm: { fields: [{ id: 'old-cloud-field' }], activities: [] }, settings: { farmName: 'Test farm' } } }]);
  } });
  await cloud.refreshFarms();
  await cloud.selectFarm('farm-2');
  const saved = calls.find(c => c.url.includes('save_farm_workspace_with_private_finance'));
  assert.equal(saved.body.p_farm_id, 'farm-1', 'pending local changes are saved to their original farm');
  assert.equal(saved.body.p_state.farm.bankAccounts, undefined);
  assert.equal(saved.body.p_private_finance.bankAccounts[0].id, 'current-private');
  assert.equal(settings.cloudFarmId, 'farm-2');
  assert.equal(settings.cloudLastRevision, 7);
  assert.equal(ctx.S.fields[0].id, 'remote-field');
  assert.equal(ctx.S.bankAccounts[0].id, 'selected-private');
  assert.equal(ctx.S.personalExpenses[0].id, 'expense-1');
  assert.equal(settings.cloudPrivateFinanceRevision,3);
});

test('cloud farms: a revision conflict cancels switching without replacing local records', async () => {
  const farm = { fields: [{ id: 'unsynced-local-field' }], activities: [] };
  const { cloud, calls, ctx } = cloudEnv({ farm, fetchImpl: async url => {
    if(url.includes('farm_workspace_snapshots') && url.includes('farm_id=eq.farm-2')) {
      return reply([{ revision: 1, state: { schema: 'villicus-farm-v2', farm: { fields: [{ id: 'other-farm' }], activities: [] }, settings: {} } }]);
    }
    return reply([{ revision: 2, state: { schema: 'villicus-farm-v2', farm: { fields: [] }, settings: {} } }]);
  } });
  await cloud.refreshFarms();
  await cloud.selectFarm('farm-2');
  assert.equal(ctx.S.fields[0].id, 'unsynced-local-field');
  assert.equal(calls.some(c => c.url.includes('save_farm_workspace_snapshot')), false);
});

test('cloud sync: a sync requested while one is in flight is re-run afterwards, not dropped', async () => {
  const farm = { activities: [] };
  let release;
  const gate = new Promise(r => { release = r; });
  const { cloud, calls, timers } = cloudEnv({ farm, fetchImpl: async url => {
    if (url.includes('save_farm_workspace_with_private_finance')) { await gate; return reply({ status: 'saved', revision: 2, private_revision:1 }); }
    return reply([{ revision: 1, state: {} }]);
  } });
  const first = cloud.syncNow();                // auto-sync starts and blocks on the upload
  await new Promise(r => setImmediate(r));
  cloud.syncNow();                              // an edit triggers another auto-sync mid-flight
  assert.equal(timers.length, 0);
  release();
  await first;
  assert.equal(timers.length, 1, 'a follow-up sync must be scheduled once the in-flight one finishes');
  assert.equal(calls.filter(c => c.url.includes('save_farm_workspace_with_private_finance')).length, 1);
});
